import assert from 'node:assert/strict';
import test from 'node:test';

import { createHost } from './helpers/fake-host.mjs';
import { mountPage } from './helpers/client-harness.mjs';
import { byTestId, findAll, textOf } from './helpers/mini-react.mjs';

const SECRET = 'sk-do-not-leak-9f3a';
const SECRET_MASK = '••••••••••';

/** Route the page's fetch calls to the fake Host. */
function fetchFromHost(host, { dropPostResponse = false } = {}) {
  return async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    const query = typeof url === 'string' && url.includes('?') ? url.slice(url.indexOf('?')) : '';
    const { status, data } = await host.request(method, body, query);
    // The Host reloads the plugin while it writes; a dropped response models a
    // connection that closes after the write landed.
    if (dropPostResponse && method === 'POST') throw new Error('network closed');
    return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  };
}

const rows = (tree) => findAll(byTestId(tree, 'list') ?? tree, (element) => typeof element.props?.['data-testid'] === 'string'
  && /^row-\d+$/.test(element.props['data-testid']));

const nameOfRow = (tree, position) => {
  const row = rows(tree)[position];
  return textOf(findAll(row, (element) => typeof element.props?.className === 'string' && element.props.className === 'dshv-name')[0]);
};

async function fill(page, tree, id, value) {
  byTestId(tree, id).props.onChange({ target: { value } });
  return page.harness.settle();
}

/** Add one variable through the form and return the settled tree. */
async function addVariable(page, tree, { name, value, type = 'string', description }) {
  if (byTestId(tree, 'form') !== undefined) byTestId(tree, 'cancel').props.onClick();
  tree = await page.harness.settle();
  byTestId(tree, 'add').props.onClick();
  tree = await page.harness.settle();
  tree = await fill(page, tree, 'field-name', name);
  if (type !== 'string') tree = await fill(page, tree, 'field-type', type);
  tree = await fill(page, tree, 'field-value', value);
  if (description !== undefined) tree = await fill(page, tree, 'field-description', description);
  byTestId(tree, 'commit').props.onClick();
  return page.harness.settle();
}

test('the plugin registers the settings page and its navigation icon', async () => {
  const page = mountPage({ fetchImpl: fetchFromHost(createHost()) });
  assert.equal(page.section.name, 'settings.section');
  assert.equal(page.section.id, 'dsh-variable');
  assert.equal(typeof page.section.label, 'function');
  assert.equal(page.section.label(), '变量配置');
  assert.ok(page.registrations.some((entry) => entry.name === 'settings.section.icon' && entry.id === 'dsh-variable'));
  await page.restore();

  const english = mountPage({ locale: 'en', fetchImpl: fetchFromHost(createHost()) });
  assert.equal(english.section.label(), 'Variables');
  await english.restore();
});

