import assert from 'node:assert/strict';
import test from 'node:test';
import recording from '../labs/cache-stampede/flow/flow.json' with {type: 'json'};
import { defaults, modelData, period, primaryCause } from '../src/stampede/flow.ts';
import { nearDbLimit, simulate } from '../src/stampede/model.ts';
import { pythonRandom } from '../src/stampede/random.ts';

test('background DB load warns from 90% of worker capacity', () => {
  assert.equal(nearDbLimit(defaults), false);
  for (const rate of [500, 719]) assert.equal(nearDbLimit({rate, workers: 4}), false);
  for (const rate of [720, 800]) assert.equal(nearDbLimit({rate, workers: 4}), true);
  assert.equal(nearDbLimit({rate: 800, workers: 8}), false);
});

test('CPython integer seed, including multiple words and sign', () => {
  for (const [seed, values] of [
    [27, [0.6484972199788831, 0.7013695409686748, 0.9570470026580679, 0.19640310908816028]],
    [-4534925295234864586n, [0.6852529072670349, 0.17206931474465648, 0.9299502004993752, 0.057252932228700315]],
  ]) {
    const rng = pythonRandom(seed);
    assert.deepEqual(values.map(() => rng.random()), values);
  }
});

// Samples are asynchronous snapshots, not time buckets. Allow one 75 ms
// sample plus 10 ms scheduler drift on either side, in both directions.
// An enqueue/dequeue can move the instantaneous queue depth by one slot.
// No value slack on cumulative counters, even at the sharp reuse burst.
function checkCurves(actual, reference) {
  for (const {t, series} of actual) {
    const window = reference.filter(s => Math.abs(s.t - t) <= period + 10);
    for (const key of Object.keys(recording.runs[0].samples[0].series)) {
      const values = window.map(s => s.series[key]);
      const slack = key === 'queue' ? 1 : 0;
      assert(series[key] >= Math.min(...values) - slack && series[key] <= Math.max(...values) + slack,
        `${key} at ${t} ms: ${series[key]} outside ${values}`);
    }
  }
}

for (const [mode, expected] of Object.entries({
  naive: {attempts: 49, errors: 55, timeouts: 27, rejected: 63, hot_done: 14, reuse: 0, queue: 12},
  lease: {attempts: 1, errors: 0, timeouts: 0, rejected: 0, hot_done: 1, reuse: 48, queue: 0},
})) {
  test(mode + ' matches the recording, including request IDs and outcomes', () => {
    const recorded = recording.runs.find(run => run.id === mode);
    const run = simulate({...defaults, mode});
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(recorded.totals[key] ?? recorded.samples.at(-1).series[key], value, key);
      assert.equal(run.totals[key], value, key);
    }
    assert.equal(run.samples.at(-1).edges.traffic.out, recorded.samples.at(-1).edges.traffic.out);
    const outcomes = r => Object.fromEntries(r.requests.map(q => [q.id, q.outcome]));
    assert.deepEqual(outcomes(run), outcomes(recorded));
    checkCurves(recorded.samples, run.samples);
    checkCurves(run.samples, recorded.samples);
  });
}

test('fast failures count as the full request timeout in hot p99, not in traces', () => {
  const config = {...defaults, rate: 1000, db: 300};
  const naive = simulate(config);
  const lease = simulate({...config, mode: 'lease'});
  assert.equal(naive.totals.hot_errors, 86);
  assert.equal(naive.totals.hot_p99, 1500);
  assert.equal(naive.samples.at(-1).series.hot_p99, 1500);
  assert(naive.requests.some(r => r.events.at(-1).type === 'db_reject' &&
    r.events.at(-1).t - r.events[0].t < 2));
  assert.equal(lease.totals.hot_errors, 1);
  assert.equal(lease.totals.hot_p99, 572.8);
});

test('the summary prioritizes the largest failure count, independent of timeline order', () => {
  const lease = simulate({...defaults, rate: 800, mode: 'lease'});
  assert.equal(lease.totals.rejected, 3);
  assert.equal(lease.totals.timeouts, 231);
  assert.equal(primaryCause(lease.causes, lease.totals).id, 'timeouts');
  const naive = simulate();
  assert.equal(primaryCause([...naive.causes].reverse(), naive.totals).id, 'full');
});

test('fixed traffic, per-server coalescing and bounded stale window', () => {
  const run = patch => simulate({...defaults, ...patch});
  const one = run({mode: 'single', servers: 1}), many = run({mode: 'single', servers: 32});
  assert.equal(one.totals.attempts, 1);
  assert.equal(one.totals.errors, 0);
  assert(many.totals.errors > 0);
  assert.deepEqual(one.requests.map(r => r.id).sort(), many.requests.map(r => r.id).sort());
  assert.equal(one.samples.at(-1).edges['db-reads'].out - one.totals.attempts,
    many.samples.at(-1).edges['db-reads'].out - many.totals.attempts);
  const swr = run({mode: 'swr'}), lease = run({mode: 'lease'});
  assert.equal(swr.totals.stale, 49);
  assert(swr.totals.hot_p99 < lease.totals.hot_p99);
  for (const mode of ['lease', 'swr']) {
    const slow = run({mode, db: 1300});
    assert.equal(slow.totals.reuse, 0);
    assert(slow.totals.hot_errors > 0);
    assert.equal(slow.samples.at(-1).nodes.cache.hot_ready, 0);
  }
});

test('extreme settings produce complete, bounded flows without changing the recording', () => {
  for (const mode of ['naive', 'single', 'lease', 'swr']) {
    const run = simulate({rate: 1000, db: 3000, servers: 32, workers: 1, mode});
    const data = modelData(recording, run);
    assert.equal(data.topology.nodes.filter(n => n.group).length, 32);
    assert.equal(recording.topology.nodes.filter(n => n.group).length, 4);
    assert.equal(run.samples.at(-1).nodes.users.pending, 0);
    run.samples.forEach((s, i) => {
      assert.equal(s.t, i * period);
      assert(s.nodes.db.busy <= 1 && s.nodes.db.queue <= 12);
    });
    for (const r of run.requests) {
      assert(r.events.at(-1).end);
      assert.equal(r.events.filter(e => e.end).length, 1);
      assert(r.events.every((e, i) => data.vocab[e.type] && (!i || e.t >= r.events[i - 1].t)));
    }
  }
});
