import { createFlow } from './player.js';

async function read(url, signal) {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

const checks = {
  '>': (a, b) => a > b, '<': (a, b) => a < b,
  '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '==': (a, b) => a === b,
};

export function mergePanelFlow(recording, live) {
  const base = recording || live;
  const runs = new Map((recording?.runs || []).map(run => [run.id, { ...run, source: 'recording' }]));
  for (const run of live?.runs || []) runs.set(run.id, { ...run, source: run.source ?? 'panel' });
  const story = new Map((recording?.story || []).map(cue => [cue.step, cue]));
  for (const cue of live?.story || []) story.set(cue.step, cue);
  const questions = (live?.questions || recording?.questions || []).filter(question => {
    const check = question.check;
    const run = runs.get(check.run);
    return run && ((run.live ?? run.active) || checks[check.op]?.(run.totals?.[check.metric], check.value));
  });
  return { ...base, ...live, runs: [...runs.values()], questions, story: [...story.values()] };
}

/** Mount a live Trace view. URLs resolve relative to the panel page. */
export function mountPanelFlow(root, {
  lang = document.documentElement.lang,
  api = './api/flow',
  recording: recordingUrl = './flow/recording.json',
  walkthrough = true,
} = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  const params = new URLSearchParams(location.search);
  const initial = params.get('side');
  const initialRequest = params.get('id');
  let recording;
  let player;
  let lastActive;
  let previousLive;
  let previousPayload;
  let timer;
  let step = walkthrough ? document.documentElement.dataset.guideStep : undefined;

  const onStep = event => {
    const slug = recording?.slug || previousLive?.slug;
    if (slug && event.detail.slug !== slug) return;
    step = event.detail.step;
    player?.applyCue(step);
  };

  async function refresh() {
    let active;
    try {
      const response = await fetch(api, { signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.text();
      if (payload !== previousPayload) {
        const live = JSON.parse(payload);
        active = live.runs.find(run => (run.live ?? run.active));
        if (live.runs.length || previousLive?.runs.length) update(live, active);
        previousPayload = payload;
        previousLive = live;
      }
    } catch {
      // A temporary panel failure leaves the current trace available.
    }
    if (!player && recording) update(previousLive, active);
    if (!player && !signal.aborted) root.textContent = lang === 'ru' ? 'Трасса пока недоступна.' : 'The trace is currently unavailable.';
    if (!signal.aborted) timer = setTimeout(refresh, active || lastActive ? 350 : 1500);
  }

  function update(live, active) {
    const data = mergePanelFlow(recording, live);
    if (!data.runs.length || signal.aborted) return;
    const followLive = Boolean(active && active.id !== lastActive);
    lastActive = active?.id;
    if (!player) {
      player = createFlow(root, { data, lang, mode: 'panel' });
      if (initial && data.runs.some(run => run.id === initial)) player.setRun(initial);
      if (initialRequest) {
        const run = data.runs.find(run => run.id === player.position().run);
        const request = run.requests.find(r => r.id === initialRequest || r.pair === initialRequest);
        if (request) player.select(request.id);
      }
      if (step) player.applyCue(step, { autoplay: false });
      if (active) player.setData(data, { followLive: true });
    } else player.setData(data, { followLive });
  }

  if (walkthrough) document.addEventListener('lab-guide-step', onStep, { signal });
  read(recordingUrl, signal).then(data => { recording = data; }).catch(() => {}).then(refresh);
  function destroy() {
    controller.abort();
    clearTimeout(timer);
    player?.destroy();
  }
  window.addEventListener('pagehide', destroy, { once: true, signal });
  return { destroy };
}
