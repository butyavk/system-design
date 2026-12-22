export type Text = [string, string];
export const modes = {
  naive: ['Unprotected', 'Без защиты'],
  single: ['Single-flight', 'Single-flight'],
  lease: ['Lease', 'Аренда'],
  swr: ['Stale-while-revalidate', 'Устаревшая копия (SWR)'],
} satisfies Record<string, Text>;
export type Config = { rate: number; db: number; servers: number; workers: number; mode: keyof typeof modes };
export const defaults: Config = { rate: 300, db: 900, servers: 4, workers: 4, mode: 'naive' };
export const expiry = 10000, deadline = 1250, period = 75, capacity = 12;
export const extraMetrics = [
  { key: 'hot_errors', label: ['Hot-key errors', 'Ошибки по горячему ключу'], better: 'lower', chart: true },
  { key: 'hot_p99', label: ['Hot-key p99 (ms)', 'p99 горячего ключа (мс)'], better: 'lower', chart: true },
  { key: 'stale', label: ['Stale responses', 'Устаревшие ответы'], better: 'none', chart: false },
];
const routes = {
  send: ['users', 'api'], lookup: ['api', 'cache'], hit: ['cache', 'api'], miss: ['cache', 'api'],
  lease: ['cache', 'api'], wait: ['api', 'cache'], shared: ['cache', 'api'], query: ['api', 'db'],
  admitted: ['db'], refused: ['db', 'api'], working: ['db'], done: ['db', 'api'], filled: ['api', 'cache'],
  db_reject: ['api', 'users'], timeout: ['api', 'users'], received: ['api', 'users'],
  stale: ['cache', 'api'], join: ['api'],
};
export type Step = keyof typeof routes;
type Event = { type: Step; t: number; at: string; to?: string; via: string; end?: boolean; data?: {busy: number; queue: number} };
export type Outcome = 'received' | 'db_reject' | 'timeout';
const result: Record<Outcome, Text> = { received: ['Response', 'Ответ'], db_reject: ['Error', 'Ошибка'], timeout: ['Timed out', 'Тайм-аут'] };

export class Traces {
  private slots = new Map<string, number>();
  requests: {id: string; pair: string; label: Text; outcome: string; summary: Text; events: Event[]; rank: number}[] = [];

  // Same bounded selection as FlowRun.trace, based on scheduled send time.
  start(index: number, key: number, app: number, sent: number) {
    const hot = key === 0;
    const band = Math.floor((sent - expiry) / 1000);
    const limit = band === -1 ? 1 : band === 0 ? (hot ? 20 : key >= 1000 ? 15 : 0) : band === 1 && hot ? 2 : 0;
    if (!limit) return;
    const slot = band + '-' + hot;
    const count = this.slots.get(slot) || 0;
    if (count >= limit) return;
    this.slots.set(slot, count + 1);
    const events: Event[] = [];
    const add = (time: number, type: Step, data?: Event['data']) => {
      if (events.at(-1)?.end) return;
      const [at, to] = routes[type];
      events.push({ t: Math.round(time), type, at, via: 'api-' + app, ...(to && {to}), ...(data && {data}) });
    };
    add(sent, 'send');
    add(sent, 'lookup');
    return {
      add,
      end: (time: number, status: Outcome) => {
        add(time, status);
        events.at(-1)!.end = true;
        const ms = Math.round(time - sent);
        const id = String(index);
        const rank = status === 'timeout' ? 0 : status === 'db_reject' ? 1
          : events.some(e => e.type === 'lease' || e.type === 'stale' || e.type === 'query') ? 2
          : events.some(e => e.type === 'wait' || e.type === 'join') ? 3 : 4;
        this.requests.push({
          id, pair: id, events, rank,
          outcome: status === 'received' ? 'ok' : status === 'timeout' ? 'timeout' : 'error',
          label: hot ? [`Phone · App ${app}`, `Смартфон · прил. ${app}`] : [`Other item · App ${app}`, `Другой товар · прил. ${app}`],
          summary: [`${result[status][0]} · ${ms} ms`, `${result[status][1]} · ${ms} мс`],
        });
      },
    };
  }
}

export type Series = { attempts: number; queue: number; errors: number; timeouts: number; reuse: number;
  rejected: number; hot_done: number; hot_errors: number; stale: number; hot_p99: number };
export type Sample = { t: number; series: Series; nodes: Record<string, Record<string, number | string>>;
  edges: Record<string, { out: number; back: number; state: string }> };
type Cause = { id: string; node: string; from: number; to: number; tone: string; title: Text; text: Text };

// Rank failures by affected reads for the summary only. Keep the timeline
// intact and use its context (e.g. shared fill) if there were no errors.
export function primaryCause(causes: Cause[], totals: Series) {
  const affected: Record<string, number> = {
    full: totals.rejected,
    timeouts: totals.timeouts,
    deadline: totals.hot_errors,
    'hot-errors': totals.hot_errors,
  };
  return causes.reduce<Cause | undefined>((best, cause) =>
    !best || (affected[cause.id] ?? 0) > (affected[best.id] ?? 0) ? cause : best, undefined);
}

