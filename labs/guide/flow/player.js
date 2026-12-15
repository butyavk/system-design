/** A recording and a live panel use the same clock and rendering code. */
const stylesheet = new URL('./player.css', import.meta.url).href;
const svgNS = 'http://www.w3.org/2000/svg';

export const flowText = (pair, lang) => pair?.[lang === 'ru' ? 1 : 0] ?? '';
export const sampleAt = (samples, t) => {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (samples[mid].t <= t) low = mid + 1;
    else high = mid;
  }
  return samples[low - 1];
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function button(text, action, label = text) {
  const node = element('button', '', text);
  node.type = 'button';
  node.dataset.action = action;
  node.setAttribute('aria-label', label);
  return node;
}

function options(select, entries, value) {
  const key = JSON.stringify(entries);
  if (select.dataset.options !== key) {
    select.replaceChildren(...entries.map(([id, label]) => new Option(label, id)));
    select.dataset.options = key;
  }
  select.value = value;
}

const isLive = run => Boolean(run?.live ?? run?.active);

export function flowCaption(data, run, text, lang, event, cause) {
  const pair = data.compare?.[0];
  const sample = cause?.evidence && run.samples.find(s => s.t >= (cause.evidence.at ?? cause.from));
  const evidence = sample && { ...sample.series, ...Object.assign({}, ...Object.values(sample.nodes || {})) };
  const value = key => {
    const [scope, name] = key.split('.');
    if (name === undefined) return event?.data?.[key] ?? evidence?.[key] ?? run.totals?.[key];
    if (scope === 'before' || scope === 'after') return data.runs.find(r => r.id === pair?.[scope])?.totals?.[name];
    return sample?.nodes?.[scope]?.[name];
  };
  // {n} prints a value; {n|one|few|many} (Russian) or {n|one|other} (English) picks a word form for it.
  return flowText(text, lang).replace(/\{([a-zA-Z0-9_.-]+)(?:\|([^}]*))?\}/g, (placeholder, key, forms) => {
    const v = value(key);
    if (forms === undefined) return v ?? '—';
    const words = forms.split('|');
    const n = Math.abs(Number(v));
    if (!Number.isFinite(n)) return words.at(-1);
    if (words.length === 2) return n === 1 ? words[0] : words[1];
    const [one, few, many] = words;
    if (!Number.isInteger(n)) return few;
    const d = n % 10, h = n % 100;
    return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
  });
}

const symbols = {
  clients: '◎', gateway: '⇥', service: '▤', cache: '◇', database: '▱', queue: '≡',
  broker: '⇄', worker: '⚙', cdn: '◈', dns: '↔', store: '▣', device: '▯',
  provider: '◉', ledger: '▥',
};

