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

const numbers = Object.fromEntries(['en', 'ru'].map(lang =>
  [lang, new Intl.NumberFormat(lang, { maximumFractionDigits: 2, useGrouping: 'min2' }).format]));
const outcomeTone = outcome => outcome === 'ok' ? 'good' : outcome === 'late' ? 'warn' : 'bad';

export function flowCaption(data, run, text, lang, event, cause, through = Infinity) {
  const pair = data.compare?.[0];
  const sample = cause?.evidence && run.samples.find(s => s.t >= (cause.evidence.at ?? cause.from));
  let withheld = false;
  const total = (source, key) => {
    if (source?.duration > through) {
      withheld = true;
      return;
    }
    return source?.totals?.[key];
  };
  const value = key => {
    const [scope, name] = key.split('.');
    if (name !== undefined && (scope === 'before' || scope === 'after'))
      return total(data.runs.find(r => r.id === pair?.[scope]), name);
    if (sample?.t > through) {
      withheld = true;
      return;
    }
    if (name === undefined) {
      const readings = Object.values(sample?.nodes || {}).filter(node => Object.hasOwn(node, key));
      return event?.data?.[key] ?? sample?.series?.[key]
        ?? (readings.length === 1 ? readings[0][key] : total(run, key));
    }
    return sample?.nodes?.[scope]?.[name];
  };
  // {n} prints a value; {n|one|few|many} (Russian) or {n|one|other} (English) picks a word form for it.
  const caption = flowText(text, lang).replace(/\{([a-zA-Z0-9_.-]+)(?:\|([^}]*))?\}/g, (placeholder, key, forms) => {
    const v = value(key);
    if (forms === undefined) return typeof v === 'number' ? (numbers[lang] ?? numbers.en)(v) : v ?? '—';
    const words = forms.split('|');
    const n = Math.abs(Number(v));
    if (!Number.isFinite(n)) return words.at(-1);
    if (words.length === 2) return n === 1 ? words[0] : words[1];
    const [one, few, many] = words;
    if (!Number.isInteger(n)) return few;
    const d = n % 10, h = n % 100;
    return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
  });
  return withheld ? undefined : caption;
}

const symbols = {
  clients: '◎', gateway: '⇥', service: '▤', cache: '◇', database: '▱', queue: '≡',
  broker: '⇄', worker: '⚙', cdn: '◈', dns: '↔', store: '▣', device: '▯',
  provider: '◉', ledger: '▥',
};

// Join boxes through the grid gutters. Choose the shortest route outside every
// box, including on the folded layout where distant columns may share a row.
function wireRoute(a, b, boxes, xs, ys, taken = []) {
  const portX = (box, x) => x < box.x ? box.left - 4 : box.right + 4;
  const portY = (box, y) => y < box.y ? box.top - 4 : box.bottom + 4;
  const clear = (from, to) => {
    const x1 = Math.min(from[0], to[0]), x2 = Math.max(from[0], to[0]);
    const y1 = Math.min(from[1], to[1]), y2 = Math.max(from[1], to[1]);
    return boxes.every(box => x2 <= box.left - 2 || x1 >= box.right + 2
      || y2 <= box.top - 2 || y1 >= box.bottom + 2);
  };
  let best;
  let shortest = Infinity;
  let fallback;
  let fallbackLength = Infinity;
  function consider(points, penalty = 0) {
    const route = points.filter((point, i) => !i || point[0] !== points[i - 1][0] || point[1] !== points[i - 1][1]);
    let length = (route.length - 2) * 12 + penalty;
    for (let i = 1; i < route.length; i++) {
      const from = route[i - 1], to = route[i];
      if (!clear(from, to)) return;
      length += Math.abs(from[0] - to[0]) + Math.abs(from[1] - to[1]);
    }
    if (route.length < 2) return;
    if (length < fallbackLength) {
      fallbackLength = length;
      fallback = route;
    }
    if (length >= shortest) return;
    const segments = routeSegments(route, a, b);
    if (segments.some(segment => taken.some(other => overlaps(segment, other)))) return;
    shortest = length;
    best = route;
  }

  // Try a detour on a free centre line first. If the gutters are busy, fan
  // out in 4px lanes. The outer gutters have 7px between line and card.
  const lanes = (tracks, offset) => tracks.map(track => track + offset)
    .filter(track => track >= tracks[0] - 4 && track <= tracks.at(-1) + 4);
  const offsets = [0, -4, 4, -8, 8];
  // A full-width node can sit directly over a gutter. In that case its
  // first segment can span several rows, so move the port along the card too.
  for (const shift of offsets) {
    for (const offset of offsets) {
      const penalty = 3 * (Math.abs(offset) + Math.abs(shift));
      for (const x of lanes(xs, offset)) {
        const y1 = a.y + shift, y2 = b.y + shift;
        consider([[portX(a, x), y1], [x, y1], [x, y2], [portX(b, x), y2]], penalty);
      }
      for (const y of lanes(ys, offset)) {
        const x1 = a.x + shift, x2 = b.x + shift;
        consider([[x1, portY(a, y)], [x1, y], [x2, y], [x2, portY(b, y)]], penalty);
      }
    }
  }
  if (best) return best;

  // On a folded grid a route may need to go around an entire row.
  const tracks = axis => offsets.flatMap(offset => lanes(axis, offset));
  const rows = tracks(ys);
  const columns = tracks(xs);
  for (const startY of rows) {
    const start = [a.x, portY(a, startY)];
    if (!clear(start, [a.x, startY])) continue;
    for (const endY of rows) {
      const end = [b.x, portY(b, endY)];
      if (!clear([b.x, endY], end)) continue;
      for (const x of columns) consider([start, [a.x, startY], [x, startY], [x, endY], [b.x, endY], end]);
    }
  }
  return best || fallback;
}

