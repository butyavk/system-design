const { site, labLinks, timelines, phases, blocks, designs, cards, sections } = JSON.parse(document.querySelector('#trainer-data').textContent);
const navigation = document.querySelector('#navigation');
const view = document.querySelector('#view');
const storageKey = 'system-design-map-trainer-v1';
const blockById = new Map(blocks.map(block => [block.id, block]));
const stepIds = new Set(phases.flatMap(phase => phase.steps.map(step => step.id)));
const cardIds = new Set(cards.map(card => card.id));
const designIds = new Set(designs.map(design => design.id));

function newProgress() {
  return { version: 1, lang: document.documentElement.lang === 'en' ? 'en' : 'ru', speech: 'en', timeline: 'short', date: '', done: {}, cards: {}, drills: {}, interviews: {} };
}

// The highest score for each stage of a scenario: blocks, failures, explanation points.
const maxScores = item => [item.lanes.flatMap(lane => lane.slots).length, item.failures.length, item.say.reduce((total, entry) => total + entry.points.length, 0)];

// A real calendar date in YYYY-MM-DD form (2027-02-31 is not one).
function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1000 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Saved progress is read leniently: anything unreadable is dropped. Pasted progress is read strictly:
// an incomplete or invalid block is refused before it can replace what is already saved.
function readProgress(raw, strict = false) {
  const parsed = JSON.parse(raw);
  if (parsed?.version !== 1) throw new Error('Unsupported progress format');
  const bad = message => { if (strict) throw new Error(message); };
  const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
  if (strict && !['lang', 'speech', 'timeline', 'date', 'done', 'cards', 'drills', 'interviews'].every(key => Object.hasOwn(parsed, key))) bad('Incomplete progress');
  for (const key of ['done', 'cards', 'drills', 'interviews']) if (!isObject(parsed[key])) bad(`Invalid ${key}`);
  const next = newProgress();
  if (['en', 'ru'].includes(parsed.lang)) next.lang = parsed.lang; else bad('Invalid language');
  if (['en', 'ru'].includes(parsed.speech)) next.speech = parsed.speech; else bad('Invalid speech language');
  if (timelines.some(item => item.id === parsed.timeline)) next.timeline = parsed.timeline; else bad('Invalid timeline');
  if (isDate(parsed.date)) next.date = parsed.date; else if (parsed.date !== '') bad('Invalid date');
  for (const [id, value] of Object.entries(parsed.done ?? {})) {
    if (stepIds.has(id) && value === true) next.done[id] = true; else bad('Invalid plan step');
  }
  for (const [id, value] of Object.entries(parsed.cards ?? {})) {
    if (cardIds.has(id) && [1, 2, 3, 4, 5].includes(value)) next.cards[id] = value; else bad('Invalid card');
  }
  for (const [id, saved] of Object.entries(parsed.drills ?? {})) {
    const item = designs.find(entry => entry.id === id);
    const max = item && maxScores(item);
    if (max && Array.isArray(saved) && saved.length === 3 && saved.every((number, index) => Number.isInteger(number) && number >= 0 && number <= max[index])) next.drills[id] = saved;
    else bad('Invalid drill result');
  }
  for (const [id, verdict] of Object.entries(parsed.interviews ?? {})) {
    if (designIds.has(id) && typeof verdict === 'string' && Object.hasOwn(interviewVerdicts, verdict)) next.interviews[id] = verdict; else bad('Invalid interview verdict');
  }
  return next;
}

let progress = newProgress();
let storageAvailable = true;
try {
  const saved = localStorage.getItem(storageKey);
  if (saved) {
    try {
      progress = readProgress(saved);
    } catch {
      // Keep a copy of a record this version cannot read before anything is saved over it.
      localStorage.setItem(`${storageKey}-unreadable`, saved);
    }
  }
} catch {
  // The app can still run if storage is blocked.
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(progress));
    storageAvailable = true;
  } catch {
    storageAvailable = false;
  }
}

