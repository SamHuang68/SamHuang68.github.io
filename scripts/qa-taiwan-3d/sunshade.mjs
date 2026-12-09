// 2.10.0：山影與日照時數（sunshade.js）。演算法（平地晝長、台地影長、曲率、山脊兩側）、山影跟著日照滑桿、
// 日照時數地圖（動畫、色階、游標讀數、日期、滑桿疊影、重播）、與環景稜線見光時窗對照、網址與分享、
// 和其他面板工具互相接手、減少動態、手機版面；山影關著時日照滑桿原有行為不變。
// 另驗：逐格位置（轉置格網）、太陽接近天頂、#sunmap= 框鏡頭、動畫中收掉後地圖閒置、圖磚讀取失敗與計算中取消、
// 範圍外被拒絕時保留原狀、與可視範圍的疊放順序、金門
// 由 scripts/qa-taiwan-3d.mjs 執行；BASE 為子站網址，OUT 為截圖目錄，ok(name, pass, detail) 記錄結果
let BASE, OUT, ok;

const waitFor = (page, fn, arg, ms = 90000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 });

async function open(browser, hash, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, isMobile: !!opts.mobile, hasTouch: !!opts.mobile, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const errors = [], reqs = [], warns = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // 計算裡的例外（讀取失敗、程式錯誤）走 console.warn('[sunshade]' 等)：一般流程算錯誤；故障注入那組另收，逐筆對照預期
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    else if (m.type() === 'warning' && /^\[(sunshade|viewshed|basin)\]/.test(m.text())) (opts.dem ? warns : errors).push(m.text());
  });
  page.on('request', (r) => { if (/sunshade\.js/.test(r.url())) reqs.push(r.url().split('/').pop()); });
  // 地形圖磚故障注入：在頁面內包 fetch（WebKit 一啟用 page.route，MapLibre 在 Worker 內的圖磚請求就會卡住）。
  // 只動 zoom ≥ zmin 的 Terrarium 圖磚；鏡頭停在 zoom 7 時地圖自己的地形圖磚（同樣走 fetch）不到 zoom 10，不受影響
  if (opts.dem) {
    await page.addInitScript(() => {
      const dem = (window.__dem = { fail: false, slow: 0, zmin: 10, hits: 0, pending: 0 }), f = window.fetch;
      window.fetch = (...a) => {
        const z = /\/terrarium\/(\d+)\//.exec(String(a[0]?.url || a[0]));
        if (!z || +z[1] < dem.zmin || (!dem.fail && !dem.slow)) return f(...a);
        dem.hits++;
        if (dem.fail) return Promise.resolve(new Response('', { status: 503 }));
        dem.pending++;
        return new Promise((s) => setTimeout(s, dem.slow)).then(() => f(...a)).finally(() => { dem.pending--; });
      };
    });
  }
  await page.goto(BASE + (hash || ''), { waitUntil: 'load' });
  await waitFor(page, () => window.__tw3d && window.__tw3d.map.loaded());
  return { ctx, page, errors, reqs, warns };
}

// waitForFunction 不會等條件函式回傳的 Promise，條件一律寫成同步：先把模組的 debug 放到 window
const grab = (page) => page.evaluate(async () => { window.__smm = (await window.__tw3d.useSunshade()).debug; });
const hoursDone = async (page) => {
  await waitFor(page, () => window.__tw3d.sm.on, null, 60000);
  await grab(page);
  await waitFor(page, () => window.__smm.run.H?.done && !window.__smm.run.anim && !!document.getElementById('smCursor'), null, 120000);
};
// 拖滑桿後 app.js 用 requestAnimationFrame 排一次 drawShade；等它跑完再量（切到夜間那一格較慢）
const drawn = (page) => waitFor(page, () => !window.__smm.run.shadeRaf, null, 15000);
const setSun = (page, mins) => page.evaluate((m) => { const s = document.getElementById('sun'); s.value = String(m); s.dispatchEvent(new Event('input', { bubbles: true })); }, mins);
const shadeState = (page) => page.evaluate(() => {
  const r = window.__smm.run, m = window.__tw3d.map;
  return { mode: r.mode, vis: m.getLayoutProperty('sunshade', 'visibility'), hint: document.getElementById('shadeHint').textContent, hidden: document.getElementById('shadeHint').hidden, z: r.A?.z, half: r.A?.half };
});
// canvas 上不透明的像素比例
const inked = (page) => page.evaluate(() => {
  const c = window.__smm.canvas, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return { w: c.width, frac: +(n / (c.width * c.height)).toFixed(3) };
});
const settle = (page) => page.waitForFunction(() => !window.__tw3d.map.isMoving() && window.__tw3d.map.areTilesLoaded(), null, { timeout: 120000, polling: 300 });
// 山影逐格位置：canvas 不透明＝陰影，與掃描結果 B.lit（B.T 時是轉置索引 x·G＋y）逐格對照；白天 need＝−∞，只看 lit
const cellCheck = (page) => page.evaluate(() => {
  const { run, canvas: c } = window.__smm, A = run.A, B = A.B, G = A.F.G, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let bad = 0, dark = 0;
  for (let y = 0; y < A.nI; y++) {
    for (let x = 0; x < A.nI; x++) {
      const X = A.i0 + x, Y = A.i0 + y, lit = B.lit[B.T ? X * G + Y : Y * G + X] === 1, shaded = d[(y * A.nI + x) * 4 + 3] > 0;
      if (shaded) dark++;
      if (shaded === lit) bad++;
    }
  }
  return { T: B.T, bad, dark, n: A.nI * A.nI, w: c.width };
});

