// 審查修正的定向回歸：只測受影響流程，不是整站 QA
// 由 scripts/qa-taiwan-3d.mjs 執行；BASE 為子站網址，OUT 為截圖目錄，ok(name, pass, detail) 記錄結果
let BASE, OUT, ok;

async function open(browser, hash, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 720 }, reducedMotion: opts.reducedMotion || 'no-preference', isMobile: !!opts.mobile, hasTouch: !!opts.mobile });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + (hash || ''), { waitUntil: 'load' });
  await page.waitForFunction(() => window.__tw3d && window.__tw3d.map.loaded(), null, { timeout: 120000 });
  return { ctx, page, errors };
}
const rect = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
const overlap = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b && a.w > 0 && b.w > 0;
const waitFor = (page, fn, arg, ms = 90000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 });

export default async function run(browser, opts) {
  ({ base: BASE, out: OUT, ok } = opts);
    // 0. 水深補回：zoom 12 的海底地形模式，花蓮外海地形要低於海平面；衛星模式則壓平在 0 m 以上
    {
      const { ctx, page, errors } = await open(browser, '#cam=121.80,23.95,12,0,50');
      await page.waitForTimeout(2000);
      await page.evaluate(() => { const m = window.__tw3d.map; m.stop(); m.jumpTo({ center: [121.8, 23.95], zoom: 12, pitch: 50, bearing: 0 }); document.querySelector('[data-base="ocean"]').click(); });
      await waitFor(page, () => window.__tw3d.map.loaded() && window.__tw3d.map.areTilesLoaded());
      await page.waitForTimeout(1500);
      const oceanH = await page.evaluate(() => window.__tw3d.map.queryTerrainElevation([121.8, 23.95]));
      const sampled = await page.evaluate(() => window.__tw3d.elevationAt(121.8, 23.95, 12));
      ok('0 海底模式 zoom 12 地形保有水深', oceanH !== null && oceanH < -200, `terrain=${Math.round(oceanH)} sampler=${Math.round(sampled)}`);
      await page.evaluate(() => document.querySelector('[data-base="satellite"]').click());
      await waitFor(page, () => window.__tw3d.map.loaded() && window.__tw3d.map.areTilesLoaded());
      await page.waitForTimeout(1500);
      const satH = await page.evaluate(() => window.__tw3d.map.queryTerrainElevation([121.8, 23.95]));
      ok('0 衛星模式海面壓平', satH !== null && satH >= -1, `terrain=${Math.round(satH)}`);
      ok('0 無 JS 錯誤', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 1. 減少動態：路線不可卡在第一站
    {
      const { ctx, page, errors } = await open(browser, '#tour=peaks', { reducedMotion: 'reduce' });
      try {
        await waitFor(page, () => document.getElementById('playerStop').textContent.startsWith('2.'), null, 40000);
        ok('1 減少動態時路線自動換站', true);
      } catch { ok('1 減少動態時路線自動換站', false, await page.evaluate(() => document.getElementById('playerStop').textContent)); }
      ok('1 無 JS 錯誤', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 2/6/9. 路線飛行中按工具列縮放 → 暫停、不在半空停留；繼續 → 重新飛到本站並開始停留；剖面會暫停路線
    {
      const { ctx, page, errors } = await open(browser, '#tour=peaks');
      // 停留時的環繞也算 isMoving；WebKit 載入較慢，第一段飛行可能已結束，所以要等到「尚未抵達本站」的飛行階段
      await waitFor(page, () => document.getElementById('playerStop').textContent && !window.__tw3d.tour.arrived && window.__tw3d.map.isMoving());
      await page.click('#tZoomIn');
      await page.waitForTimeout(500);
      const icon = await page.getAttribute('#pPlay use', 'href');
      ok('2 飛行中按縮放會暫停路線', icon === '#i-play', icon);
      const p0 = await page.evaluate(() => document.querySelector('#playerTrack i.cur')?.style.getPropertyValue('--p'));
      ok('2 暫停時沒有開始停留進度', !p0 || +p0 === 0, `p=${p0}`);
      await page.click('#pPlay');
      // 不變式：停留進度在跑時，鏡頭中心就是「目前這一站」（輪詢可能晚到下一站，所以不寫死第 1 站）
      const dwellAt = await page.evaluate(() => new Promise((res) => {
        const check = () => {
          const p = +(document.querySelector('#playerTrack i.cur')?.style.getPropertyValue('--p') || 0);
          if (p > 0.05) {
            const short = document.getElementById('playerStop').textContent.replace(/^\d+\.\s*/, '');
            const s = window.__tw3d.SPOTS.find((x) => x.short === short);
            const c = window.__tw3d.map.getCenter();
            return res({ stop: short, dLng: Math.abs(c.lng - s.lon), dLat: Math.abs(c.lat - s.lat), p });
          }
          requestAnimationFrame(check);
        };
        check();
      }));
      ok('9 繼續後在本站位置停留', dwellAt.dLng < 0.02 && dwellAt.dLat < 0.02, JSON.stringify(dwellAt));
      await page.click('#cardProfile');
      await page.waitForTimeout(400);
      ok('6 開剖面會暫停路線', (await page.getAttribute('#pPlay use', 'href')) === '#i-play');
      // 10. 關閉剖面、重新點選模式後 resize 不會畫回舊剖面
      await waitFor(page, () => /長/.test(document.getElementById('profileStats').textContent));
      await page.click('#profileClose');
      await page.click('#tProfile');
      await page.setViewportSize({ width: 1240, height: 720 });
      await page.waitForTimeout(500);
      const stats = await page.textContent('#profileStats');
      ok('10 重新點選時不殘留舊剖面', stats.includes('點選起點'), stats);
      await page.click('#profileClose');
      // 3. 路線停留中拖曳：第一次拖曳就移動地圖並暫停
      await page.click('#pPlay');
      await waitFor(page, () => +(document.querySelector('#playerTrack i.cur')?.style.getPropertyValue('--p') || 0) > 0.05);
      const before = await page.evaluate(() => window.__tw3d.map.getCenter().toArray());
      await page.mouse.move(700, 400);
      await page.mouse.down();
      for (let k = 1; k <= 10; k++) await page.mouse.move(700 + k * 15, 400 + k * 6);
      await page.mouse.up();
      await page.waitForTimeout(400);
      const after = await page.evaluate(() => window.__tw3d.map.getCenter().toArray());
      const moved = Math.hypot(after[0] - before[0], after[1] - before[1]);
      ok('3 第一次拖曳就移動地圖', moved > 0.001, `Δ=${moved.toFixed(4)}°`);
      ok('3 拖曳後路線暫停', (await page.getAttribute('#pPlay use', 'href')) === '#i-play');
      ok('2 無 JS 錯誤', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 7. 桌面 1280：卡片開啟時搜尋框不壓卡片；1024 也檢查
    for (const w of [1280, 1024]) {
      const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: w, height: 720 } });
      await page.waitForSelector('#card:not([hidden])');
      // 卡片打開時搜尋框以 0.35 秒轉場左移（起點會壓到卡片）。無頭瀏覽器軟體繪圖時動畫時間軸一格一格跳，
      // 機器忙時固定等 600 ms 會量到轉場中途；改等搜尋框與卡片的轉場都結束再量（getAnimations 會先套用樣式，不會在轉場開始前就放行）
      await waitFor(page, () => ['.search-trigger', '#card'].every((s) => document.querySelector(s).getAnimations().length === 0), null, 15000);
      const a = await rect(page, '.search-trigger'), b = await rect(page, '#card');
      ok(`7 ${w}px 搜尋框與介紹卡不重疊`, !overlap(a, b), `search ${Math.round(a.l)}–${Math.round(a.r)} card ${Math.round(b.l)}–${Math.round(b.r)}`);
      // 13. 收合面板後 inert
      await page.click('#panelToggle');
      ok(`13 ${w}px 收合面板設為 inert`, await page.evaluate(() => document.getElementById('panel').inert === true));
      if (w === 1280) {
        // 環繞：飛行結束後啟動，鏡頭方位要持續改變且無例外
        await waitFor(page, () => !window.__tw3d.map.isMoving());
        const b0 = await page.evaluate(() => window.__tw3d.map.getBearing());
        await page.click('#cardOrbit');
        // 機器忙時無頭 Chromium 的軟體繪圖一秒可能不到一格（2.5 秒只轉 1.1°，舊版同樣會發生），等到轉超過 2° 為止，最多 10 秒
        await waitFor(page, (b) => Math.abs(window.__tw3d.map.getBearing() - b) > 2, b0, 10000).catch(() => {});
        const b1 = await page.evaluate(() => window.__tw3d.map.getBearing());
        ok('環繞會轉動鏡頭', Math.abs(b1 - b0) > 2, `Δ=${(b1 - b0).toFixed(1)}°`);
        ok('環繞無 JS 錯誤', errors.length === 0, errors.join(' | '));
      }
      await ctx.close();
    }

    // 5/8/13. 手機 375×667：從清單選點，目標落在卡片上方；工具列不壓卡片關閉鈕；收合抽屜內容 inert
    {
      const { ctx, page, errors } = await open(browser, '', { viewport: { width: 375, height: 667 }, mobile: true });
      ok('13 手機抽屜收合時清單 inert', await page.evaluate(() => document.getElementById('pane-spots').inert === true));
      await page.click('#tab-spots');
      ok('13 展開抽屜後清單可用', await page.evaluate(() => document.getElementById('pane-spots').inert === false));
      await page.click('#spotList button[data-id="taroko_gorge"]');
      await page.waitForSelector('#card:not([hidden])');
      await waitFor(page, () => !window.__tw3d.map.isMoving());
      await page.waitForTimeout(500);
      const card = await rect(page, '#card');
      const pt = await page.evaluate(() => window.__tw3d.map.project([121.562, 24.162]));
      ok('5 手機選點後目標在卡片上方', pt.y < card.t - 10, `target y=${Math.round(pt.y)} card top=${Math.round(card.t)}`);
      const tools = await rect(page, '.tools'), close = await rect(page, '#cardClose');
      ok('8 手機工具列不壓卡片關閉鈕', !overlap(tools, close), `tools bottom=${Math.round(tools.b)} close top=${Math.round(close.t)}`);
      ok('5 無 JS 錯誤', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 12. 輸入法選字中的 Enter 不選取、不關閉搜尋框
    {
      const { ctx, page } = await open(browser, '');
      await page.keyboard.press('/');
      await page.fill('#searchInput', '玉');
      await page.evaluate(() => document.getElementById('searchInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
      ok('12 選字中 Enter 不關閉搜尋', await page.evaluate(() => document.getElementById('search').open));
      await ctx.close();
    }

    // 13. 樣式表晚到：WebKit 會先執行 app.js，以未套樣式的容器尺寸建立地圖（例如 1280×304）。
    //     頁面載入完後畫布要和容器一樣大，不能停在半截（2.8.0 修正；2.7.0 正式站在 WebKit 必定重現）。
    //     只等 window load，不等地圖圖磚：WebKit 的 route 會卡住 MapLibre worker 的圖磚請求。
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await ctx.route(/app\.css/, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
      const page = await ctx.newPage();
      await page.goto(`${BASE}#cam=121,23.7,6.2,0,0`, { waitUntil: 'load' });
      await waitFor(page, () => window.__tw3d && document.readyState === 'complete', null, 60000);
      await page.waitForTimeout(1500);
      const sz = await page.evaluate(() => { const m = window.__tw3d.map, cv = m.getCanvas(), c = m.getContainer(); return { canvas: [cv.clientWidth, cv.clientHeight], box: [c.clientWidth, c.clientHeight] }; });
      ok('13 樣式表晚到時，載入完後畫布仍和地圖容器一樣大', sz.canvas.join() === sz.box.join() && sz.box.join() === '1280,720', JSON.stringify(sz));
      await ctx.close();
    }

    // 14. 地形圖磚第一次讀內容被網站的 12 秒逾時中止後，要再讀一次，不能停在 errored（2.8.2 修正）。
    //     MapLibre 不會重抓失敗的圖磚：2.8.1 正式站上這 4 張 dem-shade 圖磚一直停在 errored，地形暈渲缺一塊。
    //     init script 包住 window.fetch：最終畫面的 4 張 z8 圖磚，讀取時標頭照常、內容一直不來，直到網站的逾時訊號中止。
    //     標頭回來才算卡住；標頭回來前就被 MapLibre 取消的請求不算，下一次請求再卡。
    //     只卡固定的 4 張：鏡頭移動中請求、隨後被 MapLibre 取消的圖磚測不到逾時。
    //     不用 route：WebKit 的 route 會卡住 MapLibre worker 的圖磚請求。
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await ctx.addInitScript(() => {
        const orig = window.fetch, s = (window.__stall = { tiles: ['8/213/110', '8/214/110', '8/213/111', '8/214/111'], stalled: [], pending: [], reasons: [], after: {} });
        window.fetch = function (input, init) {
          const url = String((input && input.url) || input), key = (url.match(/\/terrarium\/(\d+\/\d+\/\d+)\.png/) || [])[1];
          if (!key || !s.tiles.includes(key)) return orig(input, init);
          // 卡住之後同一張圖磚又被請求幾次（重讀）
          if (s.stalled.includes(key)) { s.after[key] = (s.after[key] || 0) + 1; return orig(input, init); }
          if (s.pending.includes(key)) return orig(input, init);
          s.pending.push(key);
          const sig = init && init.signal, done = () => s.pending.splice(s.pending.indexOf(key), 1);
          return orig(input, init).then((res) => {
            done();
            s.stalled.push(key);
            return new Response(new ReadableStream({
              start(c) { if (sig) sig.addEventListener('abort', () => { s.reasons.push(sig.reason && sig.reason.name); c.error(sig.reason); }, { once: true }); },
            }), { status: 200, headers: res.headers });
          }, (err) => { done(); throw err; });
        };
      });
      const page = await ctx.newPage();
      const warns = [];
      page.on('console', (m) => { if (m.text().includes('[map]')) warns.push(m.text()); });
      page.on('pageerror', (e) => warns.push(e.message));
      await page.goto(`${BASE}#cam=121,23.7,7,0,0`, { waitUntil: 'load' });
      await waitFor(page, () => window.__tw3d && window.__tw3d.map.loaded(), null, 120000);
      await waitFor(page, () => window.__stall.stalled.length === 4 && window.__stall.reasons.length === 4, null, 60000);
      await waitFor(page, () => !window.__tw3d.map.isMoving() && window.__tw3d.map.areTilesLoaded(), null, 90000);
      await page.waitForTimeout(1500);
      const r = await page.evaluate(() => {
        const map = window.__tw3d.map, s = window.__stall, errored = [];
        const api = !!map.style.tileManagers?.['dem-shade']?._inViewTiles?.getAllTiles;
        for (const id of ['dem-flat', 'dem-raw', 'dem-shade']) {
          for (const t of map.style.tileManagers?.[id]?._inViewTiles?.getAllTiles?.() ?? []) {
            if (t.state === 'errored') errored.push(`${id} ${t.tileID.canonical.z}/${t.tileID.canonical.x}/${t.tileID.canonical.y}`);
          }
        }
        return { api, stalled: s.stalled, reasons: s.reasons, after: s.stalled.map((k) => s.after[k] || 0), errored };
      });
      ok('14 地形圖磚讀取逾時後會重讀，沒有停在 errored',
        r.api && r.reasons.every((x) => x === 'TimeoutError') && r.after.every((n) => n >= 1) && !r.errored.length && !warns.length, JSON.stringify({ ...r, warns }));
      await ctx.close();
    }

    // 15. 介紹卡按鈕列：每顆按鈕都在卡片內、文字完整、卡片不用橫向捲動，「›」在最右（2.8.3 修正）。
    //     2.8.2 以前按鈕列不換行：導覽點卡片 6 顆、百岳卡片 7 顆（含 GPX 下載）放不下，「分享」「›」超出卡片。
    //     舊測試只比瀏覽器視窗右緣，所以沒抓到。這裡逐一點每個導覽點，再用網址開百岳第 1 名（含 GPX 下載鈕）。
    //     2.9.0 起導覽點與百岳卡片多一顆「視域」：導覽點 7 顆、百岳 8 顆。
    for (const [w, h, mobile] of [[1440, 900, false], [1024, 768, false], [375, 812, true]]) {
      const { ctx, page, errors } = await open(browser, '#cam=121,23.7,7,0,0', { viewport: { width: w, height: h }, mobile });
      const check = () => {
        const card = document.getElementById('card'), row = card.querySelector('.card-actions'), rr = row.getBoundingClientRect();
        const bs = [...row.querySelectorAll('.btn')].filter((b) => !b.hidden);
        const bad = [];
        if (card.hidden || !row.getClientRects().length) bad.push('card hidden');
        if (card.scrollWidth > card.clientWidth) bad.push(`card scrolls ${card.scrollWidth - card.clientWidth}px`);
        for (const b of bs) {
          const r = b.getBoundingClientRect();
          if (r.left < rr.left - 0.5 || r.right > rr.right + 0.5) bad.push(`${b.id} outside`);
          if (b.scrollWidth > b.clientWidth + 1) bad.push(`${b.id} text cut`);
        }
        const next = document.getElementById('cardNext').getBoundingClientRect();
        if (Math.abs(next.right - rr.right) > 1) bad.push('cardNext not at right');
        return { n: bs.length, rows: new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size, bad, view: !document.getElementById('cardView').hidden };
      };
      const spots = await page.evaluate((src) => {
        const fn = new Function(`return (${src})`)(), out = [];
        for (const b of document.querySelectorAll('#spotList button')) { b.click(); out.push({ id: b.dataset.id, ...fn() }); }
        return out;
      }, check.toString());
      await page.evaluate(() => { location.hash = '#peak=1'; });
      await waitFor(page, () => window.__tw3d.travel.sel?.kind === 'peak' && !document.getElementById('card').hidden && !document.getElementById('cardGpx').hidden, null, 60000);
      const peak = await page.evaluate((src) => new Function(`return (${src})`)()(), check.toString());
      const total = await page.evaluate(() => window.__tw3d.SPOTS.length);
      const badSpots = spots.filter((s) => s.bad.length);
      // 「視域」只在海拔 −100 m 以上的導覽點顯示（海底導覽點連「環景」也不顯示，只剩 5 顆）
      const elev = await page.evaluate(() => Object.fromEntries(window.__tw3d.SPOTS.map((s) => [s.id, s.elev])));
      const badView = spots.filter((s) => s.view !== elev[s.id] >= -100 || s.n !== (s.view ? 7 : 5));
      ok(`15 ${w} 寬：介紹卡按鈕都在卡片內、文字完整、不用橫向捲動`,
        spots.length > 0 && spots.length === total && !badSpots.length && peak.n === 8 && !peak.bad.length && !errors.length,
        JSON.stringify({ spots: spots.length, total, badSpots: badSpots.length, firstBad: badSpots.slice(0, 2), peak, errors: errors.slice(0, 2) }));
      ok(`15 ${w} 寬：導覽點卡片「視域」依海拔顯示，按鈕顆數正確`, spots.length === total && !badView.length && spots.some((s) => !s.view),
        JSON.stringify({ badView: badView.slice(0, 3).map((s) => ({ id: s.id, elev: elev[s.id], view: s.view, n: s.n })), hidden: spots.filter((s) => !s.view).map((s) => s.id) }));
      await ctx.close();
    }
    // 16. 地形方格同時最多讀 6 張圖磚（net-errors-1）：一次送出 20–49 張時，12 秒逾時從送出就起算，排隊的圖磚在慢速網路下整片失敗。
    //     init script 包住 window.fetch，記下 zoom 10 圖磚同時在讀的張數（地圖本身在 zoom 7 不會讀 zoom 10 的地形）。
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await ctx.addInitScript(() => {
        const orig = window.fetch, s = (window.__dg = { now: 0, max: 0, n: 0 });
        window.fetch = function (input, init) {
          const url = String((input && input.url) || input);
          if (!/\/terrarium\/10\//.test(url)) return orig(input, init);
          s.n++; s.now++; s.max = Math.max(s.max, s.now);
          const done = () => { s.now--; };
          return orig(input, init).then((res) => { done(); return res; }, (err) => { done(); throw err; });
        };
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${BASE}#cam=121,23.7,7,0,0`, { waitUntil: 'load' });
      await waitFor(page, () => window.__tw3d && window.__tw3d.map.loaded(), null, 120000);
      const r = await page.evaluate(async () => {
        const F = await window.__tw3d.demGrid(121.0, 23.5, 40, 10);
        const t = (v) => Math.floor(v / 256), tiles = (t(F.x0 + F.G - 1) - t(F.x0) + 1) * (t(F.y0 + F.G - 1) - t(F.y0) + 1);
        let bad = 0, hi = -Infinity;
        for (const v of F.E) { if (!Number.isFinite(v)) bad++; else if (v > hi) hi = v; }
        return { tiles, fetched: window.__dg.n, max: window.__dg.max, G: F.G, bad, hi: Math.round(hi) };
      });
      ok('16 地形方格同時最多讀 6 張圖磚，全部讀完、格網完整', r.tiles > 6 && r.max <= 6 && r.fetched === r.tiles && r.bad === 0 && r.hi > 2500 && !errors.length, JSON.stringify({ ...r, errors: errors.slice(0, 2) }));
      await ctx.close();
    }

    // 17. 借用面板的工具：模組下載中再按一次會取消、改開剖面後不再接手（state-race-4）；
    //     工具開著時「地形剖面」不是按下狀態，按它改開直線剖面（complete-3）；面板與關閉鈕的名稱跟著標題（a11y-region-name）；
    //     模組播報 api.announce 沿用 #cardStatus，同一句連念兩次也會重念（a11y-no-status）
    {
      const { ctx, page, errors } = await open(browser, '#cam=120.7,23.75,8.5,0,0');
      // 同一個工作裡連按兩次：第一次開始下載 viewshed.js（按鈕顯示按下），第二次在模組到之前取消
      const twice = await page.evaluate(async () => {
        const b = document.getElementById('tView');
        b.click();
        const mid = b.getAttribute('aria-pressed');
        b.click();
        await window.__tw3d.useViewshed();
        await new Promise((r) => setTimeout(r, 50));
        return { mid, pressed: b.getAttribute('aria-pressed'), picking: window.__tw3d.vs.picking, hidden: document.getElementById('profile').hidden };
      });
      ok('17 模組下載中再按一次「可視範圍」就取消，模組到了不再開出來', twice.mid === 'true' && twice.pressed === 'false' && !twice.picking && twice.hidden, JSON.stringify(twice));
      // 按「可視範圍」後、模組回呼前改開直線剖面：可視範圍不能把剖面收掉
      const swap = await page.evaluate(async () => {
        document.getElementById('tView').click();
        document.getElementById('tProfile').click();
        await window.__tw3d.useViewshed();
        await new Promise((r) => setTimeout(r, 50));
        return { profile: window.__tw3d.profile.picking, vs: window.__tw3d.vs.picking, view: document.getElementById('tView').getAttribute('aria-pressed'), title: document.getElementById('profileTitle').textContent };
      });
      ok('17 按可視範圍後改開剖面，模組回來不搶回面板', swap.profile && !swap.vs && swap.view === 'false' && swap.title === '地形剖面', JSON.stringify(swap));
      await page.click('#profileClose');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('v');
      await waitFor(page, () => window.__tw3d.vs.picking, null, 30000);
      const a = await page.evaluate(() => ({ prof: document.getElementById('tProfile').getAttribute('aria-pressed'), view: document.getElementById('tView').getAttribute('aria-pressed') }));
      const region = await page.getByRole('region', { name: '可視範圍', exact: true }).count();
      const close = await page.getByRole('button', { name: '關閉 可視範圍', exact: true }).count();
      ok('17 工具開著時「地形剖面」不按下；面板與關閉鈕名稱跟著標題', a.prof === 'false' && a.view === 'true' && region === 1 && close === 1, JSON.stringify({ ...a, region, close }));
      await page.click('#tProfile');
      const b = await page.evaluate(() => ({ profile: window.__tw3d.profile.picking, vs: window.__tw3d.vs.picking, prof: document.getElementById('tProfile').getAttribute('aria-pressed'), view: document.getElementById('tView').getAttribute('aria-pressed'), title: document.getElementById('profileTitle').textContent, hidden: document.getElementById('profile').hidden }));
      await page.click('#tProfile');
      const c = await page.evaluate(() => document.getElementById('profile').hidden);
      ok('17 工具開著時按「地形剖面」改開直線剖面，再按一次關閉', b.profile && !b.vs && b.prof === 'true' && b.view === 'false' && b.title === '地形剖面' && !b.hidden && c, JSON.stringify({ b, closedAfter: c }));
      const said = await page.evaluate(async () => {
        const el = document.getElementById('cardStatus'), out = [];
        for (let i = 0; i < 2; i++) {
          window.__tw3d.announce('可視範圍算完了');
          out.push(el.textContent);
          await new Promise((r) => setTimeout(r, 200));
          out.push(el.textContent);
        }
        return { out, role: el.getAttribute('role') };
      });
      ok('17 announce 寫進 #cardStatus，同一句再念一次會先清空', said.role === 'status' && said.out.join('|') === '|可視範圍算完了||可視範圍算完了', JSON.stringify(said));
      ok('17 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // 18. 導覽點介紹卡「視域」（tests-spot-view-7）：玉山主峰用資料海拔、半徑 150 km；關卡片後網址與分享仍帶 #view=（state-race-3）；
    //     面板重繪後鍵盤焦點回到剛按的按鈕或面板標題，不掉回 body（a11y-focus-rerender）；
    //     焦點在滑桿上按 Esc 也會關面板（tests-esc-focus-4）；海岸導覽點以地形取高度、半徑 80 km
    {
      const { ctx, page, errors } = await open(browser, '#spot=yushan', { reducedMotion: 'reduce' });
      const done = (fn, arg) => waitFor(page, fn, arg, 120000);
      await waitFor(page, () => !document.getElementById('card').hidden && !document.getElementById('cardView').hidden, null, 60000);
      const spot = await page.evaluate(() => { const s = window.__tw3d.SPOTS.find((x) => x.id === 'yushan'); return { name: s.name, elev: s.elev }; });
      await page.click('#cardView');
      await waitFor(page, () => window.__tw3d.vs.on && !!document.getElementById('vsList'), null, 120000);
      await page.evaluate(async () => { window.__vsm = (await window.__tw3d.useViewshed()).debug; });
      await done(() => window.__vsm.run.drawn === 720 && !window.__vsm.run.anim);
      const o = await page.evaluate(() => ({ ...window.__vsm.run.o, hash: location.hash }));
      ok('18 導覽點卡片「視域」：玉山主峰用資料海拔、半徑 150 km', o.label === spot.name && o.ground === spot.elev && o.km === 150 && o.hash.startsWith('#view='), JSON.stringify({ o, spot }));
      await page.click('#cardClose');
      await page.evaluate(() => {
        const c = navigator.clipboard || {};
        c.writeText = async (u) => { window.__shared = u; };
        if (!navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: c, configurable: true });
      });
      await page.click('#tShare');
      await waitFor(page, () => !!window.__shared, null, 10000);
      const kept = await page.evaluate(() => ({ hash: location.hash, on: window.__tw3d.vs.on, card: document.getElementById('card').hidden, shared: window.__shared }));
      ok('18 關介紹卡後網址仍是 #view=，分享帶可視範圍', kept.on && kept.card && kept.hash === o.hash && kept.shared.endsWith(`/taiwan-3d-map/${o.hash}`), JSON.stringify(kept));
      // 鍵盤按眼高 30 m：重算期間面板內容整個換掉，算完焦點回到同一顆按鈕
      await page.focus('[data-vs-eye="30"]');
      await page.keyboard.press('Enter');
      await done(() => window.__vsm.run.o.eye === 30 && window.__vsm.run.drawn === 720 && !window.__vsm.run.anim && !!document.getElementById('vsList'));
      const f1 = await page.evaluate(() => ({ id: document.activeElement?.id, eye: document.activeElement?.dataset?.vsEye, pressed: document.activeElement?.getAttribute('aria-pressed') }));
      ok('18 鍵盤按眼高，重算後焦點回到同一顆按鈕', f1.eye === '30' && f1.pressed === 'true', JSON.stringify(f1));
      // 「換觀測點」：新內容沒有這顆按鈕，焦點放在面板標題
      await page.focus('#vsAgain');
      await page.keyboard.press('Enter');
      await waitFor(page, () => window.__tw3d.vs.picking, null, 30000);
      const f2 = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
      ok('18 「換觀測點」後焦點在面板標題，不掉回 body', f2 === 'profileTitle', f2);
      // 焦點在「日照時間」滑桿：方向鍵照常調滑桿、面板不關；Esc 關掉面板
      await page.click('#tab-layers');
      await page.focus('#sun');
      const v0 = await page.evaluate(() => +document.getElementById('sun').value);
      await page.keyboard.press('ArrowRight');
      const mid = await page.evaluate(() => ({ v: +document.getElementById('sun').value, open: !document.getElementById('profile').hidden }));
      await page.keyboard.press('Escape');
      const esc = await page.evaluate(() => ({ hidden: document.getElementById('profile').hidden, picking: window.__tw3d.vs.picking, focus: document.activeElement?.id }));
      ok('18 焦點在滑桿上：方向鍵調滑桿，Esc 關面板', mid.v > v0 && mid.open && esc.hidden && !esc.picking && esc.focus === 'sun', JSON.stringify({ v0, mid, esc }));
      // 海岸導覽點（資料海拔 1 m）：改用地形高度、半徑 80 km
      const coast = await page.evaluate(() => { const s = window.__tw3d.SPOTS.find((x) => x.id === 'dadu_estuary'); return { name: s.name, elev: s.elev }; });
      await page.evaluate(() => { location.hash = '#spot=dadu_estuary'; });
      await waitFor(page, () => window.__tw3d.state.current?.id === 'dadu_estuary' && !document.getElementById('cardView').hidden, null, 60000);
      await page.click('#cardView');
      await done((n) => window.__tw3d.vs.on && window.__vsm.run.o.label === n && window.__vsm.run.drawn === 720 && !window.__vsm.run.anim, coast.name);
      const oc = await page.evaluate(() => ({ ...window.__vsm.run.o }));
      ok('18 海岸導覽點「視域」：地形取高度、半徑 80 km', oc.km === 80 && oc.ground >= 0 && Number.isFinite(oc.ground), JSON.stringify({ oc, coast }));
      ok('18 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // 19. 首頁指令面板搜尋得到子站的四個工具（complete-7）
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      await page.goto(new URL('../', BASE).href, { waitUntil: 'load' });
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#cmdPaletteInput', { timeout: 15000 });
      const miss = [];
      for (const q of ['海嘯走時', '可視範圍', '日照時數', '集水區', '洪峰', 'viewshed', 'catchment', 'tsunami']) {
        await page.fill('#cmdPaletteInput', q);
        const hit = await page.evaluate(() => [...document.querySelectorAll('#cmdPaletteList .cmd-item-title')].some((t) => /3D 台灣數位孿生導覽|Taiwan 3D Digital Twin/.test(t.textContent)));
        if (!hit) miss.push(q);
      }
      ok('19 首頁指令面板搜尋得到台灣 3D 地景的海嘯、可視範圍、日照時數、集水區', miss.length === 0, JSON.stringify({ miss }));
      await ctx.close();
    }

    // 20. 手機卡片開著（面板沒開）：矮螢幕 320×568 工具列也不壓卡片關閉鈕；「可視範圍」跟環繞、剖面、分享一樣收起（卡片上有「視域」）
    {
      const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: 320, height: 568 }, mobile: true });
      await page.waitForSelector('#card:not([hidden])');
      await waitFor(page, () => !window.__tw3d.map.isMoving() && getComputedStyle(document.getElementById('veil')).visibility === 'hidden', null, 30000);
      await page.waitForTimeout(500);
      const st = await page.evaluate(() => {
        const close = document.getElementById('cardClose'), b = close.getBoundingClientRect();
        const e = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
        return { toolsB: Math.round(document.querySelector('.tools').getBoundingClientRect().bottom), closeT: Math.round(b.top), closeHit: !!e && close.contains(e),
          shown: [...document.querySelectorAll('.tools .tool')].filter((x) => x.getClientRects().length).map((x) => x.id) };
      });
      ok('20 手機 320×568 卡片開著：工具列不壓卡片關閉鈕、可視範圍鈕收起', st.toolsB <= st.closeT && st.closeHit && !st.shown.includes('tView') && errors.length === 0, JSON.stringify({ ...st, errors: errors.slice(0, 2) }));
      await ctx.close();
    }

    // 21. 手機從介紹卡開「視域」：卡片被面板藏起來時，工具列的分享、匯出與右下角 ⓘ 要回來（ⓘ 不被工具列蓋住）；
    //     可視範圍右欄放不下時在欄內捲動，清單至少兩列、游標讀數不被壓扁；標題列統計、說明列不截斷；雷達字級
    for (const [w, h, mobile] of [[375, 812, true], [1366, 768, false]]) {
      const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: w, height: h }, mobile });
      await page.waitForSelector('#card:not([hidden])');
      await waitFor(page, () => !window.__tw3d.map.isMoving());
      await page.click('#cardView');
      await waitFor(page, () => window.__tw3d.vs.on && !!document.getElementById('vsList'), null, 120000);
      await page.evaluate(async () => { window.__vsm = (await window.__tw3d.useViewshed()).debug; });
      await waitFor(page, () => !window.__vsm.run.anim && window.__vsm.run.drawn === 720, null, 60000);
      await waitFor(page, () => !window.__tw3d.map.isMoving() && getComputedStyle(document.getElementById('veil')).visibility === 'hidden', null, 30000);
      await page.waitForTimeout(500);
      // 右下角來源說明在地圖第一次 idle 時才收成 ⓘ（app.js）；Chromium 的軟體繪圖較慢，要等收起來再量，否則量到的是展開中的說明框
      await waitFor(page, () => !document.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show'), null, 30000);
      const st = await page.evaluate(() => {
        const hit = (el) => { const b = el.getBoundingClientRect(), e = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return !!e && el.contains(e); };
        const cut = (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
        const T = document.querySelector('.tools'), list = document.getElementById('vsList'), cur = document.getElementById('vsCursor'), side = document.querySelector('.vs-side');
        const svg = document.querySelector('.vs-radar'), rb = svg.getBoundingClientRect(), k = Math.min(rb.width, rb.height) / 244;
        const px = (sel) => +(parseFloat(getComputedStyle(svg.querySelector(sel)).fontSize) * k).toFixed(1);
        const s = { cls: ['card-open', 'profile-open'].every((c) => document.body.classList.contains(c)), list: list.clientHeight, cursor: cur.clientHeight, cursorCut: cut(cur),
          sideScroll: getComputedStyle(side).overflowY, statsCut: cut(document.getElementById('profileStats')), noteCut: cut(document.getElementById('profileNote')),
          axisPx: px('.vs-axis'), dirPx: px('.vs-dir'), closeHit: hit(document.getElementById('profileClose')) };
        if (innerWidth <= 760) {
          const ib = document.querySelector('.maplibregl-ctrl-attrib-button'), sh = document.getElementById('tShare'), shot = document.getElementById('tShot');
          s.attribHit = hit(ib);
          s.attribOpacity = getComputedStyle(document.querySelector('.maplibregl-ctrl-bottom-right')).opacity;
          s.toolsB = Math.round(T.getBoundingClientRect().bottom);
          s.attribT = Math.round(ib.getBoundingClientRect().top);
          s.shown = !!sh.getClientRects().length && !!shot.getClientRects().length;
          T.scrollTop = T.scrollHeight;
          s.shareHit = hit(sh);
          T.scrollTop = 0;
        }
        return s;
      });
      const mob = w <= 760;
      ok(`21 ${w}×${h} 卡片開「視域」：清單 ≥ 50 px、游標讀數不壓扁不截斷、標題列與說明列完整${mob ? '、分享與 ⓘ 回來' : ''}`,
        st.cls && st.list >= 50 && st.cursor >= 18 && !st.cursorCut && st.sideScroll === 'auto' && !st.statsCut && !st.noteCut && st.closeHit && st.axisPx >= 7 && st.dirPx >= 8 &&
        (!mob || (st.shown && st.shareHit && st.attribHit && st.attribOpacity === '1' && st.toolsB <= st.attribT)) && errors.length === 0,
        JSON.stringify({ ...st, errors: errors.slice(0, 2) }));
      await ctx.close();
    }

    // 22. 橫向手機 812×375（寬度超過 760，用桌面版面）：工具列不超出畫面，15 顆都捲得到、點得到
    {
      const { ctx, page, errors } = await open(browser, '#cam=121,23.7,7,0,0', { viewport: { width: 812, height: 375 }, mobile: true });
      await waitFor(page, () => !window.__tw3d.map.isMoving() && getComputedStyle(document.getElementById('veil')).visibility === 'hidden', null, 30000);
      const st = await page.evaluate(() => {
        const T = document.querySelector('.tools'), r = T.getBoundingClientRect(), miss = [];
        const btns = [...T.querySelectorAll('.tool')].filter((b) => b.getClientRects().length);
        for (const b of btns) {
          b.scrollIntoView({ block: 'nearest' });
          const q = b.getBoundingClientRect(), e = document.elementFromPoint((q.left + q.right) / 2, (q.top + q.bottom) / 2);
          if (!e || !b.contains(e)) miss.push(b.id);
        }
        T.scrollTop = 0;
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), n: btns.length, miss };
      });
      ok('22 橫向手機 812×375：工具列在畫面內，15 顆都點得到', st.top >= 0 && st.bottom <= 375 && st.n === 15 && !st.miss.length && errors.length === 0, JSON.stringify({ ...st, errors: errors.slice(0, 2) }));
      await ctx.close();
    }

    // 23. 窄桌面（2.11.2，Sam 選 B）：借用面板的工具開啟時，結果面板被探索面板與介紹卡夾到不到 420 px，就自動收起探索面板
    //     （面板 inert、收合鈕改成「展開面板」）；關掉結果面板後展開回來。使用者在結果面板開著時自己展開，就照使用者的：
    //     工具重算、視窗變窄都不再收，關面板時維持展開。1366×768 寬度足夠不收，視窗縮到 1024 時才收。
    //     焦點在探索面板裡按 V 開工具：面板收起後焦點移到結果面板標題，不掉回頁面開頭
    {
      const st = (page) => page.evaluate(() => {
        const P = document.getElementById('profile'), t = document.getElementById('panelToggle'), r = P.getBoundingClientRect();
        return { collapsed: document.body.classList.contains('panel-collapsed'), inert: document.getElementById('panel').inert, exp: t.getAttribute('aria-expanded'), title: t.title,
          open: !P.hidden, w: Math.round(r.width), active: document.activeElement?.id || document.activeElement?.tagName };
      });
      // .profile 的 left 轉場 0.45 s。SwiftShader 重畫 3D 地形一幀可能要好幾秒，轉場與 resize 事件都要等出幀才前進，
      // 所以等轉場真的結束，不用固定時間
      const settle = (page) => waitFor(page, () => document.getElementById('profile').getAnimations().length === 0, null, 30000);
      // 視窗縮放：先確認 resize 事件已派發，再給 app 的 150 ms 防抖時間，「不收」的檢查才不會在事件之前就量
      const resizeTo = async (page, width) => {
        await page.evaluate(() => { window.__rs = 0; addEventListener('resize', () => { window.__rs++; }); });
        await page.setViewportSize({ width, height: 768 });
        await waitFor(page, () => window.__rs > 0, null, 30000);
        await page.waitForTimeout(600);
      };
      const openView = async (page) => {
        await page.waitForSelector('#card:not([hidden])');
        await waitFor(page, () => !window.__tw3d.map.isMoving());
        await page.click('#cardView');
        await waitFor(page, () => window.__tw3d.vs.on && !!document.getElementById('vsList'), null, 120000);
        await page.evaluate(async () => { window.__vsm = (await window.__tw3d.useViewshed()).debug; });
        await waitFor(page, () => !window.__vsm.run.anim && window.__vsm.run.drawn === 720, null, 60000);
        await settle(page);
      };
      // a. 1024×768：卡片開「視域」→ 自動收；關面板 → 展開回來
      {
        const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: 1024, height: 768 } });
        const before = await st(page);
        await openView(page);
        const on = await st(page);
        await page.click('#profileClose');
        await settle(page);
        const off = await st(page);
        ok('23 1024×768 卡片開著時開工具：自動收起探索面板、結果面板 ≥ 420 px；關面板後展開回來',
          !before.collapsed && on.collapsed && on.inert && on.exp === 'false' && on.title === '展開面板' && on.w >= 420 &&
          !off.open && !off.collapsed && !off.inert && off.exp === 'true' && off.title === '收合面板' && errors.length === 0,
          JSON.stringify({ before, on, off, errors: errors.slice(0, 2) }));
        await ctx.close();
      }
      // b. 使用者自己展開：工具重算（鍵盤按眼高）與視窗變窄都不再收，關面板時維持展開
      {
        const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: 1024, height: 768 } });
        await openView(page);
        await page.click('#panelToggle');
        await settle(page);
        const user = await st(page);
        await page.focus('[data-vs-eye="30"]');
        await page.keyboard.press('Enter');
        await waitFor(page, () => window.__vsm.run.o.eye === 30 && window.__vsm.run.drawn === 720 && !window.__vsm.run.anim, null, 120000);
        await resizeTo(page, 1000);
        await settle(page);
        const after = await st(page);
        await page.click('#profileClose');
        await settle(page);
        const off = await st(page);
        ok('23 使用者在結果面板開著時自己展開：重算、視窗變窄都不再收，關面板後維持展開',
          !user.collapsed && user.exp === 'true' && !after.collapsed && after.open && !off.open && !off.collapsed && off.exp === 'true' && errors.length === 0,
          JSON.stringify({ user, after, off, errors: errors.slice(0, 2) }));
        await ctx.close();
      }
      // c. 1366×768 卡片開著寬度足夠不收；視窗縮到 1024 時收起
      {
        const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: 1366, height: 768 } });
        await openView(page);
        const wide = await st(page);
        await resizeTo(page, 1024);
        await waitFor(page, () => document.body.classList.contains('panel-collapsed'), null, 30000).catch(() => {});
        await settle(page);
        const narrow = await st(page);
        ok('23 1366×768 寬度足夠不收；視窗縮到 1024 時收起',
          !wide.collapsed && wide.w >= 420 && narrow.collapsed && narrow.w >= 420 && errors.length === 0, JSON.stringify({ wide, narrow, errors: errors.slice(0, 2) }));
        await ctx.close();
      }
      // d. 焦點在探索面板的分頁鈕上按 V：面板收起，焦點移到結果面板標題
      {
        const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: 1024, height: 768 } });
        await page.waitForSelector('#card:not([hidden])');
        await waitFor(page, () => !window.__tw3d.map.isMoving());
        await page.focus('#tab-layers');
        await page.keyboard.press('v');
        await waitFor(page, () => window.__tw3d.vs.picking || window.__tw3d.vs.on, null, 120000);
        await settle(page);
        const k = await st(page);
        ok('23 焦點在探索面板裡按 V 開工具：面板收起，焦點移到結果面板標題',
          k.collapsed && k.inert && k.active === 'profileTitle' && errors.length === 0, JSON.stringify({ k, errors: errors.slice(0, 2) }));
        await ctx.close();
      }
    }

    // 24. 剖面的統計與說明不截斷（2.43.3）：手機上標題與按鈕佔掉整列，統計曾經只剩 0–60 px 寬。面板跟著文字長高，
    //     圖維持原本的高度、照實際大小畫滿；地圖留白與 ⓘ 照面板的實際高度讓位。橫放的手機從卡片開剖面，面板曾經只剩 38 px 寬
    for (const [w, h] of [[320, 568], [375, 812], [812, 375]]) {
      const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: w, height: h }, mobile: true });
      await page.waitForSelector('#card:not([hidden])');
      const look = () => page.evaluate(() => {
        const $ = (i) => document.getElementById(i), P = $('profile'), box = (e) => e.getBoundingClientRect(), p = box(P), svg = document.querySelector('#profileChart > svg'), s = box(svg), vb = svg.viewBox.baseVal, x = box($('profileClose'));
        const inside = (e) => [...e.getClientRects()].every((r) => r.left >= p.left && r.right <= p.right && r.top >= p.top && r.bottom <= box($('profileChart')).top + 1);
        return { stats: $('profileStats').textContent, note: $('profileNote').textContent.length, clip: ['profileStats', 'profileNote'].filter((i) => { const e = $(i), c = getComputedStyle(e); return !inside(e) || (c.overflow !== 'visible' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)); }),
          chart: Math.round(s.height), full: Math.abs(s.width - vb.width) <= 1 && Math.abs(s.height - vb.height) <= 1, w: Math.round(p.width), more: P.scrollHeight - P.clientHeight, half: p.height <= innerHeight * 0.7,
          info: Math.round(p.top - box(document.querySelector('.maplibregl-ctrl-attrib')).bottom), close: $('profileClose').contains(document.elementFromPoint((x.left + x.right) / 2, (x.top + x.bottom) / 2)) };
      });
      const fine = (s, want) => want.test(s.stats) && s.note > 0 && !s.clip.length && s.chart >= 99 && s.full && s.w >= 200 && s.more <= 1 && s.half && s.info >= 0 && s.close;
      // 鏡頭停下、留白補到面板的實際高度、移動動畫結束，並且畫過一幀（ⓘ 的位置在出幀時才跟上，SwiftShader 一幀要好幾秒）。等不到就照當時的樣子判
      const settled = () => waitFor(page, () => { const m = window.__tw3d.map, b = document.getElementById('profileChart'); return !m.isMoving() && !document.getAnimations().some((a) => a instanceof CSSTransition && a.playState === 'running') && m.getPadding().bottom >= document.getElementById('profile').offsetHeight && b.querySelector(':scope > svg')?.viewBox.baseVal.width === b.clientWidth - 24; }, null, 30000).catch(() => {}).then(() => page.evaluate(() => new Promise((s) => requestAnimationFrame(() => requestAnimationFrame(s)))));
      await page.evaluate(() => document.getElementById('cardProfile').click());
      await waitFor(page, () => /累積爬升/.test(document.getElementById('profileStats').textContent), null, 60000);
      await settled();
      const line = await look();
      await page.evaluate(() => document.getElementById('cardSkyline').click());
      await waitFor(page, () => /直照/.test(document.getElementById('profileStats').textContent), null, 60000);
      await settled();
      const sky = await look();
      // 路徑剖面多一顆「飛覽」、標題又長
      const path = await page.evaluate(() => {
        const $ = (i) => document.getElementById(i);
        $('profileAction').hidden = false; $('profileNote').hidden = true; $('profileTitle').textContent = '第 10 天 · 礁溪 → 福隆車站';
        $('profileStats').innerHTML = '長 <b>108.4</b> km · 爬升 <b>12,345</b> m · 下降 <b>12,180</b> m · 最高 <b>3,952</b> m';
        const r = [...$('profileStats').getClientRects()], p = $('profile').getBoundingClientRect(), c = $('profileChart').getBoundingClientRect();
        return { in: r.every((q) => q.left >= p.left && q.right <= $('profileAction').getBoundingClientRect().left && q.bottom <= c.top + 1), chart: Math.round(c.height), one: [...$('profileStats').querySelectorAll('b')].every((b) => b.getClientRects().length === 1) };
      });
      ok(`24 ${w}×${h} 剖面：統計與說明全部看得到，圖不縮小，地圖與 ⓘ 讓開`, fine(line, /^長 .* m$/) && fine(sky, /^觀測高 .* hr/) && path.in && path.one && path.chart >= 148 && errors.length === 0, JSON.stringify({ line, sky, path, errors: errors.slice(0, 2) }));
      // 剖面開著時改按雨滴：圖區大小跟著變，舊剖面不能重畫回來蓋掉提示
      if (w === 375) {
        await page.evaluate(() => { document.getElementById('cardProfile').click(); });
        await waitFor(page, () => /累積爬升/.test(document.getElementById('profileStats').textContent), null, 60000);
        await page.evaluate(() => document.getElementById('tRain').click());
        await page.waitForTimeout(1500);
        const rain = await page.evaluate(() => ({ stats: document.getElementById('profileStats').textContent, svg: !!document.querySelector('#profileChart > svg') }));
        ok('24 剖面開著時改按雨滴：顯示雨滴的提示，不畫回舊剖面', /任意山坡點一下/.test(rain.stats) && !rain.svg, JSON.stringify(rain));
      }
      await page.evaluate(() => document.getElementById('profileClose').click());
      if (w === 812) ok('24 橫放的手機關掉剖面：自動收起的探索面板展開回來', await page.evaluate(() => !document.body.classList.contains('panel-collapsed')));
      await ctx.close();
    }

    // 25. 1024 寬的視窗開著介紹卡看剖面（2.43.4）：剖面曾經夾在中間只剩 250 px，圖上的地名與時刻疊在一起。
    //     現在往左延伸到探索面板下方，探索面板縮短、選到的項目還看得到。直放的平板照舊自動收起探索面板，自己展開時才排到下方
    {
      const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: 1024, height: 768 } });
      await page.waitForSelector('#card:not([hidden])');
      const show = async (id, want) => {
        await page.evaluate((id) => document.getElementById(id).click(), id);
        await waitFor(page, (want) => new RegExp(want).test(document.getElementById('profileStats').textContent) && document.querySelector('#profileChart > svg'), want, 60000);
      };
      // 等移動動畫結束、--profile-now 跟上面板高度、圖照新尺寸畫好。等不到就照當時的樣子判
      const look = async () => {
        await waitFor(page, () => { const P = document.getElementById('profile'), b = document.getElementById('profileChart'), v = b.querySelector(':scope > svg')?.viewBox.baseVal;
          return !window.__tw3d.map.isMoving() && !document.getAnimations().some((a) => a instanceof CSSTransition && a.playState === 'running') && (P.hidden || (parseFloat(document.documentElement.style.getPropertyValue('--profile-now')) === P.offsetHeight && v?.width === b.clientWidth - 24)); }, null, 30000).catch(() => {});
        return page.evaluate(() => {
          const r = (s) => document.querySelector(s).getBoundingClientRect(), P = r('#profile'), E = r('#panel'), C = r('#card'), I = r('.maplibregl-ctrl-attrib-button'), pane = r('#pane-spots'), cur = r('#pane-spots [aria-current="true"]');
          const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
          return { collapsed: document.body.classList.contains('panel-collapsed'), w: Math.round(P.width), svg: Math.round(document.querySelector('#profileChart > svg')?.getBoundingClientRect().width || 0), list: Math.round(pane.height), bottom: Math.round(E.bottom),
            picked: cur.top >= pane.top - 1 && cur.bottom <= pane.bottom + 1, over: [['探索', E], ['卡片', C], ['資訊鈕', I]].filter(([, q]) => hit(P, q)).map(([n]) => n), info: document.querySelector('.maplibregl-ctrl-attrib').contains(document.elementFromPoint((I.left + I.right) / 2, (I.top + I.bottom) / 2)) };
        });
      };
      const before = await look();
      await show('cardProfile', '累積爬升'); const line = await look();
      await show('cardSkyline', '直照'); const sky = await look();
      const wide = (s) => !s.collapsed && s.w >= 420 && s.svg >= 375 && s.list >= 200 && s.picked && !s.over.length && s.info;
      ok('25 1024×768 開著介紹卡看剖面：排到探索面板下方，清單縮短、選到的項目還看得到', wide(line) && wide(sky) && errors.length === 0, JSON.stringify({ line, sky, errors: errors.slice(0, 2) }));
      await page.evaluate(() => document.getElementById('profileClose').click());
      const after = await look();
      ok('25 關掉剖面：探索面板恢復原本的高度', after.bottom === before.bottom && after.list === before.list, JSON.stringify({ before, after }));
      await page.setViewportSize({ width: 820, height: 1180 });
      await waitFor(page, () => innerWidth === 820 && document.querySelector('.maplibregl-canvas').clientWidth === 820, null, 30000);
      await show('cardProfile', '累積爬升'); const auto = await look();
      await page.evaluate(() => document.getElementById('panelToggle').click());
      const mine = await look();
      ok('25 820×1180：自動收起探索面板；自己展開時剖面排到下方，不會擠扁', auto.collapsed && auto.w >= 200 && !mine.collapsed && mine.w === auto.w && !mine.over.length && errors.length === 0, JSON.stringify({ auto, mine }));
      // 剖面先開著（落雨順流不需要介紹卡），再從清單點景點跳出介紹卡
      await page.evaluate(() => { document.getElementById('profileClose').click(); document.getElementById('cardClose').click(); });
      await page.setViewportSize({ width: 900, height: 768 });
      await waitFor(page, () => innerWidth === 900 && document.querySelector('.maplibregl-canvas').clientWidth === 900, null, 30000);
      await page.evaluate(() => document.getElementById('tRain').click());
      await waitFor(page, () => !document.getElementById('profile').hidden);
      await page.evaluate(() => document.querySelector('#spotList button[data-id="yushan"]').click());
      await page.waitForSelector('#card:not([hidden])');
      const late = await look();
      ok('25 900×768 剖面開著才跳出介紹卡：剖面不會擠扁', late.w >= 200 && !late.over.length && errors.length === 0, JSON.stringify(late));
      await ctx.close();
    }

    // 26. 剖面圖上的文字（2.43.5）：地名曾經彼此相疊、被受阻點與日出圓點蓋住，山名也壓到座標數字。現在找不相疊的位置，
    //     放不下就多排一行、圖跟著長高，地名一個都不能少。環景圖的仰角每 5 度一個數字也不能少（2.43.6；太魯閣的稜線高，刻度最擠）
    for (const [w, h] of [[320, 640], [1440, 900]]) {
      const { ctx, page, errors } = await open(browser, '#spot=yushan', { viewport: { width: w, height: h }, mobile: w < 500 });
      await page.waitForSelector('#card:not([hidden])');
      const bad = [], seen = [];
      for (const [spot, names] of [['yushan', ['塔塔加鞍部', '玉山東峰・秀姑巒源', '玉山主峰']], ['sunmoonlake', ['水社大山西麓', '日月潭盆地 (748m)・水社大山 (2,059m)', '日月潭']], ['taroko_gorge', []]]) {
        await page.evaluate((id) => document.querySelector(`#spotList button[data-id="${id}"]`).click(), spot);
        for (const [id, want] of [['cardProfile', '累積爬升'], ['cardSkyline', '直照']]) {
          await page.evaluate((id) => { document.getElementById('profileStats').textContent = ''; document.getElementById(id).click(); }, id);
          await waitFor(page, (want) => { const b = document.getElementById('profileChart'), v = b.querySelector(':scope > svg')?.viewBox.baseVal; return document.getElementById('profileStats').textContent.includes(want) && v?.width === b.clientWidth - 24 && v.height === b.clientHeight - 12; }, want, 60000);
          const r = await page.evaluate(() => {
            // 用字的實際範圍比（10 px 字：基線上 9、下 1 px）。Firefox 的文字框把描邊與行高也算進去，不能直接拿來比
            const svg = document.querySelector('#profileChart > svg'), W = svg.viewBox.baseVal.width, at = (e, k) => +e.getAttribute(k);
            const T = [...svg.querySelectorAll('text:not(.tip)')].map((t) => { const g = t.getBBox(), y = at(t, 'y'); return [t.textContent.trim(), [g.x, g.x + g.width, y - 9, y + 1]]; });
            const hit = (a, b) => a[0] < b[1] - .5 && b[0] < a[1] - .5 && a[2] < b[3] - .5 && b[2] < a[3] - .5;
            const dots = [...svg.querySelectorAll('circle')].filter((c) => !c.closest('#pgHover')).map((c) => [at(c, 'cx') - at(c, 'r'), at(c, 'cx') + at(c, 'r'), at(c, 'cy') - at(c, 'r'), at(c, 'cy') + at(c, 'r')]);
            return { deg: T.map(([n]) => n).filter((n) => /^[+-]?\d+°$/.test(n)).join(' '), names: T.map(([n]) => n).filter((n) => !/^[−-]?[\d,]+( km)?$|°$/.test(n)), h: Math.round(svg.getBoundingClientRect().height),
              bad: T.flatMap(([n, q], i) => [...T.slice(i + 1).filter(([, z]) => hit(q, z)).map(([m]) => `${n}×${m}`), ...(dots.some((d) => hit(q, d)) ? [`●${n}`] : []), ...(q[0] < -12 || q[1] > W + 12 || q[2] < -1 ? [`→${n}`] : [])]) };
          });
          bad.push(...r.bad);
          if (id === 'cardProfile') bad.push(...names.filter((n) => !r.names.some((q) => q.includes(n))).map((n) => `少 ${n}`));
          else if (r.names.filter((n) => !/^.?[北東南西]|☀/u.test(n) || /[峰山]$/.test(n)).length < 1 || r.names.filter((n) => n.includes('☀')).length < 2) bad.push(`少山名或時刻 ${r.names}`);
          if (id === 'cardSkyline' && r.deg.replace(/ \+25°$/, '') !== '-5° 0° +5° +10° +15° +20°') bad.push(`${spot} 仰角 ${r.deg}`);
          if (r.h < (w === 320 ? 99 : 121)) bad.push(`圖變矮 ${r.h}`);
          seen.push(`${spot} ${id} ${r.names.join('、')}`);
        }
      }
      ok(`26 ${w}×${h} 剖面圖的文字不相疊、不被圓點蓋住，地名與仰角數字都在`, bad.length === 0 && errors.length === 0, JSON.stringify({ bad, seen, errors: errors.slice(0, 2) }));
      await ctx.close();
    }

    // 27. 游標說明與很短的步道（2.43.7）：手機上說明曾經跑出面板左邊（環景與爬坡的圖全部、分天的圖幾乎全部），橫著拖會被瀏覽器當成捲動而中斷，
    //     手指放開就消失；很短的步道刻度重複，高低差 0 m 的步道整張圖空白
    {
      const { ctx, page, errors } = await open(browser, '#spot=taroko_gorge', { viewport: { width: 375, height: 812 }, mobile: true });
      await page.waitForSelector('#card:not([hidden])');
      const show = async (want, act, arg) => {
        await page.evaluate(() => { document.getElementById('profileStats').textContent = ''; });
        await page.evaluate(act, arg);
        await waitFor(page, (want) => { const b = document.getElementById('profileChart'), v = b.querySelector(':scope > svg')?.viewBox.baseVal; return document.getElementById('profileStats').textContent.includes(want) && v?.width === b.clientWidth - 24 && v.height === b.clientHeight - 12; }, want, 60000);
        return page.evaluate(() => {
          const svg = document.querySelector('#profileChart > svg'), W = svg.viewBox.baseVal.width, q = window.__tw3d.profile, n = (q.skyline ? q.skyline.rays : q.samples).length, bad = [], g = svg.querySelector('#pgHover');
          for (let k = 0; k <= 24; k++) {
            q.showIdx(Math.round(((n - 1) * k) / 24), false);
            const t = g.querySelector('.tip').getBBox(), r = g.querySelector('.tip-bg'), a = +r.getAttribute('x'), w = +r.getAttribute('width');
            if (a < -9 || a + w > W + 9 || t.x < a || t.x + t.width > a + w) bad.push(`${g.querySelector('.tip').textContent} ${Math.round(a)}～${Math.round(a + w)}／${W}`);
          }
          q.hideCursor();
          // 手指：點了就有說明，放開還在；滑鼠移開才收起
          const hit = svg.querySelector('#pgHit'), c = hit.getBoundingClientRect(), fire = (type, pointerType) => hit.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: type !== 'pointerleave', clientX: c.left + c.width / 2, clientY: c.top + c.height / 2 })), on = () => g.getAttribute('visibility') === 'visible';
          fire('pointerdown', 'touch'); const tap = on(); fire('pointerleave', 'touch'); const kept = on(); fire('pointerleave', 'mouse');
          const axis = (a) => [...svg.querySelectorAll(`text.axis[text-anchor="${a}"]`)].map((t) => t.textContent.trim());
          return { bad, touch: tap && kept && !on() && getComputedStyle(svg).touchAction === 'pan-y', x: axis('middle'), y: axis('end'), nan: /NaN|Infinity/.test(svg.innerHTML) };
        });
      };
      const sky = await show('直照', () => document.getElementById('cardSkyline').click());
      await page.evaluate(() => document.getElementById('tab-travel').click());
      await waitFor(page, () => window.__tw3d.travel?.plan && document.querySelector('#bikeClimbs button'), null, 60000);
      const climb = await show('平均', () => { document.querySelector('#bikeClimbs button').click(); document.getElementById('cardProfile').click(); });
      ok('27 手機上游標說明不超出面板；手指點與橫拖可用，放開後留著', [sky, climb].every((r) => !r.bad.length && r.touch), JSON.stringify([sky, climb].map((r) => [r.bad.slice(0, 2), r.touch])));
      await page.evaluate(() => document.querySelector('[data-mode="hike"]').click());
      await waitFor(page, () => document.querySelector('#hikeList button[data-id]'), null, 60000);
      const small = [];
      for (const name of ['奮起湖肖楠母樹林步道', '崁頂步道']) small.push([name, await show('主線', (name) => { document.querySelector(`#hikeList button[data-id="${window.__tw3d.travel.data.hike.trails.find((t) => t.name === name).id}"]`).click(); document.getElementById('cardProfile').click(); }, name)]);
      ok('27 不到 100 m 的步道：刻度不重複，沒有高低差也畫得出來', small.every(([, r]) => !r.nan && r.x.length > 1 && r.y.length > 1 && new Set(r.x).size === r.x.length && new Set(r.y).size === r.y.length) && errors.length === 0, JSON.stringify({ small: small.map(([n, r]) => [n, r.x, r.y, r.nan]), errors: errors.slice(0, 2) }));
      await ctx.close();
    }
}
