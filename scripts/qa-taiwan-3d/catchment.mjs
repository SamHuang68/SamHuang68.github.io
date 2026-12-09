// 2.11.0：集水區與洪峰流量（catchment.js）。延遲載入與選點、演算法（合成地形：V 形谷、窪地、吸附、海面出口、換粗格網重新定位、
// 內陸負值壞值、主谷截斷加出口旁支流）、規範公式手算（第 16、17、19 條）、小溪完整流程（動畫、縱剖面、洪峰流量）、
// 參數與網址（滑桿連續拖動不連續寫網址）、游標讀數、飛覽、分享與 Esc、和其他面板工具互相接手、工具列分隔線、鍵盤以畫面中央為出口、
// 大流域（立霧溪對照水利署公告面積、濁水溪集集攔河堰、大漢溪、換格網後偏小的提醒、平地提醒）、網址空欄位、單格集水區、金門、
// 讀取失敗與重試、較大範圍讀取失敗時保留上一階段、讀取中按 Esc、動畫中按 Esc 停止 canvas 播放、減少動態、手機版面
// 由 scripts/qa-taiwan-3d.mjs 執行；BASE 為子站網址，OUT 為截圖目錄，ok(name, pass, detail) 記錄結果
let BASE, OUT, ok;

const waitFor = (page, fn, arg, ms = 90000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 });

// opts.dem：在頁面內包 window.fetch（WebKit 一啟用 page.route，MapLibre 在 Worker 內的圖磚請求就會卡住），
// 用 window.__dem 控制 Terrarium 圖磚：fail（zoom ≥ fail 且 ≤ failMax 回 503）、slow（zoom ≥ slowMin 延遲毫秒）
async function open(browser, hash, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, isMobile: !!opts.mobile, hasTouch: !!opts.mobile, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const errors = [], reqs = [], pageErrors = [];
  page.on('pageerror', (e) => { errors.push(e.message); pageErrors.push(e.message); });
  // compute 的例外改走 console.warn('[basin]', …)：一併收進來，程式錯誤才不會只變成 180 秒逾時
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /^\[basin\]/.test(m.text()))) errors.push(m.text()); });
  page.on('request', (r) => { if (/catchment\.js/.test(r.url())) reqs.push(r.url().split('/').pop()); });
  if (opts.dem) {
    await page.addInitScript(() => {
      const f = window.fetch;
      window.__dem = {};
      window.fetch = (...a) => {
        const m = /terrarium\/(\d+)\//.exec(String(a[0]?.url || a[0])), d = window.__dem, z = m ? +m[1] : -1;
        if (m && d.fail != null && z >= d.fail && z <= (d.failMax ?? 99)) return Promise.resolve(new Response('', { status: 503 }));
        if (m && d.slow && z >= (d.slowMin ?? 0)) return new Promise((s) => setTimeout(s, d.slow)).then(() => f(...a));
        return f(...a);
      };
    });
  }
  await page.goto(BASE + (hash || ''), { waitUntil: 'load' });
  await waitFor(page, () => window.__tw3d && window.__tw3d.map.loaded());
  return { ctx, page, errors, reqs, pageErrors };
}

// waitForFunction 不會等條件函式回傳的 Promise，條件一律寫成同步：先把模組的 debug 放到 window
const grab = (page) => page.evaluate(async () => { window.__bsm = (await window.__tw3d.useBasin()).debug; });
// 算完：結果存在、出口是這一次的點、動畫播完
const basinDone = async (page, lon) => {
  await waitFor(page, () => window.__tw3d.bs.on || window.__tw3d.bs.picking, null, 60000);
  await grab(page);
  await waitFor(page, (x) => { const r = window.__bsm.run; return !!r.S && !r.anim && (x == null || Math.abs(r.o.lon - x) < 1e-6) && !!document.getElementById('bsOut')?.textContent; }, lon ?? null, 180000);
};
const setHash = (page, h) => page.evaluate((v) => { location.hash = v; }, h);
const summary = (page) => page.evaluate(() => {
  const r = window.__bsm.run, S = r.S;
  return { stage: r.stage, z: r.F.z, km2: +S.km2.toFixed(2), ha: Math.round(S.ha), Lt: Math.round(S.Lt), slope: Math.round(S.slope), truncated: S.truncated, cat: S.cat, dev: S.dev, P: S.P, T: S.T, auto: S.auto, lower: S.lower, short: S.short, n: r.B.n, drawn: r.drawn,
    stats: document.getElementById('profileStats').textContent, out: document.getElementById('bsOut').textContent.replace(/\s+/g, ' '), hash: location.hash };
});
// 鏡頭：算完要拉近到集水區，出口在地圖可見範圍（面板上方）。地球投影下 fitBounds 搭配大片 padding 曾停在地球全景
const framed = (page) => page.evaluate(() => {
  const r = window.__bsm.run, { F, B } = r, { G, WORLD, x0, y0 } = F, m = window.__tw3d.map, c = B.o, x = c % G, y = (c - x) / G;
  const lon = ((x0 + x + 0.5) / WORLD) * 360 - 180, n = Math.PI - (2 * Math.PI * (y0 + y + 0.5)) / WORLD, p = m.project([lon, (180 / Math.PI) * Math.atan(Math.sinh(n))]);
  const top = document.getElementById('profile').getBoundingClientRect().top;
  return { zoom: +m.getZoom().toFixed(2), pitch: Math.round(m.getPitch()), outlet: [Math.round(p.x), Math.round(p.y)], visible: p.x > 0 && p.x < innerWidth && p.y > 0 && p.y < top };
});
const settle = (page) => page.waitForFunction(() => !window.__tw3d.map.isMoving() && window.__tw3d.map.areTilesLoaded(), null, { timeout: 120000, polling: 300 });
// 集水區內（最長流路中段）與集水區外（附近 5×5 都不在集水區的陸地格）各一點，回傳螢幕座標
const probes = (page) => page.evaluate(() => {
  const r = window.__bsm.run, { F, B } = r, { G, E, WORLD, x0, y0 } = F, m = window.__tw3d.map;
  const ll = (c) => { const x = c % G, y = (c - x) / G, lon = ((x0 + x + 0.5) / WORLD) * 360 - 180, n = Math.PI - (2 * Math.PI * (y0 + y + 0.5)) / WORLD; return [lon, (180 / Math.PI) * Math.atan(Math.sinh(n))]; };
  const box = document.getElementById('profile').getBoundingClientRect();
  const onScreen = (p) => p.x > 360 && p.x < innerWidth - 80 && p.y > 80 && p.y < box.top - 20;
  const inC = B.path[Math.floor(B.path.length / 2)], pin = m.project(ll(inC));
  let pout = null;
  for (let c = 0; c < G * G && !pout; c += 7) {
    const x = c % G, y = (c - x) / G;
    if (x < 3 || y < 3 || x > G - 4 || y > G - 4 || E[c] < 50) continue;
    let near = false;
    for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) if (B.inB[c + dy * G + dx]) { near = true; break; }
    if (near) continue;
    const p = m.project(ll(c));
    if (onScreen(p)) pout = { x: p.x, y: p.y };
  }
  return { pin: { x: pin.x, y: pin.y }, pout };
});