test('the page lists the stored variables and masks a secret', async () => {
  const host = createHost({
    config: {
      variables: JSON.stringify([
        { name: 'project_name', type: 'string', value: 'My App', description: 'the product', enabled: true },
        { name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true },
        { name: 'off', type: 'string', value: 'hidden', description: '', enabled: false },
      ]),
    },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  const tree = await page.harness.settle();

  assert.equal(rows(tree).length, 3);
  assert.equal(byTestId(tree, 'value-0'), undefined, 'values are not shown in the list');
  assert.equal(textOf(byTestId(tree, 'desc-0')), 'the product');
  assert.equal(textOf(byTestId(tree, 'desc-1')), '—', 'an empty description keeps the second row');
  assert.equal(byTestId(tree, 'toggle-2').props['aria-checked'], 'false');
  assert.equal(byTestId(tree, 'toggle-0').props['aria-checked'], 'true');
  assert.equal(textOf(byTestId(tree, 'count')), '3 / 100 条');
  assert.equal(byTestId(tree, 'toggle-1').props['aria-label'], '启用 api_token');
  assert.doesNotMatch(JSON.stringify(tree), new RegExp(SECRET));

  // One variable is two rows: name+type and actions; then the description.
  const cells = (byTestId(tree, 'row-0').props.children ?? [])
    .filter((child) => typeof child?.props?.className === 'string' && child.props.className.includes('dshv-cell'))
    .map((child) => child.props.className);
  assert.deepEqual(cells, [
    'dshv-cell dshv-cell-name',
    'dshv-cell dshv-cell-actions',
    'dshv-cell dshv-cell-desc',
  ]);
  assert.equal(byTestId(tree, 'value-0'), undefined, 'values are not shown in the list');
  assert.equal(JSON.stringify(tree).includes('My App'), false, 'no actual value appears in the list');
  assert.equal(JSON.stringify(tree).includes('"hidden"'), false, 'no disabled variable value appears in the list');
  assert.equal(tree.props.children.some((child) => typeof child?.props?.className === 'string' && child.props.className.includes('已停用')), false);
  assert.equal(textOf(byTestId(tree, 'desc-0')), 'the product');
  assert.equal(textOf(byTestId(tree, 'desc-1')), '—', 'an empty description keeps the second row');
  await page.restore();
});

test('the page top explains that Minimal and Chat modes do not inject variables', async () => {
  const page = mountPage({ fetchImpl: fetchFromHost(createHost()) });
  const tree = await page.harness.settle();
  assert.match(textOf(byTestId(tree, 'mode-note')), /极简模式和对话模式不注入变量/);
  assert.equal(byTestId(tree, 'list-scroll') !== undefined, true, 'only the list area scrolls');
  const rootChildren = byTestId(tree, 'root').props.children;
  const scrollIndex = rootChildren.findIndex((child) => child?.props?.['data-testid'] === 'list-scroll');
  const toolbarIndex = rootChildren.findIndex((child) => findAll(child, (element) => element.props?.['data-testid'] === 'add').length > 0);
  assert.ok(toolbarIndex >= 0 && toolbarIndex < scrollIndex, 'the Add button row stays above the scrolling list');
  await page.restore();
});

test('shows 10 variables per page with previous and next controls', async () => {
  const variables = Array.from({ length: 23 }, (_, index) => ({
    name: `var_${String(index + 1).padStart(2, '0')}`,
    type: 'string',
    value: `v${index + 1}`,
    description: `desc ${index + 1}`,
    enabled: true,
  }));
  const host = createHost({ config: { variables: JSON.stringify(variables) } });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  assert.equal(rows(tree).length, 10);
  assert.equal(textOf(byTestId(tree, 'page-info')), '第 1 / 3 页（共 23 条）');
  assert.equal(byTestId(tree, 'prev-page').props.disabled, true);
  assert.equal(findAll(byTestId(tree, 'list-scroll'), (element) => element.props?.['data-testid'] === 'pager').length, 0, 'the pager stays outside the scrolling list');
  assert.equal(nameOfRow(tree, 0), 'var_01');

  byTestId(tree, 'next-page').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 10);
  assert.equal(textOf(byTestId(tree, 'page-info')), '第 2 / 3 页（共 23 条）');
  assert.equal(byTestId(tree, 'prev-page').props.disabled, false);
  assert.equal(nameOfRow(tree, 0), 'var_11');

  byTestId(tree, 'next-page').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 3);
  assert.equal(byTestId(tree, 'next-page').props.disabled, true);

  byTestId(tree, 'prev-page').props.onClick();
  tree = await page.harness.settle();
  assert.equal(textOf(byTestId(tree, 'page-info')), '第 2 / 3 页（共 23 条）');
  await page.restore();
});

