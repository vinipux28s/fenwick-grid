(() => {
  const { window, document, Element } = globalThis;
  const seen = new Set();
  function report(kind, error) {
    const type = [TypeError, RangeError, ReferenceError, SyntaxError].find(
      ctor => error instanceof ctor
    )?.name || 'Error';
    const key = kind + '/' + type;
    if (seen.size >= 3 || seen.has(key)) return;
    seen.add(key);
    window.umami?.track('client_error', { kind, type });
  }
  window.addEventListener('error', event => report('exception', event.error));
  window.addEventListener('unhandledrejection', event => report('rejection', event.reason));
  const actions = {
    "#btn-jump-start, #btn-jump-mid, #btn-jump-end": "grid_jump",
    "#btn-expand-random": "grid_expand",
    "#btn-collapse-all": "grid_collapse",
    "#btn-chaos-toggle": "engine_toggle"
  };
  document.addEventListener('click', event => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    for (const [selector, name] of Object.entries(actions)) {
      if (event.target.closest(selector)) {
        window.umami?.track(name);
        return;
      }
    }
  });
})();
