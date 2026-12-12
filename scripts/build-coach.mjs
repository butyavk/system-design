#!/usr/bin/env node
// Builds the System Design Coach skill from the site's own data, so the coach and the
// site never disagree:
//   plugins/system-design-map-coach/skills/system-design-coach/references/*.md  (committed)
//   plugins/system-design-map-coach/skills/system-design-coach/assets/trainer.html (committed)
//
// Usage:
//   node scripts/build-coach.mjs          regenerate the references
//   node scripts/build-coach.mjs --check  fail if the committed references are stale (runs in `npm run build`)
//
// The data files are TypeScript without imports, so Node loads them with type stripping
// (on by default since Node 22.18; older Node 22 releases re-run with the flag).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SITE = 'https://butyavk.github.io/system-design'; // site + base from astro.config.mjs
const root = new URL('../', import.meta.url);
const SKILL_DIR = new URL('plugins/system-design-map-coach/skills/system-design-coach/', root);
const REF_DIR = new URL('references/', SKILL_DIR);
const ASSET_DIR = new URL('assets/', SKILL_DIR);
const check = process.argv.includes('--check');

async function load(path) {
  try {
    return await import(new URL(path, root).href);
  } catch (err) {
    if (err?.code !== 'ERR_UNKNOWN_FILE_EXTENSION' || process.execArgv.includes('--experimental-strip-types')) throw err;
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
  }
}

const { bricks } = await load('src/data/building-blocks.ts');
const { blocks, designs } = await load('src/data/sandbox.ts');
const { flashcards, flashSections } = await load('src/data/flashcards.ts');
const { timelines, studyPhases } = await load('src/data/study-plan.ts');
const pages = JSON.parse(readFileSync(new URL('scripts/pages.json', root), 'utf8'));