test('fuzzy search matches variable name and description, case-insensitively', async () => {
  const host = createHost({
    config: {
      variables: JSON.stringify([
        { name: 'DM_URL', type: 'string', value: 'v1', description: '达梦数据库JDBC URL地址', enabled: true },
        { name: 'DB_USER', type: 'string', value: 'v2', description: 'Database account', enabled: true },
        { name: 'API_TOKEN', type: 'string', value: 'v3', description: '访问令牌', enabled: true },
      ]),
    },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  const search = (query) => {
    byTestId(tree, 'search').props.onChange({ target: { value: query } });
    return page.harness.settle();
  };

  // Case-insensitive substring in the name.
  tree = await search('dm_');
  assert.equal(rows(tree).length, 1);
  assert.equal(nameOfRow(tree, 0), 'DM_URL');

  // Substring in the description.
  tree = await search('数据库');
  assert.equal(rows(tree).length, 1);
  assert.equal(nameOfRow(tree, 0), 'DM_URL');

  // Multiple tokens may span name and description.
  tree = await search('db account');
  assert.equal(rows(tree).length, 1);
  assert.equal(nameOfRow(tree, 0), 'DB_USER');

  // Case-insensitive description search.
  tree = await search('ACCOUNT');
  assert.equal(rows(tree).length, 1);

  // No matches.
  tree = await search('nonexistent');
  assert.equal(byTestId(tree, 'search-empty') !== undefined, true);
  assert.equal(byTestId(tree, 'list'), undefined);

  // Clearing restores the full list.
  byTestId(tree, 'search-clear').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 3);
  await page.restore();
});

test('search and pagination work together and editing uses the original row index', async () => {
  const variables = Array.from({ length: 14 }, (_, index) => ({
    name: index === 12 ? 'target_alpha' : `other_${String(index + 1).padStart(2, '0')}`,
    type: 'string',
    value: `v${index + 1}`,
    description: index === 12 ? 'special description' : '普通变量',
    enabled: true,
  }));
  const host = createHost({ config: { variables: JSON.stringify(variables) } });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  byTestId(tree, 'next-page').props.onClick();
  tree = await page.harness.settle();
  assert.equal(textOf(byTestId(tree, 'page-info')), '第 2 / 2 页（共 14 条）');

  byTestId(tree, 'search').props.onChange({ target: { value: 'alpha' } });
  tree = await page.harness.settle();
  assert.equal(textOf(byTestId(tree, 'page-info')), '第 1 / 1 页（共 1 条）');
  assert.equal(rows(tree).length, 1);

  // Editing the only filtered row must update index 12 in the full list.
  byTestId(tree, 'edit-12').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'field-value').props.value, 'v13');
  tree = await fill(page, tree, 'field-value', 'updated');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();
  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  assert.equal(JSON.parse(host.saved())[12].value, 'updated');
  await page.restore();
});

