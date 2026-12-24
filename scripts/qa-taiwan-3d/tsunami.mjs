// 2.8.0：海嘯走時模擬（tsunami.js）。走時演算法、情境、時間軸鍵盤操作、游標讀數、地震彈窗入口、清除與手機版面
// 由 scripts/qa-taiwan-3d.mjs 執行；BASE 為子站網址，OUT 為截圖目錄，ok(name, pass, detail) 記錄結果
let BASE, OUT, ok;

const waitFor = (page, fn, arg, ms = 90000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 });

async function open(browser, hash, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, isMobile: !!opts.mobile, hasTouch: !!opts.mobile, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const errors = [], reqs = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', (r) => { if (/tsunami\.js/.test(r.url())) reqs.push(r.url().split('/').pop()); });
  await page.goto(BASE + (hash || ''), { waitUntil: 'load' });
  await waitFor(page, () => window.__tw3d && window.__tw3d.map.loaded());
  return { ctx, page, errors, reqs };
}

const camOk = (page, zmin) => page.evaluate((zmin) => { const m = window.__tw3d.map, c = m.getCenter(), z = m.getZoom(); return { ok: z >= zmin && z <= 6.81 && m.getBounds().contains([121, 23.7]) && c.lat > 15 && c.lat < 28, z: +z.toFixed(2), c: [+c.lng.toFixed(2), +c.lat.toFixed(2)] }; }, zmin);
const settle = (page) => page.waitForFunction(() => !window.__tw3d.map.isMoving(), null, { timeout: 30000 });
const ran = (page) => waitFor(page, () => window.__tw3d.tsu.on && !!document.getElementById('tsuList'), null, 120000);
const ports = (page) => page.evaluate(async () => (await window.__tw3d.useTsunami()).debug.run.ports.map((p) => ({ id: p.id, name: p.name, min: Number.isFinite(p.t) ? p.t / 60 : null })));

