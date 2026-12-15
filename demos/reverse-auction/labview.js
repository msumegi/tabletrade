/**
 * Screens for the Test Lab and the seller dashboard. They only build HTML; app.js handles the taps.
 * h is the small set of helpers from app.js: esc, money, pageHead, fieldBlock, stamp, countUnits, shortDay, productTitle.
 */
import { SCENARIOS } from "./scenarios.js";
import { PERSONAS, HOUR } from "./world.js";
import { RULE_DEFAULTS } from "./autopilot.js";
import { clockOffset, nowMs } from "./clock.js";

const DAYS = 24 * HOUR;

export function offsetText() {
  const off = clockOffset();
  if (off <= 0) return "Real time";
  const days = Math.floor(off / DAYS);
  const hours = Math.round((off % DAYS) / HOUR);
  return `${days ? `${days} day${days === 1 ? "" : "s"} ` : ""}${hours ? `${hours} hour${hours === 1 ? "" : "s"} ` : ""}ahead of real time`;
}

export function clockControls(h, running) {
  const off = clockOffset();
  return `<p><strong>${h.esc(h.stamp(nowMs()))}</strong><br /><span class="seller-line">${h.esc(offsetText())}. Simulated clock. In production a server runs this around the clock.</span></p>
    <p class="field-hint">Reset the clock only puts the time back to now. It does not undo what happened: lots that opened during the fast-forward will look not-yet-open. To start fresh, load a scenario.</p>
    ${running ? `<p class="ok" role="status">Running: ${h.esc(running)}</p>` : ""}
    <div class="btn-row">
      <button type="button" class="btn" data-action="lab-adv" data-ms="${HOUR}">+1 hour</button>
      <button type="button" class="btn" data-action="lab-adv" data-ms="${DAYS}">+1 day</button>
      <button type="button" class="btn primary" data-action="lab-run">Run a week (about 20 seconds)</button>
      <button type="button" class="btn" data-action="lab-stop"${running ? "" : " disabled"}>Stop</button>
      <button type="button" class="btn" data-action="lab-realtime"${off > 0 ? "" : " disabled"}>Reset the clock only</button>
    </div>`;
}

export function labView(h, state, running) {
  const lab = state.lab;
  const groups = [
    ["People from the tour", state.users.filter((u) => u.switchable)],
    ["Sample shops (sellers)", state.users.filter((u) => u.shop && !u.switchable)],
    ["Sample buyers", state.users.filter((u) => u.persona)],
  ].filter(([, rows]) => rows.length);
  const label = (u) => `${u.name} · ${u.company}${u.persona ? " · " + (PERSONAS.find((p) => p.id === u.persona)?.label || "") : ""}`;
  const options = groups.map(([name, rows]) => `<optgroup label="${h.esc(name)}">${rows.map((u) => `<option value="${h.esc(u.id)}"${u.id === state.activeUserId ? " selected" : ""}>${h.esc(label(u))}</option>`).join("")}</optgroup>`).join("");
  const shops = state.users.filter((u) => u.shop).length;
  const buyers = state.users.filter((u) => u.persona).length;
  const demandOptions = [["0", "Off"], ["0.5", "Quiet"], ["1", "Normal"], ["1.6", "Busy"]]
    .map(([v, t]) => `<option value="${v}"${Number(lab.demand) === Number(v) ? " selected" : ""}>${t}</option>`).join("");
  const mixOptions = `<option value="mixed">A mix of all four</option>` + PERSONAS.map((p) => `<option value="${p.id}">${h.esc(p.label)}</option>`).join("");
  const me = state.users.find((u) => u.id === state.activeUserId);
  return `${h.pageHead("Test Lab")}
    <p class="screen-hint">A sandbox for trying everything. Load a scenario, play as anyone, and move the clock. All of it is sample data kept in this browser. Nothing is sent anywhere.</p>
    <p class="private"><strong>Sandbox.</strong> Right now: ${shops} sample ${shops === 1 ? "shop" : "shops"} that sell, ${buyers} sample buyers, ${state.listings.length} lots. To put everything back, load the classic demo below.</p>
    <section class="panel" data-tour="lab-scen">
      <h2 class="section-title">1. Load a scenario</h2>
      <p class="field-hint">One tap builds the whole demo again. It replaces what is on screen now.</p>
      <div class="stack">${SCENARIOS.map((row) => `<div class="scenario"><p><strong>${h.esc(row.title)}</strong></p><p class="seller-line">${h.esc(row.text)}</p><button type="button" class="btn" data-action="lab-scenario" data-id="${row.id}">Load: ${h.esc(row.title)}</button></div>`).join("")}</div>
    </section>
    <section class="panel">
      <h2 class="section-title">2. Play as anyone</h2>
      <p class="field-hint">Pick a seller to see their products, dashboard and autopilot. Pick a buyer to bid and to claim last call. You are now ${h.esc(me ? me.name : "nobody")}.</p>
      ${h.fieldBlock({ id: "lab-user", label: "Play as", hint: "Everyone in the demo is in this list.", control: `<select id="lab-user">${options}</select>` })}
      <div class="btn-row"><button type="button" class="btn primary" data-action="lab-play-as">Switch to this person</button></div>
    </section>
    <section class="panel" data-tour="lab-clock">
      <h2 class="section-title">3. Move the clock</h2>
      <p class="field-hint">Lots end, last call opens, and any autopilot that is on keeps working while the clock moves. Sample buyers bid on sample lots as it goes.</p>
      ${clockControls(h, running)}
    </section>
    <section class="panel">
      <h2 class="section-title">4. Sample buyers</h2>
      <p class="field-hint">They bid on the sample shop lots and on lots autopilot opens. They never touch the classic lots from the tour.</p>
      <div class="form-grid">
        ${h.fieldBlock({ id: "lab-demand", label: "How busy are they?", hint: "More buyers bid each hour.", control: `<select id="lab-demand" data-lab="demand">${demandOptions}</select>` })}
        ${h.fieldBlock({ id: "lab-mix", label: "Add buyers of this kind", hint: "Or a bit of each.", control: `<select id="lab-mix">${mixOptions}</select>` })}
      </div>
      <div class="btn-row"><button type="button" class="btn" data-action="lab-buyers" data-n="5">Add 5</button><button type="button" class="btn" data-action="lab-buyers" data-n="20">Add 20</button><button type="button" class="btn" data-action="lab-buyers" data-n="50">Add 50</button></div>
      <ul class="plain-list">${PERSONAS.map((p) => `<li><strong>${h.esc(p.label)}.</strong> ${h.esc(p.blurb || "")}</li>`).join("")}</ul>
    </section>
    <section class="panel">
      <h2 class="section-title">5. Make your own test store</h2>
      <p class="field-hint">Creates a store with 8 products and no lots yet, plus sample buyers if there are few. You become its owner. Then open the Dashboard, turn autopilot on, and run a week.</p>
      <div class="btn-row"><button type="button" class="btn primary" data-action="lab-store">Create my test store</button></div>
    </section>`;
}