export default async function run(browser, opts) {
  ({ base: BASE, out: OUT, ok } = opts);
  const engine = browser.browserType().name();

  // 1–6：桌面，玉山一帶，從山影開關開始
  {
    const { ctx, page, errors, reqs } = await open(browser, '#cam=120.95,23.47,10.3,0,0');
    await page.click('#tab-layers'); // 山影開關與日照時數地圖鈕在「圖層與模擬」分頁
    await page.waitForTimeout(1500);
    const before = reqs.length;
    const sun0 = await page.evaluate(() => ({ dir: window.__tw3d.map.getPaintProperty('shade', 'hillshade-illumination-direction'), out: document.getElementById('sunOut').textContent }));

    // 1. 預設不載 sunshade.js；勾「山影」才載入（只載一次），畫面中央的方格畫出陰影（固定春分 07:30，結果不隨測試日期變）
    await page.click('#seasonSeg [data-season="spring"]');
    await setSun(page, 450);
    await page.click('label:has(#sunShade)');
    await waitFor(page, () => window.__tw3d.sm.shade, null, 30000);
    await grab(page);
    await waitFor(page, () => window.__smm.run.mode === 'shade' && window.__tw3d.map.getLayoutProperty('sunshade', 'visibility') === 'visible', null, 120000);
    const s1 = await shadeState(page), ink1 = await inked(page);
    ok('1 首屏不載 sunshade.js，勾「山影」才載入並畫出陰影', before === 0 && reqs.length === 1 && s1.vis === 'visible' && !s1.hidden && /陸地在陰影裡/.test(s1.hint) && ink1.frac > 0.02 && ink1.frac < 0.9,
      JSON.stringify({ before, reqs, ...s1, ink1 }));

    // 2. 演算法（合成地形）：平地日照時數＝天文晝長（差 10 分內）；平頂台地影長＝邊緣＋H/tan（差 2 格或 1% 內）；
    //    30 km 外 500 m 高的牆在仰角 0.5° 時影長含地球曲率；南北向山脊東坡早上亮、西坡下午亮
    const alg = await page.evaluate(async () => {
      const m = window.__smm, RAD = Math.PI / 180;
      const mk = (G, cell, f) => { const E = new Float32Array(G * G); for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) E[y * G + x] = f(x, y); return { G, E, K: new Float32Array(G).fill(cell) }; };
      const buf = (G) => ({ S: new Float32Array(G * G), D: new Float32Array(G * G), lit: new Uint8Array(G * G) });
      const at = (B, G, x, y) => B.lit[B.T ? x * G + y : y * G + x];
      const mesa = [];
      for (const [az, alt] of [[90, 20], [180, 30], [200, 15], [135, 25], [333, 12], [250, 8]]) {
        const G = 1001, cell = 30, c = 500, H = 1000, R0 = 1000, F = mk(G, cell, (x, y) => (Math.hypot(x - c, y - c) * cell <= R0 ? H : 0)), B = buf(G);
        m.sweep(F, az, alt, B);
        const dx = -Math.sin(az * RAD), dy = Math.cos(az * RAD);
        let end = 0;
        for (let s = 0; s < 480; s += 0.25) if (!at(B, G, Math.round(c + dx * s), Math.round(c + dy * s))) end = s;
        const expect = (R0 + H / Math.tan(m.effAlt(alt) * RAD)) / cell;
        mesa.push({ az, alt, end, expect: +expect.toFixed(2), diff: +(end - expect).toFixed(2) });
      }
      const G = 1201, cell = 50, F = mk(G, cell, (x) => (x >= 1150 && x <= 1160 ? 500 : 0)), B = buf(G);
      m.sweep(F, 90, 0.5, B);
      let end = 0;
      for (let x = 1149; x >= 0; x--) if (!at(B, G, x, 600)) end = 1150 - x;
      const t = Math.tan(m.effAlt(0.5) * RAD), k = 1 / (2 * m.R_EFF), wall = (-t + Math.sqrt(t * t + 4 * k * 500)) / (2 * k);
      const G2 = 401, F2 = mk(G2, 50, (x) => Math.max(0, 1500 - Math.abs(x - 200) * 50 * 0.6)), B2 = buf(G2), ridge = [];
      for (const az of [100, 260]) { m.sweep(F2, az, 15, B2); ridge.push([at(B2, G2, 230, 200), at(B2, G2, 170, 200)]); }
      // 平地：以 10 分鐘取樣算晝長，與二分法求日出、日落（−0.833°）比較
      const day = (y, mo, d) => {
        const mid = Date.UTC(y, mo, d) - 8 * 3600e3;
        let n = 0;
        for (let k2 = 0; k2 < m.NS; k2++) if (window.__tw3d.sunPosition(new Date(mid + (m.DAY0 + k2 * m.STEP + m.STEP / 2) * 60000), 23.5, 121).altitude >= m.dipAlt(0)) n++;
        const cross = (a, b, rising) => { for (let i = 0; i < 30; i++) { const c = (a + b) / 2, up = window.__tw3d.sunPosition(new Date(c), 23.5, 121).altitude >= -0.833; if (up === rising) b = c; else a = c; } return (a + b) / 2; };
        const rise = cross(mid + 3 * 3600e3, mid + 9 * 3600e3, true), set = cross(mid + 15 * 3600e3, mid + 21 * 3600e3, false);
        return { map: n * m.STEP, astro: +((set - rise) / 60000).toFixed(1) };
      };
      const days = [day(2026, 5, 21), day(2026, 11, 22), day(2026, 2, 20)];
      // 太陽接近天頂（夏至正午的嘉義、花蓮一帶；幾何仰角加折射與日面半徑超過 90°）：平地不能有任何陰影
      const zen = [[180, 89.86], [99.7, 89.8594]].map(([az, alt]) => {
        const Gz = 301, Bz = buf(Gz);
        m.sweep(mk(Gz, 70, () => 0), az, alt, Bz);
        let dark = 0;
        for (const v of Bz.lit) if (!v) dark++;
        return { az, alt, dark, eff: +m.effAlt(alt).toFixed(3) };
      });
      return { mesa, wall: { got: end * cell, expect: Math.round(wall), flat: Math.round(500 / t) }, ridge, days, zen };
    });
    const mesaOk = alg.mesa.every((r) => Math.abs(r.diff) <= Math.max(2, r.expect * 0.01));
    const wallOk = Math.abs(alg.wall.got - alg.wall.expect) <= 2 * 50 && alg.wall.flat - alg.wall.got > 1000;
    const ridgeOk = alg.ridge[0][0] === 1 && alg.ridge[0][1] === 0 && alg.ridge[1][0] === 0 && alg.ridge[1][1] === 1;
    const dayOk = alg.days.every((d) => Math.abs(d.map - d.astro) <= 10);
    ok('2 演算法：台地影長、曲率、山脊兩側、平地晝長', mesaOk && wallOk && ridgeOk && dayOk, JSON.stringify(alg));
    ok('2b 演算法：太陽接近天頂時平地不畫成陰影', alg.zen.every((r) => r.dark === 0 && r.eff < 90), JSON.stringify(alg.zen));

    // 3. 山影跟著日照滑桿（春分，結果不隨測試日期變）：07:00、17:00 的陰影比 12:00 多；21:00 太陽在地平線下時不畫
    await page.click('#seasonSeg [data-season="spring"]');
    await setSun(page, 420);
    await drawn(page);
    const morning = await page.evaluate(() => window.__tw3d.map.getLayoutProperty('sunshade', 'visibility') === 'visible' ? document.getElementById('shadeHint').textContent : '');
    const ink3a = await inked(page), cell3a = await cellCheck(page);
    await setSun(page, 720);
    await drawn(page);
    const ink3b = await inked(page), cell3b = await cellCheck(page);
    await setSun(page, 1020);
    await drawn(page);
    const ink3c = await inked(page);
    await setSun(page, 1260);
    await drawn(page);
    const night = await shadeState(page);
    ok('3 山影跟著日照滑桿：早上、傍晚的陰影多於中午，夜裡不畫', ink3a.frac > ink3b.frac && ink3c.frac > ink3b.frac && night.vis === 'none' && /地平線下/.test(night.hint) && /陰影/.test(morning),
      JSON.stringify({ m: ink3a.frac, noon: ink3b.frac, eve: ink3c.frac, night }));
    // 比例看不出對角鏡射或對錯格（塗色格子的集合不變）：07:00 太陽偏東走轉置格網，12:00 不轉置，兩種都要逐格一致
    ok('3b 山影逐格位置：清晨（轉置格網）與正午的塗色和掃描結果逐格一致', cell3a.T === true && cell3a.bad === 0 && cell3a.dark > 0 && cell3b.T === false && cell3b.bad === 0 && cell3a.w === Math.sqrt(cell3a.n),
      JSON.stringify({ cell3a, cell3b }));

    // 4. 移動地圖：離開範圍後重讀；拉近到半邊 25 km 以內改用 zoom 11
    await setSun(page, 630);
    const z4a = await shadeState(page);
    await page.evaluate(() => window.__tw3d.map.jumpTo({ center: [121.25, 24.38], zoom: 11.2 }));
    await waitFor(page, () => window.__smm.run.A && Math.abs(window.__smm.run.A.lon - 121.25) < 0.01, null, 60000);
    await page.waitForTimeout(500);
    const z4b = await shadeState(page);
    ok('4 移動地圖後重讀範圍，拉近時改用較細的地形', z4b.vis === 'visible' && z4b.z === 11 && z4a.z === 10 && z4b.half < z4a.half, JSON.stringify({ z4a, z4b }));

    // 5. 關掉山影：圖層隱藏、說明列隱藏；日照滑桿照常改暈渲光源與時間讀數（既有行為）
    await page.click('label:has(#sunShade)');
    await page.waitForTimeout(300);
    const off = await shadeState(page);
    await setSun(page, 900);
    const sun1 = await page.evaluate(() => ({ dir: window.__tw3d.map.getPaintProperty('shade', 'hillshade-illumination-direction'), out: document.getElementById('sunOut').textContent, hint: document.getElementById('sunHint').textContent }));
    ok('5 關掉山影後圖層隱藏，日照滑桿原有行為不變', off.vis === 'none' && off.hidden && off.mode === null && sun1.out === '15:00' && sun1.dir !== sun0.dir && /太陽方位/.test(sun1.hint),
      JSON.stringify({ off, sun0, sun1 }));

    ok(`6 桌面山影流程無 JS 錯誤（${engine}）`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 7–14：日照時數地圖
  {
    const { ctx, page, errors } = await open(browser, '#cam=121.22,24.33,10.6,0,0');
    await page.click('#tab-layers'); // 山影開關與日照時數地圖鈕在「圖層與模擬」分頁
    await page.waitForTimeout(1500);

    // 7. 按「日照時數地圖」：面板、動畫、算完的色階與統計、網址
    await page.click('#sunMapBtn');
    await waitFor(page, () => window.__tw3d.sm.on, null, 60000);
    await grab(page);
    const anim = await page.evaluate(() => new Promise((r) => { const t0 = performance.now(); const f = () => { if (window.__smm.run.anim) r(true); else if (performance.now() - t0 > 60000) r(false); else requestAnimationFrame(f); }; f(); }));
    await hoursDone(page);
    const h7 = await page.evaluate(() => ({ title: document.getElementById('profileTitle').textContent, stats: document.getElementById('profileStats').textContent, hash: location.hash, z: window.__smm.run.A.z, nI: window.__smm.run.A.nI, chips: [...document.querySelectorAll('[data-sm-season]')].map((b) => `${b.dataset.smSeason}:${b.getAttribute('aria-pressed')}`), legend: !!document.querySelector('.sm-bar'), summary: document.getElementById('profileSummary')?.textContent || '' }));
    const ink7 = await inked(page);
    ok('7 日照時數地圖：一天的山影動畫掃過、算完畫出色階與統計', anim && h7.title === '日照時數' && /陸地平均直射/.test(h7.stats) && /^#sunmap=121\.\d{4},24\.\d{4},\d+,today$/.test(h7.hash) && h7.legend && ink7.frac > 0.3 && h7.chips.includes('today:true'),
      JSON.stringify({ anim, ...h7, ink7 }));

    // 7b. 逐格位置：挑清晨（太陽偏東，轉置格網）與正午（不轉置）各一段，在新的緩衝區重新掃描，和記下的見光位元逐格對照
    const b7 = await page.evaluate(() => {
      const m = window.__smm, { A, H } = m.run, F = A.F, G = F.G, W = Math.ceil(m.NS / 32), n = A.nI;
      const isT = (s) => Math.abs(Math.sin((s.az * Math.PI) / 180)) >= Math.abs(Math.cos((s.az * Math.PI) / 180));
      const act = H.samples.filter((s) => s.need <= A.maxE);
      const near = (mins, t) => act.filter((s) => isT(s) === t).sort((a, b) => Math.abs(a.mins - mins) - Math.abs(b.mins - mins))[0];
      return [near(485, true), near(725, false)].map((s) => {
        if (!s) return null;
        const B = { S: new Float32Array(G * G), D: new Float32Array(G * G), lit: new Uint8Array(G * G) };
        m.sweep(F, s.az, s.alt, B);
        let bad = 0, lit = 0;
        for (let i = 0; i < n * n; i++) {
          const X = A.i0 + (i % n), Y = A.i0 + Math.floor(i / n);
          const want = B.lit[B.T ? X * G + Y : Y * G + X] === 1 && F.E[Y * G + X] >= s.need ? 1 : 0;
          const got = (H.bits[i * W + (s.k >> 5)] >>> (s.k & 31)) & 1;
          if (want !== got) bad++;
          lit += got;
        }
        return { k: s.k, mins: s.mins, T: B.T, bad, lit, n: n * n };
      });
    });
    ok('7b 日照時數逐格位置：清晨（轉置格網）與正午各一段的見光位元和重新掃描逐格一致', b7.every((r) => r && r.bad === 0 && r.lit > 0) && b7[0].T === true && b7[1].T === false, JSON.stringify(b7));
    // 7c. 時數是晴天時地形允許的上限：色階單位標明，螢幕閱讀器摘要說明與氣象站日照時數（120 W/m²）的差別
    const cap = await page.evaluate(() => ({ unit: document.querySelector('.sm-unit')?.textContent || '', summary: document.getElementById('profileSummary').textContent }));
    ok('7c 標明是晴天上限：色階單位與摘要', /晴天上限/.test(cap.unit) && /晴天時地形允許的直射上限/.test(cap.summary) && /120 W\/m²/.test(cap.summary), JSON.stringify(cap));

    // 8. 游標讀數：直射時數、沒有山擋時的時數、第一道與最後一道陽光；下方畫出一天的見光時段
    await settle(page);
    const pt = await page.evaluate(() => { const p = window.__tw3d.map.project([121.23, 24.38]); return { x: p.x, y: p.y }; });
    await page.mouse.move(pt.x, pt.y);
    await page.waitForTimeout(400);
    const h8 = await page.evaluate(() => ({ cursor: document.getElementById('smCursor').textContent, rects: document.querySelectorAll('#smStrip rect.sm-lit').length, open: document.querySelectorAll('#smStrip rect.sm-open').length }));
    ok('8 游標讀數與一天的見光時段', /直射 .*小時/.test(h8.cursor) && /沒有山擋/.test(h8.cursor) && /第一道陽光 \d\d:\d\d/.test(h8.cursor) && h8.rects >= 1 && h8.open >= 1, JSON.stringify(h8));

    // 9. 拖日照滑桿：疊上該時刻的山影；換季節（冬至）重算，季節鈕同步
    await setSun(page, 480);
    await page.waitForTimeout(300);
    const scrub = await page.evaluate(() => ({ text: document.getElementById('smScrub').textContent, over: window.__smm.run.overlay }));
    await page.click('[data-sm-season="winter"]');
    await waitFor(page, () => window.__smm.run.H && !window.__smm.run.H.done, null, 30000).catch(() => {});
    await hoursDone(page);
    const h9 = await page.evaluate(() => ({ season: window.__tw3d.state.season, seg: document.querySelector('#seasonSeg [aria-checked="true"]').dataset.season, hash: location.hash, stats: document.getElementById('profileStats').textContent, key: window.__smm.run.H.key }));
    ok('9 拖滑桿疊上該時刻山影；換冬至重算、季節鈕同步', /08:0\d 的山影/.test(scrub.text) && scrub.over >= 0 && h9.season === 'winter' && h9.seg === 'winter' && /,winter$/.test(h9.hash) && /冬至 12\/22/.test(h9.stats),
      JSON.stringify({ scrub, h9 }));

    // 10. 重播：不重算，從記錄的見光位元重畫一天
    await page.evaluate(() => { window.__h0 = window.__smm.run.H; });
    await page.click('#smReplay');
    const rp = await page.evaluate(() => new Promise((r) => { const t0 = performance.now(); const f = () => { if (window.__smm.run.replay) r(true); else if (performance.now() - t0 > 10000) r(false); else requestAnimationFrame(f); }; f(); }));
    await waitFor(page, () => !window.__smm.run.anim && window.__smm.run.H?.done, null, 30000);
    const same = await page.evaluate(() => window.__smm.run.H === window.__h0 && window.__smm.run.overlay === -1);
    ok('10 重播一天', rp && same, JSON.stringify({ rp, same }));

    // 11. 分享帶 #sunmap=；Esc 收掉地圖與網址，山影開關不受影響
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
    const h11 = await page.evaluate(() => ({ on: window.__tw3d.sm.on, vis: window.__tw3d.map.getLayoutProperty('sunshade', 'visibility'), hash: location.hash, panel: document.getElementById('profile').hidden, shade: document.getElementById('sunShade').checked }));
    ok('11 分享帶 #sunmap=；Esc 收掉日照時數地圖與網址', /\/taiwan-3d-map\/#sunmap=121\.\d{4},24\.\d{4},\d+,winter$/.test(share) && !h11.on && h11.vis === 'none' && h11.hash === '' && h11.panel && !h11.shade, JSON.stringify({ share, h11 }));

    // 12. 和其他工具互相接手：地圖開著時勾山影，地圖收掉、山影開；再開日照時數地圖，山影關掉；開可視範圍時地圖收掉
    await page.click('#sunMapBtn');
    await hoursDone(page);
    await page.click('label:has(#sunShade)');
    await waitFor(page, () => window.__smm.run.mode === 'shade', null, 60000);
    const a = await page.evaluate(() => ({ on: window.__tw3d.sm.on, panel: document.getElementById('profile').hidden, shade: window.__tw3d.sm.shade }));
    await page.click('#sunMapBtn');
    await hoursDone(page);
    const b = await page.evaluate(() => ({ shade: window.__tw3d.sm.shade, checked: document.getElementById('sunShade').checked, mode: window.__smm.run.mode }));
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('v');
    await waitFor(page, () => window.__tw3d.vs.picking, null, 30000);
    const c = await page.evaluate(() => ({ on: window.__tw3d.sm.on, vis: window.__tw3d.map.getLayoutProperty('sunshade', 'visibility'), title: document.getElementById('profileTitle').textContent, body: document.body.classList.contains('profile-sm') }));
    ok('12 與山影開關、可視範圍互相接手', a.on === false && a.panel && a.shade && b.shade === false && !b.checked && b.mode === 'hours' && !c.on && c.vis === 'none' && c.title === '可視範圍' && !c.body,
      JSON.stringify({ a, b, c }));
    await page.keyboard.press('Escape');

    // 13. 與環景稜線的見光時窗對照（冬至）：玉山主峰、太魯閣、日月潭、臺北
    const cross = [];
    for (const id of ['yushan', 'taroko_gorge', 'sunmoonlake', 'taipei']) {
      const r = await page.evaluate(async (sid) => {
        const t = window.__tw3d, s = t.SPOTS.find((x) => x.id === sid);
        await t.openSkyline(s);
        const t0 = performance.now();
        while (!t.profile.skyline && performance.now() - t0 < 90000) await new Promise((r) => setTimeout(r, 200));
        const sky = t.profile.skyline?.solar.winter;
        const m = await t.useSunshade();
        await m.openHours({ lon: +s.lon.toFixed(4), lat: +s.lat.toFixed(4), half: 8 });
        while (!(m.debug.run.H?.done) && performance.now() - t0 < 180000) await new Promise((r) => setTimeout(r, 200));
        const { A, H } = m.debug.run, F = A.F;
        const x = Math.floor(((s.lon + 180) / 360) * F.WORLD - F.x0) - A.i0;
        const sn = Math.sin((s.lat * Math.PI) / 180), y = Math.floor((0.5 - Math.log((1 + sn) / (1 - sn)) / (4 * Math.PI)) * F.WORLD - F.y0) - A.i0;
        const mapMin = H.cnt[y * A.nI + x] * 10;
        // 1 km 內、正南 ±30° 的地形最大仰角（格心距離）：環景稜線從 1 km 外才取樣，峽谷岩壁只在這裡看得到
        const X = x + A.i0, Y = y + A.i0, e0 = F.E[Y * F.G + X], K = F.K[Y];
        let near = -90;
        for (let dy = 1; dy * K <= 1000; dy++) for (let dx = -dy; dx <= dy; dx++) {
          const d = Math.hypot(dx, dy) * K, az = (Math.atan2(dx, dy) * 180) / Math.PI;
          if (d > 1000 || Math.abs(az) > 30) continue;
          near = Math.max(near, (Math.atan2(F.E[(Y + dy) * F.G + X + dx] - e0, d) * 180) / Math.PI);
        }
        return { id: sid, sky: sky ? Math.round(sky.directHours * 60) : null, map: mapMin, z: A.z, elev: Math.round(e0), near: +near.toFixed(1), noon: +(90 - s.lat - 23.44).toFixed(1) };
      }, id);
      r.diff = r.sky == null ? null : r.map - r.sky;
      cross.push(r);
    }
    // 開闊的三點差距在 45 分內；太魯閣峽谷底的差距來自 1 km 內的岩壁（環景稜線取樣不到），只要求地圖較少、且南側近處岩壁高過冬至正午的太陽
    const open13 = cross.filter((r) => r.id !== 'taroko_gorge'), gorge = cross.find((r) => r.id === 'taroko_gorge');
    ok('13 與環景稜線的見光時窗對照（冬至；開闊處差距 45 分內，峽谷差距由 1 km 內岩壁解釋）', open13.every((r) => r.diff != null && Math.abs(r.diff) <= 45) && gorge.diff != null && gorge.map <= gorge.sky && (gorge.diff >= -45 || gorge.near > gorge.noon), JSON.stringify(cross));

    ok(`14 日照時數地圖流程無 JS 錯誤（${engine}）`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 15–16：網址開啟（夏至）＋減少動態
  {
    const { ctx, page, errors } = await open(browser, '#sunmap=120.9570,23.4700,12,summer', { reduced: true });
    await hoursDone(page);
    const st = await page.evaluate(() => ({ season: window.__tw3d.state.season, A: { lon: window.__smm.run.A.lon, lat: window.__smm.run.A.lat, half: window.__smm.run.A.half }, stats: document.getElementById('profileStats').textContent, everAnim: false }));
    ok('15 #sunmap= 網址開啟：夏至、範圍與網址一致', st.season === 'summer' && st.A.lon === 120.957 && st.A.lat === 23.47 && st.A.half === 12 && /夏至 6\/21/.test(st.stats), JSON.stringify(st));
    // 15b. 先開面板再框鏡頭：方格四角都在剖面面板上方（框鏡頭時面板還沒開，方格南側約三分之一會被面板蓋住）
    await settle(page);
    const fr = await page.evaluate(() => {
      const m = window.__tw3d.map, ys = m.getSource('sunshade').coordinates.map((c) => m.project(c).y);
      return { minY: Math.round(Math.min(...ys)), maxY: Math.round(Math.max(...ys)), panelTop: Math.round(document.getElementById('profile').getBoundingClientRect().top), padBottom: Math.round(m.getPadding().bottom) };
    });
    ok('15b #sunmap= 網址開啟：日照時數方格整個在剖面面板上方', fr.minY >= 0 && fr.maxY <= fr.panelTop + 2, JSON.stringify(fr));
    await page.click('[data-sm-season="spring"]');
    const sawAnim = await page.evaluate(() => new Promise((r) => { const t0 = performance.now(); const f = () => { if (window.__smm.run.anim) r(true); else if (window.__smm.run.H?.done && window.__smm.run.H.key.startsWith('spring')) r(false); else if (performance.now() - t0 > 60000) r(null); else requestAnimationFrame(f); }; f(); }));
    ok('16 減少動態：不播動畫，直接畫出結果', sawAnim === false && errors.length === 0, JSON.stringify({ sawAnim, errors: errors.slice(0, 3) }));
    await ctx.close();
  }

  // 17–18：手機 375 寬
  {
    const { ctx, page, errors } = await open(browser, '#sunmap=121.4900,25.0500,10,winter', { viewport: { width: 375, height: 812 }, mobile: engine !== 'firefox' });
    await hoursDone(page);
    await page.waitForTimeout(500);
    const lay = await page.evaluate(() => {
      const box = document.getElementById('profile').getBoundingClientRect(), W = innerWidth;
      const bad = [...document.querySelectorAll('#profile button, #profile .sm-bar, #profile p')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect()).filter((r) => r.left < -1 || r.right > W + 1).length;
      return { W, box: [Math.round(box.left), Math.round(box.right)], bad, scroll: document.documentElement.scrollWidth > W, z: window.__smm.run.A.z, half: window.__smm.run.A.half };
    });
    await page.screenshot({ path: `${OUT}/sunmap-375-${engine}.png` });
    ok('17 手機 375 寬：面板不超出、不用橫向捲動、用 zoom 11', lay.bad === 0 && !lay.scroll && lay.z === 11, JSON.stringify(lay));
    // 手機沒有游標：點地圖讀數
    const pt = await page.evaluate(() => { const p = window.__tw3d.map.project([121.49, 25.05]); return { x: p.x, y: p.y }; });
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(400);
    const cur = await page.textContent('#smCursor');
    ok('18 手機點地圖讀數、無 JS 錯誤', /直射/.test(cur) && errors.length === 0, JSON.stringify({ cur, errors: errors.slice(0, 3) }));
    await ctx.close();
  }

  // 19–27：中途收掉、讀取失敗、計算中取消、範圍外、疊放順序、金門、天頂（地形圖磚故障注入；鏡頭多半停在 zoom 7，
  // 範圍半邊 40 km 用 zoom 10 圖磚，地圖自己的地形圖磚不到 zoom 10）。春分 10:00，結果不隨測試日期變
  {
    const { ctx, page, errors, warns } = await open(browser, '#cam=121.0,23.7,7,0,0', { dem: true });
    const jump = (lon, lat, zoom = 7) => page.evaluate(([x, y, z]) => window.__tw3d.map.jumpTo({ center: [x, y], zoom: z, pitch: 0, bearing: 0 }), [lon, lat, zoom]);
    const dem = (o) => page.evaluate((v) => Object.assign(window.__dem, v), o);
    const escape = async () => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Escape'); };
    const noToast = () => page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    const shadeBox = () => page.click('label:has(#sunShade)');
    // 把山影開關設成指定狀態（已是該狀態就不動）；關掉時等模組處理完
    const shadeTo = async (on) => {
      await page.evaluate((v) => { const c = document.getElementById('sunShade'); if (c.checked !== v) c.click(); }, on);
      if (!on) await waitFor(page, () => !window.__tw3d.sm.shade, null, 10000);
    };
    const hintHas = (re, ms) => waitFor(page, (s) => new RegExp(s).test(document.getElementById('shadeHint').textContent), re, ms);
    const view = () => page.evaluate(() => {
      const m = window.__tw3d.map, r = window.__smm?.run, q = (id) => document.getElementById(id);
      return { on: window.__tw3d.sm.on, shade: window.__tw3d.sm.shade, checked: q('sunShade').checked, mode: r?.mode ?? null, done: !!r?.H?.done, H: r ? r.H !== null : null, A: !!r?.A,
        vis: m.getLayer('sunshade') ? m.getLayoutProperty('sunshade', 'visibility') : 'none', hash: location.hash, panel: q('profile').hidden, title: q('profileTitle').textContent,
        stats: q('profileStats').textContent, chart: q('profileChart').textContent.slice(0, 60), hint: q('shadeHint').textContent, toast: q('toast').textContent, hits: window.__dem.hits };
    });

    // 疊放順序的前置：先算一次可視範圍（半徑 30 km），可視範圍的圖層比山影先建；Esc 收掉
    // 等可視範圍的掃描動畫跑完再收：可視範圍自己的圖源停止播放不在本組驗證範圍，不讓它影響第 19 項的閒置判斷
    await page.evaluate(async () => { const v = await window.__tw3d.useViewshed(); window.__vsr = v.debug.run; await v.runTarget({ lon: 121.0, lat: 23.7, km: 30 }); });
    await waitFor(page, () => window.__tw3d.vs.on && window.__vsr.S && !window.__vsr.anim && window.__vsr.drawn >= 720, null, 120000);
    await escape();
    await jump(121.0, 23.7);
    await page.click('#tab-layers');
    await page.waitForTimeout(1000);
    await page.click('#seasonSeg [data-season="spring"]');
    await setSun(page, 600);

    // 讀取失敗：說明與面板寫明失敗，不留圖層與網址
    await dem({ fail: true });
    await page.click('#sunMapBtn');
    await waitFor(page, () => /讀取失敗/.test(document.getElementById('profileStats').textContent), null, 60000);
    await grab(page);
    const f20 = await view();

    // 19. 恢復後再算：一天的山影動畫掃到一半按 Esc，canvas 圖源要停止播放，地圖回到閒置（'idle' 會觸發）
    await dem({ fail: false });
    await page.click('#sunMapBtn');
    await waitFor(page, () => window.__smm.run.anim && /太陽方位/.test(document.getElementById('profileStats').textContent), null, 120000);
    await escape();
    await page.waitForTimeout(500);
    const p19 = await page.evaluate(() => new Promise((r) => {
      const m = window.__tw3d.map, out = { on: window.__tw3d.sm.on, anim: window.__smm.run.anim, vis: m.getLayoutProperty('sunshade', 'visibility'), playing: m.getSource('sunshade').hasTransition() };
      const t = setTimeout(() => r({ ...out, idle: false }), 30000);
      m.once('idle', () => { clearTimeout(t); r({ ...out, idle: true }); });
      m.triggerRepaint();
    }));
    ok('19 日照時數動畫中按 Esc：canvas 圖源停止播放，地圖回到閒置', !p19.on && !p19.anim && p19.vis === 'none' && !p19.playing && p19.idle, JSON.stringify(p19));

    // 20. 同一個範圍再算一次要成功：失敗的圖磚沒有留在快取裡
    await page.click('#sunMapBtn');
    await hoursDone(page);
    const r20 = await view();
    ok('20 日照時數讀取失敗：面板寫明失敗、不留圖層與網址；恢復後同一範圍再算成功', f20.hits > 0 && /讀取失敗/.test(f20.stats) && /地形資料讀取失敗/.test(f20.chart) && f20.vis === 'none' && !f20.hash.startsWith('#sunmap=') && !f20.A
      && /陸地平均直射/.test(r20.stats) && r20.hash.startsWith('#sunmap=') && r20.vis === 'visible', JSON.stringify({ f20, r20 }));

    // 21. 畫面中心移到範圍外（台灣東方 125°E 海上）：按「改算目前畫面」、勾山影只跳提示，日照時數地圖、面板與網址都留著
    await page.evaluate(() => { window.__h21 = window.__smm.run.H; });
    await jump(125.2, 24.0);
    await page.waitForTimeout(700);
    await noToast();
    await page.click('#smAgain');
    await page.waitForTimeout(400);
    const a21 = await view();
    await noToast();
    await shadeBox();
    await page.waitForTimeout(600);
    const b21 = { ...(await view()), same: await page.evaluate(() => window.__smm.run.H === window.__h21) };
    //     反過來：山影開著時移到範圍外按「日照時數地圖」，山影照樣開著
    await jump(121.0, 23.7);
    await escape();
    await page.waitForTimeout(300);
    await shadeBox();
    await waitFor(page, () => window.__smm.run.mode === 'shade' && /陸地在陰影裡/.test(document.getElementById('shadeHint').textContent), null, 60000);
    const order = await page.evaluate(() => { const o = window.__tw3d.map.getLayersOrder(); return { sunshade: o.indexOf('sunshade'), viewshed: o.indexOf('viewshed'), parks: o.indexOf('parks') }; });
    await jump(125.2, 24.0);
    await page.waitForTimeout(700);
    await noToast();
    await page.click('#sunMapBtn');
    await page.waitForTimeout(600);
    const c21 = await view();
    const toastOut = (v) => /請先把畫面移到台灣/.test(v.toast);
    ok('21 畫面在範圍外時按「改算目前畫面」、勾山影或按「日照時數地圖」：只跳提示，原本的結果、面板與山影都保留',
      toastOut(a21) && a21.on && a21.done && a21.vis === 'visible' && a21.hash.startsWith('#sunmap=') && !a21.panel && a21.title === '日照時數'
      && toastOut(b21) && b21.same && b21.on && b21.done && b21.vis === 'visible' && !b21.panel && !b21.shade && !b21.checked
      && toastOut(c21) && c21.shade && c21.checked && c21.mode === 'shade' && c21.vis === 'visible' && !c21.on && c21.panel, JSON.stringify({ a21, b21, c21 }));

    // 22. 先用可視範圍、再開山影：山影仍畫在可視範圍下面（不因使用順序而變）
    ok('22 先用可視範圍再開山影：山影在可視範圍下面', order.sunshade >= 0 && order.viewshed >= 0 && order.sunshade < order.viewshed && order.viewshed < order.parks, JSON.stringify(order));

    // 23. 山影讀取失敗：移動地圖後重讀失敗、剛打開時讀取失敗，說明列與提示都寫明；恢復後移動地圖重讀成功
    //     從畫面中心在範圍內、山影已畫好的狀態開始（前一項沒過時也一樣）
    await jump(121.0, 23.7);
    await shadeTo(true);
    await hintHas('陸地在陰影裡', 60000);
    await dem({ fail: true });
    await noToast();
    await jump(121.6, 23.7);
    // 沒寫出失敗時不中斷整組：等到逾時後照樣記錄，由下面的判定報 FAIL，後面幾項仍會執行
    await hintHas('讀取失敗', 30000).catch(() => {});
    const m23 = await view();
    await dem({ fail: false });
    await jump(121.7, 23.8);
    await waitFor(page, () => /陸地在陰影裡/.test(document.getElementById('shadeHint').textContent) && Math.abs((window.__smm.run.A?.lon ?? 0) - 121.7) < 0.01, null, 60000);
    const r23 = await view();
    await shadeTo(false);
    await jump(120.3, 22.6);
    await dem({ fail: true });
    await noToast();
    await shadeTo(true);
    await hintHas('讀取失敗', 30000).catch(() => {});
    const s23 = await view();
    await shadeTo(false);
    await dem({ fail: false });
    const failMsg = (v) => /讀取失敗/.test(v.hint) && /山影的地形資料讀取失敗/.test(v.toast);
    ok('23 山影讀取失敗（移動地圖後重讀、剛打開時）：說明列與提示寫明失敗；恢復後移動地圖重讀成功', failMsg(m23) && m23.hits > r20.hits && failMsg(s23) && s23.hits > m23.hits && /陸地在陰影裡/.test(r23.hint),
      JSON.stringify({ m23, r23, s23 }));

    // 24. 讀取地形中按 Esc（圖磚延遲 3 秒）：讀完之後也不畫回地圖、不改網址、面板保持收起
    await dem({ slow: 3000 });
    await jump(120.6, 24.9);
    await page.click('#sunMapBtn');
    await waitFor(page, () => /讀取地形格網/.test(document.getElementById('profileStats').textContent), null, 15000);
    const pend = await page.evaluate(() => window.__dem.pending);
    await escape();
    await waitFor(page, () => window.__dem.pending === 0, null, 60000);
    await page.waitForTimeout(1500);
    const c24 = { ...(await view()), pend };
    await dem({ slow: 0 });
    ok('24 讀取地形中按 Esc：讀完後也不畫回地圖、不改網址', c24.pend > 0 && c24.panel && c24.vis === 'none' && !c24.hash.startsWith('#sunmap=') && !c24.on && c24.H === false && c24.mode === null,
      JSON.stringify(c24));

    // 25. 金門（118.38°E）：可視範圍算得到的地方，山影也要算得到
    await jump(118.38, 24.44, 11);
    await page.waitForTimeout(700);
    await noToast();
    await shadeTo(true);
    await waitFor(page, () => (window.__smm.run.mode === 'shade' && /陸地在陰影裡/.test(document.getElementById('shadeHint').textContent)) || /請先把畫面移到台灣/.test(document.getElementById('toast').textContent), null, 90000);
    const k25 = await view();
    ok('25 金門也能開山影', k25.mode === 'shade' && k25.vis === 'visible' && /陸地在陰影裡/.test(k25.hint) && !/請先把畫面/.test(k25.toast), JSON.stringify(k25));

    // 26. 夏至 12:00、畫面中央在嘉義北回歸線（太陽仰角 89.86°）：不能整片畫成陰影
    // 先確定山影關著（第 25 項沒開成時也一樣），到嘉義再打開
    await shadeTo(false);
    await page.click('#seasonSeg [data-season="summer"]');
    await setSun(page, 720);
    await jump(120.2873, 23.4587, 10.5);
    await page.waitForTimeout(700);
    await shadeTo(true);
    await waitFor(page, () => window.__smm.run.mode === 'shade' && window.__smm.run.A && Math.abs(window.__smm.run.A.lon - 120.2873) < 0.01 && !window.__smm.run.shadeRaf && /陸地在陰影裡/.test(document.getElementById('shadeHint').textContent), null, 90000);
    const z26 = await page.evaluate(() => {
      const r = window.__smm.run, hint = document.getElementById('shadeHint').textContent;
      const alt = window.__tw3d.sunPosition(new Date(Date.UTC(new Date().getUTCFullYear(), 5, 21, 4)), r.A.lat, r.A.lon).altitude; // 夏至台灣時間 12:00
      return { hint, pct: +(/此刻 (\d+)%/.exec(hint)?.[1] ?? -1), alt: +alt.toFixed(3) };
    });
    const ink26 = await inked(page);
    await shadeTo(false);
    ok('26 夏至正午、畫面中央在嘉義北回歸線：山影不會整片蓋住', z26.pct >= 0 && z26.pct < 50 && ink26.frac < 0.5, JSON.stringify({ ...z26, ink26 }));

    // 27. 只有 3 筆預期的讀取失敗警告（日照時數、山影移動後、山影打開時），沒有其他 JS 錯誤
    const sw = warns.filter((w) => w.startsWith('[sunshade]'));
    ok(`27 故障注入流程只有預期的讀取失敗警告，無其他 JS 錯誤（${engine}）`, errors.length === 0 && warns.length === 3 && sw.length === 3, JSON.stringify({ errors: errors.slice(0, 3), warns: warns.map((w) => w.slice(0, 90)) }));
    await ctx.close();
  }
}