function routeSegments(route, a, b) {
  return route.slice(1).map((point, i) => {
    const prev = route[i];
    const axis = prev[0] === point[0] ? 0 : 1;
    const start = prev[1 - axis], end = point[1 - axis];
    return { axis, line: point[axis], low: Math.min(start, end), high: Math.max(start, end),
      port: i === 0 ? a : i === route.length - 2 ? b : null };
  });
}

// Two segments on one line read as one wire when they overlap or nearly
// touch. Only the short stubs at a port both wires use may meet there.
function overlaps(a, b) {
  if (a.axis !== b.axis || Math.abs(a.line - b.line) >= 4) return false;
  const shared = Math.min(a.high, b.high) - Math.max(a.low, b.low);
  if (a.port && a.port === b.port) return shared > 8;
  return shared > -8;
}

function gutters(boxes, start, end) {
  const tracks = new Map();
  for (const box of boxes) tracks.set(box[start], Math.max(box[end], tracks.get(box[start]) ?? 0));
  const sorted = [...tracks].sort(([a], [b]) => a - b);
  return [sorted[0][0] - 7, ...sorted.slice(1).map(([edge], i) => (sorted[i][1] + edge) / 2),
    sorted.at(-1)[1] + 7];
}

function diagram(topology, tr, tx, number) {
  const board = element('section', 'lf-board');
  const header = element('header', 'lf-board-head');
  const title = element('h4', 'lf-board-title');
  const source = element('span', 'lf-source');
  header.append(title, source);
  const scene = element('div', 'lf-scene');
  const grid = element('div', 'lf-grid');
  const links = svg('svg', { class: 'lf-links', 'aria-hidden': 'true' });
  const overlay = svg('svg', { class: 'lf-overlay', 'aria-hidden': 'true' });
  const linksDetail = element('details', 'lf-edge-detail');
  linksDetail.open = topology.edges.length <= 5;
  linksDetail.append(element('summary', '', tr('Connection counts', 'Счётчики связей')));
  const counters = element('div', 'lf-edges');
  linksDetail.append(counters);
  const calls = element('div', 'lf-calls');
  const edges = new Map();
  const nodes = new Map();
  const groups = new Map();
  const boxes = [];
  const wires = new Map();

  for (const node of topology.nodes) {
    const key = node.group || node.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  }
  const columnCounts = new Map();
  for (const members of groups.values()) {
    const col = (members.find(n => n.id === members[0].group) || members[0]).col;
    columnCounts.set(col, (columnCounts.get(col) || 0) + 1);
  }
  // Keep two adjacent columns with multiple nodes aligned in the folded grid.
  const columns = Math.max(...columnCounts.keys()) + 1;
  const pairMiddle = (columns === 3 || columns === 4 && columnCounts.get(3) === 1)
    && columnCounts.get(0) === 1 && columnCounts.get(1) > 1 && columnCounts.get(2) > 1;
  const shift = pairMiddle ? 1 : 0;
  const foldedRows = new Set();
  for (const [key, members] of groups) {
    const groupNode = members.find(n => n.id === key);
    const main = groupNode || members[0];
    const item = element('div', 'lf-node');
    const heading = element('div', 'lf-node-heading');
    const icon = element('span', 'lf-icon', symbols[main.kind]);
    icon.setAttribute('aria-hidden', 'true');
    const name = tx(topology.groups?.[key] || main.label);
    heading.append(icon, element('strong', '', name));
    const replicas = element('div', 'lf-replicas');
    item.append(heading);
    if (members.length > 1) item.append(replicas);
    for (const n of members) {
      const replica = members.length > 1 && n !== groupNode
        ? element('div', 'lf-replica', tx(n.label))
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
      nodes.set(n.id, { item, replica, gauges, name: replica ? tx(n.label) : name });
    }
    item.dataset.node = key;
    item.style.setProperty('--col', main.col + 1);
    item.style.setProperty('--row', main.row + 1);
    const leading = pairMiddle && main.col === 0;
    const trailing = pairMiddle && main.col === 3;
    const foldedCol = main.col + shift;
    const row = leading ? 0 : trailing ? Math.max(...topology.nodes.map(n => n.row)) + 2
      : main.row * (columns > 2 && !shift ? 2 : 1) + Math.floor(foldedCol / 2);
    foldedRows.add(row);
    boxes.push({ item, members, row, col: foldedCol % 2 + 1, fullWidth: leading || trailing });
    grid.append(item);
  }
  const rows = [...foldedRows].sort((a, b) => a - b);
  for (const { item, row, col, fullWidth } of boxes) {
    item.style.setProperty('--phone-col', fullWidth ? '1 / -1' : col);
    item.style.setProperty('--phone-row', rows.indexOf(row) + 1);
  }
  grid.style.setProperty('--columns', columns);

  const edgeNames = topology.edges.map(edge => tx(edge.label));
  for (const [index, edge] of topology.edges.entries()) {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    const key = [from.item.dataset.node, to.item.dataset.node].join('/');
    if (!wires.has(key)) {
      const line = svg('path', { class: 'lf-wire', 'data-edge': edge.id });
      const arrow = svg('path', { class: 'lf-arrow' });
      links.append(line, arrow);
      wires.set(key, { from: from.item, to: to.item, line, arrow, readings: [] });
    }
    const wire = wires.get(key);
    const label = element('div', 'lf-counter');
    label.dataset.edge = edge.id;
    const endpoints = `${from.name} → ${to.name}`;
    const description = edgeNames[index];
    const name = description && edgeNames.indexOf(description) === edgeNames.lastIndexOf(description)
      ? description : endpoints;
    label.title = [endpoints, description].filter(Boolean).join(' · ');
    const count = element('span', 'lf-count');
    label.append(element('span', '', name), count);
    counters.append(label);
    edges.set(edge.id, { edge, wire, label, count, name });
  }
  const highlightedWire = svg('path', { class: 'lf-wire lf-highlight', visibility: 'hidden' });
  const pins = svg('g');
  const token = svg('circle', { class: 'lf-token', r: 7, visibility: 'hidden' });
  overlay.append(highlightedWire, pins, token);
  scene.append(grid, links, overlay, calls, linksDetail);
  board.append(header, scene);

  let activeEvent;
  let callouts = [];
  let reduced;
  let route;
  let request;
  let currentTime;
  const point = (node, origin) => {
    const rect = node.getBoundingClientRect();
    const left = rect.left - origin.left, top = rect.top - origin.top;
    const w = rect.width, h = rect.height;
    return { left, top, w, h, right: left + w, bottom: top + h, x: left + w / 2, y: top + h / 2 };
  };
  function draw() {
    const origin = scene.getBoundingClientRect();
    if (!origin.width || board.hidden) return;
    const layout = new Map(boxes.map(({ item }) => [item, point(item, origin)]));
    const rects = [...layout.values()];
    const partial = rects.filter(box => box.w < grid.clientWidth - 1);
    const xs = gutters(partial.length ? partial : rects, 'left', 'right');
    const ys = gutters(rects, 'top', 'bottom');
    const taken = [];
    for (const wire of wires.values()) {
      const { from, to, line, arrow } = wire;
      const a = layout.get(from), b = layout.get(to);
      if (a === b) {
        const { right: x, y } = a;
        line.setAttribute('d', `M ${x},${y - 9} q 16,-8 16,9 q 0,17 -16,9`);
        arrow.setAttribute('d', `M ${x + 6},${y + 8} L ${x},${y + 9} l 6,4`);
        wire.anchor = { x: x + 16, y };
        continue;
      }
      const points = wireRoute(a, b, rects, xs, ys, taken);
      if (points) taken.push(...routeSegments(points, a, b));
      if (!points) {
        line.removeAttribute('d');
        arrow.removeAttribute('d');
        wire.anchor = undefined;
        continue;
      }
      const [x, y] = points.at(-1);
      const [lastX, lastY] = points.at(-2);
      const dx = Math.sign(x - lastX), dy = Math.sign(y - lastY);
      line.setAttribute('d', 'M ' + points.map(point => point.join(',')).join(' L '));
      arrow.setAttribute('d', `M ${x - dx * 6 + dy * 3},${y - dy * 6 + dx * 3} L ${x},${y} L ${x - dx * 6 - dy * 3},${y - dy * 6 - dx * 3}`);
      wire.anchor = line.getPointAtLength(line.getTotalLength() / 2);
    }
    for (const { cause, pin } of callouts) {
      const node = nodes.get(cause.node);
      const box = node && point(node.replica || node.item, origin);
      const anchor = box ? { x: box.right - 7, y: box.top + 7 } : edges.get(cause.edge)?.wire.anchor;
      pin.setAttribute('visibility', anchor ? 'visible' : 'hidden');
      if (anchor) {
        pin.setAttribute('x', anchor.x);
        pin.setAttribute('y', anchor.y);
      }
    }
    drawToken(origin);
  }
  function drawToken(origin) {
    if (!origin.width) return;
    highlightedWire.setAttribute('visibility', 'hidden');
    if (!activeEvent) {
      token.setAttribute('visibility', 'hidden');
      delete token.dataset.at;
      return;
    }
    const via = nodes.get(activeEvent.via);
    const n = nodes.get(activeEvent.at);
    const at = point(via?.item === n.item && via.replica || n.replica || n.item, origin);
    let position = { x: at.left + 4, y: at.top + 4 };
    const wire = [...edges.values()].find(({ edge }) =>
      (edge.from === activeEvent.at && edge.to === activeEvent.to)
      || (edge.to === activeEvent.at && edge.from === activeEvent.to));
    if (wire?.wire.line.hasAttribute('d')) {
      const line = wire.wire.line;
      highlightedWire.setAttribute('d', line.getAttribute('d'));
      highlightedWire.setAttribute('visibility', 'visible');
      const next = request.events[route + 1];
      if (!reduced && next?.at === activeEvent.to && next.t > activeEvent.t && currentTime > activeEvent.t) {
        const progress = Math.min(1, (currentTime - activeEvent.t) / Math.min(260, next.t - activeEvent.t));
        position = line.getPointAtLength(line.getTotalLength() *
          (wire.edge.from === activeEvent.at ? progress : 1 - progress));
      }
    }
    token.setAttribute('cx', position.x);
    token.setAttribute('cy', position.y);
    token.setAttribute('visibility', 'visible');
    token.dataset.at = activeEvent.at;
    token.dataset.tone = activeEvent.end ? outcomeTone(request.outcome) : '';
  }
  let resizeFrame;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(draw);
  });
  observer.observe(scene);
  observer.observe(grid);

  return {
    board,
    destroy() {
      observer.disconnect();
      cancelAnimationFrame(resizeFrame);
    },
    render(data, run, selected, eventIndex, t, staticToken, causes) {
      board.dataset.run = run.id;
      title.textContent = tx(run.label);
      source.textContent = run.source === 'model' ? tr('Model', 'Модель')
        : run.source === 'panel'
        ? (isLive(run) ? tr('Live', 'В эфире') : tr('Panel run', 'Запуск в панели'))
        : tr('Recording', 'Запись');
      source.dataset.active = String(Boolean(isLive(run)));
      request = selected;
      route = eventIndex;
      activeEvent = request?.events[eventIndex];
      currentTime = t;
      reduced = staticToken;
      const reading = sampleAt(run.samples, t);
      const states = ['bad', 'warn', 'ok'];
      for (const { item, members } of boxes) {
        const readings = members.map(n => reading?.nodes?.[n.id]?.state);
        item.dataset.state = reading?.nodes?.[item.dataset.node]?.state
          || states.find(state => readings.includes(state)) || 'idle';
        item.dataset.selected = String(nodes.get(activeEvent?.at)?.item === item);
      }
      for (const [id, { item, replica, gauges }] of nodes) {
        const state = reading?.nodes?.[id];
        const active = activeEvent?.at === id;
        if (replica) {
          replica.dataset.state = state?.state || 'idle';
          replica.dataset.selected = String(active || activeEvent?.via === id);
        }
        const extra = Object.entries(state || {}).filter(([key]) =>
          key !== 'state' && !gauges.some(({ gauge }) => gauge.key === key));
        const description = extra.map(([key, value]) => {
          const label = key === 'owner' ? tr('Owner', 'Владелец') : key.replaceAll('_', ' ');
          return `${label}: ${nodes.get(value)?.name ?? (typeof value === 'number' ? number(value) : value)}`;
        }).join(' · ');
        const target = replica || item;
        if (target.title !== description) target.title = description;
        for (const { gauge, readout, track, slots } of gauges) {
          const value = state?.[gauge.key];
          readout.textContent = value == null ? '—' : number(value) + (gauge.max ? `/${number(gauge.max)}` : '');
          if (track) track.style.setProperty('--fill', `${Math.min(100, Math.max(0, (value || 0) / gauge.max * 100))}%`);
          for (const [index, slot] of slots.entries()) slot.classList.toggle('filled', index < value);
        }
      }
      for (const wire of wires.values()) wire.readings.length = 0;
      for (const [id, { wire, label, count }] of edges) {
        const edge = reading?.edges?.[id];
        if (edge) wire.readings.push(edge);
        label.dataset.state = edge?.state || 'idle';
        count.textContent = edge ? `↑${number(edge.out || 0)}  ↓${number(edge.back || 0)}` : '—';
        count.setAttribute('aria-label', edge ? `${tr('Sent', 'Отправлено')} ${edge.out || 0}, ${tr('Returned', 'Вернулось')} ${edge.back || 0}` : '—');
      }
      for (const { line, arrow, readings } of wires.values()) {
        line.dataset.state = arrow.dataset.state = states.find(state => readings.some(r => r.state === state)) || 'idle';
        const volume = readings.reduce((sum, r) => sum + (r.out || 0) + (r.back || 0), 0);
        line.style.strokeWidth = String(1.15 + Math.min(2, Math.log10(volume + 1) / 2));
      }
      const previous = callouts.map(entry => entry.cause);
      const visible = causes.filter(c => c.from <= t && t <= c.to);
      if (visible.length !== previous.length || visible.some((cause, i) => cause !== previous[i])) {
        callouts = visible.map(cause => {
          const card = element('div', 'lf-call');
          card.dataset.cause = cause.id;
          card.dataset.tone = cause.tone;
          const caption = text => flowCaption(data, run, text, tr('en', 'ru'), null, cause);
          const target = nodes.get(cause.node) || edges.get(cause.edge);
          card.append(element('span', 'lf-call-target', target?.name),
            element('strong', '', caption(cause.title)), element('span', '', caption(cause.text)));
          const pin = svg('rect', { class: 'lf-pin', width: 7, height: 7, rx: 2, 'data-tone': cause.tone });
          // The square marks the cause. The round token identifies the selected request.
          pin.setAttribute('transform', 'translate(-3.5 -3.5)');
          return { cause, card, pin };
        });
        calls.replaceChildren(...callouts.map(c => c.card));
        pins.replaceChildren(...callouts.map(c => c.pin));
        draw();
      } else if (!board.hidden) drawToken(scene.getBoundingClientRect());
    },
  };
}

