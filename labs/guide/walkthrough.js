const source = document.querySelector('script[data-lab][src="/guide/walkthrough.js"]');
const lab = source.dataset.lab;
const lang = document.documentElement.lang === 'ru' ? 'ru' : 'en';
const tr = (en, ru) => lang === 'ru' ? ru : en;
const heading = tr('Guided walkthrough', 'Режим объяснения');
const section = document.createElement('section');
section.style.margin = '0 0 12px';
section.setAttribute('aria-label', heading);
document.querySelector('main').before(section);
// Leave the original panel intact. In guided mode keep the results and
// their ancestors visible, without moving controls or cloning charts.
const layout = document.createElement('style');
layout.textContent = `
  body.cache-guide.guided main,
  body.guided main:not(.guide-path),
  body.guided:not(.guide-results) main,
  body.guided .guide-path > :not(.guide-path, .guide-result, #status, #example, #clients, #plots, #legend),
  body.guided .tile.secondary-metric,
  body.guided > nav.tabs { display: none !important; }
  body.guided main.guide-path { grid-template-columns: minmax(0, 1fr); }
  body.guided .guide-result h2 { scroll-margin-top: 1rem; }
`;
document.head.append(layout);
const ui = section.attachShadow({mode: 'open'});
ui.innerHTML = `
  <style>
    :host { display: block; }
    .guide { border: 1px solid var(--bd, #6b7280); border-radius: 8px; padding: 10px 12px; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    button { font: inherit; cursor: pointer; color: inherit; background: var(--sec, transparent);
      border: 1px solid var(--bd, #6b7280); border-radius: 6px; padding: 4px 9px; min-height: 32px; }
    #run { background: var(--pr, #155b9b); color: var(--bg, #fff); min-height: 42px; }
    summary { cursor: pointer; padding: 8px 0; }
    button:hover { border-color: var(--pr, currentColor); }
    button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    button:disabled, button[aria-disabled="true"] { opacity: .55; cursor: default; }
    h2, h3 { font-size: 1rem; margin: 10px 0 4px; }
    p { max-width: 80ch; margin: 4px 0 10px; }
    p:empty { display: none; }
    .comparison { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 8px; }
    .comparison article { padding: 0 10px; border: 1px solid var(--bd, #6b7280); border-radius: 6px; }
    .comparison ul { padding-inline-start: 1.5em; }
    [hidden] { display: none; }
  </style>
  <div class="guide">
    <button id="toggle" type="button" aria-expanded="false" aria-controls="walkthrough">${heading}</button>
    <div id="walkthrough" hidden>
      <h2 id="step" tabindex="-1"></h2>
      <p id="explanation"></p>
      <div class="actions">
        <button id="listen" type="button">${tr('Play narration', 'Включить озвучку')}</button>
        <button id="replay" type="button" hidden>${tr('Replay narration', 'Озвучить заново')}</button>
      </div>
      <p id="audio-status" role="status"></p>
      <div class="actions">
        <button id="run" type="button">${tr('Run this experiment', 'Запустить эксперимент')}</button>
        <button id="metrics" type="button" aria-disabled="true">${tr('Show measurements', 'К измерениям')}</button>
        <button id="back" type="button">${tr('Back', 'Назад')}</button>
        <button id="next" type="button">${tr('Next', 'Дальше')}</button>
      </div>
      <p id="feedback" role="status"></p>
      <details id="comparison" aria-labelledby="comparison-title" hidden>
        <summary id="comparison-title">${tr('Saved results', 'Сохранённые результаты')}</summary>
        <div class="comparison"></div>
      </details>
      <p id="privacy">${tr('Walkthrough progress stays in this browser.', 'Прогресс объяснения хранится в этом браузере.')}</p>
      <button id="reset-progress" type="button" hidden>${tr('Reset walkthrough progress', 'Сбросить прогресс объяснения')}</button>
    </div>
  </div>
`;

const get = id => ui.getElementById(id);
const toggle = get('toggle');
const walkthrough = get('walkthrough');
const listen = get('listen');
const replay = get('replay');
const feedback = get('feedback');
const audioStatus = get('audio-status');
const audio = new Audio();
const progressKey = `lab-walkthrough:v1:${lab}`;
const maxProgressSize = 65_536;
const maxLines = 24;
const maxLineLength = 320;

let scenario;
let saved = new Map();
let target;
let resultHeader;
let resultTitle;
let index = 0;
let request;
let timeout;
let narrationId = 0;
let narrationState = 'idle';

const currentStep = () => scenario.steps[index];