function diagram(topology, tr, tx, number) {
  const board = element('section', 'lf-board');
  const header = element('header', 'lf-board-head');
  const title = element('h4', 'lf-board-title');
  const source = element('span', 'lf-source');
  header.append(title, source);
  const scene = element('div', 'lf-scene');
  const grid = element('div', 'lf-grid');
  const links = svg('svg', { class: 'lf-links', 'aria-hidden': 'true' });
  const layer = svg('svg', { class: 'lf-leaders', 'aria-hidden': 'true' });
  const counters = element('div', 'lf-edges');
  const calls = element('div', 'lf-calls');
  const edges = new Map();
  const nodes = new Map();
  const groups = new Map();

  for (const node of topology.nodes) {
    const key = node.group || node.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  }
  for (const [key, members] of groups) {
    const main = members.find(n => n.id === key) || members[0];
    const item = element('div', 'lf-node');
    const heading = element('div', 'lf-node-heading');
    const icon = element('span', 'lf-icon', symbols[main.kind]);
    icon.setAttribute('aria-hidden', 'true');
    heading.append(icon, element('strong', '', tx(topology.groups?.[key] || main.label)));
    const replicas = element('div', 'lf-replicas');
    item.append(heading);
    if (members.length > 1) item.append(replicas);
    for (const n of members) {
      const replica = members.length > 1 && (n !== main || !members.some(m => m.id === key))
        ? element('span', 'lf-replica', tx(n.label))
        : null;
      if (replica) {
        replica.dataset.replica = n.id;
        replicas.append(replica);
      }
      const gauges = (n.gauges || []).map(gauge => {
        const line = element('div', 'lf-gauge');
        const readout = element('span', 'lf-gauge-value');
        const label = element('span', '', tx(gauge.label));
        line.append(label, readout);
        let track;
        let slots = [];
        if (gauge.style !== 'number') {
          track = element('div', 'lf-track');
          const count = gauge.style === 'slots' ? Math.ceil(gauge.max) : 0;
          if (count > 30) {
            track.dataset.compact = 'slots';
            track.style.setProperty('--slot-step', `${100 / count}%`);
          } else slots = Array.from({ length: count }, () => element('i'));
          track.append(...slots);
          track.dataset.style = gauge.style;
          track.setAttribute('aria-hidden', 'true');
          line.append(track);
        }
        (replica || item).append(line);
        return { gauge, readout, track, slots };
      });
      nodes.set(n.id, { item, replica, gauges });
    }
    item.dataset.node = main.id;
    item.style.setProperty('--col', main.col + 1);
    item.style.setProperty('--row', main.row + 1);
    item.style.setProperty('--phone-col', main.col % 2 + 1);
    item.style.setProperty('--phone-row', main.row * (topology.nodes.some(n => n.col > 1) ? 2 : 1) + Math.floor(main.col / 2) + 1);
    grid.append(item);
  }
  grid.style.setProperty('--columns', Math.max(...topology.nodes.map(n => n.col)) + 1);

  for (const edge of topology.edges) {
    const line = svg('path', { class: 'lf-wire', 'data-edge': edge.id });
    const arrow = svg('path', { class: 'lf-arrow' });
    const label = element('div', 'lf-counter');
    label.dataset.edge = edge.id;
    const name = tx(edge.label) || `${tx(topology.nodes.find(n => n.id === edge.from).label)} → ${tx(topology.nodes.find(n => n.id === edge.to).label)}`;
    const count = element('span', 'lf-count');
    label.append(element('span', '', name), count);
    counters.append(label);
    links.append(line, arrow);
    edges.set(edge.id, { edge, line, arrow, label, count });
  }
  const token = svg('circle', { class: 'lf-token', r: 7, visibility: 'hidden' });
  links.append(token);
  scene.append(grid, links, counters, calls, layer);
  board.append(header, scene);

  let activeEvent;
  let callouts = [];
  let reduced;
  let route;
  let request;
  let currentTime;
  const point = (node, origin) => {
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2 - origin.left, y: rect.top + rect.height / 2 - origin.top, w: rect.width, h: rect.height };
  };
  function draw() {
    const origin = scene.getBoundingClientRect();
    if (!origin.width || board.hidden) return;
    const centers = new Map();
    for (const [id, n] of nodes) centers.set(id, point(n.item, origin));
    for (const item of edges.values()) {
      const { edge, line, arrow } = item;
      const a = centers.get(edge.from);
      const b = centers.get(edge.to);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (!dx && !dy) {
        const x = a.x + a.w / 2;
        const y = a.y;
        line.setAttribute('d', `M ${x},${y - 12} q 18,-8 18,12 q 0,20 -18,12`);
        arrow.setAttribute('d', `M ${x + 7},${y + 8} L ${x},${y + 12} l 7,4`);
        item.anchor = { x: x + 18, y };
        continue;
      }
      const xSide = Math.abs(dx) / Math.max(1, (a.w + b.w) / 2) >= Math.abs(dy) / Math.max(1, (a.h + b.h) / 2);
      const sign = Math.sign(xSide ? dx : dy);
      const start = xSide ? { x: a.x + sign * a.w / 2, y: a.y } : { x: a.x, y: a.y + sign * a.h / 2 };
      const end = xSide ? { x: b.x - sign * (b.w / 2 + 3), y: b.y } : { x: b.x, y: b.y - sign * (b.h / 2 + 3) };
      const m = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      line.setAttribute('d', xSide
        ? `M ${start.x},${start.y} C ${m.x},${start.y} ${m.x},${end.y} ${end.x},${end.y}`
        : `M ${start.x},${start.y} C ${start.x},${m.y} ${end.x},${m.y} ${end.x},${end.y}`);
      arrow.setAttribute('d', xSide
        ? `M ${end.x - sign * 6},${end.y - 4} L ${end.x},${end.y} l ${-sign * 6},4`
        : `M ${end.x - 4},${end.y - sign * 6} L ${end.x},${end.y} l 4,${-sign * 6}`);
      item.anchor = m;
    }
    for (const { cause, card, leader, pin } of callouts) {
      const end = point(card, origin);
      const node = centers.get(cause.node);
      const start = node ? { x: node.x, y: node.y + node.h / 2 } : edges.get(cause.edge)?.anchor;
      if (!start) continue;
      const y = end.y - end.h / 2;
      leader.setAttribute('d', `M ${start.x},${start.y} V ${y - 7} H ${end.x} V ${y}`);
      pin.setAttribute('cx', start.x);
      pin.setAttribute('cy', start.y);
    }
    drawToken(origin);
  }
  function drawToken(origin) {
    if (!origin.width) return;
    if (!activeEvent) {
      token.setAttribute('visibility', 'hidden');
      delete token.dataset.at;
      return;
    }
    const n = nodes.get(activeEvent.at);
    const at = point(n.replica || n.item, origin);
    const start = { x: at.x - at.w / 2 + 8, y: at.y - at.h / 2 + 8 };
    let position = start;
    const next = request.events[route + 1];
    if (!reduced && next && next.at === activeEvent.to && next.t > activeEvent.t && currentTime > activeEvent.t) {
      const edge = [...edges.values()].find(({ edge: e }) =>
        (e.from === activeEvent.at && e.to === next.at) || (e.from === next.at && e.to === activeEvent.at));
      if (edge && edge.line.getTotalLength() > 0) {
        const progress = Math.min(1, (currentTime - activeEvent.t) / Math.min(260, next.t - activeEvent.t));
        const length = edge.line.getTotalLength();
        position = edge.line.getPointAtLength(length * (edge.edge.from === activeEvent.at ? progress : 1 - progress));
      }
    }
    token.setAttribute('cx', position.x);
    token.setAttribute('cy', position.y);
    token.setAttribute('visibility', 'visible');
    token.dataset.at = activeEvent.at;
  }
  const observer = new ResizeObserver(draw);
  observer.observe(scene);
  observer.observe(grid);

  return {
    board,
    destroy() { observer.disconnect(); },
    render(data, run, selected, eventIndex, t, staticToken) {
      board.dataset.run = run.id;
      title.textContent = tx(run.label);
      source.textContent = run.source === 'panel'
        ? (isLive(run) ? tr('Live', 'В эфире') : tr('Panel run', 'Запуск в панели'))
        : tr('Recording', 'Запись');
      source.dataset.active = String(Boolean(isLive(run)));
      request = selected;
      route = eventIndex;
      activeEvent = request?.events[eventIndex];
      currentTime = t;
      reduced = staticToken;
      const reading = sampleAt(run.samples, t);
      for (const [id, { item, replica, gauges }] of nodes) {
        const state = reading?.nodes?.[id];
        const active = activeEvent?.at === id;
        if (item.dataset.node === id) {
          item.dataset.state = state?.state || 'idle';
          item.dataset.selected = String(active || (nodes.get(activeEvent?.at)?.item === item));
        }
        if (replica) {
          replica.dataset.state = state?.state || 'idle';
          replica.dataset.selected = String(active || activeEvent?.via === id);
        }
        for (const { gauge, readout, track, slots } of gauges) {
          const value = state?.[gauge.key];
          readout.textContent = value == null ? '—' : number(value) + (gauge.max ? `/${number(gauge.max)}` : '');
          if (track) track.style.setProperty('--fill', `${Math.min(100, Math.max(0, (value || 0) / gauge.max * 100))}%`);
          for (const [index, slot] of slots.entries()) slot.classList.toggle('filled', index < value);
        }
      }
      for (const [id, { line, arrow, label, count }] of edges) {
        const edge = reading?.edges?.[id];
        const tone = edge?.state || 'idle';
        line.dataset.state = arrow.dataset.state = label.dataset.state = tone;
        const volume = (edge?.out || 0) + (edge?.back || 0);
        line.style.strokeWidth = String(1.5 + Math.min(4, Math.log10(volume + 1)));
        count.textContent = edge ? `↑${number(edge.out || 0)}  ↓${number(edge.back || 0)}` : '—';
        count.setAttribute('aria-label', edge ? `${tr('Sent', 'Отправлено')} ${edge.out || 0}, ${tr('Returned', 'Вернулось')} ${edge.back || 0}` : '—');
      }
      const previous = callouts.map(entry => entry.cause);
      const visible = (run.causes || []).filter(c => c.from <= t && t <= c.to);
      if (visible.length !== previous.length || visible.some((cause, i) => cause !== previous[i])) {
        callouts = visible.map(cause => {
          const card = element('div', 'lf-call');
          card.dataset.cause = cause.id;
          card.dataset.tone = cause.tone;
          const caption = text => flowCaption(data, run, text, tr('en', 'ru'), null, cause);
          card.append(element('strong', '', caption(cause.title)), element('span', '', caption(cause.text)));
          const leader = svg('path', { class: 'lf-leader', 'data-tone': cause.tone });
          const pin = svg('circle', { class: 'lf-pin', r: 4, 'data-tone': cause.tone });
          return { cause, card, leader, pin };
        });
        calls.replaceChildren(...callouts.map(c => c.card));
        layer.replaceChildren(...callouts.flatMap(c => [c.leader, c.pin]));
        draw();
      } else if (!board.hidden) drawToken(scene.getBoundingClientRect());
    },
  };
}

