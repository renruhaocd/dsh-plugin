/**
 * dsh-variable — Host half.
 *
 * Owns the variables a user configures in Settings → 变量配置, persists them in
 * this plugin's own row configuration, and hands the enabled ones to the model
 * through one system-prompt section that is re-read before every model step.
 *
 * Three rules shape the code:
 *
 * 1. A variable value never reaches a log, an error message, or a diagnostic.
 *    Issues carry a code and an entry name; secrets do not even reach the browser.
 * 2. Nothing here may break a session. The prompt section is registered with
 *    `interpolate: false` and its text callback cannot throw.
 * 3. Configuration is read from the live Loader entry on every use, so a saved
 *    change applies to the next model request without restarting the application.
 */

import {
  LIMITS,
  VARIABLE_TYPES,
  maskForClient,
  parseStoredVariables,
  renderLoadFailure,
  renderPromptSection,
  serializeVariables,
  validateList,
} from './core.js';

export const name = 'dsh-variable';

/** Exact route the browser half reads and writes. */
export const ROUTE_PATH = '/api/dsh-variable/variables';

/** Stable prompt-section name: it identifies this contribution across reloads and forks. */
export const SECTION_NAME = 'dsh-variable:variables';

/** Placement after first-party guidance and before a deployment persona suffix. */
export const SECTION_ORDER = 9000;

/** Notice that precedes an updated variable list injected into a session. */
const CHANGED_NOTICE = 'The configured variables have changed; the list below replaces every earlier variable list.';

/** Row id this bundle's patch inserts; the config editor addresses the row by it. */
const ROW_ID = 'dsh-variable';

/** Read this plugin's current row configuration, preferring the live Loader entry. */
function readRowConfig(ctx, config) {
  const live = ctx.fiber?.entry?.options?.config;
  const source = live !== null && typeof live === 'object' ? { ...config, ...live } : config;
  return source !== null && typeof source === 'object' ? source : {};
}

/** Load the stored variables; the caller decides what a failure means. */
function loadVariables(ctx, config) {
  return parseStoredVariables(readRowConfig(ctx, config).variables);
}

/** Find the Loader entry the config editor may write. */
function findEntry(ctx, editor) {
  const shortId = ctx.fiber?.entry?.options?.id ?? ROW_ID;
  try {
    const found = editor.entries().find((entry) => entry?.options?.id === shortId);
    if (found !== undefined) return found;
  } catch {
    // An editor without a readable entry list falls back to this plugin's own entry.
  }
  return ctx.fiber?.entry;
}

function json(body, status = 200) {
  return Response.json(body, { status });
}

function failure(code, message, extra = {}) {
  return { ok: false, code, message, ...extra };
}

/** Translate a config-editor rejection into something the settings page can show. */
function describePersistFailure(error) {
  const detail = typeof error?.message === 'string' ? error.message : 'unknown error';
  if (detail.includes('no longer available') || detail.includes('changed during reload')) {
    return '保存失败：插件配置项在保存期间发生了变化，请重试。';
  }
  if (detail.includes('overridden by a home patch')) {
    return '保存失败：该项配置被更高层配置覆盖，无法写入。';
  }
  return `保存失败：${detail.slice(0, 200)}`;
}

/** The text of the prompt section for the current configuration; never throws. */
export function promptSectionText(ctx, config) {
  try {
    const loaded = loadVariables(ctx, config);
    // A document that could not be parsed at all is reported beside the skipped rows.
    const issues = loaded.loadError === null ? loaded.issues : [loaded.loadError, ...loaded.issues];
    return renderPromptSection(loaded.entries, issues);
  } catch {
    return renderLoadFailure();
  }
}

/**
 * Answer `GET`: the list the browser may see, plus diagnostics.
 *
 * With `?reveal=<name>` it answers one stored secret's value instead: the list
 * stays masked, and a value reaches the browser only when the user opens that
 * secret for editing. The response carries no other entry and no echo of the
 * name in an error.
 */
