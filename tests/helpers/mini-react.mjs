/**
 * A tiny React stand-in for the Client tests: enough of createElement and the
 * hooks the settings page uses to render the component tree and drive its
 * event handlers. It re-renders from the root on every `settle()` round, so a
 * state change made by an effect or an awaited fetch shows up in the tree.
 */

function depsEqual(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((value, index) => Object.is(value, right[index]));
}

let current = null;

/**
 * The React stand-in the Client module receives from `require('react')`. One
 * object serves every harness: its hooks act on the component instance that is
 * rendering right now.
 */
export const React = {
  createElement(type, props, ...children) {
    const flat = children
      .flat(Infinity)
      .filter((child) => child !== null && child !== undefined && child !== false && child !== true);
    return { type, props: { ...(props ?? {}), children: flat } };
  },
  useState(initial) {
    const instance = current;
    const slot = instance.index;
    instance.index += 1;
    if (instance.hooks.length <= slot) {
      instance.hooks[slot] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial };
    }
    const hook = instance.hooks[slot];
    return [hook.value, (next) => {
      hook.value = typeof next === 'function' ? next(hook.value) : next;
    }];
  },
  useRef(initial) {
    const instance = current;
    const slot = instance.index;
    instance.index += 1;
    if (instance.hooks.length <= slot) instance.hooks[slot] = { kind: 'ref', value: { current: initial } };
    return instance.hooks[slot].value;
  },
  useCallback(callback, deps) {
    const instance = current;
    const slot = instance.index;
    instance.index += 1;
    const hook = instance.hooks[slot];
    if (hook === undefined || !depsEqual(hook.deps, deps)) {
      instance.hooks[slot] = { kind: 'callback', value: callback, deps };
    }
    return instance.hooks[slot].value;
  },
  useEffect(effect, deps) {
    const instance = current;
    const slot = instance.index;
    instance.index += 1;
    const hook = instance.hooks[slot];
    if (hook !== undefined && depsEqual(hook.deps, deps)) return;
    if (typeof hook?.cleanup === 'function') hook.cleanup();
    const cleanup = effect();
    instance.hooks[slot] = { kind: 'effect', deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
  },
};

export function createHarness(Component, initialProps = {}) {
  const instances = new Map();
  let tree = null;

  function renderNode(node) {
    if (Array.isArray(node)) return node.map(renderNode);
    if (node === null || typeof node !== 'object') return node;
    if (typeof node.type !== 'function') {
      return { ...node, props: { ...node.props, children: (node.props.children ?? []).map(renderNode) } };
    }
    let instance = instances.get(node.type);
    if (instance === undefined) {
      instance = { hooks: [], index: 0 };
      instances.set(node.type, instance);
    }
    instance.index = 0;
    const previous = current;
    current = instance;
    let output;
    try {
      output = node.type(node.props);
    } finally {
      current = previous;
    }
    return renderNode(output);
  }

  function render() {
    tree = renderNode({ type: Component, props: { ...initialProps, children: [] } });
  }

  return {
    /** Render, let pending promises resolve, and repeat until the tree is stable. */
    async settle(rounds = 8) {
      for (let round = 0; round < rounds; round += 1) {
        render();
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
      render();
      return tree;
    },
    tree: () => tree,
    unmount() {
      for (const instance of instances.values()) {
        for (const hook of instance.hooks) {
          if (typeof hook?.cleanup === 'function') hook.cleanup();
        }
      }
      instances.clear();
    },
  };
}

/** Every element in the tree whose props satisfy `predicate`. */
export function findAll(node, predicate, found = []) {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, found);
    return found;
  }
  if (node === null || typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  for (const child of node.props?.children ?? []) findAll(child, predicate, found);
  return found;
}

export function byTestId(node, id) {
  return findAll(node, (element) => element.props?.['data-testid'] === id)[0];
}

/** The visible text of a subtree: string children, joined. */
export function textOf(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node !== 'object') return '';
  return (node.props?.children ?? []).map(textOf).join('');
}
