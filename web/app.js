"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const nf = (v, d = 0) => v == null ? "–" : v.toLocaleString("sk-SK", { minimumFractionDigits: d, maximumFractionDigits: d });
const eur = (v, d = 0) => `${nf(v, d)} €`;
const usd = v => v == null ? "–" : `${nf(v, 2)} $`;
const pct = (v, d = 1) => v == null ? "–" : `${nf(v, d)} %`;
const big = v => v == null ? "–" : v >= 1e12 ? `${nf(v / 1e12, 2)} bil. $` : `${nf(v / 1e9, v < 1e10 ? 1 : 0)} mld. $`;

const SECTOR = {
  "Technology": "Technológie", "Consumer Cyclical": "Cyklická spotreba", "Healthcare": "Zdravotníctvo",
  "Real Estate": "Nehnuteľnosti (REIT)", "Utilities": "Energie a siete", "Communication Services": "Komunikácie",
  "Financial Services": "Financie", "Energy": "Ropa a plyn", "Basic Materials": "Materiály",
  "Industrials": "Priemysel", "Consumer Defensive": "Základná spotreba",
  "Closed-End Fund": "Uzavreté fondy",
};
const sector = r => SECTOR[r.sector] || r.sector;
const FREQ = { 52: "týždenne", 12: "mesačne", 4: "štvrťročne", 2: "polročne", 1: "ročne" };
const MONTHS = ["január", "február", "marec", "apríl", "máj", "jún", "júl", "august", "september", "október", "november", "december"];
const VERDICT = { good: ["▼", "Výhodná"], fair: ["●", "Férová"], high: ["▲", "Vysoká"] };
const FLAGS = {
  paused: ["Výplata mešká", "V dátach chýba očakávaná výplata. Dividenda mohla byť pozastavená."],
  cut: ["Zníženie do 5 rokov", "Firma za posledných 5 rokov dividendu znížila alebo vynechala."],
  payout: ["Dividenda nad zisk", "Firma vypláca viac, než zarobí, alebo je v strate."],
  highyield: ["Výnos nad 10 %", "Taký vysoký výnos často znamená, že trh čaká zníženie."],
  erosion: ["Klesajúca hodnota", "Cena ETF klesla za 3 roky o viac ako štvrtinu, výplaty môžu ísť z majetku."],
  falling: ["Prudký pokles ceny", "Cena je aspoň 35 % pod ročným maximom. Lacná môže byť oprávnene."],
  short: ["Krátka história", "Dividenda sa nepretržite vypláca menej ako 5 rokov."],
};
const SEVERE = ["paused", "cut", "payout", "highyield"];
const years = n => n >= 46 ? `${n}+` : n;   // história zdroja začína rokom 1980
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* súkromný režim */ } },
};

let DATA = null, BY = {}, shown = 50, sort = { key: "total", dir: -1 }, server = false;
let plan = store.get("renta.plan", []), undo = null;
let rules = { capital: 500000, goal: 1500, tax: 15, count: 25, ymin: 3, sector: 20, stable: true, etf: false, ...store.get("renta.rules", {}) };