test('add, edit, delete and save through the page', async () => {
  const host = createHost();
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();
  assert.ok(byTestId(tree, 'empty'));
  assert.equal(byTestId(tree, 'reset').props.disabled, true, 'nothing to discard yet');

  // Add one variable.
  byTestId(tree, 'add').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'add').props.disabled, true, 'the open form locks the list');
  assert.equal(byTestId(tree, 'dialog-mask') !== undefined, true, 'the form opens as a dialog');
  assert.equal(findAll(tree, (element) => element.props?.role === 'dialog').length, 1);
  assert.equal(byTestId(tree, 'field-enabled'), undefined, 'no enable switch in the dialog');
  assert.equal(textOf(byTestId(tree, 'label-name')), '名称：');
  assert.equal(textOf(byTestId(tree, 'label-value')), '值：');
  assert.equal(textOf(byTestId(tree, 'label-desc')), '说明：');
  assert.match(textOf(byTestId(tree, 'form-hint')), /保存/);
  // Four dialog rows: name+type, value, description, actions.
  const grid = findAll(byTestId(tree, 'form'), (element) => element.props?.className === 'dshv-form-grid')[0];
  const rowsOfForm = (grid.props.children ?? []).filter((child) => typeof child?.props?.className === 'string' && child.props.className === 'dshv-form-row');
  assert.equal(rowsOfForm.length, 4, 'four aligned content rows');
  assert.deepEqual(rowsOfForm.map((row) => row.props['data-testid']), ['row-name', 'row-value', 'row-desc', 'row-actions']);
  assert.deepEqual(
    (grid.props.children ?? []).filter((child) => typeof child?.props?.className === 'string' && child.props.className === 'dshv-form-label').map((label) => textOf(label)),
    ['名称：', '值：', '说明：', ''],
    'each label sits directly before its own row',
  );
  assert.equal(rowsOfForm[1].props.children.length, 1, 'the value row has just the full-width control');
  assert.equal(rowsOfForm[3].props.children.length, 1, 'the actions row has only the Save button');
  assert.equal(findAll(tree, (element) => typeof element.props?.className === 'string' && element.props.className.includes('dshv-label')).length, 0, 'the form carries no label rows');
  assert.deepEqual(
    findAll(byTestId(tree, 'field-type'), (element) => element.type === 'option').map((option) => option.props.value),
    ['string', 'number', 'boolean', 'secret'],
  );
  tree = await fill(page, tree, 'field-name', 'project_name');
  tree = await fill(page, tree, 'field-value', 'My App');
  tree = await fill(page, tree, 'field-description', 'the product');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 1);
  assert.ok(byTestId(tree, 'unsaved'));
  assert.equal(byTestId(tree, 'toggle-0').props['aria-checked'], 'true', 'a new variable defaults to enabled');
  assert.equal(host.saved(), undefined, 'nothing is persisted before Save');

  // Edit it.
  byTestId(tree, 'edit-0').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'field-name'), undefined, 'an existing variable name is not editable');
  assert.equal(byTestId(tree, 'field-type'), undefined, 'an existing variable type is not editable');
  assert.equal(textOf(byTestId(tree, 'field-name-static')), 'project_name');
  assert.equal(textOf(byTestId(tree, 'field-type-static')), '字符串');
  assert.equal(byTestId(tree, 'field-value').props.value, 'My App', 'the edit dialog shows the actual value');
  tree = await fill(page, tree, 'field-value', 'Renamed App');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'value-0'), undefined, 'the list never shows the actual value');

  // Add a second one, then delete it through a confirmation dialog.
  tree = await addVariable(page, tree, { name: 'retries', value: '3', type: 'number' });
  assert.equal(rows(tree).length, 2);
  byTestId(tree, 'remove-1').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 2, 'deleting asks first');
  assert.equal(byTestId(tree, 'confirm-dialog').props.role, 'dialog');
  assert.match(textOf(byTestId(tree, 'confirm-message')), /retries/);
  // Cancel keeps the row and closes the dialog.
  byTestId(tree, 'cancel-remove').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'confirm-dialog'), undefined);
  assert.equal(rows(tree).length, 2);
  // Again, then confirm.
  byTestId(tree, 'remove-1').props.onClick();
  tree = await page.harness.settle();
  byTestId(tree, 'confirm-remove-1').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 1);

  // Save.
  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  assert.equal(textOf(byTestId(tree, 'notice')), '已保存，后续请求将使用新的变量配置。');
  assert.equal(byTestId(tree, 'unsaved'), undefined);
  assert.deepEqual(JSON.parse(host.saved()), [
    { name: 'project_name', type: 'string', value: 'Renamed App', description: 'the product', enabled: true },
  ]);
  assert.match(host.prompt(), /- project_name \(string\) = "Renamed App"/);

  // After saving, reopening the edit dialog shows the saved value.
  byTestId(tree, 'edit-0').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'field-value').props.value, 'Renamed App');
  byTestId(tree, 'cancel').props.onClick();
  await page.restore();
});

