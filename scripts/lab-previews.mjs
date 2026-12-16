// Run from the repository root with Playwright Chromium and ffmpeg (libx264).
// This uses the same createFlow, recordings and clock as the lab pages.
// No dev server or previously built site is needed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';
import pages from './pages.json' with { type: 'json' };
import films from '../src/data/lab-films.json' with { type: 'json' };

// With the next set of films, take the actual artwork from the new cut.
const redrawn = process.argv.includes('--redrawn');
const seconds = 6;
const fps = 12;
const viewport = { width: 640, height: 360 };


// Three nodes in the short films, in the order supplied by lab-films.json.
const diagrams = {
  'retry-storm': ['clients', 'retry', 'service'],
  'dual-write-outbox': ['orders', 'stream', 'box'],
  'replication-lag': ['clients', 'database', 'read'],
  'queues-back-pressure': ['orders', 'queue', 'worker'],
  'news-feed-fan-out': ['read', 'gateway', 'stream'],
  'rate-limiter': ['bot', 'speed', 'service'],
  'video-premiere-cdn': ['clients', 'globe', 'service'],
  'kafka-partitions': ['orders', 'queue', 'worker'],
  'consistent-hashing': ['key', 'hash', 'service'],
  'chat-delivery': ['chat', 'database', 'device'],
};

// For traces, keep the interesting part of the first recorded run in view.
// The published Seam cut still has obsolete labels baked into its frames.
const windows = {
  'seam-lab': [0, 830],
  'cache-stampede': [9400, 13200],
  'load-balancing': [3400, 9400],
  'kubernetes-rollout': [600, 6200],
};
// Shorten headings only in the miniature. The player still supplies all values and states.
const captions = {
  'seam-lab': {
    charges: [['Charges', 'Запросы'], ['Waiting', 'Ждут']],
    'charge-ingress': [['Router', 'Роутер'], ['Waiting', 'Ждут']],
    billing: [['Billing', 'Биллинг'], ['Approved', 'Одобрено']],
    'account-ledger': [['Account', 'Счёт'], ['Cents', 'Центов']],
  },
  'kubernetes-rollout': {
    service: [['Service', 'Сервис'], ['Endpoints', 'Адресов']],
    controller: [['Controller', 'Контроллер'], ['New pods', 'Новые поды']],
  },
  'load-balancing': {
    clients: [['Load', 'Нагрузка']],
    balancer: [['Balancer', 'Балансир'], ['In flight', 'В работе']],
    autoscaler: [['Autoscaler', 'Масштаб'], ['Warming', 'Прогрев']],
  },
  'idempotent-provider': {
    provider: [['Delivery', 'Доставка'], ['Couriers', 'Курьеров']],
    service: [['Orders', 'Заказы']],
  },
};
const icons = {
  clients: 'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a3.5 3.5 0 1 1 .01 0M16 4a3.5 3.5 0 0 1 0 6.5M18 14q4 1 4 6',
  retry: 'M3 3v6h6M21 21v-6h-6M3 9a9 9 0 0 1 17-1M21 15a9 9 0 0 1-17 1',
  service: 'M3 3h18v7H3zM3 14h18v7H3zM6 6.5h1M6 17.5h1',
  orders: 'M5 3h14v19l-4-2-3 2-3-2-4 2zM9 8h6M9 12h4',
  stream: 'M3 5h18M3 12h18M3 19h18M8 3v4m8 3v4m-6 3v4',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  database: 'M3 6a9 3.5 0 1 0 18 0a9 3.5 0 1 0 -18 0M3 6v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0',
  read: 'M2 12Q12 -3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  queue: 'M2 4h20M2 20h20M3 8h4v8H3zM10 8h4v8h-4zM17 8h4v8h-4z',
  worker: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  gateway: 'M2 12h6q4 0 4-4t4-4h5m-3-3 3 3-3 3M8 12q4 0 4 4t4 4h5m-3-3 3 3-3 3',
  bot: 'M4 7h16v13H4zM12 7V2H9M8 12v2m8-2v2M1 12v3m22-3v3',
  speed: 'M4 18a10 10 0 1 1 16 0zM12 14l5-6M6 12h1M12 6v1',
  globe: 'M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M2 12h20M12 2q-10 10 0 20q10-10 0-20',
  key: 'M13 11a6 6 0 1 1-2-2L18 2h4v5h-4v3h-4zM7 16h.1',
  hash: 'M10 3L6 21M18 3l-4 18M4 8h17M3 16h17',
  chat: 'M3 4h18v13H9l-6 5zM8 9h8m-8 4h5',
  device: 'M6 2h12v20H6zM11 18h2',
  cache: 'M14 2L4 14h7l-1 8 10-12h-7z',
  provider: 'M2 17V5h12v12M14 9h5l3 4v4H2M9 19a2 2 0 1 1-4 0a2 2 0 1 1 4 0M20 19a2 2 0 1 1-4 0a2 2 0 1 1 4 0',
};
icons.ledger = icons.orders;