/* ---------- tabuľka ---------- */
const COLS = [
  { key: "t", label: "Titul", dir: 1, val: r => r.t, cell: r => `<td class="name"><button data-open="${esc(r.t)}">${esc(r.t)}</button>${r.stable ? '<span class="tag stable" title="Aspoň 20 rokov nepretržitej výplaty bez zníženia">★ 20+</span>' : ""}<div title="${esc(r.n)}">${esc(r.n)}</div></td>` },
  { key: "total", label: "Skóre", num: 1, val: r => r.s.total, cell: r => `<td>${ring(r.s.total)}</td>` },
  { key: "yield", label: "Dividendový výnos", val: r => r.yield, cell: r => `<td><div class="yield"><b>${pct(r.yield)}</b><div class="bar"><i style="width:${Math.min(100, r.yield * 10)}%"></i></div></div></td>` },
  { key: "freq", label: "Výplaty za rok", val: r => r.freq, cell: r => `<td><div class="freq">${r.freq}× <small>${FREQ[r.freq]}</small></div><div class="months" role="img" aria-label="Mesiace: ${r.months.map(m => MONTHS[m - 1]).join(", ")}" data-tip="${r.months.map(m => MONTHS[m - 1]).join(", ")}">${MONTHS.map((_, i) => `<i class="${r.months.includes(i + 1) ? "on" : ""}"></i>`).join("")}</div></td>` },
  { key: "nocut", label: "Roky bez zníženia", num: 1, val: r => r.nocut * 100 + r.paying, cell: r => `<td class="num"><b>${years(r.nocut)}</b><div class="sub">vypláca ${years(r.paying)}</div></td>` },
  { key: "price", label: "Cena na nákup", val: r => r.s.price, cell: r => `<td>${verdict(r)}<div class="sub">${usd(r.price)}</div></td>` },
  { key: "g5", label: "Rast dividendy", num: 1, val: r => r.g5, cell: r => `<td class="num">${pct(r.g5)}<div class="sub">ročne za 5 r.</div></td>` },
  { key: "payout", label: "Výplatný pomer", num: 1, val: r => r.epsna || r.payout < 0 ? null : r.payout, cell: r => `<td class="num">${payout(r)}${!r.epsna && (r.payout < 0 || r.payout > 100) && r.fwdpayout != null ? `<div class="sub">očakávaný ${nf(r.fwdpayout)} %</div>` : ""}</td>` },
  { key: "pe", label: "P/E", num: 1, val: r => r.fpe ?? r.pe, cell: r => `<td class="num">${nf(r.fpe ?? r.pe, 1)}</td>` },
  { key: "cap", label: "Veľkosť", num: 1, val: r => r.cap, cell: r => `<td class="num">${big(r.cap)}<div class="sub">${esc(r.type === "ETF" ? "ETF" : sector(r))}</div></td>` },
  { key: "flags", label: "Varovania", val: r => -r.flags.length, cell: r => `<td>${r.flags.length ? `<span class="tag ${r.flags.some(f => SEVERE.includes(f)) ? "bad" : "warn"}" data-tip="${esc(r.flags.map(f => FLAGS[f][0]).join(", "))}">! ${esc(FLAGS[r.flags[0]][0])}${r.flags.length > 1 ? ` +${r.flags.length - 1}` : ""}</span>` : '<span class="sub">žiadne</span>'}</td>` },
];
const verdict = r => r.verdict ? `<span class="tag ${r.verdict}">${VERDICT[r.verdict].join(" ")}</span>` : '<span class="tag none">Nehodnotí sa</span>';
const payout = r => r.type === "ETF" || r.payout == null ? "–" : r.epsna ? '<span class="sub" data-tip="REIT, BDC a uzavreté fondy sa posudzujú podľa cash flow, nie podľa účtovného zisku">iná metóda</span>' : r.payout < 0 ? "strata" : pct(r.payout, 0);
const ring = v => { const c = 2 * Math.PI * 18; return `<div class="score"><svg viewBox="0 0 42 42" aria-hidden="true"><circle cx="21" cy="21" r="18"/><circle cx="21" cy="21" r="18" stroke-dasharray="${c * v / 100} ${c}"/></svg>${v}</div>`; };

const PRESETS = [
  ["Najlepšie skóre", {}, "total"],
  ["★ Stabilné 20+ za výhodnú cenu", { stable: true, verdict: "good", safe: true }, "total"],
  ["Mesačné výplaty", { freq: "12", safe: true }, "total"],
  ["Vysoký výnos bez varovaní", { ymin: "5", safe: true }, "yield"],
  ["Rastúce dividendy", { type: "Akcia", years: "10", payout: "75", safe: true }, "g5"],
  ["40+ rokov bez zníženia", { years: "40" }, "total"],
  ["Dividendové ETF", { type: "ETF", sector: "Dividendové" }, "total"],
];

function filters() {
  const f = $("#filters").elements, v = n => f[n].value, plain = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = plain(v("q").trim());
  return DATA.rows.filter(r =>
    (!q || r.t.toLowerCase().startsWith(q) || plain(r.n).includes(q)) &&
    (!v("type") || r.type === v("type")) && (!v("sector") || r.sector === v("sector")) &&
    (!v("ymin") || r.yield >= +v("ymin")) && (!v("ymax") || r.yield <= +v("ymax")) &&
    (!v("freq") || r.freq === +v("freq")) && (!v("years") || r.nocut >= +v("years")) &&
    (!v("verdict") || r.verdict === v("verdict")) &&
    (!v("payout") || (!r.epsna && r.payout != null && r.payout >= 0 && r.payout <= +v("payout"))) &&
    (!v("pe") || ((r.fpe ?? r.pe) > 0 && (r.fpe ?? r.pe) <= +v("pe"))) &&
    (!v("cap") || r.cap >= +v("cap") * 1e9) &&
    (!f.stable.checked || r.stable) && (!f.safe.checked || !r.flags.length));
}

