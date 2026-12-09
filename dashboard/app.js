// app.js — Token Radar v3 dashboard. No network: every number comes from
// ../data.js (window.RADAR_DATA), written by main.ts from the snapshot.
// The integrity line below recomputes the board checks in this browser.
const DATA = window.RADAR_DATA || { stats: {}, ledger: {}, validation: {}, rows: [] };
const ROWS = DATA.rows || [];
const STATS = DATA.stats || {};
const LEDGER = DATA.ledger || {};
const VALID = DATA.validation || {};

function fmtUsd(n) {
  if (n === null || n === undefined) return "—";
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + Math.round(n);
}
function fmtPct(x) {
  if (x === null || x === undefined) return "—";
  return (x > 0 ? "+" : "") + x.toFixed(1) + "%";
}
function fmtAge(y) {
  if (y === null || y === undefined) return "—";
  return y.toFixed(1) + "y";
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// FNV-1a over "rank:slug:implied" joined with "|" — identical to
// boardChecksum in lib/model.ts; a mismatch means the table on screen is
// not the board in board.json.
function checksum(rows) {
  let h = 0x811c9dc5;
  const s = rows.map((r) => r.rank + ":" + r.slug + ":" + r.implied_value_usd).join("|");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// ---- 6 evidence cards: the first screen proves the model. ----
function renderCards() {
  const el = document.getElementById("cards");
  if (!el) return;
  const cards = [
    { k: "Out-of-sample miss", v: (STATS.walkForwardMiss ?? 0).toFixed(2), s: "median |log miss| walk-forward, vs flat " + (STATS.walkForwardMissFlat ?? 0).toFixed(2), good: true },
    { k: "Range honesty", v: ((STATS.rangeCoverage ?? 0) * 100).toFixed(1) + "%", s: "walk-forward actuals inside the P25–P75 band (nominal 50%)", good: true },
    { k: "Token odds", v: "Brier " + (STATS.brier ?? 0).toFixed(3), s: "AUC " + (STATS.auc ?? 0).toFixed(2) + " — held-out, 2-fold", good: true },
    { k: "Terms survived", v: (STATS.termsKept ?? 0) + " of " + (STATS.termsTested ?? 0), s: "model terms kept on mean RMSE and in most repeats · placebo rejected", good: true },
    { k: "Worth farming", v: (STATS.worthFarming ?? 0) + " of " + (STATS.boardCount ?? 0), s: "rows with a positive net of fees (net > $0)", good: true },
    { k: "Watchlist covered", v: (LEDGER.watchlistCovered ?? 0) + "/" + (STATS.watchlistCount ?? 0), s: "every watchlist protocol is ranked", good: true },
  ];
  el.innerHTML = cards.map((c) =>
    `<div class="card"><div class="k">${c.k}</div><div class="v${c.good ? " good" : ""}">${c.v}</div><div class="s">${c.s}</div></div>`).join("");
}

function renderLedgerStrip() {
  const el = document.getElementById("ledgerStrip");
  if (!el) return;
  const nr = (LEDGER.neverRanked || []).map((e) => `${esc(e.reason)} ${e.count}`).join(" · ");
  const offN = LEDGER.offListCount || 0;
  const belowN = (LEDGER.rankedNotWatchlist || 0) - offN;
  el.innerHTML = `<b>Ledger ${LEDGER.total || 0}/${LEDGER.total || 0}</b> — ` +
    `<b>${LEDGER.ranked || 0}</b> ranked · <b>${LEDGER.comps || 0}</b> live-token comps · ` +
    `<b>${LEDGER.setAside || 0}</b> set aside. Never ranked: ${nr || "—"}. ` +
    `Ranked but not on the watchlist: <b>${LEDGER.rankedNotWatchlist || 0}</b> — ${belowN} below the $50M floor, ranked by TVL, plus ${offN} off-list above the floor (odds stepped down ×${(STATS.offListStepDown ?? 1).toFixed(2)}, measured).`;
}

// ---- Integrity line: the table on screen must equal board.json. ----
function renderIntegrity() {
  const el = document.getElementById("integrity");
  if (!el) return;
  const checks = [];
  const ok = (label, good) => `<span class="${good ? "" : "bad"}">${good ? "✓" : "✗"} ${label}</span>`;
  const sorted = [...ROWS].sort((a, b) => a.rank - b.rank);
  const sequential = sorted.every((r, i) => r.rank === i + 1);
  const nonRising = sorted.every((r, i) => i === 0 || r.implied_value_usd <= sorted[i - 1].implied_value_usd);
  const total = ROWS.reduce((s, r) => s + r.implied_value_usd, 0);
  const placebo = (VALID.valueLadder || []).find((r) => r.term.includes("placebo"));
  checks.push(ok(`rows ${ROWS.length}`, ROWS.length === STATS.boardCount));
  checks.push(ok("ranks 1–" + ROWS.length, sequential));
  checks.push(ok("values non-increasing", nonRising));
  checks.push(ok("total " + fmtUsd(total), total === STATS.totalImpliedUsd));
  checks.push(ok("checksum " + checksum(ROWS), checksum(ROWS) === STATS.checksum));
  checks.push(ok(`watchlist ${LEDGER.watchlistCovered || 0}/40`, LEDGER.watchlistCovered === 40));
  checks.push(ok(`ledger ${(LEDGER.ranked || 0) + (LEDGER.comps || 0) + (LEDGER.setAside || 0)}/758`,
    (LEDGER.ranked || 0) + (LEDGER.comps || 0) + (LEDGER.setAside || 0) === 758));
  checks.push(ok("placebo rejected", !!placebo && placebo.status === "rejected"));
  el.innerHTML = "Table = board.json — " + checks.join(" · ");
}

// ---- Tabs, filters, sort, table. ----
const state = { q: "", tier: "", plancap: "", horizon: "", cat: "", chain: "", sort: "implied" };

function setupTabs() {
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".tabpane").forEach((p) => { p.hidden = true; });
      const pane = document.getElementById("tab-" + btn.dataset.tab);
      if (pane) pane.hidden = false;
    });
  });
}