// The cache lab has an overview and a live diagram in addition to the original panel.
const cacheView = lab === 'cache-stampede'
  ? (await import('./cache-view.js')).mountCacheView(ui, tr, () => openGuide(false), {
      stopNarration,
      start(stepIndex) {
        if (!scenario || locked() || document.querySelector(scenario.steps[stepIndex].run)?.disabled) return false;
        index = stepIndex;
        persistProgress();
        showStep(false);
        get('run').click();
        return request?.phase === 'starting';
      },
    })
  : null;
const locked = () => waitingForRetry() || Boolean(cacheView && ['starting', 'active'].includes(request?.phase));
const validLine = line => typeof line === 'string' && line.trim() && line.length <= maxLineLength;

function readProgress(storage) {
  try {
    const raw = window[storage].getItem(progressKey);
    if (!raw || raw.length > maxProgressSize) return;
    const data = JSON.parse(raw);
    if (data?.version === 1 && Array.isArray(data.results)) return data;
  } catch { /* Unavailable storage or invalid JSON. */ }
}

function restoreProgress() {
  const session = readProgress('sessionStorage');
  const data = session ?? readProgress('localStorage');
  if (!data) return;
  if (session) showPrivacy('sessionStorage');
  const stepIds = new Set(scenario.steps.map(step => step.id));
  const restoredIndex = scenario.steps.findIndex(step => step.id === data.step);
  if (restoredIndex >= 0) index = restoredIndex;
  for (const entry of data.results) {
    if (!stepIds.has(entry?.step) || !['ru', 'en'].includes(entry.lang)) continue;
    if (!Array.isArray(entry.lines) || !entry.lines.length || entry.lines.length > maxLines) continue;
    if (entry.lines.every(validLine)) saved.set(entry.step, {lang: entry.lang, lines: entry.lines});
  }
  comparison();
}

function showPrivacy(storage) {
  const messages = {
    localStorage: tr('Walkthrough progress stays in this browser.', 'Прогресс объяснения хранится в этом браузере.'),
    sessionStorage: tr('Walkthrough progress is saved for this tab.', 'Прогресс объяснения сохранён для этой вкладки.'),
    memory: tr('Progress is kept while this page is open.', 'Прогресс хранится, пока эта страница открыта.'),
  };
  get('privacy').textContent = messages[storage];
}

function persistProgress() {
  const results = [...saved].map(([step, result]) => ({step, ...result}));
  const data = JSON.stringify({version: 1, step: currentStep().id, results});
  const cleared = index === 0 && results.length === 0;
  for (const storage of ['localStorage', 'sessionStorage']) {
    try {
      if (cleared && storage === 'localStorage') window[storage].removeItem(progressKey);
      else window[storage].setItem(progressKey, data);
    } catch {
      continue;
    }
    if (storage === 'localStorage') {
      try { window.sessionStorage.removeItem(progressKey); } catch { /* Storage disabled. */ }
    }
    showPrivacy(storage);
    return;
  }
  showPrivacy('memory');
}

function setNarrationState(state) {
  narrationState = state;
  const labels = {
    idle: tr('Play narration', 'Включить озвучку'),
    playing: tr('Pause narration', 'Пауза озвучки'),
    paused: tr('Resume narration', 'Продолжить озвучку'),
    ended: tr('Play narration again', 'Прослушать ещё раз'),
  };
  listen.textContent = labels[state];
  replay.hidden = state !== 'paused' && state !== 'playing';
}

function stopNarration() {
  narrationId += 1;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  audioStatus.textContent = '';
  setNarrationState('idle');
}

function startAudio(waitForPlayback = false) {
  const id = ++narrationId;
  setNarrationState('playing');
  const playing = audio.play();
  let audioTimeout;
  const started = waitForPlayback ? Promise.race([playing, new Promise((_, reject) => {
    audioTimeout = setTimeout(reject, 1_000);
  })]) : playing;
  return started.catch(() => {
    if (id !== narrationId || narrationState !== 'playing') return;
    stopNarration();
    audioStatus.textContent = tr('Narration is unavailable. You can continue with the text.', 'Озвучка недоступна. Можно продолжить с текстом.');
  }).finally(() => clearTimeout(audioTimeout));
}

function playNarration(waitForPlayback = false) {
  stopNarration();
  audio.src = `/guide/audio/${lab}/${lang}/${currentStep().id}.mp3`;
  return startAudio(waitForPlayback);
}

function pauseNarration() {
  if (narrationState !== 'playing') return;
  audio.pause();
  setNarrationState('paused');
}

