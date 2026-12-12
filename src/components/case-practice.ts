// Used by both the site and the downloadable, offline case player.
// Each experiment has its own assumptions. No inputs depend on a lab server.
type Control = { label: string; options: string[] } | { label: string; max: number };
interface Experiment {
  question: string;
  assumptions: string;
  controls: Control[];
  outcome: (inputs: number[]) => string[];
}

function experiment(id: string, ru: boolean): Experiment {
  const l = (r: string, e: string) => ru ? r : e;
  const choice = (label: string, ...options: string[]) => ({ label, options });
  switch (id) {
    case 'url': return {
      question: l('Адрес на афише уже напечатан. Можно ли изменить ссылку?', 'The poster is in print. Can its destination change?'),
      assumptions: l('В кэше ещё пять минут хранится адрес A. Организатор меняет его на Б.', 'The cache holds A for five more minutes. The organizer requests B.'),
      controls: [
        choice(l('Правка после печати', 'Editing after print'), l('Разрешена', 'Allowed'), l('Запрещена', 'Locked')),
        choice(l('При изменении', 'On edit'), l('Ждать истечения кэша', 'Wait for expiry'), l('Сбросить запись', 'Invalidate entry')),
      ],
      outcome: ([locked, invalidate]) => locked ? [
        l('Изменение отклонено. Сканирование откроет A.', 'Edit rejected. A scan opens A.'),
        l('Можно убрать сброс кэша при правке. Как вы заблокируете опасную ссылку?', 'Drop edit invalidation. How would you still block a harmful link?'),
      ] : [
        l('Новый адрес в базе — Б.', 'The database now points to B.'),
        invalidate ? l('После сброса следующий запрос прочитает Б из базы.', 'After invalidation the next request reads B from storage.')
          : l('Старая ссылка A может открываться ещё пять минут.', 'A may still open for five minutes.'),
      ],
    };
    case 'chat': return {
      question: l('Уберите очередь доставки. Когда она понадобится снова?', 'Remove the delivery queue. When would you need it back?'),
      assumptions: l('История записана. Один обработчик рассылает 1 000 уведомлений в секунду. Бюджет ответа — 1 с.', 'History is saved. One worker sends 1,000 notifications per second. The reply budget is 1 s.'),
      controls: [
        choice(l('Доставка', 'Delivery'), l('С очередью', 'Queued'), l('Без очереди', 'Direct')),
        choice(l('Получателей', 'Recipients'), '1', '1 000', '100 000'),
      ],
      outcome: ([direct, size]) => {
        const count = [1, 1000, 100000][size];
        const time = count === 1 ? l('1 мс','1 ms') : count / 1000 + l(' с',' s');
        return [
          l('Рассылка займёт ', 'Fan-out takes ') + time + '.',
          direct ? (count > 1000 ? l('Ответ не укладывается в секунду. Верните очередь или разделите работу.', 'Reply misses the deadline. Queue or partition the work.')
            : l('Ответ ждёт рассылку. При 1 000 получателей запаса уже нет.', 'Reply waits for delivery. At 1,000 there is no margin.'))
            : l('Ответ можно отправить после надёжной постановки в очередь. Доставка продолжится в фоне.', 'Acknowledge after durable enqueue. Delivery continues in the background.'),
          l('Отключённый телефон получит пропущенное из истории при подключении.', 'An offline phone catches up from history on reconnect.'),
        ];
      },
    };
    case 'video': return {
      question: l('Перенесите премьеру на час раньше. Можно начинать?', 'Move the premiere forward by one hour. Ready to start?'),
      assumptions: l('Для старта нужны 360p и 720p, прогретые узлы и первый кадр за 2 с на медленной сети. 720p готово к 19:20, прогрев к 19:40.', 'Require 360p and 720p, warm edges and a first frame within 2 s on a slow network. 720p is ready at 19:20, edges by 19:40.'),
      controls: [
        choice(l('Начало', 'Start'), '20:00', '19:00'),
        choice(l('Подготовка', 'Preparation'), l('По плану', 'As planned'), l('Начать на час раньше', 'Start one hour earlier')),
        choice(l('Первый кадр в тесте', 'Test startup'), l('2,3 с', '2.3 s'), l('1,8 с', '1.8 s')),
      ],
      outcome: ([early, ahead, fast]) => {
        const ready = !early || ahead;
        return [
          ready ? l('Обе версии готовы. Узлы прогреты.', 'Both renditions ready. Edges warm.') : l('Есть только 360p. Узлы ещё холодные.', 'Only 360p is ready. Edges are cold.'),
          fast ? l('Тест старта пройден.', 'Startup test passed.') : l('Первый кадр опоздал на 0,3 с.', 'First frame is 0.3 s late.'),
          ready && fast ? l('Можно начинать по этим трём критериям.', 'All three checks pass. Start the premiere.') : l('Отложите старт до прохождения всех проверок.', 'Hold the premiere until all checks pass.'),
        ];
      },
    };
    case 'feed': return {
      question: l('Увеличьте число популярных подписок. Как ускорить открытие?', 'Follow more popular authors. How can the feed open faster?'),
      assumptions: l('Сравните два времени. Базовая работа занимает 10 мс на каждом этапе. На автора добавляется 1 мс при подготовке или при открытии.', 'Compare two timers. Each stage takes 10 ms plus 1 ms per author, paid either in preparation or on open.'),
      controls: [
        { label: l('Популярных подписок', 'Popular subscriptions'), max: 100 },
        choice(l('Список кандидатов', 'Candidate list'), l('Собирать при открытии', 'Merge on open'), l('Подготовить заранее', 'Precompute')),
      ],
      outcome: ([n, pre]) => [
        l('Подготовка', 'Preparation') + ' · ' + (10 + (pre ? n : 0)) + l(' мс', ' ms'),
        l('Открытие', 'Opening') + ' · ' + (10 + (pre ? 0 : n)) + l(' мс', ' ms'),
        pre ? l('Обновляйте список в фоне и проверяйте права перед показом.', 'Refresh in the background and check permissions on display.')
          : l('Слияние оплачивается при каждом открытии. Попробуйте перенести его в фон.', 'Each read pays for merging. Try moving it to the background.'),
      ],
    };
    case 'ride': return {
      question: l('Лена нажала отмену в момент согласия Алексея. Кто успел первым?', 'Lena cancels just as Alex accepts. Which write wins?'),
      assumptions: l('Запись проверяет версию поездки. До посадки отмена разрешена.', 'Writes check the trip version. Cancellation is allowed before pickup.'),
      controls: [
        choice(l('События', 'Events'), l('Только согласие', 'Accept only'), l('Добавить отмену', 'Also cancel')),
        choice(l('Первая запись при конфликте', 'First conflicting write'), l('Согласие', 'Accept'), l('Отмена', 'Cancel')),
      ],
      outcome: ([cancel, first]) => !cancel ? [
        l('Поиск → назначена. Лена видит машину, Алексей занят.', 'Searching → assigned. Lena sees the car, Alex is busy.'),
      ] : first ? [
        l('Поиск → отменена. У Лены нет поездки.', 'Searching → cancelled. Lena has no trip.'),
        l('Согласие отклонено по версии. Алексей остался свободен.', 'Stale acceptance rejected. Alex stays available.'),
      ] : [
        l('Поиск → назначена. Алексей занят.', 'Searching → assigned. Alex is busy.'),
        l('Повторная проверка разрешает отмену. Назначена → отменена.', 'Recheck allows cancellation. Assigned → cancelled.'),
        l('Снимаем назначение и освобождаем машину одной записью. Оба видят отмену.', 'Unassign and release the car atomically. Both see the cancellation.'),
      ],
    };
    case 'booking': return {
      question: l('Задержите ответ на час. Когда можно снять резерв?', 'Delay the reply by an hour. When can the hold be released?'),
      assumptions: l('В 12:00 зарезервировано 120 €. Партнёр принял бронь, но ответ может задержаться. Отмена бесплатна.', '€120 held at noon. The partner accepted the booking but may reply late. Cancellation is free.'),
      controls: [
        choice(l('Ответ партнёра', 'Partner reply'), '12:01', '13:00'),
        choice(l('Действие Веры', 'Guest action'), l('Ждать', 'Wait'), l('Отменить в 12:30', 'Cancel at 12:30')),
        choice(l('Ответ на отмену', 'Cancellation reply'), l('Ещё нет', 'Pending'), l('Подтверждена в 13:05', 'Confirmed at 13:05')),
      ],
      outcome: ([late, cancel, confirmed]) => {
        const booked = l('12:01 · Бронь подтверждена, списано 120 €.', '12:01 · Booking confirmed, €120 captured.');
        return [
          late ? l('12:01 · Ответа нет. Резерв сохраняется.', '12:01 · No response. Keep the hold.') : booked,
          ...(cancel ? [late ? l('12:30 · Отмена запрошена. Резерв сохраняется.', '12:30 · Cancellation requested. Keep the hold.') : l('12:30 · Отмена запрошена. Ждём подтверждения для возврата.', '12:30 · Cancellation requested. Wait for confirmation before refunding.')] : []),
          ...(late ? [cancel ? l('13:00 · Поздний успех не отменяет запрос на отмену.', '13:00 · Late success does not override cancellation intent.') : l('13:00 · Бронь подтверждена.', '13:00 · Booking confirmed.')] : []),
          !cancel ? l('Итог · одна бронь и одно списание 120 €.', 'Result · one booking, one €120 charge.')
            : confirmed ? (late ? l('13:05 · Отмена подтверждена. Снимаем резерв 120 €.', '13:05 · Cancellation confirmed. Release €120.')
              : l('13:05 · Отмена подтверждена. Возвращаем уже списанные 120 €.', '13:05 · Cancellation confirmed. Refund the €120 already captured.'))
              : l('Проверьте статус у партнёра до возврата денег.', 'Check partner status before returning funds.'),
        ];
      },
    };
    case 'payout': return {
      question: l('Что видно в журнале вечером и следующим утром?', 'What does the ledger show tonight and tomorrow morning?'),
      assumptions: l('Заявка №17 на 80 из 100 монет. Повтор использует тот же номер.', 'Request #17 withdraws 80 of 100 coins. Retries reuse the same ID.'),
      controls: [
        choice(l('Подтверждение', 'Confirmation'), l('Вечером', 'Tonight'), l('На следующий день', 'Tomorrow')),
        choice(l('Нажатий', 'Taps'), '1', '3'),
        choice(l('Итог сверки', 'Reconciliation'), l('Успех', 'Success'), l('Банк отказал', 'Bank declined')),
      ],
      outcome: ([late, repeat, failed]) => [
        l('Вечер · №17. Доступно −80, резерв +80. Остаток 20.', 'Evening · #17. Available −80, held +80. Balance 20.'),
        ...(repeat ? [l('Два повтора вернули №17. Новых списаний нет.', 'Two retries returned #17. No new debits.')] : []),
        ...(late ? [l('На конец дня 80 в резерве. Ждём сверку.', 'At close, 80 remain held pending reconciliation.')] : []),
        (late ? l('Утро', 'Morning') : l('Вечер', 'Evening')) + (failed ? l(' · №17. Резерв −80, доступно +80. Остаток 100.', ' · #17. Held −80, available +80. Balance 100.')
          : l(' · №17. Резерв −80, выплачено +80. Остаток 20.', ' · #17. Held −80, paid +80. Balance 20.')),
      ],
    };
    default: throw new Error('Unknown case ' + id);
  }
}

