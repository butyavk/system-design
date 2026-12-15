// billing tab. Amounts are integer cents; money() formats them.
const billingKnobs = [
  ["billing_client_http_pct", "wkClientT", "wkClientD", "billing_cleanup_sql"],
  ["billing_facade_http_pct", "wkFacadeT", "wkFacadeD", "billing_cleanup_flag"],
  ["billing_ingress_service_pct", "wkIngressT", "wkIngressD", "billing_cleanup_mono_api"],
];
const billingClean = [
  ["billing_cleanup_sql", "wcSql"],
  ["billing_revoke_sql", "wcRevoke"],
  ["billing_cleanup_flag", "wcFlag"],
  ["billing_cleanup_mono_api", "wcMonoApi"],
  ["billing_cleanup_addr", "wcAddr"],
];
document.getElementById("billing-knobs").innerHTML = billingKnobs.map(([flag, title, desc]) =>
  `<div class="knob" data-flag="${flag}"><div class="t">${t(title)}</div><div class="d">${t(desc)}</div>
    <div class="row"><input type="range" min="0" max="100" aria-label="${t(title)}"><span class="v">0%</span></div>
    <div class="quick"></div></div>`).join("");
document.getElementById("billing-clean").innerHTML = billingClean.map(([flag, label]) =>
  `<div class="row"><span class="what">${t(label)}</span><button aria-label="${t("run")} · ${t(label)}" data-toggle="${flag}">${t("run")}</button>
    <span class="why" id="why_${flag}"></span></div>`).join("");
document.getElementById("burst-hint").textContent = t("burstHint", {fund: money(1000), price: money(700)});

const billingTab = document.getElementById("tab-billing"), usersTab = document.getElementById("tab-users");
function selectPanel() {
  const billingSelected = document.body.classList.contains("guided") || location.hash === "#billing";
  document.getElementById("billing-panel").hidden = !billingSelected;
  document.getElementById("users-panel").hidden = billingSelected;
  billingTab.setAttribute("aria-current", billingSelected ? "page" : "false");
  usersTab.setAttribute("aria-current", billingSelected ? "false" : "page");
}
window.addEventListener("hashchange", selectPanel);
document.addEventListener("lab-guide-view", selectPanel);
selectPanel();
// Keep the open tab when switching language.
document.querySelectorAll("[data-lang]").forEach(a => a.addEventListener("click", () => { a.hash = location.hash; }));

const burstButton = document.getElementById("billing-burst");
const burstResult = document.getElementById("billing-burst-result");
let burstNumber = 0;
async function runBillingBurst(variant) {
  const id = ++burstNumber;
  burstResult.dataset.guideRun = JSON.stringify([variant ?? '', id, 'active']);
  burstButton.disabled = true;
  burstResult.textContent = t("burstRunning");
  try {
    if (variant) {
      const change = await fetch("/api/flags", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({name: "billing_bug_select", value: Number(variant === "race")}),
      });
      if (!change.ok) throw new Error("Could not set the billing fault");
    }
    const r = await fetch(variant ? "/api/billing/burst?route=ingress" : "/api/billing/burst", { method: "POST" });
    if (!r.ok) throw new Error("Could not run the concurrent charges");
    const b = await r.json();
    burstResult.textContent = b.error ? t(b.error)
      : t("burstResult", {ok: b.ok, business: b.business, balance: money(b.balance)});
    burstResult.dataset.guideRun = JSON.stringify([variant ?? '', id, b.error ? 'error' : 'complete']);
  } catch (e) {
    burstResult.textContent = t("burstUnavailable");
    burstResult.dataset.guideRun = JSON.stringify([variant ?? '', id, 'error']);
  } finally {
    burstButton.disabled = false;
  }
}
burstButton.onclick = () => runBillingBurst();
burstButton.addEventListener("lab-guide-run", event => runBillingBurst(event.detail));

const billingTile = (label, value, error = false) =>
  `<div class="tile ${error ? "bad" : ""}"><div class="n">${value}</div><div class="l">${label}</div></div>`;
const writeText = (id, value) => document.getElementById(id).textContent = value;