test('the form refuses invalid input before it joins the list', async () => {
  const host = createHost({
    config: { variables: JSON.stringify([{ name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true }]) },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  const attempt = async (name, value, type = 'string') => {
    if (byTestId(tree, 'form') !== undefined) byTestId(tree, 'cancel').props.onClick();
    tree = await page.harness.settle();
    byTestId(tree, 'add').props.onClick();
    tree = await page.harness.settle();
    tree = await fill(page, tree, 'field-name', name);
    if (type !== 'string') tree = await fill(page, tree, 'field-type', type);
    tree = await fill(page, tree, 'field-value', value);
    byTestId(tree, 'commit').props.onClick();
    tree = await page.harness.settle();
    return tree;
  };

  tree = await attempt('project_name', 'other');
  assert.match(textOf(byTestId(tree, 'error-name')), /变量名称重复/);
  assert.equal(byTestId(tree, 'field-name').props['aria-invalid'], 'true');

  tree = await attempt('1bad', 'x');
  assert.match(textOf(byTestId(tree, 'error-name')), /变量名称不合法/);

  tree = await attempt('empty', '   ');
  assert.match(textOf(byTestId(tree, 'error-value')), /变量值不能为空/);

  tree = await attempt('count', 'many', 'number');
  assert.match(textOf(byTestId(tree, 'error-value')), /不是有效的数字/);

  tree = await attempt('flag', 'maybe', 'boolean');
  assert.match(textOf(byTestId(tree, 'error-value')), /true 或 false/);

  assert.equal(rows(tree).length, 1, 'no invalid row joined the list');
  assert.equal(host.state.restarts, 0, 'nothing was sent to the Host');
  await page.restore();
});

test('a secret the user types stays masked in the list and reaches the model on save', async () => {
  const host = createHost();
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  tree = await addVariable(page, tree, { name: 'api_token', value: SECRET, type: 'secret' });
  assert.equal(byTestId(tree, 'value-0'), undefined, 'a newly typed secret is not shown in the list');
  assert.doesNotMatch(JSON.stringify(tree), new RegExp(SECRET));
  assert.equal(host.saved(), undefined);

  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  assert.equal(textOf(byTestId(tree, 'notice')), '已保存，后续请求将使用新的变量配置。');
  assert.equal(JSON.parse(host.saved())[0].value, SECRET);
  assert.match(host.prompt(), new RegExp(`- api_token \\(secret\\) = "${SECRET}"`));
  assert.doesNotMatch(JSON.stringify(tree), new RegExp(SECRET));

  // The edit dialog loads the stored secret as dots, with a button to reveal it.
  byTestId(tree, 'edit-0').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'field-value').props.value, SECRET_MASK);
  assert.equal(byTestId(tree, 'field-value').props.readOnly, true, 'the masked value is not editable until shown');
  assert.equal(byTestId(tree, 'reveal').props['aria-pressed'], 'false');
  assert.ok(byTestId(tree, 'reveal').props.className.includes('dshv-form-reveal'), 'the reveal button shares the type control width');
  byTestId(tree, 'reveal').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'field-value').props.type, 'text');
  assert.equal(byTestId(tree, 'field-value').props.value, SECRET);
  assert.equal(byTestId(tree, 'field-value').props.readOnly, false);
  assert.equal(byTestId(tree, 'reveal').props['aria-pressed'], 'true');
  byTestId(tree, 'cancel').props.onClick();
  await page.restore();
});

test('a secret row keeps its stored value when it is saved untouched', async () => {
  const host = createHost({
    config: {
      variables: JSON.stringify([
        { name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true },
        { name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true },
      ]),
    },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  byTestId(tree, 'edit-1').props.onClick();
  tree = await page.harness.settle();
  tree = await fill(page, tree, 'field-value', 'Renamed App');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();

  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  assert.equal(textOf(byTestId(tree, 'notice')), '已保存，后续请求将使用新的变量配置。');
  const stored = JSON.parse(host.saved());
  assert.equal(stored[0].value, SECRET);
  assert.equal(stored[1].value, 'Renamed App');
  assert.doesNotMatch(JSON.stringify(tree), new RegExp(SECRET));
  await page.restore();
});

test('a stored secret is loaded as dots in the edit dialog and can be shown', async () => {
  const host = createHost({
    config: { variables: JSON.stringify([{ name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true }]) },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  byTestId(tree, 'edit-0').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'field-value').props.value, SECRET_MASK);
  assert.equal(byTestId(tree, 'field-value').props.readOnly, true);
  assert.equal(byTestId(tree, 'reveal').props['aria-pressed'], 'false');
  byTestId(tree, 'reveal').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'field-value').props.type, 'text');
  assert.equal(byTestId(tree, 'field-value').props.value, SECRET);
  assert.equal(byTestId(tree, 'reveal').props['aria-pressed'], 'true');

  // The name and type are fixed while editing; the value is still editable.
  assert.equal(byTestId(tree, 'field-name'), undefined);
  assert.equal(byTestId(tree, 'field-type'), undefined);
  assert.equal(textOf(byTestId(tree, 'field-name-static')), 'api_token');
  assert.equal(textOf(byTestId(tree, 'field-type-static')), '敏感');
  tree = await fill(page, tree, 'field-value', 'rotated-secret');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'draft-error'), undefined);
  assert.equal(rows(tree).length, 1);
  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  const stored = JSON.parse(host.saved());
  assert.equal(stored[0].name, 'api_token');
  assert.equal(stored[0].value, 'rotated-secret');
  await page.restore();
});