export function createFlow(root, { data, lang = 'en', mode = 'explore' }) {
  if (!document.querySelector(`link[href="${stylesheet}"]`)) {
    const link = element('link');
    link.rel = 'stylesheet';
    link.href = stylesheet;
    document.head.append(link);
  }

  const tr = (en, ru) => lang === 'ru' ? ru : en;
  const tx = pair => flowText(pair, lang);
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format;
  const seconds = new Intl.NumberFormat(lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format;
  const time = t => `${seconds(t / 1000)} ${tr('s', 'с')}`;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const storageKey = `lab-flow-answers:${data.slug}`;
  let answers = {};
  try { answers = JSON.parse(sessionStorage.getItem(storageKey) || '{}') || {}; } catch { /* storage can be blocked */ }
  const listeners = new Map();
  const emit = (name, detail) => listeners.get(name)?.forEach(fn => fn(detail));
  const findRun = id => data.runs.find(r => r.id === id);
  const sorted = run => [...(run.requests || [])].sort((a, b) => a.rank - b.rank);
  let run = data.runs[0];
  let request = sorted(run)[0];
  let t = 0;
  let exactEvent;
  let comparison = false;
  let question;
  let dismissed;
  let playing = false;
  let rate = 1;
  let frame;
  let lastFrame;
  let cueEnd;
  let cueStep;
  let follow = false;
  let soughtPair;

  root.classList.add('lab-flow');
  root.dataset.mode = mode;
  root.lang = lang;
  root.tabIndex = 0;

  const toolbar = element('div', 'lf-toolbar');
  const runField = element('label', 'lf-field lf-run');
  const requestField = element('label', 'lf-field lf-request');
  const runPicker = element('select');
  const requestPicker = element('select');
  runPicker.dataset.control = 'run';
  requestPicker.dataset.control = 'request';
  runField.append(element('span', '', tr('Run', 'Опыт')), runPicker);
  requestField.append(element('span', '', tr('Request', 'Запрос')), requestPicker);
  const compareButton = button(tr('Compare', 'Сравнить'), 'compare');
  const liveButton = button(tr('Follow live', 'К текущему'), 'live');
  const sideSwitch = element('div', 'lf-sides');
  sideSwitch.setAttribute('role', 'group');
  sideSwitch.setAttribute('aria-label', tr('Comparison run', 'Опыт для сравнения'));
  const sides = [button('', 'before'), button('', 'after')];
  sideSwitch.append(...sides);
  toolbar.append(runField, requestField, liveButton, compareButton, sideSwitch);
  const boards = element('div', 'lf-boards');
  const diagrams = [diagram(data.topology, tr, tx, number), diagram(data.topology, tr, tx, number)];
  boards.append(...diagrams.map(x => x.board));
  const timeline = element('section', 'lf-timeline');
  const controls = element('div', 'lf-controls');
  const playButton = button(tr('Play', 'Пуск'), 'play');
  const previous = button('‹', 'previous', tr('Previous event', 'Предыдущее событие'));
  const next = button('›', 'next', tr('Next event', 'Следующее событие'));
  const clock = element('output', 'lf-clock');
  const speed = element('select', 'lf-speed');
  speed.setAttribute('aria-label', tr('Playback speed', 'Скорость'));
  options(speed, [0.25, 0.5, 1, 1.5, 2].map(v => [v, `${number(v)}×`]), '1');
  controls.append(playButton, previous, next, clock, speed);
  const track = element('div', 'lf-timeline-track');
  const range = element('input', 'lf-range');
  range.type = 'range';
  range.min = '0';
  range.step = '1';
  range.setAttribute('aria-label', tr('Timeline', 'Шкала времени'));
  const markers = element('div', 'lf-markers');
  const triggerLabel = element('div', 'lf-trigger-label');
  track.append(range, markers);
  timeline.append(controls, track, triggerLabel);

  const quiz = element('section', 'lf-question');
  const deltas = element('div', 'lf-deltas');
  const lower = element('div', 'lf-lower');
  const chartList = element('div', 'lf-charts');
  const log = element('section', 'lf-log');
  const logTitle = element('h4', '', tr('Event log', 'Журнал событий'));
  const announcement = element('p', 'lf-sr');
  announcement.setAttribute('aria-live', 'polite');
  announcement.setAttribute('aria-atomic', 'true');
  const logList = element('ol');
  log.append(logTitle, announcement, logList);
  lower.append(chartList, log);
  root.replaceChildren(toolbar, boards, timeline, quiz, deltas, lower);

  const metrics = data.metrics.filter(m => m.chart);
  const charts = metrics.map(metric => {
    const wrap = element('div', 'lf-chart');
    const heading = element('div', 'lf-chart-head');
    const value = element('strong');
    heading.append(element('span', '', tx(metric.label)), value);
    const plot = svg('svg', { viewBox: '0 0 200 48', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const baseline = svg('path', { d: 'M 0,47 H 200', class: 'lf-baseline' });
    const series = svg('polyline', { class: 'lf-series' });
    const cursor = svg('line', { y1: 0, y2: 48, class: 'lf-chart-cursor' });
    plot.append(baseline, series, cursor);
    const seek = element('input', 'lf-chart-seek');
    seek.type = 'range';
    seek.min = '0';
    seek.step = '1';
    seek.setAttribute('aria-label', tx(metric.label));
    seek.addEventListener('input', () => seekTo(seek.valueAsNumber));
    plot.addEventListener('pointerdown', event => {
      const rect = plot.getBoundingClientRect();
      seekTo((event.clientX - rect.left) / rect.width * duration());
    });
    wrap.append(heading, plot, seek);
    chartList.append(wrap);
    return { metric, value, baseline, series, cursor, seek };
  });
  chartList.hidden = !charts.length;

  const findPair = () => data.compare?.find(c => [c.before, c.after].includes(run.id)) || data.compare?.[0];
  const widescreen = matchMedia('(min-width: 900px)');
  let extent = Math.max(...data.runs.map(r => r.duration));
  const duration = () => extent;
  function position() {
    return { run: run.id, t: Math.round(t), select: request?.id, pair: request?.pair, playing };
  }
  const relevantQuestions = () => isLive(run) ? [] : (data.questions || []).filter(q => q.run === run.id);
  function eventIndex(selected, current) {
    if (!selected) return -1;
    if (selected === request && exactEvent !== undefined) return exactEvent;
    return selected.events.findLastIndex(event => event.t <= current);
  }

  let displayedMarkers;
  function renderMarkers() {
    const entries = [
      ...(run.trigger ? [{ t: run.trigger.t, kind: 'trigger', label: tx(run.trigger.label) }] : []),
      ...(run.causes || []).map(c => ({ t: c.from, to: c.to, kind: c.tone, label: tx(c.title) })),
      ...relevantQuestions().map(q => ({ t: q.t, kind: 'question', label: tx(q.prompt), question: q })),
    ];
    const key = JSON.stringify([entries, duration()]);
    if (key === displayedMarkers) return;
    displayedMarkers = key;
    triggerLabel.textContent = run.trigger ? `${time(run.trigger.t)} · ${tx(run.trigger.label)}` : '';
    triggerLabel.hidden = !run.trigger;
    const lanes = [];
    markers.replaceChildren(...entries.sort((a, b) => a.t - b.t).flatMap(entry => {
      const marker = button(entry.question ? '?' : '', 'marker', `${time(entry.t)} · ${entry.label}`);
      marker.dataset.kind = entry.kind;
      if (entry.question) marker.dataset.question = entry.question.id;
      marker.title = entry.label;
      marker.style.left = `${entry.t / duration() * 100}%`;
      if (entry.question) {
        const fraction = entry.t / duration();
        const free = lanes.findIndex(end => fraction - end >= .065);
        const lane = free < 0 ? lanes.length : free;
        lanes[lane] = fraction;
        marker.style.setProperty('--lane', lane);
      }
      marker.onclick = () => {
        seekTo(entry.t);
        if (entry.question) openQuestion(entry.question, true);
      };
      if (entry.to === undefined) return [marker];
      const window = element('span', 'lf-window');
      window.dataset.tone = entry.kind;
      window.style.left = marker.style.left;
      window.style.width = `${(entry.to - entry.t) / duration() * 100}%`;
      return [window, marker];
    }));
    markers.style.minHeight = `${Math.max(24, 15 + lanes.length * 20)}px`;
  }

  let logKey;
  function renderLog(index) {
    const events = request
      ? request.events.map((event, i) => ({
        t: event.t, i, label: flowCaption(data, run, data.vocab[event.type]?.text, lang, event),
        tone: data.vocab[event.type]?.tone,
      }))
      : (run.causes || []).map(cause => ({
        t: cause.from, label: flowCaption(data, run, cause.title, lang, null, cause), tone: cause.tone,
        current: cause.from <= t && t <= cause.to,
      }));
    const key = JSON.stringify(events.map(({ current, ...entry }) => entry));
    if (logKey !== key) {
      logKey = key;
      logList.replaceChildren(...events.map(entry => {
        const row = element('li');
        const jump = button('', 'log', `${time(entry.t)} · ${entry.label}`);
        jump.append(element('time', '', time(entry.t)), element('span', '', entry.label));
        jump.dataset.tone = entry.tone || '';
        jump.onclick = () => seekTo(entry.t, entry.i);
        row.append(jump);
        return row;
      }));
    }
    let caption = '';
    let current;
    events.forEach((entry, i) => {
      const active = request ? index === i : entry.current;
      const jump = logList.children[i].firstElementChild;
      if (active) {
        if (!jump.hasAttribute('aria-current')) current = jump;
        jump.setAttribute('aria-current', 'step');
        caption = entry.label;
      } else jump.removeAttribute('aria-current');
    });
    if (current) {
      const list = logList.getBoundingClientRect();
      const active = current.getBoundingClientRect();
      if (active.bottom > list.bottom) logList.scrollTop += active.bottom - list.bottom;
      if (active.top < list.top) logList.scrollTop += active.top - list.top;
    }
    if (announcement.textContent !== caption) announcement.textContent = caption;
  }

  let deltaKey;
  function renderDeltas(pair) {
    deltas.hidden = !pair;
    if (!pair) return;
    const before = findRun(pair.before);
    const after = findRun(pair.after);
    const key = JSON.stringify([pair, before.totals, after.totals]);
    if (deltaKey === key) return;
    deltaKey = key;
    deltas.replaceChildren(...pair.metrics.map(key => {
      const metric = data.metrics.find(m => m.key === key);
      const from = before.totals[key];
      const to = after.totals[key];
      const row = element('div', 'lf-delta');
      row.dataset.metric = key;
      row.dataset.before = from ?? '';
      row.dataset.after = to ?? '';
      const change = metric.better === 'lower' ? from - to : to - from;
      if (metric.better !== 'none' && Number.isFinite(change) && change) row.dataset.tone = change > 0 ? 'good' : 'bad';
      row.append(element('span', '', tx(metric.label)), element('strong', '', `${from == null ? '—' : number(from)} → ${to == null ? '—' : number(to)}`));
      return row;
    }));
  }

  let pickerRuns;
  let pickerRequests;
  let requestOptions;
  let runOptions;
  function render() {
    if (!run) return;
    const now = Math.round(t);
    root.dataset.run = run.id;
    root.dataset.time = String(now);
    root.dataset.playing = String(playing);
    root.dataset.request = request?.id || '';
    root.dataset.pair = request?.pair || '';
    root.dataset.step = cueStep || '';
    const pair = comparison && findPair();
    const dual = pair && widescreen.matches;
    boards.classList.toggle('lf-dual', Boolean(dual));
    const visible = dual ? [findRun(pair.before), findRun(pair.after)] : [run];
    diagrams.forEach((diagram, i) => {
      const shown = visible[i];
      diagram.board.hidden = !shown;
      if (shown) {
        const selected = shown === run ? request : shown.requests.find(r => request?.pair && r.pair === request.pair);
        diagram.render(data, shown, selected, eventIndex(selected, now), now, motion.matches);
      }
    });
    if (pickerRuns !== data.runs) {
      pickerRuns = data.runs;
      runOptions = data.runs.map(r => [r.id, tx(r.label)]);
    }
    if (pickerRequests !== run.requests) {
      pickerRequests = run.requests;
      requestOptions = [['', tr('No request', 'Без запроса')], ...sorted(run).map(r =>
        [r.id, `${tx(r.label)} · ${flowCaption(data, run, r.summary, lang)}`])];
    }
    options(runPicker, runOptions, run.id);
    options(requestPicker, requestOptions, request?.id || '');
    sideSwitch.hidden = !pair || Boolean(dual);
    if (pair && !dual) sides.forEach((side, i) => {
      const sideRun = findRun(i ? pair.after : pair.before);
      side.textContent = `${i ? 'B' : 'A'} · ${tx(sideRun.label)}`;
      side.setAttribute('aria-label', side.textContent);
      side.setAttribute('aria-pressed', String(run === sideRun));
      side.onclick = () => switchRun(sideRun.id);
    });
    const canCompare = Boolean(findPair());
    compareButton.hidden = !canCompare;
    compareButton.setAttribute('aria-pressed', String(comparison));
    liveButton.hidden = !isLive(run);
    liveButton.setAttribute('aria-pressed', String(follow));
    playButton.textContent = playing ? tr('Pause', 'Пауза') : tr('Play', 'Пуск');
    playButton.setAttribute('aria-label', playButton.textContent);
    range.max = String(duration());
    range.value = String(now);
    range.setAttribute('aria-valuetext', time(now));
    clock.textContent = `${time(now)} / ${time(duration())}`;
    const index = eventIndex(request, now);
    previous.disabled = !request || index < 0 || (index === 0 && now === request.events[0].t);
    next.disabled = !request || index >= request.events.length - 1;
    renderMarkers();
    renderDeltas(pair);
    renderLog(index);
    quiz.hidden = !question;
    for (const chart of charts) {
      const { metric, value, baseline, series, cursor, seek } = chart;
      if (chart.samples !== run.samples || chart.duration !== duration()) {
        chart.samples = run.samples;
        chart.duration = duration();
        const values = run.samples.filter(s => Number.isFinite(s.series?.[metric.key]));
        const readings = values.map(s => s.series[metric.key]);
        const min = Math.min(0, ...readings);
        const max = metric.max > 0 ? metric.max : Math.max(1, ...readings);
        const y = reading => 47 - Math.min(1, (reading - min) / (max - min)) * 44;
        baseline.setAttribute('d', `M 0,${y(0)} H 200`);
        series.setAttribute('points', values.map(s => `${s.t / duration() * 200},${y(s.series[metric.key])}`).join(' '));
      }
      const reading = sampleAt(run.samples, now)?.series?.[metric.key];
      value.textContent = reading == null ? '—' : number(reading);
      cursor.setAttribute('x1', now / duration() * 200);
      cursor.setAttribute('x2', now / duration() * 200);
      cursor.dataset.time = String(now);
      seek.max = range.max;
      seek.value = range.value;
      seek.setAttribute('aria-valuetext', time(now));
    }
  }

  function pause() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(frame);
    lastFrame = undefined;
    render();
    emit('pause', position());
  }
  function seekTo(value, index) {
    pause();
    follow = false;
    question = undefined;
    exactEvent = index;
    t = Math.max(0, Math.min(duration(), Math.round(value)));
    render();
    emit('seek', position());
  }
  function switchRun(id, restart = true) {
    const chosen = findRun(id);
    if (!chosen || chosen === run) return;
    const resume = restart && playing;
    pause();
    const pair = request?.pair;
    soughtPair = pair;
    run = chosen;
    request = pair ? run.requests.find(r => r.pair === pair) : undefined;
    exactEvent = undefined;
    question = undefined;
    cueEnd = undefined;
    follow = false;
    t = Math.min(t, duration());
    render();
    emit('run', position());
    if (resume) play();
  }
  function select(id, jump = true) {
    request = run.requests.find(r => r.id === id);
    soughtPair = request?.pair;
    exactEvent = undefined;
    if (jump && request) seekTo(request.events[0].t, 0);
    else render();
    emit('select', position());
  }
  function step(direction) {
    if (!request) return;
    let index = eventIndex(request, t);
    if (direction < 0 && index >= 0 && t > request.events[index].t) index++;
    const target = request.events[index + direction];
    if (target) seekTo(target.t, index + direction);
  }

  function openQuestion(entry, focus) {
    pause();
    follow = false;
    question = entry;
    renderQuestion(focus);
    render();
    emit('question', entry);
  }
  function renderQuestion(focus = false) {
    const entry = question;
    const caption = text => flowCaption(data, run, text, lang);
    quiz.hidden = false;
    const heading = element('h4', '', caption(entry.prompt));
    heading.tabIndex = -1;
    const existing = answers[entry.id];
    const choices = element('div', 'lf-choices');
    for (const choice of entry.choices) {
      const control = button(tx(choice.label), 'answer');
      control.dataset.choice = choice.id;
      if (existing) control.setAttribute('aria-pressed', String(existing === choice.id));
      control.onclick = () => {
        answers[entry.id] = choice.id;
        try { sessionStorage.setItem(storageKey, JSON.stringify(answers)); } catch { /* storage can be blocked */ }
        renderQuestion();
        quiz.querySelector('.lf-explanation').focus();
      };
      choices.append(control);
    }
    const close = button(tr('Close question', 'Закрыть вопрос'), 'close-question');
    close.onclick = () => {
      dismissed = entry.id;
      question = undefined;
      render();
      playButton.focus();
    };
    quiz.replaceChildren(element('span', 'lf-question-label', tr('Prediction', 'Прогноз')), heading, choices);
    if (existing) {
      const reveal = element('p', 'lf-explanation', caption(entry.explain));
      reveal.dataset.correct = String(existing === entry.answer);
      reveal.tabIndex = -1;
      quiz.append(reveal);
      if (entry.then) {
        const jump = button(tr('See the fixed run at this moment', 'К исправлению в этот момент'), 'then');
        jump.onclick = () => {
          switchRun(entry.then.run, false);
          seekTo(entry.then.t);
          playButton.focus();
        };
        quiz.append(jump);
      }
    }
    quiz.append(close);
    if (focus) heading.focus();
  }

  function tick(now) {
    if (!playing) return;
    const end = Math.min(cueEnd ?? duration(), duration());
    const target = Math.min(end, t + (lastFrame === undefined ? 0 : now - lastFrame) * rate);
    lastFrame = now;
    const crossed = relevantQuestions().filter(q =>
      !answers[q.id] && (q.id !== dismissed || q.t > t) && q.t >= t && q.t <= target)
      .sort((a, b) => a.t - b.t)[0];
    if (crossed) {
      t = crossed.t;
      exactEvent = undefined;
      openQuestion(crossed, root.contains(document.activeElement));
      emit('seek', position());
      return;
    }
    if (target > t) exactEvent = undefined;
    t = target;
    render();
    emit('seek', position());
    if (t >= end) {
      cueEnd = undefined;
      pause();
    } else frame = requestAnimationFrame(tick);
  }
  function play() {
    if (playing) return;
    if (question && !answers[question.id]) return;
    question = undefined;
    follow = false;
    if (t >= duration()) t = 0;
    if (cueEnd !== undefined && t >= cueEnd) cueEnd = undefined;
    playing = true;
    render();
    emit('play', position());
    frame = requestAnimationFrame(tick);
  }
  function compare(on) {
    comparison = Boolean(on && findPair());
    const pair = comparison && findPair();
    if (pair && ![pair.before, pair.after].includes(run.id)) switchRun(pair.before);
    t = Math.min(t, duration());
    render();
  }
  function applyCue(stepId, { autoplay = true } = {}) {
    const cue = data.story?.find(entry => entry.step === stepId && findRun(entry.run));
    if (!cue) return false;
    pause();
    cueStep = stepId;
    switchRun(cue.run, false);
    select(cue.select, false);
    seekTo(cue.t);
    cueEnd = cue.until;
    if (autoplay && !motion.matches && cue.until > cue.t) play();
    emit('cue', position());
    return true;
  }
  function setData(updated, { followLive = false } = {}) {
    const id = run.id;
    const selection = request;
    data = updated;
    extent = Math.max(...data.runs.map(r => r.duration));
    const active = data.runs.find(r => r.active);
    run = (followLive || follow ? active : undefined) || findRun(id) || data.runs[0];
    request = run.requests.find(r =>
      (run.id === id && r.id === selection?.id) || (soughtPair && r.pair === soughtPair));
    if (selection !== request) exactEvent = undefined;
    if (followLive || follow) {
      follow = true;
      pause();
      t = run.samples.at(-1)?.t ?? t;
    }
    t = Math.min(t, duration());
    render();
    emit('data', position());
  }
  function goLive() {
    if (!isLive(run)) return;
    pause();
    follow = true;
    exactEvent = undefined;
    question = undefined;
    t = run.samples.at(-1)?.t ?? 0;
    render();
    emit('seek', position());
  }

  runPicker.onchange = () => switchRun(runPicker.value);
  requestPicker.onchange = () => select(requestPicker.value);
  compareButton.onclick = () => compare(!comparison);
  liveButton.onclick = goLive;
  range.oninput = () => seekTo(range.valueAsNumber);
  speed.onchange = () => { rate = Number(speed.value); };
  playButton.onclick = () => playing ? pause() : play();
  previous.onclick = () => step(-1);
  next.onclick = () => step(1);
  const keyboard = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input,select,textarea')) return;
    if (event.code === 'Space' && !event.target.closest('button,a')) {
      event.preventDefault();
      playButton.click();
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const direction = event.key === 'ArrowLeft' ? -1 : 1;
      if (event.shiftKey) seekTo(t + 1000 * direction);
      else step(direction);
    }
  };
  const onMotion = () => { if (motion.matches) pause(); render(); };
  root.addEventListener('keydown', keyboard);
  widescreen.addEventListener('change', render);
  motion.addEventListener('change', onMotion);
  render();

  return {
    seek: seekTo, play, pause, select, setRun: switchRun, compare, applyCue, setData, position,
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name)?.delete(fn);
    },
    destroy() {
      pause();
      diagrams.forEach(d => d.destroy());
      root.removeEventListener('keydown', keyboard);
      widescreen.removeEventListener('change', render);
      motion.removeEventListener('change', onMotion);
      listeners.clear();
      root.replaceChildren();
    },
  };
}
