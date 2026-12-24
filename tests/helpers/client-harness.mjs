/** Loads the Client half in isolation and mounts it against a fake slot context. */
import { readFileSync } from 'node:fs';
import { React, createHarness } from './mini-react.mjs';

export function loadClientPlugin(React) {
  let definition = null;
  const previousWindow = globalThis.window;
  globalThis.window = { __ModuleLoader__: { load(loaded) { definition = loaded; } } };
  try {
    const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8');
    new Function(source)();
  } finally {
    globalThis.window = previousWindow;
  }
  if (definition === null) throw new Error('client.js registered no module');
  return definition.factory((id) => {
    if (id === 'react') return React;
    throw new Error(`unexpected require: ${id}`);
  });
}

/** A fake Client context: a locale registry and a slot registry. */
export function createClientContext({ locale = 'zh' } = {}) {
  const dictionaries = {};
  const registrations = [];
  const ctx = {
    locale: {
      register(namespace, dicts) {
        dictionaries[namespace] = dicts;
        return () => { delete dictionaries[namespace]; };
      },
      bind(namespace) {
        return (key, params) => {
          const dicts = dictionaries[namespace] ?? {};
          let text = dicts[locale]?.[key] ?? dicts.en?.[key] ?? key;
          for (const [name, value] of Object.entries(params ?? {})) {
            text = text.replaceAll(`{${name}}`, String(value));
          }
          return text;
        };
      },
    },
    slots: {
      inject(_name, callback) {
        const dispose = callback();
        return () => { if (typeof dispose === 'function') dispose(); };
      },
      register(options, component) {
        const record = { ...options, component };
        registrations.push(record);
        return () => {
          const index = registrations.indexOf(record);
          if (index >= 0) registrations.splice(index, 1);
        };
      },
    },
    effect(register) {
      const dispose = register();
      return () => { if (typeof dispose === 'function') dispose(); };
    },
  };
  return { ctx, registrations, dictionaries };
}

/** Mount the settings page and return the harness plus its registration. */
export function mountPage({ locale = 'zh', fetchImpl } = {}) {
  const plugin = loadClientPlugin(React);
  const { ctx, registrations } = createClientContext({ locale });
  plugin.apply(ctx);
  const section = registrations.find((entry) => entry.name === 'settings.section');
  if (section === undefined) throw new Error('no settings.section registration');
  const previousFetch = globalThis.fetch;
  if (fetchImpl !== undefined) globalThis.fetch = fetchImpl;
  const harness = createHarness(section.component, { close() {} });
  return {
    registrations,
    section,
    harness,
    async restore() {
      harness.unmount();
      globalThis.fetch = previousFetch;
    },
  };
}
