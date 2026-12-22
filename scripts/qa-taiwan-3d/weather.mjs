// 2.25.0：此刻天氣（氣溫、雷達、雨量、風圖層與介紹卡現況）。氣象資料全部用固定樣本，不依賴當天天氣與網路
// 由 scripts/qa-taiwan-3d.mjs 執行；BASE 為子站網址，OUT 為截圖目錄，ok(name, pass, detail) 記錄結果
import { countyWarnings, stationRain, stationWeather } from '../路況服務.mjs';

let BASE, OUT, ok;
const waitFor = (page, fn, arg, ms = 90000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 });

// 署方原始格式的樣本。t 小時前觀測；wind 為 null 時是只有氣溫的簡易站
const iso = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const head = (id, name, lon, lat, alt, place, h) => ({ StationId: id, StationName: name, ObsTime: { DateTime: iso(-h) },
  GeoInfo: { Coordinates: [{ CoordinateName: 'TWD67' }, { CoordinateName: 'WGS84', StationLongitude: String(lon), StationLatitude: String(lat) }], StationAltitude: String(alt), CountyName: place.slice(0, 3), TownName: place.slice(3) } });
const station = (id, name, lon, lat, alt, place, temp, wind, { h = 0.2, sky = '晴', rain = 0 } = {}) => ({ ...head(id, name, lon, lat, alt, place, h), WeatherElement: {
  AirTemperature: String(temp), RelativeHumidity: '80', WindDirection: wind ? String(wind[0]) : '-99', WindSpeed: wind ? String(wind[1]) : '-99', Weather: sky,
  GustInfo: { PeakGustSpeed: wind ? String(wind[1] * 2) : '-99' }, Now: { Precipitation: String(rain) },
  DailyExtreme: { DailyHigh: { TemperatureInfo: { AirTemperature: String(temp + 3) } }, DailyLow: { TemperatureInfo: { AirTemperature: String(temp - 3) } } } } });
const lapse = (z) => +(21.6 - z * 0.006).toFixed(2); // 0°C 正好在 3,600 m
const STATIONS = [
  station('A', '花蓮', 121.613, 23.975, 16, '花蓮縣花蓮市', 24, [90, 3]),
  station('B', '高溫站', 120.3, 22.7, 10, '高雄市新興區', 31.5, [180, 2]),
  station('C', '玉山風口', 120.957, 23.4695, 3860, '南投縣信義鄉', -1.7, null),
  station('D', '玉山', 120.9595, 23.4876, 3845, '南投縣信義鄉', -0.2, [270, 12], { rain: 2.5 }),
  station('E', '過期站', 120.6, 24.1, 30, '臺中市西屯區', 45, [0, 1], { h: 4 }),
  station('F', '缺溫站', 120.7, 24.2, 30, '臺中市北屯區', -99, [0, 1]),
  ...[2000, 2300, 2600, 2900, 3100, 3300, 3500, 3700].map((z, i) => station(`H${i}`, `高山${z}`, 121.3 + i * 0.01, 24.3 + i * 0.01, z, '花蓮縣秀林鄉', lapse(z), [0, 4])),
];
const RAIN = [['R1', '乾站', 120.5, 23.9, [0, 0, 0, 0, 0]], ['R2', '雨站', 121.7, 24.8, [40, 3, 12.5, 30, 92]], ['R3', '停雨站', 121.6, 24.7, [5, 0, 0, 5, 5]]].map(([id, n, lon, lat, v]) => ({
  ...head(id, n, lon, lat, 50, '宜蘭縣大同鄉', 0.2), RainfallElement: Object.fromEntries(['Now', 'Past10Min', 'Past1hr', 'Past3hr', 'Past24hr'].map((k, i) => [k, { Precipitation: String(v[i]) }])) }));
const hazard = (n, endsIn) => ({ info: { phenomena: n, significance: '特報' }, validTime: { startTime: iso(-1), endTime: iso(endsIn) } });
const WARN = [{ locationName: '南投縣', hazardConditions: { hazards: hazard('大雨', 6) } }, { locationName: '屏東縣', hazardConditions: { hazards: [hazard('陸上強風', -0.5)] } }, { locationName: '臺北市', hazardConditions: null }];
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==', 'base64');