export default async function run(browser, opts) {
  ({ base: BASE, out: OUT, ok } = opts);
  const engine = browser.browserType().name();

  // 1. 預設不載 tsunami.js；按 T 才載，進入點選狀態並列出四個情境
  {
    const { ctx, page, errors, reqs } = await open(browser, '#cam=121,23.7,6.2,0,0');
    await page.waitForTimeout(1500);
    const before = reqs.length;
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('t');
    await waitFor(page, () => window.__tw3d.tsu.picking, null, 30000);
    const st = await page.evaluate(() => ({
      pressed: document.getElementById('tWave').getAttribute('aria-pressed'), title: document.getElementById('profileTitle').textContent,
      presets: [...document.querySelectorAll('#profileChart [data-preset]')].map((b) => b.dataset.preset), cursor: document.body.classList.contains('map-cursor-pick'),
    }));
    ok('1 首屏不載 tsunami.js，按 T 才載入並進入點選', before === 0 && reqs.length === 1 && st.pressed === 'true' && st.title === '海嘯走時模擬' && st.cursor
      && st.presets.join() === 'hualien2024,pingtung2006,manila,ryukyu', JSON.stringify({ before, reqs, ...st }));

    // 2. 演算法：均勻 4,000 m 水深時，任意方向的走時與 距離 ÷ √(g·h) 差 3% 以內（16 方向的格網誤差）
    const acc = await page.evaluate(async () => {
      const m = await window.__tw3d.useTsunami();
      const { W, H } = m.debug, n = W * H, c = Math.sqrt(9.81 * 4000);
      const g = { slow: new Float32Array(n).fill(1 / c), rowM: new Float64Array(H).fill(2000) };
      const cx = 384, cy = 256, T = m.solve(g, [cy * W + cx]);
      const errs = [[200, 0], [150, 150], [200, 70], [90, 210], [-170, 33], [-120, -200]].map(([dx, dy]) => {
        const exact = (Math.hypot(dx, dy) * 2000) / c, got = T[(cy + dy) * W + cx + dx];
        return Math.abs(got - exact) / exact;
      });
      return { max: Math.max(...errs) };
    });
    ok('2 均勻水深的走時誤差在 3% 以內', acc.max < 0.03, `最大誤差 ${(acc.max * 100).toFixed(2)}%`);

    // 3. 點海上：以點選處為震源計算，網址改為 #tsunami=經度,緯度
    await page.evaluate(() => window.__tw3d.map.jumpTo({ center: [121.5, 23.5], zoom: 6.2, pitch: 0, bearing: 0 }));
    await page.waitForTimeout(600);
    await page.evaluate(() => { const m = window.__tw3d.map; m.fire('click', { lngLat: { lng: 122.3, lat: 23.6 }, point: m.project([122.3, 23.6]), originalEvent: new MouseEvent('click') }); });
    await ran(page);
    const p3 = await ports(page);
    ok('3 點海上當震源：網址、港口列表由快到慢', /^#tsunami=122\.300,23\.600$/.test(await page.evaluate(() => location.hash))
      && p3.length === 22 && p3.every((p, i) => i === 0 || p.min === null || p3[i - 1].min === null || p3[i - 1].min <= p.min) && p3[0].id === 'hualien',
    `${await page.evaluate(() => location.hash)} ${p3.slice(0, 3).map((p) => `${p.name}${p.min?.toFixed(1)}`).join(' ')}`);

    // 4. 游標讀數：海上顯示水深、波速與到達時間
    await page.waitForFunction(() => !window.__tw3d.map.isMoving(), null, { timeout: 30000 });
    // 播放中主執行緒很忙，WebKit 的 mousemove 可能晚到：輕移幾次並等讀數出現
    const hp = await page.evaluate(() => {
      const m = window.__tw3d.map, p = m.project([123.5, 22.5]), el = document.elementFromPoint(p.x, p.y);
      window.__mm = { n: 0, last: null };
      m.on('mousemove', (e) => { window.__mm.n++; window.__mm.last = [+e.lngLat.lng.toFixed(3), +e.lngLat.lat.toFixed(3)]; });
      return { x: p.x, y: p.y, el: el ? `${el.tagName}.${[...el.classList].join('.')}` : null };
    });
    for (let i = 0; i < 6 && !/波速約/.test(await page.textContent('#tsuCursor')); i++) {
      await page.mouse.move(hp.x + i, hp.y + i);
      await page.waitForTimeout(400);
    }
    const hv = await page.textContent('#tsuCursor');
    const kmh = +(/波速約\s*([\d,]+)/.exec(hv)?.[1] || '0').replace(/,/g, ''), depth = +(/水深\s*([\d,]+)/.exec(hv)?.[1] || '0').replace(/,/g, '');
    const hoverOk = depth > 3000 && Math.abs(kmh - Math.sqrt(9.81 * depth) * 3.6) < 2 && /震後/.test(hv);
    // 失敗時附上地圖收到的 mousemove 次數、游標處元素、畫布與容器尺寸，分辨是事件沒到（例如畫布只畫半截）還是讀數錯
    let why = '';
    if (!hoverOk) {
      why = JSON.stringify({ hp: [Math.round(hp.x), Math.round(hp.y)], el: hp.el, ...(await page.evaluate(({ x, y }) => {
        const m = window.__tw3d.map, cv = m.getCanvas(), r = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
        return { mm: window.__mm, on: window.__tw3d.tsu.on, canvas: r(cv), box: r(m.getContainer()), stack: document.elementsFromPoint(x, y).slice(0, 3).map((e) => `${e.tagName}.${[...e.classList].join('.')}`) };
      }, hp)) });
      await page.screenshot({ path: `${OUT}/tsunami-hover-fail-${engine}.png` });
    }
    ok('4 游標讀數：深海波速與 √(g·h) 一致', hoverOk, hoverOk ? hv : `${hv} ${why}`);

    // 5. 時間軸鍵盤：Home、PageUp、End；港口依時間亮起
    await page.focus('#tsuTrack');
    await page.keyboard.press('Home');
    for (let i = 0; i < 3; i++) await page.keyboard.press('PageUp');
    await page.waitForTimeout(300);
    const k30 = await page.evaluate(() => ({ now: document.getElementById('tsuTrack').getAttribute('aria-valuenow'), text: document.getElementById('tsuTrack').getAttribute('aria-valuetext'), hit: document.querySelectorAll('#tsuList li.hit').length }));
    const want30 = p3.filter((p) => p.min !== null && p.min <= 30).length;
    await page.keyboard.press('End');
    await page.waitForTimeout(300);
    const kEnd = await page.evaluate(() => ({ now: +document.getElementById('tsuTrack').getAttribute('aria-valuenow'), max: +document.getElementById('tsuTrack').getAttribute('aria-valuemax'), hit: document.querySelectorAll('#tsuList li.hit').length }));
    ok('5 時間軸 Home／PageUp／End，港口依到達時間亮起', k30.now === '30' && k30.hit === want30 && /震後 30 分，已到達/.test(k30.text) && kEnd.now === kEnd.max && kEnd.hit === p3.filter((p) => p.min !== null).length,
      JSON.stringify({ k30, want30, kEnd }));

    // 6. 空白鍵播放／暫停；Esc 收掉面板、圖層、網址與按鈕狀態
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press(' ');
    const playing = await page.evaluate(async () => (await window.__tw3d.useTsunami()).debug.run.playing);
    await page.keyboard.press(' ');
    const paused = await page.evaluate(async () => !(await window.__tw3d.useTsunami()).debug.run.playing);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const off = await page.evaluate(() => ({ on: window.__tw3d.tsu.on, hidden: document.getElementById('profile').hidden, pressed: document.getElementById('tWave').getAttribute('aria-pressed'), vis: window.__tw3d.map.getLayoutProperty('tsunami', 'visibility'), hash: location.hash, tsu: document.body.classList.contains('profile-tsu') }));
    ok('6 空白鍵播放暫停，Esc 全部收掉', playing && paused && !off.on && off.hidden && off.pressed === 'false' && off.vis === 'none' && off.hash === '' && !off.tsu, JSON.stringify({ playing, paused, ...off }));

    // 7. 改用其他剖面工具時，海嘯模擬被收掉
    await page.keyboard.press('t');
    await waitFor(page, () => window.__tw3d.tsu.picking, null, 30000);
    await page.click('#profileChart [data-preset="pingtung2006"]');
    await ran(page);
    await page.click('#tRain');
    await page.waitForTimeout(300);
    const swap = await page.evaluate(() => ({ on: window.__tw3d.tsu.on, vis: window.__tw3d.map.getLayoutProperty('tsunami', 'visibility'), title: document.getElementById('profileTitle').textContent, wave: document.getElementById('tWave').getAttribute('aria-pressed'), rain: document.getElementById('tRain').getAttribute('aria-pressed') }));
    ok('7 改按落雨順流：海嘯模擬收掉', !swap.on && swap.vis === 'none' && swap.title === '落雨順流追蹤' && swap.wave === 'false' && swap.rain === 'true', JSON.stringify(swap));
    ok('1–7 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 8. 2024 花蓮情境（網址進入）：與那國島走時與實測同一量級，面板列出對照
  {
    const { ctx, page, errors } = await open(browser, '#tsunami=hualien2024');
    await ran(page);
    const p = await ports(page);
    const kub = p.find((x) => x.id === 'kubura'), hua = p.find((x) => x.id === 'hualien');
    const chk = await page.textContent('.tsu-check');
    await settle(page);
    const c8 = await camOk(page, 4.5);
    ok('8 鏡頭框住台灣與震源（不跑到南極）', c8.ok, JSON.stringify(c8));
    ok('8 花蓮 2024：與那國島模擬 14–26 分（實測約 16 分），花蓮 10 分內', kub.min > 14 && kub.min < 26 && hua.min < 10 && /實測約 16 分/.test(chk),
      `與那國島 ${kub.min.toFixed(1)} 分、花蓮 ${hua.min.toFixed(1)} 分；${chk}`);
    await page.waitForTimeout(6000);
    await page.screenshot({ path: `${OUT}/tsunami-hualien-${engine}.png` });
    ok('8 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 9. 斷層線情境：馬尼拉海溝沿線同時起算，最先到的是屏東後壁湖；減少動態時直接畫出最後的靜態圖
  {
    const { ctx, page, errors } = await open(browser, '#tsunami=manila', { reduced: true });
    await ran(page);
    const p = await ports(page);
    const st = await page.evaluate(async () => { const r = (await window.__tw3d.useTsunami()).debug.run; return { playing: r.playing, atEnd: r.t === r.tEnd, seeds: Array.from(r.T).filter((t) => t === 0).length }; });
    const tw = p.filter((x) => !['kubura', 'ishigaki', 'miyako', 'naha', 'xiamen', 'kinmen'].includes(x.id));
    ok('9 馬尼拉海溝：線震源、後壁湖最先、減少動態不播放', st.seeds > 50 && tw[0].id === 'houbihu' && !st.playing && st.atEnd, JSON.stringify({ ...st, first: tw.slice(0, 3).map((x) => `${x.name}${x.min.toFixed(1)}`) }));
    ok('9 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 10. 地震目錄彈窗的「海嘯走時」：以該筆震央計算
  {
    const { ctx, page, errors } = await open(browser, '#cam=121.598,23.836,9.5,0,0');
    await page.click('#tab-layers');
    await page.click('label:has(#qCatalog)');
    await waitFor(page, () => window.__tw3d.quake.list && window.__tw3d.quake.live !== 'pending', null, 60000);
    await page.evaluate(() => { const q = window.__tw3d.quake; q.T = Infinity; });
    await page.waitForFunction(() => !window.__tw3d.map.isMoving(), null, { timeout: 30000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => { const m = window.__tw3d.map; m.fire('click', { lngLat: { lng: 121.598, lat: 23.836 }, point: m.project([121.598, 23.836]), originalEvent: new MouseEvent('click') }); });
    await page.waitForSelector('.maplibregl-popup [data-tsu]', { timeout: 20000 });
    await page.click('.maplibregl-popup [data-tsu]');
    await ran(page);
    const st = await page.evaluate(() => ({ stats: document.getElementById('profileStats').textContent, note: document.getElementById('profileNote').textContent, popup: !!document.querySelector('.maplibregl-popup') }));
    ok('10 地震彈窗「海嘯走時」以該筆震央計算', /^M7\.4 地震/.test(st.stats) && /us7000m9g4/.test(st.note) && !st.popup, JSON.stringify(st));
    ok('10 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 11. 手機：面板不撐出橫向捲動，港口列表可捲動
  {
    const { ctx, page, errors } = await open(browser, '#tsunami=ryukyu', { viewport: { width: 375, height: 812 }, mobile: engine !== 'firefox' });
    await ran(page);
    await page.waitForTimeout(3000);
    await settle(page);
    const c11 = await camOk(page, 5);
    ok('11 手機鏡頭只框台灣沿岸，zoom 5 以上', c11.ok, JSON.stringify(c11));
    const st = await page.evaluate(() => { const l = document.getElementById('tsuList'), r = document.getElementById('profile').getBoundingClientRect(); return { sw: document.documentElement.scrollWidth, scroll: getComputedStyle(l).overflowY, right: Math.round(r.right), list: l.querySelectorAll('li').length, tall: l.clientHeight, cut: ['profileStats', 'profileNote', 'tsuCursor'].filter((i) => { const e = document.getElementById(i); return getComputedStyle(e).overflow !== 'visible' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1); }) }; });
    await page.screenshot({ path: `${OUT}/tsunami-mobile-${engine}.png` });
    ok('11 手機版面不橫向捲動，統計與說明不截斷，港口清單至少三列', st.sw <= 375 && st.right <= 375 && st.scroll === 'auto' && st.list === 22 && st.tall >= 80 && !st.cut.length, JSON.stringify(st));
    ok('11 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 12. PR #26 審查的三項：選著導覽點時時間軸左右鍵不切換導覽點；分享鈕帶海嘯情境；GPX 與 360° 稜線接手面板時收掉模擬（含還在算的）
  {
    const { ctx, page, errors } = await open(browser, '#spot=yushan');
    await waitFor(page, () => window.__tw3d.state.current?.id === 'yushan', null, 30000);
    await page.evaluate(() => {
      const c = navigator.clipboard || {};
      c.writeText = async (u) => { window.__shared = u; };
      if (!navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: c, configurable: true });
    });
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('t');
    await waitFor(page, () => window.__tw3d.tsu.picking, null, 30000);
    await page.click('#profileChart [data-preset="pingtung2006"]');
    await ran(page);
    await page.focus('#tsuTrack');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const k = await page.evaluate(async () => ({ spot: window.__tw3d.state.current?.id, hash: location.hash, t: (await window.__tw3d.useTsunami()).debug.run.t, on: window.__tw3d.tsu.on }));
    ok('12 時間軸左右鍵只動時間，不切換導覽點', k.spot === 'yushan' && k.hash === '#tsunami=pingtung2006' && k.t === 120 && k.on, JSON.stringify(k));

    await page.click('#tShare');
    await waitFor(page, () => !!window.__shared, null, 10000);
    const shared = await page.evaluate(() => window.__shared);
    ok('12 分享鈕的連結帶海嘯情境', shared.endsWith('/taiwan-3d-map/#tsunami=pingtung2006'), shared);

    const gone = () => page.evaluate(async () => {
      const r = (await window.__tw3d.useTsunami()).debug.run;
      return { on: window.__tw3d.tsu.on, playing: r.playing, vis: window.__tw3d.map.getLayoutProperty('tsunami', 'visibility'), tsuCls: document.body.classList.contains('profile-tsu'), hash: location.hash, title: document.getElementById('profileTitle').textContent, wave: document.getElementById('tWave').getAttribute('aria-pressed') };
    });
    await page.evaluate(() => document.getElementById('gpxDemoBtn').click());
    await waitFor(page, () => /^GPX · /.test(document.getElementById('profileTitle').textContent), null, 60000);
    const g = await gone();
    ok('12 匯入 GPX 接手面板：海嘯模擬收掉', !g.on && !g.playing && g.vis === 'none' && !g.tsuCls && !g.hash.startsWith('#tsunami=') && g.wave === 'false', JSON.stringify(g));

    // 模擬還在算時就開 360° 稜線：算完也不能蓋回面板
    await page.evaluate(async () => {
      const w = window.__tw3d, m = await w.useTsunami();
      m.runPreset('hualien2024');
      w.openSkyline(w.SPOTS.find((s) => s.id === 'yushan'));
    });
    await page.waitForTimeout(4000);
    const s = await gone();
    ok('12 模擬計算中開 360° 稜線：模擬作廢、面板留給稜線', !s.on && !s.playing && s.vis === 'none' && !s.tsuCls && !s.hash.startsWith('#tsunami=') && /^360° 環景稜線/.test(s.title), JSON.stringify(s));
    ok('12 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }
}