const css = `
  body { margin: 0; color: #f0f7ff; font: 600 23px/1.18 system-ui; }
  main, .lf-scene {
    display: grid; align-content: center; height: 360px; box-sizing: border-box;
    background: radial-gradient(#46638466 1.2px, transparent 1.6px) 0 0 / 22px 22px,
                radial-gradient(ellipse at 50% 40%, #183658, #09192d 80%);
  }
  svg.icon { width: 52px; height: 52px; color: #7debd7; flex: none; }
  main { grid-template-columns: 1fr 1fr 1fr; padding: 0 14px; }
  article { position: relative; text-align: center; }
  article:not(:first-child)::before {
    content: ''; position: absolute; left: -50px; top: 56px; width: 100px; height: 4px;
    background: #517594;
  }
  article:not(:first-child)::after {
    content: ''; position: absolute; left: -6px; top: 52px; width: 12px; height: 12px;
    border-radius: 50%; background: #ffcb71; box-shadow: 0 0 16px #ffb647;
  }
  article svg.icon {
    position: relative; display: block; padding: 29px; margin: 0 auto 18px; z-index: 1;
    background: #132e48; border: 2px solid #40718a; border-radius: 26px;
  }
  article:nth-child(2) svg.icon { color: #ffcf80; background: #363443; border-color: #e4ac58; }
  .lab-flow { border: 0; padding: 0; display: block; }
  .lab-flow > :not(.lf-boards), .lf-board-head, .lf-calls, .lf-edge-detail,
  .lf-replicas, .lf-gauge ~ .lf-gauge, .lf-pin { display: none; }
  .lf-board { border: 0; border-radius: 0; }
  .lf-scene { padding: 0 22px 16px; }
  .lf-grid { gap: 34px; align-items: stretch; }
  .lf-node { border-width: 2px; border-radius: 18px; padding: 12px 8px; }
  .lf-node-heading { flex-direction: column; text-align: center; }
  .lf-node-heading strong { font-size: 20px; }
  .lf-gauge { font-size: 16px; }
  .lf-node-heading svg.icon { width: 42px; height: 42px; }
  .compact .lf-node-heading { flex-direction: row; justify-content: center; }
  .compact svg.icon { width: 30px; height: 30px; }
  .lf-wire { stroke-width: 3px; }
  .lf-token[cx="4"][cy="4"] { display: none; }
  .lab-flow:not(.compact) .lf-gauge:not(.lf-gauge ~ .lf-gauge) { display: flex; flex-direction: column; align-items: center; }
  .lab-flow:not(.compact) .lf-gauge-value { font: 600 22px/1.2 system-ui; color: #ffce76; }
  .lab-flow:not(.compact) .lf-track { width: 100%; }
  .lab-flow:not(.compact) .lf-node-heading strong { font-size: 18px; }
  .compact .lf-node-heading strong { font-size: 17px; }
`;

