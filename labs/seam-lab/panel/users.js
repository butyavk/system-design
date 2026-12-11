// users tab: switches, experiments, cleanup and the live diagram. Also the shared panel loop.
const LABELS = {
  "verifier>SQL": "pVerifierSql",
  "verifier>ingress>monolith": "pVerifierMono",
  "verifier>ingress>user-service": "pVerifierUs",
  "app>monolith>facade:local": "pAppLocal",
  "app>monolith>facade:http>user-service": "pAppHttp",
  "verifier>ingress>monolith>facade:local": "pBugLocal",
  "verifier>ingress>monolith>facade:http>user-service": "pBugHttp",
  "app>monolith>facade:http>ingress>user-service": "pAppApi",
  "app>monolith>facade:http>ingress>monolith": "pLoop",
};
const CLEAN = [
  {flag: "cleanup_sql", what: "cSql"},
  {flag: "revoke_sql", what: "cRevoke"},
  {flag: "cleanup_flag", what: "cFlag"},
  {flag: "cleanup_mono_api", what: "cMonoApi"},
  {flag: "cleanup_addr", what: "cAddr"},
];
document.getElementById("clean").innerHTML = CLEAN.map(c =>
  `<div class="row"><span class="what">${t(c.what)}</span><button aria-label="${t("run")} · ${t(c.what)}" data-toggle="${c.flag}">${t("run")}</button><span class="why" id="why_${c.flag}"></span></div>`).join("");
const PROC = {monolith: t("procMono"), "user-service": "user-service", verifier: t("procVerifier")};
const SRC = {verifier: t("srcVerifier"), app: t("srcApp")};
const PS = t("perSec");
let state = null, editing = {};
translatePage();

async function post(url, body) {
  await fetch(url, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body || {})});
}
function setFlag(name, value) { return post("/api/flags", {name, value}); }

document.querySelectorAll(".knob").forEach(k => {
  const name = k.dataset.flag, range = k.querySelector("input"), v = k.querySelector(".v"), q = k.querySelector(".quick");
  let timer;
  range.addEventListener("input", () => {
    v.textContent = range.value + "%"; editing[name] = Date.now();
    clearTimeout(timer); timer = setTimeout(() => setFlag(name, +range.value), 150);
  });
  [0, 1, 5, 25, 50, 100].forEach(p => {
    const b = document.createElement("button"); b.textContent = p + "%";
    b.setAttribute("aria-label", b.textContent + " · " + k.querySelector(".t").textContent);
    b.onclick = () => { range.value = p; v.textContent = p + "%"; editing[name] = Date.now(); setFlag(name, p); };
    q.appendChild(b);
  });
});
document.querySelectorAll("[data-toggle]").forEach(b => {
  b.onclick = () => setFlag(b.dataset.toggle, state && state.flags[b.dataset.toggle] ? 0 : 1);
});
async function doReset(what, label) {
  await post("/api/reset?what=" + what);
  burstResult.textContent = "";
  editing = {};                                     // switches pick up server values right away
  const d = document.getElementById("resetDone"); d.textContent = label + " ✓";
  setTimeout(() => d.textContent = "", 2500);
}
document.getElementById("resetCounters").onclick = () => doReset("counters", t("countersReset"));
document.getElementById("resetAll").onclick = () => doReset("all", t("allReset"));

