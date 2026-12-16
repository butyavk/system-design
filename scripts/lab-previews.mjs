// From the repo root, with Playwright Chromium and FFmpeg (libx264).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';
import pages from './pages.json' with { type: 'json' };
import films from '../src/data/lab-films.json' with { type: 'json' };
import scenes from './lab-scenes.json' with { type: 'json' };

const redrawn = process.argv.includes('--redrawn');
const seconds = 6;
const fps = 12;

// Each miniature sets up the first experiment. Keep results for the lab itself.
// Reuse the film's node names where possible. Shorten only the miniature labels.
const stories = {
  'seam-lab': {
    icons: ['clients', 'read', 'orders'],
    effect: 'burst',
    nodes: ['Buyers|Клиенты', 'Check|Проверка', 'Account|Счёт'],
    beats: ['Eight purchases at once|Восемь покупок сразу', 'One shared account|Один счёт на всех'],
  },
  'retry-storm': {
    icons: ['clients', 'retry', 'service'],
    beats: [scenes['retry-storm'].storm[2], 'Clients retry|Клиенты пробуют снова'],
    effect: 'burst',
  },
  'cache-stampede': {
    icons: ['clients', 'cache', 'database'],
    nodes: ['Clients|Клиенты', 'Cache|Кэш', 'Database|База'],
    beats: [scenes['cache-stampede'].expiry[2], 'Requests arrive at once|Запросы идут разом'],
    effect: 'burst',
  },
  'dual-write-outbox': {
    icons: ['orders', 'stream', 'box'],
    beats: [scenes['dual-write-outbox'].gap[2], 'The service stops|Сервис остановился'],
    effect: 'gap',
  },
  'replication-lag': {
    icons: ['clients', 'database', 'read'],
    beats: [scenes['replication-lag'].stale[2], 'Read the name again|Снова читаем имя'],
  },
  'queues-back-pressure': {
    icons: ['orders', 'queue', 'worker'],
    beats: [scenes['queues-back-pressure'].unbounded[2], 'Three workers|Три воркера'],
    effect: 'queue',
  },
  'news-feed-fan-out': {
    icons: ['orders', 'gateway', 'stream'],
    beats: [scenes['news-feed-fan-out'].write[2], 'A friend posts next|Следом пишет друг'],
    effect: 'queue',
  },
  'rate-limiter': {
    icons: ['bot', 'speed', 'service'],
    beats: ['12 requests in a row|12 запросов подряд', 'A new second begins|Начало новой секунды'],
    effect: 'burst',
  },
  'video-premiere-cdn': {
    icons: ['clients', 'globe', 'service'],
    beats: [scenes['video-premiere-cdn'].cold[2], 'The cache is empty|Кэш пока пуст'],
    effect: 'burst',
  },
  'kafka-partitions': {
    icons: ['orders', 'stream', 'worker'],
    beats: ['One busy store|Заказы одного магазина', 'One key for every order|У всех заказов один ключ'],
    effect: 'queue',
  },
  'consistent-hashing': {
    icons: ['key', 'hash', 'service'],
    beats: ['Four cache nodes|Четыре узла кэша', scenes['consistent-hashing'].modulo[2]],
  },
  'chat-delivery': {
    icons: ['chat', 'database', 'device'],
    nodes: ['Sender|Автор', 'Log|Журнал', 'Phone|Телефон'],
    beats: [scenes['chat-delivery'].duplicate[2], 'No reply. Send again?|Ответа нет. Повторить?'],
    effect: 'retry',
  },
  'ticket-oversell': {
    icons: ['clients', 'ticket', 'database'],
    nodes: ['Buyers|Зрители', 'Tickets|Билеты', 'Counter|Счётчик'],
    beats: ['20 seats at the concert|На концерте 20 мест', '60 buyers at once|Сразу 60 покупателей'],
    effect: 'burst',
  },
  'idempotent-provider': {
    icons: ['orders', 'retry', 'provider'],
    nodes: ['Order|Заказ', 'Retry|Повтор', 'Courier|Курьер'],
    beats: ['Call a courier|Вызываем курьера', 'No reply. Call again?|Ответа нет. Вызвать ещё?'],
    effect: 'retry',
  },
  'kubernetes-rollout': {
    icons: ['clients', 'gateway', 'worker'],
    nodes: ['Clients|Клиенты', 'Service|Сервис', 'Pods|Поды'],
    beats: ['Three pods serve traffic|Работают три пода', 'Replace one pod|Заменяем один под'],
  },
  'load-balancing': {
    icons: ['clients', 'gateway', 'service'],
    nodes: ['Traffic|Трафик', 'Balancer|Балансир', 'Servers|Серверы'],
    beats: ['Three servers share traffic|Запросы идут на три сервера', 'One server slows down|Один сервер замедляется'],
    effect: 'queue',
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
  ticket: 'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM15 5v3m0 3v2m0 3v3',
};

// Render on a deterministic clock. The poster is the exact first frame.
async function draw({ paths, labels, beats, effect, fps, seconds }) {
  await document.fonts.load('650 30px Onest', 'Aa Яя');
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  function box(x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }
  function label(text, x, y, size, width) {
    ctx.font = '650 ' + size + 'px Onest';
    if (ctx.measureText(text).width > width) throw Error('Preview text too wide: ' + text);
    ctx.fillStyle = '#f4f9ff';
    ctx.fillText(text, x, y);
  }
  const bg = ctx.createLinearGradient(0, 0, 640, 360);
  bg.addColorStop(0, '#102c43');
  bg.addColorStop(1, '#071526');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = '#284558';
  for (let y = 10; y < 360; y += 20)
    for (let x = 10; x < 640; x += 20) ctx.fillRect(x, y, 1.6, 1.6);
  const background = ctx.getImageData(0, 0, 640, 360);
  const mint = '#60e9d4', gold = '#ffcd76', blue = '#85bbff';
  // Follow the request, then show a retry, a blocked send or a growing queue.
  const path = {
    retry: [0, 1, 0, 1],
    gap: [0, 1, 1, 1],
    queue: [0, 1, 2, 1],
    burst: [0, 1, 0, 2],
  }[effect] ?? [0, 1, 2, 2];
  const frames = [];
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps;
    const second = t >= seconds / 2;
    ctx.putImageData(background, 0, 0);
    label(beats[+second], 320, 62, 34, 604);
    for (let j = 0; j < 3; j++) {
      const x = 108 + j * 212;
      const active = j === path[Math.floor(4 * t / seconds)];
      const color = active ? gold : j === 1 ? mint : blue;
      box(x - 85, 112, 170, 156, 18, active ? '#293241' : '#122d47', active ? gold : '#36617c');
      ctx.save();
      ctx.translate(x, 171);
      const scale = active ? 2.65 + 0.18 * Math.sin(t * Math.PI * 2 / 1.5) : 2.25;
      ctx.scale(scale, scale);
      ctx.translate(-12, -12);
      ctx.lineWidth = 1.65;
      ctx.strokeStyle = color;
      ctx.stroke(new Path2D(paths[j]));
      ctx.restore();
      label(labels[j], x, 232, 28, 162);
    }
    for (let edge = 0; edge < 2; edge++) {
      const x = 193 + edge * 212;
      const blocked = second && edge === 1 && effect === 'gap';
      box(x, 188, 42, 4, 2, '#7093ac');
      if (blocked) {
        box(x + 18, 175, 6, 30, 3, '#ff9183');
        continue;
      }
      const congested = second && edge === 0 && effect === 'queue';
      const count = congested || (second && effect === 'burst') ? 3 : 1;
      for (let k = 0; k < count; k++) {
        const p = (t * 0.85 + edge * 0.42 + 0.2 + k / count) % 1;
        const pos = congested ? Math.min((t - 3) * 1.1 - k * 0.35, 1 - k * 0.35) : p;
        if (pos < 0) continue;
        box(x + 34 * pos - 1, 185, 10, 10, 5, edge ? gold : mint);
      }
    }
    // Leave room at the bottom right for the native HTML preview button.
    for (let j = 0; j < 2; j++) {
      const x = 24 + j * 218;
      box(x, 318, 210, 5, 2.5, '#35536c');
      const progress = Math.min(1, Math.max(0, (i + 1) * 2 / (seconds * fps) - j));
      if (progress) box(x, 318, 210 * progress, 5, 2.5, j ? gold : mint);
    }
    frames.push(canvas.toDataURL().split(',')[1]);
  }
  return frames;
}