test('a revealed secret committed unchanged stays masked and is not reported as a value change', async () => {
  const host = createHost({
    config: { variables: JSON.stringify([{ name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true }]) },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  byTestId(tree, 'edit-0').props.onClick();
  tree = await page.harness.settle();
  tree = await fill(page, tree, 'field-description', '令牌说明');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();

  byTestId(tree, 'reset').props.onClick();
  tree = await page.harness.settle();
  const lines = findAll(tree, (element) => element.props?.['data-testid'] === 'discard-change').map((element) => textOf(element));
  assert.deepEqual(lines, ['修改「api_token」：说明']);
  assert.doesNotMatch(JSON.stringify(lines), new RegExp(SECRET));
  byTestId(tree, 'cancel-discard').props.onClick();
  await page.restore();
});

test('secrets of different lengths all show the same ten dots until they are revealed', async () => {
  const host = createHost({
    config: {
      variables: JSON.stringify([
        { name: 'short', type: 'secret', value: 'x', description: '', enabled: true },
        { name: 'long_one', type: 'secret', value: 'a-very-long-secret-value-1234567890', description: '', enabled: true },
      ]),
    },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  for (const index of [0, 1]) {
    byTestId(tree, `edit-${index}`).props.onClick();
    tree = await page.harness.settle();
    const masked = byTestId(tree, 'field-value');
    assert.equal(masked.props.value, SECRET_MASK);
    assert.equal(masked.props.value.length, 10);
    assert.equal(masked.props.readOnly, true);
    // Reveal, then hide again: the field returns to the same ten dots.
    byTestId(tree, 'reveal').props.onClick();
    tree = await page.harness.settle();
    assert.notEqual(byTestId(tree, 'field-value').props.value, SECRET_MASK);
    byTestId(tree, 'reveal').props.onClick();
    tree = await page.harness.settle();
    assert.equal(byTestId(tree, 'field-value').props.value, SECRET_MASK);
    byTestId(tree, 'cancel').props.onClick();
    tree = await page.harness.settle();
  }
  await page.restore();
});

test('a secret that cannot be loaded keeps the leave-empty fallback', async () => {
  const host = createHost({
    config: { variables: JSON.stringify([{ name: 'api_token', type: 'secret', value: SECRET, description: '', enabled: true }]) },
  });
  const fetchImpl = async (url, init = {}) => {
    if (typeof url === 'string' && url.includes('?reveal=')) {
      return new Response(JSON.stringify({ ok: false, code: 'stored_unreadable', message: '读取变量配置失败。' }), {
        status: 500, headers: { 'content-type': 'application/json' },
      });
    }
    return fetchFromHost(host)(url, init);
  };
  const page = mountPage({ fetchImpl });
  let tree = await page.harness.settle();

  byTestId(tree, 'edit-0').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'field-value').props.value, '');
  assert.equal(byTestId(tree, 'reveal'), undefined);
  assert.match(textOf(byTestId(tree, 'secret-error')), /读取敏感值失败/);
  assert.match(byTestId(tree, 'field-value').props.placeholder, /留空表示保留原值/);
  // Name and type stay read-only; the description can still be edited, and an
  // empty value keeps the stored secret.
  assert.equal(byTestId(tree, 'field-name'), undefined);
  assert.equal(byTestId(tree, 'field-type'), undefined);
  tree = await fill(page, tree, 'field-description', '新的说明');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'draft-error'), undefined);
  assert.equal(rows(tree).length, 1);
  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  const stored = JSON.parse(host.saved());
  assert.equal(stored[0].value, SECRET);
  assert.equal(stored[0].description, '新的说明');
  await page.restore();
});