export default async function run(browser, opts) {
  ({ base: BASE, out: OUT, ok } = opts);
  const engine = browser.browserType().name();

  // 1–11：桌面，太魯閣一帶的小溪
  {
    const { ctx, page, errors, reqs } = await open(browser, '#cam=121.6250,24.1390,13.6,0,0');
    await page.waitForTimeout(1500);
    const before = reqs.length;

    // 1. 首屏不載 catchment.js；按 W 才載入（只載一次），進入選點狀態
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('w');
    await waitFor(page, () => window.__tw3d.bs.picking, null, 30000);
    const p1 = await page.evaluate(() => ({ title: document.getElementById('profileTitle').textContent, pressed: document.getElementById('tBasin').getAttribute('aria-pressed'), cursor: document.body.classList.contains('map-cursor-pick'), body: document.body.classList.contains('profile-bs'), panel: !document.getElementById('profile').hidden }));
    ok('1 首屏不載 catchment.js，按 W 才載入並進入選點', before === 0 && reqs.length === 1 && p1.title === '集水區與洪峰流量' && p1.pressed === 'true' && p1.cursor && p1.body && p1.panel, JSON.stringify({ before, reqs, ...p1 }));

    // 2. 演算法（合成地形）：V 形谷的集水區＝第 1–80 列、第 1–99 行（碰到第 1 列，標成碰到格網邊界）；谷底挖窪地填平後不變；
    //    從 (53.5, 60.5) 吸附 4 格：半徑 4.5 內的谷底格是第 57–63 列，上游面積最大的是最下游的第 63 列；海面是出口；
    //    換到粗一倍的格網：細格出口第 80 列落在粗格第 40 列，重疊÷聯集最大的就是它（只在舊出口旁吸附 1 格會挑到下游的第 41 列）；
    //    谷底一格 −500 m（zoom 10、9 圖磚沒去坑的內陸壞值）不和格網邊界的海相連，要填平、不能當出口（舊版只剩 3,861 格）；
    //    主谷在細格網被截斷、出口上游約 100 m 有整條在細格網內的支流：粗格網（往北、往西延伸到細格網外）要選主谷出口 (125, 140)，
    //    聯集若用候選格整個上游面積，主谷會輸給支流（舊版選 (126, 138)、只有 4 km²）
    await grab(page);
    const alg = await page.evaluate(() => {
      const m = window.__bsm, G = 101;
      const mk = (g, cell, f, W = 2048, x0 = 0, y0 = 0) => { const E = new Float32Array(g * g); for (let y = 0; y < g; y++) for (let x = 0; x < g; x++) E[y * g + x] = f(x, y); return { G: g, E, K: new Float32Array(g).fill(cell), WORLD: W, x0, y0 }; };
      const vf = (x, y) => 1000 - y + 10 * Math.abs(x - 50);
      const V = mk(G, 50, vf), RV = m.flow(V), o = 80 * G + 50, BV = m.basin(V, RV, o);
      const P = mk(G, 50, (x, y) => vf(x, y) - (Math.hypot(x - 50, y - 40) < 3 ? 60 : 0)), BP = m.basin(P, m.flow(P), o);
      const sn = m.snap(V, RV, 53.5, 60.5, 4);
      const S = mk(G, 50, (x) => (x < 30 ? -5 : (x - 29) * 3)), RS = m.flow(S);
      const C = mk(51, 100, (x, y) => vf(2 * x + 0.5, 2 * y + 0.5), 1024), RC = m.flow(C);
      const rel = m.relocate(C, RC, { F: V, B: BV }, (50 + 0.5) / 2, (80 + 0.5) / 2);
      const naive = m.snap(C, RC, (50 + 0.5) / 2, (80 + 0.5) / 2, 1);
      const Ng = mk(G, 50, (x, y) => (x === 50 && y === 40 ? -500 : vf(x, y))), RN = m.flow(Ng), BN = m.basin(Ng, RN, o);
      // 支流：第 51–95 行、第 60–94 列的東西向小谷，谷底在第 77 列、往西降，在出口上游約 2 列匯入主谷
      const tf = (x, y) => (x >= 51 && x <= 95 && y >= 60 && y <= 94 ? 924 + 0.5 * (x - 50) + 10 * Math.abs(y - 77) : vf(x, y));
      const T2 = mk(G, 50, tf), BT = m.basin(T2, m.flow(T2), o);
      const C2 = mk(151, 100, (x, y) => tf(2 * (x - 100) + 0.5, 2 * (y - 100) + 0.5), 1024, -100, -100), RC2 = m.flow(C2);
      const rel2 = m.relocate(C2, RC2, { F: T2, B: BT }, (50 + 0.5) / 2 + 100, (80 + 0.5) / 2 + 100);
      return { n: BV.n, pit: BP.n, edge: BV.edge, far: [BV.far % G, Math.floor(BV.far / G)], snap: sn === 63 * G + 50, sea: RS.down[50 * G + 30] === 50 * G + 29 && RS.outlet[50 * G + 29] === 1 && RS.sea[50 * G + 29] === 1,
        rel: [rel % 51, Math.floor(rel / 51)], naive: [naive % 51, Math.floor(naive / 51)], slope: +m.meanSlope(V, BV).toFixed(2),
        neg: BN.n, negOutlet: RN.outlet[40 * G + 50], trunc: { edge: BT.edge, rel: [rel2 % 151, Math.floor(rel2 / 151)], km2: +(RC2.acc[rel2] / 1e6).toFixed(1) } };
    });
    ok('2 演算法：V 形谷、窪地填平、吸附、海面出口、換粗格網重新定位、內陸負值不當出口、截斷主谷不接到支流', alg.n === 80 * 99 && alg.pit === 80 * 99 && alg.edge && alg.far[1] === 1 && alg.snap && alg.sea && alg.rel[0] === 25 && alg.rel[1] === 40 && alg.slope > 19.5 && alg.slope < 20.5 &&
      alg.neg === 80 * 99 && alg.negOutlet === 0 && alg.trunc.edge && alg.trunc.rel[0] === 125 && alg.trunc.rel[1] === 140 && alg.trunc.km2 > 150,
      JSON.stringify(alg));

    // 3. 規範公式手算：第 16 條無因次降雨強度（P 2,500 mm、25 年、60 分）、第 19 條集流時間（集水區漫地流 300 m、開發坡面 100 m）、
    //    第 17 條合理化公式。另做和程式寫法無關的檢查：25 年、60 分的強度應接近 I₆₀²⁵（比值 1.0–1.1）；延時越長越小、重現期越長越大。
    //    洪峰流量格式：9.97 顯示「10」、不到 1 m³/s 取兩位有效數字（不顯示「0.0」）
    const f3 = await page.evaluate(() => {
      const m = window.__bsm, sq = (v) => v * v, P = 2500;
      const hand = sq(P / (25.29 + 0.094 * P)) * (sq(P / (42.89 + 1.33 * P)) + sq(P / (-65.33 + 1.836 * P)) * Math.log10(25)) * sq(P / (-189.96 + 0.31 * P)) / (60 + 55) ** sq(P / (-381.71 + 1.45 * P));
      const tc = m.concTime(2300, 200, 0.3), W = 72 * (0.2 / 2) ** 0.6;
      const dev = m.concTime(2300, 200, 0.3, 100), Wd = 72 * (0.2 / 2.2) ** 0.6;
      const ratio = [1000, 2500, 5000].map((p) => +(m.intensity(p, 25, 60) / sq(p / (25.29 + 0.094 * p))).toFixed(4));
      const mono = [1000, 2500, 5000].every((p) => m.intensity(p, 25, 10) > m.intensity(p, 25, 60) && m.intensity(p, 25, 60) > m.intensity(p, 25, 120) && m.intensity(p, 10, 60) < m.intensity(p, 50, 60) && m.intensity(p, 50, 60) < m.intensity(p, 100, 60));
      return { I: m.intensity(2500, 25, 60), hand, t1: tc.t1, t2: tc.t2, t2hand: (2 / W) * 60, dt1: dev.t1, dt2: dev.t2, dt2hand: (2.2 / Wd) * 60, Q: m.rational(0.8, 100, 500), I100: m.intensity(2500, 100, 60), I10m: m.intensity(2500, 25, 10),
        ratio, mono, fq: [9.97, 99.7, 0.021, 0.0449, 3.21].map(m.fmtQ) };
    });
    ok('3 規範公式與手算一致（降雨強度、集流時間含開發坡面 100 m、合理化公式、洪峰流量格式）', Math.abs(f3.I - f3.hand) < 1e-9 && Math.abs(f3.t1 - 300 / 0.3 / 60) < 1e-9 && Math.abs(f3.t2 - f3.t2hand) < 1e-9 && Math.abs(f3.Q - 0.8 * 100 * 500 / 360) < 1e-9 && f3.I100 > f3.I && f3.I10m > f3.I &&
      Math.abs(f3.dt1 - 100 / 0.3 / 60) < 1e-9 && Math.abs(f3.dt2 - f3.dt2hand) < 1e-9 && f3.ratio.every((r) => r > 1 && r < 1.1) && f3.mono && f3.fq.join('|') === '10|100|0.021|0.045|3.2',
      JSON.stringify(f3));

    // 4. 點溪流：集水區從出口長出來（動畫），算完畫出縱剖面、出口與最遠點；面積在合理化公式範圍內，顯示洪峰流量
    await settle(page);
    const pt = await page.evaluate(() => { const p = window.__tw3d.map.project([121.625, 24.139]); return { x: p.x, y: p.y }; });
    await page.mouse.click(pt.x, pt.y);
    const anim = await page.evaluate(() => new Promise((r) => { const t0 = performance.now(); const f = () => { const run = window.__bsm.run; if (run.anim) r(true); else if (run.S && !run.anim && run.drawn > 0) r(false); else if (performance.now() - t0 > 60000) r(null); else requestAnimationFrame(f); }; f(); }));
    await basinDone(page);
    const s4 = await summary(page);
    const fx = await page.evaluate(() => {
      const feats = window.__tw3d.map.getSource('basin-fx').serialize().data.features || [];
      const c = window.__bsm.canvas, px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let ink = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 0) ink++;
      return { kinds: feats.map((f) => f.properties.kind).sort().join(','), svg: !!document.querySelector('#profile svg.bs-prof polyline'), ride: !document.getElementById('bsRide').hidden, vis: window.__tw3d.map.getLayoutProperty('basin', 'visibility'), ink: +(ink / (c.width * c.height)).toFixed(3) };
    });
    // 面板上的 Qp 要和 hydro() 的下限、上限依序一致（測試自己照規則格式化：≥99.5 千分位整數、≥9.95 整數、≥0.995 一位小數、其餘兩位有效數字）
    const fq = (q) => (q >= 99.5 ? Math.round(q).toLocaleString('zh-TW') : q >= 9.95 ? q.toFixed(0) : q >= 0.995 ? q.toFixed(1) : q.toPrecision(2));
    const h4 = await page.evaluate(() => { const S = window.__bsm.run.S, h = window.__bsm.hydro(), m = window.__bsm, cat = m.CATS[S.cat];
      const slow = m.concTime(S.Lt, S.e300 - S.eOut, 0.3).tc, Qlo = m.rational(cat.c[0], m.intensity(S.P, S.T, slow), S.ha);
      return { ok: h.ok, Qlo: h.Qlo, QloHand: Qlo, Qhi: h.Qhi, auto: S.auto }; });
    const qp4 = /洪峰流量 Qp\s*([\d.,]+)–([\d.,]+) m³\/s/.exec(s4.out);
    ok('4 點溪流：動畫長出集水區、縱剖面、出口與最遠點、洪峰流量與手算一致；網址的集水區狀況在預選時留空', anim === true && s4.stage === 0 && s4.ha > 80 && s4.ha < 400 && s4.drawn === s4.n && fx.kinds === 'far,outlet,path' && fx.svg && fx.ride && fx.vis === 'visible' && fx.ink > 0.01 &&
      h4.ok && Math.abs(h4.Qlo - h4.QloHand) < 1e-9 && !!qp4 && qp4[1] === fq(h4.Qlo) && qp4[2] === fq(h4.Qhi) && h4.auto && /依平均坡度預選/.test(s4.out) && /^#basin=121\.\d{6},24\.\d{6},2500,25,,0$/.test(s4.hash),
      JSON.stringify({ anim, ...s4, fx, h4, qp: qp4 && qp4.slice(1) }));

    // 5. 參數：年雨量、重現期距、集水區狀況、開發狀態；結果與網址同步，每改一個控制項就量一次洪峰。
    //    年雨量滑桿連送 151 次 input（WebKit 10 秒內 replaceState 超過 100 次會丟例外）：數字跟著最後一個值，拖動中不寫網址，停手後才寫一次；
    //    滑桿念得出單位。開發中：漫地流改用開發坡面上限 100 m
    const q0 = h4.Qhi;
    const burst = await page.evaluate(async () => {
      const s = document.getElementById('bsP'), orig = history.replaceState;
      let calls = 0;
      history.replaceState = function (...a) { calls++; return orig.apply(this, a); };
      try {
        for (let i = 0; i < 150; i++) { s.value = String(1000 + ((i * 700) % 4100)); s.dispatchEvent(new Event('input', { bubbles: true })); }
        s.value = '3000'; s.dispatchEvent(new Event('input', { bubbles: true }));
        const during = calls, out = document.getElementById('bsOut').textContent, vt = s.getAttribute('aria-valuetext'), q = window.__bsm.hydro().Qhi;
        await new Promise((r) => setTimeout(r, 900));
        return { during, after: calls, out: /年雨量 3,000 mm/.test(out), vt, q, hash: location.hash };
      } finally { history.replaceState = orig; }
    });
    await page.click('[data-bs-t="100"]');
    const q100 = await page.evaluate(() => window.__bsm.hydro().Qhi);
    await page.click('[data-bs-cat="3"]');
    await page.click('[data-bs-dev="2"]');
    const s5 = await summary(page);
    const p5 = await page.evaluate(() => { const h = window.__bsm.hydro(); return { pressed: ['t', 'cat', 'dev'].map((k) => document.querySelector(`[data-bs-${k}][aria-pressed="true"]`)?.textContent).join('|'), pv: document.getElementById('bsPv').textContent, lim: h.lim, t1: h.slow.t1 }; });
    ok('5 參數改年雨量（連續拖動不連續寫網址）、重現期距、集水區狀況、開發狀態（開發坡面 100 m），結果與網址同步', burst.during === 0 && burst.after === 1 && burst.out && burst.vt === '3,000 毫米' && /,3000,25,,0$/.test(burst.hash) &&
      burst.q > q0 && q100 > burst.q && s5.P === 3000 && s5.T === 100 && s5.cat === 3 && s5.dev === 2 && /C 1\.00，開發中・平坦耕地）/.test(s5.out) && !/依平均坡度預選/.test(s5.out) && /,3000,100,3,2$/.test(s5.hash) &&
      p5.pressed === '100 年|平坦耕地|開發中' && p5.pv === '3,000 mm' && p5.lim === 100 && p5.t1 <= 100 / 0.3 / 60 + 1e-9 && /漫地流 100 m（開發坡面上限）/.test(s5.out),
      JSON.stringify({ q0, burst, q100, ...s5, p5 }));

    // 6. 游標讀數：集水區內顯示上游面積與到出口的距離；集水區外標明不在。
    //    算完地圖傾斜 45°，峽谷底的流路會被前方山脊擋住（游標讀到的是山脊，這是對的）；轉成俯視再量
    await page.evaluate(() => window.__tw3d.map.jumpTo({ pitch: 0 }));
    await settle(page);
    const pr = await probes(page);
    await page.mouse.move(pr.pin.x, pr.pin.y);
    await page.waitForTimeout(300);
    const cin = await page.textContent('#bsCursor');
    let cout = null;
    if (pr.pout) { await page.mouse.move(pr.pout.x, pr.pout.y); await page.waitForTimeout(300); cout = await page.textContent('#bsCursor'); }
    ok('6 游標讀數：集水區內外', /上游集水 [\d.,]+ 公頃/.test(cin) && /在集水區內，沿流路到出口 [\d.]+ km/.test(cin) && /不在這個集水區/.test(cout || ''), JSON.stringify({ pr, cin, cout }));

    // 7. 沿最長流路飛覽：借用旅遊模組的自訂飛覽
    await page.click('#bsRide');
    await waitFor(page, () => window.__tw3d.ride.on, null, 30000);
    const r7 = await page.evaluate(() => ({ on: window.__tw3d.ride.on, mode: window.__tw3d.ride.mode, title: document.getElementById('playerTour')?.textContent || '' }));
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Escape');
    await waitFor(page, () => !window.__tw3d.ride.on, null, 15000).catch(() => {});
    ok('7 沿最長流路飛覽', r7.on && /集水區最長流路飛覽/.test(r7.title), JSON.stringify(r7));

    // 8. 分享帶 #basin=（含參數）；Esc 收掉圖層、面板與網址
    await setHash(page, '#basin=121.6250,24.1390,2800,50,1,1');
    await basinDone(page, 121.625);
    await page.evaluate(() => {
      const c = navigator.clipboard || {};
      c.writeText = async (u) => { window.__shared = u; };
      if (!navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: c, configurable: true });
    });
    await page.click('#tShare');
    await waitFor(page, () => !!window.__shared, null, 10000);
    const share = await page.evaluate(() => window.__shared);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const h8 = await page.evaluate(() => ({ on: window.__tw3d.bs.on, vis: window.__tw3d.map.getLayoutProperty('basin', 'visibility'), hash: location.hash, panel: document.getElementById('profile').hidden, body: document.body.classList.contains('profile-bs'), pressed: document.getElementById('tBasin').getAttribute('aria-pressed') }));
    // 網址經緯度存 6 位小數（重開時吸附到同一格）
    ok('8 網址開啟帶參數、分享帶 #basin=；Esc 收掉', /\/taiwan-3d-map\/#basin=121\.625000,24\.139000,2800,50,1,1$/.test(share) && !h8.on && h8.vis === 'none' && h8.hash === '' && h8.panel && !h8.body && h8.pressed === 'false', JSON.stringify({ share, h8 }));

    // 9. 和其他工具互相接手：集水區開著時按 V，集水區收掉；再按 W 換回來，可視範圍收掉；工具鈕再按一次就關
    await setHash(page, '#basin=121.6250,24.1390');
    await basinDone(page, 121.625);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('v');
    await waitFor(page, () => window.__tw3d.vs.picking, null, 30000);
    const a = await page.evaluate(() => ({ on: window.__tw3d.bs.on, vis: window.__tw3d.map.getLayoutProperty('basin', 'visibility'), title: document.getElementById('profileTitle').textContent, body: document.body.classList.contains('profile-bs'), pressed: document.getElementById('tBasin').getAttribute('aria-pressed') }));
    await page.keyboard.press('w');
    await waitFor(page, () => window.__tw3d.bs.picking, null, 30000);
    const b = await page.evaluate(() => ({ vs: window.__tw3d.vs.picking, view: document.getElementById('tView').getAttribute('aria-pressed'), title: document.getElementById('profileTitle').textContent }));
    await page.click('#tBasin');
    await page.waitForTimeout(300);
    const c = await page.evaluate(() => ({ picking: window.__tw3d.bs.picking, panel: document.getElementById('profile').hidden, pressed: document.getElementById('tBasin').getAttribute('aria-pressed') }));
    ok('9 與可視範圍互相接手；工具鈕再按一次關閉', !a.on && a.vis === 'none' && a.title === '可視範圍' && !a.body && a.pressed === 'false' && !b.vs && b.view === 'false' && b.title === '集水區與洪峰流量' && !c.picking && c.panel && c.pressed === 'false',
      JSON.stringify({ a, b, c }));

    // 10. 工具列 14 顆：集水區在落雨順流與海嘯之間；分隔線仍在「匯出畫面」之前
    const t10 = await page.evaluate(() => {
      const ids = [...document.querySelectorAll('.tools > .tool')].map((b) => b.id);
      const sep = ids.filter((id) => getComputedStyle(document.getElementById(id), '::before').content !== 'none' && getComputedStyle(document.getElementById(id), '::before').content !== 'normal');
      return { n: ids.length, at: ids.indexOf('tBasin'), next: ids[ids.indexOf('tBasin') + 1], prev: ids[ids.indexOf('tBasin') - 1], sep };
    });
    ok('10 工具列 14 顆、集水區鈕位置、分隔線位置', t10.n === 14 && t10.prev === 'tRain' && t10.next === 'tWave' && t10.sep.join(',') === 'tCompass,tPitch,tShot', JSON.stringify(t10));

    // 17. 鍵盤與螢幕閱讀器：選點面板有「以畫面中央為出口」，用 Tab 到這顆鈕、按 Enter 就以地圖中央算集水區
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('w');
    await waitFor(page, () => window.__tw3d.bs.picking, null, 30000);
    await settle(page);
    const c17 = await page.evaluate(() => { const b = document.getElementById('bsCenter'), c = window.__tw3d.map.getCenter(); return { btn: !!b && b.tagName === 'BUTTON' && b.closest('[role=group]')?.getAttribute('aria-label') === '集水區出口', lon: c.lng, lat: c.lat }; });
    await page.focus('#bsCenter');
    await page.keyboard.press('Enter');
    await basinDone(page, c17.lon);
    const s17 = await summary(page);
    ok('17 鍵盤：以畫面中央為出口算出集水區', c17.btn && s17.n > 0 && /集水面積/.test(s17.stats) && s17.hash.startsWith('#basin='), JSON.stringify({ c17, stats: s17.stats, n: s17.n, hash: s17.hash }));

    ok(`11 小溪流程無 JS 錯誤（${engine}）`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 12–13、18：大流域。立霧溪出海口對照水利署公告 616.30 km²；濁水溪點在集集攔河堰附近的主河道，要升到 zoom 9。
  //        集集攔河堰集水面積有兩個官方數字：水利署中區水資源分署「濁水溪」頁的壩堰資料表 2,304 km²；集集攔河堰網站「水源運用」頁 2,034 km²，
  //        兩頁都沒寫定義，查不到差異的說明（2,304 − 霧社 219 − 明湖 37 − 日月潭 17 ≈ 2,031，可能是扣除上游水庫集水區的另一種定義，也可能是誤植）。
  //        這裡對照 2,304 km²、差 5% 內，並驗分水嶺兩側的地點；平地出口提醒
  {
    const { ctx, page, errors } = await open(browser, '#basin=121.6631,24.1391');
    await basinDone(page, 121.6631);
    const ly = await summary(page);
    await settle(page);
    ly.cam = await framed(page);
    ok('12 立霧溪出海口：自動換較粗格網，面積與公告 616.30 km² 差 5% 內、不估洪峰；鏡頭框住集水區', ly.stage >= 1 && !ly.truncated && Math.abs(ly.km2 - 616.3) / 616.3 < 0.05 && ly.Lt > 40000 && ly.Lt < 65000 && /超過 1,000 公頃/.test(ly.out) &&
      ly.cam.zoom > 8 && ly.cam.zoom < 12 && ly.cam.visible, JSON.stringify(ly));
    await page.screenshot({ path: `${OUT}/basin-liwu-${engine}.png` });
    await setHash(page, '#basin=120.7665,23.8161');
    await basinDone(page, 120.7665);
    const zs = await summary(page);
    zs.sides = await page.evaluate(() => {
      const { F, B } = window.__bsm.run, cell = (lon, lat) => { const sn = Math.sin((lat * Math.PI) / 180); return Math.floor((0.5 - Math.log((1 + sn) / (1 - sn)) / (4 * Math.PI)) * F.WORLD - F.y0) * F.G + Math.floor(((lon + 180) / 360) * F.WORLD - F.x0); };
      const at = { 玉山北峰: [120.96, 23.5], 信義: [120.86, 23.7], 日月潭: [120.913, 23.857], 埔里: [120.965, 23.968], 阿里山: [120.8, 23.51], 草屯: [120.68, 23.97] };
      return Object.fromEntries(Object.entries(at).map(([k, [lon, lat]]) => [k, !!B.inB[cell(lon, lat)]]));
    });
    await setHash(page, '#basin=120.2854,23.8540');
    await basinDone(page, 120.2854);
    const flat = await summary(page);
    const inside = ['玉山北峰', '信義', '日月潭'].every((k) => zs.sides[k]) && !['埔里', '阿里山', '草屯'].some((k) => zs.sides[k]);
    ok('13 濁水溪集集攔河堰附近升到 zoom 9、面積與 2,304 km² 差 5% 內、分水嶺兩側地點正確；平地出口提醒地形格網分不出流向', zs.stage === 2 && zs.z === 9 && !zs.truncated && Math.abs(zs.km2 - 2304) / 2304 < 0.05 && inside && flat.slope < 5 && /平均坡度不到 5%/.test(flat.out) && !/平均坡度不到/.test(ly.out) && errors.length === 0,
      JSON.stringify({ zs: { stage: zs.stage, z: zs.z, km2: zs.km2, Lt: zs.Lt, sides: zs.sides }, flat: { km2: flat.km2, slope: flat.slope, warn: /平均坡度不到 5%/.test(flat.out) }, errors: errors.slice(0, 3) }));

    // 18. 換格網的兩種錯：
    //     集集攔河堰堰址座標（維基百科）：z12 集水區碰到邊界，z10 重新定位若用候選格整個上游面積算聯集，會接到堰塘北岸 118 km² 的支流；
    //     大漢溪石門水庫下游：z10 圖磚沒去坑，內陸 −387 m 的壞值格若當成出口，上游整片被吸走，只剩 0.8 km²（石門水庫公告集水面積約 763 km²）；
    //     秀姑巒溪支流口：z12 與 z10 河道接不上，最後結果比 z12 已知的下限還小，面板要提醒可能偏小
    const big = {};
    for (const [k, lon, lat] of [['weir', 120.7642, 23.8203], ['dahan', 121.2655, 24.81], ['mismatch', 121.3788, 23.4839]]) {
      await setHash(page, `#basin=${lon},${lat}`);
      await basinDone(page, lon);
      const s = await summary(page);
      big[k] = { stage: s.stage, km2: s.km2, truncated: s.truncated, lower: s.lower ? +(s.lower / 1e6).toFixed(1) : 0, warn: /可能偏小/.test(s.out) };
    }
    ok('18 換格網：堰址不接到支流（對照 2,304 km²）、大漢溪不被內陸壞值吸走、結果比細格網下限小時提醒', big.weir.stage === 2 && Math.abs(big.weir.km2 - 2304) / 2304 < 0.05 && !big.weir.warn &&
      big.dahan.km2 > 700 && big.dahan.km2 < 800 && !big.dahan.warn && big.mismatch.lower > 40 && big.mismatch.km2 < big.mismatch.lower && big.mismatch.warn && errors.length === 0,
      JSON.stringify({ big, errors: errors.slice(0, 3) }));
    await ctx.close();
  }

  // 14：減少動態：不播動畫，直接畫出整個集水區
  {
    const { ctx, page, errors } = await open(browser, '#cam=121.6250,24.1390,12,0,0', { reduced: true });
    await page.evaluate(() => { location.hash = '#basin=121.6250,24.1390'; });
    await waitFor(page, () => window.__tw3d.bs.on, null, 60000);
    await grab(page);
    const sawAnim = await page.evaluate(() => new Promise((r) => { const t0 = performance.now(); const f = () => { const run = window.__bsm.run; if (run.anim) r(true); else if (run.S && run.drawn === run.B.n) r(false); else if (performance.now() - t0 > 60000) r(null); else requestAnimationFrame(f); }; f(); }));
    ok('14 減少動態：不播動畫，直接畫出結果', sawAnim === false && errors.length === 0, JSON.stringify({ sawAnim, errors: errors.slice(0, 3) }));
    await ctx.close();
  }

  // 15–16：手機 375 寬
  {
    const { ctx, page, errors } = await open(browser, '#basin=121.6250,24.1390', { viewport: { width: 375, height: 812 }, mobile: engine !== 'firefox' });
    await basinDone(page, 121.625);
    await settle(page);
    const lay = await page.evaluate(() => {
      const W = innerWidth, box = document.getElementById('profile').getBoundingClientRect();
      const bad = [...document.querySelectorAll('#profile button, #profile input, #profile svg, #profile dl, #profile p')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect()).filter((r) => r.left < -1 || r.right > W + 1).length;
      return { W, box: [Math.round(box.left), Math.round(box.right)], bad, scroll: document.documentElement.scrollWidth > W };
    });
    lay.cam = await framed(page);
    // 面板開著時工具列停在面板上方、可以捲動，不壓住面板關閉鈕；捲到底「分享」點得到（等載入遮罩完全淡出再量）
    await waitFor(page, () => getComputedStyle(document.getElementById('veil')).visibility === 'hidden', null, 30000);
    lay.tb = await page.evaluate(() => {
      const T = document.querySelector('.tools'), close = document.getElementById('profileClose'), sh = document.getElementById('tShare');
      const at = (el) => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2)); };
      const hit = at(close);
      T.scrollTop = T.scrollHeight;
      const share = at(sh);
      T.scrollTop = 0;
      return { toolsB: Math.round(T.getBoundingClientRect().bottom), panelT: Math.round(document.getElementById('profile').getBoundingClientRect().top), closeHit: hit, shareAfterScroll: share };
    });
    await page.screenshot({ path: `${OUT}/basin-375-${engine}.png` });
    ok('15 手機 375 寬：面板不超出、不用橫向捲動、鏡頭拉近到集水區；工具列不壓面板關閉鈕', lay.bad === 0 && !lay.scroll && lay.cam.zoom > 11 && lay.cam.pitch === 30 && lay.cam.visible && lay.tb.toolsB <= lay.tb.panelT && lay.tb.closeHit && lay.tb.shareAfterScroll, JSON.stringify(lay));
    // 手機沒有游標：點地圖讀數
    const pin = await page.evaluate(() => {
      const { F, B } = window.__bsm.run, { G, WORLD, x0, y0 } = F, c = B.path[Math.floor(B.path.length / 2)], x = c % G, y = (c - x) / G;
      const lon = ((x0 + x + 0.5) / WORLD) * 360 - 180, n = Math.PI - (2 * Math.PI * (y0 + y + 0.5)) / WORLD, p = window.__tw3d.map.project([lon, (180 / Math.PI) * Math.atan(Math.sinh(n))]);
      return { x: p.x, y: p.y };
    });
    await page.mouse.click(pin.x, pin.y);
    await page.waitForTimeout(400);
    const cur = await page.textContent('#bsCursor');
    ok('16 手機點地圖讀上游集水面積、無 JS 錯誤', /上游集水/.test(cur) && errors.length === 0, JSON.stringify({ pin, cur, errors: errors.slice(0, 3) }));
    await ctx.close();
  }

  // 19：網址空欄位當成省略（年雨量 2,500 mm、依坡度預選），重新整理後仍標「依平均坡度預選」；錯誤網址回到選點；
  //     只有出口一格的集水區（基隆外海的雜訊像素）縱剖面不出現 NaN；金門可以算
  {
    const { ctx, page, errors } = await open(browser, '#cam=121.6250,24.1390,12,0,0');
    await setHash(page, '#basin=121.6250,24.1390,,50');
    await basinDone(page, 121.625);
    const a = await summary(page);
    // 重新整理會取消舊頁面進行中的圖磚請求：WebKit 記成「due to access control checks」，Firefox 記成 NetworkError／aborted（同 travel-smoke）。
    // 只排除舊頁面卸載期間（到新頁面開始載入為止）的這幾種訊息，新頁面自己的錯誤照算
    const n0 = errors.length;
    await page.reload({ waitUntil: 'commit' });
    errors.push(...errors.splice(n0).filter((e) => !/NetworkError when attempting to fetch resource|The operation was aborted|Load failed|due to access control checks|error occured reading the Blob argument/.test(e)));
    await page.waitForLoadState('load');
    await waitFor(page, () => window.__tw3d && window.__tw3d.map.loaded());
    await basinDone(page, 121.625);
    const b = await summary(page);
    await setHash(page, '#basin=abc');
    await waitFor(page, () => window.__tw3d.bs.picking, null, 30000);
    await setHash(page, '#basin=121.69367,25.22218');
    await basinDone(page, 121.69367);
    const one = await page.evaluate(() => { const svg = document.querySelector('#profile svg.bs-prof'); return { n: window.__bsm.run.B.n, svg: !!svg, nan: /NaN/.test(svg?.outerHTML || ''), axis: svg?.querySelectorAll('text').length || 0 }; });
    await setHash(page, '#basin=118.41,24.45');
    await basinDone(page, 118.41);
    const km = await summary(page);
    ok('19 網址空欄位用預設值、重新整理仍標預選；錯誤網址回選點；單格集水區無 NaN；金門可算', a.P === 2500 && a.T === 50 && a.auto && /依平均坡度預選/.test(a.out) && /^#basin=121\.625000,24\.139000,2500,50,,0$/.test(a.hash) &&
      b.auto && b.T === 50 && /依平均坡度預選/.test(b.out) && one.n === 1 && one.svg && !one.nan && one.axis === 4 && km.n > 0 && /集水面積/.test(km.stats) && errors.length === 0,
      JSON.stringify({ a: { P: a.P, T: a.T, auto: a.auto, hash: a.hash }, b: { auto: b.auto, T: b.T, hash: b.hash }, one, km: { km2: km.km2, stats: km.stats }, errors: errors.slice(0, 3) }));
    await ctx.close();
  }

  // 20–23：讀取失敗與取消（在頁面內包 fetch 讓 Terrarium 圖磚失敗或變慢；鏡頭停在 zoom 7，地圖自己的地形圖磚不受影響）
  {
    const { ctx, page, errors, pageErrors } = await open(browser, '#cam=121.6000,24.0000,7,0,0', { dem: true });
    // 20. 第 1 階段讀取失敗：面板留「再試一次」，恢復後重試成功（失敗的圖磚沒有留在快取裡）
    // 開頁後 900 ms 的 go() 會再套用一次網址：太快改網址，同一個 #basin= 會算兩次，第二次把第一次的重試鈕換掉（Firefox 重現）。
    // 實際使用時開場畫面（#veil）擋住操作到 go() 之後，所以等它收起再改網址
    await waitFor(page, () => getComputedStyle(document.getElementById('veil')).visibility === 'hidden', null, 30000);
    await page.evaluate(() => { window.__dem = { fail: 12 }; });
    await setHash(page, '#basin=121.6250,24.1390');
    await waitFor(page, () => !!document.getElementById('bsRetry'), null, 60000);
    await grab(page);
    const f20 = await page.evaluate(() => ({ stats: document.getElementById('profileStats').textContent, S: !!window.__bsm.run.S }));
    // Firefox 的 console 文字只寫「[basin] Error」，不含錯誤訊息；Chromium、WebKit 寫「[basin] Error: DEM 503 …」
    const warned = errors.filter((e) => /^\[basin\] (.*DEM 503|Error$)/.test(e)).length;
    await page.evaluate(() => { window.__dem = {}; });
    await page.click('#bsRetry');
    await basinDone(page, 121.625);
    const r20 = await summary(page);
    ok('20 讀取失敗留重試鈕，恢復後再試一次成功', /讀取失敗/.test(f20.stats) && !f20.S && warned >= 1 && r20.n > 0 && r20.hash.startsWith('#basin=121.625000'),
      JSON.stringify({ f20, warned, r20: { km2: r20.km2, hash: r20.hash } }));

    // 21. 較大範圍（z10）讀取失敗：保留 z12 已算好、碰到邊界的集水區，照「超出計算範圍」呈現並寫明原因
    await page.evaluate(() => { window.__dem = { fail: 10, failMax: 10 }; });
    await setHash(page, '#basin=121.6631,24.1391');
    await basinDone(page, 121.6631);
    const s21 = await summary(page);
    await page.evaluate(() => { window.__dem = {}; });
    ok('21 較大範圍讀取失敗時保留上一階段的集水區', s21.stage === 0 && s21.truncated && s21.short && s21.km2 > 30 && /更大範圍的地形讀取失敗/.test(s21.out) && /面積至少/.test(s21.out) && /集水面積超過/.test(s21.stats),
      JSON.stringify({ stage: s21.stage, km2: s21.km2, truncated: s21.truncated, short: s21.short, out: s21.out, stats: s21.stats }));

    // 22. 讀取中按 Esc：這次計算作廢，圖磚到了也不再畫回地圖、不寫回網址
    const before22 = errors.length;
    await page.evaluate(() => { window.__dem = { slow: 5000, slowMin: 12 }; });
    await setHash(page, '#basin=120.9000,22.6000'); // 遠離前面算過的地方，z12 圖磚不在快取裡
    await waitFor(page, () => /讀取地形/.test(document.getElementById('profileStats').textContent), null, 30000);
    await page.waitForTimeout(500);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(7000);
    const c22 = await page.evaluate(() => ({ panel: document.getElementById('profile').hidden, on: window.__tw3d.bs.on, S: !!window.__bsm.run.S, hash: location.hash, vis: window.__tw3d.map.getLayoutProperty('basin', 'visibility'), pressed: document.getElementById('tBasin').getAttribute('aria-pressed') }));
    await page.evaluate(() => { window.__dem = {}; });
    ok('22 讀取中按 Esc：計算作廢，不畫回地圖與網址', c22.panel && !c22.on && !c22.S && c22.hash === '' && c22.vis === 'none' && c22.pressed === 'false' && errors.length === before22, JSON.stringify({ c22, errors: errors.slice(before22, before22 + 3) }));

    // 23. 動畫最後一段（格子已畫完、動畫還沒結束）按 Esc：canvas 圖源要停止播放，地圖才會回到閒置、不再每幀重畫
    await setHash(page, '#basin=121.6250,24.1390');
    await waitFor(page, () => window.__bsm.run.anim, null, 60000);
    await page.evaluate(() => { const r = window.__bsm.run; r.drawn = r.B.n; document.activeElement?.blur(); });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const c23 = await page.evaluate(() => { const s = window.__tw3d.map.getSource('basin'); return { playing: typeof s.hasTransition === 'function' ? s.hasTransition() : s._playing, on: window.__tw3d.bs.on, anim: window.__bsm.run.anim }; });
    ok('23 動畫中按 Esc：canvas 圖源停止播放', c23.playing === false && !c23.on && !c23.anim && pageErrors.length === 0, JSON.stringify({ c23, pageErrors: pageErrors.slice(0, 3) }));
    await ctx.close();
  }
}