function renderTable() {
  const col = COLS.find(c => c.key === sort.key);
  const rows = filters().sort((a, b) => {
    const x = col.val(a), y = col.val(b);
    if (x == null || y == null) return (x == null) - (y == null);
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir || b.s.total - a.s.total;
  });
  $("#head").innerHTML = '<th><span class="sr">Portfólio</span></th>' + COLS.map(c => `<th class="${c.num || c.key === "total" ? "num" : ""}" ${c.key === sort.key ? `aria-sort="${sort.dir > 0 ? "ascending" : "descending"}"` : ""}><button data-sort="${c.key}">${c.label}${c.key === sort.key ? (sort.dir > 0 ? " ↑" : " ↓") : ""}</button></th>`).join("");
  $("#rows").innerHTML = rows.slice(0, shown).map(r => `<tr data-row="${esc(r.t)}"><td class="pick">${addButton(r.t)}</td>${COLS.map(c => c.cell(r)).join("")}</tr>`).join("")
    || `<tr><td colspan="${COLS.length + 1}" class="empty">Týmto filtrom nič nevyhovuje. Skús znížiť výnos alebo zrušiť niektoré podmienky.</td></tr>`;
  $("#result-count").textContent = `Zobrazené ${nf(Math.min(shown, rows.length))} z ${nf(rows.length)} titulov`;
  $("#more").hidden = rows.length <= shown;
  $("#more").textContent = `Zobraziť ďalších ${Math.min(50, rows.length - shown)}`;
}
const addButton = t => { const on = plan.some(h => h.t === t); return `<button class="add" data-add="${esc(t)}" aria-pressed="${on}" aria-label="${on ? "Odobrať" : "Pridať"} ${esc(t)} ${on ? "z portfólia" : "do portfólia"}">${on ? "✓" : "+"}</button>`; };

function renderStats() {
  const R = DATA.rows, ys = R.map(r => r.yield).sort((a, b) => a - b);
  $("#stats").innerHTML = [
    ["Dividendové tituly", nf(R.length), `${nf(R.filter(r => r.type === "Akcia").length)} akcií, ${nf(R.filter(r => r.type === "ETF").length)} ETF`],
    ["★ Stabilné 20+ rokov", nf(R.filter(r => r.stable).length), "bez jediného zníženia"],
    ["Stabilné a za výhodnú cenu", nf(R.filter(r => r.stable && r.verdict === "good" && !r.flags.length).length), "a bez varovaní"],
    ["Stredný výnos", pct(ys[ys.length >> 1]), "polovica titulov dáva viac"],
  ].map(([a, b, c]) => `<div class="stat"><span>${a}</span><strong>${b}</strong><small>${c}</small></div>`).join("");
  const groups = t => [...new Set(R.filter(r => r.type === t).map(r => r.sector))].sort((a, b) => (SECTOR[a] || a).localeCompare(SECTOR[b] || b, "sk"));
  const sel = $("#filters").elements.sector, keep = sel.value;
  sel.innerHTML = '<option value="">Všetky</option>' + [["Akcie", "Akcia"], ["ETF", "ETF"]].map(([l, t]) => `<optgroup label="${l}">${groups(t).map(s => `<option value="${esc(s)}">${esc(SECTOR[s] || s)}</option>`).join("")}</optgroup>`).join("");
  sel.value = keep;
}