function resumeNarration() {
  if (narrationState === 'paused') startAudio();
}

audio.addEventListener('ended', () => {
  if (audio.ended) setNarrationState('ended');
});
listen.onclick = () => {
  if (narrationState === 'playing') pauseNarration();
  else if (narrationState === 'paused') resumeNarration();
  else playNarration();
};
replay.onclick = () => playNarration();

function readRun(element) {
  try {
    const data = JSON.parse(element.dataset.guideRun);
    if (Array.isArray(data) && data.length === 3) return data;
  } catch { /* The panel has not reported a run yet. */ }
  return ['', undefined, 'idle'];
}

const hasMeasurements = phase => ['active', 'trace', 'complete'].includes(phase);
const ready = () => request && hasMeasurements(request.phase);
const waitingForRetry = () => lab === 'retry-storm' && request?.step === currentStep()
  && ['starting', 'active'].includes(request.phase);

function comparison() {
  const cards = scenario.steps.filter(step => saved.has(step.id)).map(step => {
    const card = document.createElement('article');
    const title = document.createElement('h3');
    title.textContent = step[lang].title;
    const list = document.createElement('ul');
    const result = saved.get(step.id);
    list.lang = result.lang;
    for (const line of result.lines) {
      const item = document.createElement('li');
      item.textContent = line;
      list.append(item);
    }
    card.append(title, list);
    return card;
  });
  get('comparison').hidden = cards.length === 0;
  get('comparison').querySelector('.comparison').replaceChildren(...cards);
  cacheView?.compare(saved);
}

function capture(step) {
  const tiles = [...target.querySelectorAll('.tile')];
  const values = tiles.map(tile => {
    const label = tile.querySelector('.l, span')?.textContent.trim();
    const value = tile.querySelector('.n, strong')?.textContent.trim();
    return label && value ? `${label}: ${value}` : tile.innerText.trim();
  });
  const summary = values.length ? values : [target.innerText.trim()];
  const lines = summary.filter(validLine).slice(0, maxLines);
  if (!lines.length) return;
  saved.set(step.id, {lang, lines});
  comparison();
  persistProgress();
}

function showMeasurements() {
  if (!ready() || request.step !== currentStep() || target.closest('[hidden]')) return;
  if (cacheView) return cacheView.toggleMetrics();
  resultTitle.focus({preventScroll: true});
  resultTitle.scrollIntoView({block: 'start'});
}

function updateGuide() {
  const step = currentStep();
  const active = ready() && request.step === step;
  const phase = request?.step === step ? request.phase : '';
  const messages = {
    starting: tr('Starting the experiment…', 'Запускаем эксперимент…'),
    active: tr('Experiment running. You can follow its measurements.', 'Эксперимент идёт. Можно следить за измерениями.'),
    trace: tr('Step through the events to reach the final measurements.', 'Пройдите события до конца, чтобы увидеть итоговые измерения.'),
    complete: tr('Experiment complete. Its result is saved below.', 'Эксперимент завершён. Результат сохранён ниже.'),
    error: tr('The experiment could not run. Check the panel and try again.', 'Эксперимент не выполнен. Проверьте панель и попробуйте ещё раз.'),
  };
  const message = messages[phase] || '';
  get('back').hidden = index === 0;
  get('metrics').hidden = !active;
  get('next').hidden = !saved.has(step.id) && index === scenario.steps.length - 1;
  if (cacheView) get('reset-progress').disabled = locked();
  get('reset-progress').hidden = saved.size === 0 && index === 0;
  document.body.classList.toggle('guide-results', Boolean(active));
  if (feedback.textContent !== message) feedback.textContent = message;
  get('run').setAttribute('aria-disabled', String(phase === 'starting' || locked()));
  get('back').setAttribute('aria-disabled', String(locked()));
  get('next').setAttribute('aria-disabled', String(locked()));
  get('metrics').setAttribute('aria-disabled', String(!active));
  resultHeader.hidden = walkthrough.hidden || !active || target.closest('[hidden]') !== null;
  cacheView?.update(step, active ? request.id : null, phase);
  if (active) resultTitle.textContent = request.step[lang].title;
}

function waitForRun(ms) {
  clearTimeout(timeout);
  timeout = setTimeout(() => {
    request.phase = 'error';
    updateGuide();
  }, ms);
}

function resumeCacheRun() {
  if (!cacheView || walkthrough.hidden) return;
  const [preset, id, phase] = readRun(target);
  const selected = scenario.steps.findIndex(step => step.preset === preset);
  if (selected < 0 || phase !== 'active') return;
  index = selected;
  request = {step: currentStep(), id, phase};
  persistProgress();
  return true;
}

