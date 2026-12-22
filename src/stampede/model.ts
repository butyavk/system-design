import { Clock } from './clock.ts';
import { pythonRandom } from './random.ts';
import { capacity, deadline, defaults, expiry, explain, modes, period, Traces } from './flow.ts';
import type { Config, Outcome, Sample, Series, Step, Text } from './flow.ts';

// All times in ms. A fixed local RPC cost approximates the lab's Unix sockets.
// Only key 0 expires. The other misses are unique, so only key 0 can have
// contending readers, a reusable entry, or an existing lease.
const rpc = 0.4, end = expiry + 8000, requestTimeout = 1500;
const missInterval = 20, backgroundReadMs = 100;

// One unique miss per block, before accounting for hot-key reads.
export function nearDbLimit({ rate, workers }: Pick<Config, 'rate' | 'workers'>) {
  const utilization = (rate / missInterval) * backgroundReadMs / (workers * 1000);
  return utilization >= 0.9;
}

const cumulative: number[] = [];
for (let rank = 1; rank <= 1000; rank++) cumulative.push((cumulative.at(-1) ?? 0) + 1 / rank ** 1.1);

export function* traffic(rate: number) {
  const rng = pythonRandom(27);
  let seconds = 0;
  for (let i = 0; ; i++) {
    seconds += rng.expovariate(rate);
    if (seconds >= end / 1000) return;
    const key = rng.choice(cumulative);
    // Draw even when replacing the key. Preserve the original four-app stream.
    yield { i, time: seconds * 1000, key: i % missInterval === Math.floor(i / missInterval) % 4 ? 1000 + i : key };
  }
}

type Reply = (outcome: Outcome, shared?: boolean) => void;
type Mark = (type: Step, data?: {busy: number; queue: number}) => void;

