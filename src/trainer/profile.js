// Independent of progress and its portable JSON. Never infer facts from a company name.
const profileKey = 'system-design-map-company-v1';
const profileFields = {
  company: ['Компания или псевдоним', 'Company or alias'],
  product: ['Продукт', 'Product'],
  role: ['Роль', 'Role'],
  format: ['Формат интервью', 'Interview format'],
  stack: ['Стек', 'Stack'],
  scale: ['Масштаб и ограничения', 'Scale and constraints'],
};
function readProfile(raw) {
  const values = { active: raw?.active === true };
  for (const key of Object.keys(profileFields)) {
    if (typeof raw?.[key] === 'string' && raw[key].trim())
      values[key] = raw[key].trim().slice(0, 160);
  }
  if (Object.keys(values).length === 1) values.active = false;
  return values;
}
let profile = readProfile(),
  profileTemporary = false;
try {
  profile = readProfile(JSON.parse(localStorage.getItem(profileKey)));
} catch {
  profileTemporary = true;
}

function preferences() {
  const signals = profile.active
    ? [
        profile.product,
        profile.role,
        profile.stack,
        profile.format,
        profile.scale,
      ].join(' ')
    : '';
  const matches = [
    [/video|streaming|видео|стрим|cdn/i, 'video', 'cdn'],
    [/chat|messag|чат|мессендж|сообщен/i, 'chat', 'queues'],
    [/feed|social|лент|соцсет/i, 'feed', 'queues'],
    [/payout|payment|плат[её]ж|кошел|выплат/i, 'payout', 'micro'],
    [/booking|ticket|бронир|билет/i, 'booking', 'resilience'],
    [/taxi|ride|такси|поездк/i, 'ride', 'sharding'],
    [/shorten|ссылк|rate limit|лимит/i, 'url', 'ratelimit'],
    [/kafka|event stream|кафк|поток событий/i, 'ride', 'streams'],
    [/redis|cache|к[эе]ш/i, 'url', 'cache-strat'],
    [/replica|реплик/i, 'url', 'replication'],
    [/queue|очеред|rabbitmq/i, 'chat', 'queues'],
  ].filter(([pattern]) => pattern.test(signals));
  return { design: matches[0]?.[1], steps: new Set(matches.map((m) => m[2])) };
}
function suggestedDesign() {
  const id = preferences().design;
  return designs.find((d) => d.id === id) ?? designs[0];
}
function profileForm() {
  return `<details class="card"><summary>${t('Подготовка под компанию', 'Company practice')} · ${profile.active ? t('включена', 'on') : t('по желанию', 'optional')}</summary>
    <p>${t('Заполни только известные условия. Используй псевдоним и общие цифры. Профиль хранится в этом браузере отдельно от экспорта прогресса.', 'Use known constraints only. Use an alias and approximate figures. The profile stays in this browser, outside progress exports.')}</p>
    <div class="tiles">${Object.entries(profileFields)
      .map(
        ([key, label]) =>
          `<label class="field">${t(...label)}<input data-profile="${key}" maxlength="160" autocomplete="off" value="${esc(profile[key] ?? '')}"></label>`,
      )
      .join('')}</div>
    <div class="row">${button('profile-apply', t('Применить', 'Apply'), 'primary')}${button('profile-off', t('Общий режим', 'General mode'))}${button('profile-clear', t('Удалить профиль', 'Delete profile'))}</div></details>
    ${profileTemporary ? `<p role="status">${t('Хранилище недоступно. Изменения действуют только в этом окне.', 'Storage unavailable. Changes apply only in this window.')}</p>` : ''}`;
}
function updateProfile(action) {
  const values = Object.fromEntries(
    [...view.querySelectorAll('[data-profile]')].map((input) => [
      input.dataset.profile,
      input.value,
    ]),
  );
  profile =
    action === 'profile-clear'
      ? readProfile()
      : readProfile({ ...values, active: action === 'profile-apply' });
  try {
    if (action === 'profile-clear') localStorage.removeItem(profileKey);
    else localStorage.setItem(profileKey, JSON.stringify(profile));
    profileTemporary = false;
  } catch {
    profileTemporary = true;
  }
  if (!interview) interviewChoice = undefined;
  // Preserve an exercise already underway.
  if (
    !run.stage &&
    !run.index &&
    !run.feedback &&
    !Object.keys(run.solved).length
  ) {
    design = suggestedDesign();
    startDrill();
  }
  render();
}
function profileNote(question = true) {
  if (!profile.active) return '';
  const facts = Object.entries(profileFields)
    .filter(([k]) => profile[k])
    .map(([k, label]) => t(...label) + ' · ' + esc(profile[k]))
    .join(' / ');
  if (!question) return `<p class="dim">${facts}</p>`;
  return `<p class="dim">${facts}</p><p>${t('Какое из этих условий изменит решение? Объясни компромисс.', 'Which constraint changes your design? Explain the trade-off.')}</p>`;
}
function shareChoice() {
  return profile.active
    ? `<div>${profileNote(false)}<label><input type="checkbox" data-share-profile> ${t('Передать Claude все поля профиля только для этой оценки', 'Include all profile fields with this Claude review only')}</label></div>`
    : '';
}
function gradingContext() {
  if (!profile.active || !view.querySelector('[data-share-profile]:checked'))
    return {};
  const { active, ...context } = profile;
  return { context };
}
function labList(field, id) {
  const labs = Object.entries(labLinks).filter(([, lab]) => lab[field] === id);
  if (!labs.length) return '';
  return `<details><summary>${t('Опыты', 'Experiments')} · ${labs.length}</summary>${labs.map(([slug, lab]) => `<div>${anchor('labs/' + slug + '/#quick', local(lab))}</div>`).join('')}</details>`;
}
