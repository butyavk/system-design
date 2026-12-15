import { mountPanelFlow } from './panel.js';

const lang = document.documentElement.lang;
const ru = lang === 'ru';
const link = document.querySelector('[data-trace-link]');
link.href = `./trace?lang=${lang}`;
link.textContent = ru ? 'Путь запроса' : 'Trace';

const details = document.createElement('details');
details.style.width = 'min(100% - 24px, 1080px)';
details.style.margin = '0 auto 12px';
const summary = document.createElement('summary');
summary.style.cursor = 'pointer';
summary.textContent = ru ? 'Путь запроса для этого шага' : 'Trace for this step';
const root = document.createElement('div');
root.setAttribute('aria-label', link.textContent);
details.append(summary, root);
document.querySelector('main').before(details);
details.addEventListener('toggle', function mount() {
  if (!details.open) return;
  details.removeEventListener('toggle', mount);
  mountPanelFlow(root);
});
