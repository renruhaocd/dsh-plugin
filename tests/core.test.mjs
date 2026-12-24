import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LIMITS,
  VARIABLE_TYPES,
  maskForClient,
  parseStoredVariables,
  renderLoadFailure,
  renderPromptSection,
  serializeVariables,
  validateEntry,
  validateList,
} from '../core.js';

const SECRET = 'sk-do-not-leak-9f3a';

test('accepts a complete entry and normalizes it', () => {
  const result = validateEntry({
    name: '  project_name  ',
    type: 'string',
    value: '  My App  ',
    description: '  the product  ',
    enabled: false,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.entry, {
    name: 'project_name',
    type: 'string',
    value: 'My App',
    description: 'the product',
    enabled: false,
  });
});

test('enabled defaults to true and description to an empty string', () => {
  const result = validateEntry({ name: 'flag', type: 'boolean', value: 'TRUE' });
  assert.equal(result.ok, true);
  assert.equal(result.entry.enabled, true);
  assert.equal(result.entry.description, '');
  assert.equal(result.entry.value, 'true');
});

test('rejects invalid names', () => {
  for (const name of ['', '   ', '1abc', 'has space', 'bad$char', '中文']) {
    const result = validateEntry({ name, type: 'string', value: 'x' });
    assert.equal(result.ok, false, `name ${JSON.stringify(name)} must be rejected`);
    assert.equal(result.errors[0].code, 'invalid_name');
  }
  const long = validateEntry({ name: 'a'.repeat(LIMITS.nameMaxLength + 1), type: 'string', value: 'x' });
  assert.equal(long.ok, false);
  assert.equal(long.errors[0].code, 'name_too_long');
});

test('rejects an unsupported type and an empty value', () => {
  const type = validateEntry({ name: 'when', type: 'date', value: '2026-01-01' });
  assert.equal(type.ok, false);
  assert.equal(type.errors[0].code, 'invalid_type');

  for (const value of ['', '   ', null, undefined]) {
    const empty = validateEntry({ name: 'token', type: 'string', value });
    assert.equal(empty.ok, false);
    assert.equal(empty.errors[0].code, 'empty_value');
  }
});

test('validates number and boolean values', () => {
  assert.equal(validateEntry({ name: 'n', type: 'number', value: '-3.5e2' }).ok, true);
  assert.equal(validateEntry({ name: 'n', type: 'number', value: '12abc' }).errors[0].code, 'invalid_number');
  assert.equal(validateEntry({ name: 'n', type: 'number', value: 'Infinity' }).errors[0].code, 'invalid_number');
  assert.equal(validateEntry({ name: 'b', type: 'boolean', value: 'false' }).ok, true);
  assert.equal(validateEntry({ name: 'b', type: 'boolean', value: 'yes' }).errors[0].code, 'invalid_boolean');
});

test('enforces length and count limits', () => {
  const value = validateEntry({ name: 'v', type: 'string', value: 'x'.repeat(LIMITS.valueMaxLength + 1) });
  assert.equal(value.errors[0].code, 'value_too_long');
  const description = validateEntry({
    name: 'v', type: 'string', value: 'x', description: 'd'.repeat(LIMITS.descriptionMaxLength + 1),
  });
  assert.equal(description.errors[0].code, 'description_too_long');

  const many = Array.from({ length: LIMITS.maxVariables + 1 }, (_, index) => ({
    name: `v${index}`, type: 'string', value: 'x',
  }));
  const list = validateList(many);
  assert.equal(list.ok, false);
  assert.equal(list.errors[0].code, 'too_many_variables');
});

test('reports duplicate names with the row index', () => {
  const result = validateList([
    { name: 'token', type: 'string', value: 'a' },
    { name: 'other', type: 'string', value: 'b' },
    { name: 'token', type: 'string', value: 'c' },
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'duplicate_name');
  assert.equal(result.errors[0].index, 2);
  assert.equal(result.errors[0].name, 'token');
});

test('collects one error per invalid row', () => {
  const result = validateList([
    { name: 'ok', type: 'string', value: 'a' },
    { name: '', type: 'string', value: 'b' },
    { name: 'bad', type: 'date', value: 'c' },
    { name: 'empty', type: 'string', value: '' },
  ]);
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors.map((item) => item.code), ['invalid_name', 'invalid_type', 'empty_value']);
  assert.deepEqual(result.errors.map((item) => item.index), [1, 2, 3]);
});

test('a submitted secret without a value keeps the stored one', () => {
  const previous = [{ name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true }];
  const kept = validateList([{ name: 'api_token', type: 'secret', value: null, description: '', enabled: true }], { previous });
  assert.equal(kept.ok, true);
  assert.equal(kept.entries[0].value, SECRET);

  const renamed = validateList([{ name: 'other_token', type: 'secret', value: null }], { previous });
  assert.equal(renamed.ok, false);
  assert.equal(renamed.errors[0].code, 'empty_value');
});

test('stored text survives a serialize and parse round trip', () => {
  const entries = [
    { name: 'project_name', type: 'string', value: 'My App', description: 'product', enabled: true },
    { name: 'retries', type: 'number', value: '3', description: '', enabled: false },
    { name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true },
  ];
  const loaded = parseStoredVariables(serializeVariables(entries));
  assert.equal(loaded.loadError, null);
  assert.deepEqual(loaded.issues, []);
  assert.deepEqual(loaded.entries, entries);
});

test('parsing never throws and reports a malformed document', () => {
  for (const raw of ['{not json', '42', '"text"', '{"a":1}']) {
    const loaded = parseStoredVariables(raw);
    assert.deepEqual(loaded.entries, []);
    assert.equal(loaded.loadError?.code, 'stored_invalid');
  }
  const empty = parseStoredVariables(undefined);
  assert.deepEqual(empty.entries, []);
  assert.equal(empty.loadError, null);
});

test('parsing keeps valid entries and skips invalid ones', () => {
  const loaded = parseStoredVariables(JSON.stringify([
    { name: 'good', type: 'string', value: 'a' },
    { name: 'bad type', type: 'string', value: 'b' },
    { name: 'good', type: 'string', value: 'duplicate' },
    { name: 'empty', type: 'string', value: '' },
    { name: 'also_good', type: 'boolean', value: 'true' },
  ]));
  assert.equal(loaded.loadError, null);
  assert.deepEqual(loaded.entries.map((entry) => entry.name), ['good', 'also_good']);
  assert.deepEqual(loaded.issues.map((item) => item.code), ['invalid_name', 'duplicate_name', 'empty_value']);
});

test('an array stored by hand is accepted', () => {
  const loaded = parseStoredVariables([{ name: 'from_yaml', type: 'string', value: 'v' }]);
  assert.equal(loaded.loadError, null);
  assert.equal(loaded.entries.length, 1);
});

test('the prompt section lists enabled variables only', () => {
  const text = renderPromptSection([
    { name: 'project_name', type: 'string', value: 'My App', description: 'the product', enabled: true },
    { name: 'retries', type: 'number', value: '3', description: '', enabled: true },
    { name: 'verbose', type: 'boolean', value: 'false', description: '', enabled: true },
    { name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true },
    { name: 'disabled_one', type: 'string', value: 'hidden', description: '', enabled: false },
  ]);
  assert.match(text, /^## Configured variables/);
  assert.match(text, /- project_name \(string\) = "My App"/);
  assert.match(text, / {2}description: the product/);
  assert.match(text, /- retries \(number\) = 3/);
  assert.match(text, /- verbose \(boolean\) = false/);
  assert.match(text, new RegExp(`- api_token \\(secret\\) = "${SECRET}"`));
  assert.doesNotMatch(text, /disabled_one/);
  assert.doesNotMatch(text, /hidden/);
});

test('the prompt section is empty when nothing is enabled and nothing is wrong', () => {
  assert.equal(renderPromptSection([]), '');
  assert.equal(renderPromptSection([{ name: 'a', type: 'string', value: 'v', description: '', enabled: false }]), '');
});

test('the prompt section quotes strings so braces and line breaks stay literal', () => {
  const text = renderPromptSection([
    { name: 'template', type: 'string', value: '{{cwd}}\nsecond line', description: '', enabled: true },
  ]);
  assert.match(text, /- template \(string\) = "\{\{cwd\}\}\\nsecond line"/);
});

test('skipped entries are reported without their values', () => {
  const text = renderPromptSection(
    [{ name: 'good', type: 'string', value: 'a', description: '', enabled: true }],
    [
      { code: 'invalid_type', index: 1, name: 'bad_one', message: 'x', messageEn: 'x' },
      { code: 'empty_value', index: 2, name: '', message: 'y', messageEn: 'y' },
    ],
  );
  assert.match(text, /Variable configuration notice: 2 variable entries/);
  assert.match(text, /bad_one \(invalid_type\)/);
  assert.match(text, /#3 \(empty_value\)/);
});

test('no issue or diagnostic ever carries a value', () => {
  const result = validateList([
    { name: 'api_token', type: 'secret', value: SECRET },
    { name: 'api_token', type: 'secret', value: SECRET },
    { name: 'bad', type: 'number', value: SECRET },
    { name: 'empty', type: 'secret', value: '' },
  ]);
  assert.equal(result.ok, false);
  const serialized = JSON.stringify(result.errors);
  assert.doesNotMatch(serialized, new RegExp(SECRET));
  assert.doesNotMatch(renderPromptSection([], result.errors), new RegExp(SECRET));
  assert.doesNotMatch(renderLoadFailure(), new RegExp(SECRET));
});

test('secrets are masked before they reach the browser', () => {
  const masked = maskForClient([
    { name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true },
    { name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true },
  ]);
  assert.equal(masked[0].value, null);
  assert.equal(masked[0].masked, true);
  assert.equal(masked[1].value, 'My App');
  assert.equal(masked[1].masked, false);
  assert.doesNotMatch(JSON.stringify(masked), new RegExp(SECRET));
});

test('the supported types are the documented four', () => {
  assert.deepEqual([...VARIABLE_TYPES], ['string', 'number', 'boolean', 'secret']);
});