// net：service、cwa 可在測試中途切換，模擬服務失聯、署方檔案讀不到
async function open(browser, hash, { mobile = false, viewport, net = { service: true, cwa: true } } = {}) {
  const ctx = await browser.newContext({ viewport: viewport || (mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }), isMobile: mobile, hasTouch: mobile });
  await ctx.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__copied = t; } } }); });
  const page = await ctx.newPage(), errors = [], hits = { service: 0, cwa: [] };
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'warning' && m.text().includes('[map]')) errors.push(m.text()); });
  const json = (d) => ({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(d) });
  const service = (kind) => (kind === 'weather' ? { rows: stationWeather(STATIONS, []), warnings: countyWarnings(WARN) } : { rows: stationRain(RAIN) });
  await page.route(/\/(traffic|workers\.dev)?\/?(weather|rain)$/, (r) => { hits.service++; return net.service ? r.fulfill(json(service(r.request().url().split('/').pop()))) : r.fulfill({ status: 502, body: '' }); });
  await page.route('https://cwaopendata.s3.ap-northeast-1.amazonaws.com/**', (r) => {
    const f = r.request().url().split('/').pop();
    hits.cwa.push(f);
    if (!net.cwa) return r.fulfill({ status: 503, body: '' });
    const set = (d) => r.fulfill(json({ cwaopendata: { dataset: d } }));
    if (f === 'O-A0058-005.json') return set({ DateTime: iso(-0.1), datasetInfo: { parameterSet: { LongitudeRange: '115.00-126.50', LatitudeRange: '17.75-29.25' } } });
    if (f === 'O-A0058-005.png') return r.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PIXEL });
    return set(f === 'W-C0033-001.json' ? { location: WARN } : { Station: f === 'O-A0002-001.json' ? RAIN : f === 'O-A0001-001.json' ? STATIONS : [] });
  });
  await page.goto(BASE + hash, { waitUntil: 'load' });
  // 天氣圖層不需要等衛星與地形圖磚全部載完
  await waitFor(page, () => window.__tw3d?.map.getSource('spots'));
  return { ctx, page, errors, hits, net };
}

const wx = (page) => page.evaluate(() => {
  const { map } = window.__tw3d, on = (id) => !!map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none';
  return {
    bar: !!document.getElementById('wx').offsetHeight, text: document.getElementById('wxText').textContent, warn: document.getElementById('wxWarn').hidden ? '' : document.getElementById('wxWarn').textContent,
    seg: document.querySelector('#wxSeg [aria-checked=true]')?.dataset.wx ?? null, pane: document.querySelector('#wxPaneSeg [aria-checked=true]')?.dataset.wx ?? null,
    pressed: document.getElementById('tWeather').getAttribute('aria-pressed'), radar: on('wx-radar'), stations: on('wx-label'),
    names: map.getSource('wx')?._data?.geojson?.features?.map((f) => f.properties.l) ?? map.getSource('wx')?.serialize().data.features?.map((f) => f.properties.l) ?? [],
  };
});
const settled = (page) => waitFor(page, () => { const t = document.getElementById('wxText').textContent; return t && !t.includes('讀取中'); });
const card = async (page) => { await waitFor(page, () => { const e = document.getElementById('cardNow'); return !e.hidden && !e.textContent.includes('讀取中'); }); return page.evaluate(() => document.getElementById('cardNow').innerText); };