async function draw(page, data, lang, film, slug) {
  await page.goto('https://preview.test/');
  await page.evaluate(async ({ data, lang, icons, labels, kinds }) => {
    function icon(kind) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'icon');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.innerHTML = `<path d="${icons[kind]}" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`;
      return svg;
    }
    if (!data) {
      const row = document.createElement('main');
      labels.forEach((label, i) => {
        const node = document.createElement('article');
        node.append(icon(kinds[i]), label);
        row.append(node);
      });
      document.body.append(row);
      return;
    }
    const { createFlow } = await import('/player.js');
    const root = document.createElement('div');
    document.body.append(root);
    window.player = createFlow(root, { data, lang });
    for (const { id, kind, row, group } of data.topology.nodes) {
      root.querySelector(`[data-node="${id}"] .lf-icon`)?.replaceWith(icon(kind));
      if (row > 0 && !group) root.classList.add('compact');
    }
  }, { data, lang, icons, labels: film?.nodes, kinds: diagrams[slug] });
  await page.addStyleTag({ content: css });
}

async function render(page, slug, lang, output) {
  const film = films[slug + '/' + lang];
  const trace = !film || (!redrawn && slug === 'seam-lab');
  const data = trace ? JSON.parse(readFileSync(`public/lab-flow/${slug}.json`)) : null;
  if (data) {
    for (const node of data.topology.nodes) {
      const [title, gauge] = captions[slug]?.[node.id] ?? [];
      if (title) node.label = title;
      if (gauge) node.gauges[0].label = gauge;
    }
    if (data.topology.groups?.pods) data.topology.groups.pods = ['3 pods', '3 пода'];
  }
  if (trace || !redrawn) await draw(page, data, lang, film, slug);
  let input, poster;
  if (trace) {
    const [start, end] = windows[slug] ?? [0, data.runs[0].duration];
    for (let frame = 0; frame < fps * seconds; frame++) {
      const t = start + (end - start) * frame / (fps * seconds - 1);
      await page.evaluate(time => window.player.seek(time), t);
      const buffer = await page.screenshot({ path: join(frames, frame + '.png') });
      if (frame === fps * 3) poster = buffer;
    }
    input = ['-framerate', String(fps), '-i', join(frames, '%d.png')];
  } else {
    const start = film.short.sections.find(s => s.kind === 'change')?.at ?? 0;
    input = ['-ss', String(start + 0.25), '-i', `public/lab-films/${slug}/${lang}/short-wide.mp4`];
    poster = redrawn
      ? execFileSync('ffmpeg', ['-loglevel', 'error', ...input, '-frames:v', '1',
          '-vf', 'scale=640:360', '-f', 'image2pipe', '-vcodec', 'png', '-'])
      : await page.screenshot();
  }
  await sharp(poster).webp({ quality: 88 }).toFile(output + '.webp');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...input, '-an', '-t', String(seconds),
    '-vf', 'scale=640:360', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2',
    '-crf', '20', '-maxrate', '420k', '-bufsize', '420k', '-movflags', '+faststart', output + '.mp4']);
  const bytes = statSync(output + '.mp4').size;
  if (bytes > 400000) throw Error(`${output} exceeds 400 kB`);
  console.log(output, bytes);
}

const frames = mkdtempSync(join(tmpdir(), 'lab-previews-'));
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport });
  await page.route('**/*', route => {
    const file = new URL(route.request().url()).pathname;
    if (file === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="stylesheet" href="/player.css"><body></body>' });
    if (file === '/player.js' || file === '/player.css') return route.fulfill({ path: 'labs/guide/flow' + file });
    return route.abort();
  });
  const selected = process.argv.slice(2).filter(arg => arg !== '--redrawn');
  for (const slug of selected) if (!pages.labs.includes(slug)) throw Error('Unknown lab: ' + slug);
  for (const slug of pages.labs) {
    if (selected.length && !selected.includes(slug)) continue;
    const folder = join('public/lab-previews', slug);
    mkdirSync(folder, { recursive: true });
    for (const lang of ['en', 'ru']) await render(page, slug, lang, join(folder, lang));
  }
} finally {
  await browser?.close();
  rmSync(frames, { recursive: true, force: true });
}