function renderBilling(s) {
  const w = s.billing, f = s.flags;
  const P = w.paths;
  const buy = sum(P, p => p.via.startsWith("shop>"));
  const off = sum(P, p => p.via.includes("facade:local"));
  const http = sum(P, p => p.via.includes("facade:http"));
  const im = sum(P, p => p.via.includes("ingress>monolith"));
  const iu = sum(P, p => p.via.includes("ingress>billing-service"));
  const sql = sum(P, p => p.via === "topup>SQL");
  const sends = sum(P, p => p.via.startsWith("worker>") && p.operation === "SENDING");
  const cm = sum(P, p => p.process === "monolith");
  const cu = sum(P, p => p.process === "billing-service" && !p.via.startsWith("worker>"));
  arrow("w_buy", buy); arrow("w_pf", buy); arrow("w_off", off, t("inProcess"));
  arrow("w_http", http, f.billing_cleanup_addr ? "HTTP · billing-api" : t("httpDirect"));
  arrow("w_wd", sum(P, p => p.via.startsWith("app>ingress")));
  arrow("w_dep", sum(P, p => p.via.startsWith("topup>ingress")));
  arrow("w_im", im); arrow("w_iu", iu); arrow("w_dc", im); arrow("w_uc", cu);
  arrow("w_pay", sends, t("sends")); arrow("w_sql", sql, t("sqlDirect"));
  const paid = sum(P, p => p.via.startsWith("worker>") && p.operation === "CONFIRMED");
  const refused = sum(P, p => p.via.startsWith("worker>") && p.operation === "FAILED");
  arrow("w_ans", paid + refused);
  const res = document.getElementById("l_w_res");
  res.textContent = t("reply", {p: r1(paid), r: r1(refused)});
  res.classList.toggle("idle", paid + refused === 0);
  res.classList.toggle("bad", refused > 0);
  document.getElementById("a_w_ans").classList.toggle("sql", refused > 0);
  const bug = !!f.billing_bug_select;               // the bug is switched on in core in both processes
  writeText("wCoreM", (bug ? t("bugSelectCore") : "") + r1(cm) + PS);
  writeText("wCoreU", (bug ? t("selectCore") : "") + r1(cu) + PS);
  for (const id of ["wCoreM", "wCoreU"]) {
    document.getElementById(id).classList.toggle("bug", bug);
    document.getElementById(id + "Box").classList.toggle("bug", bug);
  }
  writeText("wDepMode", f.billing_cleanup_sql ? t("httpOnlySql") : `HTTP ${f.billing_client_http_pct}% · SQL ${100 - f.billing_client_http_pct}%`);
  writeText("wFacPct", f.billing_cleanup_flag ? t("httpOnlyFlag") : `HTTP ${f.billing_facade_http_pct}%`);
  writeText("wMonoApiSub", f.billing_cleanup_mono_api ? t("deleted") : t("monoApiSub"));
  writeText("wWsState", f.billing_down ? t("wsDown") : t("running"));
  writeText("wWorker", refused > 0 ? t("refusedHold") : `HELD ${w.status.HELD} · SENDING ${w.status.SENDING}`);
  const broken = w.negative > 0;                  // the "balance ≥ 0" invariant is broken
  writeText("wDbText", broken
    ? t("wDbBroken", {n: w.negative, d: money(w.deficit), diff: money(w.ledger_diff)})
    : t("wDb"));
  document.getElementById("wDbBox").classList.toggle("bug", broken);
  document.getElementById("wDbText").classList.toggle("bug", broken);
  writeText("wProvState", f.provider_down ? t("provIsDown") : f.provider_reject ? t("provRefuses") : f.provider_delay ? t("provSlow") : t("provUp"));
  document.getElementById("billing-invariants").innerHTML = [
    [t("iNegative"), w.negative, String(w.negative)], [t("iDup"), w.duplicates, String(w.duplicates)],
    [t("iDouble"), w.double_paid, String(w.double_paid)], [t("iDeficit"), w.deficit, money(w.deficit)],
  ].map(([label, value, text]) => billingTile(label, text, value !== 0)).join("");
  document.getElementById("billing-reconcile").innerHTML =
    `<p>${t("recLedger", {b: money(w.balances), h: money(w.holds), s: money(w.balances + w.holds),
                         l: money(w.ledger), d: money(w.ledger_diff)})}</p>
     <p>${t("recProvider", {shop: money(w.shop), fl: money(w.in_flight),
                           sum: money(w.balances + w.holds + w.shop - w.in_flight),
                           pb: money(w.provider), d: money(w.provider_diff)})}</p>`;
  const statuses = {HELD: "stHeld", SENDING: "stSending", CONFIRMED: "stConfirmed", FAILED: "stFailed"};
  document.getElementById("billing-payouts").innerHTML = Object.entries(statuses)
    .map(([code, label]) => billingTile(`${t(label)} · ${code}`, w.status[code])).join("");
  writeText("billing-stuck", t("stuck", {n: w.stuck}));
  const paths = document.getElementById("billing-paths");
  paths.replaceChildren();
  for (const p of w.paths) {
    const row = paths.insertRow();
    [p.via.replaceAll(">", " → "), p.process, p.operation, p.rps].forEach((value, i) => {
      const cell = row.insertCell();
      cell.textContent = value;
      if (i === 3) cell.className = "num";
    });
  }
  writeText("billing-errors", Object.entries(w.errors).map(([src, count]) => `${src} · ${count}`).join(" / ") || t("noErrors"));
  for (const [flag] of billingClean) {
    const option = w.cleanup[flag], why = document.getElementById("why_" + flag);
    const button = document.querySelector(`[data-toggle="${flag}"]`);
    button.disabled = !option.ok;
    why.className = "why " + (f[flag] ? "done" : option.ok ? "ok" : "early");
    why.textContent = f[flag] ? t(option.reason) : option.ok ? t("can") : t("wEarly", {r: t(option.reason)});
  }
}