// Panel payloads are parsed JSON. Stop at the first changed field without serializing
// an unchanged topology on each live update.
function sameTopology(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => sameTopology(a[key], b[key]));
}

let noteIds = 0;

// Keep the audio clock independent of the run clock:
// reaching the next boundary may stop the run while the current line finishes.
function narrate(beats, caption, counter, tr, audio) {
  let index = -1;
  let sound = false;
  let spoken = false;
  let remaining = 0;
  let attempt = 0;
  let timeout;
  function clearWait() {
    clearTimeout(timeout);
    timeout = undefined;
  }
  function waitForAudio() {
    timeout ??= setTimeout(textOnly, 4000);
  }
  const finished = () => spoken ? audio.ended : remaining <= 0;
  const textOnly = () => {
    if (!spoken) return;
    remaining -= audio.currentTime * 1000;
    pause();
    spoken = false;
    counter.textContent += tr(' · Captions only', ' · Только текст');
  };
  function pause() {
    attempt++;
    clearWait();
    audio.onerror = audio.onplaying = audio.onwaiting = audio.onstalled = audio.onended = null;
    audio.pause();
  }
  function show(i) {
    pause();
    index = i;
    const beat = beats[i];
    caption.textContent = beat?.text ?? '';
    counter.textContent = beat ? `${i + 1} / ${beats.length}` : '';
    remaining = beat ? Math.max(2500, Array.from(beat.text).length * 1000 / 14) : 0;
    spoken = Boolean(sound && beat?.audio);
    if (spoken) audio.src = beat.audio;
    else if (sound && beat) counter.textContent += tr(' · Captions only', ' · Только текст');
  }
  function play() {
    if (!spoken || finished()) return;
    const current = ++attempt;
    // Bound both startup and later interruptions, even with repeated stalls.
    waitForAudio();
    audio.onwaiting = audio.onstalled = waitForAudio;
    audio.onplaying = audio.onended = clearWait;
    audio.onerror = () => { if (audio.error) textOnly(); };
    audio.play().catch(() => {
      // Seeking or pausing also rejects pending play() calls.
      if (current === attempt) textOnly();
    });
  }
  return {
    play, pause, finished,
    seek(time, end, pending) {
      if (time > end) { show(beats.length); return; }
      const exact = beats.findIndex(beat => beat.t === time);
      show(exact < 0 || (pending && beats[exact].revealedBy)
        ? beats.findLastIndex(beat => beat.t < time) : exact);
    },
    setSound(on) {
      if (sound === on) return;
      sound = on;
      show(index);
      // The cue can start before the first line. Prime its source for iOS.
      if (on && index < 0 && beats[0].audio) audio.src = beats[0].audio;
    },
    boundary() { return beats[index + 1]?.t ?? Infinity; },
    elapse(ms) { if (!spoken) remaining -= ms; },
    advance(time, pending) {
      const next = beats[index + 1];
      if (!finished() || !next || next.t > time || (pending && next.revealedBy)) return;
      show(index + 1);
      play();
    },
  };
}