/* ---------- grafy ---------- */
function niceMax(v) { const p = 10 ** Math.floor(Math.log10(v || 1)); return [1, 1.5, 2, 3, 4, 5, 8, 10].map(k => k * p).find(k => k >= v); }
function bars(items, { h = 200, fmt, avg, every = 1 }) {
  const W = 600, L = 46, B = 22, T = 12, max = niceMax(Math.max(...items.map(i => i.v), avg || 0)), H = h - B - T, step = (W - L) / items.length, w = Math.min(26, step - 3);
  const y = v => T + H * (1 - v / max);
  return `<svg class="chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(items.map(i => `${i.l}: ${fmt(i.v)}`).join("; "))}">
    ${[0, .5, 1].map(k => `<line class="grid" x1="${L}" x2="${W}" y1="${y(max * k)}" y2="${y(max * k)}"/><text x="${L - 8}" y="${y(max * k) + 4}" text-anchor="end">${nf(max * k, max < 1 ? 2 : max < 10 ? 1 : 0)}</text>`).join("")}
    ${items.map((it, i) => { const x = L + step * i + (step - w) / 2, top = y(it.v), r = Math.min(4, y(0) - top); return `<g data-tip="${esc(it.tip || `${it.l}: ${fmt(it.v)}`)}"><rect class="hit" x="${L + step * i}" y="${T}" width="${step}" height="${H}"/>${it.v ? `<path class="b" d="M${x} ${y(0)}V${top + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y(0)}z"/>` : ""}${(items.length - 1 - i) % every ? "" : `<text x="${x + w / 2}" y="${h - 5}" text-anchor="middle">${esc(it.l)}</text>`}</g>`; }).join("")}
    ${avg ? `<line class="avg" x1="${L}" x2="${W}" y1="${y(avg)}" y2="${y(avg)}"/>` : ""}</svg>`;
}
function lineChart(hist) {
  const W = 600, h = 200, L = 46, B = 22, T = 10, v = hist.map(p => p[1]), lo = Math.min(...v), hi = Math.max(...v), pad = (hi - lo || 1) * .08;
  const x = i => L + (W - L - 6) * i / (hist.length - 1), y = p => T + (h - T - B) * (1 - (p - lo + pad) / (hi - lo + 2 * pad));
  const ticks = hist.map((p, i) => [p[0].slice(0, 4), i]).filter(([yr], i, a) => i && a[i - 1][0] !== yr);
  return `<svg class="chart" id="line" viewBox="0 0 ${W} ${h}" role="img" aria-label="Vývoj ceny za 5 rokov, od ${usd(v[0])} do ${usd(v.at(-1))}">
    ${[lo, (lo + hi) / 2, hi].map(p => `<line class="grid" x1="${L}" x2="${W}" y1="${y(p)}" y2="${y(p)}"/><text x="${L - 8}" y="${y(p) + 4}" text-anchor="end">${nf(p, hi < 20 ? 1 : 0)}</text>`).join("")}
    ${ticks.map(([yr, i]) => `<text x="${x(i)}" y="${h - 5}" text-anchor="middle">${yr}</text>`).join("")}
    <polyline class="line" points="${hist.map((p, i) => `${x(i)},${y(p[1])}`).join(" ")}"/>
    <g id="cursor" visibility="hidden"><line class="cross" y1="${T}" y2="${h - B}"/><circle class="dot" r="5"/></g></svg>`;
}
function wireLine(hist) {
  const svg = $("#line"); if (!svg) return;
  const v = hist.map(p => p[1]), lo = Math.min(...v), hi = Math.max(...v), pad = (hi - lo || 1) * .08;
  svg.onpointermove = e => {
    const b = svg.getBoundingClientRect(), i = Math.max(0, Math.min(hist.length - 1, Math.round(((e.clientX - b.left) / b.width * 600 - 46) / 548 * (hist.length - 1))));
    const cx = 46 + 548 * i / (hist.length - 1), cy = 10 + 168 * (1 - (hist[i][1] - lo + pad) / (hi - lo + 2 * pad));
    $("#cursor").setAttribute("visibility", "visible");
    const l = $("#cursor line"), c = $("#cursor circle"); l.setAttribute("x1", cx); l.setAttribute("x2", cx); c.setAttribute("cx", cx); c.setAttribute("cy", cy);
    tip(`${new Date(hist[i][0]).toLocaleDateString("sk-SK")}: ${usd(hist[i][1])}`, e.clientX, e.clientY);
  };
  svg.onpointerleave = () => { $("#cursor").setAttribute("visibility", "hidden"); $("#tip").hidden = true; };
}
function tip(text, x, y) {
  const el = $("#tip"), host = $("#detail").open ? $("#detail") : document.body;
  if (el.parentNode !== host) host.append(el);
  el.textContent = text; el.hidden = false;
  el.style.left = `${Math.max(6, Math.min(innerWidth - el.offsetWidth - 6, x + 12))}px`;
  el.style.top = `${y - el.offsetHeight - 12 < 4 ? y + 16 : y - el.offsetHeight - 12}px`;
}
document.addEventListener("pointermove", e => {
  if (e.target.closest?.("#line")) return;
  const t = e.target.closest?.("[data-tip]");
  if (t) tip(t.dataset.tip, e.clientX, e.clientY); else $("#tip").hidden = true;
});