// Another tab of the trainer may have saved since this one loaded. Re-read the stored record, apply
// just this change and save, so one tab does not overwrite what the other did.
// `replay` sets the same final value again (by default it is `change` itself); it must not depend on the
// record it is applied to, so applying it twice gives the same result.
let recentChanges = [];
const importKey = `${storageKey}-imported`;
function commit(change, replay = change) {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) progress = readProgress(saved);
  } catch {
    // Storage is blocked or unreadable: keep working with the copy in memory.
  }
  change(progress);
  save();
  recentChanges.push({ replay, at: Date.now() });
}

// Two tabs can still save at almost the same moment, each from a copy without the other's change.
// When the other tab's record arrives, re-apply this tab's changes from the last few seconds once:
// a lost change is written back, and a change already in the record leaves it as it is.
let viewIsStale = false;
window.addEventListener('storage', event => {
  if (event.key === importKey) recentChanges = [];
  if (event.key !== storageKey || !event.newValue) return;
  try {
    progress = readProgress(event.newValue);
  } catch {
    return;
  }
  const recent = recentChanges.filter(entry => Date.now() - entry.at < 5000);
  recentChanges = [];
  if (recent.length) {
    const received = JSON.stringify(progress);
    recent.forEach(entry => entry.replay(progress));
    if (JSON.stringify(progress) !== received) save();
  }
  refreshAfterOtherTab();
});

// Show what another tab saved. Pages with a drill or an interview in progress are left alone, and so is a
// page while something is being typed: it is redrawn once the field is left.
function refreshAfterOtherTab() {
  if (!['today', 'plan', 'progress'].includes(tab)) return;
  if (view.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) {
    viewIsStale = true;
    return;
  }
  viewIsStale = false;
  if (tab === 'progress') transfer = view.querySelector('[data-transfer]').value;
  render();
}

const routes = {
  today: ['Сегодня', 'Today'], plan: ['План', 'Plan'], drill: ['Конструктор', 'Design lab'],
  cards: ['Карточки', 'Flashcards'], interview: ['Интервью', 'Interview'], progress: ['Прогресс', 'Progress'],
};
let tab = 'today';
let design = suggestedDesign();
let run;
let category = 'all';
let queue;
let cardIndex = 0;
let revealed = false;
let transfer = '';
let transferMessage;