function followRun() {
  // On reload, /api/stats may arrive after the guide has already opened.
  if (!request && resumeCacheRun()) showStep(false);
  if (!request || request.phase === 'error') return;
  const [preset, id, phase] = readRun(target);
  const step = request.step;
  const starting = request.phase === 'starting';
  if (phase === 'error' && (starting || id === request.id)) {
    clearTimeout(timeout);
    request.phase = 'error';
    updateGuide();
    return;
  }

  const matches = preset === step.preset && id != null && hasMeasurements(phase);
  if (starting) {
    if (!matches || id === request.previousId) return;
    clearTimeout(timeout);
    request.id = id;
    // The 10 s countdown, 5 s stall and up to 40 s of recovery need a separate timeout.
    if (lab === 'retry-storm' && phase === 'active') waitForRun(75_000);
  } else if (!matches || id !== request.id) {
    if (ready()) {
      clearTimeout(timeout);
      request = undefined;
      updateGuide();
    }
    return;
  }

  const changed = phase !== request.phase;
  request.phase = phase;
  if (phase === 'complete' && !request.saved) {
    clearTimeout(timeout);
    request.saved = true;
    capture(step);
  }
  if (changed) updateGuide();

  // Keep focus where the user moved it while waiting for a response.
  if (starting && !walkthrough.hidden && step === currentStep() && ui.activeElement === get('run')) {
    if (cacheView) cacheView.follow();
    else showMeasurements();
  }
}

function showStep(focus = true) {
  const step = currentStep();
  document.documentElement.dataset.guideStep = step.id;
  document.dispatchEvent(new CustomEvent('lab-guide-step', { detail: { slug: lab, step: step.id } }));
  get('step').textContent = `${index + 1} / ${scenario.steps.length} · ${step[lang].title}`;
  get('explanation').textContent = step[lang].text;
  if (lab === 'consistent-hashing' && step.id === 'hot' && lang === 'en') {
    get('explanation').textContent += ' The 40% is part of the total. The other 60% is spread evenly across all keys.';
  }
  get('back').disabled = index === 0;
  const finish = cacheView ? tr('View results', 'К итогам') : tr('Finish', 'Завершить');
  get('next').textContent = index === scenario.steps.length - 1 ? finish : tr('Next', 'Дальше');
  if (cacheView) get('comparison').open = false;
  stopNarration();
  updateGuide();
  if (focus) get('step').focus();
}

function close() {
  stopNarration();
  walkthrough.hidden = true;
  document.body.classList.remove('guided', 'guide-results');
  document.dispatchEvent(new Event('lab-guide-view'));
  toggle.textContent = heading;
  if (resultHeader) resultHeader.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
  cacheView?.full();
  toggle.focus();
}

function setupMeasurements() {
  target = document.querySelector(scenario.target);
  resultHeader = document.createElement('div');
  resultHeader.hidden = true;
  resultTitle = document.createElement('h2');
  resultTitle.tabIndex = -1;
  const backToGuide = document.createElement('a');
  backToGuide.href = '#';
  backToGuide.textContent = tr('Back to walkthrough', 'К объяснению');
  backToGuide.onclick = event => {
    event.preventDefault();
    get('step').focus();
  };
  resultHeader.append(resultTitle, backToGuide);
  target.classList.add('guide-result');
  resultHeader.classList.add('guide-result');
  for (let node = target.parentElement; node && node !== document.body; node = node.parentElement) {
    node.classList.add('guide-path');
  }
  target.before(resultHeader);
  new MutationObserver(followRun).observe(target, {attributes: true, attributeFilter: ['data-guide-run']});
  if (lab === 'chat-delivery') target.addEventListener('lab-guide-playback', followPlayback);
}

function followPlayback({detail}) {
  const {preset, action} = detail;
  const step = currentStep();
  if (walkthrough.hidden || request?.step !== step || step.preset !== preset) return;
  if (action === 'start') detail.started = playNarration(true);
  else if (action === 'pause') pauseNarration();
  else if (action === 'resume') resumeNarration();
  else if (action === 'seek') stopNarration();
}