test('discarding unsaved changes asks in a dialog that lists what changes', async () => {
  const host = createHost({
    config: { variables: JSON.stringify([{ name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true }]) },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  tree = await addVariable(page, tree, { name: 'retries', value: '3', type: 'number' });
  assert.equal(rows(tree).length, 2);

  byTestId(tree, 'reset').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 2);
  assert.equal(byTestId(tree, 'discard-dialog').props.role, 'dialog');
  const changes = findAll(tree, (element) => element.props?.['data-testid'] === 'discard-change');
  assert.equal(changes.length, 1);
  assert.match(textOf(changes[0]), /新增「retries」（数字）/);

  // Cancel keeps the local list.
  byTestId(tree, 'cancel-discard').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'discard-dialog'), undefined);
  assert.equal(rows(tree).length, 2);
  assert.ok(byTestId(tree, 'unsaved'));

  // Again, then confirm: the stored list is read again.
  byTestId(tree, 'reset').props.onClick();
  tree = await page.harness.settle();
  byTestId(tree, 'confirm-discard').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 1, 'the stored list is read again');
  assert.equal(byTestId(tree, 'unsaved'), undefined);
  await page.restore();
});

test('the discard dialog summarizes modified fields, removals and additions, capped at five lines', async () => {
  const variables = Array.from({ length: 8 }, (_, index) => ({
    name: `v${index + 1}`, type: 'string', value: `old${index + 1}`, description: '', enabled: true,
  }));
  const host = createHost({ config: { variables: JSON.stringify(variables) } });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  let tree = await page.harness.settle();

  // Description change on v1.
  byTestId(tree, 'edit-0').props.onClick();
  tree = await page.harness.settle();
  tree = await fill(page, tree, 'field-description', 'changed desc');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();
  // Value change on v2.
  byTestId(tree, 'edit-1').props.onClick();
  tree = await page.harness.settle();
  tree = await fill(page, tree, 'field-value', 'new value');
  byTestId(tree, 'commit').props.onClick();
  tree = await page.harness.settle();
  // Enabled-state change on v3.
  byTestId(tree, 'toggle-2').props.onClick();
  tree = await page.harness.settle();
  // Description changes on v5 and v6.
  for (const index of [4, 5]) {
    byTestId(tree, `edit-${index}`).props.onClick();
    tree = await page.harness.settle();
    tree = await fill(page, tree, 'field-description', `description ${index + 1}`);
    byTestId(tree, 'commit').props.onClick();
    tree = await page.harness.settle();
  }
  // Remove v4 through the confirmation dialog.
  byTestId(tree, 'remove-3').props.onClick();
  tree = await page.harness.settle();
  byTestId(tree, 'confirm-remove-3').props.onClick();
  tree = await page.harness.settle();
  // Add a new variable.
  tree = await addVariable(page, tree, { name: 'new_var', value: 'x' });

  byTestId(tree, 'reset').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'discard-dialog').props.role, 'dialog');
  const lines = findAll(tree, (element) => element.props?.['data-testid'] === 'discard-change').map((element) => textOf(element));
  assert.deepEqual(lines, [
    '修改「v1」：说明',
    '修改「v2」：值',
    '修改「v3」：启用状态',
    '删除「v4」',
    '修改「v5」：说明',
  ]);
  assert.equal(lines.length, 5, 'only five change lines are shown');
  assert.match(textOf(byTestId(tree, 'discard-more')), /…/);
  assert.match(textOf(byTestId(tree, 'discard-more')), /2/);

  // Confirm restores the saved eight-variable list.
  byTestId(tree, 'confirm-discard').props.onClick();
  tree = await page.harness.settle();
  assert.equal(rows(tree).length, 8);
  assert.equal(byTestId(tree, 'unsaved'), undefined);
  assert.equal(byTestId(tree, 'discard-dialog'), undefined);
  await page.restore();
});

