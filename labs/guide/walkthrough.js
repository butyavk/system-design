const source = document.querySelector('script[data-lab][src="/guide/walkthrough.js"]');
const lab = source.dataset.lab;
const lang = document.documentElement.lang === 'ru' ? 'ru' : 'en';
const tr = (en, ru) => lang === 'ru' ? ru : en;
const heading = tr('Guided walkthrough', 'Режим объяснения');
const section = document.createElement('section');
section.style.margin = '0 0 12px';
section.setAttribute('aria-label', heading);
document.querySelector('main').before(section);
const ui = section.attachShadow({mode: 'open'});
ui.innerHTML = `
  <style>
    :host { display: block; }
    .guide { border: 1px solid var(--bd, #6b7280); border-radius: 8px; padding: 10px 12px; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    button { font: inherit; cursor: pointer; color: inherit; background: var(--sec, transparent);
      border: 1px solid var(--bd, #6b7280); border-radius: 6px; padding: 4px 9px; }
    button:hover, button[aria-pressed="true"] { border-color: var(--pr, currentColor); }
    button:disabled { opacity: .55; cursor: default; }
    h2 { font-size: 1rem; margin: 10px 0 4px; }
    p { max-width: 80ch; margin: 4px 0 10px; }
    p:empty { display: none; }
  </style>
  <div class="guide">
    <div class="actions">
      <button id="toggle" type="button" aria-expanded="false" aria-controls="walkthrough">${heading}</button>
      <button id="listen" type="button" aria-pressed="false" hidden>${tr('Narration', 'Озвучка')}</button>
    </div>
    <div id="walkthrough" hidden>
      <div aria-live="polite">
        <h2 id="step"></h2>
        <p id="explanation"></p>
      </div>
      <div class="actions">
        <button id="run" type="button">${tr('Run this experiment', 'Запустить эксперимент')}</button>
        <button id="metrics" type="button">${tr('Show measurements', 'К измерениям')}</button>
        <button id="back" type="button">${tr('Back', 'Назад')}</button>
        <button id="next" type="button">${tr('Next', 'Дальше')}</button>
      </div>
      <p id="feedback" role="status"></p>
    </div>
  </div>
`;

const get = id => ui.getElementById(id);
const toggle = get('toggle');
const walkthrough = get('walkthrough');
const listen = get('listen');
const feedback = get('feedback');
const audio = new Audio();
let scenario;
let index = 0;
let narrating = false;
let narrationId = 0;

function stopNarration() {
  narrationId += 1;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

function browserNarration(message, id) {
  const unavailable = tr('Audio is unavailable in this browser.', 'Озвучка недоступна в этом браузере.');
  const reportError = () => {
    if (id === narrationId) feedback.textContent = unavailable;
  };
  if ('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window) {
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.lang = lang === 'ru' ? 'ru-RU' : 'en-US';
    utterance.onerror = reportError;
    window.speechSynthesis.speak(utterance);
  } else {
    reportError();
  }
}

function narrate() {
  stopNarration();
  if (!narrating) return;
  const step = scenario.steps[index];
  const {title, text} = step[lang];
  const id = narrationId;
  audio.src = `/guide/audio/${lab}/${lang}/${step.id}.mp3`;
  audio.play().catch(() => {
    if (id === narrationId) browserNarration(`${title}. ${text}`, id);
  });
}

function showStep() {
  const step = scenario.steps[index][lang];
  const last = index === scenario.steps.length - 1;
  get('step').textContent = `${index + 1} / ${scenario.steps.length} · ${step.title}`;
  get('explanation').textContent = step.text;
  get('back').disabled = index === 0;
  get('next').textContent = last ? tr('Finish', 'Завершить') : tr('Next', 'Дальше');
  feedback.textContent = '';
  narrate();
}

function close() {
  stopNarration();
  walkthrough.hidden = true;
  listen.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
  toggle.focus();
}

toggle.onclick = async () => {
  if (!walkthrough.hidden) {
    close();
    return;
  }
  toggle.disabled = true;
  walkthrough.hidden = false;
  get('run').disabled = true;
  get('next').disabled = true;
  get('back').disabled = true;
  get('metrics').disabled = true;
  toggle.setAttribute('aria-expanded', 'true');
  try {
    if (!scenario) {
      const response = await fetch(`/guide/scenarios/${lab}.json`);
      if (!response.ok) throw new Error(response.status);
      scenario = await response.json();
    }
    index = 0;
    listen.hidden = false;
    get('run').disabled = false;
    get('next').disabled = false;
    get('metrics').disabled = false;
    showStep();
  } catch {
    feedback.textContent = tr('Could not load the walkthrough. Close it and try again.', 'Не удалось загрузить сценарий. Закройте его и попробуйте снова.');
  } finally {
    toggle.disabled = false;
  }
};

listen.onclick = () => {
  narrating = !narrating;
  listen.setAttribute('aria-pressed', String(narrating));
  feedback.textContent = '';
  narrate();
};

get('run').onclick = () => {
  const step = scenario.steps[index];
  const button = document.querySelector(step.run);
  if (!button || button.disabled) {
    feedback.textContent = tr('The panel is busy or still loading. Try again in a moment.', 'Панель занята или ещё загружается. Попробуйте через несколько секунд.');
    return;
  }
  feedback.textContent = '';
  if (step.variant) {
    button.dispatchEvent(new CustomEvent('lab-guide-run', {detail: step.variant}));
  } else {
    button.click();
  }
};
get('metrics').onclick = () => {
  const target = document.querySelector(scenario.target);
  if (target && !target.closest('[hidden]')) {
    target.scrollIntoView({block: 'nearest'});
  } else {
    feedback.textContent = tr('Run the experiment to show its measurements.', 'Запустите эксперимент, чтобы увидеть измерения.');
  }
};
get('back').onclick = () => {
  index -= 1;
  showStep();
};
get('next').onclick = () => {
  if (index + 1 === scenario.steps.length) {
    close();
  } else {
    index += 1;
    showStep();
  }
};
window.addEventListener('pagehide', stopNarration);
