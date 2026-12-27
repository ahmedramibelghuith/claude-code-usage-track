'use strict';
(() => {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let state = null;
  let period = (vscode.getState() || {}).period || 'today';
  let tableOpen = false;

  /** Builds an element. Text goes through textContent, so project names can never inject HTML. */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    node.append(...children.filter((c) => c !== null && c !== undefined));
    return node;
  }

  const usd = (t) => `${t.unpriced ? '≥ ' : ''}$${t.cost.toFixed(2)}`;
  const day = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  function tokens(n) {
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(n);
  }
  function countdown(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const pad = (n) => String(n).padStart(2, '0');
    const d = Math.floor(s / 86400);
    return `${d ? `${d}d ` : ''}${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }

  function limitCard(w) {
    const level = w.percent >= state.critical ? 'critical' : w.percent >= state.warning ? 'warning' : '';
    const fill = el('div', { class: `fill ${level}` });
    fill.style.width = `${Math.min(100, w.percent)}%`;
    const note = level === 'critical' ? ' · almost out' : level === 'warning' ? ' · running high' : '';
    return el('div', { class: 'card' },
      el('div', { class: 'row' }, el('span', {}, w.label), el('span', { class: 'muted' }, `${Math.max(0, 100 - w.percent)}% left${note}`)),
      el('div', { class: 'value' }, `${w.percent}%`),
      el('div', { class: 'meter', role: 'meter', 'aria-label': w.label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': w.percent }, fill),
      w.resetsAt ? el('div', { class: 'row muted' },
        el('span', { 'data-reset': w.resetsAt }),
        el('span', {}, new Date(w.resetsAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))) : null);
  }

  const tile = (label, value) => el('div', { class: 'card' }, el('div', { class: 'muted' }, label), el('div', { class: 'value' }, value));

  function table(first, rows) {
    const head = [first, 'Requests', 'Input', 'Output', 'Cache read', 'Cache write', 'Est. cost'];
    return el('div', { class: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, ...rows.map((r) => el('tr', {},
        el('td', { title: r.name }, r.name),
        el('td', {}, r.requests.toLocaleString()),
        el('td', {}, tokens(r.input)),
        el('td', {}, tokens(r.output)),
        el('td', {}, tokens(r.cacheRead)),
        el('td', {}, tokens(r.cacheWrite)),
        el('td', {}, r.unpriced && !r.cost ? 'no price' : usd(r)))))));
  }

  function chart(daily) {
    const max = Math.max(...daily.map((d) => d.cost), 0.01);
    const tip = el('div', { class: 'tip', hidden: '' });
    const box = el('div', { class: 'chart' }, tip);
    for (const d of daily) {
      const text = `${day(d.day)}: ${usd(d)}, ${tokens(d.tokens)} tokens`;
      const fill = el('i');
      fill.style.height = `${d.cost ? Math.max(1, (d.cost / max) * 100) : 0}%`;
      const show = (event) => {
        const bar = event.currentTarget;
        tip.textContent = text;
        tip.hidden = false;
        const half = tip.offsetWidth / 2;
        tip.style.left = `${Math.min(box.clientWidth - half, Math.max(half, bar.offsetLeft + bar.offsetWidth / 2))}px`;
      };
      const hide = () => { tip.hidden = true; };
      box.append(el('div', { class: 'bar', tabindex: 0, role: 'img', 'aria-label': text, onmouseenter: show, onmouseleave: hide, onfocus: show, onblur: hide }, fill));
    }
    const details = el('details', { ontoggle: (e) => { tableOpen = e.target.open; } },
      el('summary', {}, 'Show as table'),
      table('Day', daily.filter((d) => d.requests).reverse().map((d) => ({ ...d, name: day(d.day) }))));
    details.open = tableOpen;
    return [box, el('div', { class: 'axis muted' }, el('span', {}, day(daily[0].day)), el('span', {}, `peak $${max.toFixed(2)}`), el('span', {}, 'Today')), details];
  }

  function render() {
    if (!state) return;
    const { stats, windows } = state;
    const nodes = [
      el('header', {},
        el('h1', {}, 'Claude Code usage'),
        el('span', { class: 'muted', id: 'checked' }),
        el('button', { onclick: () => vscode.postMessage({ type: 'refresh' }) }, 'Refresh')),
    ];
    for (const error of [state.limitsError, state.scanError]) if (error) nodes.push(el('div', { class: 'notice', role: 'status' }, error));
    if (windows.length) nodes.push(el('div', { class: 'grid' }, ...windows.map(limitCard)));
    else if (!state.limitsError) nodes.push(el('p', { class: 'muted' }, 'Checking your plan limits…'));

    if (!stats) nodes.push(el('p', { class: 'muted' }, 'Reading local transcripts. The first run can take a little while…'));
    else {
      const current = stats.periods.find((p) => p.id === period) || stats.periods[1];
      const t = current.totals;
      nodes.push(
        el('div', { class: 'tabs', role: 'group', 'aria-label': 'Period' }, ...stats.periods.map((p) => el('button', {
          'aria-pressed': String(p === current),
          onclick: () => { period = p.id; vscode.setState({ period }); render(); },
        }, p.label))),
        el('div', { class: 'grid tiles' },
          tile('Est. API cost', usd(t)), tile('Input', tokens(t.input)), tile('Output', tokens(t.output)),
          tile('Cache read', tokens(t.cacheRead)), tile('Cache write', tokens(t.cacheWrite))),
        el('h2', {}, 'By model'),
        current.models.length ? table('Model', current.models) : el('p', { class: 'muted' }, 'No usage in this period.'),
        el('h2', {}, 'By project'),
        current.projects.length ? table('Project', current.projects) : el('p', { class: 'muted' }, 'No usage in this period.'),
        el('h2', {}, 'Est. API cost per day, last 30 days'),
        ...chart(stats.daily),
        el('footer', {},
          `${stats.activeSessions} session${stats.activeSessions === 1 ? '' : 's'} active in the last 10 minutes. `,
          'Limits cover your whole account. Tokens and costs cover Claude Code on this machine only. ',
          'Costs are what the same tokens would cost at API list prices, not what your subscription charges.',
          t.unpriced ? ' "≥" marks totals that leave out a model with no known price; add it in the claudeUsage.pricing setting.' : ''));
    }
    app.replaceChildren(...nodes);
    tick();
  }

  function tick() {
    for (const node of document.querySelectorAll('[data-reset]')) {
      const left = Number(node.dataset.reset) - Date.now();
      node.textContent = left > 0 ? `Resets in ${countdown(left)}` : 'Just reset, updating…';
    }
    const checked = document.getElementById('checked');
    if (checked && state.fetchedAt) {
      const minutes = Math.floor((Date.now() - state.fetchedAt) / 60000);
      checked.textContent = minutes < 1 ? 'Limits checked just now' : `Limits checked ${minutes} min ago`;
    }
  }

  window.addEventListener('message', (event) => { state = event.data; render(); });
  setInterval(() => { if (state) tick(); }, 1000);
  vscode.postMessage({ type: 'ready' });
})();