export function explain(samples: Sample[], late: number[], config: Config) {
  const causes: Cause[] = [];
  function window(id: string, node: string, tone: string, title: Text, text: Text,
                  test: (s: Sample, prev: Series) => boolean) {
    const hits = samples.filter((s, i) => i && test(s, samples[i - 1].series));
    if (!hits.length) return;
    causes.push({id, node, tone, title, text, from: hits[0].t - period, to: hits.at(-1)!.t});
  }
  if (config.db >= deadline && samples.at(-1)!.series.hot_errors) {
    window('deadline', 'cache', 'bad', ['The copy stays expired', 'Копия осталась просроченной'],
      ['A hot read takes at least the entire 1250 ms loader budget. Even a completed read arrives too late to refill the cache.',
       'Чтение занимает весь лимит загрузчика в 1250 мс или дольше. Даже если база успеет закончить работу, приложение уже не запишет ответ в кэш.'],
      (s, p) => s.series.hot_errors > p.hot_errors);
  }
  window('full', 'db', 'bad', ['DB queue full', 'Очередь БД полна'],
    ['With no waiting slots left, the database refused new reads.', 'Свободных мест в очереди не осталось. База отклоняла новые запросы.'],
    (s, p) => s.series.rejected > p.rejected);
  window('timeouts', 'users', 'bad', ['Other items time out', 'Тайм-ауты по другим товарам'],
    ['Other reads exceeded their 250 ms deadline.', 'Запросы других товаров не уложились в 250 мс.'],
    (s, p) => s.series.timeouts > p.timeouts);
  window('hot-errors', 'users', 'bad', ['Hot-key requests fail', 'Ошибки по горячему ключу'],
    ['Some hot reads hit a deadline or a full queue.', 'Часть запросов горячего ключа не уложилась в срок или попала в полную очередь.'],
    (s, p) => s.series.hot_errors > p.hot_errors);
  window('duplicate', 'db', 'warn', ['Duplicate work', 'Повторная работа'],
    ['Several hot reads reached the database before the first one finished.', 'До конца первого чтения в базу пришли другие запросы того же ключа.'],
    s => s.series.attempts > 1 && !s.series.hot_done);
  window('stale', 'cache', 'good', ['Background refresh', 'Фоновое обновление'],
    ['Readers got the old copy during refresh.', 'Во время обновления читатели получали старую копию.'],
    (s, p) => s.series.stale > p.stale);
  window('reuse', 'cache', 'good', ['Shared fill', 'Общая копия'],
    ['Waiting readers used the new copy without querying the database.', 'Дождавшиеся обновления читатели обошлись без запроса в базу.'],
    (s, p) => s.series.reuse > p.reuse);
  if (late.length) causes.push({id: 'late', node: 'db', tone: 'warn', from: Math.floor(late[0]),
    to: Math.min(samples.at(-1)!.t, Math.ceil(late.at(-1)!) + 1000),
    title: ['Late completion', 'Поздний ответ'],
    text: ['A worker finished after the app stopped waiting.', 'Воркер закончил чтение, когда приложение уже перестало ждать.']});
  return causes.filter(c => c.id !== 'hot-errors' || config.db < deadline);
}

// Reuse the lab's captions and layout without mutating the recorded player.
export type Recording = {
  vocab: Record<string, {text: Text}>;
  runs: {id: string; label: Text; totals: Record<string, number>}[];
  metrics: {key: string; label: Text}[];
  topology: {nodes: {id: string; group?: string; label: Text; gauges: {key: string; max?: number}[]}[]};
};
export function modelData(base: Recording, run: ReturnType<typeof import('./model.ts').simulate>) {
  const { servers, workers } = run.config;
  const topology = structuredClone(base.topology);
  topology.nodes = topology.nodes.filter(n => !n.group);
  const template = base.topology.nodes.find(n => n.group === 'api')!;
  for (let i = 1; i <= servers; i++) {
    topology.nodes.push({...template, id: 'api-' + i, label: ['App ' + i, 'Прил. ' + i]});
  }
  topology.nodes.find(n => n.id === 'db')!.gauges.find(g => g.key === 'busy')!.max = workers;
  return { schema: 1, source: 'model', slug: 'cache-stampede-model', topology,
    metrics: [...base.metrics.filter(m => !extraMetrics.some(x => x.key === m.key)), ...extraMetrics], runs: [run], questions: [], compare: [], story: [],
    vocab: { ...base.vocab,
      stale: {text: ['The cache still has a stale copy. The app can reply immediately.', 'Старая копия ещё доступна. Приложение может ответить сразу.']},
      join: {text: ['A read on this server is already loading the key. This request joins it.', 'Этот сервер уже загружает ключ. Запрос ждёт тот же результат.']},
      wait: {text: ['Another request holds the lease. This request waits.', 'Аренду получил другой запрос. Этот запрос ждёт.']},
      timeout: {text: ['The request ran out of time. Any admitted work continues.', 'Время ожидания вышло. База продолжит уже принятую работу.'], tone: 'bad'},
    },
  };
}
