// 2.9.0：可視範圍（viewshed.js）。演算法（海平面地平線、牆後遮擋）、點選、游標讀數、眼高與半徑、清單視線、
// 情境網址與減少動態、介紹卡「視域」、與海嘯模擬互相接手、分享連結與手機版面；
// 強化輪補上：讀取失敗與重試、讀取中取消、百岳清單失敗、網址容錯（原型屬性名、空欄位、101 座標網址）、切換半徑不累積海拔
// 由 scripts/qa-taiwan-3d.mjs 執行；BASE 為子站網址，OUT 為截圖目錄，ok(name, pass, detail) 記錄結果
let BASE, OUT, ok;

const waitFor = (page, fn, arg, ms = 90000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 });

// opts.net：在頁面內攔 fetch（WebKit 一啟用 page.route，MapLibre 在 Worker 內的圖磚請求就會卡住）。
// window.__net.fail／slow 是網址的正規式，測試中可隨時改：fail 回 503，slow 延遲 ms 毫秒再送出
// opts.allowWarn：這一組刻意讓讀取失敗，[viewshed] 警告是預期的；其他組收到就算錯誤（compute 的程式錯誤也會走同一個 catch）
async function open(browser, hash, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, isMobile: !!opts.mobile, hasTouch: !!opts.mobile, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const errors = [], reqs = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && !opts.allowWarn && /^\[viewshed\]/.test(m.text()))) errors.push(m.text()); });
  page.on('request', (r) => { if (/viewshed\.js/.test(r.url())) reqs.push(r.url().split('/').pop()); });
  if (opts.net) {
    await page.addInitScript((cfg) => {
      const f = window.fetch;
      window.__net = { fail: null, slow: null, ms: 0, ...cfg };
      window.fetch = (...a) => {
        const u = String(a[0]?.url || a[0]), n = window.__net;
        if (n.fail && new RegExp(n.fail).test(u)) return Promise.resolve(new Response('', { status: 503 }));
        if (n.slow && new RegExp(n.slow).test(u)) return new Promise((s) => setTimeout(s, n.ms)).then(() => f(...a));
        return f(...a);
      };
    }, opts.net);
  }
  await page.goto(BASE + (hash || ''), { waitUntil: 'load' });
  await waitFor(page, () => window.__tw3d && window.__tw3d.map.loaded());
  return { ctx, page, errors, reqs };
}

// 算完且掃描動畫結束。waitForFunction 不會等條件函式回傳的 Promise（Promise 本身就算成立），條件一律寫成同步：
// 先把模組的 debug 放到 window，再同步檢查
const ran = async (page) => {
  await waitFor(page, () => window.__tw3d.vs.on && !!document.getElementById('vsList'), null, 120000);
  await page.evaluate(async () => { window.__vsm = (await window.__tw3d.useViewshed()).debug; });
  await waitFor(page, () => !window.__vsm.run.anim && window.__vsm.run.drawn === 720, null, 60000);
};
const settle = (page) => page.waitForFunction(() => !window.__tw3d.map.isMoving(), null, { timeout: 30000 });
const info = (page) => page.evaluate(async () => {
  const r = (await window.__tw3d.useViewshed()).debug.run;
  return { o: { ...r.o }, G: r.F?.G, z: r.F?.z, visLand: r.S?.visLand, far: r.S?.far, drawn: r.drawn, anim: r.anim, peaks: r.peaks.map((p) => ({ rank: p.rank, name: p.name, km: +(p.d / 1000).toFixed(1) })), spots: r.spots.map((p) => p.name), hash: location.hash };
});

