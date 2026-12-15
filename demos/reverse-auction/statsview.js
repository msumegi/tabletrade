/** Seller sales stats by price step: a table and a simple bar chart per product. Pure markup. */
export function statsCard(h, g) {
  const top = Math.max(1, ...g.steps.map((row) => row.units));
  const rate = g.revenue ? g.fees / g.revenue : 0;
  const bars = g.steps.map((row) => `<li><span class="bar-label">${h.money(row.price)}</span><span class="bar" aria-hidden="true"><i style="width:${Math.max(4, Math.round((row.units / top) * 100))}%"></i></span><b>${row.units}</b></li>`).join("");
  const rows = g.steps.map((row) => `<tr><th scope="row">${h.money(row.price)}</th><td>${row.units}</td><td>${row.lots}</td><td>${h.money(row.revenue)}</td></tr>`).join("");
  return `<article class="stat-card">
    <h3>${h.esc(g.title)}${g.sku ? `<span class="seller-line"> · SKU ${h.esc(g.sku)}</span>` : ""}</h3>
    <p class="range-line">Price range used: start ${h.money(g.start)}, floor ${h.money(g.floor)} · ${g.lots} finished ${g.lots === 1 ? "lot" : "lots"}</p>
    <dl class="meta kpis">
      <div><dt>Average sale price</dt><dd>${g.units ? h.money(g.avgPrice) : "none yet"}</dd></div>
      <div><dt>Sell-through</dt><dd>${g.sellThrough}%<span class="seller-line"> of ${g.offered} offered</span></dd></div>
      <div><dt>Units sold</dt><dd>${g.units}</dd></div>
      <div><dt>Revenue</dt><dd>${h.money(g.revenue)}</dd></div>
      <div><dt>Fees (demo)</dt><dd>${h.money(g.fees)}<span class="seller-line"> ${(rate * 100).toFixed(1)}% on average</span></dd></div>
      <div><dt>Revenue after fees</dt><dd>${h.money(g.net)}</dd></div>
    </dl>
    ${g.steps.length ? `<ul class="bars" aria-label="Units sold at each price">${bars}</ul>
    <div class="table-wrap"><table class="fee-table"><thead><tr><th scope="col">Price step</th><th scope="col">Units sold</th><th scope="col">Lots</th><th scope="col">Revenue</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="field-hint">No units sold yet.</p>`}
  </article>`;
}

export function statsSection(h, groups) {
  return `<section class="panel" data-tour="stats">
    <h2 class="section-title">Sales by price step</h2>
    <p class="field-hint">Per product: the price range, units sold at each price, the average sale price, sell-through, and revenue after the <a href="#/fees">demo fees</a>. Only you see this.</p>
    ${groups.length ? groups.map((g) => statsCard(h, g)).join("") : `<p class="empty">No finished lots yet. When a lot closes, its sales appear here.</p>`}
  </section>`;
}