function chart(h, series) {
  const max = Math.max(...series.map((row) => row.revenue), 0);
  if (!max) return `<p class="empty">No finished lots in the last 14 days yet. Run the clock and this fills in.</p>`;
  const bars = series.map((row, i) => {
    const hgt = Math.max(1, Math.round((row.revenue / max) * 76));
    return `<rect x="${i * 20 + 2}" y="${94 - hgt}" width="16" height="${hgt}" rx="2" fill="${row.revenue ? "#4338ff" : "#dfe2ee"}"><title>${h.esc(h.shortDay(row.day))}: ${h.esc(h.money(row.revenue))}</title></rect>`;
  }).join("");
  const total = series.reduce((sum, row) => sum + row.revenue, 0);
  const axis = `<text x="2" y="112" font-size="10" fill="#5d6378">${h.esc(h.shortDay(series[0].day))}</text><text x="280" y="112" font-size="10" fill="#5d6378" text-anchor="end">${h.esc(h.shortDay(series[series.length - 1].day))}</text><text x="280" y="10" font-size="10" fill="#5d6378" text-anchor="end">${h.esc(h.money(max))}</text><line x1="0" y1="94.5" x2="282" y2="94.5" stroke="#bfb6a5" stroke-width="0.5"/>`;
  return `<svg class="chart" viewBox="0 0 282 116" role="img" aria-label="Revenue by day for the last 14 days, ${h.esc(h.money(total))} in all. The best day was ${h.esc(h.money(max))}.">${bars}${axis}</svg>
    <p class="seller-line">Revenue by day, last 14 days, ending ${h.esc(h.shortDay(series[series.length - 1].day))}. Tallest bar ${h.esc(h.money(max))}.</p>`;
}

import { statsSection } from "./statsview.js";