// ---- page titles from MDX front matter ----
function titleOf(locale, path) {
  const rel = path.replace(/^\/|\/$/g, '');
  const base = new URL(`src/content/docs/${locale === 'ru' ? 'ru/' : ''}${rel}`, root);
  for (const ext of ['.mdx', '.md']) {
    const f = new URL(base.href + ext);
    if (existsSync(f)) {
      const m = readFileSync(f, 'utf8').match(/^title:\s*(.+)$/m);
      if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  throw new Error(`build-coach: no title for ${locale} ${path}`);
}
const url = (locale, path) => `${SITE}/${locale === 'ru' ? 'ru/' : ''}${path.replace(/^\//, '')}`;
const link = (locale, path) => `[${titleOf(locale, path)}](${url(locale, path)})`;

const T = {
  en: {
    note: 'Generated from the System Design Map site data by scripts/build-coach.mjs. Do not edit by hand.',
    pagesT: 'Pages of System Design Map', pagesI: 'Every page with its address. Link to these when you explain or assign reading.',
    planT: 'Study plan', planI: 'Three timelines and the phases of the plan. A step belongs to the timelines listed after it.',
    blocksT: 'Building blocks: if this, draw that', blocksI: 'Sixteen blocks. Each one: what calls for it, what to draw, where it goes on the board, its price, a sentence to say, and notes.',
    drillsT: 'Design drills: build, break, say', drillsI: 'Seven designs. Build: the user names the block for each slot from its role. Break: one failure at a time, exactly one right fix. Say: the reference answer and the points to check.',
    cardsT: 'Flashcards', cardsI: 'Question and answer cards by section, with the page to read more. Use them for quizzes and spaced repetition; the id is stable.',
    when: 'If', draw: 'Draw', where: 'Where', price: 'Price', say: 'Say', notes: 'Notes', read: 'Read more',
    task: 'Task', slot: 'Slot', role: 'role', answer: 'answer', also: 'also accept', distract: 'Distractor blocks (do not belong)',
    failure: 'Failure', right: 'RIGHT', wrong: 'wrong', guard: 'pinned to slot', points: 'Points', ref: 'Reference', aim: 'Aim', days: 'days',
    blockList: 'Block catalogue', start: 'starts at',
  },
  ru: {
    note: 'Сгенерировано из данных сайта «Карта системного дизайна» скриптом scripts/build-coach.mjs. Не править вручную.',
    pagesT: 'Страницы «Карты системного дизайна»', pagesI: 'Все страницы с адресами. Давайте ссылки на них, когда объясняете или задаёте чтение.',
    planT: 'План подготовки', planI: 'Три срока и этапы плана. Шаг входит в сроки, перечисленные после него.',
    blocksT: 'Кирпичики: если так — рисую это', blocksI: 'Шестнадцать блоков. У каждого: что его требует, что рисовать, где он на доске, цена, фраза вслух и заметки.',
    drillsT: 'Тренировки: собрать, сломать, сказать', drillsI: 'Семь дизайнов. Собрать: пользователь называет блок для каждого слота по его роли. Сломать: по одному сбою, ровно одна верная защита. Сказать: эталон и пункты для проверки.',
    cardsT: 'Карточки', cardsI: 'Карточки «вопрос — ответ» по разделам со ссылкой на страницу. Для опросов и интервальных повторений; id не меняется.',
    when: 'Если', draw: 'Рисую', where: 'Где', price: 'Цена', say: 'Вслух', notes: 'Заметки', read: 'Подробнее',
    task: 'Задача', slot: 'Слот', role: 'роль', answer: 'ответ', also: 'тоже принять', distract: 'Лишние блоки (не из этого дизайна)',
    failure: 'Сбой', right: 'ВЕРНО', wrong: 'неверно', guard: 'защита на слоте', points: 'Пункты', ref: 'Эталон', aim: 'Цель', days: 'дней',
    blockList: 'Каталог блоков', start: 'начало',
  },
};

const files = {};

for (const locale of ['en', 'ru']) {
  const t = T[locale];
  const head = (title, intro) => `# ${title}\n\n<!-- ${t.note} -->\n\n${intro}\n`;

  // pages
  let s = head(t.pagesT, t.pagesI);
  for (const [section, slugs] of Object.entries(pages)) {
    s += `\n## ${section || 'home'}\n\n`;
    for (const slug of slugs) {
      const path = section ? `${section}/${slug}/` : '';
      if (!path) continue;
      s += `- ${link(locale, path)}\n`;
    }
  }
  files[`pages.${locale}.md`] = s;

  // plan
  s = head(t.planT, t.planI);
  s += '\n';
  for (const tl of timelines) s += `- **${tl.id}** — ${tl.name[locale]}, ${tl.duration[locale]} (${tl.days[0]}–${tl.days[1]} ${t.days}). ${tl.summary[locale]}\n`;
  for (const ph of studyPhases) {
    s += `\n## ${ph.title[locale]}\n\n`;
    for (const tl of timelines) s += `- ${t.aim} (${tl.id}): ${ph.aim[tl.id][locale]}\n`;
    s += '\n';
    for (const st of ph.steps) s += `1. \`${st.id}\` ${st.task[locale]} — ${link(locale, st.path)} · ${st.timelines.join(', ')}\n`;
  }
  files[`plan.${locale}.md`] = s;

  // building blocks
  s = head(t.blocksT, t.blocksI);
  for (const b of bricks) {
    s += `\n## ${b.title[locale]} (\`${b.id}\`)\n\n`;
    s += `- **${t.when}:** ${b.when[locale]}\n- **${t.draw}:** ${b.draw[locale]}\n- **${t.where}:** ${b.where[locale]}\n- **${t.price}:** ${b.price[locale]}\n- **${t.say}:** ${b.say[locale]}\n`;
    s += `- **${t.notes}:**\n${b.notes.map((n) => `  - ${n[locale]}\n`).join('')}`;
    s += `- **${t.read}:** ${b.links.map((p) => link(locale, p)).join(' · ')}\n`;
  }
  files[`blocks.${locale}.md`] = s;

  // drills
  const nameOf = (id) => blocks.find((b) => b.id === id).name[locale];
  s = head(t.drillsT, t.drillsI);
  s += `\n## ${t.blockList}\n\n`;
  for (const b of blocks) s += `- \`${b.id}\` **${b.name[locale]}** (${b.kind}) — ${b.what[locale]}\n`;
  for (const d of designs) {
    s += `\n## ${d.title[locale]} (\`${d.id}\`)\n\n**${t.task}:** ${d.prompt[locale]}\n`;
    for (const ln of d.lanes) {
      s += `\n### ${ln.title[locale]}${ln.start ? ` (${t.start}: ${ln.start[locale]})` : ''}\n\n`;
      for (const sl of ln.slots) {
        s += `- ${t.slot} \`${sl.id}\` — ${t.role}: ${sl.role[locale]} → ${t.answer}: **${nameOf(sl.answer)}**`;
        if (sl.accept?.length) s += `; ${t.also}: ${sl.accept.map(nameOf).join(', ')}`;
        s += '\n';
      }
    }
    s += `\n${t.distract}: ${d.distractors.map(nameOf).join(', ')}\n`;
    for (const [i, f] of d.failures.entries()) {
      s += `\n### ${t.failure} ${i + 1} (\`${f.id}\`): ${f.title[locale]}\n\n`;
      for (const o of f.options) s += `- ${o.ok ? `**${t.right}**` : t.wrong}: ${o.t[locale]} — ${o.why[locale]}\n`;
      s += `- ${t.guard} \`${f.slot}\`: ${f.guard[locale]}\n`;
    }
    for (const [i, it] of d.say.entries()) {
      s += `\n### ${t.say} ${i + 1}: ${it.what[locale]}\n\n${t.ref}: ${it.ref[locale]}\n\n${t.points}: ${it.points.map((p) => p[locale]).join('; ')}\n`;
    }
    s += `\n${t.read}: ${d.links.map((p) => link(locale, p)).join(' · ')}\n`;
  }
  files[`drills.${locale}.md`] = s;

  // flashcards
  s = head(t.cardsT, t.cardsI);
  for (const sec of flashSections) {
    const cards = flashcards.filter((c) => c.section === sec.id);
    if (!cards.length) continue;
    s += `\n## ${sec.label[locale]} (\`${sec.id}\`)\n`;
    for (const c of cards) s += `\n### \`${c.id}\`\n\nQ: ${c.front[locale].trim()}\n\nA: ${c.back[locale].trim()}\n\n${t.read}: ${url(locale, c.link)}\n`;
  }
  files[`flashcards.${locale}.md`] = s;
}

// The same exercise data also powers the standalone trainer bundled with the skill.
const trainerSource = path => readFileSync(new URL(`src/trainer/${path}`, root), 'utf8');
const trainerData = {
  labLinks: JSON.parse(readFileSync(new URL('src/data/lab-links.json', root), 'utf8')),
  site: SITE, timelines, phases: studyPhases, blocks, designs, cards: flashcards, sections: flashSections,
};
const json = Object.entries(trainerData).map(([key, value]) => {
  const encoded = Array.isArray(value)
    ? `[\n${value.map(item => JSON.stringify(item)).join(',\n')}\n]`
    : JSON.stringify(value);
  return `${JSON.stringify(key)}:${encoded}`;
}).join(',\n').replace(/</g, '\\u003c');
const trainer = trainerSource('index.html')
  .replace('/* TRAINER_CSS */', () => trainerSource('trainer.css'))
  .replace('/* TRAINER_JS */', () => ['voice.js', 'interview.js', 'profile.js', 'trainer.js'].map(trainerSource).join('\n'))
  .replace('/* TRAINER_DATA */', () => `{\n${json}\n}`);

// ---- write or check ----
let stale = [];
mkdirSync(REF_DIR, { recursive: true });
for (const [name, content] of Object.entries(files)) {
  const f = new URL(name, REF_DIR);
  const old = existsSync(f) ? readFileSync(f, 'utf8') : null;
  if (old === content) continue;
  if (check) stale.push(name);
  else writeFileSync(f, content);
}
const known = new Set(Object.keys(files));
for (const f of readdirSync(REF_DIR)) if (!known.has(f)) stale.push(`${f} (not generated any more)`);
const trainerFile = new URL('trainer.html', ASSET_DIR);
if (!existsSync(trainerFile) || readFileSync(trainerFile, 'utf8') !== trainer) {
  if (check) stale.push('assets/trainer.html');
  else {
    mkdirSync(ASSET_DIR, { recursive: true });
    writeFileSync(trainerFile, trainer);
  }
}
if (check && stale.length) {
  console.error(`build-coach: generated files are stale: ${stale.join(', ')}.\nRun \`node scripts/build-coach.mjs\` and commit the result.`);
  process.exit(1);
}

console.log(`build-coach: ${Object.keys(files).length} references and the interactive trainer ${check ? 'up to date' : 'written'}`);