const t = (ru, en) => progress.lang === 'en' ? en : ru;
const local = value => value[progress.lang];
const esc = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const page = path => `${site}/${progress.lang === 'ru' ? 'ru/' : ''}${path.replace(/^\//, '')}`;
const anchor = (path, label, css = '') => `<a class="${css}" href="${esc(page(path))}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
const button = (action, label, css = '', value = '') => `<button type="button" class="${css}" data-action="${action}" data-value="${esc(value)}">${esc(label)}</button>`;
const heading = (title, description = '') => `<header class="stack"><h1>${esc(title)}</h1>${description ? `<p class="dim">${esc(description)}</p>` : ''}</header>`;
const meter = (value, max, label) => `<progress class="progress" value="${value}" max="${max}" aria-label="${esc(label)}"></progress>`;
const inline = value => esc(value).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');

function planSteps() {
  const {steps} = preferences();
  return phases.flatMap(phase => phase.steps.filter(step => step.timelines.includes(progress.timeline)))
    .sort((a,b) => Number(steps.has(b.id)) - Number(steps.has(a.id)));
}

function daysUntil() {
  if (!progress.date) return '';
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((Date.parse(progress.date) - today) / 86400000);
  if (!Number.isFinite(days)) return '';
  if (days < 0) return t('Дата интервью прошла', 'Interview date has passed');
  if (days === 0) return t('Интервью сегодня', 'Interview today');
  const unit = new Intl.NumberFormat(progress.lang, { style: 'unit', unit: 'day', unitDisplay: 'long' });
  return t(`До интервью ${unit.format(days)}`, `${unit.format(days)} to interview`);
}

function today() {
  const steps = planSteps();
  const completed = steps.filter(step => progress.done[step.id]).length;
  const next = steps.find(step => !progress.done[step.id]);
  const timeline = timelines.find(item => item.id === progress.timeline);
  const repeat = Object.values(progress.cards).filter(box => box === 1).length;
  return `<section class="card hero">
    <span class="eyebrow">${esc(daysUntil() || local(timeline.duration))}</span>
    <h1>${t('Подготовка к интервью', 'Interview preparation')}</h1>
    <p class="dim">${t('Пройди план, собери архитектуру и проверь, что можешь объяснить решение.', 'Follow the plan, build an architecture and check that you can explain your decisions.')}</p>
    <div class="row">${button('nav', t('Открыть конструктор', 'Open design lab'), 'primary', 'drill')}${button('nav', t('Пробное интервью', 'Mock interview'), '', 'interview')}</div>
  </section>
  ${profileForm()}
  <div class="tiles">
    <section class="card"><h2>${t('Следующий шаг', 'Next step')}</h2><p>${next ? anchor(next.path, local(next.task)) : t('План пройден', 'Plan complete')}</p>${meter(completed, steps.length, t('Готовность по плану', 'Plan completion'))}<p class="dim">${t(`${completed} из ${steps.length} шагов`, `${completed} of ${steps.length} steps`)}</p></section>
    <section class="card"><h2>${t('Карточки', 'Flashcards')}</h2><p>${t(`${cards.length} вопросов из Карты`, `${cards.length} questions from the Map`)}</p>${repeat ? `<p class="warn">${t(`На повторение: ${repeat}`, `To review: ${repeat}`)}</p>` : ''}${button('nav', t('Начать повторение', 'Review cards'), '', 'cards')}</section>
  </div>`;
}

function plan() {
  const priority = preferences().steps;
  const groups = phases.map(phase => ({ ...phase, steps: phase.steps.filter(step => step.timelines.includes(progress.timeline)) })).filter(phase => phase.steps.length);
  const select = timelines.map(item => `<option value="${item.id}" ${item.id === progress.timeline ? 'selected' : ''}>${esc(local(item.name))} · ${esc(local(item.duration))}</option>`).join('');
  return `${heading(t('План подготовки', 'Study plan'))}
    <section class="card"><div class="row between">
      <label class="field">${t('Темп', 'Pace')}<select data-change="timeline">${select}</select></label>
      <label class="field">${t('Дата интервью', 'Interview date')}<input type="date" value="${esc(progress.date)}" data-change="date"></label>
    </div><p class="accent" data-countdown>${esc(daysUntil())}</p></section>
    ${groups.map(phase => {
      const completed = phase.steps.filter(step => progress.done[step.id]).length;
      return `<section class="card"><div class="row between"><h2>${esc(local(phase.title))}</h2><span class="dim">${completed} / ${phase.steps.length}</span></div>
        <p class="dim">${esc(local(phase.aim[progress.timeline]))}</p><ul class="list">${phase.steps.map(step => {
          const task = local(step.task);
          return `<li class="step-row"><input type="checkbox" ${progress.done[step.id] ? 'checked' : ''} data-change="step" data-id="${step.id}" aria-label="${esc(task)}"><div>${priority.has(step.id) ? '<strong>'+t('Приоритет · ','Priority · ')+'</strong>' : ''}${anchor(step.path, task)}${labList('step',step.id)}</div></li>`;
        }).join('')}</ul></section>`;
    }).join('')}`;
}

function newQueue() {
  const filtered = cards.filter(card => category === 'all' || card.section === category);
  queue = filtered.sort((a, b) => (progress.cards[a.id] ?? 6) - (progress.cards[b.id] ?? 6));
  cardIndex = 0;
  revealed = false;
}

function flashcards() {
  const card = queue[cardIndex];
  const options = sections.map(section => `<option value="${section.id}" ${category === section.id ? 'selected' : ''}>${esc(local(section.label))}</option>`).join('');
  const question = card ? `<section class="card"><div class="row between"><span class="eyebrow">${cardIndex + 1} / ${queue.length}</span><span class="dim">${progress.cards[card.id] ? t(`Ящик ${progress.cards[card.id]}`, `Box ${progress.cards[card.id]}`) : t('Новая', 'New')}</span></div>
    <h2>${inline(local(card.front))}</h2>
    ${revealed ? `<div class="answer">${inline(local(card.back))}</div>${anchor(card.link, t('Тема на Карте ↗', 'Topic on the Map ↗'))}
      <div class="row">${button('grade', t('Знал', 'Knew it'), 'primary', 'knew')}${button('grade', t('Частично', 'Partly'), '', 'partly')}${button('grade', t('Не знал', 'Missed'), '', 'missed')}</div>` : `<div class="row">${button('reveal', t('Показать ответ', 'Show answer'), 'primary')}${button('skip', t('Пропустить', 'Skip'))}</div>`}</section>`
    : `<section class="card"><h2>${t('Раунд завершён', 'Round complete')}</h2><div class="row">${button('cards-reset', t('Новый раунд', 'New round'), 'primary')}</div></section>`;
  return `${heading(t('Карточки', 'Flashcards'))}<div class="row"><label class="field">${t('Раздел', 'Section')}<select data-change="category"><option value="all">${t('Все разделы', 'All sections')}</option>${options}</select></label></div>${question}`;
}

function startDrill() {
  // Feedback and safeguards are kept as ids, not text, so switching the language redraws them in the new one.
  // `speech` is the language of the questions in this drill; another tab changing the setting does not change it.
  run = { stage: 0, index: 0, firstTry: true, feedback: null, solved: {}, guards: {}, points: [], scores: [0, 0, 0], revealed: false, voice: newVoiceAnswer(), speech: progress.speech };
}

function feedbackText() {
  const note = run.feedback;
  if (!note) return '';
  if (note.kind === 'correct') return t('Верно.', 'Correct.');
  if (note.kind === 'retry') return `${local(blockById.get(note.block).what)} ${t('Попробуй ещё раз.', 'Try once more.')}`;
  if (note.kind === 'answer') return `${t('Здесь нужен блок', 'Use this block here')} · ${local(blockById.get(note.block).name)}`;
  return local(design.failures[note.failure].options[note.option].why);
}

function drillBoard() {
  const active = run.stage === 0 ? design.lanes.flatMap(lane => lane.slots)[run.index]?.id : design.failures[run.index]?.slot;
  return `<div class="board" aria-label="${t('Схема', 'Architecture diagram')}">${design.lanes.map(lane => {
    const nodes = lane.start ? [`<span class="node">${esc(local(lane.start))}</span>`] : [];
    for (const slot of lane.slots) {
      const block = blockById.get(run.solved[slot.id]);
      const guard = (run.guards[slot.id] ?? []).map(index => local(design.failures[index].guard)).join(' · ');
      const css = block ? 'done' : slot.id === active ? 'current' : '';
      const label = block ? local(block.name) + (guard ? ` · ${guard}` : '') : t('Блок', 'Block');
      nodes.push(`<span class="node ${css}">${esc(label)}</span>`);
    }
    return `<div class="lane"><h3>${esc(local(lane.title))}</h3><div class="nodes">${nodes.join('<span class="dim" aria-hidden="true">→</span>')}</div></div>`;
  }).join('')}</div>`;
}

function drill() {
  const options = designs.map(item => `<option value="${item.id}" ${item.id === design.id ? 'selected' : ''}>${esc(local(item.title))}</option>`).join('');
  const stages = [t('Собрать', 'Build'), t('Сломать', 'Break'), t('Объяснить', 'Explain')];
  const stageLabels = stages.map((label, index) => `<span class="${index === run.stage ? 'accent' : 'dim'}" ${index === run.stage ? 'aria-current="step"' : ''}>${label}</span>`).join('');
  const choices = bodyForDrill();
  return `${heading(t('Конструктор', 'Design lab'))}<div class="row between"><label class="field">${t('Задача', 'Scenario')}<select data-change="design">${options}</select></label><div class="row steps">${stageLabels}</div></div>
    <section class="card"><h2>${esc(local(design.title))}</h2><p class="dim">${esc(local(design.prompt))}</p>${profileNote()}${drillBoard()}${labList('design',design.id)}</section>${choices}`;
}

function bodyForDrill() {
  const slots = design.lanes.flatMap(lane => lane.slots);
  const feedback = run.feedback ? `<p class="feedback ${run.revealed ? 'accent' : 'warn'}" role="status">${esc(feedbackText())}</p>` : '';
  if (run.stage === 0) {
    const slot = slots[run.index];
    const pool = new Set([...slots.flatMap(item => [item.answer, ...(item.accept ?? [])]), ...design.distractors]);
    const choices = blocks.filter(block => pool.has(block.id)).sort((a, b) => local(a.name).localeCompare(local(b.name), progress.lang));
    return `<section class="card"><span class="eyebrow">${t('Блок', 'Block')} ${run.index + 1} / ${slots.length}</span><h2>${esc(local(slot.role))}</h2>${feedback}
      <div class="row">${run.revealed ? button('drill-next', t('Дальше', 'Next'), 'primary') : choices.map(block => button('block', local(block.name), '', block.id)).join('')}</div></section>`;
  }
  if (run.stage === 1) {
    const failure = design.failures[run.index];
    const choices = failure.options.map((option, index) => ({ ...option, index })).sort((a, b) => local(a.t).localeCompare(local(b.t), progress.lang));
    return `<section class="card"><span class="eyebrow">${t('Сбой', 'Failure')} ${run.index + 1} / ${design.failures.length}</span><h2>${esc(local(failure.title))}</h2>${feedback}
      ${run.revealed ? `<div class="row">${button('drill-next', t('Дальше', 'Next'), 'primary')}</div>` : choices.map(option => button('failure', local(option.t), 'option', option.index)).join('')}</section>`;
  }
  if (run.stage === 2) {
    const item = design.say[run.index];
    const answer = run.voice;
    let review;
    if (answer.report) {
      const { covered, feedback } = answer.report;
      review = `<div class="answer"><h3>${t('Разбор Claude', 'Claude feedback')} · ${covered.length} / ${item.points.length}</h3><p>${esc(feedback)}</p>
        <ul class="list">${item.points.map((point, index) => `<li class="${covered.includes(index) ? 'accent' : 'warn'}">${covered.includes(index) ? t('Назвал', 'Covered') : t('Пропустил', 'Missed')} · ${esc(local(point))}</li>`).join('')}</ul></div>
        <details><summary>${t('Эталон', 'Reference answer')}</summary><p class="answer">${esc(local(item.ref))}</p></details>
        <div class="row">${button('drill-next', t('Дальше', 'Next'), 'primary')}</div>`;
    } else if (run.revealed) {
      review = `<p class="answer">${esc(local(item.ref))}</p><h3>${t('Что было в твоём ответе?', 'What did you cover?')}</h3>
        ${item.points.map((point, index) => `<label class="step-row"><input type="checkbox" data-change="point" data-index="${index}" ${run.points[index] ? 'checked' : ''}>${esc(local(point))}</label>`).join('')}
        <div class="row">${button('drill-next', t('Дальше', 'Next'), 'primary')}</div>`;
    } else {
      review = `${voicePanel(answer)}${claudeStatus(answer)}
        ${answer.job ? '' : `<div class="row">${shareChoice()}${button('grade-speech', t('Разобрать с Claude', 'Review with Claude'), 'primary')}${button('reference', t('Свериться самостоятельно', 'Check reference answer'))}</div>`}`;
    }
    return `<section class="card"><span class="eyebrow">${t('Ответ', 'Answer')} ${run.index + 1} / ${design.say.length}</span><h2 lang="${answerLanguage()}">${esc(item.what[answerLanguage()])}</h2>${review}</section>`;
  }
  const max = maxScores(design);
  return `<section class="card"><h2>${t('Итог тренировки', 'Drill results')}</h2>
    <div class="tiles">${[t('Блоки с первой попытки', 'Blocks on first try'), t('Сбои с первой попытки', 'Failures on first try'), t('Пункты объяснения', 'Explanation points')].map((label, index) => `<div><p class="stat">${run.scores[index]} / ${max[index]}</p><p class="dim">${label}</p></div>`).join('')}</div>
    <div class="row">${button('drill-reset', t('Повторить задачу', 'Retry scenario'))}${button('nav', t('Посмотреть прогресс', 'View progress'), 'primary', 'progress')}</div></section>`;
}

function progressPage() {
  const selected = planSteps();
  const completed = selected.filter(step => progress.done[step.id]).length;
  const counts = [1, 2, 3, 4, 5].map(box => Object.values(progress.cards).filter(number => number === box).length);
  const results = designs.filter(item => progress.drills[item.id]);
  return `${heading(t('Прогресс', 'Progress'))}<div class="tiles">
    <section class="card"><h2>${t('План', 'Plan')}</h2><p class="stat">${completed} / ${selected.length}</p>${meter(completed, selected.length, t('Шаги плана', 'Plan steps'))}</section>
    <section class="card"><h2>${t('Карточки', 'Flashcards')}</h2><p class="stat">${counts.reduce((a, b) => a + b, 0)} / ${cards.length}</p><p class="dim">${counts.map((count, index) => t(`Ящик ${index + 1} · ${count}`, `Box ${index + 1} · ${count}`)).join(' / ')}</p></section>
  </div>
  <section class="card"><h2>${t('Последние результаты по задачам', 'Latest results by scenario')}</h2>${results.length ? `<ul class="list">${results.map(item => {
    const max = maxScores(item);
    const [build, fail, say] = progress.drills[item.id].map((score, index) => `${score}/${max[index]}`);
    return `<li><strong>${esc(local(item.title))}</strong> <span class="dim">${t(`Блоки ${build} · Сбои ${fail} · Объяснение ${say}`, `Blocks ${build} · Failures ${fail} · Explanation ${say}`)}</span></li>`;
  }).join('')}</ul>` : `<p class="dim">${t('Результат появится после первой завершённой задачи.', 'Finish a scenario to see your results here.')}</p>`}</section>
  ${Object.keys(progress.interviews).length ? `<section class="card"><h2>${t('Последние оценки интервью', 'Latest interview verdicts')}</h2><ul class="list">${designs.filter(item => progress.interviews[item.id]).map(item => `<li>${esc(local(item.title))} · ${esc(local(interviewVerdicts[progress.interviews[item.id]]))}</li>`).join('')}</ul></section>` : ''}
  <section class="card"><h2>${t('Перенос прогресса', 'Transfer progress')}</h2>
    <p class="dim">${storageAvailable ? t('Прогресс сохраняется в этом браузере. Чтобы перенести его, скопируй данные и вставь их в другом окне тренажёра.', 'Progress is stored in this browser. To transfer it, copy the data and paste it into the other instance.') : t('Это окно блокирует локальное хранение. Скопируй данные перед закрытием.', 'This window blocks local storage. Copy your data before closing.')}</p>
    <label class="field">${t('Данные прогресса', 'Progress data')}<textarea rows="3" data-transfer spellcheck="false">${esc(transfer)}</textarea></label>
    <div class="row">${button('export', t('Показать данные для копирования', 'Show data to copy'))}${button('import', t('Заменить прогресс вставленными данными', 'Replace progress with pasted data'))}</div>
    ${transferMessage ? `<p class="${transferMessage === 'imported' ? 'accent' : 'error'}" role="status">${transferMessage === 'imported' ? t('Прогресс загружен.', 'Progress imported.') : t('Данные не распознаны. Скопируй весь блок из тренажёра.', 'Could not read this data. Copy the full block from the trainer.')}</p>` : ''}</section>`;
}

function render() {
  document.documentElement.lang = progress.lang;
  navigation.setAttribute('aria-label', t('Разделы тренажёра', 'Trainer sections'));
  document.querySelectorAll('[data-lang]').forEach(control => control.setAttribute('aria-pressed', String(control.dataset.lang === progress.lang)));
  navigation.innerHTML = Object.entries(routes).map(([id, labels]) => `<button type="button" data-action="nav" data-value="${id}" ${id === tab ? 'aria-current="page"' : ''}>${t(...labels)}</button>`).join('');
  view.className = 'stack';
  view.innerHTML = { today, plan, drill, cards: flashcards, interview: interviewPage, progress: progressPage }[tab]();
  syncVoicePanel();
  updateInterviewClock();
}

function selectTab(next) {
  leaveVoice();
  tab = next;
  render();
  view.focus({ preventScroll: true });
}

function updateDrill(action, value) {
  if (action === 'block') {
    const slot = design.lanes.flatMap(lane => lane.slots)[run.index];
    const block = blockById.get(value);
    if (value === slot.answer || slot.accept?.includes(value)) {
      run.scores[0] += Number(run.firstTry);
      run.solved[slot.id] = value;
      run.feedback = { kind: 'correct' };
      run.revealed = true;
    } else if (run.firstTry) {
      run.feedback = { kind: 'retry', block: block.id };
      run.firstTry = false;
    } else {
      run.solved[slot.id] = slot.answer;
      run.feedback = { kind: 'answer', block: slot.answer };
      run.revealed = true;
    }
    return;
  }
  if (action === 'failure') {
    const failure = design.failures[run.index];
    const option = failure.options[Number(value)];
    run.feedback = { kind: 'why', failure: run.index, option: Number(value) };
    if (option.ok) {
      run.scores[1] += Number(run.firstTry);
      run.guards[failure.slot] = [...(run.guards[failure.slot] ?? []), run.index];
      run.revealed = true;
    } else {
      run.firstTry = false;
    }
    return;
  }
  if (action === 'reference') {
    leaveVoice();
    run.revealed = true;
    return;
  }
  if (action === 'drill-reset') {
    startDrill();
    return;
  }
  if (run.stage === 2) {
    run.scores[2] += run.voice.report?.covered.length ?? run.points.filter(Boolean).length;
    run.voice = newVoiceAnswer();
    run.points = [];
  }
  const size = [design.lanes.flatMap(lane => lane.slots).length, design.failures.length, design.say.length][run.stage];
  run.index += 1;
  if (run.index === size) {
    run.stage += 1;
    run.index = 0;
  }
  if (run.stage === 3) {
    const id = design.id;
    const scores = [...run.scores];
    commit(saved => { saved.drills[id] = scores; });
  }
  run.feedback = null;
  run.firstTry = true;
  run.revealed = false;
}

function transferProgress(action) {
  if (action === 'export') {
    transfer = JSON.stringify(progress);
    transferMessage = undefined;
    render();
    const field = view.querySelector('[data-transfer]');
    field.focus();
    field.select();
    return;
  }
  transfer = view.querySelector('[data-transfer]').value;
  try {
    progress = readProgress(transfer, true);
    // An import replaces everything: no tab may write its recent changes back over it.
    recentChanges = [];
    try { localStorage.setItem(importKey, String(Date.now())); } catch { /* storage blocked */ }
    transfer = '';
    transferMessage = 'imported';
    newQueue();
    save();
  } catch {
    transferMessage = 'invalid';
  }
  render();
}

function focusAction(action) {
  const control = view.querySelector(`[data-action="${action}"]`);
  (control ?? view).focus({ preventScroll: true });
}

function selectLanguage(language) {
  leaveVoice();
  if (tab === 'progress') transfer = view.querySelector('[data-transfer]').value;
  commit(saved => { saved.lang = language; });
  render();
}

document.addEventListener('click', event => {
  const control = event.target.closest('button');
  if (!control) return;
  const { action, value, lang } = control.dataset;
  if (lang) return selectLanguage(lang);
  if (action?.startsWith('profile-')) return updateProfile(action);
  if (action === 'nav') return selectTab(value);
  if (action === 'mic') return useMicrophone();
  if (action === 'read-question') return readQuestion();
  if (action === 'grade-speech') return gradeSpokenDrill();
  if (action === 'interview-grade') return gradeInterview();
  if (action === 'cancel-review') return (tab === 'interview' ? interview : run.voice).job.abort();
  if (['interview-start', 'interview-next', 'interview-finish', 'interview-reset'].includes(action)) return moveInterview(action);
  if (action === 'export' || action === 'import') return transferProgress(action);
  if (action === 'reveal') {
    revealed = true;
    render();
    return focusAction('grade');
  }
  if (action === 'grade' || action === 'skip') {
    if (action === 'grade') {
      const id = queue[cardIndex].id;
      let next;
      commit(saved => {
        const box = saved.cards[id] ?? 1;
        next = value === 'knew' ? Math.min(5, box + 1) : value === 'missed' ? 1 : box;
        saved.cards[id] = next;
      }, saved => { saved.cards[id] = next; });
    }
    cardIndex += 1;
    revealed = false;
    render();
    return focusAction(cardIndex === queue.length ? 'cards-reset' : 'reveal');
  }
  if (action === 'cards-reset') {
    newQueue();
    render();
    return focusAction('reveal');
  }
  if (['block', 'failure', 'reference', 'drill-next', 'drill-reset'].includes(action)) {
    updateDrill(action, value);
    render();
    focusAction(run.revealed ? 'drill-next' : ['block', 'failure', 'reference', 'drill-reset'][run.stage]);
  }
});

view.addEventListener('input', event => {
  if (!event.target.matches('[data-transcript]')) return;
  const answer = selectedVoiceAnswer();
  answer.text = event.target.value;
  voiceButtons(answer);
});

view.addEventListener('change', event => {
  const control = event.target;
  const { id } = control.dataset;
  switch (control.dataset.change) {
    case 'timeline': commit(saved => { saved.timeline = control.value; }); break;
    case 'date':
      // Keep the native date field while the user types in it: only the countdown changes.
      if (control.value && !isDate(control.value)) return;
      commit(saved => { saved.date = control.value; });
      view.querySelector('[data-countdown]').textContent = daysUntil();
      return;
    case 'step': commit(saved => { if (control.checked) saved.done[id] = true; else delete saved.done[id]; }); break;
    case 'point': run.points[Number(control.dataset.index)] = control.checked; return;
    case 'speech':
      leaveVoice();
      commit(saved => { saved.speech = control.value; });
      if (tab === 'interview' && interview?.status === 'in-progress') interview.speech = control.value;
      if (tab === 'drill') run.speech = control.value;
      break;
    case 'interview-design': interviewChoice = control.value; break;
    case 'design': leaveVoice(); run.voice.job?.abort(); design = designs.find(item => item.id === control.value); startDrill(); break;
    case 'category': category = control.value; newQueue(); break;
    default: return;
  }
  const key = control.dataset.id ? `[data-id="${control.dataset.id}"]` : `[data-change="${control.dataset.change}"]`;
  render();
  view.querySelector(key)?.focus({ preventScroll: true });
});

view.addEventListener('focusout', () => {
  if (viewIsStale) setTimeout(refreshAfterOtherTab);
});

startDrill();
newQueue();
save();
render();
connectClaudeVoice();