/* ---------- detail titulu ---------- */
function openDetail(t) {
  const r = BY[t], d = $("#detail"); if (!r) return;
  const year = new Date(DATA.generated).getFullYear();
  const part = (label, v) => `<span>${label}</span><div class="bar"><i style="width:${v ?? 0}%"></i></div><b>${v ?? "–"}</b>`;
  d.innerHTML = `<div class="sheet">
    <header><div><h2 id="detail-title">${esc(r.n)}</h2><p class="sub">${esc(r.t)}, ${esc(r.ex)}, ${esc(sector(r))}</p>
      <p style="margin-top:8px">${r.stable ? '<span class="tag stable" style="margin-left:0">★ Stabilné 20+ rokov</span> ' : ""}${verdict(r)}</p></div>
      ${addButton(r.t)}<button class="close" data-close aria-label="Zavrieť">×</button></header>
    ${r.flags.length ? `<ul class="checks">${r.flags.map(f => `<li><span class="tag ${SEVERE.includes(f) ? "bad" : "warn"}">! ${FLAGS[f][0]}</span><span>${FLAGS[f][1]}</span></li>`).join("")}</ul>` : ""}
    <dl class="facts">
      <div><dt>Dividendový výnos</dt><dd>${pct(r.yield, 2)}</dd></div>
      <div><dt>Vlastný 5-ročný medián</dt><dd>${pct(r.y5, 2)}</dd></div>
      <div><dt>Dividenda na kus za rok</dt><dd>${usd(r.rate)}</dd></div>
      <div><dt>Cena</dt><dd>${usd(r.price)}</dd></div>
      <div><dt>52-týždňové rozpätie</dt><dd>${nf(r.lo, 2)} – ${usd(r.hi)}</dd></div>
      <div><dt>Posledná ex-dividenda</dt><dd>${new Date(r.last).toLocaleDateString("sk-SK")}</dd></div>
      ${r.type === "ETF" ? `<div><dt>Ročný poplatok</dt><dd>${pct(r.fee, 2)}</dd></div><div><dt>Majetok</dt><dd>${big(r.cap)}</dd></div>` : `
      <div><dt>Očakávané P/E</dt><dd>${nf(r.fpe, 1)}${r.secpe ? ` <span class="sub">sektor ${nf(r.secpe, 1)}</span>` : ""}</dd></div>
      <div><dt>Výplatný pomer</dt><dd>${payout(r)}${!r.epsna && r.fwdpayout != null ? ` <span class="sub">očakávaný ${nf(r.fwdpayout)} %</span>` : ""}</dd></div>`}
      <div><dt>Posledné zníženie</dt><dd>${r.lastcut || "nenájdené"}</dd></div>
    </dl>
    <section><h3>Vyplatené dividendy na kus podľa rokov ($)</h3>${bars(r.annual.map(([y, v]) => ({ l: String(y), v, tip: `${y}: ${usd(v)}${y === year ? " (doteraz)" : ""}` })), { fmt: usd, every: r.annual.length > 12 ? 4 : 1 })}${r.special ? '<p class="sub">Posledný rok obsahuje aj mimoriadnu dividendu, do výnosu sa nepočíta.</p>' : ""}</section>
    ${r.hist.length > 2 ? `<section><h3>Cena za 5 rokov ($)</h3>${lineChart(r.hist)}</section>` : ""}
    <section><h3>Z čoho sa skladá skóre ${r.s.total}</h3><div class="parts">${part("Kvalita dividendy", r.s.quality)}${part("Cena na nákup", r.s.price)}${part("Výška výnosu", r.s.yield)}</div></section>
    ${r.s.price == null ? "" : `<section><h3>Cena na nákup podrobne</h3><div class="parts">${part("Výnos oproti histórii", r.parts.yield)}${part("P/E oproti sektoru", r.parts.pe)}${part("Poloha v ročnom rozpätí", r.parts.range)}${part("Cena oproti 200-dňovému priemeru", r.parts.ma)}</div></section>`}
    <p><a style="color:var(--brand)" href="https://finance.yahoo.com/quote/${encodeURIComponent(r.t)}" target="_blank" rel="noopener">Otvoriť na Yahoo Finance</a></p></div>`;
  if (!d.open) d.showModal();
  d.scrollTop = 0; wireLine(r.hist);
}

/* ---------- portfólio ---------- */
const fx = () => DATA.eurusd;
const holding = (t, amount) => ({ t, shares: amount * fx() / BY[t].price, eur: amount, rate: BY[t].rate });
const value = h => BY[h.t] ? h.shares * BY[h.t].price / fx() : h.eur;
const net = h => BY[h.t] ? h.shares * BY[h.t].rate / fx() * (1 - rules.tax / 100) : 0;
function savePlan() { store.set("renta.plan", plan); $("#plan-count").hidden = !plan.length; $("#plan-count").textContent = plan.length; }
function toggle(t) {
  plan = plan.some(h => h.t === t) ? plan.filter(h => h.t !== t) : [...plan, holding(t, Math.round(rules.capital / rules.count))];
  savePlan(); $$(`[data-add="${CSS.escape(t)}"]`).forEach(b => b.outerHTML = addButton(t)); renderPlan();
}

function pickByRules(R) {
  const load = Array(13).fill(0), per = {}, chosen = [], limit = Math.max(1, Math.floor(R.count * R.sector / 100));
  let pool = DATA.rows.filter(r => r.yield >= R.ymin && !r.flags.length && r.verdict !== "high" && (!R.stable || r.stable) && (R.etf ? r.sector !== "Covered call a opčné" : r.type !== "ETF" && r.sector !== "Closed-End Fund"));
  while (chosen.length < R.count && pool.length) {
    pool = pool.filter(r => (per[r.sector] || 0) < limit);
    if (!pool.length) break;
    const mean = load.reduce((a, b) => a + b, 0) / 12 || 1;
    // slabšie mesiace dostanú najviac 8 bodov navyše, skóre ostáva rozhodujúce
    const bonus = r => 8 * r.months.reduce((s, m) => s + Math.max(0, 1 - load[m] / mean), 0) / (r.months.length || 1);
    const best = pool.reduce((a, b) => b.s.total + bonus(b) > a.s.total + bonus(a) ? b : a);
    chosen.push(best); per[best.sector] = (per[best.sector] || 0) + 1;
    best.months.forEach(m => load[m] += best.yield / best.months.length);
    pool = pool.filter(r => r !== best);
  }
  return chosen;
}

