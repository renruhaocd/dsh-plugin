import assert from 'node:assert/strict';
import test from 'node:test';

import { SECTION_NAME, SECTION_ORDER } from '../index.js';
import { createHost } from './helpers/fake-host.mjs';

const SECRET = 'sk-do-not-leak-9f3a';

test('scenario 1: add, edit, delete and save variables', async () => {
  const host = createHost();

  const empty = await host.request('GET');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.variables, []);

  const added = await host.request('POST', {
    variables: [
      { name: 'project_name', type: 'string', value: 'My App', description: 'the product', enabled: true },
      { name: 'retries', type: 'number', value: '3', description: '', enabled: true },
      { name: 'verbose', type: 'boolean', value: 'false', description: '', enabled: false },
    ],
  });
  assert.equal(added.status, 200);
  assert.equal(added.data.ok, true);
  assert.deepEqual(added.data.variables.map((item) => item.name), ['project_name', 'retries', 'verbose']);

  const stored = JSON.parse(host.saved());
  assert.equal(stored.length, 3);
  assert.equal(stored[0].value, 'My App');

  const edited = await host.request('POST', {
    variables: [
      { name: 'project_name', type: 'string', value: 'Renamed App', description: 'the product', enabled: true },
      { name: 'verbose', type: 'boolean', value: 'true', description: '', enabled: true },
    ],
  });
  assert.equal(edited.data.ok, true);
  assert.deepEqual(edited.data.variables.map((item) => item.name), ['project_name', 'verbose']);

  const read = await host.request('GET');
  assert.deepEqual(read.data.variables, [
    { name: 'project_name', type: 'string', value: 'Renamed App', description: 'the product', enabled: true, masked: false },
    { name: 'verbose', type: 'boolean', value: 'true', description: '', enabled: true, masked: false },
  ]);
  assert.deepEqual(JSON.parse(host.saved()).map((item) => item.name), ['project_name', 'verbose']);

  host.dispose();
});

test('scenario 2: the configuration survives a restart', async () => {
  const host = createHost();
  await host.request('POST', {
    variables: [
      { name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true },
      { name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true },
    ],
  });

  host.restart();

  const read = await host.request('GET');
  assert.equal(read.data.ok, true);
  assert.deepEqual(read.data.variables, [
    { name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true, masked: false },
    { name: 'api_token', type: 'secret', value: null, description: '', enabled: true, masked: true },
  ]);
  assert.match(host.prompt(), /- project_name \(string\) = "My App"/);

  // A second application start reads the same persisted text.
  host.restart();
  const again = await host.request('GET');
  assert.deepEqual(again.data.variables, read.data.variables);
  host.dispose();
});