export function dashboardView(h, state, user, dash, running) {
  if (user.role !== "seller") return `${h.pageHead("Dashboard")}<p class="screen-hint">The dashboard is for sellers.</p><p class="empty">Switch to a seller, or pick a sample shop in the <a href="#/lab">Test Lab</a>.</p>`;
  const rule = state.autopilot.rules[user.id];
  const r = rule || { ...RULE_DEFAULTS, pending: [] };
  const log = state.autopilot.log.filter((row) => row.sellerId === user.id).slice(0, 6);
  const digests = state.autopilot.digests.filter((row) => row.sellerId === user.id).slice(0, 3);
  const kpi = (name, value, note) => `<div><dt>${name}</dt><dd>${value}${note ? `<span class="seller-line"> ${note}</span>` : ""}</dd></div>`;
  const field = (id, name, hint, key, extra) => h.fieldBlock({ id, label: name, hint, control: `<input id="${id}" data-ap="${key}" type="number" inputmode="numeric" step="1" ${extra} value="${h.esc(r[key])}" />` });
  const pending = r.pending || [];
  return `${h.pageHead("Dashboard")}
    <p class="screen-hint">${h.esc(user.company)}: how the finished lots did. Only you see this.</p>
    <section class="panel" data-tour="kpis">
      <dl class="meta kpis">
        ${kpi("Units sold", dash.units)}
        ${kpi("Sell-through", dash.sellThrough + "%", "of units offered")}
        ${kpi("Revenue", h.money(dash.revenue))}
        ${kpi("Profit after fees", h.money(dash.profit))}
        ${kpi("Average price", dash.units ? h.money(dash.avgPrice) : "none yet", dash.units ? `start ${h.money(dash.avgStart)}, floor ${h.money(dash.avgFloor)}` : "")}
        ${kpi("Last call recovered", h.countUnits(dash.lastCallUnits))}
        ${kpi("Days to sell out", dash.daysToClear == null ? "none yet" : dash.daysToClear)}
        ${kpi("Stock left to list", dash.stock)}
        ${kpi("Lots", `${dash.lotsLive} open, ${dash.lotsClosed} finished`)}
      </dl>
      ${chart(h, dash.series)}
    </section>
    ${statsSection(h, dash.byStep || [])}
    <section class="panel">
      <h2 class="section-title">Autopilot</h2>
      <p class="callout" data-tour="autopilot"><strong>Simulated clock.</strong> A real store would have a server running this around the clock. Here it runs while you move the demo clock. It never prices below your floor, never lists more than you have, and never opens more lots than you allow.</p>
      <label class="check"><input type="checkbox" data-ap="enabled"${r.enabled ? " checked" : ""} /> ${r.enabled ? "Autopilot is on for" : "Turn autopilot on for"} ${h.esc(user.company)}</label>
      <div class="form-grid">
        ${h.fieldBlock({ id: "ap-mode", label: "How it starts lots", hint: "Approve each batch is safest. Fully automatic opens lots by itself.", control: `<select id="ap-mode" data-ap="mode"><option value="approve"${r.mode === "approve" ? " selected" : ""}>Ask me to approve each batch</option><option value="auto"${r.mode === "auto" ? " selected" : ""}>Fully automatic</option></select>` })}
        ${field("ap-hours", "Lot length in hours", "How long each lot stays open.", "lotHours", 'min="1" max="168"')}
        ${field("ap-size", "Units per lot", "Never more than you have left.", "lotSize", 'min="1"')}
        ${field("ap-live", "Most lots open at once", "A cap so it cannot flood the catalogue.", "maxLive", 'min="1" max="10"')}
        ${field("ap-start", "Start price above the reference price, %", "The high price each lot begins at.", "startPct", 'min="0" max="100"')}
        ${field("ap-floor", "Lowest price below the reference price, %", "How far it may fall.", "floorPct", 'min="0" max="60"')}
        ${field("ap-margin", "Never less than my cost plus, %", "A hard floor over your private unit cost.", "minMargin", 'min="0" max="200"')}
      </div>
      <label class="check"><input type="checkbox" data-ap="lastCall"${r.lastCall ? " checked" : ""} /> Offer leftover units at last call</label>
      <p class="field-hint">Each lot's start price drifts up to 20% either way: lower after two weak lots in a row, higher after a quick sell-out. It never goes under the floor.</p>
      ${pending.length ? `<div class="private"><strong>${pending.length} ${pending.length === 1 ? "lot is" : "lots are"} waiting for your approval.</strong> ${pending.map((row) => h.esc(h.productTitle(row.productId) + ": " + row.quantity + " units")).join("; ")}.<div class="btn-row"><button type="button" class="btn primary" data-action="ap-approve">Approve and open them</button><button type="button" class="btn" data-action="ap-skip">Skip this batch</button></div></div>` : ""}
      <h3 class="fc-sub">Run it</h3>
      ${clockControls(h, running)}
      <div class="btn-row"><button type="button" class="btn" data-action="ap-stop-all">Stop all autopilots</button></div>
      ${digests.length ? `<h3 class="fc-sub">Daily summary</h3><ul class="plain-list">${digests.map((d) => `<li><strong>${h.esc(h.shortDay(d.day))}.</strong> ${h.esc(d.text)}</li>`).join("")}</ul>` : ""}
      ${log.length ? `<h3 class="fc-sub">What autopilot did</h3><ul class="plain-list">${log.map((row) => `<li><span class="seller-line">${h.esc(h.stamp(row.t))}</span> ${h.esc(row.text)}</li>`).join("")}</ul>` : `<p class="seller-line">Nothing yet. Turn autopilot on and run the clock.</p>`}
    </section>`;
}