function checks(total) {
  const out = [], original = plan.reduce((s, h) => s + h.eur, 0);
  for (const h of plan) {
    const r = BY[h.t];
    if (!r) { out.push(["bad", h.t, "už nie je v dennom zozname, over dividendu ručne"]); continue; }
    if (r.rate < h.rate * .97) out.push(["bad", h.t, `dividenda klesla z ${usd(h.rate)} na ${usd(r.rate)} ročne`]);
    r.flags.filter(f => f !== "short").forEach(f => out.push([SEVERE.includes(f) ? "bad" : "warn", h.t, FLAGS[f][0].toLowerCase()]));
    const now = value(h) / total, before = h.eur / original;
    if (now > before * 1.25 && now > .03) out.push(["warn", h.t, `váha narástla z ${pct(before * 100)} na ${pct(now * 100)}, zváž vyrovnanie`]);
  }
  const per = {}; plan.forEach(h => { const s = BY[h.t] ? sector(BY[h.t]) : "Neznáme"; per[s] = (per[s] || 0) + value(h); });
  Object.entries(per).forEach(([s, v]) => { if (v / total > rules.sector / 100 + .005) out.push(["warn", s, `tvorí ${pct(v / total * 100, 0)} portfólia, tvoj limit je ${rules.sector} %`]); });
  return { out, per: Object.entries(per).sort((a, b) => b[1] - a[1]) };
}