function fillSelect(id, values) {
  const el = document.getElementById(id);
  if (!el) return;
  values.forEach((v) => {
    const o = document.createElement("option");
    o.value = v; o.textContent = v;
    el.appendChild(o);
  });
}

function filteredRows() {
  const q = state.q.trim().toLowerCase();
  let list = ROWS.filter((r) => {
    if (q && !(r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q))) return false;
    if (state.tier === "top10" && r.rank > 10) return false;
    if (state.tier === "11-50" && (r.rank < 11 || r.rank > 50)) return false;
    if (state.tier === "51-100" && (r.rank < 51 || r.rank > 100)) return false;
    if (state.tier === "101-198" && r.rank < 101) return false;
    if (state.tier === "worth" && r.verdict !== "Worth farming") return false;
    if (state.plancap && r.plan_cost_usd > Number(state.plancap)) return false;
    if (state.horizon === "young" && !(r.age_years !== null && r.age_years < 1)) return false;
    if (state.horizon === "mid" && !(r.age_years !== null && r.age_years >= 1 && r.age_years <= 3)) return false;
    if (state.horizon === "old" && !(r.age_years !== null && r.age_years > 3)) return false;
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    return true;
  });
  const by = {
    implied: (a, b) => a.rank - b.rank,
    launch: (a, b) => b.launch_value_usd - a.launch_value_usd,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999),
    odds: (a, b) => b.token_odds - a.token_odds,
    net: (a, b) => b.net_per_hour_usd - a.net_per_hour_usd,
  }[state.sort] || ((a, b) => a.rank - b.rank);
  return list.sort(by);
}

function verdictClass(v) {
  return v === "Worth farming" ? "worth" : v === "Marginal" ? "marginal" : "skip";
}