export default async function run(browser, opts) {
  ({ base: BASE, out: OUT, ok } = opts);
  const engine = browser.browserType().name();

  // 1–7：桌面，從工具鈕開始
  {
    const { ctx, page, errors, reqs } = await open(browser, '#cam=120.7,23.75,8.5,0,0');
    await page.waitForTimeout(1500);
    const before = reqs.length;

    // 1. 預設不載 viewshed.js；按 V 才載，進入點選狀態並列出四個情境
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('v');
    await waitFor(page, () => window.__tw3d.vs.picking, null, 30000);
    const st = await page.evaluate(() => ({
      pressed: document.getElementById('tView').getAttribute('aria-pressed'), title: document.getElementById('profileTitle').textContent,
      presets: [...document.querySelectorAll('#profileChart [data-vs-preset]')].map((b) => `${b.dataset.vsPreset}:${b.textContent}`), cursor: document.body.classList.contains('map-cursor-pick'),
    }));
    ok('1 首屏不載 viewshed.js，按 V 才載入並進入點選', before === 0 && reqs.length === 1 && st.pressed === 'true' && st.title === '可視範圍' && st.cursor
      && st.presets.join() === 'yushan:玉山主峰,xueshan:雪山主峰,hehuan:合歡山武嶺,t101:101 觀景台', JSON.stringify({ before, reqs, ...st }));

    // 2. 演算法：海平面上眼高 100 m，看得到的範圍到地平線 √(2·R·h)＝38.3 km 為止；牆後的海面看不到、牆面看得到
    //    （牆頂平的話，牆頂遠側本來就看不到，所以牆做成往外變高的斜面，每一格都該看得到）
    const alg = await page.evaluate(async () => {
      const m = (await window.__tw3d.useViewshed()).debug;
      const G = 1001, half = 500, K = new Float32Array(G).fill(100), Rm = 50000;
      const flat = m.sweep({ G, half, E: new Float32Array(G * G), K }, 100, Rm);
      const horizon = Math.sqrt(2 * 7323e3 * 100);
      let inside = 0, inVis = 0, outVis = 0, maxVis = 0;
      for (let c = 0; c < G * G; c++) {
        const d = flat.D[c];
        if (d > Rm) continue;
        if (flat.vis[c] === 2 && d > maxVis) maxVis = d;
        if (d < horizon - 300) { inside++; if (flat.vis[c] === 2) inVis++; } else if (d > horizon + 300 && flat.vis[c] === 2) outVis++;
      }
      // 10 km 處一圈 300 m 厚、500–1,100 m 高往外變高的牆，觀測點眼高 1.8 m
      const E = new Float32Array(G * G);
      for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const d = Math.hypot(i - half, j - half) * 100; if (Math.abs(d - 10000) < 150) E[j * G + i] = 500 + (d - 9850) * 2; }
      const wall = m.sweep({ G, half, E, K }, 1.8, Rm);
      let wallN = 0, wallVis = 0, behind = 0, behindVis = 0;
      for (let c = 0; c < G * G; c++) {
        const d = wall.D[c];
        if (d > Rm) continue;
        if (E[c] > 0) { wallN++; if (wall.vis[c] === 2) wallVis++; } else if (d > 10500) { behind++; if (wall.vis[c] === 2) behindVis++; }
      }
      // 清單的「視線比沿途最高的稜線高多少」在稜線處量：平地、眼高 100 m，400 m 外一道 140 m 的短牆，20 km 外 3,000 m 的目標。
      // 視線在牆的位置約高出牆頂 10 m；在目標處量（clear）會變成約 590 m
      const E2 = new Float32Array(G * G);
      for (let j = half - 3; j <= half + 3; j++) E2[j * G + half + 4] = 140;
      const s = m.sight({ G, half, E: E2, K }, 100, half + 200, half, 3000, 300), b = s.block, R = 7323e3;
      const lineAt = b && 100 + ((3000 - (s.dist * s.dist) / (2 * R) - 100) * b.d) / s.dist + (b.d * b.d) / (2 * R); // 視線在稜線處的海拔
      const ridge = b && { d: b.d, e: b.e, over: +Number(s.over).toFixed(2), gap: +(lineAt - b.e).toFixed(2), clear: Math.round(s.clear) };
      return { horizon: Math.round(horizon), maxVis: Math.round(maxVis), inFrac: inVis / inside, outVis, wallFrac: wallVis / wallN, behindFrac: behindVis / behind, ridge };
    });
    ok('2 演算法：海平面地平線距離與 √(2·R·h) 差 300 m 內；牆後看不到、牆看得到', Math.abs(alg.maxVis - alg.horizon) < 300 && alg.inFrac === 1 && alg.outVis === 0 && alg.wallFrac > 0.97 && alg.behindFrac < 0.002, JSON.stringify(alg));
    const rg = alg.ridge;
    ok('2 視線高出稜線多少在稜線處量（不是目標處）', !!rg && rg.e === 140 && rg.d < 500 && Math.abs(rg.over - rg.gap) < 0.05 && rg.over > 5 && rg.over < 20 && rg.clear > 400, JSON.stringify(rg));

    // 3. 點地圖：以點選處為觀測點計算，網址改為 #view=經度,緯度,眼高,半徑；掃描動畫畫完每一格
    await page.evaluate(() => { const m = window.__tw3d.map; m.fire('click', { lngLat: { lng: 120.7, lat: 23.75 }, point: m.project([120.7, 23.75]), originalEvent: new MouseEvent('click') }); });
    await ran(page);
    const i3 = await info(page);
    const px = await page.evaluate(async () => {
      const m = (await window.__tw3d.useViewshed()).debug, cv = m.canvas, d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      let n = 0;
      for (let k = 3; k < d.length; k += 4) if (d[k]) n++;
      return { n, inside: m.run.S.order.length, w: cv.width };
    });
    const stats3 = await page.textContent('#profileStats');
    ok('3 點地圖當觀測點：網址、統計、掃描畫完', i3.hash === '#view=120.7000,23.7500,1.8,80' && i3.o.eye === 1.8 && i3.o.km === 80 && i3.z === 10 && i3.drawn === 720
      && px.w === i3.G && px.n > px.inside * 0.97 && px.n <= px.inside && /看得到陸地 [\d,]+ km²/.test(stats3) && !(await page.evaluate(() => document.body.classList.contains('map-cursor-pick'))),
    JSON.stringify({ hash: i3.hash, G: i3.G, drawn: i3.drawn, px, stats3 }));

    // 4. 游標讀數：看得到的格說「看得到」，看不到的格說被哪道稜線擋住、要再高多少
    await settle(page);
    const targets = await page.evaluate(async () => {
      const { run } = (await window.__tw3d.useViewshed()).debug, F = run.F, m = window.__tw3d.map, out = {};
      const lonAt = (x) => (x / F.WORLD) * 360 - 180, latAt = (y) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / F.WORLD))) * 180 / Math.PI;
      // 距觀測點 8–20 km、上下左右 3 格都同一種結果的格點，避免游標落在邊界
      for (const want of [2, 1]) {
        for (let j = 6; j < F.G - 6 && !out[want]; j += 7) for (let i = 6; i < F.G - 6 && !out[want]; i += 7) {
          const c = j * F.G + i, d = run.D[c];
          if (d < 8000 || d > 20000 || run.vis[c] !== want) continue;
          let same = true;
          for (let dy = -3; dy <= 3 && same; dy++) for (let dx = -3; dx <= 3; dx++) if (run.vis[c + dy * F.G + dx] !== want) { same = false; break; }
          if (!same) continue;
          const ll = [lonAt(F.x0 + i + 0.5), latAt(F.y0 + j + 0.5)], p = m.project(ll);
          if (p.x > 420 && p.x < innerWidth - 80 && p.y > 80 && p.y < innerHeight - 330) out[want] = { x: p.x, y: p.y, ll };
        }
      }
      return out;
    });
    const hoverText = async (t, re) => {
      for (let i = 0; i < 6; i++) {
        await page.mouse.move(t.x + (i % 2), t.y + (i % 3));
        await page.waitForTimeout(300);
        const s = await page.textContent('#vsCursor');
        if (re.test(s)) return s;
      }
      return page.textContent('#vsCursor');
    };
    const hv = targets[2] ? await hoverText(targets[2], /^看得到/) : 'no visible target';
    const hh = targets[1] ? await hoverText(targets[1], /^看不到/) : 'no hidden target';
    ok('4 游標讀數：看得到／被稜線擋住並說要再高多少', /^看得到 · (海拔 [\d,]+ m|海面) · 距 [\d.,]+ km · 方位/.test(hv) && /^看不到 · .*被 [\d.,]+ km 外、海拔 [\d,]+ m 的稜線擋住，要再高約 [\d,]+ m 才看得到/.test(hh), `${hv} ｜ ${hh}`);

    // 5. 眼高改 120 m：看得到的陸地只會變多；半徑改 30 km：改用 zoom 11、網址跟著改
    await page.click('[data-vs-eye="120"]');
    await ran(page);
    const i5a = await info(page);
    await page.click('[data-vs-km="30"]');
    await ran(page);
    const i5b = await info(page);
    const chips = await page.evaluate(() => [...document.querySelectorAll('[data-vs-eye],[data-vs-km]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent).join('|'));
    ok('5 眼高 120 m 看得更多；半徑 30 km 用 zoom 11', i5a.visLand > i3.visLand && i5a.hash === '#view=120.7000,23.7500,120,80' && i5b.hash === '#view=120.7000,23.7500,120,30' && i5b.z === 11 && i5b.far <= 30000 && chips === '無人機 120 m|30 km',
      JSON.stringify({ land: [Math.round(i3.visLand), Math.round(i5a.visLand)], hashes: [i5a.hash, i5b.hash], z: i5b.z, chips }));

    // 6. 清單：按一個看得到的目標，地圖畫出視線、游標列說明距離與方位
    const hasList = await page.evaluate(() => document.querySelectorAll('#vsList .vs-t').length);
    if (!hasList) { await page.click('[data-vs-km="80"]'); await ran(page); }
    // 視線讀 viewshed-fx 圖源裡 kind 'sight' 的線（圖層在第一次計算時就加了，只看圖層在不在驗不到視線）
    const selInfo = () => page.evaluate(async () => {
      const r = (await window.__tw3d.useViewshed()).debug.run, b = document.querySelector('#vsList .vs-t');
      const sight = (window.__tw3d.map.getSource('viewshed-fx').serialize().data.features || []).filter((f) => f.properties.kind === 'sight');
      return { sel: r.sel?.name, at: r.sel && [r.sel.lon, r.sel.lat], over: r.sel?.over, pressed: b.getAttribute('aria-pressed'), text: document.getElementById('vsCursor').textContent, ends: sight.map((f) => f.geometry.coordinates.at(-1)) };
    });
    await page.click('#vsList .vs-t >> nth=0');
    const sel = await selInfo();
    const m6 = /視線比沿途最高的稜線高 ([\d,]+) m/.exec(sel.text), end = sel.ends[0];
    ok('6 清單按一下：視線畫到選中的目標，說明距離、方位與稜線處的餘裕', !!sel.sel && sel.pressed === 'true' && sel.text.startsWith(sel.sel) && /方位 \d+°/.test(sel.text)
      && sel.ends.length === 1 && Math.abs(end[0] - sel.at[0]) < 1e-9 && Math.abs(end[1] - sel.at[1]) < 1e-9
      && Number.isFinite(sel.over) === !!m6 && (!m6 || Math.abs(+m6[1].replace(/,/g, '') - Math.max(0, sel.over)) <= 1), JSON.stringify(sel));
    await page.click('#vsList .vs-t >> nth=0');
    const unsel = await selInfo();
    ok('6 再按一次取消：視線消失，按鈕與游標列回到預設', !unsel.sel && unsel.pressed === 'false' && unsel.ends.length === 0 && unsel.text === '游標移到地圖上：看那裡看不看得到、被哪道稜線擋住。', JSON.stringify(unsel));

    // 7. Esc 收掉面板、圖層、網址與按鈕狀態。
    //    先重現掃描動畫最後一段（方位已全部畫完、時間還沒到，圖源仍在播放）：收掉時圖源要停止播放，地圖才會回到閒置、不再每幀重畫
    await page.evaluate(async () => { const m = (await window.__tw3d.useViewshed()).debug; m.run.anim = true; window.__tw3d.map.getSource('viewshed').play(); });
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const off = await page.evaluate(() => ({ on: window.__tw3d.vs.on, hidden: document.getElementById('profile').hidden, pressed: document.getElementById('tView').getAttribute('aria-pressed'), vis: window.__tw3d.map.getLayoutProperty('viewshed', 'visibility'), hash: location.hash, cls: document.body.classList.contains('profile-vs'), playing: window.__tw3d.map.getSource('viewshed').hasTransition() }));
    ok('7 Esc 全部收掉', !off.on && off.hidden && off.pressed === 'false' && off.vis === 'none' && off.hash === '' && !off.cls, JSON.stringify(off));
    ok('7 動畫最後一段收掉：canvas 圖源停止播放', off.playing === false, JSON.stringify(off));
    ok('1–7 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 8. 玉山情境（網址進入、減少動態）：不播掃描、直接畫完；看得到雪山與北大武山；鏡頭框住觀測點
  {
    const { ctx, page, errors } = await open(browser, '#view=yushan', { reduced: true });
    await ran(page);
    const i8 = await info(page);
    await settle(page);
    const cam = await page.evaluate(() => { const m = window.__tw3d.map; return { z: +m.getZoom().toFixed(2), has: m.getBounds().contains([120.957, 23.47]) }; });
    const names = i8.peaks.map((p) => p.name);
    ok('8 玉山 150 km：減少動態直接畫完，雪山、北大武山看得到', i8.hash === '#view=yushan' && i8.o.ground === 3952 && i8.o.km === 150 && i8.z === 9 && i8.drawn === 720 && !i8.anim
      && names.includes('雪山') && names.includes('北大武山') && i8.peaks.length >= 40 && cam.has && cam.z >= 5 && cam.z <= 12,
    JSON.stringify({ hash: i8.hash, n: i8.peaks.length, far: i8.peaks.slice(-3), cam }));
    // 山頂型導覽點（雪山主峰）只列在百岳；山腰的山屋（排雲山莊，比玉山低 550 m、相距 0.86 km）照導覽點自己判斷
    ok('8 導覽點清單只排除山頂型：雪山主峰不重列，排雲山莊照常判斷', i8.spots.includes('排雲山莊') && !i8.spots.includes('雪山主峰'), JSON.stringify(i8.spots));
    // 9. 分享鈕帶 #view= 情境
    await page.evaluate(() => {
      const c = navigator.clipboard || {};
      c.writeText = async (u) => { window.__shared = u; };
      if (!navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: c, configurable: true });
    });
    await page.click('#tShare');
    await waitFor(page, () => !!window.__shared, null, 10000);
    const shared = await page.evaluate(() => window.__shared);
    ok('9 分享鈕的連結帶可視範圍情境', shared.endsWith('/taiwan-3d-map/#view=yushan'), shared);
    await page.screenshot({ path: `${OUT}/viewshed-yushan-${engine}.png` });
    ok('8–9 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 10. 百岳介紹卡「視域」：以真實山頂高度、半徑 150 km 計算；改開海嘯模擬時可視範圍收掉，反之亦然
  {
    const { ctx, page, errors } = await open(browser, '#peak=2');
    await waitFor(page, () => window.__tw3d.travel.sel?.kind === 'peak' && !document.getElementById('cardView').hidden, null, 60000);
    await page.click('#cardView');
    await ran(page);
    const i10 = await info(page);
    ok('10 百岳卡片「視域」：雪山真實高度、半徑 150 km', i10.o.label === '雪山' && Math.abs(i10.o.ground - 3884.6) < 0.01 && i10.o.km === 150 && /^#view=121\.2300,24\.3833,1\.8,150$/.test(i10.hash), JSON.stringify({ o: i10.o, hash: i10.hash }));
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('t');
    await waitFor(page, () => window.__tw3d.tsu.picking, null, 30000);
    const a = await page.evaluate(() => ({ on: window.__tw3d.vs.on, vis: window.__tw3d.map.getLayoutProperty('viewshed', 'visibility'), view: document.getElementById('tView').getAttribute('aria-pressed'), cls: document.body.classList.contains('profile-vs'), hash: location.hash }));
    await page.click('#profileChart [data-preset="ryukyu"]');
    await waitFor(page, () => window.__tw3d.tsu.on && !!document.getElementById('tsuList'), null, 120000);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('v');
    await waitFor(page, () => window.__tw3d.vs.picking, null, 30000);
    const b = await page.evaluate(() => ({ tsu: window.__tw3d.tsu.on, vis: window.__tw3d.map.getLayoutProperty('tsunami', 'visibility'), wave: document.getElementById('tWave').getAttribute('aria-pressed'), tsuCls: document.body.classList.contains('profile-tsu') }));
    ok('10 可視範圍與海嘯模擬互相接手', !a.on && a.vis === 'none' && a.view === 'false' && !a.cls && !a.hash.startsWith('#view=') && !b.tsu && b.vis === 'none' && b.wave === 'false' && !b.tsuCls, JSON.stringify({ a, b }));
    ok('10 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 11. 手機：101 觀景台情境，面板不撐出橫向捲動，清單可捲動，雷達圖在面板內
  {
    const { ctx, page, errors } = await open(browser, '#view=t101', { viewport: { width: 375, height: 812 }, mobile: engine !== 'firefox' });
    await ran(page);
    await settle(page);
    const st = await page.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
      const p = document.getElementById('profile'), radar = document.querySelector('.vs-radar'), list = document.getElementById('vsList');
      return { sw: document.documentElement.scrollWidth, panel: r(p), radar: r(radar), scroll: getComputedStyle(list).overflowY, eye: document.querySelector('[data-vs-eye="382"]')?.getAttribute('aria-pressed'), note: document.getElementById('profileNote').textContent };
    });
    await page.screenshot({ path: `${OUT}/viewshed-mobile-${engine}.png` });
    const inside = st.radar[0] >= st.panel[0] && st.radar[2] <= st.panel[2] && st.radar[1] >= st.panel[1] && st.radar[3] <= st.panel[3] && st.radar[2] - st.radar[0] > 60;
    ok('11 手機版面不橫向捲動，雷達圖在面板內', st.sw <= 375 && st.panel[2] <= 375 && inside && st.scroll === 'auto' && st.eye === 'true' && /382 m/.test(st.note), JSON.stringify(st));
    // 手機沒有游標：說明寫「點地圖上一處」；用觸控點一下計算範圍內、面板上方的地圖，讀數要更新（Firefox 不支援 isMobile／觸控情境，改用滑鼠點）
    const hint = await page.textContent('#vsCursor');
    const tp = await page.evaluate(async () => {
      const { run } = (await window.__tw3d.useViewshed()).debug, m = window.__tw3d.map, top = document.getElementById('profile').getBoundingClientRect().top;
      for (const [dx, dy] of [[0, 0.06], [0.06, 0.04], [-0.06, 0.04], [0, 0.12], [0.1, 0.1], [-0.1, 0.1]]) {
        const p = m.project([run.o.lon + dx, run.o.lat + dy]);
        if (p.x > 30 && p.x < innerWidth - 30 && p.y > 70 && p.y < top - 20) return { x: p.x, y: p.y };
      }
      return null;
    });
    if (tp) { if (engine !== 'firefox') await page.touchscreen.tap(tp.x, tp.y); else await page.mouse.click(tp.x, tp.y); await page.waitForTimeout(800); }
    const tapped = await page.evaluate(() => document.getElementById('vsCursor')?.textContent);
    ok('11 手機：說明寫點地圖，點一下讀出看不看得到', hint === '點地圖上一處：看那裡看不看得到、被哪道稜線擋住。' && !!tp && /^(看得到|看不到) · /.test(tapped || ''), JSON.stringify({ hint, tp, tapped }));
    ok('11 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 12. 讀取失敗與中途取消：百岳清單與 zoom 11 地形圖磚回 503；鏡頭停在低縮放，地圖自己的地形圖磚不受影響
  {
    const { ctx, page, errors } = await open(browser, '#cam=121.0,23.9,6.5,0,0', { reduced: true, allowWarn: true, net: { fail: 'peaks\\.json|/terrarium/11/' } });
    const net = (cfg) => page.evaluate((c) => Object.assign(window.__net, c), cfg);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('v');
    await waitFor(page, () => window.__tw3d.vs.picking, null, 30000);
    await page.click('#profileChart [data-vs-preset="hehuan"]');
    await ran(page);
    const p1 = await page.evaluate(() => ({ h: document.querySelector('.vs-h').textContent, sum: document.getElementById('profileSummary').textContent, n: window.__vsm.run.peaks.length, ok: window.__vsm.run.peaksOk }));
    ok('12 百岳清單讀取失敗：不寫「看得到的百岳 0 座」，改說讀取失敗，導覽點照常', /^百岳清單讀取失敗，這次沒有列出百岳 · 導覽點 \d+ 處$/.test(p1.h) && /百岳清單讀取失敗/.test(p1.sum) && !/百岳 0 座/.test(p1.h + p1.sum), JSON.stringify(p1));

    // 改 30 km（zoom 11）讀取失敗：上一次 80 km 的結果在 prep 時就收掉，面板給「再試一次」與「換觀測點」
    await page.click('[data-vs-km="30"]');
    await waitFor(page, () => /讀取失敗/.test(document.getElementById('profileStats').textContent), null, 60000);
    const f1 = await page.evaluate(() => ({
      stats: document.getElementById('profileStats').textContent, retry: !!document.getElementById('vsRetry'), again: !!document.getElementById('vsAgain'),
      vis: window.__tw3d.map.getLayoutProperty('viewshed', 'visibility'), fx: (window.__tw3d.map.getSource('viewshed-fx').serialize().data.features || []).length, hash: location.hash, on: window.__tw3d.vs.on,
    }));
    ok('12 地形讀取失敗：面板有「再試一次」與「換觀測點」，地圖與網址不留上一次的結果', f1.retry && f1.again && f1.vis === 'none' && f1.fx === 0 && !f1.hash.startsWith('#view=') && f1.on, JSON.stringify(f1));

    // 網路恢復後按「再試一次」：同一組設定（30 km）重算成功，失敗的圖磚沒有卡在快取，百岳清單也重新讀到
    await net({ fail: null });
    if (f1.retry) { await page.click('#vsRetry'); await ran(page); }
    const r1 = await info(page);
    const h1 = await page.evaluate(() => document.querySelector('.vs-h')?.textContent || '');
    ok('12 再試一次：同一組設定重算成功', f1.retry && r1.o.km === 30 && r1.z === 11 && r1.drawn === 720 && /^#view=121\.\d{4},24\.\d{4},1\.8,30$/.test(r1.hash) && /^看得到的百岳 \d+ 座/.test(h1), JSON.stringify({ hash: r1.hash, z: r1.z, h1 }));

    // 讀取中按 Esc：zoom 9 圖磚延遲 3 秒，回來後也不能把結果畫回地圖、寫回網址
    await net({ slow: '/terrarium/9/', ms: 3000 });
    await page.click('[data-vs-km="150"]');
    await waitFor(page, () => /讀取地形格網/.test(document.getElementById('profileStats').textContent), null, 10000);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(4500);
    const c1 = await page.evaluate(() => ({
      on: window.__tw3d.vs.on, hidden: document.getElementById('profile').hidden, vis: window.__tw3d.map.getLayoutProperty('viewshed', 'visibility'),
      hash: location.hash, S: !!window.__vsm.run.S, pressed: document.getElementById('tView').getAttribute('aria-pressed'),
    }));
    ok('12 讀取中按 Esc：圖磚回來後不會畫回地圖或寫回網址', !c1.on && c1.hidden && c1.vis === 'none' && c1.hash === '' && !c1.S && c1.pressed === 'false', JSON.stringify(c1));
    ok('12 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 13. 網址：原型屬性名、空欄位、101 觀景台改過參數的座標網址；切換半徑後觀測點海拔不累積
  {
    const { ctx, page, errors } = await open(browser, '#view=constructor', { reduced: true });
    const picking = await waitFor(page, () => window.__tw3d.vs.picking, null, 20000).then(() => true, () => false);
    const e0 = errors.length;
    await page.evaluate(async () => { (await window.__tw3d.useViewshed()).openHash('foo'); });
    const picking2 = await page.evaluate(() => window.__tw3d.vs.picking);
    ok('13 #view=constructor、#view=foo：當成無效網址，進入點選、不丟例外', picking && picking2 && e0 === 0, JSON.stringify({ picking, picking2, errors: errors.slice(0, 2) }));

    const state = () => page.evaluate(() => ({
      hash: location.hash, eyes: [...document.querySelectorAll('[data-vs-eye]')].map((b) => `${b.dataset.vsEye}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`).join(','),
      note: document.getElementById('profileNote').textContent, label: window.__vsm.run.o.label, eye: window.__vsm.run.o.eye, km: window.__vsm.run.o.km,
    }));
    const NOTE101 = '89 樓室內觀景台離地約 382 m。地形資料不含建物，周圍大樓的遮擋沒有算進去。';
    await page.evaluate(async () => { (await window.__tw3d.useViewshed()).openHash('121.5645,25.0340,,30'); });
    await ran(page);
    const t1 = await state();
    ok('13 空的眼高欄用預設 1.8 m；101 觀景台的座標網址認回名稱與說明，382 m 鈕還在', t1.eye === 1.8 && t1.km === 30 && t1.label === '台北 101 觀景台' && t1.hash === '#view=121.5645,25.0340,1.8,30'
      && t1.eyes === '1.8*,30,120,382' && t1.note.startsWith('觀測點海拔 ') && /眼高 1\.8 m/.test(t1.note) && t1.note.endsWith(NOTE101), JSON.stringify(t1));
    await page.click('[data-vs-eye="382"]');
    await ran(page);
    const t2 = await state();
    await page.click('[data-vs-km="80"]');
    await ran(page);
    const t3 = await state();
    ok('13 101 情境改回 382 m、80 km：說明列回到情境說明，網址回到 #view=t101', t2.hash === '#view=121.5645,25.0340,382,30' && t2.note === NOTE101 && t2.eyes === '1.8,30,120,382*' && t3.hash === '#view=t101' && t3.note === NOTE101,
      JSON.stringify({ t2, t3: t3.hash }));

    // 太魯閣峽谷谷地：三個 zoom 的所在格高度不同。80→150→80 km 後的觀測點海拔與面積，要和直接開同一個網址相同
    await page.evaluate(async () => { (await window.__tw3d.useViewshed()).openHash('121.5400,24.1800,1.8,80'); });
    await ran(page);
    const g1 = await info(page);
    await page.click('[data-vs-km="150"]');
    await ran(page);
    const g2 = await info(page);
    await page.click('[data-vs-km="80"]');
    await ran(page);
    const g3 = await info(page);
    ok('13 切換半徑不累積觀測點海拔：80→150→80 km 和直接開網址的結果相同', g3.o.ground === g1.o.ground && g3.visLand === g1.visLand && g3.hash === g1.hash,
      JSON.stringify({ hash: [g1.hash, g3.hash], ground: [g1.o.ground, g2.o.ground, g3.o.ground], land: [g1.visLand, g3.visLand].map(Math.round) }));
    ok('13 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }
}
