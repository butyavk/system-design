#!/usr/bin/env node
// Validates every labs/<slug>/flow/flow.json against labs/guide/flow/SPEC.md
// and checks that public/lab-flow/<slug>.json is an identical copy.
// Usage: node scripts/check-flows.mjs [file.json ...]
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const KINDS = new Set('clients gateway service cache database queue broker worker cdn dns store device provider ledger'.split(' '));
const OUTCOMES = new Set('ok error timeout dropped duplicate stale late'.split(' '));
const TONES = new Set(['bad', 'warn', 'good']);
const STATES = new Set(['ok', 'warn', 'bad', 'idle']);
const ROLES = new Set(['before', 'after', 'other']);
const OPS = { '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '<': (a, b) => a < b, '==': (a, b) => a === b };
const MAX_BYTES = 600 * 1024;
const BEAT_KEYS = new Set(['id', 't', 'en', 'ru', 'revealedBy']);
const PLACEHOLDER = /(?<![\p{L}\p{N}])(?:sample|пример|todo|lorem)(?![\p{L}\p{N}])/iu;

// A nondecreasing counter ending at the checked total can prove the result early.
// A rate, a temporary queue or an initial zero cannot prove a final outcome.
function revealedBy(slug, r, q) {
  const k = q.check;
  const samples = r.samples || [];
  const before = samples.filter(s => s.t < q.t);
  if (k.run !== r.id || !before.length) return;
  if (['>', '>=', '=='].includes(k.op) && r.totals[k.metric] > 0) {
    for (const source of ['series', ...Object.keys(samples[0].nodes || {})]) {
      const values = samples.map(s => (source === 'series' ? s.series : s.nodes?.[source])?.[k.metric]);
      if (values.at(-1) !== r.totals[k.metric] ||
          !values.every((v, i) => Number.isFinite(v) && (!i || v >= values[i - 1]))) continue;
      const i = values.findIndex(v => v > 0 && OPS[k.op](v, k.value));
      if (i >= 0 && samples[i].t < q.t) return `${source}.${k.metric} = ${values[i]} at ${samples[i].t} ms`;
    }
  }
  // These predictions are decided by a different reading or by the first
  // incident, even when the teaching check requires several incidents.
  const evidence = {
    'consistent-hashing/sparse-share': s => Object.values(s.nodes || {}).some(n => n.keys >= k.value),
    'consistent-hashing/hot-load': s => s.series?.busiest > 100,
    'dual-write-outbox/after-the-commit': s => s.series?.lost > 0,
    'dual-write-outbox/broker-down': s => s.nodes?.broker?.refused > 0 && s.series?.backlog > 0,
    'dual-write-outbox/relay-restart': s => s.nodes?.relay?.republished > 0,
    'news-feed-fan-out/replica-rebuild': s => s.nodes?.replica?.entries > 0,
    'replication-lag/quick-reload': s => s.nodes?.clients?.stale > 0,
    'replication-lag/back-in-time': s => s.t >= r.trigger?.t && s.nodes?.['replica-a']?.applied > s.nodes?.['replica-b']?.applied,
    'replication-lag/replica-stuck': s => s.nodes?.app?.waiting > 0,
    'replication-lag/fix-cost': s => s.nodes?.clients?.errors > 0,
    'retry-storm/queue-after-stall': s => s.t >= r.trigger?.t && s.series?.queue >= k.value,
  }[`${slug}/${q.id}`];
  const sample = evidence && before.find(evidence);
  if (sample) return `deciding reading at ${sample.t} ms`;
}

const files = process.argv.slice(2).length ? process.argv.slice(2) :
  readdirSync(join(root, 'labs')).map(s => join(root, 'labs', s, 'flow', 'flow.json')).filter(existsSync);

let failures = 0;
for (const file of files) {
  const errors = check(file);
  if (errors.length) {
    failures++;
    console.error(`FAIL ${file}`);
    for (const e of errors.slice(0, 40)) console.error('  - ' + e);
    if (errors.length > 40) console.error(`  … ${errors.length - 40} more`);
  } else console.log(`PASS ${file}`);
}
if (!files.length) console.log('No flow recordings yet.');
process.exit(failures ? 1 : 0);

function check(file) {
  const errors = [];
  const err = m => { if (!errors.includes(m)) errors.push(m); };
  const raw = readFileSync(file);
  let d;
  try { d = JSON.parse(raw); } catch (e) { return ['invalid JSON: ' + e.message]; }
  const firstPair = d.compare?.[0];
  const first = firstPair && Object.fromEntries(['before', 'after'].map(role => [
    role, d.runs?.find(r => r.id === firstPair[role])?.totals,
  ]));
  if (raw.length > MAX_BYTES) err(`${raw.length} bytes, budget ${MAX_BYTES}`);
  const pair = (v, where) => {
    if (!Array.isArray(v) || v.length !== 2 || v.some(s => typeof s !== 'string' || !s.trim())) err(`${where}: needs ["English", "Русский"]`);
    else if (!/[А-Яа-яЁё]/.test(v[1]) && /[A-Za-z]{3}/.test(v[1].replace(/\{[^}]*\}/g, ''))) err(`${where}: Russian text looks untranslated`);
  };
  if (d.schema !== 1) err('schema must be 1');
  const slug = file.match(/labs\/([^/]+)\/flow\/flow\.json$/)?.[1];
  if (slug && d.slug !== slug) err(`slug ${d.slug} does not match folder ${slug}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.recorded || '')) err('recorded must be YYYY-MM-DD');

  // Topology
  const nodes = new Map(), edges = new Map();
  for (const [i, n] of (d.topology?.nodes || []).entries()) {
    const w = `node ${n.id ?? i}`;
    if (!/^[a-z0-9-]+$/.test(n.id || '')) err(`${w}: bad id`);
    if (['before', 'after'].includes(n.id)) err(`${w}: id is reserved for placeholders`);
    if (nodes.has(n.id)) err(`${w}: duplicate`);
    nodes.set(n.id, n);
    if (!KINDS.has(n.kind)) err(`${w}: unknown kind ${n.kind}`);
    pair(n.label, `${w}.label`);
    if (!Number.isInteger(n.col) || n.col < 0 || n.col > 3 || !Number.isInteger(n.row) || n.row < 0) err(`${w}: col 0-3 and row >= 0 required`);
    for (const g of n.gauges || []) {
      pair(g.label, `${w}.gauge ${g.key}.label`);
      if (!['slots', 'bar', 'number'].includes(g.style)) err(`${w}.gauge ${g.key}: style`);
      if (g.style !== 'number' && !(g.max > 0)) err(`${w}.gauge ${g.key}: max required`);
    }
  }
  if (nodes.size < 2) err('topology needs at least two nodes');
  const groups = d.topology?.groups || {};
  for (const [g, label] of Object.entries(groups)) pair(label, `group ${g}`);
  const cells = new Set();
  for (const n of nodes.values()) {
    const c = `${n.col},${n.row}`;
    if (cells.has(c) && !n.group) err(`node ${n.id}: grid cell ${c} already used`);
    cells.add(c);
  }
  for (const e of d.topology?.edges || []) {
    if (edges.has(e.id)) err(`edge ${e.id}: duplicate`);
    edges.set(e.id, e);
    if (!nodes.has(e.from) || !nodes.has(e.to)) err(`edge ${e.id}: unknown endpoint`);
    if (e.label) pair(e.label, `edge ${e.id}.label`);
  }
  const linked = (a, b) => [...edges.values()].some(e => (e.from === a && e.to === b) || (e.from === b && e.to === a));

  // Vocabulary and metrics
  const vocab = d.vocab || {};
  for (const [k, v] of Object.entries(vocab)) {
    pair(v.text, `vocab.${k}`);
    if (v.tone && !TONES.has(v.tone)) err(`vocab.${k}: tone`);
  }
  const metrics = new Map((d.metrics || []).map(m => [m.key, m]));
  for (const m of metrics.values()) {
    pair(m.label, `metric ${m.key}.label`);
    if (!['lower', 'higher', 'none'].includes(m.better)) err(`metric ${m.key}: better must be lower|higher|none`);
  }
  if (!metrics.size) err('metrics are empty');

  // Runs
  const runs = new Map();
  for (const r of d.runs || []) {
    const w = `run ${r.id}`;
    if (runs.has(r.id)) err(`${w}: duplicate`);
    runs.set(r.id, r);
    pair(r.label, `${w}.label`);
    if (!ROLES.has(r.role)) err(`${w}: role`);
    if (r.source !== undefined && !['panel', 'recording'].includes(r.source)) err(`${w}: source must be panel|recording`);
    if (r.active !== undefined && typeof r.active !== 'boolean') err(`${w}: active must be boolean`);
    if (!(r.duration > 0)) err(`${w}: duration`);
    if (r.trigger) pair(r.trigger.label, `${w}.trigger.label`);
    const samples = r.samples || [];
    if (samples.length < 5) err(`${w}: fewer than 5 samples`);
    if (samples.length > 400) err(`${w}: ${samples.length} samples, at most 400`);
    let last = -1;
    for (const s of samples) {
      if (!Number.isInteger(s.t) || s.t < last || s.t > r.duration) { err(`${w}: sample t ${s.t} out of order or range`); break; }
      last = s.t;
      for (const [id, v] of Object.entries(s.nodes || {})) {
        if (!nodes.has(id)) { err(`${w}: sample node ${id} unknown`); break; }
        if (v.state && !STATES.has(v.state)) err(`${w}: sample ${id}.state ${v.state}`);
      }
      for (const id of Object.keys(s.edges || {})) if (!edges.has(id)) { err(`${w}: sample edge ${id} unknown`); break; }
      for (const k of Object.keys(s.series || {})) if (!metrics.has(k)) { err(`${w}: series ${k} is not a metric`); break; }
    }
    for (const m of metrics.values()) if (m.chart && !samples.some(s => Number.isFinite(s.series?.[m.key]))) err(`${w}: chart metric ${m.key} has no samples`);
    const reqs = r.requests || [];
    if (reqs.length < 6 || reqs.length > 40) err(`${w}: ${reqs.length} requests, need 6-40`);
    const ids = new Set();
    for (const q of reqs) {
      const rw = `${w} request ${q.id}`;
      if (ids.has(q.id)) err(`${rw}: duplicate id`);
      ids.add(q.id);
      pair(q.label, `${rw}.label`);
      pair(q.summary, `${rw}.summary`);
      if (!OUTCOMES.has(q.outcome)) err(`${rw}: outcome ${q.outcome}`);
      const ev = q.events || [];
      if (!ev.length) { err(`${rw}: no events`); continue; }
      let t = -1;
      for (const [i, e] of ev.entries()) {
        if (!Number.isInteger(e.t) || e.t < t || e.t > r.duration) err(`${rw}: event ${i} time ${e.t}`);
        t = e.t;
        if (!vocab[e.type]) err(`${rw}: event type ${e.type} missing from vocab`);
        if (!nodes.has(e.at)) err(`${rw}: event ${i} at ${e.at} unknown`);
        if (e.to && e.to !== e.at && !linked(e.at, e.to)) err(`${rw}: no edge between ${e.at} and ${e.to}`);
        if (e.end && i !== ev.length - 1) err(`${rw}: end before the last event`);
        if (vocab[e.type]) resolve(vocab[e.type].text, [e.data, r.totals], `${rw} event ${e.type}`);
      }
      if (!ev.at(-1).end) err(`${rw}: last event needs "end": true`);
    }
    for (const c of r.causes || []) {
      const cw = `${w} cause ${c.id}`;
      if (!(c.from >= 0 && c.to > c.from && c.to <= r.duration)) err(`${cw}: from/to`);
      if (!!c.node === !!c.edge) err(`${cw}: needs node or edge`);
      if (c.node && !nodes.has(c.node)) err(`${cw}: node ${c.node}`);
      if (c.edge && !edges.has(c.edge)) err(`${cw}: edge ${c.edge}`);
      if (!TONES.has(c.tone)) err(`${cw}: tone`);
      pair(c.title, `${cw}.title`);
      pair(c.text, `${cw}.text`);
      const sample = c.evidence ? samples.find(s => s.t >= (c.evidence.at ?? c.from)) : null;
      const readings = new Map();
      for (const node of Object.values(sample?.nodes || {})) {
        for (const [key, value] of Object.entries(node)) readings.set(key, readings.has(key) ? undefined : value);
      }
      const flat = { ...Object.fromEntries(readings), ...sample?.series, __nodes: sample?.nodes };
      resolve(c.text, [flat, r.totals], cw);
      resolve(c.title, [flat, r.totals], cw);
    }
    if (!r.totals || !Object.keys(r.totals).length) err(`${w}: totals empty`);
  }
  for (const role of ['before', 'after']) if (![...runs.values()].some(r => r.role === role)) err(`no ${role} run`);
  for (const r of runs.values()) {
    const causes = r.causes || [];
    if (r.role === 'before' && !causes.some(c => c.tone === 'bad')) err(`run ${r.id}: before run needs a bad cause`);
    if (r.role === 'after' && !causes.some(c => c.tone === 'good')) err(`run ${r.id}: after run needs a good cause`);
  }

  // Comparisons
  const cmp = d.compare || [];
  if (!cmp.length) err('compare is empty');
  for (const c of cmp) {
    if (!runs.has(c.before) || !runs.has(c.after)) { err(`compare ${c.before}→${c.after}: unknown run`); continue; }
    for (const k of c.metrics || []) {
      if (!metrics.has(k)) err(`compare: ${k} is not a metric`);
      for (const id of [c.before, c.after]) if (!Number.isFinite(runs.get(id).totals?.[k])) err(`compare: run ${id} has no total ${k}`);
    }
    const pairsBefore = new Set(runs.get(c.before).requests?.map(q => q.pair).filter(Boolean));
    if (!runs.get(c.after).requests?.some(q => pairsBefore.has(q.pair))) err(`compare ${c.before}→${c.after}: no paired requests`);
  }
  // Questions
  const qs = d.questions || [];
  if (qs.length < 3) err(`${qs.length} questions, need at least 3`);
  for (const q of qs) {
    const qw = `question ${q.id}`;
    const r = runs.get(q.run);
    if (!r) { err(`${qw}: run ${q.run}`); continue; }
    if (!(q.t >= 0 && q.t <= r.duration)) err(`${qw}: t`);
    pair(q.prompt, `${qw}.prompt`);
    pair(q.explain, `${qw}.explain`);
    const choices = q.choices || [];
    if (choices.length < 2) err(`${qw}: needs 2+ choices`);
    for (const c of choices) pair(c.label, `${qw} choice ${c.id}`);
    if (!choices.some(c => c.id === q.answer)) err(`${qw}: answer not among choices`);
    const k = q.check, cr = runs.get(k?.run);
    if (!k || !cr || !OPS[k.op] || !Number.isFinite(cr.totals?.[k.metric])) err(`${qw}: check must reference a run total`);
    else if (!OPS[k.op](cr.totals[k.metric], k.value)) err(`${qw}: check fails, ${k.run}.${k.metric} = ${cr.totals[k.metric]} is not ${k.op} ${k.value}`);
    else {
      const leak = revealedBy(d.slug, r, q);
      if (leak) err(`${qw}: answer visible before ${q.t} ms (${leak})`);
    }
    resolve(q.explain, [r.totals], qw);
    resolve(q.prompt, [r.totals], qw);
    if (q.then && (!runs.has(q.then.run) || !(q.then.t >= 0))) err(`${qw}: then`);
  }
  for (const s of d.story || []) {
    const r = runs.get(s.run);
    if (!r) err(`story ${s.step}: run ${s.run}`);
    else if (s.select && !r.requests.some(q => q.id === s.select)) err(`story ${s.step}: request ${s.select} not in ${s.run}`);
  }
  if (slug) {
    const scenario = join(root, 'labs/guide/scenarios', slug + '.json');
    if (existsSync(scenario)) {
      for (const { id, beats } of JSON.parse(readFileSync(scenario)).steps) {
        const cue = d.story?.find(s => s.step === id);
        if (!cue) { err(`story cue missing for walkthrough step ${id}`); continue; }
        if (beats === undefined) continue;
        if (!Array.isArray(beats) || !beats.length) { err(`story ${id}: beats must be a nonempty array`); continue; }
        const end = Math.min(cue.until ?? Infinity, runs.get(cue.run)?.duration ?? 0);
        const ids = new Set();
        let previous = cue.t;
        for (const [i, beat] of beats.entries()) {
          const where = `story ${id} beat ${i + 1}`;
          if (!beat || typeof beat.id !== 'string' || !/^[a-z0-9_-]+$/i.test(beat.id) || ids.has(beat.id))
            err(`${where}: needs a unique file name segment`);
          if (!beat) continue;
          for (const key of Object.keys(beat)) {
            if (!BEAT_KEYS.has(key)) err(`${where}: unknown key ${key}`);
          }
          ids.add(beat.id);
          if (!Number.isInteger(beat.t) || beat.t < previous || beat.t > end)
            err(`${where}: time ${beat.t} out of order or outside cue ${cue.t}–${end}`);
          previous = beat.t;
          pair([beat.en, beat.ru], where);
          for (const lang of ['en', 'ru']) {
            if (PLACEHOLDER.test(beat[lang])) err(`${where}: placeholder in ${lang}`);
          }
          if (beat.revealedBy !== undefined) {
            const q = qs.find(q => q.id === beat.revealedBy && q.run === cue.run);
            if (!q || q.t < cue.t || beat.t < q.t) err(`${where}: result needs an earlier or simultaneous question in this cue (${beat.revealedBy})`);
          }
        }
      }
    }
    const copy = join(root, 'public/lab-flow', slug + '.json');
    if (!existsSync(copy)) err(`missing ${copy}; run node scripts/sync-flows.mjs`);
    else if (!readFileSync(copy).equals(raw)) err(`${copy} differs; run node scripts/sync-flows.mjs`);
  }
  return errors;

  function resolve(text, scopes, where) {
    if (!Array.isArray(text)) return;
    // A word form chosen by a number must be printed next to that number.
    for (const [index, s] of text.entries()) for (const [, key, forms] of s.matchAll(/\{([a-zA-Z0-9_.-]+)\|([^}]*)\}/g)) {
      const expected = index === 0 ? 2 : 3;
      const words = forms.split('|');
      if (words.length !== expected || words.some(word => !word.trim()))
        err(`${where}: ${index === 0 ? 'English' : 'Russian'} {${key}|…} needs ${expected} word forms`);
      if (!s.includes(`{${key}}`)) err(`${where}: {${key}|…} picks a word form but the text never prints {${key}}`);
    }
    const numbers = s => (s.match(/\{[a-zA-Z0-9_.-]+\}/g) || []).sort().join();
    if (text.length === 2 && numbers(text[0]) !== numbers(text[1])) err(`${where}: English and Russian print different values (${numbers(text[0]) || 'none'} vs ${numbers(text[1]) || 'none'})`);
    for (const s of text) for (const [, key] of s.matchAll(/\{([a-zA-Z0-9_.-]+)(?:\|[^}]*)?\}/g)) {
      const [scope, name] = key.includes('.') ? key.split('.') : [null, key];
      const ok = v => Number.isFinite(v) || typeof v === 'string';
      const found = scope ? (scope === 'before' || scope === 'after' ? ok(first?.[scope]?.[name])
        : scopes.some(o => o && ok(o.__nodes?.[scope]?.[name])))
        : scopes.some(o => o && ok(o[name]));
      if (!found) err(`${where}: placeholder {${key}} does not resolve`);
    }
  }
}
