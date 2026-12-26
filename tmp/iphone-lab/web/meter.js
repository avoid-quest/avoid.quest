const meter = async (ms = 3000) => { // the page's own level meters, as they are drawn
  const seen = {}; const end = performance.now() + ms;
  while (performance.now() < end) {
    for (const m of document.querySelectorAll('[role=meter]')) {
      const k = m.getAttribute('aria-label'); const v = [m.getAttribute('aria-valuenow'), ...[...m.querySelectorAll('*')].map((e) => e.getAttribute('style'))].join('|');
      (seen[k] ??= new Set()).add(v);
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  return Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, { different: v.size, some: [...v].slice(0, 2) }]));
};