async function openGuide(focus) {
  if (!walkthrough.hidden) {
    close();
    return;
  }
  toggle.disabled = true;
  toggle.setAttribute('aria-expanded', 'true');
  walkthrough.hidden = false;
  const controls = walkthrough.querySelectorAll('button');
  for (const control of controls) control.disabled = true;
  feedback.textContent = tr('Loading the walkthrough…', 'Загружаем объяснение…');
  try {
    if (!scenario) {
      const response = await fetch(`/guide/scenarios/${lab}.json`);
      if (!response.ok) throw new Error(response.status);
      scenario = await response.json();
      setupMeasurements();
      restoreProgress();
    }
    for (const control of controls) control.disabled = false;
    toggle.textContent = tr('All experiments and settings', 'Все опыты и настройки');
    document.body.classList.add('guided');
    resumeCacheRun();
    document.dispatchEvent(new Event('lab-guide-view'));
    showStep(focus);
  } catch {
    toggle.textContent = tr('Close walkthrough', 'Закрыть объяснение');
    feedback.textContent = tr('Could not load the walkthrough. Close it and try again.', 'Не удалось загрузить сценарий. Закройте его и попробуйте снова.');
    scenario = undefined;
  } finally {
    toggle.disabled = false;
    if (!scenario && focus) toggle.focus();
  }
}

toggle.onclick = () => { if (!cacheView || !walkthrough.hidden) openGuide(true); };
// Direct links to a Seam Lab module should still open that module.
if (cacheView || !location.hash) openGuide(false);

get('run').onclick = () => {
  if (request?.phase === 'starting' || locked()) return;
  const step = currentStep();
  const button = document.querySelector(step.run);
  if (!button || button.disabled) {
    feedback.textContent = tr('The panel is busy or still loading. Try again in a moment.', 'Панель занята или ещё загружается. Попробуйте через несколько секунд.');
    return;
  }
  get('run').focus({preventScroll: true});
  if (lab === 'chat-delivery') stopNarration();
  if (cacheView) get('comparison').open = false;
  const previousId = readRun(target)[1];
  request = {step, previousId, phase: 'starting'};
  waitForRun(15_000);
  updateGuide();
  if (step.variant) {
    button.dispatchEvent(new CustomEvent('lab-guide-run', {detail: step.variant}));
  } else {
    button.click();
  }
};

get('metrics').onclick = () => showMeasurements();
get('back').onclick = () => {
  if (locked()) return;
  index -= 1;
  persistProgress();
  showStep();
};
get('next').onclick = () => {
  if (locked()) return;
  if (index + 1 === scenario.steps.length) {
    if (cacheView) {
      const comparison = get('comparison');
      comparison.open = true;
      get('comparison-title').focus({preventScroll: true});
      comparison.scrollIntoView({block: 'nearest'});
      return;
    }
    index = 0;
    persistProgress();
    close();
  } else {
    index += 1;
    persistProgress();
    showStep();
  }
};
get('reset-progress').onclick = () => {
  if (cacheView && locked()) return;
  clearTimeout(timeout);
  request = undefined;
  saved.clear();
  index = 0;
  persistProgress();
  comparison();
  showStep();
};
window.addEventListener('pagehide', stopNarration);

// A regular run may disable or replace its own button. Follow only the new run,
// and only while the learner hasn't moved to another control.
const measurements = document.querySelector({
  'chat-delivery': '#results',
  'retry-storm': '#measurements',
  'seam-lab': '#billing-burst-result',
}[lab] || '#tiles');

function followManualRun(control) {
  const previous = readRun(measurements)[1];
  const observer = new MutationObserver(() => {
    const [, id, phase] = readRun(measurements);
    if (phase !== 'error' && (id === previous || !hasMeasurements(phase))) return;
    stop();
    if (phase === 'error' || measurements.closest('[hidden]')) return;
    if (cacheView) return cacheView.follow();
    measurements.tabIndex = -1;
    if (!measurements.hasAttribute('aria-labelledby')) {
      measurements.setAttribute('role', 'region');
      measurements.setAttribute('aria-label', tr('Measurements', 'Измерения'));
    }
    measurements.focus({preventScroll: true});
    measurements.scrollIntoView({block: 'start'});
  });
  const cancelOnMove = event => {
    if (event.target !== control) stop();
  };
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
    document.removeEventListener('focusin', cancelOnMove, true);
  }
  const timer = setTimeout(stop, 15000);
  document.addEventListener('focusin', cancelOnMove, true);
  observer.observe(measurements, {attributes: true, attributeFilter: ['data-guide-run']});
}

document.addEventListener('click', event => {
  const button = event.target.closest('#exps button, #examples button, #presets button, #triggers button, #custom, #billing-burst');
  if (event.isTrusted && button) followManualRun(button);
}, true);
document.addEventListener('submit', event => {
  if (lab === 'consistent-hashing') followManualRun(event.submitter);
}, true);
