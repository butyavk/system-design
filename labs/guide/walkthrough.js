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
const saved = new Map();

let scenario;
let target;
let resultHeader;
let resultTitle;
let index = 0;
let request;
let timeout;
let narrationId = 0;
let speech;
let narrationState = 'idle';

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
  if (speech) window.speechSynthesis.cancel();
  speech = undefined;
  audioStatus.textContent = '';
  setNarrationState('idle');
}

function browserNarration(message, id) {
  const reportError = () => {
    if (id !== narrationId) return;
    setNarrationState('idle');
    audioStatus.textContent = tr('Audio is unavailable in this browser.', 'Озвучка недоступна в этом браузере.');
  };
  if (!('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window)) {
    reportError();
    return;
  }
  speech = new SpeechSynthesisUtterance(message);
  speech.lang = lang === 'ru' ? 'ru-RU' : 'en-US';
  speech.onerror = reportError;
  speech.onend = () => {
    if (id === narrationId) setNarrationState('ended');
  };
  window.speechSynthesis.resume();
  window.speechSynthesis.speak(speech);
}

function playNarration() {
  stopNarration();
  const step = scenario.steps[index];
  const {title, text} = step[lang];
  const id = narrationId;
  audio.src = `/guide/audio/${lab}/${lang}/${step.id}.mp3`;
  setNarrationState('playing');
  audio.play().catch(() => {
    if (id === narrationId && narrationState === 'playing') browserNarration(`${title}. ${text}`, id);
  });
}

audio.addEventListener('ended', () => setNarrationState('ended'));
listen.onclick = () => {
  if (narrationState === 'playing') {
    if (speech) window.speechSynthesis.pause();
    else audio.pause();
    setNarrationState('paused');
  } else if (narrationState === 'paused') {
    if (speech) window.speechSynthesis.resume();
    else audio.play().catch(playNarration);
    setNarrationState('playing');
  } else {
    playNarration();
  }
};
replay.onclick = playNarration;

const currentStep = () => scenario.steps[index];
const readRun = () => JSON.parse(target.dataset.guideRun || '["", "", "idle"]');
const hasMeasurements = phase => ['active', 'trace', 'complete'].includes(phase);
const ready = () => request && hasMeasurements(request.phase);

function comparison() {
  const cards = scenario.steps.filter(step => saved.has(step.id)).map(step => {
    const card = document.createElement('article');
    const title = document.createElement('h3');
    title.textContent = step[lang].title;
    const list = document.createElement('ul');
    for (const line of saved.get(step.id)) {
      const item = document.createElement('li');
      item.textContent = line;
      list.append(item);
    }
    card.append(title, list);
    return card;
  });
  get('comparison').hidden = cards.length === 0;
  get('comparison').querySelector('div').replaceChildren(...cards);
}

function capture(step) {
  const tiles = [...target.querySelectorAll('.tile')];
  const values = tiles.map(tile => {
    const label = tile.querySelector('.l, span')?.textContent.trim();
    const value = tile.querySelector('.n, strong')?.textContent.trim();
    return label && value ? `${label}: ${value}` : tile.innerText.trim();
  });
  const summary = values.length ? values : [target.innerText.trim()];
  saved.set(step.id, summary.filter(Boolean));
  comparison();
}

function showMeasurements() {
  if (!ready() || request.step !== currentStep() || target.closest('[hidden]')) return;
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
  document.body.classList.toggle('guide-results', Boolean(active));
  if (feedback.textContent !== message) feedback.textContent = message;
  get('run').setAttribute('aria-disabled', String(phase === 'starting'));
  get('metrics').setAttribute('aria-disabled', String(!active));
  resultHeader.hidden = walkthrough.hidden || !active || target.closest('[hidden]') !== null;
  if (active) resultTitle.textContent = request.step[lang].title;
}

function followRun() {
  if (!request) return;
  const [preset, id, phase] = readRun();
  const step = request.step;
  const starting = request.phase === 'starting';
  if (phase === 'error' && (starting || id === request.id)) {
    clearTimeout(timeout);
    request.phase = 'error';
    updateGuide();
    return;
  }

  const matches = preset === step.preset && hasMeasurements(phase);
  if (starting) {
    if (!matches || id === request.previousId) return;
    clearTimeout(timeout);
    request.id = id;
  } else if (!matches || id !== request.id) {
    if (ready()) {
      request = undefined;
      updateGuide();
    }
    return;
  }

  const changed = phase !== request.phase;
  request.phase = phase;
  if (phase === 'complete' && !request.saved) {
    request.saved = true;
    capture(step);
  }
  if (changed) updateGuide();

  // Keep focus where the user moved it while waiting for a response.
  if (starting && !walkthrough.hidden && step === currentStep() && ui.activeElement === get('run')) {
    showMeasurements();
  }
}

function showStep(focus = true) {
  const step = currentStep();
  get('step').textContent = `${index + 1} / ${scenario.steps.length} · ${step[lang].title}`;
  get('explanation').textContent = step[lang].text;
  if (lab === 'consistent-hashing' && step.id === 'hot' && lang === 'en') {
    get('explanation').textContent += ' The 40% is part of the total. The other 60% is spread evenly across all keys.';
  }
  get('back').disabled = index === 0;
  get('next').textContent = index === scenario.steps.length - 1 ? tr('Finish', 'Завершить') : tr('Next', 'Дальше');
  stopNarration();
  updateGuide();
  if (focus) get('step').focus();
}

function close() {
  stopNarration();
  walkthrough.hidden = true;
  document.body.classList.remove('guided', 'guide-results');
  toggle.textContent = heading;
  if (resultHeader) resultHeader.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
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
    }
    for (const control of controls) control.disabled = false;
    toggle.textContent = tr('All experiments and settings', 'Все опыты и настройки');
    document.body.classList.add('guided');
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

toggle.onclick = () => openGuide(true);
// Direct links to a Seam Lab module should still open that module.
if (!location.hash) openGuide(false);

get('run').onclick = () => {
  if (request?.phase === 'starting') return;
  const step = currentStep();
  const button = document.querySelector(step.run);
  if (!button || button.disabled) {
    feedback.textContent = tr('The panel is busy or still loading. Try again in a moment.', 'Панель занята или ещё загружается. Попробуйте через несколько секунд.');
    return;
  }
  get('run').focus({preventScroll: true});
  clearTimeout(timeout);
  const previousId = readRun()[1];
  request = {step, previousId, phase: 'starting'};
  timeout = setTimeout(() => {
    request.phase = 'error';
    updateGuide();
  }, 15000);
  updateGuide();
  if (step.variant) {
    button.dispatchEvent(new CustomEvent('lab-guide-run', {detail: step.variant}));
  } else {
    button.click();
  }
};

get('metrics').onclick = () => showMeasurements();
get('back').onclick = () => {
  index -= 1;
  showStep();
};
get('next').onclick = () => {
  if (index + 1 === scenario.steps.length) {
    close();
    index = 0;
  } else {
    index += 1;
    showStep();
  }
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
  const previous = JSON.parse(measurements.dataset.guideRun || '[]')[1];
  const observer = new MutationObserver(() => {
    const [, id, phase] = JSON.parse(measurements.dataset.guideRun);
    if (phase !== 'error' && (id === previous || !hasMeasurements(phase))) return;
    stop();
    if (phase === 'error' || measurements.closest('[hidden]')) return;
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