test('scenario 3: a model request receives the enabled variables', async () => {
  const host = createHost({
    config: {
      variables: JSON.stringify([
        { name: 'project_name', type: 'string', value: 'My App', description: 'the product', enabled: true },
        { name: 'retries', type: 'number', value: '3', description: '', enabled: true },
        { name: 'off', type: 'string', value: 'not sent', description: '', enabled: false },
      ]),
    },
  });

  const definition = host.section();
  assert.equal(definition.name, SECTION_NAME);
  assert.equal(definition.order, SECTION_ORDER);
  assert.equal(typeof definition.text, 'function');
  // A value that contains `{{…}}` must never reach prompt interpolation.
  assert.equal(definition.interpolate, false);

  const prompt = host.prompt();
  assert.match(prompt, /## Configured variables/);
  assert.match(prompt, /- project_name \(string\) = "My App"/);
  assert.match(prompt, / {2}description: the product/);
  assert.match(prompt, /- retries \(number\) = 3/);
  assert.doesNotMatch(prompt, /not sent/);
  host.dispose();
});

test('scenario 4: a saved change applies to the next request', async () => {
  const host = createHost({
    config: { variables: JSON.stringify([{ name: 'project_name', type: 'string', value: 'Old', description: '', enabled: true }]) },
  });
  assert.match(host.prompt(), /"Old"/);

  const saved = await host.request('POST', {
    variables: [{ name: 'project_name', type: 'string', value: 'New', description: '', enabled: true }],
  });
  assert.equal(saved.data.ok, true);

  const next = host.prompt();
  assert.match(next, /"New"/);
  assert.doesNotMatch(next, /"Old"/);

  // Disabling the only variable withdraws the section instead of sending stale text.
  await host.request('POST', {
    variables: [{ name: 'project_name', type: 'string', value: 'New', description: '', enabled: false }],
  });
  assert.equal(host.prompt(), '');
  host.dispose();
});

test('scenario 5a: a malformed stored configuration does not break the session', async () => {
  const host = createHost({ config: { variables: '{not json' } });

  const prompt = host.prompt();
  assert.match(prompt, /Variable configuration notice/);
  assert.match(prompt, /stored_invalid/);

  const read = await host.request('GET');
  assert.equal(read.data.ok, true);
  assert.deepEqual(read.data.variables, []);
  assert.equal(read.data.loadError.code, 'stored_invalid');

  // The page can still replace the broken configuration.
  const fixed = await host.request('POST', {
    variables: [{ name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true }],
  });
  assert.equal(fixed.data.ok, true);
  assert.match(host.prompt(), /"My App"/);
  host.dispose();
});

test('scenario 5b: invalid entries are skipped and reported, valid ones still reach the model', async () => {
  const host = createHost({
    config: {
      variables: JSON.stringify([
        { name: 'good', type: 'string', value: 'kept', description: '', enabled: true },
        { name: 'bad', type: 'date', value: 'x', description: '', enabled: true },
        { name: 'empty', type: 'string', value: '', description: '', enabled: true },
      ]),
    },
  });

  const prompt = host.prompt();
  assert.match(prompt, /- good \(string\) = "kept"/);
  assert.match(prompt, /Variable configuration notice: 2 variable entries/);
  assert.match(prompt, /bad \(invalid_type\)/);
  assert.match(prompt, /empty \(empty_value\)/);

  const read = await host.request('GET');
  assert.deepEqual(read.data.variables.map((item) => item.name), ['good']);
  assert.deepEqual(read.data.issues.map((item) => item.code), ['invalid_type', 'empty_value']);
  host.dispose();
});

test('scenario 5c: an unreadable configuration yields a diagnostic, never a throw', async () => {
  const host = createHost({ entryThrows: true, config: { variables: '[]' } });

  const prompt = host.prompt();
  assert.match(prompt, /stored_unreadable/);

  const read = await host.request('GET');
  assert.equal(read.data.ok, true);
  assert.equal(read.data.loadError.code, 'stored_unreadable');
  host.dispose();
});

test('scenario 5d: an invalid submission is refused and nothing is persisted', async () => {
  const host = createHost({
    config: { variables: JSON.stringify([{ name: 'kept', type: 'string', value: 'v', description: '', enabled: true }]) },
  });

  const refused = await host.request('POST', {
    variables: [
      { name: 'kept', type: 'string', value: 'v', description: '', enabled: true },
      { name: 'kept', type: 'string', value: 'duplicate', description: '', enabled: true },
      { name: '1bad', type: 'string', value: 'v', description: '', enabled: true },
      { name: 'empty', type: 'string', value: '   ', description: '', enabled: true },
      { name: 'when', type: 'date', value: 'v', description: '', enabled: true },
      { name: 'count', type: 'number', value: 'many', description: '', enabled: true },
    ],
  });
  assert.equal(refused.status, 400);
  assert.equal(refused.data.ok, false);
  assert.equal(refused.data.code, 'VALIDATION_FAILED');
  assert.deepEqual(refused.data.errors.map((item) => item.code), [
    'duplicate_name', 'invalid_name', 'empty_value', 'invalid_type', 'invalid_number',
  ]);
  assert.deepEqual(refused.data.errors.map((item) => item.index), [1, 2, 3, 4, 5]);
  assert.equal(JSON.parse(host.saved()).length, 1);

  const malformed = await host.request('POST', '{not json');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.data.code, 'BAD_REQUEST');

  const wrongShape = await host.request('POST', { variables: 'nope' });
  assert.equal(wrongShape.status, 400);
  host.dispose();
});

test('scenario 5e: a failing persistence keeps the session and the stored configuration', async () => {
  const host = createHost({
    persistError: new Error('Configuration entry is no longer available'),
    config: { variables: JSON.stringify([{ name: 'kept', type: 'string', value: 'v', description: '', enabled: true }]) },
  });

  const failed = await host.request('POST', {
    variables: [{ name: 'kept', type: 'string', value: 'changed', description: '', enabled: true }],
  });
  assert.equal(failed.status, 500);
  assert.equal(failed.data.code, 'PERSIST_FAILED');
  assert.match(failed.data.message, /保存失败/);
  assert.match(host.prompt(), /"v"/);
  assert.equal(JSON.parse(host.saved())[0].value, 'v');
  host.dispose();
});

