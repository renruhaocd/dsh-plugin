/**
 * A minimal stand-in for the Cordis context the Host half runs in.
 *
 * It keeps one "profile" object as the persisted row configuration, restarts
 * the plugin whenever the config editor writes (as the Loader does for an
 * ordinary configuration field), and exposes the registered route and prompt
 * section so a test can act as the browser and as a model request.
 */
import { apply, ROUTE_PATH, SECTION_NAME } from '../../index.js';

export function createHost(options = {}) {
  const state = {
    profile: { ...(options.config ?? {}) },
    restarts: 0,
    routes: new Map(),
    sections: new Map(),
    persistError: options.persistError ?? null,
    entryThrows: options.entryThrows === true,
    services: { connection: true, systemPrompt: true, configEditor: true, ...(options.services ?? {}) },
  };
  let instance = null;

  function build() {
    const entry = { options: { id: 'dsh-variable', name: 'dsh-variable', config: { ...state.profile } } };
    const fiber = { entry };
    if (state.entryThrows) {
      Object.defineProperty(fiber, 'entry', {
        get() { throw new Error('entry unreadable'); },
      });
    }
    const disposers = [];
    const services = {
      connection: {
        fetch: {
          register(route) {
            state.routes.set(route.path, route);
            return () => {
              if (state.routes.get(route.path) === route) state.routes.delete(route.path);
            };
          },
        },
      },
      systemPrompt: {
        section(definition) {
          state.sections.set(definition.name, definition);
          return () => {
            if (state.sections.get(definition.name) === definition) state.sections.delete(definition.name);
          };
        },
      },
      configEditor: {
        entries: () => [entry],
        async edit(target, change) {
          if (state.persistError !== null) throw state.persistError;
          const next = change({ ...target.options.config }, {});
          target.options.config = next;
          state.profile = { ...next };
          state.restarts += 1;
          restart();
        },
      },
    };
    const get = (serviceName) => (state.services[serviceName] === true ? services[serviceName] : undefined);
    const effect = (register) => {
      const dispose = register();
      disposers.push(dispose);
      return () => {};
    };
    const ctx = {
      fiber,
      get,
      effect,
      inject(dependencies, callback) {
        if (!dependencies.every((dependency) => state.services[dependency] === true)) return;
        const scope = { effect, get };
        for (const dependency of dependencies) scope[dependency] = services[dependency];
        callback(scope);
      },
    };
    apply(ctx, { ...state.profile });
    return {
      dispose() {
        for (const dispose of disposers) {
          if (typeof dispose === 'function') dispose();
        }
      },
    };
  }

  function restart() {
    instance.dispose();
    instance = build();
  }

  instance = build();

  return {
    state,
    restart,
    dispose: () => instance.dispose(),
    /** The persisted row configuration text. */
    saved: () => state.profile.variables,
    /** Call the route the browser half uses. */
    async request(method, body, query = '') {
      const route = state.routes.get(ROUTE_PATH);
      if (route === undefined) throw new Error('route is not registered');
      const init = { method };
      if (body !== undefined) {
        init.body = typeof body === 'string' ? body : JSON.stringify(body);
        init.headers = { 'content-type': 'application/json' };
      }
      const response = await route.fetch(new Request(`http://host${ROUTE_PATH}${query}`, init));
      return { status: response.status, data: await response.json() };
    },
    /** The registered prompt-section definition, or undefined. */
    section: () => state.sections.get(SECTION_NAME),
    /** What one model request would receive from this plugin's section. */
    prompt: () => {
      const definition = state.sections.get(SECTION_NAME);
      return definition === undefined ? null : definition.text({});
    },
  };
}