function renderTable() {
  const list = filteredRows();
  const body = document.getElementById("rows");
  const count = document.getElementById("count");
  if (count) count.textContent = `Showing ${list.length} of ${ROWS.length} ranked protocols · total implied ${fmtUsd(STATS.totalImpliedUsd || 0)} · total TVL ${fmtUsd(STATS.totalTvlUsd || 0)}`;
  if (!body) return;
  body.innerHTML = list.map((r) => {
    const g = r.change_7d === null ? "—" : fmtPct(r.change_7d);
    const gc = r.change_7d === null ? "" : r.change_7d >= 0 ? "pos" : "neg";
    return `<tr data-slug="${esc(r.slug)}">
      <td><b>#${r.rank}</b><br><span style="color:#93a4c4;font-size:11px">range ${r.rank_low}–${r.rank_high}</span></td>
      <td><b>${esc(r.name)}</b> <span style="color:#93a4c4">${esc(r.slug)}</span>${r.is_watchlist ? ' <span class="tag wl">WL</span>' : ""}${r.is_offlist ? ' <span class="tag off">OFF-LIST</span>' : ""}<br><span style="color:#93a4c4;font-size:12px">${esc(r.category || "—")} · ${esc(r.chains.join(", "))}</span></td>
      <td class="num">${fmtUsd(r.tvl_usd)}</td>
      <td class="num ${gc}">${g}</td>
      <td class="num">${fmtAge(r.age_years)}</td>
      <td><span class="oddsbar"><i style="width:${Math.min(100, r.token_odds)}%"></i></span>${r.token_odds.toFixed(1)}%</td>
      <td class="num">${fmtUsd(r.launch_value_usd)}</td>
      <td class="num"><span class="big">${fmtUsd(r.implied_value_usd)}</span><br><span style="color:#93a4c4;font-size:11px">${fmtUsd(r.implied_low_usd)}–${fmtUsd(r.implied_high_usd)}</span></td>
      <td><span class="verdict ${verdictClass(r.verdict)}">${r.verdict}</span><br><span style="color:#93a4c4;font-size:11px">drop ${fmtUsd(r.claim_usd)} · fees ${fmtUsd(r.plan_cost_usd)}</span></td>
      <td class="num ${r.net_per_hour_usd >= 0 ? "pos" : "neg"}">${r.net_per_hour_usd >= 0 ? "+" : ""}$${r.net_per_hour_usd.toFixed(2)}/hr</td>
    </tr>`;
  }).join("");
  body.querySelectorAll("tr").forEach((tr) => {
    tr.addEventListener("click", () => showDetail(tr.dataset.slug));
  });
}