export default async function run(browser, opts) {
  ({ base: BASE, out: OUT, ok } = opts);
  // 各段用獨立的瀏覽器環境，分兩條線同時跑：最長的 1–5 一條，其餘依序一條（四段全開，軟體繪圖會互搶到逾時）。一段中斷不影響其他段
  const lanes = [Promise.resolve(), Promise.resolve()];
  const part = (name, fn) => { const k = name === '1–5' ? 0 : 1; lanes[k] = lanes[k].then(fn).catch((e) => ok(`${name} 執行中斷`, false, String(e.message || e).split('\n')[0])); };

  // 1–5. 分享連結開啟氣溫圖層與百岳卡片，再切換各模式
  part('1–5', async () => {
    const { ctx, page, errors, hits } = await open(browser, '#peak=1&wx=temp');
    await settled(page);
    const a = await wx(page);
    ok('1 連結帶 wx=temp：說明列、兩組切換鈕與工具鈕同步', a.bar && a.seg === 'temp' && a.pane === 'temp' && a.pressed === 'true' && a.stations && !a.radar, JSON.stringify({ ...a, names: a.names.length }));
    ok('1 最高、最低與 0°C 高度正確；過期與缺溫的站不列入', /最高 31\.5°C 高溫站/.test(a.text) && /最低 −1\.7°C 玉山風口/.test(a.text) && /3,[56]00 m/.test(a.text) && !a.names.some((n) => /過期站|缺溫站/.test(n)) && a.names.length === 12, a.text);
    ok('1 警特報只列仍有效的縣市', a.warn.startsWith('大雨特報：南投縣') && !a.warn.includes('屏東縣'), a.warn);
    const c = await card(page);
    ok('2 百岳卡片：取附近讀數完整的站，附風、雨量、站名與有效警報', /此刻 −0\.2°C 晴 · 西風 12\.0 m\/s（6 級） · 今日雨量\s2\.5\smm/.test(c) && /玉山站 3,845 m/.test(c) && /南投縣 大雨特報/.test(c), c.replace(/\n/g, '｜'));
    await page.click('#tShare');
    await waitFor(page, () => window.__copied);
    const url = await page.evaluate(() => window.__copied);
    ok('3 分享連結帶著目前的卡片與天氣圖層', url.endsWith('#peak=1&wx=temp'), url);

    await page.click('#wxSeg [data-wx=rain]');
    await settled(page);
    const r = await wx(page);
    ok('4 雨量：近 1 小時與 24 小時最大值，沒下雨的站不畫', /1 站有雨，最大 12\.5 mm 雨站/.test(r.text) && /24 小時最多 92\.0 mm 雨站/.test(r.text) && r.names.length === 2, r.text);
    await page.focus('#wxSeg [data-wx=rain]');
    await page.keyboard.press('ArrowRight');
    await settled(page);
    const w = await wx(page);
    ok('4 方向鍵切到風：最大平均風與陣風', w.seg === 'wind' && /12\.0 m\/s（6 級）玉山/.test(w.text) && /24\.0 m\/s（9 級）玉山/.test(w.text) && await page.evaluate(() => document.activeElement.dataset.wx === 'wind' && document.activeElement.tabIndex === 0), w.text);
    await page.click('#wxSeg [data-wx=radar]');
    await settled(page);
    await waitFor(page, () => window.__tw3d.map.getLayer('wx-radar'));
    const d = await wx(page);
    const order = await page.evaluate(() => { const ids = window.__tw3d.map.getLayersOrder(); return ids.indexOf('wx-radar') < ids.indexOf('spots-dot') && ids.indexOf('wx-radar') > 0; });
    ok('4 雷達：圖層開啟、在導覽點之下，測站清空', d.radar && order && d.names.length === 0 && /雷達回波/.test(d.text), d.text);
    ok('4 服務正常時只向署方取雷達兩個檔，測站資料各取一次', hits.service === 2 && hits.cwa.every((f) => f.startsWith('O-A0058-005')), JSON.stringify(hits));

    // 點測站：彈窗有完整讀數，而且不被說明列蓋住
    await page.click('#wxSeg [data-wx=temp]');
    await settled(page);
    const near = await page.evaluate(async () => {
      const { map } = window.__tw3d;
      const b = document.getElementById('wx').getBoundingClientRect();
      map.jumpTo({ center: [121.613, 23.975], zoom: 9, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      const p = map.project([121.613, 23.975]);
      map.panBy([p.x - (b.left + b.right) / 2, p.y - (b.bottom + 30)], { animate: false });
      // 測站圖層在背景執行緒切圖，畫出來才點得到
      for (let i = 0; i < 100 && !map.queryRenderedFeatures(map.project([121.613, 23.975]), { layers: ['wx-dot'] }).length; i++) await new Promise((r) => { setTimeout(r, 200); map.triggerRepaint(); });
      const q = map.project([121.613, 23.975]);
      return [q.x, q.y];
    });
    await page.mouse.click(near[0], near[1]);
    await waitFor(page, () => document.querySelector('.maplibregl-popup'));
    const pop = await page.evaluate(() => { const e = document.querySelector('.maplibregl-popup-content'); return { text: e.innerText, clear: e.getBoundingClientRect().top >= document.getElementById('wx').getBoundingClientRect().bottom }; });
    ok('4 點說明列下緣的測站：彈窗開在下方，讀數完整', pop.clear && /花蓮 · 花蓮縣花蓮市 · 16 m/.test(pop.text) && /24\.0°C 晴 · 濕度 80%/.test(pop.text) && /東風 3\.0 m\/s（2 級）/.test(pop.text), pop.text.replace(/\n/g, '｜'));

    await page.click('#wxClose');
    const off = await wx(page);
    ok('5 關閉：說明列、圖層收起，焦點回工具鈕，分享不再帶 wx', !off.bar && !off.radar && !off.stations && off.pressed === 'false' && off.pane === '' && await page.evaluate(() => document.activeElement.id === 'tWeather'), JSON.stringify({ ...off, names: 0 }));
    ok('1–5 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });

  // 6–7. 服務失聯改讀署方檔案；兩邊都讀不到時說明清楚，恢復後按重試就好
  part('6–7', async () => {
    const { ctx, page, errors, hits, net } = await open(browser, '#cam=121,23.7,8,0,30&wx=temp', { net: { service: false, cwa: true } });
    await settled(page);
    const a = await wx(page);
    ok('6 服務失聯：瀏覽器直接讀署方檔案，結果相同', /最高 31\.5°C 高溫站/.test(a.text) && a.warn.startsWith('大雨特報：南投縣') && hits.cwa.includes('O-A0001-001.json'), a.text);
    net.cwa = false;
    await page.click('#wxSeg [data-wx=rain]');
    await settled(page);
    const b = await wx(page);
    ok('7 都讀不到：說明原因並給重試鈕，不留別的模式的測站', /暫時讀不到/.test(b.text) && b.names.length === 0 && await page.isVisible('#wxRetry'), b.text);
    net.cwa = net.service = true;
    await page.click('#wxRetry');
    await waitFor(page, () => document.getElementById('wxText').textContent.includes('雨站'));
    ok('7 恢復後按重試就有資料', true);
    ok('6–7 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });

  // 8–9. 手機：卡片讀不到時說明清楚；卡片開著只留切換列，不壓到工具列與卡片；海拔差大時換算
  part('8–9', async () => {
    const { ctx, page, errors, net } = await open(browser, '#peak=1&wx=temp', { mobile: true, net: { service: false, cwa: false } });
    const c = await card(page);
    ok('8 卡片讀不到天氣時照實說，其餘內容不受影響', c.trim() === '此刻天氣暫時讀不到。' && await page.evaluate(() => document.getElementById('cardTitle').textContent === '玉山'), c);
    net.service = true;
    // 南湖大山（3,742 m）附近的樣本站是高山站；嘉明湖一帶 30 km 內沒有樣本站
    await page.evaluate(() => { location.hash = '#peak=5'; });
    await waitFor(page, () => document.getElementById('cardNow').textContent.includes('此刻 '));
    await page.evaluate(() => document.querySelector('#wxSeg [data-wx=wind]').click());
    await settled(page);
    const box = await page.evaluate(() => {
      const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, h: b.height }; };
      return { wx: r('#wx'), tools: r('.tools'), card: r('#card'), text: document.getElementById('wxText').offsetHeight, seg: document.getElementById('wxSeg').offsetHeight };
    });
    ok('9 手機開著卡片：只留切換列，不壓到工具列與卡片', box.text === 0 && box.seg > 0 && box.wx.r <= box.tools.l && box.wx.b < box.card.t, JSON.stringify(box));
    if (OUT) await page.screenshot({ path: `${OUT}/weather-mobile.png` });
    await page.evaluate(() => document.getElementById('cardClose').click());
    ok('9 關掉卡片後說明回來', await page.evaluate(() => document.getElementById('wxText').offsetHeight > 0));
    ok('8–9 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });

  // 10. 路線類卡片沒有單一地點，不顯示天氣；窄桌面視窗同時開面板與卡片時不擠壓
  part('10', async () => {
    const { ctx, page, errors } = await open(browser, '#peak=1&wx=temp', { viewport: { width: 1024, height: 768 } });
    await card(page);
    ok('10 1024 寬、面板與卡片都開：說明列讓位', !(await wx(page)).bar);
    await page.click('#tab-travel');
    await page.click('#travelSeg [data-mode="bike"]');
    await waitFor(page, () => document.querySelector('#bikeStages button, #stageList button, #pane-travel .t-list button')?.offsetHeight > 0);
    await page.evaluate(() => [...document.querySelectorAll('#pane-travel .t-list button')].find((b) => b.offsetHeight)?.click());
    await waitFor(page, () => window.__tw3d.travel.sel?.mode === 'bike');
    ok('10 環島卡片不顯示此刻天氣', await page.evaluate(() => document.getElementById('cardNow').hidden));
    ok('10 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });
  await Promise.all(lanes);
}
