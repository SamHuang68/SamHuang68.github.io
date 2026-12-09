// 2.10.0：山影與日照時數（sunshade.js）。演算法（平地晝長、台地影長、曲率、山脊兩側）、山影跟著日照滑桿、
// 日照時數地圖（動畫、色階、游標讀數、日期、滑桿疊影、重播）、與環景稜線見光時窗對照、網址與分享、
// 和其他面板工具互相接手、減少動態、手機版面；山影關著時日照滑桿原有行為不變
// 由 scripts/qa-taiwan-3d.mjs 執行；BASE 為子站網址，OUT 為截圖目錄，ok(name, pass, detail) 記錄結果
let BASE, OUT, ok;

const waitFor = (page, fn, arg, ms = 90000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 });

async function open(browser, hash, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, isMobile: !!opts.mobile, hasTouch: !!opts.mobile, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const errors = [], reqs = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', (r) => { if (/sunshade\.js/.test(r.url())) reqs.push(r.url().split('/').pop()); });
  await page.goto(BASE + (hash || ''), { waitUntil: 'load' });
  await waitFor(page, () => window.__tw3d && window.__tw3d.map.loaded());
  return { ctx, page, errors, reqs };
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
      return { mesa, wall: { got: end * cell, expect: Math.round(wall), flat: Math.round(500 / t) }, ridge, days };
    });
    const mesaOk = alg.mesa.every((r) => Math.abs(r.diff) <= Math.max(2, r.expect * 0.01));
    const wallOk = Math.abs(alg.wall.got - alg.wall.expect) <= 2 * 50 && alg.wall.flat - alg.wall.got > 1000;
    const ridgeOk = alg.ridge[0][0] === 1 && alg.ridge[0][1] === 0 && alg.ridge[1][0] === 0 && alg.ridge[1][1] === 1;
    const dayOk = alg.days.every((d) => Math.abs(d.map - d.astro) <= 10);
    ok('2 演算法：台地影長、曲率、山脊兩側、平地晝長', mesaOk && wallOk && ridgeOk && dayOk, JSON.stringify(alg));

    // 3. 山影跟著日照滑桿（春分，結果不隨測試日期變）：07:00、17:00 的陰影比 12:00 多；21:00 太陽在地平線下時不畫
    await page.click('#seasonSeg [data-season="spring"]');
    await setSun(page, 420);
    await drawn(page);
    const morning = await page.evaluate(() => window.__tw3d.map.getLayoutProperty('sunshade', 'visibility') === 'visible' ? document.getElementById('shadeHint').textContent : '');
    const ink3a = await inked(page);
    await setSun(page, 720);
    await drawn(page);
    const ink3b = await inked(page);
    await setSun(page, 1020);
    await drawn(page);
    const ink3c = await inked(page);
    await setSun(page, 1260);
    await drawn(page);
    const night = await shadeState(page);
    ok('3 山影跟著日照滑桿：早上、傍晚的陰影多於中午，夜裡不畫', ink3a.frac > ink3b.frac && ink3c.frac > ink3b.frac && night.vis === 'none' && /地平線下/.test(night.hint) && /陰影/.test(morning),
      JSON.stringify({ m: ink3a.frac, noon: ink3b.frac, eve: ink3c.frac, night }));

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
}