test('a secret reaches the model but never the browser or an error', async () => {
  const host = createHost();

  const saved = await host.request('POST', {
    variables: [{ name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true }],
  });
  assert.equal(saved.data.ok, true);
  assert.equal(saved.data.variables[0].value, null);
  assert.equal(saved.data.variables[0].masked, true);
  assert.doesNotMatch(JSON.stringify(saved.data), new RegExp(SECRET));

  const read = await host.request('GET');
  assert.doesNotMatch(JSON.stringify(read.data), new RegExp(SECRET));
  assert.match(host.prompt(), new RegExp(`- api_token \\(secret\\) = "${SECRET}"`));

  // An untouched secret saves with `value: null` and keeps its stored value.
  const kept = await host.request('POST', {
    variables: [
      { name: 'api_token', type: 'secret', value: null, description: '', enabled: true },
      { name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true },
    ],
  });
  assert.equal(kept.data.ok, true);
  assert.equal(JSON.parse(host.saved())[0].value, SECRET);

  // A refused write names rows and codes, never a value.
  const refused = await host.request('POST', {
    variables: [{ name: 'api_token', type: 'secret', value: SECRET }, { name: 'api_token', type: 'secret', value: SECRET }],
  });
  assert.equal(refused.status, 400);
  assert.doesNotMatch(JSON.stringify(refused.data), new RegExp(SECRET));
  host.dispose();
});

test('a stored secret is revealed by name on request only, while the list stays masked', async () => {
  const host = createHost({
    config: {
      variables: JSON.stringify([
        { name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true },
        { name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true },
      ]),
    },
  });
  // The list never carries the value.
  const list = await host.request('GET');
  assert.doesNotMatch(JSON.stringify(list.data), new RegExp(SECRET));
  assert.equal(list.data.variables[0].masked, true);
  assert.equal(list.data.variables[0].value, null);

  // Opening a secret for editing asks for that one value.
  const revealed = await host.request('GET', undefined, `?reveal=${encodeURIComponent('api_token')}`);
  assert.equal(revealed.status, 200);
  assert.equal(revealed.data.ok, true);
  assert.equal(revealed.data.value, SECRET);

  // Only secrets can be revealed, and a miss does not echo a value.
  const plain = await host.request('GET', undefined, `?reveal=${encodeURIComponent('project_name')}`);
  assert.equal(plain.status, 404);
  assert.equal(plain.data.code, 'NOT_FOUND');
  const missing = await host.request('GET', undefined, `?reveal=${encodeURIComponent('nope')}`);
  assert.equal(missing.status, 404);
  assert.doesNotMatch(JSON.stringify(missing.data), new RegExp(SECRET));
  host.dispose();
});

test('the plugin stays useful when an optional service is missing', async () => {
  const noPrompt = createHost({ services: { systemPrompt: false } });
  assert.equal(noPrompt.prompt(), null);
  const saved = await noPrompt.request('POST', {
    variables: [{ name: 'a', type: 'string', value: 'v', description: '', enabled: true }],
  });
  assert.equal(saved.data.ok, true);
  noPrompt.dispose();

  const noConnection = createHost({
    services: { connection: false },
    config: { variables: JSON.stringify([{ name: 'a', type: 'string', value: 'v', description: '', enabled: true }]) },
  });
  assert.match(noConnection.prompt(), /- a \(string\) = "v"/);
  await assert.rejects(() => noConnection.request('GET'), /route is not registered/);
  noConnection.dispose();

  const noEditor = createHost({ services: { configEditor: false } });
  const refused = await noEditor.request('POST', {
    variables: [{ name: 'a', type: 'string', value: 'v', description: '', enabled: true }],
  });
  assert.equal(refused.status, 503);
  assert.equal(refused.data.code, 'PERSIST_UNAVAILABLE');
  noEditor.dispose();
});

test('saving restarts the plugin once and keeps the route available', async () => {
  const host = createHost();
  const saved = await host.request('POST', {
    variables: [{ name: 'a', type: 'string', value: 'v', description: '', enabled: true }],
  });
  assert.equal(saved.data.ok, true);
  assert.equal(host.state.restarts, 1);
  const read = await host.request('GET');
  assert.equal(read.data.variables.length, 1);
  host.dispose();
});