const hops = via => via.split(">").filter(s => s === "monolith" || s === "user-service").length;
const sum = (paths, f) => paths.filter(f).reduce((a, p) => a + p.rps, 0);
const r1 = x => Math.round(x * 10) / 10;
const esc = x => String(x).replace(/[&<>"']/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[ch]);

function arrow(id, rate, label) {
  const a = document.getElementById("a_" + id), l = document.getElementById("l_" + id);
  a.classList.toggle("idle", rate === 0);
  a.style.strokeWidth = rate === 0 ? 1.2 : 1.6 + Math.min(rate, 8) * 0.5;
  if (l) { l.textContent = (label ? label + ": " : "") + r1(rate) + PS; l.classList.toggle("idle", rate === 0); }
}
function tile(id, value, good, isError) {   // isError: a non-zero value is a bug, not a migration stage
  const e = document.getElementById(id);
  e.querySelector(".n").textContent = value;
  e.classList.toggle("good", good); e.classList.toggle("bad", !good && isError);
}
function mark(id, done) {
  const e = document.getElementById(id);
  e.textContent = done ? "✓" : "…"; e.className = "st " + (done ? "ok" : "wait");
}

function render(s) {
  state = s; const f = s.flags, P = s.paths;
  document.getElementById("sub").textContent = t("sub", {n: s.window});
  document.querySelectorAll(".knob").forEach(k => {
    const n = k.dataset.flag;
    if (Date.now() - (editing[n] || 0) > 1500) {
      k.querySelector("input").value = f[n]; k.querySelector(".v").textContent = f[n] + "%";
    }
    const lock = {client_http_pct: "cleanup_sql", facade_http_pct: "cleanup_flag", ingress_service_pct: "cleanup_mono_api"}[n] || billingKnobs.find(w => w[0] === n)?.[3];
    k.querySelector("input").disabled = !!f[lock];
    k.querySelectorAll(".quick button").forEach(b => b.disabled = !!f[lock]);
    let note = k.querySelector(".lock");
    if (!note) { note = document.createElement("div"); note.className = "lock"; k.appendChild(note); }
    note.textContent = f[lock] ? t("locked") : "";
  });
  document.querySelectorAll("[data-toggle]").forEach(b => {
    b.classList.toggle("on", !!f[b.dataset.toggle]);
    if (b.closest(".clean")) b.textContent = f[b.dataset.toggle] ? t("doneUndo") : t("run");
  });
  document.getElementById("trafficBtn").textContent = f.traffic_on ? t("trafficStop") : t("trafficStart");
  document.getElementById("twoKnobs").hidden = !(f.facade_http_pct > 0 && f.facade_http_pct < 100 && f.ingress_service_pct > 0 && f.ingress_service_pct < 100);

  const sql = sum(P, p => p.via === "verifier>SQL");
  const im = sum(P, p => p.via.includes("ingress>monolith"));
  const iu = sum(P, p => p.via.includes("ingress>user-service"));
  const app = sum(P, p => p.via.startsWith("app>monolith"));
  const off = sum(P, p => p.via.includes("facade:local"));
  const http = sum(P, p => p.via.includes("facade:http"));
  const appHttp = sum(P, p => p.via.startsWith("app>") && p.via.includes("facade:http"));   // the app's own calls, not the bug path
  const cm = sum(P, p => p.process === "monolith"), cu = sum(P, p => p.process === "user-service");
  arrow("app", app); arrow("pf", app); arrow("off", off, t("inProcess")); arrow("http", http, f.cleanup_addr ? t("httpApi") : t("httpDirect"));
  arrow("verifier", sum(P, p => p.via.startsWith("verifier>ingress"))); arrow("im", im); arrow("iu", iu); arrow("dc", im); arrow("uc", cu); arrow("sql", sql, t("sqlDirect"));
  document.getElementById("coreM").textContent = r1(cm) + PS;
  document.getElementById("coreU").textContent = r1(cu) + PS;
  document.getElementById("verifierMode").textContent = f.cleanup_sql ? t("httpOnlySql") : `HTTP ${f.client_http_pct}% · SQL ${100 - f.client_http_pct}%`;
  document.getElementById("facPct").textContent = f.cleanup_flag ? t("httpOnlyFlag") : `HTTP ${f.facade_http_pct}%`;
  document.getElementById("monoApiSub").textContent = f.cleanup_mono_api ? t("deleted") : (f.bug_mono_api_via_facade ? t("viaFacadeBug") : t("monoApiSub"));
  document.getElementById("usState").textContent = f.us_down ? t("down503") : (f.us_delay ? t("delay2") : t("running"));
  document.getElementById("dbText").textContent = t("usersDbN", {n: s.totals.writes});

  tile("t_sql", r1(sql), sql === 0, false);
  tile("t_mono", r1(cm), cm === 0, false);
  tile("t_dup", s.totals.dup_keys, s.totals.dup_keys === 0, true);
  tile("t_double", s.totals.double_hop, s.totals.double_hop === 0, true);

  document.getElementById("src").innerHTML = Object.entries(s.sources).map(([k, v]) =>
    `<tr><td>${SRC[k]}</td><td class="num">${v.ok}</td><td class="num">${v.business}</td><td class="num">${v.unavailable}</td><td class="num">${v.no_route}</td><td class="num">${v.denied}</td><td class="num">${v.retried}</td><td class="num">${v.p95}</td></tr>`).join("");
  document.getElementById("paths").innerHTML = P.map(p =>
    `<tr class="${(p.via.includes("monolith>facade") && p.via.startsWith("verifier")) || p.via.endsWith("ingress>monolith") && p.via.startsWith("app") ? "bug" : ""}"><td>${esc(LABELS[p.via] ? t(LABELS[p.via]) : p.via)}</td><td>${esc(PROC[p.process] || p.process)}</td><td class="num">${hops(p.via)}</td><td class="num">${p.rps}</td></tr>`).join("")
    || `<tr><td colspan="4" class="hint">${t("noWrites")}</td></tr>`;

  renderBilling(s);
  const bad = v => v.unavailable + v.other + v.no_route + v.denied;
  const appBad = bad(s.sources.app), verifierBad = bad(s.sources.verifier);
  // "Done" is measured on live writes: an empty window proves nothing, so each step also needs
  // fresh successful writes on the new route.
  const verifierAll = f.client_http_pct === 100 || f.cleanup_sql;
  const verifierHttp = sum(P, p => p.via.startsWith("verifier>ingress")) > 0;
  const live = P.length > 0;
  mark("s2", verifierAll && verifierHttp && sql === 0);
  mark("s3f", (f.facade_http_pct === 100 || f.cleanup_flag) && appHttp > 0 && off === 0 && appBad === 0);
  mark("s3w", (f.ingress_service_pct === 100 || f.cleanup_mono_api) && iu > 0 && im === 0 && verifierBad === 0);
  mark("sc", CLEAN.every(c => f[c.flag]) && appHttp > 0 && iu > 0 && appBad === 0 && verifierBad === 0 && cm === 0);

  const can = {   // when each cleanup step is safe
    cleanup_sql: [verifierAll && verifierHttp && sql === 0, "needSql"],
    revoke_sql: [verifierAll && verifierHttp && sql === 0, "needRevoke"],
    cleanup_flag: [f.facade_http_pct === 100 && appHttp > 0 && off === 0 && appBad === 0, "needFlag"],
    cleanup_mono_api: [f.ingress_service_pct === 100 && iu > 0 && im === 0 && verifierBad === 0, "needMonoApi"],
    cleanup_addr: [!!f.cleanup_mono_api && iu > 0, "needAddr"],
  };
  CLEAN.forEach(c => {
    const e = document.getElementById("why_" + c.flag), [ok, need] = can[c.flag];
    if (f[c.flag]) { e.textContent = t("done"); e.className = "why done"; }
    else if (ok) { e.textContent = t("can"); e.className = "why ok"; }
    else { e.textContent = t("early", {need: t(live ? need : "needTraffic")}); e.className = "why early"; }
  });
}

async function tick() {
  try { render(await (await fetch("/api/state")).json()); } catch (e) { /* a process is restarting */ }
  setTimeout(tick, 1000);
}
tick();