export function mountPractice(root: HTMLElement, id: string, ru: boolean) {
  const {question, assumptions, controls, outcome} = experiment(id, ru);
  const element = <K extends keyof HTMLElementTagNameMap>(name: K, text = '') => {
    const node = document.createElement(name);
    node.textContent = text;
    return node;
  };
  const fields = element('div');
  const inputs = controls.map(control => {
    const label = element('label', control.label);
    fields.append(label);
    if ('options' in control) {
      const select = element('select');
      control.options.forEach((text, i) => select.add(new Option(text, String(i))));
      label.append(select);
      return select;
    }
    const slider = element('input');
    slider.type = 'range';
    slider.min = '1';
    slider.max = String(control.max);
    slider.defaultValue = '1';
    const value = element('b', '1');
    slider.oninput = () => { value.textContent = slider.value; };
    label.append(' ', value, slider);
    return slider;
  });
  const result = element('ol');
  result.setAttribute('aria-live', 'polite');
  result.setAttribute('aria-atomic', 'true');
  const render = () => {
    result.replaceChildren(...outcome(inputs.map(input => Number(input.value))).map(line => element('li', line)));
  };
  fields.oninput = render;
  const reset = element('button', ru ? 'Вернуть исходные условия' : 'Reset conditions');
  reset.type = 'button';
  reset.onclick = () => {
    for (const input of inputs) {
      input.value = input instanceof HTMLInputElement ? input.min : '0';
      if (input instanceof HTMLInputElement) input.dispatchEvent(new Event('input'));
    }
    render();
  };
  root.replaceChildren(element('strong', question), element('p', (ru ? 'Учебная модель. ' : 'Illustrative model. ') + assumptions), fields, result, reset);
  render();
}