async function render(page, slug, lang, output) {
  const film = films[slug + '/' + lang];
  const story = stories[slug];
  let input, frames, poster;
  if (redrawn && film) {
    const [intro, next] = film.short.sections;
    if (intro.kind !== 'intro' || !next || next.at - intro.at < seconds + 0.25)
      throw Error('Need six seconds of setup before the comparison: ' + output);
    input = ['-ss', String(intro.at + 0.25), '-i', `public/lab-films/${slug}/${lang}/short-wide.mp4`];
    poster = execFileSync('ffmpeg', ['-loglevel', 'error', ...input, '-frames:v', '1',
      '-vf', 'scale=640:360', '-f', 'image2pipe', '-vcodec', 'png', '-']);
  } else {
    const localize = text => text.split('|')[lang === 'ru' ? 1 : 0];
    const images = await page.evaluate(draw, {
      paths: story.icons.map(name => icons[name]),
      labels: story.nodes?.map(localize) ?? film?.nodes ?? scenes[slug].nodes.map(localize),
      beats: story.beats.map(localize), effect: story.effect, fps, seconds,
    });
    const buffers = images.map(frame => Buffer.from(frame, 'base64'));
    poster = buffers[0];
    frames = Buffer.concat(buffers);
    input = ['-f', 'image2pipe', '-framerate', String(fps), '-i', '-'];
  }
  await sharp(poster).webp({ quality: 90 }).toFile(output + '.webp');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...input, '-an', '-t', String(seconds),
    '-vf', 'scale=640:360', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2',
    '-crf', '19', '-maxrate', '420k', '-bufsize', '420k', '-movflags', '+faststart', output + '.mp4'],
    { input: frames });
  const bytes = statSync(output + '.mp4').size;
  if (bytes > 400000) throw Error(`${output} exceeds 400 kB`);
  console.log(output, bytes);
}

const selected = process.argv.slice(2).filter(arg => arg !== '--redrawn');
for (const slug of selected) if (!pages.labs.includes(slug)) throw Error('Unknown lab: ' + slug);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  // Use the site's own typeface, independent of system fonts and network access.
  const css = readFileSync('node_modules/@fontsource-variable/onest/index.css', 'utf8')
    .replaceAll('Onest Variable', 'Onest')
    .replaceAll(/url\(\.\/files\/([^)]+)\)/g, (_, file) =>
      'url(data:font/woff2;base64,' + readFileSync('node_modules/@fontsource-variable/onest/files/' + file).toString('base64') + ')');
  await page.addStyleTag({ content: css });
  for (const slug of pages.labs) {
    if (selected.length && !selected.includes(slug)) continue;
    const folder = join('public/lab-previews', slug);
    mkdirSync(folder, { recursive: true });
    for (const lang of ['en', 'ru']) await render(page, slug, lang, join(folder, lang));
  }
} finally {
  await browser.close();
}