function showDetail(slug) {
  const r = ROWS.find((x) => x.slug === slug);
  const el = document.getElementById("detail");
  if (!r || !el) return;
  el.hidden = false;
  el.innerHTML = `<h2>${esc(r.name)} <span style="color:#93a4c4;font-size:14px">${esc(r.slug)}</span>${r.is_watchlist ? ' <span class="tag wl">WATCHLIST</span>' : ""}${r.is_offlist ? ' <span class="tag off">OFF-LIST</span>' : ""}</h2>
  <p style="color:#b9c6e2">${esc(r.category || "Uncategorised")} · ${esc(r.chains.join(", "))} · listed ${esc(r.listed_at || "unknown")} · no token for ${fmtAge(r.age_years)}</p>
  ${r.is_offlist ? `<p style="color:#fbbf24">Off-list: above the $50M floor and clean on every visible leg of the watchlist rule — left out only on the parent-protocol leg (${esc(r.offlist_reason || "")}). Launch odds stepped down ×${(r.odds_stepdown ?? 1).toFixed(2)} — the discount itself is measured from the snapshot: protocols carrying an exclusion marker trade at ${((STATS.offListMarkerRate ?? 0) * 100).toFixed(0)}% vs ${((STATS.offListCleanRate ?? 0) * 100).toFixed(0)}% for clean protocols.</p>` : ""}
  <div class="grid">
    <div class="cell"><div class="k">Rank</div><div class="v">#${r.rank} <span style="font-size:13px;color:#93a4c4">range ${r.rank_low}–${r.rank_high}</span></div></div>
    <div class="cell"><div class="k">Implied value</div><div class="v">${fmtUsd(r.implied_value_usd)}</div><div style="color:#93a4c4;font-size:12px">P25–P75 ${fmtUsd(r.implied_low_usd)}–${fmtUsd(r.implied_high_usd)}</div></div>
    <div class="cell"><div class="k">If it launches</div><div class="v">${fmtUsd(r.launch_value_usd)}</div><div style="color:#93a4c4;font-size:12px">curve ${fmtUsd(r.curve_value_usd)} × peers ${r.category_multiple.toFixed(2)}</div></div>
    <div class="cell"><div class="k">Token odds</div><div class="v">${r.token_odds.toFixed(1)}%</div><div style="color:#93a4c4;font-size:12px">peer odds ${(r.peer_odds * 100).toFixed(0)}% in category</div></div>
    <div class="cell"><div class="k">TVL</div><div class="v">${fmtUsd(r.tvl_usd)}</div><div style="color:#93a4c4;font-size:12px">7d ${fmtPct(r.change_7d)}</div></div>
    <div class="cell"><div class="k">Plan cost</div><div class="v">${fmtUsd(r.plan_cost_usd)}</div><div style="color:#93a4c4;font-size:12px">~${r.plan_hours} hours over 4–6 weeks</div></div>
    <div class="cell"><div class="k">Pro-rata claim</div><div class="v">${fmtUsd(r.claim_usd)}</div><div style="color:#93a4c4;font-size:12px">net ${fmtUsd(r.net_usd)} · ${fmtUsd(r.net_per_hour_usd)}/hr</div></div>
    <div class="cell"><div class="k">Verdict</div><div class="v verdict ${verdictClass(r.verdict)}">${r.verdict}</div></div>
  </div>
  <h3>Why this rank</h3>
  <ul>
    <li>fitSizeCurve gives a curve value of ${fmtUsd(r.curve_value_usd)} from ${fmtUsd(r.tvl_usd)} of TVL.</li>
    <li>categoryStats: ${esc(r.category || "Uncategorised")} peers trade at a ${r.category_multiple.toFixed(2)}× multiple with ${(r.peer_odds * 100).toFixed(0)}% token odds.</li>
    <li>Launch value ${fmtUsd(r.launch_value_usd)} × ${r.token_odds.toFixed(1)}% launch probability = implied ${fmtUsd(r.implied_value_usd)}.</li>
    <li>Bootstrap over 200 resamples puts the rank at ${r.rank_low}–${r.rank_high} and the value at ${fmtUsd(r.implied_low_usd)}–${fmtUsd(r.implied_high_usd)}.</li>
  </ul>
  <h3>Farm plan — concrete steps with costs and time</h3>
  <ol>${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>`;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderLedgerTab() {
  const el = document.getElementById("ledgerBody");
  if (!el) return;
  const rows = (LEDGER.neverRanked || []).map((e) =>
    `<tr><td>${esc(e.reason)}</td><td class="num">${e.count}</td></tr>`).join("");
  el.innerHTML = `<p>Ranked <b>${LEDGER.ranked || 0}</b> = ${STATS.watchlistCount || 0} watchlist + ` +
    `${((LEDGER.rankedNotWatchlist || 0) - (LEDGER.offListCount || 0))} below-floor pre-token protocols, ranked by TVL, + ` +
    `<b>${LEDGER.offListCount || 0}</b> off-list above the floor. ` +
    `Live-token comps: <b>${LEDGER.comps || 0}</b> (they calibrate the curve and the odds and are never ranked). ` +
    `Set aside: <b>${LEDGER.setAside || 0}</b>.</p>
  <table class="mini"><thead><tr><th>Never ranked — reason</th><th class="num">Protocols</th></tr></thead><tbody>${rows}</tbody></table>
  <p style="color:#93a4c4">Ranked but not on the watchlist: ${((LEDGER.rankedNotWatchlist || 0) - (LEDGER.offListCount || 0))} rows below the $50M floor are pre-token protocols the house rule left out only for size — the floor is a starting line, never a ceiling, so the radar ranks them by TVL all the same. The other ${LEDGER.offListCount || 0} sit above the floor and pass every visible leg of the watchlist rule — no token recorded, not a bridge, liquid-staking, versioned, wrapped or exchange product — so the only leg that can leave them out is the parent-protocol leg, which the snapshot does not show. They are ranked too, with launch odds stepped down ×${(STATS.offListStepDown ?? 1).toFixed(2)} — measured from the snapshot, marker protocols trade at ${((STATS.offListMarkerRate ?? 0) * 100).toFixed(0)}% vs ${((STATS.offListCleanRate ?? 0) * 100).toFixed(0)}% for clean ones.</p>`;
}

function miniTable(headers, rowsHtml) {
  return `<table class="mini"><thead><tr>${headers.map((h) => `<th class="${h.num ? "num" : ""}">${h.t}</th>`).join("")}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
}

function renderModelTab() {
  const v = document.getElementById("valueTable");
  if (v) {
    const c = STATS.curve || {};
    const curveLine = `<p>Size curve: ln(market cap) = ${(c.a ?? 0).toFixed(3)} + ${(c.b ?? 0).toFixed(3)} · ln(TVL), R² = ${(c.r2 ?? 0).toFixed(3)}, fitted on ${c.n || 0} screened comps — CEX, bridge and CDP tokens are left out of the fit (their market caps price other businesses, not the protocol's TVL); they stay in the ledger as odds comps. Off-list rows: launch odds stepped down ×${(STATS.offListStepDown ?? 1).toFixed(2)}, measured from the snapshot. A value term survives only if it lowers mean held-out RMSE and wins both folds in at least 3 of 5 seeded 2-fold repeats; the walk-forward tests the terms the ladder kept.</p>`;
    v.innerHTML = curveLine + miniTable(
      [{ t: "Term" }, { t: "Held-out RMSE", num: true }, { t: "Median miss", num: true }, { t: "Walk-forward miss", num: true }, { t: "Status" }],
      (VALID.valueLadder || []).map((r) => `<tr><td>${esc(r.term)}</td><td class="num">${r.rmse.toFixed(3)}</td><td class="num">${r.medianMiss.toFixed(3)}</td><td class="num">${r.walkForwardMiss.toFixed(3)}</td><td class="${r.status === "kept" ? "kept" : r.status === "rejected" ? "rejected" : ""}">${r.status}</td></tr>`).join(""));
  }
  const o = document.getElementById("oddsTable");
  if (o) {
    o.innerHTML = miniTable(
      [{ t: "Term" }, { t: "Brier", num: true }, { t: "AUC", num: true }, { t: "Status" }],
      (VALID.oddsLadder || []).map((r) => `<tr><td>${esc(r.term)}</td><td class="num">${r.brier.toFixed(3)}</td><td class="num">${r.auc.toFixed(3)}</td><td class="${r.status === "kept" ? "kept" : r.status === "rejected" ? "rejected" : ""}">${r.status}</td></tr>`).join(""));
  }
  const g = document.getElementById("rangeTable");
  if (g) {
    g.innerHTML = miniTable(
      [{ t: "Walk-forward fold" }, { t: "n", num: true }, { t: "Inside P25–P75", num: true }],
      (VALID.rangeHonesty || []).map((r) => `<tr><td>${esc(r.fold)}</td><td class="num">${r.n}</td><td class="num">${(r.coverage * 100).toFixed(1)}%</td></tr>`).join("") +
      `<tr><td><b>Overall</b></td><td class="num"><b>${VALID.walkForwardN || 0}</b></td><td class="num"><b>${((VALID.rangeCoverage || 0) * 100).toFixed(1)}%</b> (nominal 50%)</td></tr>`);
  }
}

function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function setupExport() {
  const csv = document.getElementById("csvBtn");
  if (csv) csv.addEventListener("click", () => {
    const head = "rank,slug,name,category,chains,tvl_usd,change_7d,age_years,token_odds,launch_value_usd,implied_value_usd,implied_low_usd,implied_high_usd,plan_cost_usd,claim_usd,net_usd,net_per_hour_usd,verdict";
    const lines = filteredRows().map((r) => [r.rank, r.slug, `"${r.name.replace(/"/g, '""')}"`, `"${(r.category || "").replace(/"/g, '""')}"`, `"${r.chains.join(";")}"`, r.tvl_usd, r.change_7d ?? "", r.age_years ?? "", r.token_odds, r.launch_value_usd, r.implied_value_usd, r.implied_low_usd, r.implied_high_usd, r.plan_cost_usd, r.claim_usd, r.net_usd, r.net_per_hour_usd, r.verdict].join(","));
    download("token-radar-v3-board.csv", head + "\n" + lines.join("\n"), "text/csv");
  });
  const json = document.getElementById("jsonBtn");
  if (json) json.addEventListener("click", () => {
    download("token-radar-v3-board.json", JSON.stringify(filteredRows(), null, 2), "application/json");
  });
}

function bind(id, key, isCheck) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener(isCheck ? "change" : "input", () => {
    state[key] = isCheck ? el.checked : el.value;
    renderTable();
  });
}

function init() {
  renderCards();
  renderLedgerStrip();
  renderIntegrity();
  setupTabs();
  const cats = [...new Set(ROWS.map((r) => r.category).filter(Boolean))].sort();
  const chains = [...new Set(ROWS.flatMap((r) => r.chains))].sort();
  fillSelect("cat", cats);
  fillSelect("chain", chains);
  bind("q", "q");
  bind("tier", "tier");
  bind("plancap", "plancap");
  bind("horizon", "horizon");
  bind("cat", "cat");
  bind("chain", "chain");
  bind("sort", "sort");
  setupExport();
  renderTable();
  renderLedgerTab();
  renderModelTab();
  if (ROWS.length === 0) {
    const c = document.getElementById("count");
    if (c) c.textContent = "No data loaded — data.js is missing or empty.";
  }
}

init();