function renderPlan(message = "") {
  const box = $("#plan"), undoBtn = undo ? '<button class="link" data-undo>Vrátiť predošlé portfólio</button>' : "";
  if (!plan.length) {
    box.innerHTML = `<div class="card empty">${message || "Portfólio je zatiaľ prázdne. Zostav ukážku podľa pravidiel, alebo pridaj tituly tlačidlom + v prehľade búrz."}<div class="actions" style="justify-content:center">${undoBtn}<label class="link" style="cursor:pointer;line-height:38px">Načítať zo súboru<input type="file" accept=".json" data-import hidden></label></div></div>`;
    return;
  }
  const total = plan.reduce((s, h) => s + value(h), 0), year = plan.reduce((s, h) => s + net(h), 0), month = year / 12;
  const months = Array(12).fill(0);
  plan.forEach(h => { const r = BY[h.t]; r?.months.forEach(m => months[m - 1] += net(h) / r.months.length); });
  const { out, per } = checks(total), weak = months.indexOf(Math.min(...months)), netYield = year / total, free = rules.capital - total;
  box.innerHTML = `${message ? `<p class="notice">${message}</p>` : ""}
    <div class="stats">
      <div class="stat"><span>Čistá renta mesačne v priemere</span><strong class="${rules.goal && month >= rules.goal ? "met" : ""}">${eur(month)}</strong><small>${eur(year)} ročne po dani ${nf(rules.tax, rules.tax % 1 ? 1 : 0)} %</small></div>
      <div class="stat"><span>Hrubý výnos portfólia</span><strong>${pct(netYield / (1 - rules.tax / 100) * 100, 2)}</strong><small>${pct(netYield * 100, 2)} po dani</small></div>
      <div class="stat"><span>Investované</span><strong>${eur(total)}</strong><small>${free >= 1 ? `voľných ${eur(free)}` : free <= -1 ? `${eur(-free)} nad kapitál` : "celý kapitál"}</small></div>
      <div class="stat"><span>Kapitál na cieľ ${eur(rules.goal)} mesačne</span><strong>${eur(Math.ceil(rules.goal * 12 / netYield / 1000) * 1000)}</strong><small>pri tomto výnose</small></div>
    </div>
    <div class="cols">
      <div class="card"><h2>Čistý príjem podľa mesiacov (€) <small>čiara je priemer, najslabší je ${MONTHS[weak]}</small></h2>${bars(months.map((v, i) => ({ l: MONTHS[i].slice(0, 3), v, tip: `${MONTHS[i]}: ${eur(v)}` })), { fmt: eur, avg: month, h: 230 })}</div>
      <div class="card"><h2>Rozloženie podľa sektorov</h2><div class="sectors">${per.map(([s, v]) => `<span>${esc(s)}</span><div class="bar"><i style="width:${v / per[0][1] * 100}%"></i></div><b>${pct(v / total * 100, 0)}</b>`).join("")}</div></div>
    </div>
    <div class="card" style="margin-bottom:16px"><h2>Kontrola portfólia <small>vyhodnotí sa po každom skene</small></h2><ul class="checks">${out.map(([c, n, m]) => `<li><span class="tag ${c}">! ${esc(n)}</span><span>${esc(m)}</span></li>`).join("") || '<li><span class="tag good">✓ V poriadku</span><span>Žiadny titul neznížil dividendu ani neprekročil tvoje limity.</span></li>'}</ul></div>
    <div class="scroll"><table><thead><tr><th><span>Titul</span></th><th class="num"><span>Suma (€)</span></th><th class="num"><span>Kusov</span></th><th class="num"><span>Podiel</span></th><th class="num"><span>Výnos</span></th><th class="num"><span>Čisté mesačne</span></th><th><span>Výplaty</span></th><th><span>Cena</span></th><th></th></tr></thead><tbody>
    ${plan.map(h => { const r = BY[h.t]; return `<tr><td class="name"><button data-open="${esc(h.t)}">${esc(h.t)}</button>${r?.stable ? '<span class="tag stable">★ 20+</span>' : ""}<div>${esc(r?.n)}</div></td><td class="num"><input type="number" min="0" step="500" value="${Math.round(value(h))}" data-amount="${esc(h.t)}" aria-label="Suma pre ${esc(h.t)} v eurách" ${r ? "" : "disabled"}></td><td class="num">${nf(h.shares, h.shares < 100 ? 1 : 0)}</td><td class="num">${pct(value(h) / total * 100)}</td><td class="num">${pct(r?.yield)}</td><td class="num"><b>${eur(net(h) / 12)}</b></td><td>${r ? COLS.find(c => c.key === "freq").cell(r).slice(4, -5) : "–"}</td><td>${r ? verdict(r) : "–"}</td><td><button class="link" data-remove="${esc(h.t)}">Odobrať</button></td></tr>`; }).join("")}</tbody></table></div>
    <div class="actions">${undoBtn}<button class="link" data-export="csv">Stiahnuť CSV</button><button class="link" data-export="json">Zálohovať do súboru</button><label class="link" style="cursor:pointer;line-height:38px">Načítať zo súboru<input type="file" accept=".json" data-import hidden></label><button class="link" data-clear>Vyprázdniť</button></div>`;
}
function replacePlan(next, message) { undo = plan; plan = next; savePlan(); renderPlan(message); renderTable(); }
function download(name, text, type) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- dáta a sken ---------- */
async function load() {
  const packed = $("#snapshot");   // samostatný index.html má dáta priamo v sebe
  if (packed) DATA = JSON.parse(packed.textContent);
  else {
    const res = await fetch("data/latest.json", { cache: "no-cache" }).catch(() => null);
    if (!res?.ok) return false;
    DATA = await res.json();
  } BY = Object.fromEntries(DATA.rows.map(r => [r.t, r]));
  renderStats(); renderTable(); savePlan(); renderPlan(); return true;
}
const when = d => new Date(d).toLocaleString("sk-SK", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
function info(next) { $("#scan-info").innerHTML = (DATA ? `Aktualizované <b>${when(DATA.generated)}</b>` : "Zatiaľ bez dát") + `<br>${next ? `Ďalší sken ${when(next)}` : $("#snapshot") ? "Uložená verzia dát" : "Sken každé ráno o 8:00"}`; }
function notice(text) { $("#notice").hidden = !text; $("#notice").textContent = text || ""; }
const status = () => $("#snapshot") ? Promise.resolve(null) : fetch("api/status").then(r => r.ok ? r.json() : null).catch(() => null);

let polling = false;
async function follow() {
  if (polling) return; polling = true;
  const btn = $("#scan"); btn.disabled = true; btn.textContent = "Prehľadávam…"; $("#progress").hidden = false; notice("");
  let s;
  while ((s = await status()) && s.running) {
    $("#scan-info").textContent = s.total ? `${s.text}: ${nf(s.done)} z ${nf(s.total)}` : `${s.text}…`;
    $("#progress i").style.width = `${s.total ? 5 + 95 * s.done / s.total : 3}%`;
    await new Promise(r => setTimeout(r, 1000));
  }
  btn.disabled = false; btn.textContent = "Prehľadať teraz"; $("#progress").hidden = true; polling = false;
  if (!s) notice("Server neodpovedá. Spusti ho znova príkazom sh start.sh.");
  else if (s.error) notice(`Sken sa nepodaril: ${s.error}`);
  await load(); info(s?.next);
}
function actionsUrl() {
  const m = location.hostname.match(/^(.+)\.github\.io$/), repo = location.pathname.split("/")[1];
  return m && repo ? `https://github.com/${m[1]}/${repo}/actions/workflows/scan.yml` : null;
}
$("#scan").onclick = async () => {
  if (server) {
    const r = await fetch("api/scan", { method: "POST", headers: { "X-Renta": "1" } }).catch(() => null);
    return r ? follow() : notice("Server neodpovedá. Spusti ho znova príkazom sh start.sh.");
  }
  const url = actionsUrl();
  if (url) { open(url, "_blank", "noopener"); notice("Na GitHube klikni na Run workflow. Nové dáta sa tu objavia asi po 3 minútach, potom stránku obnov."); }
  else notice("Sken na požiadanie funguje po spustení aplikácie príkazom sh start.sh.");
};

/* ---------- udalosti ---------- */
function tab(name) {
  for (const n of ["list", "plan"]) { $(`#view-${n}`).hidden = n !== name; $(`#tab-${n}`).setAttribute("aria-selected", n === name); }
  history.replaceState(null, "", name === "plan" ? "#renta" : location.pathname);
}
$("#tab-list").onclick = () => tab("list"); $("#tab-plan").onclick = () => tab("plan");
$("#presets").innerHTML = PRESETS.map(([l], i) => `<button type="button" data-preset="${i}" aria-pressed="${i === 0}">${l}</button>`).join("");
const pressed = i => $$("[data-preset]").forEach(b => b.setAttribute("aria-pressed", +b.dataset.preset === i));
function preset(i) {
  const f = $("#filters"); f.reset();
  Object.entries(PRESETS[i][1]).forEach(([k, v]) => { const el = f.elements[k]; el.type === "checkbox" ? el.checked = v : el.value = v; });
  sort = { key: PRESETS[i][2], dir: -1 }; shown = 50; pressed(i); if (DATA) renderTable();
}
$("#filters").oninput = () => { pressed(-1); shown = 50; if (DATA) renderTable(); };
$("#clear-filters").onclick = () => preset(0);
$("#more").onclick = () => { shown += 50; renderTable(); };

for (const el of $("#rules").elements) if (el.name) el.type === "checkbox" ? el.checked = rules[el.name] : el.value = rules[el.name];
$("#rules").oninput = e => {
  const el = e.target;
  if (el.type === "checkbox") rules[el.name] = el.checked;
  else if (el.value !== "" && el.validity.valid) rules[el.name] = +el.value;
  else return;
  store.set("renta.rules", rules); if (DATA) renderPlan();
};
$("#build").onclick = () => {
  if (!$("#rules").reportValidity() || !DATA) return;
  const picked = pickByRules(rules);
  if (!picked.length) return renderPlan("Pravidlám dnes nevyhovuje žiadny titul. Zníž minimálny výnos alebo vypni podmienku 20+.");
  replacePlan(picked.map(r => holding(r.t, rules.capital / picked.length)), picked.length < rules.count ? `Pravidlám vyhovelo iba ${picked.length} z ${rules.count} titulov. Viac ich dostaneš pri nižšom výnose alebo vyššom limite na sektor.` : "");
};

document.addEventListener("click", e => {
  const hit = a => e.target.closest(`[data-${a}]`);
  let el;
  if ((el = hit("add"))) return toggle(el.dataset.add);
  if ((el = hit("preset"))) return preset(+el.dataset.preset);
  if ((el = hit("sort"))) { const c = COLS.find(c => c.key === el.dataset.sort); sort = { key: c.key, dir: sort.key === c.key ? -sort.dir : c.dir || -1 }; shown = 50; renderTable(); return $(`[data-sort="${c.key}"]`).focus(); }
  if (hit("close") || e.target === $("#detail")) return $("#detail").close();
  if ((el = hit("open"))) return openDetail(el.dataset.open);
  if ((el = hit("row"))) return openDetail(el.dataset.row);
  if ((el = hit("remove"))) return replacePlan(plan.filter(h => h.t !== el.dataset.remove));
  if (hit("clear")) return replacePlan([]);
  if (hit("undo")) { const back = undo; undo = null; plan = back; savePlan(); renderPlan(); return renderTable(); }
  if ((el = hit("export"))) {
    if (el.dataset.export === "json") return download("renta-portfolio.json", JSON.stringify({ plan, rules }, null, 1), "application/json");
    const n = v => String(Math.round(v * 100) / 100).replace(".", ",");
    const lines = plan.filter(h => BY[h.t]).map(h => [h.t, `"${BY[h.t].n.replace(/"/g, '""')}"`, n(value(h)), n(h.shares), n(BY[h.t].yield), n(net(h) / 12)].join(";"));
    download("renta-portfolio.csv", "\ufeffTicker;Názov;Suma EUR;Kusov;Výnos %;Čisté EUR mesačne\n" + lines.join("\n"), "text/csv");
  }
});
document.addEventListener("change", async e => {
  const t = e.target.dataset.amount;
  if (t) { plan = plan.map(h => h.t === t ? holding(t, Math.max(0, +e.target.value || 0)) : h).filter(h => h.eur > 0); savePlan(); renderPlan(); }
  if ("import" in e.target.dataset && e.target.files[0]) {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      const ok = d.plan.filter(h => typeof h.t === "string" && [h.shares, h.eur, h.rate].every(v => Number.isFinite(v) && v >= 0));
      if (!ok.length) throw 0;
      replacePlan(ok.map(({ t, shares, eur, rate }) => ({ t, shares, eur, rate })));
    } catch { renderPlan("Súbor sa nepodarilo načítať. Použi zálohu vytvorenú touto aplikáciou."); }
  }
});

(async () => {
  if (location.hash === "#renta") tab("plan");
  const [ok, s] = await Promise.all([load(), status()]);
  server = !!s; info(s?.next);
  if (s?.running) follow();
  else if (!ok) { $("#rows").innerHTML = `<tr><td class="empty">Zatiaľ tu nie sú dáta. Klikni na Prehľadať teraz.</td></tr>`; if (s?.error) notice(`Sken sa nepodaril: ${s.error}`); }
  // aplikácia nechaná otvorená cez noc si ráno nové dáta načíta sama
  setInterval(async () => { const n = await status(); if (n?.running) follow(); }, 60000);
})();