export function simulate(config: Config = defaults) {
  const { rate, servers, workers, db, mode } = config;
  const lease = mode === 'lease' || mode === 'swr';
  const clock = new Clock();
  const traces = new Traces();
  const samples: Sample[] = [];
  const late: number[] = [], latencies: number[] = [];
  const pending = Array<number>(servers).fill(0);
  const active = new Map<number, Reply[]>();
  const queue: (() => void)[] = [];
  const counts: Series = { attempts: 0, errors: 0, timeouts: 0, reuse: 0, rejected: 0, hot_done: 0,
    hot_errors: 0, hot_p99: 0, stale: 0, queue: 0 };
  let busy = 0, sent = 0, back = 0, attempts = 0, done = 0, commands = 0;
  let ready = true, leaseUntil = 0;
  clock.after(expiry, () => { ready = false; });

  function cache(delay: number, callback: () => void) {
    clock.after(delay + rpc, () => { commands++; callback(); });
  }

  function load(hot: boolean, token: number, mark: Mark, reply: Reply) {
    let waiting = true;
    function finish(status: Outcome) {
      if (!token) return reply(status);
      cache(0, () => {
        if (hot && leaseUntil === token) leaseUntil = 0;
        reply(status);
      });
    }
    mark('query');
    clock.after(hot ? deadline : 250, () => {
      if (!waiting) return;
      waiting = false;
      finish('timeout');
    });
    clock.after(rpc, () => {
      attempts++;
      if (hot) counts.attempts++;
      const full = queue.length === capacity;
      mark(full ? 'refused' : 'admitted', {busy, queue: queue.length});
      if (full) {
        counts.rejected++;
        waiting = false;
        return finish('db_reject');
      }
      function work() {
        busy++;
        mark('working');
        clock.after(hot ? db : backgroundReadMs, () => {
          busy--;
          done++;
          if (hot) counts.hot_done++;
          mark('done');
          queue.shift()?.();
          // The DB does not cancel work when the app closes its socket.
          if (!waiting) return late.push(clock.now);
          waiting = false;
          cache(0, () => {
            if (!token || !hot || (token === leaseUntil && clock.now < token)) {
              if (hot) ready = true;
              mark('filled');
            }
            finish('received');
          });
        });
      }
      if (busy < workers) work();
      else {
        queue.push(work);
        counts.queue = Math.max(counts.queue, queue.length);
      }
    });
  }

  function refresh(hot: boolean, stale: boolean, mark: Mark, reply: Reply) {
    if (!lease) return load(hot, 0, mark, reply);
    const until = clock.now + (hot ? deadline : 250);
    let waited = false;
    function acquire() {
      cache(0, () => {
        // An atomic version check rejects an add racing with a fresh fill.
        if (!hot || (!ready && clock.now >= leaseUntil)) {
          const token = clock.now + 1500;
          if (hot) leaseUntil = token;
          mark('lease');
          return load(hot, token, mark, reply);
        }
        if (stale) return reply('received');
        if (clock.now >= until) return reply('timeout');
        if (!waited) mark('wait');
        waited = true;
        cache(10, () => {
          if (!ready) return acquire();
          mark('shared');
          reply('received', true);
        });
      });
    }
    acquire();
  }

  function read(i: number, key: number) {
    const app = i % servers, hot = key === 0, start = clock.now;
    const trace = traces.start(i, key, app + 1, start);
    const mark: Mark = (step, data) => trace?.add(clock.now, step, data);
    sent++;
    pending[app]++;
    let complete = false;
    const respond: Reply = (status, shared) => {
      if (complete) return;
      complete = true;
      back++;
      pending[app]--;
      // A fast rejection cannot improve p99. Keep actual times in the trace.
      if (hot && start >= expiry) latencies.push(status === 'received' ? clock.now - start : requestTimeout);
      if (shared) counts.reuse++;
      if (status !== 'received') {
        if (hot) counts.hot_errors++;
        else {
          counts.errors++;
          if (status === 'timeout') counts.timeouts++;
        }
      }
      trace?.end(clock.now, status);
    };
    cache(0, () => {
      if (hot ? ready : key < 1000) {
        mark('hit');
        return respond('received');
      }
      const stale = hot && mode === 'swr' && clock.now < expiry + 3000;
      const local = hot && (mode === 'single' || stale);
      mark(stale ? 'stale' : 'miss');
      if (stale) {
        counts.stale++;
        respond('received');
      } else clock.after(requestTimeout - rpc, () => respond('timeout'));

      const job = local && active.get(app);
      if (job) {
        if (!stale) {
          mark('join');
          job.push(respond);
        }
        return;
      }
      const readers = stale ? [] : [respond];
      if (local) active.set(app, readers);
      refresh(hot, stale, mark, (status, shared) => {
        if (local) active.delete(app);
        for (const reader of readers) reader(status, shared);
      });
    });
  }

  function sample() {
    const previous = samples.at(-1)?.series;
    const waiting = queue.length;
    const dbState = waiting === capacity ? 'bad' : waiting || busy === workers ? 'warn' : 'ok';
    const users = counts.errors > (previous?.errors ?? 0) || counts.hot_errors > (previous?.hot_errors ?? 0) ? 'bad' : 'ok';
    const cacheState = ready ? 'ok' : 'warn';
    if (latencies.length) {
      latencies.sort((a, b) => a - b);
      counts.hot_p99 = Math.round(latencies[Math.ceil(latencies.length * .99) - 1] * 10) / 10;
    }
    samples.push({
      t: clock.now, series: {...counts, queue: waiting},
      nodes: {
        users: {pending: sent - back, state: users}, api: { state: waiting ? 'warn' : 'ok' },
        ...Object.fromEntries(pending.map((n, i) => ['api-' + (i + 1), {state: n ? 'ok' : 'idle'}])),
        cache: {hot_ready: +ready, hot_lease: +(leaseUntil > clock.now), state: cacheState},
        db: {busy, queue: waiting, state: dbState},
      },
      edges: {
        traffic: {out: sent, back, state: users},
        'cache-ops': {out: commands, back: commands, state: cacheState},
        'db-reads': {out: attempts, back: done + counts.rejected,
          state: counts.rejected > (previous?.rejected ?? 0) ? 'bad' : dbState},
      },
    });
    clock.after(period, sample);
  }

  let total = 0;
  for (const {i, time, key} of traffic(rate)) {
    total++;
    clock.after(time, () => read(i, key));
  }
  sample();
  // Like the panel, stop observing after the last shopper gets a response.
  while (back < total || samples.at(-1)!.t < end || samples.at(-1)!.t < clock.now) clock.step();
  const requests = traces.requests.sort((a, b) => a.rank - b.rank || +a.id - +b.id);
  requests.forEach((r, i) => { r.rank = i; });
  return {
    id: mode, role: 'other', source: 'model', label: modes[mode],
    config: {...config, queue: capacity, hot_query_ms: db, hot_deadline_ms: deadline,
      item_deadline_ms: 250, single: mode === 'single', lease, swr: mode === 'swr'},
    duration: clock.now, trigger: {t: expiry, label: ['The hot copy expires', 'Горячая копия устарела'] as Text},
    samples, requests, causes: explain(samples, late, config), totals: counts,
  };
}