function handleGet(ctx, config, request) {
  let reveal = null;
  try {
    reveal = new URL(request.url).searchParams.get('reveal');
  } catch {
    reveal = null;
  }
  let loaded;
  try {
    loaded = loadVariables(ctx, config);
  } catch {
    if (reveal !== null && reveal !== '') {
      return json(failure('stored_unreadable', '读取变量配置失败，无法查看敏感值。'), 500);
    }
    return json({
      ok: true,
      variables: [],
      issues: [],
      loadError: {
        code: 'stored_unreadable',
        index: -1,
        name: '',
        message: '读取变量配置失败。',
        messageEn: 'Reading the variable configuration failed.',
      },
      types: VARIABLE_TYPES,
      limits: LIMITS,
    });
  }
  if (reveal !== null && reveal !== '') {
    const found = loaded.entries.find((entry) => entry.name === reveal && entry.type === 'secret');
    if (found === undefined) return json(failure('NOT_FOUND', '没有找到该敏感变量。'), 404);
    return json({ ok: true, value: found.value });
  }
  return json({
    ok: true,
    variables: maskForClient(loaded.entries),
    issues: loaded.issues,
    loadError: loaded.loadError,
    types: VARIABLE_TYPES,
    limits: LIMITS,
  });
}

/** Answer `POST`: validate the submitted list, persist it, and report the result. */
async function handlePost(ctx, config, request) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json(failure('BAD_REQUEST', '请求不是有效的 JSON。'), 400);
  }
  const submitted = payload !== null && typeof payload === 'object' ? payload.variables : undefined;

  let previous = [];
  try {
    previous = loadVariables(ctx, config).entries;
  } catch {
    previous = [];
  }

  const validated = validateList(submitted, { previous });
  if (!validated.ok) {
    return json(
      failure('VALIDATION_FAILED', validated.errors[0]?.message ?? '变量配置无效。', { errors: validated.errors }),
      400,
    );
  }

  const text = serializeVariables(validated.entries);
  if (text.length > LIMITS.storedMaxLength) {
    return json(failure('VALIDATION_FAILED', '变量配置总长度超出上限。', {
      errors: [{
        code: 'stored_too_long',
        index: -1,
        name: '',
        message: `变量配置总长度不能超过 ${LIMITS.storedMaxLength} 个字符。`,
        messageEn: `The variable configuration may hold at most ${LIMITS.storedMaxLength} characters.`,
      }],
    }), 400);
  }

  const editor = ctx.get('configEditor');
  const entry = editor === undefined ? undefined : findEntry(ctx, editor);
  if (editor === undefined || entry === undefined) {
    return json(failure('PERSIST_UNAVAILABLE', '当前运行环境无法保存插件配置，变量未保存。'), 503);
  }
  try {
    await editor.edit(entry, (current) => ({ ...current, variables: text }));
  } catch (error) {
    return json(failure('PERSIST_FAILED', describePersistFailure(error)), 500);
  }

  return json({
    ok: true,
    variables: maskForClient(validated.entries),
    issues: [],
    loadError: null,
    types: VARIABLE_TYPES,
    limits: LIMITS,
  });
}

async function handle(ctx, config, request) {
  try {
    if (request.method === 'GET') return handleGet(ctx, config, request);
    if (request.method === 'POST') return await handlePost(ctx, config, request);
    return json(failure('METHOD_NOT_ALLOWED', '不支持的请求方法。'), 405);
  } catch {
    // A route failure must stay a route failure: it reports a code, never a value.
    return json(failure('INTERNAL_ERROR', '变量配置请求处理失败。'), 500);
  }
}

/**
 * Mount the plugin.
 *
 * Both services are optional: a profile without a browser connection still gets
 * the prompt section, and a profile without the system-prompt registry still
 * gets the settings route.
 *
 * @param {object} ctx - the plugin context.
 * @param {object} [config] - the row's configuration at activation.
 */
export function apply(ctx, config = {}) {
  ctx.inject(['connection'], (scope) => {
    scope.effect(
      () => scope.connection.fetch.register({
        path: ROUTE_PATH,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        fetch: (request) => handle(ctx, config, request),
      }),
      'dsh-variable: variables route',
    );
  });

  ctx.inject(['systemPrompt'], (scope) => {
    scope.effect(
      () => scope.systemPrompt.section({
        name: SECTION_NAME,
        order: SECTION_ORDER,
        // Literal text: a value that contains `{{…}}` must not reach interpolation.
        interpolate: false,
        text: () => promptSectionText(ctx, config),
        replacement: CHANGED_NOTICE,
        retirement: 'The configured variables are no longer available.',
      }),
      'dsh-variable: prompt section',
    );
  });
}