export function createFlow(root, { data, lang = 'en', mode = 'explore' }) {
  // The site bundles the sheet with lab-flow-view, so the first paint has it.
  // A local panel attaches it here.
  if (!document.querySelector(`lab-flow-view, link[href="${stylesheet}"]`)) {
    const link = element('link');
    link.rel = 'stylesheet';
    link.href = stylesheet;
    document.head.append(link);
  }

  const tr = (en, ru) => lang === 'ru' ? ru : en;
  const tx = pair => flowText(pair, lang);
  const number = numbers[lang] ?? numbers.en;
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
  let narration;
  let narratedCue;
  let voice;
  let unlocked = false;
  let resumeAfterAnswer = false;
  let follow = false;
  let soughtPair;

  root.classList.add('lab-flow');
  root.dataset.mode = mode;
  root.lang = lang;
  root.setAttribute('role', 'group');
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
  const summary = element('p', 'lf-request-summary');
  // Touch screens never show a title, so say why Compare is unavailable.
  const compareNote = element('span', 'lf-compare-note');
  compareNote.id = `lf-compare-note-${++noteIds}`;
  compareButton.setAttribute('aria-describedby', compareNote.id);
  toolbar.append(runField, requestField, liveButton, compareButton, compareNote, sideSwitch, summary);
  const boards = element('div', 'lf-boards');
  let diagrams;
  let topology;
  function renderTopology() {
    if (topology && sameTopology(topology, data.topology)) return;
    topology = data.topology;
    diagrams?.forEach(item => item.destroy());
    diagrams = Array.from({ length: 2 }, () => diagram(data.topology, tr, tx, number));
    boards.replaceChildren(diagrams[0].board);
  }
  renderTopology();
  const narrationBar = element('div', 'lf-narration');
  narrationBar.hidden = true;
  const subtitle = element('p', 'lf-subtitle');
  subtitle.setAttribute('aria-live', 'polite');
  subtitle.setAttribute('aria-atomic', 'true');
  const counter = element('span', 'lf-beat');
  const sound = button(tr('Play with sound', 'Смотреть со звуком'), 'sound');
  const silent = button(tr('Without sound', 'Без звука'), 'silent');
  narrationBar.append(subtitle, sound, silent, counter);
  const timeline = element('section', 'lf-timeline');
  const controls = element('div', 'lf-controls');
  const playButton = button(tr('Play', 'Пуск'), 'play');
  const previous = button('‹', 'previous', tr('Previous event', 'Предыдущее событие'));
  const next = button('›', 'next', tr('Next event', 'Следующее событие'));
  const clock = element('span', 'lf-clock');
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
  const chartRun = element('strong', 'lf-chart-run');
  chartList.append(chartRun);
  const log = element('section', 'lf-log');
  const logTitle = element('h4', '', tr('Event log', 'Журнал событий'));
  const announcement = element('p', 'lf-sr');
  announcement.setAttribute('aria-live', 'polite');
  announcement.setAttribute('aria-atomic', 'true');
  const logList = element('ol');
  log.append(logTitle, announcement, logList);
  lower.append(chartList, log);
  root.replaceChildren(toolbar, boards, narrationBar, timeline, quiz, deltas, lower);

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

  const findPair = () => data.compare?.find(c => [c.before, c.after].includes(run.id));
  const widescreen = matchMedia('(min-width: 900px)');
  let extent = Math.max(...data.runs.map(r => r.duration));
  const duration = () => extent;
  function position() {
    return { run: run.id, t: Math.round(t), select: request?.id, pair: request?.pair, playing };
  }
  const relevantQuestions = (target = run) => isLive(target) ? [] : (data.questions || []).filter(q => q.run === target.id);
  function eventIndex(selected, current) {
    if (!selected) return -1;
    if (selected === request && selected.events[exactEvent]?.t <= current) return exactEvent;
    return selected.events.findLastIndex(event => event.t <= current);
  }

  // Keep future results out of the DOM, including picker text and accessible labels.
  let predicting = false;
  let visibleCauses = [];
  let displayedMarkers;
  function renderMarkers() {
    const width = markers.clientWidth;
    const entries = [
      ...(run.trigger ? [{ t: run.trigger.t, kind: 'trigger', label: tx(run.trigger.label) }] : []),
      ...visibleCauses.map(c => ({ t: c.from, to: c.to, kind: c.tone, label: flowCaption(data, run, c.title, lang, null, c) })),
      ...relevantQuestions().map(q => ({ t: q.t, kind: 'question', label: flowCaption(data, run, q.prompt, lang), question: q })),
    ];
    const key = JSON.stringify([entries, duration(), width]);
    if (key === displayedMarkers) return;
    displayedMarkers = key;
    triggerLabel.textContent = run.trigger ? `${time(run.trigger.t)} · ${tx(run.trigger.label)}` : '';
    triggerLabel.hidden = !run.trigger;
    const questionLanes = [];
    const causeLanes = [];
    markers.replaceChildren(...entries.sort((a, b) => a.t - b.t).flatMap(entry => {
      const marker = button(entry.question ? '?' : '', 'marker', `${time(entry.t)} · ${entry.label}`);
      marker.dataset.kind = entry.kind;
      if (entry.question) marker.dataset.question = entry.question.id;
      marker.title = entry.label;
      marker.style.left = `${entry.t / duration() * 100}%`;
      if (entry.kind !== 'trigger') {
        const lanes = entry.question ? questionLanes : causeLanes;
        const x = entry.t / duration() * width;
        const free = lanes.findIndex(end => x - end >= (entry.question ? 24 : 15));
        const lane = free < 0 ? lanes.length : free;
        lanes[lane] = x;
        marker.style.setProperty('--lane', lane);
      }
      marker.onclick = () => {
        seekTo(entry.t);
        if (entry.question) openQuestion(question ?? entry.question, true);
      };
      if (entry.to === undefined) return [marker];
      const window = element('span', 'lf-window');
      window.dataset.tone = entry.kind;
      window.style.left = marker.style.left;
      window.style.width = `${(entry.to - entry.t) / duration() * 100}%`;
      return [window, marker];
    }));
    const causeHeight = Math.max(23, 10 + causeLanes.length * 13);
    markers.style.setProperty('--question-top', `${causeHeight}px`);
    markers.style.minHeight = `${causeHeight + questionLanes.length * 22}px`;
  }
  let markerFrame;
  const markerObserver = new ResizeObserver(() => {
    cancelAnimationFrame(markerFrame);
    markerFrame = requestAnimationFrame(renderMarkers);
  });
  markerObserver.observe(markers);

  let logKey;
  function renderLog(index, through) {
    const events = request
      ? request.events.filter(event => event.t <= through).map((event, i) => ({
        t: event.t, i, label: flowCaption(data, run, data.vocab[event.type]?.text, lang, event, null, through),
        tone: event.end ? outcomeTone(request.outcome) : data.vocab[event.type]?.tone,
      })).filter(entry => entry.label !== undefined)
      : visibleCauses.map(cause => ({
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
      const active = request ? index === entry.i : entry.current;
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
    if (!pair) {
      if (deltaKey !== undefined) deltas.replaceChildren();
      deltaKey = undefined;
      return;
    }
    const before = findRun(pair.before);
    const after = findRun(pair.after);
    const partial = isLive(before) || isLive(after);
    const key = JSON.stringify([pair, before.totals, after.totals, partial]);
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
      const value = n => n == null ? '—' : number(n);
      const readings = element('strong');
      readings.append(element('span', '', `${value(from)} →`), element('span', '', value(to)));
      row.append(element('span', '', tx(metric.label)), readings);
      return row;
    }));
    if (partial) deltas.prepend(element('strong', '', tr('Partial results', 'Промежуточные итоги')));
  }

  let pickerRuns;
  let pickerRequests;
  let requestOptions;
  let runOptions;
  function render() {
    if (!run) return;
    const now = Math.round(t);
    const nextQuestion = relevantQuestions().reduce((earliest, q) =>
      !answers[q.id] && q.t >= now ? Math.min(earliest, q.t) : earliest, Infinity);
    const pending = nextQuestion !== Infinity;
    // Keep the clock at the question, but do not show the event that answers it.
    // A question at zero has no preceding sample.
    const readingTime = Math.min(now, nextQuestion - 1);
    const through = pending ? readingTime : Infinity;
    if (pending !== predicting) pickerRequests = undefined;
    predicting = pending;
    visibleCauses = (run.causes || []).filter(c => c.from <= through && c.to < nextQuestion
      && (!pending || [c.title, c.text].every(text =>
        flowCaption(data, run, text, lang, null, c, through) !== undefined)));
    const candidate = findPair();
    const blocked = candidate && [candidate.before, candidate.after].some(id =>
      relevantQuestions(findRun(id)).some(q => !answers[q.id]));
    if (!candidate || blocked) comparison = false;
    root.dataset.run = run.id;
    root.dataset.time = String(now);
    root.dataset.playing = String(playing);
    root.dataset.request = request?.id || '';
    root.dataset.pair = request?.pair || '';
    root.dataset.step = cueStep || '';
    const pair = comparison && candidate;
    const dual = pair && widescreen.matches;
    boards.classList.toggle('lf-dual', Boolean(dual));
    const visible = dual ? [findRun(pair.before), findRun(pair.after)] : [run];
    diagrams.forEach((diagram, i) => {
      const shown = visible[i];
      diagram.board.hidden = !shown;
      if (!shown) diagram.board.remove();
      else {
        if (!diagram.board.parentNode) boards.append(diagram.board);
        const selected = shown === run ? request : shown.requests.find(r => request?.pair && r.pair === request.pair);
        diagram.render(data, shown, selected, eventIndex(selected, readingTime), readingTime, motion.matches,
          shown === run ? visibleCauses : shown.causes || []);
      }
    });
    if (pickerRuns !== data.runs) {
      pickerRuns = data.runs;
      runOptions = data.runs.map(r => [r.id, tx(r.label)]);
    }
    if (pickerRequests !== run.requests) {
      pickerRequests = run.requests;
      requestOptions = [['', tr('No request', 'Без запроса')], ...sorted(run).map((r, i) =>
        [r.id, predicting ? `${tr('Request', 'Запрос')} ${i + 1}` : `${tx(r.label)} · ${flowCaption(data, run, r.summary, lang)}`])];
    }
    options(runPicker, runOptions, run.id);
    options(requestPicker, requestOptions, request?.id || '');
    summary.hidden = !request || predicting;
    const description = summary.hidden ? '' : flowCaption(data, run, request.summary, lang);
    if (summary.textContent !== description) summary.textContent = description || '';
    sideSwitch.hidden = !pair || Boolean(dual);
    if (pair && !dual) sides.forEach((side, i) => {
      const sideRun = findRun(i ? pair.after : pair.before);
      side.textContent = `${i ? 'B' : 'A'} · ${tx(sideRun.label)}`;
      side.setAttribute('aria-label', side.textContent);
      side.setAttribute('aria-pressed', String(run === sideRun));
      side.onclick = () => switchRun(sideRun.id);
    });
    compareButton.hidden = !candidate;
    compareButton.disabled = Boolean(blocked);
    compareNote.textContent = blocked ? tr('Answer the questions in both runs to compare them.',
      'Ответьте на вопросы в обоих опытах, чтобы сравнить их.') : '';
    compareNote.hidden = !candidate || !blocked;
    compareButton.setAttribute('aria-pressed', String(comparison));
    liveButton.hidden = !isLive(run);
    liveButton.setAttribute('aria-pressed', String(follow));
    playButton.disabled = Boolean(question && !answers[question.id]);
    if (narration) sound.disabled = silent.disabled = playButton.disabled;
    playButton.textContent = playing ? tr('Pause', 'Пауза') : tr('Play', 'Пуск');
    playButton.setAttribute('aria-label', playButton.textContent);
    range.max = String(duration());
    range.value = String(now);
    range.setAttribute('aria-valuetext', time(now));
    clock.textContent = `${time(now)} / ${time(duration())}`;
    const index = eventIndex(request, readingTime);
    previous.disabled = !request || index < 0 || (index === 0 && now === request.events[0].t);
    next.disabled = !request || index >= request.events.length - 1;
    renderMarkers();
    renderDeltas(pair);
    chartRun.hidden = !pair;
    chartRun.textContent = pair ? tx(run.label) : '';
    renderLog(index, through);
    quiz.hidden = !question;
    const lastSample = sampleAt(run.samples, readingTime);
    for (const chart of charts) {
      const { metric, value, baseline, series, cursor, seek } = chart;
      const endSample = predicting ? lastSample : null;
      if (chart.samples !== run.samples || chart.duration !== duration() || chart.through !== endSample) {
        chart.through = endSample;
        chart.samples = run.samples;
        chart.duration = duration();
        const values = run.samples.filter(s => s.t <= through && Number.isFinite(s.series?.[metric.key]));
        const readings = values.map(s => s.series[metric.key]);
        const min = Math.min(0, ...readings);
        const max = metric.max > 0 ? metric.max : Math.max(1, ...readings);
        const y = reading => 47 - Math.min(1, (reading - min) / (max - min)) * 44;
        baseline.setAttribute('d', `M 0,${y(0)} H 200`);
        series.setAttribute('points', values.map(s => `${s.t / duration() * 200},${y(s.series[metric.key])}`).join(' '));
      }
      const reading = lastSample?.series?.[metric.key];
      value.textContent = reading == null ? '—' : number(reading);
      cursor.setAttribute('x1', Math.max(0, readingTime) / duration() * 200);
      cursor.setAttribute('x2', Math.max(0, readingTime) / duration() * 200);
      cursor.dataset.time = String(readingTime);
      seek.max = range.max;
      seek.value = range.value;
      seek.setAttribute('aria-valuetext', time(now));
    }
  }

  function pause() {
    if (!playing) return;
    narration?.pause();
    playing = false;
    t = Math.round(t);
    cancelAnimationFrame(frame);
    lastFrame = undefined;
    render();
    emit('pause', position());
  }
  function seekTo(value, index) {
    pause();
    resumeAfterAnswer = false;
    cueEnd = undefined;
    follow = false;
    question = undefined;
    exactEvent = index;
    t = Math.max(0, Math.min(duration(), Math.round(value)));
    if (narration) {
      // A seek may reach a prediction, but cannot skip it and read the answer.
      const pending = relevantQuestions().filter(q => !answers[q.id] && q.t >= narratedCue.t && q.t <= t)
        .sort((a, b) => a.t - b.t)[0];
      if (pending) {
        t = pending.t;
        exactEvent = undefined;
      }
      const end = narratedCue.until ?? run.duration;
      cueEnd = t <= end ? end : duration();
      narration.seek(t, end, pending);
      // At cue start, tick must finish the introduction and open the quiz
      // from a playing state so the answer can resume the story.
      if (pending && value > narratedCue.t) openQuestion(pending, false);
    }
    render();
    emit('seek', position());
  }
  function switchRun(id, restart = true) {
    const chosen = findRun(id);
    if (!chosen || chosen === run) return;
    const resume = restart && playing;
    pause();
    clearNarration();
    const pair = request?.pair ?? soughtPair;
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
    if (!narration) cueEnd = undefined;
    follow = false;
    request = run.requests.find(r => r.id === id);
    soughtPair = request?.pair;
    exactEvent = undefined;
    if (jump && request) seekTo(request.events[0].t, 0);
    else render();
    emit('select', position());
  }
  function step(direction) {
    if (!request) return;
    const now = Math.round(t);
    // Step through the same frozen view the board shows, and stop at an
    // unanswered question instead of stepping past it.
    const ahead = relevantQuestions().filter(q => !answers[q.id] && q.t >= now).sort((a, b) => a.t - b.t)[0];
    let index = eventIndex(request, ahead ? Math.min(now, ahead.t - 1) : now);
    if (direction < 0 && index >= 0 && now > request.events[index].t) index++;
    const target = request.events[index + direction];
    if (direction > 0 && ahead && (!target || target.t >= ahead.t)) {
      seekTo(ahead.t);
      openQuestion(ahead, true);
      return;
    }
    if (target) seekTo(target.t, index + direction);
  }

  function openQuestion(entry, focus) {
    resumeAfterAnswer = Boolean(narration && playing);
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
        emit('answer', entry);
        try { sessionStorage.setItem(storageKey, JSON.stringify(answers)); } catch { /* storage can be blocked */ }
        renderQuestion();
        render();
        quiz.querySelector('.lf-explanation').focus();
        if (resumeAfterAnswer) {
          resumeAfterAnswer = false;
          play(true);
        }
      };
      choices.append(control);
    }
    const close = button(tr('Close question', 'Закрыть вопрос'), 'close-question');
    close.onclick = () => {
      resumeAfterAnswer = false;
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
    const elapsed = lastFrame === undefined ? 0 : now - lastFrame;
    narration?.elapse(elapsed);
    const next = Math.min(end, t + elapsed * (narration ? 1 : rate), narration?.boundary() ?? Infinity);
    lastFrame = now;
    const crossed = relevantQuestions().filter(q =>
      !answers[q.id] && (narration || q.id !== dismissed || q.t > t) && q.t >= t && q.t <= next)
      .sort((a, b) => a.t - b.t)[0];
    // Stop the run at the prediction, but let the current line finish first.
    const target = crossed?.t ?? next;
    narration?.advance(target, crossed);
    if (crossed && (!narration || narration.finished())) {
      t = crossed.t;
      exactEvent = undefined;
      openQuestion(crossed, root.contains(document.activeElement));
      emit('seek', position());
      return;
    }
    if (!narration || target > t) {
      if (target > t) exactEvent = undefined;
      t = target;
      render();
      emit('seek', position());
    }
    if (t >= end && (!narration || narration.finished())) {
      cueEnd = undefined;
      pause();
    } else frame = requestAnimationFrame(tick);
  }
  function play(keepExplanation = false) {
    if (playing) return;
    if (question && !answers[question.id]) return;
    if (!keepExplanation) question = undefined;
    follow = false;
    if (narration) {
      if (cueEnd === undefined) seekTo(narratedCue.t);
      narration.play();
    } else {
      if (t >= duration()) t = 0;
      if (cueEnd !== undefined && t >= cueEnd) cueEnd = undefined;
    }
    playing = true;
    render();
    emit('play', position());
    frame = requestAnimationFrame(tick);
  }
  function compare(on) {
    comparison = Boolean(on && findPair());
    t = Math.min(t, duration());
    render();
  }
  function clearNarration() {
    if (!narration) return;
    narration.pause();
    narration = narratedCue = undefined;
    resumeAfterAnswer = false;
    narrationBar.hidden = true;
    speed.hidden = false;
    subtitle.textContent = '';
  }
  function startNarration(on) {
    pause();
    narration.setSound(on);
    // iOS authorizes the element in the click handler. Keep it across cues.
    if (on && !unlocked && voice.hasAttribute('src')) {
      unlocked = true;
      voice.play().catch(() => {}); // pause() can reject this first play.
      voice.pause();
    }
    sound.setAttribute('aria-pressed', String(on));
    silent.setAttribute('aria-pressed', String(!on));
    play();
  }
  sound.onclick = () => startNarration(true);
  silent.onclick = () => startNarration(false);
  function applyCue(stepId, { autoplay = true, beats = undefined } = {}) {
    const cue = data.story?.find(entry => entry.step === stepId && findRun(entry.run));
    if (!cue) return false;
    pause();
    clearNarration();
    cueStep = stepId;
    switchRun(cue.run, false);
    select(cue.select, false);
    if (beats?.length) {
      narratedCue = cue;
      voice ??= new Audio();
      narration = narrate(beats, subtitle, counter, tr, voice);
      narrationBar.hidden = false;
      speed.hidden = true;
      sound.setAttribute('aria-pressed', 'false');
      silent.setAttribute('aria-pressed', 'true');
    }
    seekTo(cue.t);
    cueEnd = cue.until ?? (narration ? run.duration : undefined);
    if (autoplay && !motion.matches && cue.until > cue.t) play();
    emit('cue', position());
    return true;
  }
  function setData(updated, { followLive = false } = {}) {
    const id = run.id;
    const selection = request;
    const previousEvent = selection?.events[exactEvent];
    data = updated;
    renderTopology();
    extent = Math.max(...data.runs.map(r => r.duration));
    const active = data.runs.find(isLive);
    run = (followLive || follow ? active : undefined) || findRun(id) || data.runs[0];
    if (run.id !== id || followLive || follow) {
      question = undefined;
      cueEnd = undefined;
    }
    soughtPair ??= selection?.pair;
    request = (run.id === id && run.requests.find(r => r.id === selection?.id))
      || (soughtPair && run.requests.find(r => r.pair === soughtPair)) || undefined;
    if (run.id !== id || selection?.id !== request?.id
      || JSON.stringify(previousEvent) !== JSON.stringify(request?.events[exactEvent])) exactEvent = undefined;
    if (followLive || follow) {
      follow = isLive(run);
      pause();
      exactEvent = undefined;
      t = run.now ?? run.samples.at(-1)?.t ?? t;
    }
    t = Math.min(t, duration());
    render();
    emit('data', position());
  }
  function goLive() {
    if (!isLive(run)) return;
    pause();
    cueEnd = undefined;
    follow = true;
    exactEvent = undefined;
    question = undefined;
    t = run.now ?? run.samples.at(-1)?.t ?? 0;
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
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input,select,textarea,summary,[contenteditable]')) return;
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
    hasPendingQuestions(stepId) {
      const cue = data.story?.find(entry => entry.step === stepId);
      return Boolean(cue && (data.questions || []).some(q => q.run === cue.run &&
        q.t >= cue.t && q.t <= (cue.until ?? Infinity) && !answers[q.id]));
    },
    pauseNarration() { if (narration) pause(); },
    leaveStory() { clearNarration(); cueEnd = cueStep = undefined; },
    seek: seekTo, play, pause, select, setRun: switchRun, compare, applyCue, setData, position,
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name)?.delete(fn);
    },
    destroy() {
      pause();
      clearNarration();
      diagrams.forEach(d => d.destroy());
      markerObserver.disconnect();
      cancelAnimationFrame(markerFrame);
      root.removeEventListener('keydown', keyboard);
      widescreen.removeEventListener('change', render);
      motion.removeEventListener('change', onMotion);
      listeners.clear();
      root.replaceChildren();
    },
  };
}