test('a refused save shows the reason and marks the offending rows', async () => {
  const host = createHost();
  const fetchImpl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'GET') return fetchFromHost(host)(url, init);
    return new Response(JSON.stringify({
      ok: false,
      code: 'VALIDATION_FAILED',
      message: '变量数量超过上限 100 条。',
      errors: [
        { code: 'too_many_variables', index: -1, name: '', message: '变量数量超过上限 100 条。', messageEn: 'too many' },
        { code: 'duplicate_name', index: 1, name: 'project_name', message: '变量名称重复。', messageEn: 'duplicate' },
      ],
    }), { status: 400, headers: { 'content-type': 'application/json' } });
  };
  const page = mountPage({ fetchImpl });
  let tree = await page.harness.settle();

  tree = await addVariable(page, tree, { name: 'project_name', value: 'v' });
  tree = await addVariable(page, tree, { name: 'retries', value: 'v' });

  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  assert.match(textOf(byTestId(tree, 'notice')), /变量数量超过上限/);
  assert.match(textOf(byTestId(tree, 'row-error-1')), /变量名称重复/);
  assert.equal(byTestId(tree, 'row-error-0'), undefined);
  assert.ok(byTestId(tree, 'unsaved'), 'the change stays unsaved');
  assert.equal(host.saved(), undefined);
  await page.restore();
});

test('a dropped save response is confirmed by re-reading the configuration', async () => {
  const host = createHost();
  const page = mountPage({ fetchImpl: fetchFromHost(host, { dropPostResponse: true }) });
  let tree = await page.harness.settle();

  tree = await addVariable(page, tree, { name: 'project_name', value: 'My App' });
  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  assert.equal(textOf(byTestId(tree, 'notice')), '已保存，后续请求将使用新的变量配置。');
  assert.equal(byTestId(tree, 'unsaved'), undefined);
  assert.equal(JSON.parse(host.saved()).length, 1);
  await page.restore();
});

test('a dropped save that did not land keeps the local list', async () => {
  const page = mountPage({
    fetchImpl: async (_url, init = {}) => {
      if ((init.method ?? 'GET') === 'POST') throw new Error('network closed');
      return new Response(JSON.stringify({
        ok: true, variables: [], issues: [], loadError: null, types: ['string'], limits: {},
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  let tree = await page.harness.settle();
  tree = await addVariable(page, tree, { name: 'project_name', value: 'My App' });

  byTestId(tree, 'save').props.onClick();
  tree = await page.harness.settle();
  assert.match(textOf(byTestId(tree, 'notice')), /保存结果未确认/);
  assert.equal(rows(tree).length, 1, 'the unsaved row is still there');
  assert.ok(byTestId(tree, 'unsaved'));
  await page.restore();
});

test('a failed load shows a diagnostic and keeps the page usable', async () => {
  const fetchImpl = async () => { throw new Error('HTTP 503'); };
  const page = mountPage({ fetchImpl });
  let tree = await page.harness.settle();
  assert.match(textOf(byTestId(tree, 'load-failure')), /加载变量失败/);
  assert.equal(byTestId(tree, 'add').props.disabled, true);
  assert.equal(textOf(byTestId(tree, 'reset')), '重试');

  // Retrying reads the configuration again.
  const host = createHost({
    config: { variables: JSON.stringify([{ name: 'project_name', type: 'string', value: 'My App', description: '', enabled: true }]) },
  });
  globalThis.fetch = fetchFromHost(host);
  byTestId(tree, 'reset').props.onClick();
  tree = await page.harness.settle();
  assert.equal(byTestId(tree, 'load-failure'), undefined);
  assert.equal(rows(tree).length, 1);
  await page.restore();
});

test('entries the Host could not load are shown without their values', async () => {
  const host = createHost({
    config: {
      variables: JSON.stringify([
        { name: 'good', type: 'string', value: 'kept', description: '', enabled: true },
        { name: 'bad', type: 'date', value: SECRET, description: '', enabled: true },
      ]),
    },
  });
  const page = mountPage({ fetchImpl: fetchFromHost(host) });
  const tree = await page.harness.settle();
  const issues = byTestId(tree, 'issues');
  assert.match(textOf(issues), /bad/);
  assert.match(textOf(issues), /不支持的变量类型/);
  assert.match(textOf(issues), /保存后这些条目会被移除/);
  assert.doesNotMatch(JSON.stringify(tree), new RegExp(SECRET));
  await page.restore();
});
