// 2.25.0：此刻天氣（氣溫、雷達、雨量、風圖層與介紹卡現況）；2.26.0：一週預報與行程沿途天氣；2.27.0：預報圖、開場與手機抽屜；2.28.0：氣溫場；2.29.0：日出時段；2.30.0：日出圖；2.31.0：日落圖；2.32.0：觀星圖；2.33.0：海況圖；2.34.0：這天去哪；2.35.0：從哪裡出發；2.36.0：行程從出發地算起；2.37.0：趕日出日落幾點出發；2.38.0：分天過夜。氣象資料全部用固定樣本，不依賴當天天氣與網路；2.39.0：沿途放行公告與開放時間；2.40.0：分享完整行程；2.41.0：行程留在瀏覽器；2.42.0：行事曆檔；2.43.0：沿途加油站；2.43.1：沿途時刻照長度推算
// 由 scripts/qa-taiwan-3d.mjs 執行；BASE 為子站網址，OUT 為截圖目錄，ok(name, pass, detail) 記錄結果
import { readFileSync } from 'node:fs';
import { countyWarnings, forecastPoints, fuelStations, stationRain, stationWeather, swellAlerts, tidePoints, wavePoints } from '../路況服務.mjs';
import { GATES, dayOff, dayOf, gates, leave, plan, release, shut } from '../../taiwan-3d-map/車程.js';
import { along, readNotices, timing } from '../../taiwan-3d-map/沿途管制.js';
import { beside, dry } from '../../taiwan-3d-map/加油站.js';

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
// 預報樣本用署方原始格式。at(i) 給第 i 個時段的 [低溫, 高溫, 降雨機率, 天氣, 風級]；降雨機率 '-' 是署方對第四天起的寫法
const TPE = 8 * 3600e3, tpe = (ms) => new Date(ms + TPE).toISOString().slice(0, 19) + '+08:00';

// 照 RFC 5545 讀回行事曆檔，不沿用產生端的程式。bad 是格式不合的地方
function readIcs(raw) {
  const bad = [], head = {}, events = [], bytes = Buffer.from(raw, 'utf8');
  if (/(^|[^\r])\n|\r(?!\n)/.test(raw) || !raw.endsWith('\r\n')) bad.push('換行不是 CRLF');
  for (let i = 0, from = 0; i < bytes.length; i++) if (bytes[i] === 13) { if (i - from > 75) bad.push(`一行 ${i - from} 位元組`); if (bytes.subarray(from, i).toString('utf8').includes('\ufffd')) bad.push('拆到半個字'); from = i + 2; }
  const text = raw.replace(/\r\n[ \t]/g, '');
  let e = null;
  for (const l of text.split('\r\n').filter(Boolean)) {
    const [, k, v] = l.match(/^([A-Z-]+)(?:;[A-Z-]+=[^:;]+)*:(.*)$/s) || [];
    if (!k) bad.push(`看不懂 ${l.slice(0, 40)}`);
    else if (l === 'BEGIN:VEVENT') e = {};
    else if (l === 'END:VEVENT') { events.push(e); e = null; }
    else if (k !== 'BEGIN' && k !== 'END') { const o = e || head; if (k in o) bad.push(`重複 ${k}`); o[k] = v; }
  }
  const say = (s = '') => { if (/[,;]/.test(s.replace(/\\[\\;,n]/g, '')) || /\\/.test(s.replace(/\\[\\;,n]/g, ''))) bad.push(`跳脫寫錯 ${s.slice(0, 40)}`); return s.replace(/\\([\\;,n])/g, (_, c) => (c === 'n' ? '\n' : c)); };
  const time = (s) => { const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)00Z$/.exec(s || ''); if (!m) bad.push(`時間寫錯 ${s}`); return m ? tpe(Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5])).slice(0, 16) : ''; };
  if (head.VERSION !== '2.0' || !head.PRODID || !/^\d{8}T\d{6}Z$/.test(events[0]?.DTSTAMP)) bad.push('缺必要欄位');
  if (new Set(events.map((x) => x.UID)).size !== events.length) bad.push('識別碼重複');
  return { text, bad, uids: events.map((x) => x.UID), events: events.map((x) => ({ a: time(x.DTSTART), b: time(x.DTEND), title: say(x.SUMMARY), where: say(x.LOCATION), geo: x.GEO || '', say: say(x.DESCRIPTION) })) };
}
const floorTo = (h, off = 0) => Math.floor((Date.now() + TPE - off * 3600e3) / (h * 3600e3)) * h * 3600e3 - TPE + off * 3600e3;
function point(name, lon, lat, start, h, n, at) {
  const slots = [...Array(n)].map((_, i) => [start + i * h * 3600e3, start + (i + 1) * h * 3600e3, ...at(i)]);
  const el = (ElementName, key, k) => ({ ElementName, Time: slots.map((s) => ({ StartTime: tpe(s[0]), EndTime: tpe(s[1]), ElementValue: { [key]: String(s[k]) } })) });
  // 逐 3 小時檔的溫度與風是時間點，其餘檔是時段的最低、最高
  const moment = (ElementName, key, k) => ({ ElementName, Time: slots.map((s) => ({ DataTime: tpe(s[0]), ElementValue: { [key]: String(s[k]) } })) });
  return { LocationName: name, Longitude: String(lon), Latitude: String(lat), WeatherElement: [
    ...(h === 3 ? [moment('溫度', 'Temperature', 2), moment('風速', 'BeaufortScale', 6)] : [el('最低溫度', 'MinTemperature', 2), el('最高溫度', 'MaxTemperature', 3), el('風速', 'BeaufortScale', 6)]),
    el(`${h}小時降雨機率`, 'ProbabilityOfPrecipitation', 4), el('天氣現象', 'Weather', 5)] };
}
const first = (n, v) => (i) => (i < n ? v : '-');
const daysOf = (name, lon, lat, lo, hi) => point(name, lon, lat, floorTo(24), 24, 7, (i) => [lo, hi, first(3, 20)(i), '多雲', '<= 1']);
const FORECASTS = {
  'F-B0053-031': [daysOf('玉山', 120.957, 23.47, -2, 6), daysOf('合歡山東峰', 121.2812, 24.1355, 3, 9), daysOf('雪山東峰', 121.272, 24.3887, 0, 10)],
  // 登山逐 3 小時：合歡山東峰故意不放，行程要退回逐日預報
  'F-B0053-035': [point('玉山', 120.957, 23.47, floorTo(3), 3, 32, () => [-3, -3, 10, '晴', 4]), point('雪山東峰', 121.272, 24.3887, floorTo(3), 3, 32, () => [0, 0, 10, '晴', 2])],
  // 南投縣、花蓮縣、嘉義縣：一週檔與三天檔；臺中市只有一週檔；嘉義縣阿里山鄉的預報點約 1,390 m
  'F-D0047-023': [point('魚池鄉', 120.9361, 23.8964, floorTo(12, 6), 12, 14, (i) => [12, 22, first(6, 20)(i), '陰天', 2])],
  'F-D0047-021': [point('魚池鄉', 120.9361, 23.8964, floorTo(3), 3, 32, () => [18, 18, 10, '晴', 1])],
  'F-D0047-043': [point('秀林鄉', 121.6241, 24.1189, floorTo(12, 6), 12, 14, (i) => [15, 20, first(6, 50)(i), '陰短暫雨', 3])],
  'F-D0047-041': [point('秀林鄉', 121.6241, 24.1189, floorTo(3), 3, 32, () => [17, 17, 80, '短暫陣雨或雷雨', 3])],
  // 屏東縣：鵝鑾鼻、龍磐公園的太陽落入海面
  'F-D0047-035': [point('恆春鎮', 120.7466, 22.0013, floorTo(12, 6), 12, 14, () => [20, 26, 10, '晴', 4])],
  'F-D0047-033': [point('恆春鎮', 120.7466, 22.0013, floorTo(3), 3, 32, () => [22, 22, 0, '晴', 4])],
  'F-D0047-075': [point('和平區', 120.8786, 24.1756, floorTo(12, 6), 12, 14, () => [16, 26, 10, '晴', 1])],
  'F-D0047-029': [point('阿里山鄉', 120.7328, 23.4678, floorTo(3), 3, 32, () => [15, 15, 10, '晴', 1])],
  'F-D0047-031': [point('阿里山鄉', 120.7328, 23.4678, floorTo(12, 6), 12, 14, () => [12, 20, 10, '晴時多雲', 1])],
};
const dataset = (id) => ({ DatasetInfo: { Update: tpe(Date.now() - 3600e3) }, Locations: { Location: FORECASTS[id] } });
const feedId = (kind) => (kind === 'mountains' ? 'F-B0053-031' : kind === 'mountain-hours' ? 'F-B0053-035' : `F-D0047-${kind.split('-')[1]}`);
// 海象樣本用署方原始格式。乾滿潮每天同一時刻；浪高 at(時, 天) 給 [浪高, 週期, 來向]
const day0 = floorTo(24), dayText = (i) => tpe(day0 + i * 24 * 3600e3).slice(0, 10);
const tide = (LocationId, LocationName, lon, lat, range, list) => ({ Location: { LocationId, LocationName, Latitude: String(lat), Longitude: String(lon), TimePeriods: { Daily: [...Array(10)].map((_, i) => ({
  Date: dayText(i), TideRange: range, Time: list.map(([t, kind, cm]) => ({ DateTime: `${dayText(i)}T${t}:00+08:00`, Tide: kind, TideHeights: { AboveTWVD: 'null', AboveLocalMSL: String(cm), AboveChartDatum: '9' } })) })) } } });
const WEST_TIDE = [['04:30', '乾潮', -300], ['11:00', '滿潮', 200], ['17:00', '乾潮', -180], ['23:00', '滿潮', 220]], SOUTH_TIDE = [['01:00', '乾潮', -80], ['07:00', '滿潮', 4], ['10:00', '乾潮', -3], ['17:30', '滿潮', 80]];
const TIDES = [
  tide('B01500', '海釣梧棲港', 120.5207, 24.2925, '大', WEST_TIDE), tide('B02100', '海釣臺中港北防坡堤', 120.4947, 24.2964, '大', WEST_TIDE), tide('I04300', '漁港梧棲', 120.519, 24.292, '大', WEST_TIDE), tide('A02200', '海水浴場大安', 120.5841, 24.3839, '大', WEST_TIDE),
  tide('A00400', '海水浴場南灣', 120.7615, 21.9576, '中', SOUTH_TIDE), tide('A00500', '海水浴場小灣', 120.8002, 21.9425, '中', SOUTH_TIDE), tide('N01400', '潛點小灣', 120.804, 21.94, '中', SOUTH_TIDE), tide('O00900', '衝浪風吹砂', 120.842, 21.949, '中', SOUTH_TIDE),
  tide('66000120', '臺中市清水區', 120.5418, 24.3331, '大', WEST_TIDE), tide('10013040', '屏東縣恆春鎮', 120.75, 21.95, '中', SOUTH_TIDE), tide('10014160', '臺東縣蘭嶼鄉', 121.5, 22.05, '小', SOUTH_TIDE)];
const wave = (LocationCode, LocationName, lon, lat, at) => [...Array(32)].map((_, i) => {
  const ms = floorTo(3) + (i + 1) * 3 * 3600e3, text = tpe(ms), [h, period, from] = at(+text.slice(11, 13), Math.round((Date.parse(`${text.slice(0, 10)}T00:00:00+08:00`) - day0) / 864e5));
  return { LocationCode, LocationName, Longitude: String(lon), Latitude: String(lat), DateTime: text, SignificantWaveHeight: String(h), WaveDirectionForecast: from, WavePeriod: String(period) };
});
const WAVES = [
  ...wave('A00400', '南灣', 120.75, 21.92, () => [0.5, 6, '東(E)']), ...wave('A00500', '小灣', 120.8, 21.92, () => [0.7, 6, '東(E)']), ...wave('N01400', '小灣', 120.804, 21.94, () => [0.7, 6, '東(E)']),
  // 明天中午前後最大，且是長浪；後天平靜
  ...wave('O00900', '風吹砂', 120.842, 21.949, (h, d) => (d > 1 ? [1.2, 7, '東南東(ESE)'] : [h === 12 ? 2.4 : 1.8, 8.5, '東南東(ESE)'])),
  ...wave('A02200', '大安', 120.57, 24.4, () => [1.6, 5.4, '北(N)']), ...wave('B01500', '梧棲港', 120.5, 24.3, () => [1.9, 5.6, '北北西(NNW)']), ...wave('B02100', '臺中港北防坡堤', 120.4947, 24.2964, () => [1.9, 5.6, '北北西(NNW)']),
  ...wave('I04300', '梧棲', 120.5, 24.3, () => [1.9, 5.6, '北北西(NNW)']), ...wave('H00300', '臺中港', 120.52, 24.25, () => [6.5, 5, '西(w)'])];
const buoy = (StationName, WarningStatus, MaximumWaveHeight) => ({ Location: { StationName, StationObsTimes: { StationObsTime: { WeatherElements: { WarningStatus, MaximumWaveHeight } } } } });
const SWELL = [buoy('蘇澳浮標', '長浪警戒', '2.10'), buoy('花蓮浮標', '低於警戒', '1.30'), buoy('故障浮標', 'None', 'None')];
const seaFile = (f) => (f === 'M-B0078-001.json' ? { dataset: { datasetInfo: { IssueTime: tpe(Date.now() - 3600e3) }, location: WAVES } }
  : { Resources: { Resource: { Metadata: { Temporal: { EndTime: iso(-0.5) } }, Data: { SeaSurfaceObs: SWELL } } } });
const seaService = (kind) => ({ issued: Date.now() / 1000 - 3600, ...(kind === 'tides' ? { rows: tidePoints(TIDES) } : { rows: wavePoints(WAVES), alerts: swellAlerts(SWELL), seen: Date.now() / 1000 - 1800 }) });
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==', 'base64');

// 車程樣本：直線距離每公里 1 分鐘；龍磐公園離道路 5 公里
const kmOf = (a, b) => Math.hypot((a[0] - b[0]) * 101.6, (a[1] - b[1]) * 110.8), LONGPAN = [120.842, 21.93];

// 警廣清單樣本用來源的格式。預設只有一筆不相干的，表示讀到了、沿途沒有管制
const notice = (id, area, km, lon, lat, text, over = {}) => ({ UID: `${id}-0`, srcdetail: '公路局東區養護工程分局', roadtype: '道路施工', happendate: '2026-06-01', areaNm: area, x1: String(lon), y1: String(lat), modDttm: tpe(Date.now() - 6e5).slice(0, 19).replace('T', ' ') + '.0', comment: `雙向在${km}公里${text}`, ...over });
const QUIET = [notice('A', '台９線', 1, 121.5, 25, '路面整修工程，單線雙向通行。')];

// WebKit 一啟用 page.route，MapLibre 的背景程式就讀不到（見 quake-review）：改成在頁面內換掉 fetch，樣本仍由同一組函式回答。只管得到 fetch，管不到載入模組
const isWebkit = (browser) => browser.browserType().name() === 'webkit';
async function routable(page, browser) {
  if (!isWebkit(browser)) return page;
  const rules = [], glob = (s) => RegExp(`^${s.split('**').map((x) => x.split('*').map((y) => y.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*')}$`);
  page.route = async (at, fn) => { rules.unshift({ at, test: at instanceof RegExp ? at : glob(at), fn }); };
  // Windows 版的 WebKit 沒有日期時間欄位，當成文字框，離開欄位才送出 change
  const fill = page.fill.bind(page);
  page.fill = async (at, v) => { await fill(at, v); await page.locator(at).blur(); };
  page.unroute = async (at) => { rules.splice(rules.findIndex((r) => r.at === at), 1); };
  await page.exposeFunction('__net', async (url) => {
    for (const { test, fn } of [...rules]) {
      if (!test.test(url)) continue;
      const got = await new Promise((done, fail) => { Promise.resolve(fn({ request: () => ({ url: () => url }), fulfill: async (r) => done(r), fallback: async () => done(null), abort: async () => done({ abort: true }) })).catch(fail); });
      if (got) return { ...got, body: Buffer.from(got.body || '').toString('base64') };
    }
    return null;
  });
  await page.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const { signal } = init || {}, late = new Promise((_, fail) => { if (signal?.aborted) fail(signal.reason); signal?.addEventListener('abort', () => fail(signal.reason)); });
      const r = await Promise.race([window.__net(new URL(input?.url || input, document.baseURI).href), late]);
      if (!r) return real(input, init);
      if (r.abort) throw new TypeError('Load failed');
      return new Response(Uint8Array.from(atob(r.body), (c) => c.charCodeAt(0)), { status: r.status || 200, headers: { ...r.headers, ...(r.contentType && { 'Content-Type': r.contentType }) } });
    };
  });
  return page;
}

// net：service、cwa、tides 可在測試中途切換，模擬服務失聯、署方檔案讀不到、只有潮汐讀不到；route 為 false 是車程讀不到，slow 是下一次車程晚多少毫秒才回，leg(a, b, 點數) 可指定各段道路
async function open(browser, hash, { mobile = false, viewport, geo, net = { service: true, cwa: true } } = {}) {
  const ctx = await browser.newContext({ viewport: viewport || (mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }), isMobile: mobile, hasTouch: mobile, ...(geo && { geolocation: geo, permissions: ['geolocation'] }) });
  await ctx.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__copied = t; } } }); });
  const page = await routable(await ctx.newPage(), browser), errors = [], hits = { service: 0, cwa: [], forecast: [], table: [], route: [], events: [], fuel: [] };
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'warning' && m.text().includes('[map]')) errors.push(m.text()); });
  // 換頁會取消舊頁面進行中的圖磚請求，Firefox 與 WebKit 會記成地圖錯誤（同 travel-smoke）。只排除從換頁到新頁面開始載入為止的這幾種訊息
  let from = null;
  for (const k of ['goto', 'reload']) { const real = page[k].bind(page); page[k] = (...a) => { from = errors.length; return real(...a); }; }
  page.on('framenavigated', (f) => { if (from === null || f !== page.mainFrame()) return; errors.push(...errors.splice(from).filter((e) => !/NetworkError when attempting to fetch resource|The operation was aborted|Load failed|due to access control checks|error occured reading the Blob argument|The I\/O read operation failed/.test(e))); from = null; });
  const json = (d) => ({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(d) });
  const service = (kind) => (kind === 'weather' ? { rows: stationWeather(STATIONS, []), warnings: countyWarnings(WARN) } : { rows: stationRain(RAIN) });
  await page.route(/\/(traffic|workers\.dev)?\/?(weather|rain)$/, (r) => { hits.service++; return net.service ? r.fulfill(json(service(r.request().url().split('/').pop()))) : r.fulfill({ status: 502, body: '' }); });
  await page.route(/\/(mountains|mountain-hours|(hours|week)-\d{3})$/, (r) => {
    const kind = r.request().url().split('/').pop(), id = feedId(kind);
    hits.forecast.push(kind);
    return net.service && FORECASTS[id] ? r.fulfill(json({ issued: Date.now() / 1000 - 3600, rows: forecastPoints(dataset(id)) })) : r.fulfill({ status: 502, body: '' });
  });
  await page.route(/\/(tides|waves)$/, (r) => {
    const kind = r.request().url().split('/').pop();
    hits.forecast.push(kind);
    return net.service && net[kind] !== false ? r.fulfill(json(seaService(kind))) : r.fulfill({ status: 502, body: '' });
  });
  await page.route(/\/events(\?|$)/, (r) => { hits.events.push(r.request().url()); return net.events === false ? r.fulfill({ status: 502, body: '' }) : r.fulfill(json({ result: net.events || QUIET })); });
  await page.route(/\/fuel$/, (r) => { hits.fuel.push(r.request().url()); return net.fuel === false ? r.fulfill({ status: 502, body: '' }) : r.fulfill(json({ rows: net.fuel || [] })); });
  // 道路服務：每段 1.5 小時、2 小時。車程表照指定的出發列回
  await page.route('https://routing.openstreetmap.de/**', async (r) => {
    const { pathname, searchParams } = new URL(r.request().url()), at = pathname.split('/').pop().split(';').map((c) => c.split(',').map(Number));
    if (pathname.includes('/table/')) {
      hits.table.push(at);
      if (net.route === false) return r.fulfill({ status: 502, body: '' });
      const wait = net.slow; net.slow = 0;
      if (wait) await new Promise((f) => setTimeout(f, wait));
      return r.fulfill(json({ code: 'Ok', durations: (searchParams.get('sources')?.split(';') || at.map((_, i) => i)).map((i) => at.map((p) => kmOf(at[i], p) * 60)), destinations: at.map((p) => ({ distance: kmOf(p, LONGPAN) < 0.5 ? 5000 : 20 })) })).catch(() => {});
    }
    hits.route.push(at);
    if (net.route === false) return r.fulfill({ status: 502, body: '' });
    const legs = at.slice(1).map((p, i) => ({ distance: 60000, duration: 5400 + i * 1800, steps: [], summary: '', ...net.leg?.(at[i], p, at.length) }));
    return r.fulfill(json({ code: 'Ok', waypoints: at.map((location) => ({ location, distance: 5 })), routes: [{ distance: 60000 * legs.length, duration: legs.reduce((n, l) => n + l.duration, 0), geometry: { type: 'LineString', coordinates: at }, legs }] }));
  });
  await page.route('https://cwaopendata.s3.ap-northeast-1.amazonaws.com/**', (r) => {
    const f = r.request().url().split('/').pop();
    hits.cwa.push(f);
    if (!net.cwa) return r.fulfill({ status: 503, body: '' });
    if (['M-B0078-001.json', 'O-B0070-001.json'].includes(f)) return r.fulfill(json({ cwaopendata: seaFile(f) }));
    const set = (d) => r.fulfill(json({ cwaopendata: { dataset: d } })), id = f.replace('.json', '');
    if (/^F-/.test(f)) return FORECASTS[id] ? r.fulfill(json({ cwaopendata: { Dataset: dataset(id) } })) : r.fulfill({ status: 404, body: '' });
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
// 介紹卡的一週預報：摘要、逐日列、說明；沒有預報點的地點整塊不顯示
const week = async (page) => {
  await waitFor(page, () => !document.getElementById('cardWeek').hidden);
  return page.evaluate(() => { const t = (e) => e.innerText.replace(/\s+/g, ' '), d = document.getElementById('cardWeek'); d.open = true; return { sum: t(document.getElementById('cardWeekSum')), days: [...d.querySelectorAll('.wk li')].map(t), note: d.querySelector('small')?.innerText ?? '' }; });
};
// 介紹卡的日出、日落時段那一行
const line = async (page, id) => { await waitFor(page, (i) => !document.getElementById(i).hidden, id); return page.evaluate((i) => document.getElementById(i).innerText.replace(/\s+/g, ' '), id); };
const dawn = (page) => line(page, 'cardDawn'), dusk = (page) => line(page, 'cardDusk');
// 找一處沒有標記的地方
const blank = (page) => page.evaluate(() => { const { map } = window.__tw3d, b = map.getContainer().getBoundingClientRect();
  for (let y = b.height * 0.5; y < b.height * 0.8; y += 17) for (let x = b.width * 0.45; x < b.width * 0.6; x += 17) if (!map.queryRenderedFeatures([[x - 16, y - 16], [x + 16, y + 16]]).some((f) => f.layer.type !== 'line')) return [x, y];
  return null; });
const go = (page, name) => page.evaluate((n) => { document.getElementById('cardWeek').hidden = true; [...document.querySelectorAll('#spotList button')].find((b) => b.textContent.includes(n)).click(); }, name);

export default async function run(browser, opts) {
  ({ base: BASE, out: OUT, ok } = opts);
  // 各段用獨立的瀏覽器環境，分兩條線同時跑（全部同時開，軟體繪圖會互搶到逾時）。一段中斷不影響其他段
  const lanes = [Promise.resolve(), Promise.resolve()];
  const part = (name, fn) => { const k = ['1–5', '15–16', '17–18', '20', '22', '23', '25', '30', '32', '33', '35'].includes(name) ? 0 : 1; lanes[k] = lanes[k].then(fn).catch((e) => ok(`${name} 執行中斷`, false, String(e.message || e).split('\n')[0])); };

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
    const f = await week(page);
    ok('2 一週預報：摘要寫明天，展開七天，第四天起沒有降雨機率', /^一週預報 明天 −2–6°C 降雨 20%$/.test(f.sum) && f.days.length === 7 && f.days[0].startsWith('今天') && /降雨 20%$/.test(f.days[2]) && /—$/.test(f.days[3]) && f.note.startsWith('署方登山預報點「玉山」'), JSON.stringify(f));
    const p = await dawn(page);
    ok('2 百岳的日出時段：只寫該時段的登山逐 3 小時預報', /^\d+\/\d+ 週.日出時段 晴 −3°C · 降雨 10% · 風 4 級 \d\d–\d\d 時預報$/.test(p), p);
    const e = await dusk(page);
    ok('2 百岳的日落時段：同樣只寫該時段的預報，排在日出後面', /^\d+\/\d+ 週.日落時段 晴 −3°C · 降雨 10% · 風 4 級 \d\d–\d\d 時預報$/.test(e) && await page.evaluate(() => document.getElementById('cardDawn').nextElementSibling.id === 'cardDusk'), e);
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

    // 氣溫場：底色在暈渲之下；推估值在測站附近貼近讀數，海上與範圍外沒有值；點空白處讀推估值
    const field = await page.evaluate(async () => {
      const { map } = window.__tw3d, ids = map.getLayersOrder(), m = await import(new URL(`即時天氣.js?v=${document.querySelector('meta[name=app-version]').content}`, document.baseURI).href);
      const at = (...a) => m.readingAt(...a).replace(/<[^>]+>/g, '').replace('−', '-'), value = (...a) => parseFloat(at(...a).slice(4));
      map.jumpTo({ center: [121.4, 23.93], zoom: 10.5, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      return { on: map.getLayoutProperty('wx-field', 'visibility'), under: ids.indexOf('wx-field') > ids.indexOf('sat') && ids.indexOf('wx-field') < ids.indexOf('shade'), yushan: value(120.9595, 23.4876, 3845), hualien: value(121.613, 23.975, 16), high: value(121.613, 23.975, 2016), sea: at(122, 23, -3000), xiamen: at(118.1, 24.5, 30) };
    });
    ok('4 氣溫場：底色在暈渲之下，測站處貼近讀數，愈高愈冷，海上與大陸沿岸沒有值', field.on === 'visible' && field.under && Math.abs(field.yushan + 0.2) < 1.5 && Math.abs(field.hualien - 24) < 1.5 && field.hualien - field.high > 8 && field.sea === '' && field.xiamen === '' && /底色由 12 站與地形推估，平均誤差約 [01]\.\d°C/.test((await wx(page)).text), JSON.stringify(field));
    await waitFor(page, () => window.__tw3d.map.isSourceLoaded('wx-field'));
    await page.screenshot({ path: `${OUT}/weather-field.png` });
    await page.mouse.click(...await blank(page));
    await waitFor(page, () => /推估氣溫/.test(document.querySelector('.maplibregl-popup-content')?.innerText));
    const guess = await page.evaluate(() => document.querySelector('.maplibregl-popup-content').innerText);
    ok('4 氣溫圖點空白處：座標、海拔與推估氣溫', /°N .*°E\n海拔 [\d,]+ m\n推估氣溫約 −?\d+\.\d°C$/.test(guess), guess.replace(/\n/g, '｜'));
    await page.click('#wxSeg [data-wx=wind]');
    await settled(page);
    ok('4 換到其他圖層時收起氣溫場', await page.evaluate(() => window.__tw3d.map.getLayoutProperty('wx-field', 'visibility')) === 'none');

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
    ok('8 卡片讀不到天氣時照實說，其餘內容不受影響', c.trim() === '此刻天氣暫時讀不到。' && await page.evaluate(() => document.getElementById('cardWeek').hidden || document.getElementById('cardWeekSum').textContent === '一週預報暫時讀不到') && await page.evaluate(() => document.getElementById('cardTitle').textContent === '玉山'), c);
    const d = await dawn(page);
    ok('8 日出時段的預報讀不到時照實說', /日出時段 ?清晨預報暫時讀不到$/.test(d), d);
    const e = await dusk(page);
    ok('8 日落時段的預報讀不到時照實說', /日落時段 ?傍晚預報暫時讀不到$/.test(e), e);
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

  // 11–14. 一週預報選點與行程沿途天氣
  part('11–14', async () => {
    const { ctx, page, errors, hits, net } = await open(browser, '#cam=121,23.7,8,0,30');
    await go(page, '日月潭');
    const a = await week(page);
    ok('11 平地導覽點用所在鄉鎮的預報，不換算', /明天 12–22°C 降雨 20%/.test(a.sum) && a.note.startsWith('南投縣魚池鄉的鄉鎮預報 ·'), JSON.stringify(a));
    const da = await dawn(page);
    ok('11 導覽點的日出時段：日出時刻、山稜後見光的時刻與該時段的鄉鎮預報', /^\d+\/\d+ 週.日出 0\d:\d\d（東.?），隔著山稜約 0\d:\d\d 見光 晴 18°C · 降雨 10% · 風 1 級 \d\d–\d\d 時預報$/.test(da), da);
    const du = await dusk(page);
    ok('11 導覽點的日落時段：日落時刻、隱入山後的時刻與該時段的鄉鎮預報', /^\d+\/\d+ 週.日落 1\d:\d\d（.?西.?），約 1\d:\d\d 隱入山後 晴 18°C · 降雨 10% · 風 1 級 \d\d–\d\d 時預報$/.test(du), du);
    // 真實地形：玉山頂四面開闊，不必等；太魯閣谷底被岩壁擋住一小時以上；時刻落在太陽上緣剛高過稜線那一分鐘
    const lit = await page.evaluate(async () => { const { dawnLight: f, sunPosition: s } = window.__tw3d, top = await f(23.47, 120.957, 3952), low = await f(24.173, 121.567, 301); return { top: top.delayMin, low: low.delayMin, edge: low.date && s(low.date, 24.173, 121.567).altitude + 0.3 - low.angle }; });
    ok('11 見光時刻：山頂不延後，峽谷底至少晚一小時，且當時太陽剛高過該方位的稜線', lit.top <= 1 && (lit.low > 60 && Math.abs(lit.edge) < 0.5), JSON.stringify(lit));
    await go(page, '阿里山雲海');
    const b = await week(page), z = /由海拔 ([\d,]+) m 換算到 2,400 m/.exec(b.note), s = z && (2400 - +z[1].replace(',', '')) * 0.006, m = (v) => String(Math.round(v)).replace('-', '−');
    ok('11 高山導覽點附近沒有登山預報點：鄉鎮預報依海拔差換算並註明', z && b.sum.includes(`${m(12 - s)}–${m(20 - s)}°C`), JSON.stringify(b));
    await go(page, '武陵農場');
    const c = await week(page);
    ok('11 鄉鎮預報點太遠時改用 8 km 內的登山預報點', /^署方登山預報點「雪山東峰」（距 \d\.\d km），氣溫由海拔 [\d,]+ m 換算到 1,750 m/.test(c.note), c.note);
    await go(page, '東部外海深淵');
    await card(page);
    await page.waitForTimeout(500);
    ok('11 外海深淵沒有預報點：整塊不顯示', await page.evaluate(() => document.getElementById('cardWeek').hidden));
    const abyss = await dawn(page);
    ok('11 沒有預報點的地點只寫日出時刻；外海的太陽從海面升起', /^\d+\/\d+ 週.日出 0\d:\d\d（.?東.?），太陽從海面升起$/.test(abyss), abyss);
    ok('11 只取需要的縣市，每份一次', new Set(hits.forecast).size === hits.forecast.length && hits.forecast.every((k) => /^mountain|-0(21|23|29|31|43|75)$/.test(k)) && !hits.cwa.some((k) => k.startsWith('F-')), hits.forecast.join('、'));

    // 行程：先在兩邊都讀不到時查詢，恢復後重試
    net.service = net.cwa = false;
    await page.evaluate(() => { location.hash = '#trip=sunmoonlake,hehuanshan_snow,taroko_gorge'; });
    await waitFor(page, () => document.getElementById('trip').open);
    await page.evaluate(() => { document.getElementById('drive').open = true; });
    await page.click('#driveRoute');
    await page.waitForSelector('#tripSkyRetry');
    ok('12 沿途預報讀不到：說明清楚並給重試鈕，車程照常顯示', await page.evaluate(() => /沿途預報暫時讀不到/.test(document.getElementById('tripSkyNote').textContent) && document.getElementById('driveLegs').children.length === 2 && !document.getElementById('tripSky').children.length));
    net.service = net.cwa = true;
    await page.click('#tripSkyRetry');
    await waitFor(page, () => document.getElementById('tripSky').children.length === 3);
    ok('12 恢復後按重試就有三站預報', true);

    const day = (n) => tpe(Date.now() + n * 864e5).slice(0, 10);
    const sky = (page) => page.evaluate(() => ({ rows: [...document.querySelectorAll('#tripSky li')].map((e) => ({ t: e.innerText.replace(/\s+/g, ' '), rough: e.classList.contains('rough') })), days: [...document.querySelectorAll('#tripDays button')].map((b) => b.innerText.replace(/\s+/g, ' ')), on: [...document.querySelectorAll('#tripDays button')].findIndex((b) => b.getAttribute('aria-pressed') === 'true'), depart: document.getElementById('tripDepart').value }));
    const at = (time) => waitFor(page, (t) => document.querySelector('#tripSky li:last-child time')?.textContent === t, time);
    await page.fill('#tripDepart', `${day(1)}T08:00`);
    await at('12:30');
    const t = await sky(page);
    ok('13 明早八點出發：抵達時間含中途停留，取該時段預報', /^08:00 日月潭 出發 · 晴 · 風 1 級 18°C 降雨 10%$/.test(t.rows[0].t) && /^09:30 合歡山武嶺 抵達 · 多雲 · 風 1 級 · 全日預報 3–9°C 降雨 20%$/.test(t.rows[1].t) && /^12:30 太魯閣峽谷 抵達 · 短暫陣雨或雷雨 · 風 3 級 17°C 降雨 80%$/.test(t.rows[2].t), JSON.stringify(t.rows));
    ok('13 只標出天氣差的站；七天比較取沿途最差', t.rows.map((r) => r.rough).join() === 'false,false,true' && t.days.length === 7 && t.on === 1 && /80%$/.test(t.days[1]) && /—$/.test(t.days[5]), JSON.stringify(t.days));
    await page.selectOption('#tripStay', '120');
    await at('13:30');
    ok('13 改停留時間：後面各站順延', true);
    await page.click('#tripDays button:nth-child(6)');
    await waitFor(page, () => document.querySelectorAll('#tripDays button')[5]?.getAttribute('aria-pressed') === 'true');
    const l = await sky(page);
    ok('14 點第六天：同一時刻出發，改用一週預報，焦點留在按鈕', l.depart === `${day(5)}T08:00` && /12–22°C 降雨 —$/.test(l.rows[0].t) && /半日預報/.test(l.rows[0].t) && await page.evaluate(() => document.activeElement === document.querySelectorAll('#tripDays button')[5]), JSON.stringify(l));
    if (OUT) { await page.evaluate(() => document.getElementById('tripWx').scrollIntoView()); await page.screenshot({ path: `${OUT}/weather-trip.png` }); }
    ok('11–14 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });

  // 15–16. 預報圖：選日子、看圖示、點地點。樣本只有四個縣市，其餘導覽點讀不到就略過
  part('15–16', async () => {
    const { ctx, page, errors } = await open(browser, '#cam=121.1,23.9,8.6,0,30&wx=days');
    await waitFor(page, () => [7, 8].includes(document.querySelectorAll('#wxDays button').length)); // 晚上六點後跨八個日期
    const data = () => page.evaluate(() => ({ on: [...document.querySelectorAll('#wxDays button')].findIndex((b) => b.getAttribute('aria-pressed') === 'true'), days: [...document.querySelectorAll('#wxDays button')].map((b) => b.getAttribute('aria-label')), text: document.getElementById('wxText').innerText.replace(/\s+/g, ' '), bar: document.getElementById('wxBar').offsetHeight }));
    const a = await data(), tomorrow = tpe(Date.now() + 864e5); // 半夜到清晨換報前，第一顆是昨天夜間
    ok('15 預報圖：七天可選，預設明天，說明列有各種天氣的處數與高低溫', a.days[a.on].startsWith(`${+tomorrow.slice(5, 7)}/${+tomorrow.slice(8, 10)} `) && a.bar === 0 && /晴或多雲 \d+ 處、陰或有霧 \d+ 處、有雨雪 \d+ 處/.test(a.text) && /1[67] 個縣市暫時讀不到/.test(a.text) && /最低 −4°C 雪山主峰/.test(a.text) && a.days.every((d) => /\d+ 處晴或多雲$/.test(d)), JSON.stringify(a));
    await waitFor(page, () => window.__tw3d.map.getLayer('wx-days') && window.__tw3d.map.queryRenderedFeatures({ layers: ['wx-days'] }).length > 2);
    const shown = await page.evaluate(() => window.__tw3d.map.queryRenderedFeatures({ layers: ['wx-days'] }).map((f) => `${f.properties.kind}|${f.properties.l.replace('\n', ' ')}`));
    ok('15 圖示與氣溫畫在地點上；測站圖層不畫預報點', shown.includes('cloud|日月潭 12–22°C') && shown.includes('part|阿里山雲海 5–13°C') && await page.evaluate(() => !window.__tw3d.map.queryRenderedFeatures({ layers: ['wx-dot', 'wx-label'] }).length), shown.slice(0, 6).join('、'));
    await page.click('#wxDays button:nth-child(5)');
    const b = await data();
    ok('15 換一天：說明跟著換，焦點留在按鈕', b.on === 4 && b.text !== a.text && await page.evaluate(() => document.activeElement === document.querySelectorAll('#wxDays button')[4]), b.text);
    await page.evaluate(() => { window.__tw3d.map.jumpTo({ center: [120.936, 23.857], zoom: 11, pitch: 0 }); });
    // 鏡頭剛跳完時圖示的命中範圍還在舊位置，等到點得到才點
    const at = await (await waitFor(page, () => {
      const { map, SPOTS } = window.__tw3d, s = SPOTS.find((x) => x.short === '日月潭'), q = map.project([s.lon, s.lat]);
      return !map.isMoving() && map.queryRenderedFeatures([q.x, q.y - 22], { layers: ['wx-days'] }).length > 0 && [q.x, q.y - 22];
    })).jsonValue();
    await page.mouse.click(at[0], at[1]);
    const w = await week(page);
    ok('16 點導覽點圖示：開介紹卡並展開一週預報', await page.evaluate(() => document.getElementById('cardTitle').textContent.includes('日月潭') && document.getElementById('cardWeek').open) && [7, 8].includes(w.days.length), `${w.sum}｜${w.days.length} 列`); // 署方一週檔晚上六點後從當晚起算，跨八個日期
    await page.click('#cardClose');
    await page.evaluate(() => document.querySelector('#wxSeg [data-wx=temp]').click());
    await settled(page);
    const t = await wx(page);
    ok('16 切回氣溫：日期列收起，圖層換回測站', t.stations && await page.evaluate(() => document.getElementById('wxDays').offsetHeight === 0 && document.getElementById('wxBar').offsetHeight > 0 && window.__tw3d.map.getLayoutProperty('wx-days', 'visibility') === 'none'), t.text);
    ok('15–16 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });

  // 17–18. 開場與手機抽屜
  part('17–18', async () => {
    const { ctx, page, errors } = await open(browser, '', { mobile: true });
    await waitFor(page, () => document.getElementById('veil').classList.contains('out'));
    ok('17 開場：不等全部圖磚到齊就揭幕進場', await page.evaluate(() => window.__tw3d.map.isMoving() || window.__tw3d.map.getZoom() > 6));
    await waitFor(page, () => !window.__tw3d.map.isMoving() && Math.abs(window.__tw3d.map.getZoom() - 6.45) < 0.05);
    // 真正的觸控滑動只有 Chromium 做得到；WebKit、Firefox 改用滑鼠拖曳，頁面收到的是同一組 pointer 事件。滑鼠不像手指會一直算在原本的元素上，第一步要小
    const cd = browser.browserType().name() === 'chromium' && await ctx.newCDPSession(page);
    const touch = cd ? (type, x, y) => cd.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
      : async (type, x, y) => { await page.mouse.move(x, y); if (type === 'touchStart') await page.mouse.down(); if (type === 'touchEnd') await page.mouse.up(); };
    // 等抽屜的收合動畫跑完再量位置
    const still = async () => { await page.waitForTimeout(100); await waitFor(page, () => document.getElementById('panel').getAnimations().length === 0); };
    const drag = async (x, y0, y1) => { await touch('touchStart', x, y0); if (!cd) await touch('touchMove', x, y0 + Math.sign(y1 - y0) * 10); for (let i = 1; i <= 6; i++) { await touch('touchMove', x, y0 + ((y1 - y0) * i) / 6); await page.waitForTimeout(30); } await touch('touchEnd', x, y1); await still(); };
    const st = () => page.evaluate(() => { const r = document.getElementById('panel').getBoundingClientRect(); return { open: document.body.classList.contains('sheet-open'), top: Math.round(r.top), inline: document.getElementById('panel').style.transform, tab: document.querySelector('.tabs [aria-selected=true]').textContent, y: Math.round(window.__tw3d.map.project([120.96, 23.6]).y) }; });
    const s0 = await st();
    await drag(120, 822, 420);
    await waitFor(page, () => !window.__tw3d.map.isMoving());
    const s1 = await st();
    ok('18 從分頁列往上滑：抽屜打開、不切換分頁，台灣移到抽屜上方', !s0.open && s1.open && s1.inline === '' && s1.tab === s0.tab && s1.y < s1.top && s0.y > s1.top, JSON.stringify([s0, s1]));
    await drag(195, s1.top + 12, 760);
    await waitFor(page, () => !window.__tw3d.map.isMoving());
    const s2 = await st();
    ok('18 從把手往下滑：抽屜收起，地圖回到原位', !s2.open && s2.top === s0.top && Math.abs(s2.y - s0.y) < 4, JSON.stringify(s2));
    await page.waitForTimeout(700); // 快速滑動後立刻點，Chromium 會當成停住慣性、不送出 click
    // 2.32.0 時偶發失敗一次，重做七十多次未重現；留下事件，再發生時看得出是沒收到點擊還是又被關上
    await page.evaluate(() => { window.__ev = []; for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'click']) document.addEventListener(t, (e) => window.__ev.push(`${t}@${e.target.id || e.target.tagName}`), true); });
    await page.tap('#sheetHandle');
    await still();
    ok('18 點把手仍可開合', (await st()).open, await page.evaluate(() => window.__ev.join(' ')));
    ok('17–18 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });

  // 19. 日出圖：樣本有預報的只有四個縣市與兩個登山預報點，其餘略過並註明
  part('19', async () => {
    const { ctx, page, errors } = await open(browser, '#cam=121.1,23.9,8.6,0,30&wx=dawn');
    await waitFor(page, () => document.querySelectorAll('#wxDays button').length >= 3);
    const pick = () => page.evaluate(() => ({ on: [...document.querySelectorAll('#wxDays button')].findIndex((b) => b.getAttribute('aria-pressed') === 'true'), n: document.querySelectorAll('#wxDays button').length, text: document.getElementById('wxText').innerText.replace(/\s+/g, ' '),
      shown: !!document.getElementById('wxPick').offsetHeight, side: document.getElementById('wxPick').classList.contains('side'), list: Object.fromEntries([...document.querySelectorAll('#wxPickList button')].map((b) => [b.dataset.spot, b.querySelector('i b').textContent])), seg: document.querySelector('#wxSeg [aria-checked=true]').dataset.wx }));
    const a = await pick();
    ok('19 日出圖：預設最近一個早晨，說明列有日出時刻、處數與讀不到的縣市', a.seg === 'dawn' && a.on === 0 && a.n >= 3 && a.n <= 5 && /週. 日出 0\d:\d\d–0\d:\d\d/.test(a.text) && /導覽點 \d+ 處、山頂 [12] 處/.test(a.text) && /臺北市.*暫時讀不到/.test(a.text), JSON.stringify([a.on, a.n, a.text]));
    // 名單的時刻與判定要和介紹卡同一套算法；太魯閣有雨，不列入
    const want = await page.evaluate(async () => {
      const T = window.__tw3d, hm = (d) => new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Math.round(d / 60000) * 60000), out = {};
      for (const id of ['yushan', 'sunmoonlake', 'alishan_clouds']) { const s = T.SPOTS.find((x) => x.id === id), l = await T.dawnLight(s.lat, s.lon, s.elev, new Date(), 60); out[id] = l.date ? hm(l.delayMin < 3 ? l.sea.date : l.date) : undefined; }
      return out;
    });
    const near = (x, y) => x === y || (x && y && Math.abs(x.slice(0, 2) * 60 + +x.slice(3) - y.slice(0, 2) * 60 - y.slice(3)) <= 1);
    ok('19 名單：放晴又見得到太陽的才列，時刻與介紹卡同一套算法', a.shown && a.side && !!want.yushan && Object.keys(want).every((k) => near(a.list[k], want[k])) && !a.list.taroko_gorge, JSON.stringify([a.list, want]));
    await waitFor(page, () => window.__tw3d.map.getLayer('wx-days') && window.__tw3d.map.queryRenderedFeatures({ layers: ['wx-days'] }).length > 2);
    const marks = await page.evaluate(() => Object.fromEntries((window.__tw3d.map.getSource('wx')._data?.geojson ?? window.__tw3d.map.getSource('wx').serialize().data).features.map((f) => [f.properties.l.split('\n')[0], f.properties])));
    ok('19 地圖：適合的標金色，下雨或被擋住的照畫但變淡', marks['玉山主峰']?.hue && /^玉山主峰\n0\d:\d\d (日出|見光)$/.test(marks['玉山主峰'].l) && marks['太魯閣峽谷']?.dim === 1 && marks['太魯閣峽谷'].kind === 'storm' && marks['雪山東峰']?.hue, JSON.stringify([marks['玉山主峰'], marks['太魯閣峽谷']]));
    await page.click('#wxDays button:nth-child(2)');
    const b = await pick();
    const date = (t) => t.match(/^\d+\/\d+/)?.[0];
    await page.click('#wxPickList button[data-spot=yushan]');
    const c = await dawn(page);
    ok('19 選第二天再點名單：開介紹卡，寫的是選的那天；名單讓給卡片，焦點跟過去', b.on === 1 && date(b.text) !== date(a.text) && date(c) === date(b.text) && await page.evaluate(() => !document.getElementById('card').hidden && !document.getElementById('wxPick').offsetHeight && document.activeElement.id === 'cardClose'), JSON.stringify([b.text, c]));
    await page.click('#wxDays button:nth-child(3)');
    const third = date((await pick()).text);
    await waitFor(page, (d) => document.getElementById('cardDawn').innerText.startsWith(d), third);
    ok('19 卡片開著時換一天：卡片的日出時段跟著換', third !== date(b.text), third);
    await page.click('#cardClose');
    ok('19 關掉卡片：名單回來', (await pick()).shown);
    if (OUT) await page.screenshot({ path: `${OUT}/weather-dawn.png` });
    await page.evaluate(() => document.querySelector('#wxSeg [data-wx=days]').click());
    await waitFor(page, () => [7, 8].includes(document.querySelectorAll('#wxDays button').length)); // 晚上六點後跨八個日期
    ok('19 換到預報：名單收起，圖示不再變淡', await page.evaluate(() => !document.getElementById('wxPick').offsetHeight && !(window.__tw3d.map.getSource('wx')._data?.geojson ?? window.__tw3d.map.getSource('wx').serialize().data).features.some((f) => f.properties.dim || f.properties.hue)));
    ok('19 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });

  // 21. 日落圖：與日出圖同一套，方向相反；太陽落入海面的另外標示
  part('21', async () => {
    const { ctx, page, errors } = await open(browser, '#cam=120.9,23.2,8,0,30&wx=dusk');
    await waitFor(page, () => document.querySelectorAll('#wxDays button').length >= 3);
    const pick = () => page.evaluate(() => ({ seg: document.querySelector('#wxSeg [aria-checked=true]').dataset.wx, pane: document.querySelector('#wxPaneSeg [aria-checked=true]').dataset.wx, n: document.querySelectorAll('#wxDays button').length, text: document.getElementById('wxText').innerText.replace(/\s+/g, ' '),
      list: Object.fromEntries([...document.querySelectorAll('#wxPickList button')].map((b) => [b.dataset.spot, [b.querySelector('i b').textContent, b.querySelector('i small')?.textContent || '']])) }));
    const a = await pick();
    ok('21 日落圖：說明列有日落時刻、處數與落入海面的處數', a.seg === 'dusk' && a.pane === 'dusk' && a.n >= 3 && a.n <= 5 && /週. 日落 1\d:\d\d–1\d:\d\d/.test(a.text) && /日落前半小時還見得到太陽：導覽點 \d+ 處、山頂 [12] 處/.test(a.text) && /其中 \d 處太陽落入海面/.test(a.text), JSON.stringify([a.n, a.text]));
    // 第二天的名單：時刻、落海與否要和同一套算法一致；日落半小時前就隱入山後的不列
    await page.click('#wxDays button:nth-child(2)');
    const b = await pick(), day = b.text.match(/^\d+\/\d+/)[0];
    const want = await page.evaluate(async (day) => {
      const T = window.__tw3d, at = (d) => new Date(Math.round(d / 60000) * 60000 + 288e5), hm = (d) => at(d).toISOString().slice(11, 16), out = {};
      for (const id of ['yushan', 'sunmoonlake', 'eluanbi_light', 'kenting_southern_cross', 'alishan_railway']) {
        const s = T.SPOTS.find((x) => x.id === id);
        for (let k = 0; k < 3; k++) { const l = await T.duskLight(s.lat, s.lon, Math.max(0, s.elev), new Date(Date.now() + k * 864e5), 30), t = at(l.sea.date); if (`${t.getUTCMonth() + 1}/${t.getUTCDate()}` === day) out[id] = l.date ? [hm(l.delayMin < 3 ? l.sea.date : l.date), l.delayMin < 3 && l.ocean ? '落海' : ''] : null; }
      }
      return out;
    }, day);
    const near = (x, y) => (!x && !y) || (x && y && x[1] === y[1] && Math.abs(x[0].slice(0, 2) * 60 + +x[0].slice(3) - y[0].slice(0, 2) * 60 - y[0].slice(3)) <= 1);
    ok('21 名單的時刻與落海標示和介紹卡同一套算法；早就隱入山後的不列', !!want.yushan && want.kenting_southern_cross && want.alishan_railway === null && Object.keys(want).length === 5 && Object.keys(want).every((k) => near(b.list[k], want[k])), JSON.stringify([b.list, want]));
    // 冬半年龍磐公園的日落方位是海；日期固定，不隨執行當天改變
    const fixed = await page.evaluate(async () => { const T = window.__tw3d, f = (id, iso) => { const s = T.SPOTS.find((x) => x.id === id); return T.duskLight(s.lat, s.lon, Math.max(0, s.elev), new Date(iso), 90).then((l) => [l.delayMin, l.ocean, new Date(+l.sea.date + 288e5).toISOString().slice(11, 16)]); };
      return { sea: await f('kenting_southern_cross', '2026-12-24T00:00:00Z'), kl: await f('kl_island', '2026-12-24T00:00:00Z'), taipei: new Date(+T.nextSunset(25.04, 121.56, 0, new Date('2027-06-21T00:00:00Z')).date + 288e5).toISOString().slice(11, 19) }; });
    ok('21 固定日期：龍磐公園冬至落海；和平島不受地形壞值影響；臺北 2027 夏至日落與氣象署時刻表（18:47）相差不到 1 分', fixed.sea[0] <= 2 && fixed.sea[1] && Math.abs(fixed.kl[0] - 11) <= 2 && fixed.taipei > '18:46:00' && fixed.taipei < '18:48:00', JSON.stringify(fixed));
    await page.click('#wxPickList button[data-spot=yushan]');
    const c = await dusk(page);
    ok('21 點名單開介紹卡：寫的是選的那天，日落排在日出前面', c.startsWith(day) && /日落 1\d:\d\d/.test(c) && await page.evaluate(() => document.getElementById('cardDusk').nextElementSibling.id === 'cardDawn'), c);
    await page.click('#wxDays button:nth-child(3)');
    await waitFor(page, (d) => !document.getElementById('cardDusk').innerText.startsWith(d), day);
    await page.click('#cardClose');
    if (OUT) await page.screenshot({ path: `${OUT}/weather-dusk.png` });
    await page.click('#wxSeg [data-wx=dawn]');
    await waitFor(page, () => document.querySelectorAll('#wxDays button').length >= 3 && / 日出 /.test(document.getElementById('wxText').innerText));
    ok('21 換到日出：名單與說明換成早晨', Object.values((await pick()).list).every(([t]) => +t.slice(0, 2) < 9));
    ok('21 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  });

  // 22. 窄面板與小手機：兩組天氣分頁都放得下，不折行、不裁切
  part('22', async () => {
    const out = [];
    for (const [w, h, mobile] of [[1024, 768], [360, 740, true], [320, 640, true]]) {
      const { ctx, page } = await open(browser, '#cam=121,23.7,7,0,0&wx=dusk', { viewport: { width: w, height: h }, mobile });
      await page.click('.tabs [role=tab]:last-child');
      for (const id of ['wxSeg', 'wxPaneSeg']) {
        if (mobile && id === 'wxSeg') await page.evaluate(() => { if (document.body.classList.contains('sheet-open')) document.getElementById('sheetHandle').click(); });
        if (mobile && id === 'wxPaneSeg') await page.evaluate(() => { if (!document.body.classList.contains('sheet-open')) document.getElementById('sheetHandle').click(); });
        out.push([w, id, ...await page.evaluate((i) => { const e = document.getElementById(i); return [e.scrollWidth - e.clientWidth, Math.max(...[...e.children].map((b) => b.offsetHeight)), [...e.children].filter((b) => b.scrollWidth > b.clientWidth + 1).length]; }, id)]);
      }
      await ctx.close();
    }
    ok('22 窄畫面的天氣分頁不折行、不裁切', out.every(([, , over, tall, clip]) => over <= 0 && tall > 0 && tall <= 46 && clip === 0), JSON.stringify(out));
  });

  // 23. 觀星圖：天黑、月亮、光害與天氣一起看；光害底圖讀不到時說明清楚、可重試
  part('23', async () => {
    const { ctx, page, errors } = await open(browser, '#cam=120.95,23.6,8.6,0,0&wx=star');
    await waitFor(page, () => document.querySelectorAll('#wxDays button').length >= 3);
    const pick = () => page.evaluate(() => ({ seg: document.querySelector('#wxSeg [aria-checked=true]').dataset.wx, pane: document.querySelector('#wxPaneSeg [aria-checked=true]').dataset.wx, text: document.getElementById('wxText').innerText.replace(/\s+/g, ' '),
      days: [...document.querySelectorAll('#wxDays button')].map((b) => [+b.dataset.day, b.getAttribute('aria-pressed') === 'true', !!b.querySelector('svg.moon'), b.getAttribute('aria-label')]), list: Object.fromEntries([...document.querySelectorAll('#wxPickList button')].map((b) => [b.dataset.spot, b.querySelector('i b').textContent])) }));
    const a = await pick();
    ok('23 觀星圖：預設今晚，說明列有天黑時段、月亮與處數，日期列附月相', a.seg === 'star' && a.pane === 'star' && a.days.length <= 5 && a.days[0][1] && a.days.every((d) => d[2] && /月亮 \d+%$/.test(d[3])) && /晚上 天黑 (1|2)\d:\d\d–0\d:\d\d 月亮 \d+%，.*月光/.test(a.text) && /放晴又少光害：導覽點 \d+ 處、山頂 [12] 處/.test(a.text), JSON.stringify([a.days, a.text]));
    await page.click('#wxDays button:nth-child(2)');
    const b = await pick(), day = b.days[1][0];
    // 時段取第二晚，不受執行時刻影響；日月潭天氣好但光害中等，太魯閣有雷雨，都不列
    const calc = await page.evaluate(async (day) => {
      const T = window.__tw3d, m = await import(new URL(`即時天氣.js?v=${document.querySelector('meta[name=app-version]').content}`, document.baseURI).href);
      const hm = (s) => new Date(Math.round(s / 60) * 60000 + 288e5).toISOString().slice(11, 16), span = (x) => x && x.map(hm).join('–'), word = (id) => { const s = T.SPOTS.find((x) => x.id === id); return m.readingAt(s.lon, s.lat, 0); };
      const night = (iso) => { const n = m.nightOf(Date.parse(iso) / 864e5, 23.7, 121); return { win: span(n.win), whole: span(n.win) === span(n.dark), moon: n.moon, lit: n.lit, milky: span(n.milky) }; };
      return { want: Object.fromEntries(['yushan', 'alishan_clouds'].map((id) => { const s = T.SPOTS.find((x) => x.id === id); return [id, span(m.nightOf(day, s.lat, s.lon).win)]; })), words: [m.readingAt(121.565, 25.034, 0), word('sunmoonlake'), word('yushan'), m.readingAt(121.55, 22.05, 0)],
        rise: night('2027-01-02'), set: night('2027-01-14'), full: night('2027-06-19'), dark: night('2027-05-06') };
    }, day);
    ok('23 名單：放晴又少光害的才列，時段是天黑後沒有月光的時間', calc.want.yushan === b.list.yushan && calc.want.alishan_clouds === b.list.alishan_clouds && !b.list.sunmoonlake && !b.list.taroko_gorge, JSON.stringify([b.list, calc.want]));
    ok('23 光害等級：臺北、日月潭、玉山、蘭嶼由重到輕', calc.words.join() === '光害重，看不到銀河,光害中等，銀河偏淡,光害少,光害很少', calc.words.join('｜'));
    const near = (t, want) => Math.abs(t.slice(0, 2) * 60 + +t.slice(3) - want.slice(0, 2) * 60 - want.slice(3)) <= 3, [riseA, riseB] = calc.rise.win.split('–'), [setA, setB] = calc.set.win.split('–');
    ok('23 固定日期：月出 02:39、月落 23:02 與氣象署南投縣時刻表相差 3 分內', near(riseB, '02:39') && riseA < '19:00' && near(setA, '23:02') && setB > '05:00' && !calc.rise.moon && !calc.set.moon, JSON.stringify([calc.rise, calc.set]));
    ok('23 固定日期：滿月整夜有月光；新月整夜可看，附銀河中心時段', calc.full.moon && calc.full.lit > 0.97 && !calc.full.milky && !calc.dark.moon && calc.dark.whole && calc.dark.lit < 0.02 && near(calc.dark.milky.split('–')[0], '22:34'), JSON.stringify([calc.full, calc.dark]));
    await waitFor(page, () => window.__tw3d.map.getLayer('wx-days') && window.__tw3d.map.isSourceLoaded('wx-sky'));
    const sky = await page.evaluate(() => { const { map } = window.__tw3d, ids = map.getLayersOrder(); return { on: map.getLayoutProperty('wx-sky', 'visibility'), under: ids.indexOf('wx-sky') > ids.indexOf('sat') && ids.indexOf('wx-sky') < ids.indexOf('shade'), credit: document.querySelector('.maplibregl-ctrl-attrib-inner').textContent.includes('夜間燈光 VIIRS'),
      marks: Object.fromEntries((map.getSource('wx')._data?.geojson ?? map.getSource('wx').serialize().data).features.map((f) => [f.properties.l.split('\n')[0], f.properties])) }; });
    ok('23 地圖：光害底色在暈渲之下並註明來源，適合的標亮，光害多或有雨的變淡', sky.on === 'visible' && sky.under && sky.credit && sky.marks['玉山主峰']?.hue && sky.marks['玉山主峰'].kind === 'star' && sky.marks['日月潭']?.dim === 1 && /光害中等$/.test(sky.marks['日月潭'].l) && sky.marks['太魯閣峽谷']?.kind === 'storm', JSON.stringify([sky.on, sky.under, sky.credit, sky.marks['玉山主峰'], sky.marks['日月潭'], sky.marks['太魯閣峽谷']]));
    if (OUT) await page.screenshot({ path: `${OUT}/weather-star.png` });
    await page.mouse.click(...await blank(page));
    await waitFor(page, () => /光害/.test(document.querySelector('.maplibregl-popup-content')?.innerText));
    const spot = await page.evaluate(() => [document.querySelector('.maplibregl-popup-content').innerText, document.getElementById('hudPos').textContent]);
    ok('23 點空白處與游標讀數：海拔與光害等級', /海拔 [\d,]+ m\n光害/.test(spot[0]) && / · 光害/.test(spot[1]), spot.join('｜').replace(/\n/g, '／'));
    const star = () => line(page, 'cardStar'), order = () => page.evaluate(() => [...document.querySelectorAll('.card-dawn')].map((e) => e.id).join());
    await page.click('#wxPickList button[data-spot=yushan]');
    const c = await star(), date = b.text.match(/^\d+\/\d+/)[0];
    ok('23 點名單開介紹卡：寫的是選的那晚，觀星排最前面', c.startsWith(date) && c.includes(`觀星 ${calc.want.yushan}`) && /光害少 晴 −?\d+.*降雨 10%/.test(c) && await order() === 'cardStar,cardDawn,cardDusk,cardSea', c);
    await page.click('#wxDays button:nth-child(3)');
    await waitFor(page, (d) => !document.getElementById('cardStar').innerText.startsWith(d), date);
    await page.click('#cardClose');
    await page.click('#wxSeg [data-wx=temp]');
    await waitFor(page, () => /底色由/.test(document.getElementById('wxText').innerText) && !document.querySelector('.maplibregl-ctrl-attrib-inner').textContent.includes('夜間燈光'));
    ok('23 換到氣溫：光害底色、來源與名單收起', await page.evaluate(() => window.__tw3d.map.getLayoutProperty('wx-sky', 'visibility') === 'none' && !document.getElementById('wxPick').offsetHeight));
    await go(page, '玉山主峰');
    const plain = await star();
    ok('23 沒開觀星圖：光害少的地方照寫，排在日出、日落之後', /觀星 \d\d:\d\d–\d\d:\d\d/.test(plain) && await order() === 'cardDawn,cardDusk,cardStar,cardSea', plain);
    await go(page, '日月潭');
    await dusk(page);
    ok('23 沒開觀星圖：光害中等以上的地方不寫', await page.evaluate(() => document.getElementById('cardTitle').textContent.includes('日月潭') && document.getElementById('cardStar').hidden));
    ok('23 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();

    const phone = await open(browser, '#cam=121,23.7,7,0,0', { mobile: true, viewport: { width: 360, height: 740 } }), p = phone.page;
    await p.route('**/sky.png*', (r) => r.fulfill({ status: 404, body: '' }));
    await p.evaluate(() => document.querySelector('#wxSeg [data-wx=star]').click());
    await waitFor(p, () => document.getElementById('wxRetry'));
    const fail = await p.evaluate(() => document.getElementById('wxText').innerText);
    await p.unroute('**/sky.png*');
    await p.tap('#wxRetry');
    await waitFor(p, () => document.querySelectorAll('#wxPickList button').length);
    ok('23 光害底圖讀不到：寫明是光害資料，重試後恢復', /光害資料暫時讀不到/.test(fail), fail);
    const legend = await p.evaluate(() => { const r = [...document.querySelectorAll('#wxBar span')].map((e) => e.getBoundingClientRect()); return { tall: Math.max(...r.map((x) => x.height)), gap: Math.min(...r.slice(1).map((x, i) => x.left - r[i].right)), over: document.documentElement.scrollWidth - innerWidth, unit: document.querySelector('#wxBar em').getBoundingClientRect().left - r.at(-1).right }; });
    ok('23 手機：圖例不折行、不重疊，不撐寬畫面', legend.tall <= 16 && legend.gap > 0 && legend.over <= 0, JSON.stringify(legend));
    ok('23 手機無 JS 錯誤', phone.errors.length === 0, phone.errors.slice(0, 3).join(' | '));
    await phone.ctx.close();
  });

  // 24. 海況圖：浪高、乾滿潮、長浪與潮位曲線；潮汐讀不到時照畫浪高，浪高讀不到時可重試
  part('24', async () => {
    const { ctx, page, errors, hits, net } = await open(browser, '#cam=120.8,23.2,7.4,0,0&wx=sea');
    await waitFor(page, () => document.querySelectorAll('#wxDays button').length >= 3);
    const pick = () => page.evaluate(() => { const t = (e) => e?.innerText.replace(/\s+/g, ' ') ?? ''; return { seg: document.querySelector('#wxSeg [aria-checked=true]').dataset.wx, pane: document.querySelector('#wxPaneSeg [aria-checked=true]').dataset.wx, text: t(document.getElementById('wxText')), pop: t(document.querySelector('.maplibregl-popup-content')), chart: document.querySelector('.maplibregl-popup-content svg.sea-chart')?.getAttribute('aria-label') ?? '',
      days: [...document.querySelectorAll('#wxDays button')].map((b) => [+b.dataset.day, b.getAttribute('aria-pressed') === 'true', b.querySelector('small').textContent]), list: [...document.querySelectorAll('#wxPickList button')].map((b) => [b.textContent.replace(/\s+/g, ' ').trim(), b.dataset.spot ?? '']) }; });
    const today = Math.floor((Date.now() + TPE) / 864e5), tomorrow = async () => page.click(`#wxDays button[data-day="${today + 1}"]`);
    await tomorrow();
    const a = await pick(), date = a.text.match(/^\d+\/\d+/)[0], calm = a.list.filter(([t]) => +t.match(/([\d.]+) m$/)[1] < 1.5).length;
    ok('24 海況圖：說明列有浪小的處數、最大浪、潮差、長浪與浮標警戒', a.seg === 'sea' && a.pane === 'sea' && a.days.length <= 4 && a.text.includes(`浪高不到 1.5 m 的海邊地點 ${calm} 處，共 ${a.list.length} 處`) && a.days.find((d) => d[1])[2] === `${calm} 處` && /浪最大 2\.4 m /.test(a.text) && /潮差最大 5\.2 m/.test(a.text) && /有長浪 \d 處/.test(a.text) && /長浪監測（\d\d:\d\d 前）：蘇澳浮標 長浪警戒 2\.1 m/.test(a.text) && !/花蓮浮標|故障浮標/.test(a.text), JSON.stringify([a.days, a.text]));
    const names = a.list.map(([t]) => t.replace(/ ?(乾潮|[\d.]+ m).*$/, '')), of = (n) => a.list.find(([t]) => t.startsWith(n))?.[0];
    ok('24 名單：導覽點與海水浴場、衝浪點、潛點，同名同地併成一處，不含漁港與商港', of('南灣') === '南灣 乾潮 10:000.5 m' && names.filter((n) => n === '小灣').length === 1 && a.list.some(([, id]) => id === 'gaomei_wind') && names.includes('風吹砂') && !names.some((n) => /梧棲|臺中港/.test(n)), JSON.stringify(a.list));
    const marks = await page.evaluate(() => { const { map } = window.__tw3d; return { all: map.getLayoutProperty('wx-wind', 'icon-allow-overlap'), list: Object.fromEntries((map.getSource('wx')._data?.geojson ?? map.getSource('wx').serialize().data).features.map((f) => [f.properties.l.split('\n')[0], f.properties])) }; }), m = marks.list;
    ok('24 地圖：箭頭指向浪前進的方向，顏色依浪高；只有潮汐的鄉鎮畫圓點；署方錯字改正', marks.all && m['南灣']?.rot === 270 && m['大安']?.rot === 180 && m['大安'].c !== m['南灣'].c && m['南灣'].l === '南灣\n0.5 m · 乾潮 10:00' && m['梧棲漁港'] && m['臺中港北防波堤'] && m['蘭嶼鄉'] && m['蘭嶼鄉'].rot === undefined && m['蘭嶼鄉'].l === '蘭嶼鄉\n乾潮 10:00' && !m['清水區'] && !m['臺中港'], JSON.stringify([m['南灣'], m['大安'], m['蘭嶼鄉'], Object.keys(m).length]));
    await page.click('#wxPickList button:has-text("風吹砂")');
    await waitFor(page, () => document.querySelector('.maplibregl-popup-content svg.sea-chart'));
    const b = await pick();
    ok('24 點名單：彈窗寫乾滿潮、白天浪高、來向、週期與長浪提醒', b.pop.startsWith(`風吹砂 · 衝浪點 ${date}`) && /乾潮 01:00、10:00，滿潮 07:00、17:30，潮差 1\.6 m（中潮）/.test(b.pop) && /白天浪高 1\.8–2\.4 m（中浪） · 東南東來浪 · 週期 9 秒/.test(b.pop) && b.pop.includes('有長浪') && b.pop.includes('下水前看現場警示'), b.pop);
    ok('24 潮位曲線附文字說明：乾滿潮高度與每 3 小時浪高，零不帶正負號', /潮位：01:00 乾潮 −0\.8 公尺、07:00 滿潮 0\.0 公尺、10:00 乾潮 0\.0 公尺/.test(b.chart) && /17:30 \+0\.8/.test(b.pop) && !/[−+]0\.0/.test(b.pop) && /12 時 2\.4 公尺/.test(b.chart), b.chart);
    if (OUT) await page.screenshot({ path: `${OUT}/weather-sea.png` });
    await page.click(`#wxDays button[data-day="${today + 2}"]`);
    await waitFor(page, (d) => { const t = document.querySelector('.maplibregl-popup-content')?.innerText; return t && !t.includes(d); }, date);
    const c = await pick();
    ok('24 換日：彈窗留在同一處並換成那天，長浪提醒跟著消失', c.pop.startsWith('風吹砂') && /白天浪高 1\.2 m（小浪）/.test(c.pop) && !c.pop.includes('有長浪'), c.pop);
    await tomorrow();
    const sea = () => line(page, 'cardSea'), order = () => page.evaluate(() => [...document.querySelectorAll('.card-dawn')].map((e) => e.id).join());
    await page.click('#wxPickList button[data-spot=gaomei_wind]');
    const d = await sea();
    ok('24 導覽點介紹卡：寫選的那天，海況排最前面，附曲線與取用的測點，彈窗收起', d.startsWith(`${date} `) && /乾潮 04:30、17:00，滿潮 11:00、23:00，潮差 5\.2 m（大潮）/.test(d) && /白天浪高 1\.9 m（中浪）/.test(d) && /潮汐取梧棲港（1\.\d km）/.test(d) && await order() === 'cardSea,cardDawn,cardDusk,cardStar' && await page.evaluate(() => !!document.querySelector('#cardSea svg.sea-chart') && !document.querySelector('.maplibregl-popup')), d);
    const mid = await page.evaluate(async () => { const { tideAt } = await import(new URL(`即時天氣.js?v=${document.querySelector('meta[name=app-version]').content}`, document.baseURI).href), e = [[0, -300, 0], [21600, 200, 1]]; return [tideAt(e, 0).cm, tideAt(e, 7200).cm, tideAt(e, 10800).cm, tideAt(e, 10800).rising, tideAt(e, 21600)]; });
    ok('24 潮位內插：乾潮、三分之一、中點與範圍外', mid[0] === -300 && Math.abs(mid[1] + 175) < 1e-6 && Math.abs(mid[2] + 50) < 1e-6 && mid[3] === true && mid[4] === null, JSON.stringify(mid));
    await page.click('#cardClose');
    await page.click('#wxSeg [data-wx=wind]');
    await waitFor(page, () => /平均風最強/.test(document.getElementById('wxText').innerText));
    ok('24 換到風：箭頭與文字恢復原本的避讓', await page.evaluate(() => { const { map } = window.__tw3d; return map.getLayoutProperty('wx-wind', 'icon-allow-overlap') === false && map.getLayoutProperty('wx-label', 'text-offset')[1] === 0.55 && document.getElementById('wxPick').hidden; }));
    await go(page, '高美濕地');
    const plain = await sea();
    ok('24 沒開海況圖：海邊的導覽點寫一行，不畫曲線，排在最後', /乾潮 04:30、17:00/.test(plain) && await order() === 'cardDawn,cardDusk,cardStar,cardSea' && await page.evaluate(() => !document.querySelector('#cardSea svg.sea-chart')), `${await order()} ${plain}`);
    await go(page, '日月潭');
    await dusk(page);
    ok('24 不靠海的導覽點不寫海況', await page.evaluate(() => document.getElementById('cardTitle').textContent.includes('日月潭') && document.getElementById('cardSea').hidden));
    ok('24 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();

    // 服務失聯：浪高改讀署方檔案，10 MB 的潮汐檔不在瀏覽器讀
    const alone = await open(browser, '#cam=120.8,23.2,7.4,0,0&wx=sea', { net: { service: false, cwa: true } });
    await waitFor(alone.page, () => document.querySelectorAll('#wxPickList button').length);
    const half = await alone.page.evaluate(() => [document.getElementById('wxText').innerText, document.getElementById('wxPickList').innerText]);
    ok('24 服務失聯：浪高改讀署方檔案，寫明潮汐讀不到，不下載 10 MB 的潮汐檔', /潮汐暫時讀不到/.test(half[0]) && /浪最大/.test(half[0]) && /南灣/.test(half[1]) && !/乾潮/.test(half[1]) && alone.hits.cwa.includes('M-B0078-001.json') && !alone.hits.cwa.includes('F-A0021-001.json'), half[0]);
    ok('24 服務失聯時無 JS 錯誤', alone.errors.length === 0, alone.errors.slice(0, 3).join(' | '));
    await alone.ctx.close();

    const phone = await open(browser, '#cam=121,23.7,7,0,0', { mobile: true, viewport: { width: 360, height: 740 }, net: { service: true, cwa: false, waves: false } }), p = phone.page;
    await p.evaluate(() => document.querySelector('#wxSeg [data-wx=sea]').click());
    await waitFor(p, () => document.getElementById('wxRetry'));
    const fail = await p.evaluate(() => document.getElementById('wxText').innerText);
    phone.net.waves = true;
    await p.tap('#wxRetry');
    await waitFor(p, () => document.querySelectorAll('#wxPickList button').length);
    ok('24 浪高讀不到：寫明是浪高預報，重試後恢復', /浪高預報暫時讀不到/.test(fail), fail);
    await p.tap('#wxPick summary');
    await p.tap('#wxPickList button:has-text("南灣")');
    await waitFor(p, () => document.querySelector('.maplibregl-popup-content') && !window.__tw3d.map.isMoving());
    await p.waitForTimeout(600);
    const box = await p.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), q = r('.maplibregl-popup-content'), seg = document.getElementById('wxSeg'); return { top: q.top - r('#wx').bottom, foot: r('#panel').top - q.bottom, left: q.left, right: innerWidth - q.right, closed: !document.getElementById('wxPick').open, over: document.documentElement.scrollWidth - innerWidth, seg: seg.scrollWidth - seg.clientWidth }; });
    ok('24 手機點名單：名單收起，彈窗在說明列與抽屜之間、不超出畫面', box.closed && box.top >= 0 && box.foot >= 0 && box.left >= 0 && box.right >= 0 && box.over <= 0 && box.seg <= 0, JSON.stringify(box));
    if (OUT) await p.screenshot({ path: `${OUT}/weather-sea-mobile.png` });
    ok('24 手機無 JS 錯誤', phone.errors.length === 0, phone.errors.slice(0, 3).join(' | '));
    await phone.ctx.close();
  });

  // 25. 這天去哪：五張圖合成一份名單，處數與判定要和各張圖一致；一般遊客到不了的地方只在這份名單排除
  part('25', async () => {
    const CLOSED = ['feitsui_watershed', 'deji_hydro', 'lulin_observatory', 'pengjia_fishery'], MAPS = { dawn: '日出', dusk: '日落', star: '觀星', sea: '浪小' };
    const { ctx, page, errors } = await open(browser, '#cam=120.9,23.6,7.4,0,0&wx=go');
    await waitFor(page, () => document.querySelectorAll('#wxPickList button').length);
    const pick = () => page.evaluate(() => { const t = (e) => e.innerText.replace(/\s+/g, ' ').trim(); return { seg: document.querySelector('#wxSeg [aria-checked=true]').dataset.wx, pane: document.querySelector('#wxPaneSeg [aria-checked=true]').dataset.wx, text: t(document.getElementById('wxText')), foot: document.querySelector('#wxPickList > small')?.textContent ?? '',
      days: [...document.querySelectorAll('#wxDays button')].map((b) => [+b.dataset.day, b.getAttribute('aria-pressed') === 'true', b.querySelector('small').textContent]), chips: Object.fromEntries([...document.querySelectorAll('#wxText [data-go]')].map((b) => [b.dataset.go, +b.querySelector('b').textContent])),
      list: [...document.querySelectorAll('#wxPickList button[data-spot]')].map((b) => ({ id: b.dataset.spot, label: b.getAttribute('aria-label') ?? '', icons: b.querySelectorAll('i > .on').length, group: t(b.closest('section, div, li')?.querySelector('h4, h5, strong, small, b') ?? b), over: b.scrollWidth - b.clientWidth })) }; });
    const feats = () => page.evaluate(() => { const { map } = window.__tw3d; return Object.fromEntries((map.getSource('wx')._data?.geojson ?? map.getSource('wx').serialize().data).features.map((f) => [f.properties.l.split('\n')[0], f.properties])); });
    const short = await page.evaluate((ids) => Object.fromEntries(window.__tw3d.SPOTS.filter((s) => ids.includes(s.id)).map((s) => [s.id, s.short])), [...CLOSED, 'taroko_gorge', 'eluanbi_light', 'yushan']);
    const today = Math.floor((Date.now() + TPE) / 864e5), a = await pick(), items = (x) => x.label.match(/符合 (\d) 項：([^，]+)/), of = (id) => a.list.find((x) => x.id === id);
    const n = a.list.length, on = a.days.find((d) => d[1]);
    ok('25 這天去哪：預設明天，說明列、日期列與名單的處數相同', a.seg === 'go' && a.pane === 'go' && on[0] === today + 1 && a.days.length >= 3 && a.days.length <= 5 && on[2] === `${n} 處` && new RegExp(`符合 3 項以上的導覽點 ${n} 處，共 \\d+ 處`).test(a.text) && /開放時間與管制/.test(a.foot), JSON.stringify([n, a.days, a.text, a.foot]));
    ok('25 名單：每處至少三項，亮起的圖示數與文字說明相同，不溢出', n > 3 && a.list.every((x) => { const m = items(x); return m && +m[1] >= 3 && +m[1] === x.icons && m[2].split('、').length === x.icons && x.over <= 1; }), JSON.stringify(a.list));
    const marks = await feats();
    ok('25 地圖：符合的標亮並寫項數，下雨的照畫但變淡；到不了的地方不畫', marks[short.eluanbi_light]?.s === `${items(of('eluanbi_light'))[1]} 項` && !marks[short.eluanbi_light].dim && marks[short.taroko_gorge]?.dim === 1 && !of('taroko_gorge') && CLOSED.every((id) => short[id] && !marks[short[id]] && !of(id)), JSON.stringify([short, marks[short.eluanbi_light], marks[short.taroko_gorge]]));
    ok('25 沒有車路的山另成一組', await page.evaluate(() => { const l = document.getElementById('wxPickList').innerText, at = (id) => l.indexOf(document.querySelector(`#wxPickList [data-spot=${id}]`).innerText.trim().split('\n')[0]); return l.includes('登山才到得了') && at('yushan') > l.indexOf('登山才到得了') && at('eluanbi_light') < l.indexOf('登山才到得了'); }));
    if (OUT) await page.screenshot({ path: `${OUT}/weather-go.png` });

    // 換第三天，再逐一點到各張圖：日期不變，名單上的判定與處數都一致
    await page.click(`#wxDays button[data-day="${today + 2}"]`);
    await waitFor(page, (d) => document.querySelector(`#wxDays button[data-day="${d}"]`).getAttribute('aria-pressed') === 'true', today + 2);
    const b = await pick(), bad = [];
    for (const [k, name] of Object.entries(MAPS)) {
      if (!(k in b.chips)) { bad.push(`${k} 沒有處數`); continue; }
      await page.click(`#wxText [data-go=${k}]`);
      await waitFor(page, (m) => document.querySelector('#wxSeg [aria-checked=true]').dataset.wx === m && document.querySelector('#wxDays [aria-pressed=true]') && /^\d+\/\d+/.test(document.getElementById('wxText').innerText) && !document.querySelector('#wxText [data-go]'), k);
      const m = await page.evaluate(() => ({ day: +document.querySelector('#wxDays [aria-pressed=true]').dataset.day, focus: document.activeElement.dataset.wx, ids: [...document.querySelectorAll('#wxPickList button[data-spot]')].filter((b) => !/([\d.]+) m$/.test(b.textContent.trim()) || +b.textContent.trim().match(/([\d.]+) m$/)[1] < 1.5).map((b) => b.dataset.spot).filter(Boolean) }));
      const ids = new Set(m.ids.filter((id) => !CLOSED.includes(id)));
      if (m.day !== today + 2 || m.focus !== k) bad.push(`${k} 日期或焦點`);
      if (ids.size !== b.chips[k]) bad.push(`${k} 處數 ${ids.size}/${b.chips[k]}`);
      for (const x of b.list) if (items(x)[2].split('、').includes(name) !== ids.has(x.id)) bad.push(`${k} ${x.id}`);
      await page.click('#wxSeg [data-wx=go]');
      await waitFor(page, () => document.querySelector('#wxText [data-go]') && document.querySelectorAll('#wxPickList button').length);
    }
    ok('25 與日出、日落、觀星、海況圖一致：同一天、同樣的處數與地點', bad.length === 0, JSON.stringify([bad, b.chips]));
    ok('25 其他圖照舊顯示到不了的地方', await page.evaluate(async (names) => { document.querySelector('#wxSeg [data-wx=days]').click(); const { map } = window.__tw3d, t = Date.now(); while (Date.now() - t < 20000) { const l = (map.getSource('wx')._data?.geojson ?? map.getSource('wx').serialize().data).features?.map((f) => f.properties.l.split('\n')[0]) ?? []; if (names.some((x) => l.includes(x))) return true; await new Promise((r) => setTimeout(r, 200)); } return false; }, CLOSED.map((id) => short[id])));
    await page.click('#wxSeg [data-wx=go]');
    await waitFor(page, () => document.querySelector('#wxText [data-go]') && document.querySelector('#wxPickList button[data-spot=eluanbi_light]'));
    const date = (await pick()).text.match(/^\d+\/\d+/)[0], lines = () => page.evaluate(() => ['cardDawn', 'cardDusk', 'cardStar', 'cardSea'].map((i) => (document.getElementById(i).hidden ? '' : document.getElementById(i).innerText.match(/^\d+\/\d+/)?.[0] ?? '?')));
    await page.click('#wxPickList button[data-spot=eluanbi_light]');
    const same = (d) => waitFor(page, (x) => ['cardDawn', 'cardDusk', 'cardStar', 'cardSea'].every((i) => !document.getElementById(i).hidden && document.getElementById(i).innerText.startsWith(x)), d).then(() => true, () => false);
    const first = await same(date);
    await page.click(`#wxDays button[data-day="${today + 1}"]`);
    const next = await page.evaluate(() => document.getElementById('wxText').innerText.match(/^\d+\/\d+/)[0]);
    ok('25 介紹卡：日出、日落、觀星、海況都寫選的那天，換日跟著換', first && next !== date && await same(next), JSON.stringify([date, next, await lines()]));
    const season = await page.evaluate(async () => { const { inSeason } = await import(new URL(`即時天氣.js?v=${document.querySelector('meta[name=app-version]').content}`, document.baseURI).href); return ['2027-02-28', '2027-03-01', '2027-11-30', '2027-12-01'].map((d) => inSeason({ id: 'guishan_milky' }, Date.parse(d) / 864e5)); });
    ok('25 龜山島只在 3 月到 11 月列入', season.join() === 'false,true,true,false', season.join());
    await page.evaluate(() => { window.__copied = ''; document.getElementById('tShare').click(); });
    await waitFor(page, () => window.__copied);
    ok('25 可分享：網址帶 wx=go', /[#&]wx=go\b/.test(await page.evaluate(() => window.__copied)), await page.evaluate(() => window.__copied));
    ok('25 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();

    // 小手機；浪高讀不到時其餘四項照樣合併
    const phone = await open(browser, '#cam=121,23.7,7,0,0&wx=go', { mobile: true, viewport: { width: 320, height: 640 }, net: { service: true, cwa: false, waves: false } }), p = phone.page;
    await waitFor(p, () => document.querySelectorAll('#wxPickList button').length);
    const part4 = await p.evaluate(() => [document.getElementById('wxText').innerText.replace(/\s+/g, ' '), !!document.querySelector('#wxText [data-go=sea]')]);
    ok('25 浪高讀不到：說明列寫明，其餘四項照列', /浪高.*暫時讀不到/.test(part4[0]) && !part4[1], part4[0]);
    await p.tap('#wxPick summary');
    const box = await p.evaluate(async () => { const r = (e) => e.getBoundingClientRect(), wx = document.getElementById('wx'), last = [...document.querySelectorAll('#wxPickList button')].at(-1), x = r(document.getElementById('wxClose')); last.scrollIntoView({ block: 'nearest' }); await new Promise((f) => setTimeout(f, 300)); const l = r(last), w = r(wx);
      return { close: innerWidth - x.right > 0 && x.width >= 24 && x.top >= w.top - 1, foot: r(document.getElementById('panel')).top - w.bottom, last: l.top >= w.top && l.bottom <= w.bottom + 1, over: document.documentElement.scrollWidth - innerWidth, side: wx.scrollWidth - wx.clientWidth }; });
    ok('25 小手機展開名單：關閉鈕在畫面內，名單不蓋過抽屜，捲得到最後一處', box.close && box.foot >= 0 && box.last && box.over <= 0 && box.side <= 0, JSON.stringify(box));
    if (OUT) await p.screenshot({ path: `${OUT}/weather-go-mobile.png` });
    ok('25 手機無 JS 錯誤', phone.errors.length === 0, phone.errors.slice(0, 3).join(' | '));
    await phone.ctx.close();
  });

  // 26. 從哪裡出發：依車程分組、山路用公布的時間、失敗重試、晚到不採用、記住車站、位置取到約 1 公里且不儲存、加入行程
  part('26', async () => {
    const { ctx, page, errors, hits, net } = await open(browser, '#cam=120.9,23.6,7.4,0,0&wx=go');
    await waitFor(page, () => document.querySelectorAll('#wxPickList button').length);
    const look = (p = page) => p.evaluate(() => { const t = (e) => e.innerText.replace(/\s+/g, ' ').trim(); return { title: t(document.querySelector('#wxPick summary')), from: document.getElementById('goFrom').value, note: t(document.getElementById('goNote')), text: t(document.getElementById('wxText')), trip: document.getElementById('goTrip').hidden ? '' : t(document.getElementById('goTrip')),
      rows: [...document.querySelectorAll('#wxPickList > div')].flatMap((d) => [...d.querySelectorAll('[data-spot]')].map((b) => { const m = b.querySelector('.go-name small')?.textContent.match(/約 (?:(\d+) 小時)? ?(?:(\d+) 分)?/); return { group: d.querySelector('b').textContent, id: b.dataset.spot, min: m ? +(m[1] || 0) * 60 + +(m[2] || 0) : null, label: b.getAttribute('aria-label') }; })) }; });
    const timed = (p = page) => waitFor(p, () => /塞車/.test(document.getElementById('goNote').innerText));
    const at = await page.evaluate(() => Object.fromEntries(window.__tw3d.SPOTS.map((s) => [s.id, [s.lon, s.lat]])));
    // 沒有公布時間的地方就是樣本的直線換算；阿里山是到石棹再加 60 分
    const expected = (from, id) => (id === 'alishan_clouds' ? Math.min(2 * kmOf(from, at[id]), kmOf(from, [120.6975, 23.4745]) + 60) : kmOf(from, at[id]));
    const BANDS = [['1 小時內', 0, 60], ['1–2 小時', 60, 120], ['2–3 小時', 120, 180], ['3–4 小時', 180, 240], ['4 小時以上', 240, Infinity]], ROADLESS = '要搭船、搭飛機或步行', HIKES = '登山才到得了';
    const wrong = (v, from) => v.rows.filter((x) => { const b = BANDS.find(([name]) => name === x.group); return b ? !(x.min > b[1] && x.min <= b[2] && Math.abs(x.min - expected(from, x.id)) <= 2.6 && x.label.includes('車程約')) : ![ROADLESS, HIKES].includes(x.group) || x.min !== null; }).map((x) => [x.id, x.group, x.min, Math.round(expected(from, x.id))]);
    const groups = (v) => [...new Set(v.rows.map((x) => x.group))], order = [...BANDS.map((b) => b[0]), ROADLESS, HIKES], sorted = (v) => groups(v).every((g, i, l) => order.includes(g) && (!i || order.indexOf(l[i - 1]) < order.indexOf(g)));

    const none = await look(), options = await page.evaluate(() => document.getElementById('goFrom').options.length);
    ok('26 沒選出發地：照舊依地區分組，不寫車程也不查詢', none.from === '' && options === 20 && none.note === '' && none.trip === '' && !/出發/.test(none.text) && hits.table.length === 0 && !groups(none).some((g) => BANDS.some((b) => b[0] === g)) && none.rows.every((x) => x.min === null), JSON.stringify([options, none]));
    const KH = [120.3029, 22.6395];
    await page.selectOption('#goFrom', '高雄車站');
    await timed();
    const kh = await look(), two = kh.rows.filter((x) => x.min && x.min <= 120).length;
    ok('26 選車站：一次查完，依車程分組，時間與分組相符', hits.table.length === 1 && hits.table[0][0].join() === KH.join() && kh.title === '依車程挑地點' && sorted(kh) && wrong(kh, KH).length === 0 && kh.rows.length === none.rows.length && kh.text.includes(`從高雄車站出發，車程 2 小時內 ${two} 處`), JSON.stringify([hits.table.length, wrong(kh, KH), kh]));
    ok('26 離道路太遠的與登山的另成一組，不寫車程', kh.rows.find((x) => x.id === 'kenting_southern_cross')
?.group === ROADLESS && kh.rows.find((x) => x.id === 'yushan')?.group === HIKES, JSON.stringify(kh.rows.map((x) => [x.id, x.group])));
    if (OUT) await page.screenshot({ path: `${OUT}/weather-from.png` });
    const up = await page.evaluate(async () => {
      const { climbed } = await import(new URL(`車程.js?v=${document.querySelector('meta[name=app-version]').content}`, document.baseURI).href);
      const cost = (o) => { const f = climbed((a, b) => (a === b ? 0 : (o[`${a}>${b}`] ?? Infinity) * 60)); return (a, b) => { const [s, feet] = f(a, b); return [Math.round(s / 60), feet.join()]; }; };
      const west = cost({ 'a>hehuanshan_snow': 109, 'a>武嶺': 109, 'a>埔里': 43, 'a>太魯閣': 190, 'a>棲蘭': 176, 'a>wuling_salmon': 186, 'a>b': 219, '武嶺>b': 110, '埔里>b': 176, '太魯閣>b': 28, '武嶺>c': 200, 'a>c': 150, 'a>d': 349, '武嶺>d': 240, '太魯閣>d': 158, 'a>金崙': 300, '金崙>d': 80, 'a>東澳': 175, '東澳>d': 240 });
      const near = cost({ 'a>hehuanshan_snow': 20, 'a>埔里': 25 }), back = cost({ 'wuling_salmon>a': 186, '棲蘭>a': 176 });
      return [west('a', 'hehuanshan_snow'), west('a', 'wuling_salmon'), west('a', 'b'), west('a', 'c'), west('a', 'd'), west('a', 'taipingshan_cueifeng')[0], near('a', 'hehuanshan_snow'), back('wuling_salmon', 'a')];
    });
    ok('26 山路：到山腳的估算加公布的時間，在山上取兩倍，下山相同；翻過武嶺的拆成兩段，走沿海較快就改走沿海，不翻山的不動', JSON.stringify(up) === JSON.stringify([[143, '埔里'], [291, '棲蘭'], [321, '埔里,太魯閣'], [150, ''], [380, '金崙'], null, [40, ''], [291, '棲蘭']]), JSON.stringify(up));

    // 換一天不重查；讀不到時退回地區分組，可以重試
    const today = Math.floor((Date.now() + TPE) / 864e5);
    await page.click(`#wxDays button[data-day="${today + 2}"]`);
    await waitFor(page, (d) => document.querySelector(`#wxDays button[data-day="${d}"]`).getAttribute('aria-pressed') === 'true', today + 2);
    const next = await look();
    ok('26 換一天：車程照用，不重查', hits.table.length === 1 && next.rows.length > 0 && wrong(next, KH).length === 0, JSON.stringify([hits.table.length, next]));
    net.route = false;
    await page.selectOption('#goFrom', '臺南車站');
    await waitFor(page, () => document.getElementById('goRetry'));
    const lost = await look();
    net.route = true;
    await page.click('#goRetry');
    await timed();
    const again = await look();
    ok('26 車程讀不到：寫明並退回地區分組，重試就恢復', /車程暫時讀不到/.test(lost.note) && !groups(lost).some((g) => BANDS.some((b) => b[0] === g)) && lost.rows.length === next.rows.length && wrong(again, [120.213, 22.9968]).length === 0 && again.text.includes('從臺南車站出發'), JSON.stringify([lost, again]));

    await page.selectOption('#goFrom', 'here');
    await waitFor(page, () => document.getElementById('goRetry'));
    const deny = await look();
    ok('26 不給位置權限：說明原因，名單照列', /無法定位/.test(deny.note) && deny.rows.length === lost.rows.length && !groups(deny).some((g) => BANDS.some((b) => b[0] === g)) && hits.table.length === 3, JSON.stringify([hits.table.length, deny]));

    // 先問的比後問的晚回來，要以後選的為準；重新載入後記得車站
    const TT = [121.1231, 22.7937];
    net.slow = 4000;
    await page.selectOption('#goFrom', '花蓮車站');
    await page.waitForTimeout(1300);
    await page.selectOption('#goFrom', '臺東車站');
    await timed();
    const early = await look();
    await page.waitForTimeout(3500);
    const late = await look();
    ok('26 晚到的車程不採用', hits.table.at(-2)[0][0] === 121.6013 && [early, late].every((v) => v.from === '臺東車站' && v.text.includes('從臺東車站出發') && wrong(v, TT).length === 0), JSON.stringify([hits.table.slice(-2).map((x) => x[0]), wrong(early, TT), wrong(late, TT)]));
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => document.querySelectorAll('#wxPickList button').length);
    await timed();
    const kept = await look();
    ok('26 重新載入：記得車站並自動帶出車程', kept.from === '臺東車站' && wrong(kept, TT).length === 0, JSON.stringify(kept));

    // 加入行程：不開視窗；打開時出發時間是選的那天早上八點，已填的不改
    const add = (id) => page.evaluate((i) => { const b = document.querySelector(`[data-add=${i}]`); return [b.textContent, b.getAttribute('aria-pressed'), b.getAttribute('aria-label')].join(); }, id), open2 = () => page.evaluate(() => document.getElementById('trip').open);
    await page.click('[data-add=eluanbi_light]');
    const one = [await add('eluanbi_light'), (await look()).trip, await page.evaluate(() => document.getElementById('tripOpen').textContent), await open2()];
    await page.click('[data-add=eluanbi_light]');
    const zero = [await add('eluanbi_light'), (await look()).trip];
    ok('26 加號：加入與移除都不開視窗，站數跟著變', /^✓,true,把.+加入行程$/.test(one[0]) && one[1] === '行程 · 1 站' && /· 1$/.test(one[2]) && one[3] === false && /^＋,false/.test(zero[0]) && zero[1] === '', JSON.stringify([one, zero]));
    await page.click('[data-add=eluanbi_light]'); await page.click('[data-add=alishan_clouds]');
    const day = await page.evaluate(() => +document.querySelector('#wxDays [aria-pressed=true]').dataset.day);
    await page.click('#goTrip');
    const trip = await page.evaluate(() => [document.getElementById('trip').open, document.getElementById('tripDepart').value, document.querySelectorAll('#trip li').length >= 2]);
    ok('26 打開行程：出發時間填選的那天早上八點', trip[0] && trip[1] === `${new Date(day * 864e5).toISOString().slice(0, 10)}T08:00` && trip[2], JSON.stringify([day, trip]));
    ok('26 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();

    // 小手機用我的位置：座標取到 0.01 度，不儲存；沒有權限時說明
    const phone = await open(browser, '#cam=121,23.7,7,0,0&wx=go', { mobile: true, viewport: { width: 320, height: 640 }, geo: { longitude: 120.64781, latitude: 24.17862 } }), p = phone.page;
    await waitFor(p, () => document.querySelectorAll('#wxPickList button').length);
    await p.tap('#wxPick summary');
    await p.selectOption('#goFrom', 'here');
    await timed(p);
    const here = await look(p), saved = await p.evaluate(() => localStorage.getItem('tw3d-from-v1'));
    ok('26 我的位置：只送出約 1 公里精度，不儲存', phone.hits.table.length === 1 && phone.hits.table[0][0].join() === '120.65,24.18' && saved === null && /不儲存/.test(here.note) && here.text.includes('從目前位置出發') && wrong(here, [120.65, 24.18]).length === 0, JSON.stringify([phone.hits.table[0]?.[0], saved, here]));
    const box = await p.evaluate(async () => { const r = (e) => e.getBoundingClientRect(), wx = document.getElementById('wx'), last = [...document.querySelectorAll('#wxPickList [data-add]')].at(-1), list = document.getElementById('wxPickList'); last.scrollIntoView({ block: 'nearest' }); await new Promise((f) => setTimeout(f, 300)); const l = r(last), w = r(wx);
      return { font: parseFloat(getComputedStyle(document.getElementById('goFrom')).fontSize), foot: r(document.getElementById('panel')).top - w.bottom, last: l.top >= w.top && l.bottom <= w.bottom + 1 && l.right <= w.right, tap: [l.width, l.height], over: document.documentElement.scrollWidth - innerWidth, side: Math.max(wx.scrollWidth - wx.clientWidth, list.scrollWidth - list.clientWidth) }; });
    ok('26 小手機：名單不蓋過抽屜、不左右溢出，捲得到最後一個加號，選單點了不放大', box.font >= 16 && box.foot >= 0 && box.last && box.tap[0] >= 28 && box.tap[1] >= 28 && box.over <= 0 && box.side <= 0, JSON.stringify(box));
    if (OUT) await p.screenshot({ path: `${OUT}/weather-from-mobile.png` });
    ok('26 手機無 JS 錯誤', phone.errors.length === 0, phone.errors.slice(0, 3).join(' | '));
    await phone.ctx.close();
  });

  // 27. 行程從出發地算起：一站來回與回到家的時刻、山路換算與改走另一個山腳、排序含回程、失敗重試、不外流、手機
  part('27', async () => {
    const { ctx, page, errors, hits, net } = await open(browser, '#trip=hehuanshan_snow');
    const TC = [120.6869, 24.1373], KH = [120.3029, 22.6395], tomorrow = tpe(Date.now() + 864e5).slice(0, 10);
    const look = (p = page) => p.evaluate(() => { const t = (id) => document.getElementById(id).innerText.replace(/\s+/g, ' ').trim(), shown = !document.getElementById('driveResult').hidden; return { msg: t('driveMessage'), off: document.getElementById('driveRoute').disabled, noSort: document.getElementById('driveSort').disabled, total: shown ? t('driveTotal') : '', home: shown && !document.getElementById('tripHome').hidden ? t('tripHome') : '', legs: shown ? [...document.querySelectorAll('#driveLegs li > span')].map((e) => e.innerText.replace(/\s+/g, ' ')) : [] }; });
    const run = async (id, p = page) => { await p.click(id); await waitFor(p, () => !document.getElementById('driveRoute').disabled && !/正在|定位中/.test(document.getElementById('driveMessage').textContent)); return look(p); };
    const from = (name) => page.selectOption('#tripFrom', name);
    await waitFor(page, () => document.getElementById('trip').open);
    await page.evaluate(() => { document.getElementById('drive').open = true; });
    const none = await look();
    ok('27 一站、沒選出發地：不能估，說明可選出發地', none.off && /選出發地，或加入第二站/.test(none.msg) && await page.evaluate(() => document.getElementById('tripReturnRow').hidden && /起點一律固定/.test(document.getElementById('lockText').textContent)), JSON.stringify(none));

    await from('臺中車站');
    await run('#driveRoute');
    await page.fill('#tripDepart', `${tomorrow}T08:00`);
    await waitFor(page, () => /08:00 出發/.test(document.getElementById('tripHome').innerText));
    const one = await look();
    await waitFor(page, () => document.querySelectorAll('#tripSky li').length === 3);
    const sky = await page.evaluate(() => [...document.querySelectorAll('#tripSky li')].map((e) => e.innerText.replace(/\s+/g, ' ')));
    ok('27 一站來回：從車站出發再回到車站，算出回到家的時刻', hits.route.length === 1 && hits.route[0].length === 3 && [0, 2].every((i) => hits.route[0][i].join() === TC.join()) && one.total === '120.0 公里 · 約 3 小時 30 分，含回程' && one.home === '明天 08:00 出發，每站停留 1 小時，約12:30回到臺中車站' && one.legs[0].startsWith('臺中車站 → 合歡山武嶺') && one.legs[1].startsWith('合歡山武嶺 → 臺中車站') && !hits.table.length, JSON.stringify([hits.route, one]));
    ok('27 沿途天氣從出發地列到回程', /^08:00 臺中車站 出發/.test(sky[0]) && /^09:30 合歡山武嶺 抵達/.test(sky[1]) && /^12:30 臺中車站 回到出發地/.test(sky[2]), JSON.stringify(sky));
    await page.selectOption('#tripStay', '0');
    const quick = (await look()).home;
    await page.click('#tripShare');
    const kept = await page.evaluate(() => [window.__copied, localStorage.getItem('tw3d-from-v1'), localStorage.getItem('tw3d-trip-v1'), location.hash].join('｜'));
    ok('27 改停留時間：回到家的時刻跟著改；分享連結不帶出發地，車站只記名稱', quick === '明天 08:00 出發，不停留，約11:30回到臺中車站' && /#trip=hehuanshan_snow｜臺中車站｜/.test(kept) && !kept.includes('120.6'), JSON.stringify([quick, kept]));
    await page.click('#driveMap');
    await waitFor(page, () => window.__tw3d.map.getLayer('trip-path'));
    ok('27 道路預覽：一站也畫出道路，標出起點', await page.evaluate(() => [...document.querySelectorAll('.trip-pin')].map((e) => e.textContent).join()) === '1,起');
    await page.click('#tripBack');
    await page.uncheck('#tripReturn');
    const gone = await look(), oneWay = await run('#driveRoute');
    ok('27 不算回程：先前的結果收起，重算後只有一段', gone.total === '' && hits.route.at(-1).length === 2 && oneWay.total === '60.0 公里 · 約 1 小時 30 分' && oneWay.home === '', JSON.stringify([gone, oneWay]));
    await page.check('#tripReturn');

    // 山路：兩段各走 150 公里台 7 甲線（5 小時），從埔里上去比較快，第二次查詢改經過埔里
    net.leg = (a, b, n) => (n === 3 ? { distance: 150000, duration: 9000, steps: [{ name: '', ref: '7甲', distance: 150000, duration: 9000, geometry: { coordinates: [a, b] } }] } : { duration: 3600, steps: [{ name: '國道8號', ref: '8', distance: 60000, duration: 1800, geometry: { coordinates: [[121.4, 24.2]] } }, { name: '', ref: '8', distance: 34000, duration: 1800, geometry: { coordinates: [[121.4, 24.2]] } }] });
    await from('高雄車站');
    const before = hits.table.length, hill = await run('#driveRoute'), via = hits.route.at(-1);
    ok('27 山路放慢後另一個山腳比較快：改走埔里，各段仍以站點計；台 8 線註明放行，國道 8 號不算山路', hits.table.length === before + 1 && via.length === 5 && via[0].join() === KH.join() && via[1].join() === '120.9645,23.9664' && via[3].join() === via[1].join() && hill.legs.length === 2 && hill.total === '240.0 公里 · 約 6 小時 0 分，含回程' && /比路網多算 2 小時 0 分/.test(hill.msg) && /台 8 線.*放行時段/.test(hill.msg), JSON.stringify([via, hill]));

    // 北橫大曼一天只開三次：樣本第一次查到的路會經過，改從三星繞，就算比較久也要改；繞不開時留在原路並提醒
    const north = (a, b) => ({ distance: 98000, duration: 5400, steps: [{ name: '復興路九段', ref: '7', distance: 98000, duration: 5400, geometry: { coordinates: [a, [121.4064, 24.6737], b] } }] });
    net.leg = (a, b, n) => (n === 3 ? north(a, b) : { duration: 4500, steps: [{ name: '國道5號', ref: '5', distance: 60000, duration: 4500, geometry: { coordinates: [a, b] } }] });
    await page.evaluate(() => { location.hash = '#trip=taipingshan_leo_gateway'; });
    await waitFor(page, () => /太平山/.test(document.getElementById('tripStops').innerText));
    await page.evaluate(() => { document.getElementById('drive').open = true; });
    await from('桃園車站');
    const north1 = await run('#driveRoute'), detour = hits.route.at(-1), gateText = () => page.evaluate(() => (document.getElementById('tripGate').hidden ? '' : document.getElementById('tripGate').innerText));
    ok('27 會經過北橫大曼：改從三星繞，比較久也改', detour.length === 5 && [1, 3].every((i) => detour[i].join() === '121.652,24.668') && north1.legs.length === 2 && north1.total === '240.0 公里 · 約 5 小時 0 分，含回程' && !/大曼/.test(await gateText()), JSON.stringify([detour, north1]));
    net.leg = north;
    await from('板橋車站');
    const stuck = await run('#driveRoute');
    await waitFor(page, () => /大曼/.test(document.getElementById('tripGate').innerText));
    ok('27 繞不開北橫大曼：留在原路，寫出管制與替代道路', stuck.total === '120.0 公里 · 約 3 小時 0 分，含回程' && /一天只開 08:00、12:00、17:30/.test(await gateText()) && /國道 5 號/.test(await gateText()), JSON.stringify([stuck, await gateText()]));
    net.leg = null;

    // 讀不到時說明並可重試；換出發地後以新的為準
    net.route = false;
    await from('嘉義車站');
    const lost = await run('#driveRoute');
    net.route = true; net.leg = null;
    const again = await run('#driveRoute');
    ok('27 道路服務讀不到：說明原因，再按一次就恢復', /暫時無法回應/.test(lost.msg) && !lost.off && lost.total === '' && again.legs[0].startsWith('嘉義車站 →'), JSON.stringify([lost, again]));
    await from('here');
    const deny = await run('#driveRoute');
    ok('27 不給位置權限：說明原因', /無法定位/.test(deny.msg) && deny.total === '' && await page.evaluate(() => localStorage.getItem('tw3d-from-v1')) === null, JSON.stringify(deny));
    await ctx.close();

    // 排序：第一站也一起排，含回程；樣本照直線距離，與逐一比對的最短相同
    const s = await open(browser, '#trip=taipingshan_leo_gateway,caoling_geopark,sunmoonlake,dulishan_spiral'), q = s.page;
    s.net.leg = (a, b) => ({ duration: kmOf(a, b) * 60 });
    await waitFor(q, () => document.getElementById('trip').open);
    await q.click('#tripMerge');
    await q.evaluate(() => { document.getElementById('drive').open = true; });
    await q.selectOption('#tripFrom', '臺中車站');
    const at = await q.evaluate(() => Object.fromEntries(window.__tw3d.SPOTS.map((x) => [x.id, [x.lon, x.lat]]))), ids = ['taipingshan_leo_gateway', 'caoling_geopark', 'sunmoonlake', 'dulishan_spiral'];
    const perms = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => perms([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r]))), tour = (l) => [TC, ...l.map((x) => at[x]), TC].reduce((n, p, i, all) => n + (i ? kmOf(all[i - 1], p) : 0), 0);
    const best = Math.min(...perms(ids).map(tour)), saved = () => q.evaluate(() => JSON.parse(localStorage.getItem('tw3d-trip-v1')));
    const sorted = await run('#driveSort', q);
    const offered = await q.evaluate(() => !document.getElementById('driveApply').hidden);
    await q.click('#driveApply');
    await waitFor(q, () => !document.getElementById('driveResult').hidden && !document.getElementById('driveRoute').disabled);
    const order = await saved(), done = await look(q), hm = (min) => `${min >= 60 ? `${Math.floor(Math.ceil(min) / 60)} 小時 ` : ''}${Math.ceil(min) % 60} 分`;
    ok('27 排序含回程：與逐一比對的最短相同，套用後的車程就是建議的數字', offered && Math.abs(tour(order) - best) < 0.1 && sorted.msg.includes(`${hm(tour(ids))} → ${hm(best)}`) && done.total.includes(`約 ${hm(best)}，含回程`) && s.hits.table.length === 1, JSON.stringify([order, sorted.msg, done.total, best]));
    await q.check('#lockEnd');
    const last = order.at(-1);
    await run('#driveSort', q);
    ok('27 固定最後一站：建議不動最後一站', (await saved()).at(-1) === last && await q.evaluate(() => document.getElementById('lockText').textContent) === '固定最後一站');
    await q.reload({ waitUntil: 'load' });
    await waitFor(q, () => document.getElementById('trip').open);
    ok('27 重新載入：行程視窗記得車站', await q.evaluate(() => document.getElementById('tripFrom').value === '臺中車站' && !document.getElementById('driveRoute').disabled));
    ok('27 無 JS 錯誤', errors.length + s.errors.length === 0, [...errors, ...s.errors].slice(0, 3).join(' | '));
    await s.ctx.close();

    // 小手機用我的位置
    const phone = await open(browser, '#trip=sunmoonlake', { mobile: true, viewport: { width: 320, height: 640 }, geo: { longitude: 120.64781, latitude: 24.17862 } }), p = phone.page;
    await waitFor(p, () => document.getElementById('trip').open);
    await p.evaluate(() => { document.getElementById('drive').open = true; });
    await p.selectOption('#tripFrom', 'here');
    await run('#driveRoute', p);
    await waitFor(p, () => /回到/.test(document.getElementById('tripHome').innerText)); // 天氣模組第一次載入後才算得出來
    const near = await look(p);
    const box = await p.evaluate(() => { const d = document.getElementById('trip'), a = document.querySelectorAll('#driveLegs a'); return { side: d.scrollWidth - d.clientWidth, font: parseFloat(getComputedStyle(document.getElementById('tripFrom')).fontSize), links: [...a].map((e) => new URL(e.href).searchParams.get('origin')), kept: [localStorage.getItem('tw3d-from-v1'), location.href].join() }; });
    ok('27 小手機用我的位置：只送出約 1 公里精度，不儲存也不進網址，不左右溢出', phone.hits.route[0][0].join() === '120.65,24.18' && near.legs[0].startsWith('目前位置 → 日月潭') && /回到目前位置$/.test(near.home) && box.side <= 0 && box.font >= 16 && box.links[0] === null && !box.kept.includes('120.6'), JSON.stringify([phone.hits.route[0], near, box]));
    if (OUT) { await p.evaluate(() => document.getElementById('driveTotal').scrollIntoView()); await p.screenshot({ path: `${OUT}/weather-trip-home-mobile.png` }); }
    ok('27 手機無 JS 錯誤', phone.errors.length === 0, phone.errors.slice(0, 3).join(' | '));
    await phone.ctx.close();
  });

  // 28. 趕日出或日落：往回推出發時間、比較七天、趕不上與山稜擋住、晚上封閉的山路、手機
  part('28', async () => {
    const { ctx, page, errors, net } = await open(browser, '#trip=hehuanshan_snow,taroko_gorge');
    const V = 'dawn hehuanshan_snow', at = (sec) => tpe(sec * 1000).slice(0, 16), hm = (sec) => at(sec).slice(11), five = (sec) => Math.floor(sec / 300) * 300, tomorrow = tpe(Date.now() + 864e5).slice(0, 10);
    const run = async (p = page) => { await p.click('#driveRoute'); await waitFor(p, () => !document.getElementById('driveRoute').disabled && !/正在|定位中/.test(document.getElementById('driveMessage').textContent)); await waitFor(p, () => document.querySelectorAll('#tripAim option').length > 1); };
    const look = (p = page) => p.evaluate(() => { const t = (id) => (document.getElementById(id).hidden ? '' : document.getElementById(id).innerText.replace(/\s+/g, ' ').trim()); return { depart: document.getElementById('tripDepart').value, aim: document.getElementById('tripAim').value, note: t('tripAimNote'), home: t('tripHome'), gate: t('tripGate'), hint: t('tripDepartHint'), days: [...document.querySelectorAll('#tripDays button')].map((b) => [b.getAttribute('aria-pressed'), b.getAttribute('aria-label')]) }; });
    const drawn = (p = page) => waitFor(p, () => /時預報|日預報/.test(document.getElementById('tripAimNote').innerText) && / 出發$/.test(document.querySelector('#tripDays button')?.getAttribute('aria-label')));
    const aim = async (v, p = page) => { await p.selectOption('#tripAim', v); await drawn(p); return look(p); };
    // 另外算一次接下來七天見到太陽的時刻；差日出不到 3 分鐘時以日出為準
    const suns = await page.evaluate(async () => {
      const T = window.__tw3d, min = (d) => Math.round(d / 60000) * 60, out = [];
      const see = async (id, k) => { const s = T.SPOTS.find((x) => x.id === id), a = await T.dawnLight(s.lat, s.lon, s.elev, new Date(Date.now() + k * 864e5), 60); return a.date && min(min(a.date) - min(a.sea.date) < 180 ? a.sea.date : a.date); };
      for (let k = 0; k < 7; k++) out.push(await see('hehuanshan_snow', k));
      return { out: out.filter(Boolean), gorge: (await Promise.all([0, 1, 2, 3, 4, 5, 6].map((k) => see('taroko_gorge', k)))).some(Boolean) };
    });
    await waitFor(page, () => document.getElementById('trip').open);
    await page.evaluate(() => { document.getElementById('drive').open = true; });

    await run();
    const opts = await page.evaluate(() => [...document.getElementById('tripAim').options].map((o) => o.textContent).join());
    ok('28 沒選出發地：第一站不用趕，只列後面的站', opts === '不用,太魯閣峽谷日出,太魯閣峽谷日落', opts);
    await page.selectOption('#tripAim', 'dawn taroko_gorge');
    await waitFor(page, () => document.getElementById('tripAimNote').innerText);
    const gorge = await look();
    ok('28 山稜擋住的站：說明見不到太陽，不推時間', suns.gorge ? / 出發/.test(gorge.note) : gorge.note === '太魯閣峽谷：山稜擋住，日出後一小時內見不到太陽。' && gorge.depart === '', JSON.stringify(gorge));

    await page.selectOption('#tripFrom', '臺中車站');
    await run();
    const now = Date.now() / 1000, plan = suns.out.map((t) => [t, five(t - 1800 - 5400)]).filter((x) => x[1] > now), [sun, go] = plan[0], first = await aim(V);
    ok('28 趕日出：比見到太陽早半小時到，出發時間取到 5 分', first.depart === at(go) && first.note.includes(`${hm(go)} 出發，`) && first.note.includes(`${hm(go + 5400)} 到合歡山武嶺`) && first.note.includes(hm(sun)) && /早半小時到/.test(first.hint), JSON.stringify([at(go), at(sun), first]));
    ok('28 那一站的停留從見到太陽算起', first.home.endsWith(`${hm(sun + 3600 + 7200 + 3600 + 9000)}回到臺中車站`), JSON.stringify([hm(sun + 23400), first.home]));
    ok('28 每天看那一刻的天氣，選的那天與說明相同', first.days.length >= 5 && first.days.map((x) => x[0]).join() === first.days.map((_, i) => String(!i)).join() && first.days.every((x, i) => x[1].includes(` ${hm(plan[i][0])} `)) && first.note.includes(first.days[0][1].split('，')[1]), JSON.stringify(first));
    await page.click('#tripDays button:nth-child(3)');
    await waitFor(page, () => document.querySelectorAll('#tripDays button')[2]?.getAttribute('aria-pressed') === 'true');
    await page.uncheck('#tripReturn');
    await run();
    await drawn();
    const kept = await look();
    ok('28 換一天再重算車程：仍趕選的那天', kept.depart === at(plan[2][1]) && kept.aim === V && kept.home === '' && kept.days[2][0] === 'true', JSON.stringify([at(plan[2][1]), kept]));
    await page.fill('#tripDepart', `${tomorrow}T09:00`);
    await waitFor(page, () => !document.getElementById('tripAim').value);
    const own = await look();
    ok('28 自己改出發時間：不再往回推', own.note === '' && own.depart === `${tomorrow}T09:00` && /^留空為現在出發/.test(own.hint), JSON.stringify(own));

    // 車程拉長到下一次趕不上：改列後一天並說明
    const k = suns.out.findIndex((t) => t > now + 900);
    net.leg = () => ({ duration: Math.max(600, suns.out[k] - now - 1200) });
    await page.fill('#tripDepart', '');
    await page.selectOption('#tripFrom', '屏東車站');
    await run();
    const late = await aim(V);
    ok('28 趕不上下一次：改列後一天並說明', /的日出趕不上/.test(late.note) && late.days[0][1].includes(` ${hm(suns.out[k + 1])} `) && late.note.includes(hm(suns.out[k + 1])), JSON.stringify([at(suns.out[k]), late]));

    // 台 8 線晚上封閉。每段 4 小時：國道 8 號 1 小時、台 8 線 2 小時（時速 34 公里，中間一半在封閉路段）、台 9 線 1 小時
    const step = (name, ref, duration, xs) => ({ name, ref, distance: duration * 34 / 3.6, duration, geometry: { coordinates: xs.map((x) => [x, 24.2]) } });
    net.leg = () => ({ duration: 14400, steps: [step('國道8號', '8', 3600, [121.4]), step('', '8', 7200, [121.28, 121.39, 121.5, 121.61, 121.72]), step('', '9', 3600, [121.5])] });
    await page.selectOption('#tripFrom', '花蓮車站');
    await run();
    // 挑白天照常放行的日子（連假白天不管制）
    const calm = [2, 3, 4, 5, 6].map((d) => tpe(Date.now() + d * 864e5).slice(0, 10)).find((d) => !GATES[8].free.includes(d));
    const gate = async (t, date = calm) => { await page.fill('#tripDepart', `${date}T${t}`); await waitFor(page, (v) => document.querySelector('#tripSky time')?.innerText === v, t); return (await look()).gate; };
    const [day, edge, night] = [await gate('07:00'), await gate('14:00'), await gate('17:00')];
    ok('28 晚上開到台 8 線：寫出封閉時段與經過的時間', /^台 8 線大禹嶺到太魯閣每晚 18:30 到隔天 06:30 封閉/.test(night) && /18:30–19:30/.test(night) && /23:30–00:30/.test(night) && /過不去/.test(night), night);
    ok('28 趕在封閉前開完的那一段不列', !/15:30–/.test(edge) && /21:30–22:30/.test(edge), edge);
    // 往東：09:00 到天祥，要等 10:00 那一次；第二段因此順延，15:00 到天祥，剛好趕上 15:00–15:05
    ok('28 白天走台 8 線：不寫封閉，寫出放行時刻與要等到幾點', !/封閉/.test(day) && /06:30–08:00、10:00–10:05、12:00–13:00、15:00–15:05、17:00–18:00 放行/.test(day) && /09:00 到天祥，要等到 10:00/.test(day) && /15:00 到天祥，15:05 前要通過/.test(day), day);
    const west = () => ({ duration: 14400, steps: [step('', '9', 3600, [121.7]), step('', '8', 7200, [121.66, 121.59, 121.52, 121.45, 121.38]), step('', '14', 3600, [121.1])] });
    net.leg = west;
    await page.check('#tripReturn');
    await run();
    const [soon, tooLate] = [await gate('11:00'), await gate('14:00')];
    ok('28 往西：在太魯閣口等放行，15:00 之後才到的算過不去', /12:30 到太魯閣口/.test(soon) && /最晚 15:00 過太魯閣口/.test(tooLate) && /15:30–18:30/.test(tooLate), JSON.stringify([soon, tooLate]));
    ok('28 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();

    const phone = await open(browser, '#trip=alishan_clouds', { mobile: true, viewport: { width: 320, height: 640 } }), p = phone.page;
    await waitFor(p, () => document.getElementById('trip').open);
    await p.evaluate(() => { document.getElementById('drive').open = true; });
    await p.selectOption('#tripFrom', '臺中車站');
    await run(p);
    const small = await aim('dusk alishan_clouds', p), box = await p.evaluate(() => { const d = document.getElementById('trip'), s = document.getElementById('tripAim'); return { side: d.scrollWidth - d.clientWidth, font: parseFloat(getComputedStyle(s).fontSize), tall: s.getBoundingClientRect().height }; });
    ok('28 小手機趕日落：不左右溢出，選單點了不放大', / 出發，/.test(small.note) && /日落/.test(small.note) && box.side <= 0 && box.font >= 16 && box.tall >= 40, JSON.stringify([small, box]));
    if (OUT) { await p.evaluate(() => document.getElementById('tripAimRow').scrollIntoView()); await p.screenshot({ path: `${OUT}/weather-trip-aim-mobile.png` }); }
    ok('28 手機無 JS 錯誤', phone.errors.length === 0, phone.errors.slice(0, 3).join(' | '));
    await phone.ctx.close();
  });

  // 29. 分天過夜：每段車程由樣本指定（小時），天氣用固定樣本。沒列到的路給 10 小時，免得改走別條
  part('29', async () => {
    const HOPS = ['臺中車站', 'sunmoonlake', 'hehuanshan_snow', 'taroko_gorge'], hours = { 1: 4, 2: 4, 3: 4, 0: 4 }, roads = {};
    const { ctx, page, errors, net } = await open(browser, `#trip=${HOPS.slice(1).join()}`, { net: { service: true, cwa: true, events: false } });
    const ends = await page.evaluate((ids) => ids.map((id) => { const s = window.__tw3d.SPOTS.find((x) => x.id === id); return [s.lon, s.lat]; }), HOPS.slice(1));
    const near = ([x, y]) => 1 + ends.findIndex(([lon, lat]) => Math.hypot(lon - x, lat - y) < 0.02), leg = (a, b) => { const k = near(b); return !near(a) && !k ? { duration: 36000 } : { duration: hours[k] * 3600, ...(roads[k] && { steps: roads[k] }) }; };
    net.leg = leg;
    const at = (sec) => tpe(sec * 1000).slice(0, 16), hm = (sec) => at(sec).slice(11), now = Date.now() / 1000, five = (sec) => Math.floor(sec / 300) * 300, today = Date.parse(`${tpe(now * 1000).slice(0, 10)}T08:00:00+08:00`) / 1000, eight = today > now ? today : today + 86400;
    const run = async (p = page) => { await p.click('#driveRoute'); await waitFor(p, () => !document.getElementById('driveRoute').disabled && !/正在|定位中/.test(document.getElementById('driveMessage').textContent)); };
    const look = (p = page) => p.evaluate(() => {
      const t = (id) => { const e = document.getElementById(id); return e.hidden ? '' : e.innerText.replace(/\s+/g, ' ').trim(); }, f = document.activeElement;
      return { depart: document.getElementById('tripDepart').value, last: document.getElementById('tripLast').value, aim: document.getElementById('tripAim').value, home: t('tripHome'), long: t('tripLong'), gate: t('tripGate'), note: t('tripAimNote'), sky: t('tripSkyNote'), focus: f.id || Object.entries(f.dataset || {}).map((x) => x.join('=')).join(),
        heads: [...document.querySelectorAll('#tripSky .day h4')].map((e) => e.innerText.replace(/\s+/g, ' ')), nights: [...document.querySelectorAll('#tripSky .night select')].map((e) => e.selectedOptions[0].text),
        rows: [...document.querySelectorAll('#tripSky li:not(.day,.night)')].map((e) => e.innerText.replace(/\s+/g, ' ')) };
    });
    // 等到摘要換成新的，沿途最後一列的時刻、天數也跟摘要一致
    const until = async (home, p = page) => {
      await waitFor(p, (h) => { const t = document.getElementById('tripHome').innerText, end = [...document.querySelectorAll('#tripSky time')].at(-1)?.innerText.slice(-5); return t.includes(h) && !/讀取/.test(document.getElementById('tripSkyNote').innerText) && end && t.includes(end) && document.querySelectorAll('#tripSky .day').length === +(t.match(/^分 (\d+) 天/)?.[1] || 0); }, home);
      return look(p);
    };
    const pick = async (sel, value, home, p = page) => { await p.selectOption(sel, String(value)); return until(home, p); };
    await waitFor(page, () => document.getElementById('trip').open);
    await page.evaluate(() => { document.getElementById('drive').open = true; });
    await page.selectOption('#tripFrom', HOPS[0]);
    await run();
    await waitFor(page, () => document.getElementById('tripLong').innerText);
    // 每段 4 小時、每站停 1 小時，全程 19 小時：12:00 日月潭、17:00 合歡山、22:00 太魯閣、隔天 03:00 回到臺中
    const ask = await look();
    ok('29 沒填出發時間：從早上 8 點算，一天走不完就問要不要分天', ask.long === '全程約 19 小時，一天走不完。 改成分天過夜' && ask.last === '0' && !ask.heads.length && !ask.nights.length, JSON.stringify(ask));
    await page.click('#tripLong button');
    const two = await until('分 2 天');
    ok('29 按一下就分天：從下一個早上 8 點出發，焦點移到分天的選單', two.depart === at(eight) && two.last === '20' && two.focus === 'tripLast' && two.long === '', JSON.stringify([at(eight), two]));
    ok('29 晚上 8 點前到不了的，前一站過夜，隔天 8 點出發', two.nights.join() === '合歡山武嶺' && two.heads.length === 2 && two.heads.every((h) => /開車約 8 小時$/.test(h)) && two.rows.map((r) => r.match(/\d\d:\d\d/)[0]).join() === '08:00,12:00,17:00,08:00,12:00,17:00' && /合歡山武嶺 出發/.test(two.rows[3]) && /17:00回到臺中車站$/.test(two.home), JSON.stringify(two));
    ok('29 隔天的站用隔天的天氣，並提醒沒有查住宿', /太魯閣峽谷 抵達 · 短暫陣雨或雷雨/.test(two.rows[4]) && /°C/.test(two.rows[4]) && /沒有查各站附近有沒有住宿/.test(two.sky), JSON.stringify(two));
    const moved = await pick('[data-night="0"]', 1, '分 3 天');
    ok('29 改住前一站：後面重新排，焦點留在同一個選單', moved.nights.join() === '日月潭,太魯閣峽谷' && moved.focus.startsWith('night=0') && /12:00回到臺中車站$/.test(moved.home), JSON.stringify(moved));
    const on = await pick('[data-night="1"]', 0, '分 2 天');
    ok('29 選不住：繼續開，比設定的時間晚就寫出來', on.nights.join() === '日月潭' && on.long === '第 2 天 22:00 才到臺中車站，比 20:00 晚。 恢復自動安排過夜', JSON.stringify(on));
    const early = await pick('[data-wake="2"]', 6 * 3600, '20:00');
    ok('29 改第二天的出發時間：當天各站跟著改，焦點留著', early.focus === 'wake=2' && early.long === '恢復自動安排過夜' && early.rows[2].startsWith('06:00') && /20:00回到臺中車站$/.test(early.home), JSON.stringify(early));
    await page.click('#tripLong button');
    const auto = await until('15:00');
    ok('29 恢復自動安排過夜：改過的住處不留，出發時間留著', auto.nights.join() === '合歡山武嶺' && auto.long === '' && auto.last === '20' && auto.rows[3].startsWith('06:00'), JSON.stringify(auto));
    const tonight = await pick('#tripLast', 22, '分 2 天');
    ok('29 改每天最晚幾點：住哪裡重新排', tonight.nights.join() === '太魯閣峽谷' && /10:00回到臺中車站$/.test(tonight.home), JSON.stringify(tonight));
    await pick('#tripLast', 0, '03:00');
    const whole = await look();
    ok('29 改回不分天：照原本一路開完，天黑後才到的註明', !whole.heads.length && !whole.nights.length && /一路開完要到.+ 03:00。/.test(whole.long) && /太魯閣峽谷 抵達 · 天黑後/.test(whole.rows[3]) && !/天黑後/.test(whole.rows[1]) && !/住宿/.test(whole.sky), JSON.stringify(whole));

    // 台 8 線晚上封閉：10:00 日月潭、15:00 合歡山，16:00 出發的話 18:00 以後還在封閉路段，19:54 才到
    const step = (ref, h, xs) => ({ name: '', ref, distance: h * 34e3, duration: h * 3600, geometry: { coordinates: xs.map((x) => [x, 24.2]) } });
    Object.assign(hours, { 1: 2, 2: 4, 3: 3.9 });
    roads[3] = [step('14', 1.9, [121.3]), step('8', 2, [121.41, 121.455, 121.5, 121.545, 121.59])];
    await page.uncheck('#tripReturn');
    await run();
    const calm = [2, 3, 4, 5, 6].map((d) => tpe(Date.now() + d * 864e5).slice(0, 10)).find((d) => !GATES[8].free.includes(d));
    await page.fill('#tripDepart', `${calm}T08:00`);
    const shutOff = await until('19:54');
    ok('29 晚上碰到封閉的山路也問要不要分天', /^會碰到封閉的台 8 線。/.test(shutOff.long) && /每晚 18:30 到隔天 06:30 封閉/.test(shutOff.gate), JSON.stringify(shutOff));
    // 16:00 到天祥、等到 17:00，18:36 才開出去
    Object.assign(hours, { 1: 1, 2: 2, 3: 4.6 });
    roads[3] = [step('14', 1.4, [121.3]), step('8', 3.2, [121.41, 121.455, 121.5, 121.545, 121.59])];
    await page.selectOption('#tripFrom', '南投縣政府');
    await run();
    await page.fill('#tripDepart', `${calm}T08:00`);
    const queued = await until('18:36');
    ok('29 等放行之後才碰到封閉：寫得出是哪條路', /^會碰到封閉的台 8 線。/.test(queued.long), JSON.stringify(queued));
    Object.assign(hours, { 1: 2, 2: 4, 3: 3.9 });
    roads[3] = [step('14', 1.9, [121.3]), step('8', 2, [121.41, 121.455, 121.5, 121.545, 121.59])];
    await page.selectOption('#tripFrom', HOPS[0]);
    await run();
    await page.fill('#tripDepart', `${calm}T08:00`);
    await until('19:54');
    const clear = await pick('#tripLast', 20, '分 2 天');
    ok('29 分天避開封閉的山路：雖然趕得上 8 點，也先過夜', clear.nights.join() === '合歡山武嶺' && clear.depart === `${calm}T08:00` && /等放行約 1 小時 6 分，.+13:00到太魯閣峽谷$/.test(clear.home) && !/封閉/.test(clear.gate), JSON.stringify(clear));
    ok('29 公告清單讀不到：改寫施工路段整點才放行，並請人看清單', /白天有施工路段，整點才放行/.test(clear.gate) === calm < GATES[8].works && /公告暫時讀不到/.test(await page.locator('#tripRoads').innerText()) && await page.locator('#tripRoads a').getAttribute('href') === 'https://www.pbs.gov.tw/pbs-road', clear.gate);
    // 週六清晨上合歡山。算過的路會留著，換路要換出發地
    const sat = [1, 2, 3, 4, 5, 6].map((d) => tpe(Date.now() + d * 864e5).slice(0, 10)).find((d) => new Date(`${d}T00:00Z`).getUTCDay() === 6) || calm;
    roads[2] = [step('14甲', 4, [121.16, 121.21, 121.26, 121.31, 121.36])];
    await page.selectOption('#tripFrom', '屏東車站');
    await run();
    const crowd = async (t) => { await page.fill('#tripDepart', `${sat}T${t}`); await waitFor(page, (v) => document.querySelector('#tripSky time')?.innerText === v, t); return (await look()).gate; };
    const [three, any] = sat === calm ? ['3 人以上的小客車', ''] : [await crowd('01:00'), await crowd('08:00')];
    ok('29 週六清晨上合歡山：提醒只讓 3 人以上的小客車進去，白天不提', /3 人以上的小客車/.test(three) && !/3 人以上/.test(any), JSON.stringify([sat, three, any]));

    // 一起趕日出：前一天先到、住下來等
    const V = 'dawn hehuanshan_snow', sun = (d) => page.evaluate(async (from) => { const T = window.__tw3d, s = T.SPOTS.find((x) => x.id === 'hehuanshan_snow'), a = await T.dawnLight(s.lat, s.lon, s.elev, new Date(from), 60), min = (x) => Math.round(x / 60000) * 60; return min(min(a.date) - min(a.sea.date) < 180 ? a.sea.date : a.date); }, `${tpe(Date.now() + d * 864e5).slice(0, 10)}T00:00+08:00`); // 今天起第 d 天的
    delete roads[2]; delete roads[3];
    await page.selectOption('#tripLast', '0');
    await page.fill('#tripDepart', '');
    await page.selectOption('#tripFrom', '花蓮車站');
    await run();
    await page.selectOption('#tripAim', V);
    await waitFor(page, () => /時預報|日預報/.test(document.getElementById('tripAimNote').innerText));
    const far = await look();
    await page.click('#tripLong button');
    await until('分 2 天');
    await page.click('#tripDays button:nth-child(3)'); // 下一次日出可能已經來不及前一天早上出門
    await waitFor(page, () => document.getElementById('tripDepart').value.endsWith('T08:00'));
    const dawn = await until('08:00 出發'), rise = (await Promise.all([1, 2, 3].map(sun))).find((s) => at(s).slice(0, 10) > dawn.depart.slice(0, 10));
    ok('29 趕日出太早出門也問；分天後前一天早上出發，住下來等', /改成分天過夜$/.test(far.long) && dawn.aim === V && dawn.depart.endsWith('T08:00') && /15:00 到合歡山武嶺，住下來等/.test(dawn.note) && dawn.nights.join() === '合歡山武嶺' && dawn.rows[3].startsWith(hm(rise)) && dawn.rows[3].includes(`看日出，${hm(rise + 3600)} 離開`), JSON.stringify([far, hm(rise), dawn]));
    await page.fill('#tripDepart', `${tpe(Date.now() + 2 * 864e5).slice(0, 10)}T10:00`);
    const kept = await until('10:00 出發');
    ok('29 分天時改出發時間：仍趕得上就繼續趕', kept.aim === V && /17:00 到合歡山武嶺，住下來等/.test(kept.note) && /看日出/.test(kept.rows[3]), JSON.stringify(kept));
    // 17:00 出門當晚只到得了日月潭：隔天清晨再上山，仍看得到
    await page.fill('#tripDepart', `${tpe(Date.now() + 5 * 864e5).slice(0, 10)}T17:00`);
    const night = await until('17:00 出發'), last = await sun(6);
    ok('29 晚一點出門：住在前一站，隔天清晨再上山，仍看得到日出', night.aim === V && night.nights.join() === '日月潭' && night.rows[2].startsWith(hm(five(last - 1800 - 14400))) && night.rows[3].includes('合歡山武嶺') && night.note.includes(hm(last)), JSON.stringify([hm(last), night]));
    const beds = await page.evaluate(() => [...document.querySelector('[data-night="0"]').options].map((o) => o.text));
    ok('29 過夜的選單只列排得成的：不能改住到日出那一站後面', beds.join() === '日月潭,不住，繼續開', beds.join());
    await page.fill('#tripDepart', `${tpe(Date.now() + 7 * 864e5).slice(0, 10)}T17:00`);
    await waitFor(page, () => !document.getElementById('tripAim').value);
    const gone = await until('17:00 出發');
    ok('29 七天內趕不上了：不再趕日出，照填的時間排', gone.note === '' && gone.depart.endsWith('T17:00') && gone.nights[0] === '日月潭', JSON.stringify(gone));
    ok('29 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();

    // 往回推：不為了湊時間半夜出門、只住一小時；今天過了早上 8 點就現在出門
    const legs = [3.1, 2.95, 4.9].map((h) => ({ s: h * 3600, gates: [] })), T = (t) => Date.parse(`${t}:00+08:00`) / 1000, opt = { stay: 3600, last: 72000, sun: { i: 2, sec: T('2026-12-26T07:19'), dawn: true } }, from = leave(legs, opt), soon = leave(legs, opt, T('2026-12-25T10:02'));
    ok('29 分天趕日出：前一天早上 8 點出發，當晚就在那一站；過了 8 點就現在出門', at(from) === '2026-12-25T08:00' && plan(legs, { ...opt, from }).nights.map((n) => n.i).join() === '2' && at(soon) === '2026-12-25T10:05', JSON.stringify([at(from), at(soon)]));
    const dusk = { stay: 3600, last: 64800, sun: { i: 2, sec: T('2027-06-20T18:47'), dawn: false } }, noon = leave(legs, dusk);
    ok('29 夏天日落比每天最晚的時刻晚：當天去，不多住一晚', at(noon) === '2027-06-20T11:10' && !plan(legs, { ...dusk, from: noon }).nights.some((n) => n.i < 2), at(noon));

    // 小手機，一開始預報全讀不到
    const phone = await open(browser, `#trip=${HOPS.slice(1).join()}`, { mobile: true, viewport: { width: 320, height: 640 }, net: { service: false, cwa: false, leg: () => ({ duration: 14400 }) } }), p = phone.page;
    await waitFor(p, () => document.getElementById('trip').open);
    await p.evaluate(() => { document.getElementById('drive').open = true; });
    await p.selectOption('#tripFrom', HOPS[0]);
    await run(p);
    await waitFor(p, () => document.getElementById('tripSkyRetry'));
    const none = await look(p), bare = await pick('#tripLast', 20, '分 2 天', p);
    ok('29 預報讀不到：不分天時照舊清空，分天仍列出每天的時刻', !none.rows.length && bare.rows.length === 6 && bare.nights.join() === '合歡山武嶺' && /預報暫時讀不到/.test(bare.sky), JSON.stringify([none, bare]));
    Object.assign(phone.net, { service: true, cwa: true });
    await p.click('#tripSkyRetry');
    await waitFor(p, () => document.querySelector('#tripSky .sky-t'));
    const box = await p.evaluate(() => { const d = document.getElementById('trip'), all = [...document.querySelectorAll('#tripLast, #tripSky select')]; return { side: d.scrollWidth - d.clientWidth, n: all.length, font: Math.min(...all.map((s) => parseFloat(getComputedStyle(s).fontSize))), tall: Math.min(...[...all, ...document.querySelectorAll('#tripSky .night a')].map((s) => s.getBoundingClientRect().height)) }; });
    ok('29 小手機：重試後補上天氣，不左右溢出，選單點了不放大', box.side <= 0 && box.n === 3 && box.font >= 16 && box.tall >= 40, JSON.stringify(box));
    if (OUT) { await p.evaluate(() => document.querySelector('#tripSky .night').scrollIntoView({ block: 'center' })); await p.screenshot({ path: `${OUT}/weather-trip-days-mobile.png` }); }
    ok('29 手機無 JS 錯誤', phone.errors.length === 0, phone.errors.slice(0, 3).join(' | '));
    await phone.ctx.close();
  });

  // 30. 沿途放行公告：判讀、對上路線、等候算進時間、改用新的放行時段、開放時間、讀不到、小手機
  part('30', async () => {
    const T = (t) => Date.parse(`${t}:00+08:00`) / 1000, hm = (t) => tpe(t * 1000).slice(11, 16);
    // 判讀公告文字
    const south = '(南橫公路)-台20線', lane = '，自115年12月1日至116年1月15日止，';
    const { notes, lost } = readNotices([
      notice('1', '山風長濱-台30線', 9.8, 121.29521, 23.30175, '台30線9K+800(卓樂路段)上邊坡保護工程，自115年12月1日至12月31日止，每日08:00至17:00，每整點放行10分鐘(12:00~13:00不管制)，請配合交管人員指揮通行。(假日管制、3日以上連假不施工)'),
      notice('2', south, 155.2, 120.97, 23.23, `(向陽路段)災害修復工程${lane}每日8時至17時，施工管制時段為8時至9時50分施工管制、10時40分至11時50分施工管制、13時20分至17時施工管制。`),
      notice('3', south, 155.3, 120.971, 23.231, '(向陽路段)舊的登錄，每日8時至17時，採一小時放行一次。', { happendate: '2026-05-01' }),
      notice('4', south, 160.9, 121.01, 23.23, `(栗園路段)災害修復工程${lane}每日22時至翌日5時，每20分鐘放行一次。`),
      notice('5', south, 143.2, 120.2, 22.99, `災害修復工程${lane}每日8時至17時，每20分鐘放行一次。`),
      notice('6', '台17線', 120.3, 120.16, 23.44, '東石南橋改建工程，自115年5月27日起至118年7月12日止，採全橋封閉施工。'),
      notice('7', '台18線', 70, 120.7, 23.47, `邊坡工程${lane}每日8時至17時，採單線雙向管制，並依現場狀況機動調整。`),
      notice('8', '台21線', 100, 120.9, 23.6, `民眾通報${lane}每20分鐘放行一次。`, { UID: '8-1' }),
      notice('9', '(中橫公路)-台８線', 151, 121.39, 24.19, '到165公里之間台8線151K~165K(洛韶至谷園路段)路面刨鋪工程，自115年12月19日至116年1月31日，每日08:00至17:00，採時段性放行，行經施工路段請耐心等候並配合現場交管人員指揮通行。(假日管制、連續假期暫停施工管制)\n<br>放行時段為09:00~09:10、10:00~10:10、12:00~13:10'),
      notice('10', '台14線', 80, 121.1, 24, `邊坡工程${lane}每日夜間10時至翌日5時，採一小時放行一次。(假日管制)(12/29~12/30連續假期不施工管制)`),
      notice('11', '台16線', 20, 120.8, 23.8, `(信義橋)工程${lane}每日8時至17時，採每半小時放行。(假日不施工)`),
      notice('12', '台3線', 300, 120.6, 23.4, `邊坡工程${lane}每日8時至17時，每30分時放行5分鐘。(星期日不施工)`),
      notice('13', '台1線', 218.6, 120.4, 23.8, '', { comment: '南下在218.6公里到218.9公里之間台1線南下溪州路段，自116年1月12日當日8時起至17時止，封閉全車道進行橋樑改建工程。' }),
      notice('14', '台26線', 5, 120.8, 22, `邊坡工程${lane}每日8時至17時施工管制，採單線雙向通行。`),
      notice('15', '山風長濱-台30線', 9.8, 121.29521, 23.30175, '台30線9K+800(卓樂路段)上邊坡保護工程，自115年12月30日至116年1月31日止，每日08:00至17:00，採一小時放行一次。', { happendate: '2026-12-28' }),
    ]), of = (id) => notes.find((n) => n.id === `${id}-0`), say = (id, t) => { const w = timing(of(id), T(t)); return w && (w.until ? `等到 ${hm(w.until)}` : w.open ? `放行到 ${hm(w.open)}` : '有管制'); };
    ok('30 只留公路局登錄的定時放行與封閉：同一處用新的，單線雙向與民眾通報不列，位置放錯的另外記下', notes.map((n) => parseInt(n.id)).sort((a, b) => a - b).join() === '1,2,4,6,9,10,11,12,13,15' && lost.map((n) => n.km).join() === '143.2', JSON.stringify([notes.map((n) => n.id), lost]));
    const read = [['1', '2026-12-28T09:05'], ['1', '2026-12-28T09:30'], ['1', '2026-12-28T12:30'], ['1', '2026-12-28T17:30'], ['1', '2026-12-26T09:30'], ['1', '2027-01-05T09:30'], ['2', '2026-12-28T09:00'], ['2', '2026-12-28T10:00'], ['2', '2026-12-28T16:00'], ['4', '2026-12-28T03:00'], ['4', '2026-12-28T12:00'], ['6', '2027-06-01T03:00']].map((x) => say(...x));
    ok('30 幾點放行、要等到幾點：整點放行、中午不管制、連假與過期不算、施工時段之間、跨夜', read.join() === '放行到 09:10,等到 10:00,放行到 13:00,,,,等到 09:50,放行到 10:40,等到 17:00,有管制,,有管制', read.join());
    const line = (ys, x = 121.29521) => [{ steps: [{ name: '', ref: '30', duration: 600, geometry: { coordinates: ys.map((y) => [x, y]) } }], duration: 600 }, notes];
    const real = [['9', '2026-12-28T09:05'], ['9', '2026-12-28T09:30'], ['9', '2026-12-28T14:00'], ['9', '2026-12-26T09:30'], ['10', '2026-12-28T23:00'], ['10', '2026-12-28T10:30'], ['10', '2026-12-29T23:00'], ['11', '2027-01-08T10:00'], ['11', '2027-01-09T10:00'], ['12', '2027-01-09T10:00'], ['12', '2027-01-10T10:00'], ['13', '2027-01-12T10:00'], ['13', '2027-01-13T10:00']].map((x) => say(...x));
    ok('30 其他真實寫法：放行時段為、夜間 10 時、寫明的連假、假日與星期日不施工、只有一天的封閉', real.join() === '放行到 09:10,等到 10:00,等到 17:00,,有管制,,,有管制,,有管制,,有管制,', real.join());
    ok('30 同一處提前登錄下一期：舊的用到前一天，新的從開始那天起', of('1').to === '2026-12-29' && say('1', '2026-12-29T09:30') === '等到 10:00' && say('15', '2026-12-29T09:30') === null && say('1', '2026-12-30T09:30') === null && say('15', '2026-12-30T09:30') === '有管制', JSON.stringify([of('1').to, of('15').from]));
    const way = (ys) => along({ duration: 600, steps: [{ name: '', ref: '1', duration: 600, geometry: { coordinates: ys.map((y) => [120.4, y]) } }] }, notes).length;
    ok('30 只管一個方向的，看開往哪邊', way([23.81, 23.79]) === 1 && way([23.79, 23.81]) === 0);
    ok('30 只列路線真的會開到的：同一條省道、150 公尺內', Math.round(along(...line([23.29175, 23.31175]))[0]?.sec) === 300 && !along(...line([23.29175, 23.31175], 121.3)).length && !along(...line([23.2, 23.21])).length);

    // 折線的點在彎路上比較密：同一條路多插幾個點，開到的時刻不能跟著變
    const bends = [121.3, 121.301, 121.302, 121.303, 121.304, 121.4], spot = [{ ref: '8', lon: 121.35, lat: 24.2 }], when8 = (list) => { const leg = { duration: 3600, steps: [{ name: '', ref: '8', duration: 3600, geometry: { coordinates: list.map((x) => [x, 24.2]) } }] }; return [along(leg, spot)[0].sec, gates({ ...leg, steps: [{ ...leg.steps[0], geometry: { coordinates: [...list, 121.5, 121.7].map((x) => [x, 24.2]) } }] })[0].a].map(Math.round).join(); };
    ok('30 開到的時刻照長度算，不受折線的點疏密影響', when8([121.3, 121.4]) === '1800,900' && when8(bends) === '1800,900', JSON.stringify([when8([121.3, 121.4]), when8(bends)]));

    // 開放時間
    const road = (name, pts) => gates({ duration: 600, steps: [{ name: '', duration: 300, geometry: { coordinates: [[121, 24]] } }, { name, duration: 300, geometry: { coordinates: pts } }] });
    const up = road('司馬庫斯產業道路', [[121.3, 24.6], [121.33, 24.58]]), down = road('司馬庫斯產業道路', [[121.33, 24.58], [121.3, 24.6]]), wait = (list, t) => { const r = release(list[0], T(t) - list[0].c); return r.until ? hm(r.until) : ''; };
    ok('30 司馬庫斯：上山 12:40–15:00、下山 14:00–16:20 要等', [wait(up, '2026-12-28T12:30'), wait(up, '2026-12-28T13:00'), wait(down, '2026-12-28T13:00'), wait(down, '2026-12-28T14:30')].join() === ',15:00,,16:20', JSON.stringify([up, down]));
    const lake = road('翠峰景觀道路', [[121.55, 24.5], [121.6, 24.51]]), dam = road('曾文水庫道路', [[120.5, 23.2], [120.51, 23.21]]), closed = (list, t) => shut(list, T(t) - list[0].a).length;
    const inn = gates({ duration: 300, steps: [{ name: '', ref: '宜專1', duration: 300, geometry: { coordinates: [[121.5, 24.55], [121.53, 24.5]] } }] });
    ok('30 太平山、翠峰與曾文水庫的開放時間：平日與假日、冬夏、元旦、除夕各不同', [[inn, '2026-12-29T05:30'], [inn, '2026-12-26T05:30'], [inn, '2026-12-29T18:30'], [inn, '2027-01-01T03:10'], [inn, '2027-02-05T10:00'], [lake, '2026-12-29T04:30'], [lake, '2027-06-01T04:30'], [lake, '2027-01-01T03:20'], [lake, '2026-12-29T16:30'], [dam, '2026-12-29T07:30'], [dam, '2026-12-29T12:00']].map((x) => closed(...x)).join('') === '10101100110');

    // 行程：台 9 線 1 小時、台 30 線 1 小時，來回各經過一次
    const day = [2, 3, 4, 5, 6, 7, 8, 9, 10].map((d) => tpe(Date.now() + d * 864e5).slice(0, 10)).find((d) => !dayOff(dayOf(T(`${d}T12:00`)))), roc = (d) => { const x = tpe(T(`${day}T12:00`) * 1000 + d * 864e5); return `${x.slice(0, 4) - 1911}年${+x.slice(5, 7)}月${+x.slice(8, 10)}日`; };
    const span = (to) => `，自${roc(-30)}至${roc(to)}止，`, r30 = (id, km, lon, text, lat = 23.3) => notice(id, '山風長濱-台30線', km, lon, lat, text);
    const gorge = (open, windows) => notice('G', '(中橫公路)-台８線', 167.7, 121.489, 24.1856, `(天祥至太魯閣閣口路段)災害路段，原則上每日07:00~18:00開放通行，${open}實施夜間封閉。\n放行時段：${windows}`);
    const events = [r30('a', 4, 121.2625, `(南安瀑布路段)上邊坡工程${span(30)}每日08:00至17:00，每整點放行10分鐘(12:00~13:00不管制)。`), r30('b', 8, 121.3125, `到10公里之間(卓樂路段)<b>工程</b>${span(30)}每日08:00至17:00，採一小時放行一次。`),
      r30('c', 11, 121.33, `(旁邊路段)工程${span(30)}每日08:00至17:00，採一小時放行一次。`, 23.32), r30('d', 13, 121.345, `(夜間路段)工程${span(30)}每日22:00至翌日5:00，採一小時放行一次。`), r30('e', 12, 121.335, `(到期路段)工程${span(-1)}每日08:00至17:00，採一小時放行一次。`),
      r30('f', 14, 121.348, `(下期路段)工程，自${roc(20)}至${roc(40)}止，每日08:00至17:00，採一小時放行一次。`), r30('h', 13.5, 121.347, `(夜封路段)工程${span(30)}每日20:00至翌日06:00，封閉全車道。`), r30('i', 40, 120.2, `(錯置路段)工程${span(30)}每日08:00至17:00，採一小時放行一次。`, 23),
      gorge('19:00至翌日07:00', '07:00~09:00、11:00~11:30、13:00~14:00')];
    const step = (ref, xs, lat) => ({ name: '', ref, distance: 3e4, duration: 3600, geometry: { coordinates: xs.map((x) => [x, lat]) } }), xs = [121.25, 121.27, 121.29, 121.31, 121.35];
    const { ctx, page, errors, hits, net } = await open(browser, '#trip=sunmoonlake', { net: { service: true, cwa: true, events } });
    let out = 0;
    net.leg = () => ({ duration: 7200, steps: out++ % 2 ? [step('30', [...xs].reverse(), 23.3), step('9', [121.6], 23.5)] : [step('9', [121.6], 23.5), step('30', xs, 23.3)] });
    const run = async (p) => { await p.click('#driveRoute'); await waitFor(p, () => !document.getElementById('driveRoute').disabled && !/正在|定位中/.test(document.getElementById('driveMessage').textContent)); };
    const look = (p) => p.evaluate(() => { const t = (id) => { const e = document.getElementById(id); return e.hidden ? '' : e.innerText.replace(/\s+/g, ' ').trim(); }; return { home: t('tripHome'), gate: t('tripGate'), roads: t('tripRoads'), rows: [...document.querySelectorAll('#tripSky li')].map((e) => e.innerText.replace(/\s+/g, ' ')) }; });
    const start = async (p, from) => { await waitFor(p, () => document.getElementById('trip').open); await p.evaluate(() => { document.getElementById('drive').open = true; }); await p.selectOption('#tripFrom', from); await run(p); await waitFor(p, () => !document.getElementById('tripRoads').hidden); };
    const leaveAt = async (p, t, on = day) => { await p.fill('#tripDepart', `${on}T${t}`); await waitFor(p, (v) => document.querySelector('#tripSky time')?.innerText === v, t); return look(p); };
    await start(page, '臺中車站');
    const trip = await leaveAt(page, '08:00');
    ok('30 寫出每一處幾點開到、是不是正在放行、要等到幾點', /沿途定時放行或封閉 2 處/.test(trip.roads) && /台 30 線 4\.0K 南安瀑布路段 .{0,4}09:07 到，正在放行，到 09:10 為止；.{0,4}11:52 到，要等到 12:00 每個整點放行 10 分鐘/.test(trip.roads) && /台 30 線 8\.0K–10\.0K 卓樂路段 .{0,4}09:37 到；.{0,4}11:22 到 一小時放行一次，時刻是開到 8\.0K 那一端的/.test(trip.roads), trip.roads);
    ok('30 沒在管制的與公告過期的分開寫，沒經過的不列', /13\.0K 夜間路段：平常有定時放行，這趟經過時沒在管制/.test(trip.roads) && /12\.0K 到期路段（登錄到 \d+\/\d+）：公告期限過了才開到/.test(trip.roads) && /13\.5K 夜封路段：有封閉公告，這趟經過時沒有封閉/.test(trip.roads) && !/旁邊路段|下期路段/.test(trip.roads), trip.roads);
    ok('30 位置標錯的公告：寫明對不上路線、沒算進等候', /台 30 線 40\.0K：有定時管制的公告，但清單裡的位置標錯/.test(trip.roads), trip.roads);
    ok('30 等候算進回到家的時間，並寫明等多久', /等放行約 8 分，約 ?13:07回到臺中車站/.test(trip.home) && trip.rows.at(-1).startsWith('13:07'), JSON.stringify(trip));
    const cal = await calendar(page), [there, back] = [cal.events[0].say, cal.events.at(-1).say];
    ok('30 加入行事曆：那段車程寫明幾點開到、要等到幾點；時刻含等候，不寫「明天」', cal.bad.length === 0 && /台 30 線 4\.0K 南安瀑布路段：09:07 到，正在放行，到 09:10 為止。/.test(there) && /台 30 線 4\.0K 南安瀑布路段：11:52 到，要等到 12:00。每個整點放行 10 分鐘。/.test(back) && /，約 2 小時 8 分\n含等放行約 8 分。/.test(back) && !/含等放行/.test(there) && !/明天|後天|夜間路段/.test(there + back) && cal.events.at(-1).b.slice(11) === '13:07', JSON.stringify([there, back, cal.list]));
    ok('30 加入行事曆：說不準的也照寫，沒算進等候、過期的、位置標錯的', /8\.0K–10\.0K 卓樂路段：\d\d:\d\d 到。[^\n]+，時刻是開到 8\.0K 那一端的，抵達時間沒有算進等候。/.test(there) && /12\.0K 到期路段：公告只登錄到 \d+\/\d+，有沒有延長還不知道。/.test(there) && /台 30 線 40\.0K：有定時管制的公告，但清單裡的位置標錯/.test(there) && !/讀不到/.test(there + cal.notice), there);
    await page.click('#tripRoads li:nth-child(2) summary');
    const full = await page.evaluate(() => { const li = document.querySelector('#tripRoads li:nth-child(2)'), b = li.querySelector('b'); return { text: li.querySelector('details p').innerText, tags: li.querySelectorAll('p b').length, back: getComputedStyle(b).backgroundColor, wide: b.getBoundingClientRect().width }; });
    ok('30 公告全文照原文顯示、不當成網頁語法；路段名稱是一般文字，不是圓形編號', full.text.includes('<b>工程</b>') && full.tags === 0 && full.back === 'rgba(0, 0, 0, 0)' && full.wide > 100, JSON.stringify(full));
    const later = await leaveAt(page, '08:10');
    ok('30 改出發時間：等候重新算', /09:17 到，要等到 10:00/.test(later.roads) && /等放行約 (?!8 分)/.test(later.home), JSON.stringify(later));

    // 台 8 線的放行時段改用最新的登錄
    net.leg = () => ({ duration: 14400, steps: [step('9', [121.7], 24.1), { ...step('8', [121.66, 121.59, 121.52, 121.45, 121.38], 24.2), distance: 68e3, duration: 7200 }, step('14', [121.1], 24)] });
    await page.selectOption('#tripFrom', '花蓮車站');
    await run(page);
    const west = await leaveAt(page, '08:00'), miss = await leaveAt(page, '13:00'), dark = await leaveAt(page, '16:00'), next = await leaveAt(page, '08:05', tpe(Date.now() + 35 * 864e5).slice(0, 10)), far = await calendar(page);
    ok('30 台 8 線的放行時段與夜間封閉改用最新的登錄', /只在 07:00–09:00、11:00–11:30、13:00–14:00 放行/.test(west.gate) && /09:30 到太魯閣口，要等到 11:00/.test(west.gate) && /每晚 19:00 到隔天 07:00 封閉/.test(dark.gate), JSON.stringify([west.gate, dark.gate]));
    ok('30 下個月才走：寫明這是目前公告的時段', /下個月的要到月底才公布/.test(next.gate) && /放行。這趟約/.test(west.gate), next.gate);
    ok('30 加入行事曆：下個月才走的，寫明是哪一個月公告的', new RegExp(`這是 ${+tpe(Date.now()).slice(5, 7)} 月公告的時段，這一天的要再查`).test(far.events[0].say) && !/下個月/.test(far.text), far.events[0].say);
    ok('30 最後一次放行提早到 14:00：14:30 才到就過不去', /14:30–/.test(miss.gate) && /過不去/.test(miss.gate), miss.gate);
    ok('30 清單十分鐘內只讀一次，網址不帶行程', hits.events.length === 1 && /\/events$/.test(hits.events[0]), hits.events.join());
    // 讀到過之後服務斷線：6 小時內照用並寫明，太舊就不用
    await page.selectOption('#tripFrom', '臺中車站');
    await run(page);
    net.events = false;
    const jump = (min) => page.evaluate((m) => { const now = (Date.real ||= Date.now); Date.now = () => now.call(Date) + m * 6e4; }, min), told = async (t, text) => { const x = await leaveAt(page, t); await waitFor(page, (s) => document.getElementById('tripRoads').innerText.includes(s), text); return { ...x, ...await look(page) }; };
    await jump(11);
    const kept = await told('08:20', '讀不到新的');
    const dim = await calendar(page);
    await jump(420);
    const lapsed = await told('08:30', '暫時讀不到，'), none = await calendar(page);
    ok('30 加入行事曆：公告讀不到的，每段車程都寫明出發前要再查，畫面也說', [dim, none].every((x) => x.bad.length === 0 && /沿途施工放行的公告這次讀不到/.test(x.notice) && x.events.filter((e) => /^開車/.test(e.title)).every((e) => /警廣清單：https:/.test(e.say))) && /讀不到新的沿途施工放行公告，用的是 \d+\/\d+ \d\d:\d\d 的/.test(dim.events[0].say) && /卓樂路段/.test(dim.text) && /讀不到沿途施工放行公告，出發前/.test(none.events[0].say) && !/卓樂路段/.test(none.text), JSON.stringify([dim.events[0].say, none.events[0].say, none.notice]));
    ok('30 讀到過之後斷線：6 小時內照用並寫明是幾點的，太舊就不再算', /這裡用的是 .{0,4}\d\d:\d\d 的/.test(kept.roads) && /卓樂路段/.test(kept.roads) && !/卓樂路段/.test(lapsed.roads) && !/等放行/.test(lapsed.home), JSON.stringify([kept, lapsed]));
    ok('30 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();

    // 小手機；清單超過 6 小時沒更新當作讀不到，不算等候
    const small = { mobile: true, viewport: { width: 320, height: 640 } }, legs = () => { let n = 0; return () => ({ duration: 7200, steps: n++ % 2 ? [step('30', [...xs].reverse(), 23.3), step('9', [121.6], 23.5)] : [step('9', [121.6], 23.5), step('30', xs, 23.3)] }); };
    const phone = await open(browser, '#trip=sunmoonlake', { ...small, net: { service: true, cwa: true, events, leg: legs() } }), p = phone.page;
    // 公告還沒讀完就按「加入行事曆」：等讀完、時刻重排好才存
    let free;
    const hold = new Promise((r) => { free = r; });
    await p.route(/\/events(\?|$)/, async (r) => { await hold; await r.fallback(); });
    await waitFor(p, () => document.getElementById('trip').open);
    await p.evaluate(() => { document.getElementById('drive').open = true; });
    await p.selectOption('#tripFrom', '臺中車站');
    await run(p);
    const soon = await leaveAt(p, '08:00'), saved = calendar(p);
    await waitFor(p, () => /正在讀取沿途公告與加油站/.test(document.getElementById('tripNotice').innerText));
    const held = await p.isDisabled('#tripIcs');
    free();
    const whole = await saved;
    ok('30 公告還沒讀完就按「加入行事曆」：等讀完、時刻重排好才存', held && soon.roads === '' && whole.list.join() === cal.list.join() && /南安瀑布路段/.test(whole.events[0].say) && !(await p.isDisabled('#tripIcs')), JSON.stringify([held, soon, whole.list]));
    const box = await p.evaluate(() => { const d = document.getElementById('trip'); return { side: d.scrollWidth - d.clientWidth, tap: Math.min(...[...document.querySelectorAll('#tripRoads summary')].map((e) => e.getBoundingClientRect().height)) }; });
    ok('30 小手機：公告不左右溢出，展開的那一行好點', box.side <= 0 && box.tap >= 24, JSON.stringify(box));
    if (OUT) { await p.evaluate(() => document.getElementById('tripRoads').scrollIntoView()); await p.screenshot({ path: `${OUT}/weather-trip-roads-mobile.png` }); }
    ok('30 手機無 JS 錯誤', phone.errors.length === 0, phone.errors.slice(0, 3).join(' | '));
    await phone.ctx.close();
    const old = await open(browser, '#trip=sunmoonlake', { ...small, net: { service: true, cwa: true, leg: legs(), events: events.map((r) => ({ ...r, modDttm: tpe(Date.now() - 7 * 3600e3).slice(0, 19).replace('T', ' ') + '.0' })) } });
    await start(old.page, '臺中車站');
    const stale = await leaveAt(old.page, '08:00');
    ok('30 清單太久沒更新：寫明讀不到，不拿舊公告算等候', /公告暫時讀不到/.test(stale.roads) && /13:00回到臺中車站/.test(stale.home) && !/等放行/.test(stale.home), JSON.stringify(stale));
    await old.ctx.close();
  });

  // 行程視窗的讀取、等待與操作，第 31 段起共用
  const day = (d) => tpe(Date.now() + d * 864e5).slice(0, 10), md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)} 週${'日一二三四五六'[new Date(`${d}T00:00Z`).getUTCDay()]}`;
  const look = (p) => p.evaluate(() => {
    const t = (id) => { const e = document.getElementById(id); return e.hidden || !e.offsetHeight ? '' : e.innerText.replace(/\s+/g, ' ').trim(); }, v = (id) => document.getElementById(id).value;
    return { title: t('tripTitle'), notice: t('tripNotice'), row: t('tripShareRow'), tick: document.getElementById('tripShareFrom').checked, from: v('tripFrom'), own: localStorage.getItem('tw3d-from-v1'), list: localStorage.getItem('tw3d-trip-v1'), shared: t('tripShared'), msg: t('driveMessage'), depart: v('tripDepart'), stay: v('tripStay'), last: v('tripLast'), aim: v('tripAim'), home: t('tripHome'), note: t('tripAimNote'), top: document.getElementById('trip').scrollTop,
      nights: [...document.querySelectorAll('#tripSky .night select')].map((e) => e.selectedOptions[0].text), rows: [...document.querySelectorAll('#tripSky li:not(.day,.night)')].map((e) => e.innerText.replace(/\s+/g, ' ')) };
  });
  // 等車程算完、摘要出現指定的字、沿途列到摘要的最後一刻
  const until = async (p, home) => {
    await waitFor(p, (h) => { const t = document.getElementById('tripHome').innerText, end = [...document.querySelectorAll('#tripSky time')].at(-1)?.innerText.slice(-5); return !document.getElementById('driveRoute').disabled && t.includes(h) && !/讀取/.test(document.getElementById('tripSkyNote').innerText) && end && t.includes(end); }, home);
    return look(p);
  };
  const pick = async (p, sel, value, home) => { await p.selectOption(sel, String(value)); return until(p, home); };
  // 按「加入行事曆」，讀回存下來的檔案；list 是「日期 起–訖 標題」
  const calendar = async (p) => {
    const [file] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#tripIcs')]);
    const o = readIcs(readFileSync(await file.path(), 'utf8'));
    return { ...o, name: file.suggestedFilename(), list: o.events.map((e) => `${e.a.slice(0, 10)} ${e.a.slice(11)}–${e.a.slice(0, 10) === e.b.slice(0, 10) ? '' : `${e.b.slice(0, 10)} `}${e.b.slice(11)} ${e.title}`), notice: await p.evaluate(() => document.getElementById('tripNotice').innerText) };
  };
  const copy = async (p, id) => { await p.evaluate(() => { window.__copied = ''; }); await p.click(id); await waitFor(p, () => window.__copied); return p.evaluate(() => window.__copied); };

  // 31. 分享完整行程：連結與文字帶上時刻與過夜、出發地要勾選（換了出發地要重新勾選）、日出、途中與走完才打開、看完換回自己的、整份收下、舊連結與壞連結
  part('31', async () => {
    const HOPS = ['sunmoonlake', 'hehuanshan_snow', 'taroko_gorge'], net = () => ({ service: true, cwa: true, leg: () => ({ duration: 14400 }) }), TRIP = `#trip=${HOPS.join()}`;
    const two = day(2), three = day(3);
    const clock = (rows) => rows.map((r) => r.match(/\d\d:\d\d/)[0]).join(), hash = (url) => url.slice(url.indexOf('#'));

    // 排一份：12:00 日月潭、改住日月潭、第二天 07:00 出發，11:00 合歡山、16:00 太魯閣；隔天 08:00 回家
    const a = await open(browser, TRIP, { net: net() }), p = a.page;
    await waitFor(p, () => document.getElementById('trip').open);
    const plain = await look(p), bare = await copy(p, '#tripShare');
    ok('31 舊連結照舊：不自動算車程，也沒有時刻可以分享', !a.hits.route.length && !plain.row && hash(bare) === TRIP && /只有站點。先計算車程/.test((await look(p)).notice), JSON.stringify([plain, bare]));
    await p.evaluate(() => { document.getElementById('drive').open = true; });
    await p.selectOption('#tripFrom', '臺中車站');
    await p.click('#driveRoute');
    await waitFor(p, () => document.getElementById('tripLong').innerText);
    await p.fill('#tripDepart', `${two}T08:00`);
    await pick(p, '#tripLast', 20, '分 2 天');
    await pick(p, '[data-night="0"]', 1, '分 3 天');
    const mine = await pick(p, '[data-wake="2"]', 7 * 3600, '12:00');
    const cut = await copy(p, '#tripShare'), cutNote = (await look(p)).notice, cutText = await copy(p, '#tripText');
    ok('31 沒勾選就不帶出發地，並說明時刻從哪裡算起', !/from|%E|back/.test(cut) && hash(cut) === `${TRIP}&at=${three}T07:00&stay=60&last=20&sleep=taroko_gorge` && cutNote.includes(`沒有帶出發地，時刻從 ${md(three)} 07:00 離開日月潭算起`), JSON.stringify([cut, cutNote, mine]));
    ok('31 文字行程沒勾選時從到第一站寫起，不提出發地', !/臺中/.test(cutText) && cutText.startsWith(`台灣 3D 地景行程（3 天）\n\n${md(two)}\n12:00 到日月潭，在附近過夜\n\n${md(three)}\n07:00 從日月潭出發\n11:00 到合歡山武嶺，12:00 離開\n16:00 到太魯閣峽谷，在附近過夜\n\n${md(day(4))}\n08:00 離開太魯閣峽谷，回程\n\n`) && cutText.endsWith(cut), cutText);
    await p.check('#tripShareFrom');
    const full = await copy(p, '#tripShare'), fullNote = (await look(p)).notice, fullText = await copy(p, '#tripText');
    ok('31 勾選後帶上車站，寫明帶了什麼', hash(full) === `${TRIP}&at=${two}T08:00&stay=60&last=20&sleep=sunmoonlake.0700,taroko_gorge&from=${encodeURIComponent('臺中車站')}` && fullNote.includes(`帶了 ${md(two)} 08:00 從臺中車站出發、分 3 天過夜的安排`), JSON.stringify([full, fullNote]));
    ok('31 文字行程勾選後有出門與回到家', fullText.includes(`${md(two)}\n08:00 從臺中車站出發\n12:00 到日月潭`) && /08:00 從太魯閣峽谷出發\n12:00 回到臺中車站/.test(fullText), fullText);
    const [file] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('#tripGpx')]), gpx = await (await import('fs')).promises.readFile(await file.path(), 'utf8');
    ok('31 GPX 航點寫上各站時刻，不含出發地的航點', gpx.includes(`${md(three)} 11:00 到合歡山武嶺，12:00 離開`) && (gpx.match(/<wpt /g) || []).length === 3 && !/臺中|from=/.test(gpx), gpx.slice(0, 900));
    ok('31 分享端無 JS 錯誤', a.errors.length === 0, a.errors.slice(0, 3).join(' | '));

    // 另一個人打開
    const b = await open(browser, hash(full), { net: net() }), q = b.page, seen = await until(q, '分 3 天');
    await waitFor(q, () => document.getElementById('trip').scrollTop > 0);
    ok('31 打開就算出同一份：出發地、時刻、過夜、第二天的出發時間都一樣', seen.rows.join() === mine.rows.join() && seen.nights.join() === '日月潭,太魯閣峽谷' && seen.from === '臺中車站' && seen.depart === `${two}T08:00` && seen.last === '20' && seen.home === mine.home && seen.tick && !seen.shared, JSON.stringify([mine, seen]));
    ok('31 不改對方記住的出發地與行程', seen.own === null && seen.list === null, JSON.stringify([seen.own, seen.list]));
    ok('31 對方再分享，得到同一個連結', await copy(q, '#tripShare') === full);
    // 整份收下
    await q.click('#tripMerge');
    const taken = await until(q, '分 3 天');
    ok('31 自己還沒有行程時加入：時刻與過夜一起留下', taken.title === '我的行程' && taken.rows.join() === mine.rows.join() && taken.list === JSON.stringify(HOPS) && taken.own === null, JSON.stringify(taken));
    await q.click('#tripClose');
    await q.click('#tripOpen');
    ok('31 關掉再打開仍在', (await until(q, '分 3 天')).rows.join() === mine.rows.join());

    // 「去哪」改了出發地：不再用連結帶來的車站，也不沿用勾選
    await q.click('#tripClose');
    await q.evaluate(() => { const e = document.getElementById('goFrom'); e.value = '屏東車站'; e.dispatchEvent(new Event('change', { bubbles: true })); });
    await q.click('#tripOpen');
    const moved = await look(q);
    ok('31 在「去哪」改了出發地，行程跟著換，勾選取消', moved.from === '屏東車站' && moved.own === '屏東車站' && !moved.tick, JSON.stringify(moved));

    // 自己有行程時看別人的，看完換回來
    await q.selectOption('#tripFrom', '花蓮車站');
    await q.click('#driveRoute');
    await until(q, '花蓮車站');
    await q.fill('#tripDepart', `${three}T09:00`);
    await until(q, '09:00');
    const before = await pick(q, '[data-night="0"]', 1, '分 3 天');
    await q.evaluate((h) => { location.hash = h; }, `#trip=${HOPS[1]},${HOPS[0]}&at=${two}T10:00&stay=0`);
    const other = await until(q, '10:00 出發，不停留');
    ok('31 看別人的行程用別人的設定；沒帶出發地的從第一站算起', other.from === '' && other.rows.length === 2 && clock(other.rows) === '10:00,14:00' && other.own === '花蓮車站' && /只會附加未重複的站點/.test(other.notice) && !other.tick, JSON.stringify(other));
    await q.click('#tripClose');
    await q.click('#tripOpen');
    const back = await look(q);
    await q.click('#driveRoute');
    const again = await until(q, '分 3 天');
    ok('31 回到自己的行程：出發地、時刻與改過的過夜都還在', back.title === '我的行程' && back.from === '花蓮車站' && again.depart === `${three}T09:00` && again.stay === '60' && again.rows.join() === before.rows.join() && again.nights.join() === before.nights.join(), JSON.stringify([before, back, again]));

    // 已經在路上、已經走完、看不懂的
    const ago = (h) => tpe(Date.now() - h * 36e5).slice(0, 16), go = (h) => q.evaluate((x) => { location.hash = x; }, h);
    await go(`${TRIP}&at=${ago(3)}&stay=60`);
    const road = await until(q, ago(3).slice(11));
    ok('31 已經出發的行程照原本的時刻列出，過了的站寫明', road.depart === ago(3) && /已經在路上，照原本的時刻列出/.test(road.shared) && road.rows[0].includes(ago(3).slice(11)) && /時刻已過|°C/.test(road.rows[0]), JSON.stringify(road));
    await go(`${TRIP}&at=${ago(240)}&stay=60&last=20&sleep=${HOPS[1]}.0700`);
    const over = await until(q, '出發，');
    ok('31 走完的行程改成下一個同一時刻，並寫明原本是哪一天', over.depart > ago(0) && over.depart < ago(-25) && over.depart.slice(11) === ago(240).slice(11) && over.shared.includes(`這份行程 ${md(ago(240).slice(0, 10))} ${ago(240).slice(11)} 出發，已經走完了`) && over.nights.join() === '合歡山武嶺', JSON.stringify(over));
    await q.fill('#tripDepart', `${three}T07:00`);
    ok('31 自己改了出發時間，那句說明就收起來', (await until(q, '07:00 出發')).shared === '');
    await go(`${TRIP}&at=2026-99-99T08:00&stay=7&last=99&sleep=nope,${HOPS[1]}.9999&aim=dawn.nope.2026-01-01&from=${encodeURIComponent('火星')}&back=0`);
    const odd = await until(q, '出發，每站停留 1 小時') .catch(() => null) || await look(q);
    await go(`${TRIP}&at=${two}T08:00&stay=&last=&aim=constructor.${HOPS[0]}.${two}`);
    const empty = await until(q, '出發，');
    ok('31 空白的停留時間用預設，不是日出日落的項目略過', empty.stay === '60' && empty.last === '0' && empty.aim === '' && empty.shared === '', JSON.stringify(empty));
    ok('31 看不懂的項目略過，站點照樣能看', odd.stay === '60' && odd.last === '0' && odd.aim === '' && odd.from === '' && odd.depart === '' && odd.rows.length === 3, JSON.stringify(odd));
    // 住下來等明天的日出：人已經到了，還沒走完。改了分天就不是原本那一份
    const left = ago(8);
    await go(`#trip=${HOPS[0]},${HOPS[1]}&at=${left}&stay=60&last=20&sleep=${HOPS[1]}&aim=dawn.${HOPS[1]}.${day(1)}`);
    await waitFor(q, () => /時預報|日預報/.test(document.getElementById('tripAimNote').innerText) && !/讀取/.test(document.getElementById('tripSkyNote').innerText)); // 沿途列的最後一刻是日出，不是抵達
    const nap = await look(q);
    ok('31 在最後一站等明天的日出，前一天打開算在路上', nap.depart === left && /已經在路上/.test(nap.shared) && nap.aim === `dawn ${HOPS[1]}`, JSON.stringify(nap));
    const redo = await pick(q, '#tripLast', 0, '出發，');
    ok('31 在路上的行程改了分天、換了出發時間，那句說明收起來', redo.depart !== left && redo.shared === '', JSON.stringify(redo));
    await go(`#trip=${HOPS[1]},${HOPS[2]}&at=${ago(240)}&stay=60&aim=dawn.${HOPS[1]}.${day(-10)}`);
    const late = await until(q, '出發，');
    ok('31 走完的行程，第一站的日出也還是請對方選出發地，不寫過了的日期', /已經走完了。下面改成 .+ 同一時刻出發。這份行程要在合歡山武嶺看日出。選自己的出發地/.test(late.shared), JSON.stringify(late));
    await go(TRIP);
    await waitFor(q, () => document.querySelectorAll('#tripStops li').length === 3);
    const old = await look(q);
    ok('31 看過完整的再看舊連結：用自己的出發地', old.title === '分享的行程' && old.from === '花蓮車站' && !old.row, JSON.stringify(old));
    ok('31 收到端無 JS 錯誤', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
    await b.ctx.close();

    // 新分頁直接打開連結，自己原本就有行程與出發地
    const d = await open(browser, '', { net: net() }), n = d.page;
    await n.evaluate((l) => { localStorage.setItem('tw3d-trip-v1', JSON.stringify(l)); localStorage.setItem('tw3d-from-v1', '花蓮車站'); }, [HOPS[2], HOPS[1]]);
    await n.goto(n.url().split('#')[0] + hash(full));
    await n.reload();
    const guest = await until(n, '分 3 天');
    await n.click('#tripClose');
    await n.click('#tripOpen');
    const host = await look(n);
    ok('31 新分頁看完連結，回到自己的行程是自己的設定', guest.tick && guest.rows.join() === mine.rows.join() && host.title === '我的行程' && host.from === '花蓮車站' && host.depart === '' && host.stay === '60' && host.last === '0' && !host.tick, JSON.stringify([guest, host]));
    await n.evaluate((x) => { location.hash = x; }, hash(full));
    await until(n, '分 3 天');
    await n.selectOption('#tripFrom', '屏東車站');
    const swap = await look(n);
    await n.click('#driveRoute');
    await until(n, '屏東車站');
    const safe = await copy(n, '#tripShare');
    ok('31 對方改選自己的出發地：要自己再勾選，不會跟著帶出去', !swap.tick && swap.own === '屏東車站' && !/from=/.test(safe) && /沒有帶出發地/.test((await look(n)).notice), JSON.stringify([swap, safe]));
    ok('31 新分頁無 JS 錯誤', d.errors.length === 0, d.errors.slice(0, 3).join(' | '));
    await d.ctx.close();

    // 日出：帶出發地時照同一天；要趕的是第一站又沒帶出發地時，請對方選自己的
    await p.evaluate((h) => { location.hash = h; }, `#trip=${HOPS[1]},${HOPS[2]}`);
    await waitFor(p, () => document.querySelectorAll('#tripStops li').length === 2);
    ok('31 換看另一份連結：帶上出發地要重新勾選', !(await look(p)).tick);
    await p.click('#driveRoute');
    await waitFor(p, () => !document.getElementById('driveRoute').disabled && document.getElementById('tripAim').options.length > 1);
    await p.check('#tripShareFrom');
    await pick(p, '#tripLast', 0, '出發，');
    await p.selectOption('#tripAim', `dawn ${HOPS[1]}`);
    await waitFor(p, () => /時預報|日預報/.test(document.getElementById('tripAimNote').innerText));
    await p.click('#tripDays button:nth-child(3)');
    await waitFor(p, () => document.querySelector('#tripDays button:nth-child(3)')?.getAttribute('aria-pressed') === 'true' && !/讀取/.test(document.getElementById('tripSkyNote').innerText));
    const rise = await look(p), sunrise = await copy(p, '#tripShare'), sunCut = (await p.uncheck('#tripShareFrom'), await copy(p, '#tripShare')), want = (await look(p)).notice, sunText = await copy(p, '#tripText');
    const c = await open(browser, hash(sunrise), { mobile: true, viewport: { width: 320, height: 640 }, net: net() }), r = c.page;
    await waitFor(r, () => /時預報|日預報/.test(document.getElementById('tripAimNote').innerText));
    const same = await until(r, '出發，');
    ok('31 一起分享要趕的日出：對方看到同一天、同一個出發時刻', /&aim=dawn\.hehuanshan_snow\.\d{4}-\d\d-\d\d&from=/.test(sunrise) && same.aim === rise.aim && same.depart === rise.depart && same.rows.join() === rise.rows.join() && same.note === rise.note, JSON.stringify([sunrise, rise, same]));
    const box = await r.evaluate(() => { const d = document.getElementById('trip'), l = document.getElementById('tripShareFromRow').getBoundingClientRect(), e = document.getElementById('tripText').getBoundingClientRect(); return { side: d.scrollWidth - d.clientWidth, tall: Math.min(l.height, e.height) }; });
    ok('31 小手機：分享那一列不左右溢出、好點', box.side <= 0 && box.tall >= 40, JSON.stringify(box));
    if (OUT) { await r.evaluate(() => { document.getElementById('trip').scrollTop = 0; }); await r.screenshot({ path: `${OUT}/weather-trip-share-mobile.png` }); }
    const date = rise.note.match(/\d+\/\d+ 週./)?.[0];
    ok('31 沒帶出發地：說明對方要選自己的出發地；文字仍寫幾點看日出', /&aim=dawn\.hehuanshan_snow\./.test(sunCut) && !/from/.test(sunCut) && /\d\d:\d\d 到合歡山武嶺，\d\d:\d\d 看日出，\d\d:\d\d 離開/.test(sunText) && /沒有帶出發地，時刻從 .+ 離開合歡山武嶺算起/.test(want), JSON.stringify([sunCut, want, sunText]));
    await r.evaluate((h) => { location.hash = h; }, hash(sunCut));
    await waitFor(r, () => !document.getElementById('tripShared').hidden);
    const wish = await until(r, '出發，');
    await r.selectOption('#tripFrom', '屏東車站');
    await r.click('#driveRoute');
    await waitFor(r, () => /時預報|日預報/.test(document.getElementById('tripAimNote').innerText));
    const go2 = await until(r, '屏東車站');
    ok('31 對方選了自己的出發地，就改成趕同一天的日出', wish.shared.includes(`要在合歡山武嶺看 ${date}的日出`) && wish.aim === '' && go2.aim === `dawn ${HOPS[1]}` && go2.note.includes(`${date}日出`) && go2.shared === '' && go2.own === '屏東車站', JSON.stringify([date, wish, go2]));
    await r.click('#tripMerge');
    const kept = await until(r, '屏東車站');
    ok('31 選了自己的出發地再加入：日出的安排留著', kept.title === '我的行程' && kept.aim === go2.aim && kept.depart === go2.depart && kept.rows.join() === go2.rows.join(), JSON.stringify([go2, kept]));
    // 只有一站、沒帶出發地：還不能算車程，直接說明
    await r.evaluate((h) => { location.hash = h; }, `#trip=${HOPS[1]}&stay=60&aim=dawn.${HOPS[1]}.${day(2)}`);
    await waitFor(r, () => document.querySelectorAll('#tripStops li').length === 1);
    const single = await look(r);
    ok('31 只有一站的日出：請對方選出發地', single.from === '' && single.msg.includes(`看 ${md(day(2))}的日出。選自己的出發地`), JSON.stringify(single));
    ok('31 手機無 JS 錯誤', c.errors.length === 0, c.errors.slice(0, 3).join(' | '));
    await c.ctx.close();
    await a.ctx.close();

    // 我的位置：不能勾選，連結與文字都沒有座標
    const h = await open(browser, TRIP, { net: net(), geo: { longitude: 120.64781, latitude: 24.17862 } }), w = h.page;
    await waitFor(w, () => document.getElementById('trip').open);
    await w.evaluate(() => { document.getElementById('drive').open = true; });
    await w.selectOption('#tripFrom', 'here');
    await w.click('#driveRoute');
    await until(w, '回到目前位置');
    const here = [await copy(w, '#tripShare'), await copy(w, '#tripText'), (await look(w)).notice, (await look(w)).row], off = await w.isDisabled('#tripShareFrom');
    ok('31 我的位置：不能勾選，連結與文字都不含座標', off && /目前位置不會帶進連結/.test(here[3]) && /目前位置不會帶進連結/.test(here[2]) && !/120\.6|24\.1|目前位置|from/.test(here[0] + here[1]), JSON.stringify(here));
    ok('31 我的位置無 JS 錯誤', h.errors.length === 0, h.errors.slice(0, 3).join(' | '));
    await h.ctx.close();
  });

  // 32. 行程設定留在瀏覽器（自己的）：重開網頁照上次的安排算出來、自動的仍是自動、停留與回程、已出發與走完的、途中的日出、我的位置不記座標
  const keeper = async () => {
    const a = await open(browser, '', { net: { service: true, cwa: true, leg: () => ({ duration: 14400 }) }, geo: { longitude: 120.64781, latitude: 24.17862 } }), { page: p, hits } = a;
    const store = (key, value) => p.evaluate(([k, v]) => { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); return v; }, [key, value]), kept = () => store('tw3d-plan-v1');
    const again = async (hash = '') => { await p.goto('about:blank'); await p.goto(BASE + hash, { waitUntil: 'load' }); await waitFor(p, () => window.__tw3d?.map.getSource('spots')); hits.route.length = 0; };
    const compute = async (home) => { await p.evaluate(() => { document.getElementById('drive').open = true; }); await p.click('#driveRoute'); return until(p, home); };
    // 打開自己的行程：mine 等它自己算完；quiet 是不該自己算的，多等一下再看
    const mine = async (home) => { await p.click('#tripOpen'); return until(p, home); };
    const quiet = async () => { await p.click('#tripOpen'); await p.waitForTimeout(1500); return { ...await look(p), asked: hits.route.length || await p.isDisabled('#driveRoute') }; };
    const save = (trip, set) => store('tw3d-trip-v1', JSON.stringify(trip)).then(() => store('tw3d-plan-v1', JSON.stringify({ at: 0, stay: 60, last: 0, sleep: {}, wake: {}, aim: '', day: null, typed: false, trip, from: '花蓮車站', back: true, ...set })));
    return { ...a, p, store, kept, again, compute, mine, quiet, save };
  };
  const STOPS = ['sunmoonlake', 'hehuanshan_snow', 'taroko_gorge'], secOf = (s) => Date.parse(`${s}:00+08:00`) / 1000, agoOf = (h) => tpe(Date.now() - h * 36e5).slice(0, 16);
  part('32', async () => {
    const a = await keeper(), { p, hits, net, store, kept, again, compute, mine, quiet, save } = a, two = day(2);
    await store('tw3d-trip-v1', JSON.stringify(STOPS));
    await again();
    const none = await quiet();
    ok('32 還沒算過車程的行程，打開時不自動算', none.depart === '' && none.rows.length === 0 && !none.asked && await kept() === null, JSON.stringify(none));

    // 自動安排的
    await p.evaluate(() => { document.getElementById('drive').open = true; });
    await p.selectOption('#tripFrom', '臺中車站');
    await p.click('#driveRoute');
    await waitFor(p, () => document.getElementById('tripLong').innerText);
    await p.fill('#tripDepart', `${two}T08:00`);
    const one = await pick(p, '#tripLast', 20, '分 2 天');
    await again();
    const back = await mine('分 2 天');
    ok('32 重開網頁再打開行程：直接算出上次那一份，視窗停在最上面', back.title === '我的行程' && back.from === '臺中車站' && back.depart === `${two}T08:00` && back.last === '20' && back.rows.join() === one.rows.join() && back.nights.join() === one.nights.join() && back.shared === '' && back.top === 0 && !back.tick && hits.route.length === 1, JSON.stringify([one, back, hits.route.length]));
    ok('32 自動安排的過夜，改了出發時間仍跟著調整', !(await p.isVisible('#tripLong button')) && (await (await p.fill('#tripDepart', `${two}T14:00`), until(p, '分 3 天'))).nights.join() === '日月潭,太魯閣峽谷', JSON.stringify(await look(p)));
    await p.fill('#tripDepart', `${two}T08:00`);
    await until(p, '分 2 天');

    // 自己改過第一晚與第二天的出發時間，第二晚仍是自動的
    await pick(p, '[data-night="0"]', 1, '分 3 天');
    const own = await pick(p, '[data-wake="2"]', 7 * 3600, '分 3 天'), mark = await kept();
    await again();
    const same = await mine('分 3 天');
    ok('32 自己改過的過夜與第二天出發時間都還在', same.rows.join() === own.rows.join() && same.nights.join() === own.nights.join() && await p.isVisible('#tripLong button') && await kept() === mark, JSON.stringify([own, same, mark, await kept()]));
    const less = await pick(p, '#tripStay', 0, '不停留');
    ok('32 沒改過的那一晚仍是自動的：停留縮短就不用住', less.nights.join() === '日月潭' && less.home.startsWith('分 2 天'), JSON.stringify(less));
    await pick(p, '#tripStay', 30, '停留 30');
    await p.uncheck('#tripReturn');
    await again();
    const way = await mine('到太魯閣峽谷');
    ok('32 停留時間與不算回程也留著，取消回程後沒有重算就關掉也一樣', way.stay === '30' && !(await p.isChecked('#tripReturn')) && way.rows.at(-1).includes('15:30') && way.nights.join() === '日月潭', JSON.stringify(way));

    // 往回推的出發時間仍會跟著改
    await p.check('#tripReturn');
    await compute('出發');
    await pick(p, '#tripLast', 0, '出發');
    await p.selectOption('#tripAim', `dusk ${STOPS[1]}`);
    await waitFor(p, () => /時預報|日預報/.test(document.getElementById('tripAimNote').innerText));
    const set = await until(p, '出發');
    await again();
    await p.click('#tripOpen');
    await waitFor(p, () => /時預報|日預報/.test(document.getElementById('tripAimNote').innerText));
    const dusk = await until(p, '出發'), quick = await pick(p, '#tripStay', 0, '不停留');
    ok('32 要趕的日落與往回推的出發時間都在，改停留後重新往回推', dusk.aim === `dusk ${STOPS[1]}` && dusk.depart === set.depart && dusk.note === set.note && quick.aim === dusk.aim && quick.depart > dusk.depart, JSON.stringify([set, dusk, quick]));

    // 已經出發、走完
    const left = agoOf(3), old = agoOf(240);
    await save(STOPS, { at: secOf(left) });
    await again();
    const road = await mine(left.slice(11));
    ok('32 已經出發的照原本時刻列出，記的仍是原本的出發時間', road.depart === left && /已經在路上，照原本的時刻列出/.test(road.shared) && JSON.parse(await kept()).at === secOf(left), JSON.stringify([road, await kept()]));
    await save(STOPS, { at: secOf(old) });
    await again();
    const over = await mine('出發');
    ok('32 走完的改成下一個同一時刻，下次就記新的', /已經走完了/.test(over.shared) && over.depart > agoOf(0) && over.depart.slice(11) === old.slice(11) && JSON.parse(await kept()).at === secOf(over.depart), JSON.stringify([over, await kept()]));

    // 途中的日出：比原本慢一些、那一刻之前到得了的照樣列；到不了的寫明，不改成別天
    const gone = agoOf(1), sun = await p.evaluate(async (id) => {
      const T = window.__tw3d, s = T.SPOTS.find((x) => x.id === id);
      for (let k = 0; k < 7; k++) { const { sea, date } = await T.dawnLight(s.lat, s.lon, s.elev, new Date(Date.now() + k * 864e5), 60); if (date && sea.date > Date.now() + 36e5) return Math.round((date - sea.date < 18e4 ? sea.date : date) / 6e4) * 60; }
    }, STOPS[1]), chase = { at: secOf(gone), stay: 0, aim: `dawn ${STOPS[1]}`, day: Math.floor((sun + 28800) / 86400) };
    const ride = async (late) => { net.leg = () => ({ duration: (sun + late - secOf(gone)) / 2 }); await save(STOPS.slice(0, 2), chase); await again(); return mine(gone.slice(11)); };
    const near = await ride(-600), miss = await ride(1200);
    ok('32 在路上趕日出：早 10 分鐘到仍照列，出發時間不變', near.aim === chase.aim && near.depart === gone && /已經在路上/.test(near.shared) && !/趕不上/.test(near.shared), JSON.stringify([gone, sun, near]));
    ok('32 在路上趕不到日出：寫明趕不上，出發時間不變、不改成別天', miss.aim === '' && miss.depart === gone && /已經在路上.*合歡山武嶺的日出趕不上了。$/.test(miss.shared), JSON.stringify([gone, sun, miss]));
    net.leg = () => ({ duration: 14400 });

    // 我的位置：只記得選了它
    await save(STOPS, { at: secOf(`${two}T08:00`), stay: 30, last: 20 });
    await again();
    await mine('回到花蓮車站');
    await p.selectOption('#tripFrom', 'here');
    await p.click('#driveRoute');
    await waitFor(p, () => document.querySelector('#tripSky li:not(.day)')?.innerText.includes('目前位置')); // 換出發地前後的時刻剛好相同
    const here = await until(p, '回到目前位置'), saved = await p.evaluate(() => JSON.stringify(localStorage));
    await again();
    const wait = await quiet(), found = await compute('回到目前位置');
    ok('32 我的位置：不記座標，打開時不自動定位，按了才照上次的時刻算', !/120\.6|24\.1/.test(saved) && wait.from === 'here' && !wait.asked && /按「計算車程」定位/.test(wait.msg) && found.depart === `${two}T08:00` && found.rows.join() === here.rows.join(), JSON.stringify([saved, wait, found]));
    await save(STOPS, { at: secOf(left), last: 20, from: 'here' });
    await again();
    await quiet();
    const fresh = await compute('回到目前位置');
    ok('32 從我的位置出發、已經在路上的：從現在的位置重新算並寫明', fresh.depart === '' && /已經在路上。當時的位置沒有記下來，改從目前位置重新算/.test(fresh.shared) && !fresh.home.includes(`${left.slice(11)} 出發`), JSON.stringify([left, fresh]));
    ok('32 無 JS 錯誤', a.errors.length === 0, a.errors.slice(0, 3).join(' | '));
    await a.ctx.close();
  });

  // 33. 行程設定留在瀏覽器（和別人的）：看完整連結、只有站點的連結、在裡面換出發地都不改掉自己的；換出發地與站點；加入別人的；清空與壞資料
  part('33', async () => {
    const a = await keeper(), { p, net, store, kept, again, compute, mine, quiet, save } = a, two = day(2), three = day(3);
    await store('tw3d-from-v1', '臺中車站');
    await save(STOPS, { at: secOf(`${two}T08:00`), last: 20, sleep: { sunmoonlake: true }, wake: { 2: 25200 }, from: '臺中車站' });
    await again();
    const own = await mine('分 3 天'), mark = await kept(), link = await copy(p, '#tripShare');

    // 新分頁直接打開別人的連結，再回到自己的
    await again(`#trip=${STOPS[2]},${STOPS[1]}&at=${three}T10:00&stay=0`);
    const other = await until(p, '10:00 出發，不停留'), hold = await kept();
    await p.click('#tripClose');
    const home = await mine('分 3 天');
    ok('33 看別人的行程不改掉自己這份，回來直接算出自己的', other.title === '分享的行程' && hold === mark && home.title === '我的行程' && home.rows.join() === own.rows.join() && await copy(p, '#tripShare') === link, JSON.stringify([mark, hold, home]));

    // 只有站點的連結：在裡面算車程、改設定
    await again(`#trip=${STOPS[2]},${STOPS[1]}`);
    await waitFor(p, () => document.getElementById('trip').open);
    await compute('出發');
    const bare = await pick(p, '#tripStay', 0, '不停留'), hold2 = await kept();
    await p.click('#tripClose');
    const home2 = await mine('分 3 天');
    ok('33 在只有站點的連結裡算車程、改停留，也不改掉自己的', bare.title === '分享的行程' && hold2 === mark && home2.stay === '60' && home2.rows.join() === own.rows.join(), JSON.stringify([mark, hold2, bare, home2]));

    // 在別人的行程裡換出發地
    await again(`#trip=${STOPS[2]},${STOPS[1]}&at=${three}T10:00&stay=0`);
    await until(p, '10:00 出發，不停留');
    await p.selectOption('#tripFrom', '花蓮車站');
    const there = await compute('回到花蓮車站'), hold3 = await kept();
    await p.click('#tripClose');
    const home3 = await mine('分 3 天');
    await again();
    const home4 = await mine('分 3 天');
    ok('33 在別人的行程裡換出發地，只用在那一份；自己的重開後也照舊', there.own === '花蓮車站' && hold3 === mark && [home3, home4].every((x) => x.from === '臺中車站' && x.rows.join() === own.rows.join()), JSON.stringify([there, hold3, home3, home4]));

    // 換出發地、改站點
    await p.click('#tripClose');
    await p.evaluate(() => { const e = document.getElementById('goFrom'); e.value = '屏東車站'; e.dispatchEvent(new Event('change', { bubbles: true })); });
    const moved = await mine('屏東車站');
    ok('33 在「去哪」換了出發地，打開行程就用新的算', moved.from === '屏東車站' && moved.depart === `${two}T08:00`, JSON.stringify(moved));
    await store('tw3d-trip-v1', JSON.stringify(STOPS.slice(0, 2)));
    await again();
    const edited = await quiet(), redo = await compute('出發');
    ok('33 改過站點：不自動算；算了以後出發時間照舊，過夜重新安排', !edited.asked && edited.rows.length === 0 && redo.depart === `${two}T08:00` && redo.last === '20' && redo.nights.join() === '合歡山武嶺' && !(await p.isVisible('#tripLong button')), JSON.stringify([edited, redo]));

    // 站點全部移除，再整份加入別人的
    await p.evaluate(() => { document.querySelectorAll('#tripStops li').forEach(() => [...document.querySelectorAll('#tripStops li:first-child button')].at(-1).click()); });
    ok('33 站點全部移除，記住的安排一起清掉', (await look(p)).list === '[]' && await kept() === null, JSON.stringify([await look(p), await kept()]));
    const FULL = `#trip=${STOPS.join()}&at=${two}T08:00&stay=60&last=20&sleep=`;
    await again(`${FULL}${STOPS[1]}.0700`);
    await until(p, '分 2 天');
    await p.click('#tripMerge');
    const plain = await until(p, '分 2 天');
    await again();
    const plain2 = await mine('分 2 天');
    ok('33 加入沒帶出發地的行程：重開後仍從第一站算起，不換成記住的車站', plain.from === '' && plain2.from === '' && plain2.own === '屏東車站' && plain2.rows.join() === plain.rows.join() && plain2.rows[0].includes('08:00'), JSON.stringify([plain, plain2]));
    await p.evaluate(() => { document.querySelectorAll('#tripStops li').forEach(() => [...document.querySelectorAll('#tripStops li:first-child button')].at(-1).click()); });
    // 只有站點的連結，自己算過、排好過夜再加入
    await again(`#trip=${STOPS.join()}`);
    await waitFor(p, () => document.getElementById('trip').open);
    await compute('出發');
    await p.fill('#tripDepart', `${two}T08:00`);
    await pick(p, '#tripLast', 20, '分 2 天');
    const done = await pick(p, '[data-night="0"]', 1, '分 3 天');
    await p.click('#tripMerge');
    const join = await until(p, '分 3 天');
    await again();
    const join2 = await mine('分 3 天');
    ok('33 只有站點的連結，自己排好再加入：時刻與過夜一起留下', done.title === '分享的行程' && [join, join2].every((x) => x.title === '我的行程' && x.from === '屏東車站' && x.rows.join() === done.rows.join() && x.nights.join() === done.nights.join()), JSON.stringify([done, join, join2]));
    await p.evaluate(() => { document.querySelectorAll('#tripStops li').forEach(() => [...document.querySelectorAll('#tripStops li:first-child button')].at(-1).click()); });
    net.route = false;
    await again(`${FULL}${STOPS[0]}.0700,${STOPS[2]}&from=${encodeURIComponent('臺中車站')}`);
    await waitFor(p, () => /暫時無法回應/.test(document.getElementById('driveMessage').innerText));
    await p.click('#tripMerge');
    await waitFor(p, () => /暫時無法回應/.test(document.getElementById('driveMessage').innerText));
    net.route = true;
    await again();
    const lent = await mine('分 3 天');
    ok('33 加入時道路服務沒有回應：整份安排仍記著，重開後照樣算出來', lent.from === '臺中車站' && lent.own === '屏東車站' && lent.rows.join() === own.rows.join() && lent.nights.join() === '日月潭,太魯閣峽谷', JSON.stringify(lent));

    // 壞資料
    const odd = [];
    for (const text of ['trip=壞掉', JSON.stringify({ trip: STOPS, at: 0, stay: 61, last: 9, sleep: null, wake: {}, from: 'x' })]) { await store('tw3d-plan-v1', text); await again(); odd.push(await quiet()); }
    const plan = await compute('出發');
    ok('33 看不懂的設定略過，不自動算，行程照樣能算', odd.every((x) => !x.asked && x.from === '屏東車站' && x.stay === '60' && x.last === '0') && plan.aim === '' && plan.depart === '' && plan.rows.length >= 3 && JSON.parse(await kept()).stay === 60, JSON.stringify([odd, plan]));
    ok('33 無 JS 錯誤', a.errors.length === 0, a.errors.slice(0, 3).join(' | '));
    await a.ctx.close();
  });

  // 34. 行事曆檔：每段車程與每一站的時刻、過夜、日出日落、出發地與我的位置、識別碼、檔案程式讀不到、別人的行程、小手機。等放行的說明在第 30 段
  part('34', async () => {
    const a = await keeper(), { p, store, again, compute, mine, save } = a, [one, two, three] = [2, 3, 4].map(day), [lake, snow, gorge] = STOPS;
    await store('tw3d-from-v1', '花蓮車站');
    await save(STOPS, { at: secOf(`${one}T08:00`), last: 20, sleep: { [lake]: true }, wake: { 2: 25200 } });
    await again();
    const jam = !isWebkit(browser); // 擋得住模組載入的才試
    if (jam) await p.route('**/travel.js*', (r) => r.abort());
    const own = await mine('分 3 天');
    if (jam) {
      await p.click('#tripIcs');
      await waitFor(p, () => /匯出失敗/.test(document.getElementById('tripNotice').innerText));
      await p.unroute('**/travel.js*');
    }
    const bare = await calendar(p), url = await copy(p, '#tripShare');
    ok(`34 ${jam ? '檔案程式讀不到會說明，再按一次就好；' : ''}檔名與格式正確`, bare.name === '臺灣地景行程.ics' && bare.bad.length === 0, JSON.stringify([bare.name, bare.bad]));
    const plan = (home) => [`${one} 08:00–12:00 開車到日月潭`, `${one} 12:00–13:00 日月潭，在附近過夜`, `${two} 07:00–11:00 開車到合歡山武嶺`, `${two} 11:00–12:00 合歡山武嶺`, `${two} 12:00–16:00 開車到太魯閣峽谷`, `${two} 16:00–17:00 太魯閣峽谷，在附近過夜`, `${three} 08:00–12:00 開車回${home}`];
    ok('34 每段車程與每一站的時刻都和畫面一致，過夜的寫明', bare.list.join() === plan('出發地').join() && bare.notice.includes('共 7 件事') && own.rows.map((r) => r.match(/\d\d:\d\d/)[0]).join() === '08:00,12:00,07:00,11:00,16:00,08:00,12:00', JSON.stringify([bare.list, own.rows]));
    ok('34 說明有從哪裡開、多久、導航與這份行程的連結；地點與座標是目的地的', /^從日月潭出發，約 4 小時\n導航：https:\/\/www\.google\.com\/maps\/dir\/\?api=1&travelmode=driving&destination=24\.137,121\.275\n行程：/.test(bare.events[2].say) && bare.events.every((e) => e.say.endsWith(`行程：${url}`)) && bare.events[2].where === '南投縣仁愛鄉合歡山武嶺' && bare.events[2].geo === '24.137;121.275' && bare.events.filter((e) => e.say.includes('車程是估算的')).length === 1, JSON.stringify(bare.events[2]));
    ok('34 沒勾選：檔案裡沒有出發地的名字、位置與座標，並寫明', !/花蓮車站|花蓮市|23\.99|121\.60|from=/.test(bare.text) && /出發地只寫「出發地」/.test(bare.notice) && !bare.events.at(-1).where && !bare.events.at(-1).geo, JSON.stringify([bare.notice, bare.events.at(-1)]));
    const twin = await calendar(p);
    await p.check('#tripShareFrom');
    const full = await calendar(p);
    ok('34 勾選後寫出車站與回程導航', full.list.join() === plan('花蓮車站').join() && /^從花蓮車站出發/.test(full.events[0].say) && /花蓮車站$/.test(full.events.at(-1).where) && /destination=/.test(full.events.at(-1).say) && /from=/.test(full.events[0].say) && !/出發地/.test(full.notice), JSON.stringify([full.list, full.events.at(-1), full.notice]));
    ok('34 同一份重複匯出識別碼不變；內容不同就全部換新', twin.uids.join() === bare.uids.join() && !full.uids.some((x) => bare.uids.includes(x)), JSON.stringify([bare.uids, twin.uids, full.uids]));

    // 住在武嶺等隔天的日出；最後一站看日落
    await save(STOPS.slice(0, 2), { at: secOf(`${one}T08:00`), last: 20, aim: `dawn ${snow}`, day: null });
    await again();
    const rise = await mine('分 2 天'), dawn = await calendar(p), sun = rise.rows.find((r) => /看日出/.test(r)).match(/(\d\d):(\d\d)/), early = tpe(Date.UTC(2026, 0, 1, +sun[1], +sun[2] - 30) - TPE).slice(11, 16);
    const see = dawn.events.find((e) => /看日出/.test(e.title)), nap = dawn.events.find((e) => /合歡山武嶺，在附近過夜/.test(e.title));
    ok('34 前一天先到、隔天看日出：過夜與日出各一件，日出從前 30 分鐘開始', dawn.bad.length === 0 && see.title === `合歡山武嶺看日出（${sun[0]}）` && see.a.slice(11) === early && nap && nap.a < see.a && dawn.events[dawn.events.indexOf(see) + 1].a === see.b, JSON.stringify([rise.rows, dawn.list]));
    await p.selectOption('#tripAim', `dusk ${snow}`);
    await waitFor(p, () => /出發.*日落|日落.*時預報|日落.*日預報/s.test(document.getElementById('tripAimNote').innerText) && !/讀取/.test(document.getElementById('tripSkyNote').innerText));
    const fall = await look(p), dusk = await calendar(p), set = dusk.list.join().match(/看日落（(\d\d:\d\d)）/)?.[1], down = dusk.events.find((e) => /看日落/.test(e.title));
    ok('34 看日落：標題的時刻和畫面上的相同，時段包住日落', dusk.bad.length === 0 && fall.note.includes(set) && down.title.startsWith(`合歡山武嶺看日落（${set}）`) && down.a.slice(11) < set && down.b.slice(11) > set, JSON.stringify([fall.note, dusk.list]));

    // 我的位置
    await p.selectOption('#tripFrom', 'here');
    await compute('回到目前位置');
    const here = await calendar(p);
    ok('34 我的位置：檔案裡沒有自己的座標', here.bad.length === 0 && !/120\.6|24\.17|目前位置|我的位置/.test(here.text) && here.events.some((e) => /^從出發地出發/.test(e.say)) && /開車回出發地$/.test(here.list.at(-1)), JSON.stringify([here.list, here.notice]));

    // 還沒算車程時沒有按鈕；別人傳來的行程也能存
    await store('tw3d-plan-v1', '');
    await again(`#trip=${STOPS.join()}`);
    await waitFor(p, () => document.getElementById('trip').open);
    ok('34 還沒算車程：沒有「加入行事曆」', !(await p.isVisible('#tripIcs')));
    ok('34 無 JS 錯誤', a.errors.length === 0, a.errors.slice(0, 3).join(' | '));
    await a.ctx.close();
    const b = await open(browser, url.slice(url.indexOf('#')), { mobile: true, viewport: { width: 320, height: 640 }, net: { service: true, cwa: true, leg: () => ({ duration: 14400 }) } }), q = b.page;
    await until(q, '一天走得完');
    const got = await calendar(q), box = await q.evaluate(() => { const d = document.getElementById('trip'), r = document.getElementById('tripIcs').getBoundingClientRect(); return { side: d.scrollWidth - d.clientWidth, tall: r.height, right: r.right }; });
    ok('34 小手機打開別人的行程：從第一站開始存，按鈕好點、不左右溢出', got.bad.length === 0 && got.list.join() === [...plan('').slice(2, 5), `${two} 16:00–17:00 太魯閣峽谷`].join() && !/出發地/.test(got.text + got.notice) && box.side <= 0 && box.tall >= 40 && box.right <= 320, JSON.stringify([got.list, got.notice, box]));
    if (OUT) { await q.evaluate(() => { document.getElementById('trip').scrollTop = 0; }); await q.screenshot({ path: `${OUT}/weather-trip-calendar-mobile.png` }); }
    ok('34 手機無 JS 錯誤', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
    await b.ctx.close();
  });

  // 35. 沿途加油站：清單瘦身、哪裡 40 公里以上沒有開著的站、開到時有沒有開、去回與快速公路、行事曆檔、讀不到與小手機
  part('35', async () => {
    const T = (t) => secOf(`2026-12-28T${t}`), raw = (站名, over = {}) => ({ 站名, 營業中: '1', 無鉛92: 1, 無鉛95: 1, 無鉛98: 1, 超柴: 1, 經度: 121, 緯度: 24, 營業時間: '00:00-24:00', 地址: '山路1號', ...over });
    const many = [...Array(1500)].map((_, i) => raw(`平地${i}站`)), names = (list) => fuelStations([...many, ...list]).slice(1500);
    const kept = names([raw('關原站', { 無鉛98: 0, 營業時間: '09:00-18:00', 經度: 121.342222222, 緯度: 24.185 }), raw('金崙', { 地址: '賓茂路64號一樓(備註：12:00-13:30休息)' }), raw('無油站', { 無鉛92: 0, 無鉛95: 0, 無鉛98: 0 }), raw('停業站', { 營業中: '3' }), raw('清水服務區站'), raw('萬里達(加油站整修暫停營業)'), raw('加得利(115/12/01暫停營業)'), raw('建發沙田路(籌備中)'), raw('上順', { 地址: '柑園街1號(施工中限加柴油，以現場公告為主)' }), raw('流動站', { 營業時間: '     -     ' })]);
    const short = await Promise.resolve().then(() => fuelStations(many.slice(1))).then(() => false, () => true);
    ok('35 清單瘦身：停業、整修、籌備、沒賣汽油、服務區的不列；不賣的油與備註照寫；筆數太少當作讀不到', JSON.stringify(kept) === JSON.stringify([['關原站', 121.34222, 24.185, '09:00-18:00', '98', ''], ['金崙', 121, 24, '00:00-24:00', '', '12:00-13:30休息']]) && short, JSON.stringify(kept));

    // 直路：國道 20 公里，再一條 100 公里的山路（東經 120.7 到 121.7）
    const xs = [...Array(11)].map((_, i) => 120.7 + i / 10), way = (list) => list.map((x) => [x, 24]), fast = (back) => ({ name: '國道六號', ref: '6', distance: 2e4, duration: 1200, geometry: { coordinates: way(back ? [120.7, 120.5] : [120.5, 120.7]) } }), hill = (list) => ({ name: '', ref: '14', distance: 1e5, duration: 10800, geometry: { coordinates: way(list) } });
    const there = { duration: 12000, steps: [fast(), hill(xs)] }, back = { duration: 12000, steps: [hill([...xs].reverse()), fast(true)] };
    const at = (name, lon, hours, lacks = '', note = '', lat = 24) => [name, lon, lat, hours, lacks, note], foot = at('山口站', 120.71, '00:00-24:00'), mid = at('半山', 120.9, '06:00-19:00', '98', '12:00-13:30休息', 24.0045), pass = at('嶺下站', 121.4, '09:00-17:00'), far = at('谷底站', 121.2, '00:00-24:00', '', '', 24.0135);
    const PUMPS = [foot, mid, pass, far], trip = (legs, pumps, go) => dry(legs.map((l) => ({ s: l.duration, gates: [], fuel: beside(l, pumps) })), go.map(T)).map(({ i, km, from, to, shut }) => [i, Math.round(km), ...[from, to].map((x) => (x.one ? x.one[0] : x.fast ? '快速' : '端點')), shut.map((x) => x.one[0]).join('+')].join(' '));
    const seen = beside(there, PUMPS).by.map((x) => `${x.one[0]} ${x.km.toFixed(1)} ${Math.round(x.sec)} ${x.off.toFixed(1)}`);
    ok('35 離路線 1 公里內的才算，里程與時刻照路段推算', seen.join() === '山口站 21.0 1308 0.0,半山 40.0 3360 0.5,嶺下站 90.0 8760 0.0' && beside({ duration: 10800, steps: [hill([120.7, 120.71, 120.72, 121.7])] }, [pass]).by[0].km.toFixed(1) === '70.0', seen.join());
    const read = [[[there, back], PUMPS, ['08:00', '12:20']], [[there, back], PUMPS, ['02:00', '06:20']], [[there], PUMPS, ['14:36']], [[there], [pass], ['08:00']], [[there], [], ['08:00']], [[hill(xs)].map((s) => ({ duration: 10800, steps: [s] })), [foot], ['08:00']], [[there], [at('甲', 120.9, '05:00-01:00'), at('乙', 121.3, '05:00-01:00')], ['23:20']], [[there], [at('甲', 120.9, '05:00-01:00'), at('乙', 121.301, '05:00-01:00')], ['20:00']], [[there], [mid], ['11:20']], [[there], [mid], ['12:40']]].map((x) => trip(...x));
    ok('35 去回連起來看：同一站來回之間、還沒開、15 分鐘內打烊、下國道後、到終點、過半夜才打烊、剛好 40 公里、午休', JSON.stringify(read) === JSON.stringify([['0 50 半山 嶺下站 ', '0 60 嶺下站 嶺下站 ', '1 50 嶺下站 半山 '], ['0 179 山口站 半山 半山+嶺下站+嶺下站'], ['0 80 半山 端點 嶺下站'], ['0 70 快速 嶺下站 '], ['0 100 快速 端點 '], ['0 99 山口站 端點 '], ['0 80 甲 端點 乙'], ['0 40 甲 乙 '], ['0 100 快速 端點 半山'], ['0 80 半山 端點 ']]), JSON.stringify(read));

    const legs = () => { let n = 0; return () => (n++ % 2 ? back : there); }, look35 = (p) => p.evaluate(() => { const e = document.getElementById('tripFuel'), t = (x) => x?.innerText.replace(/\s+/g, ' ').trim() || ''; return { hidden: e.hidden, text: t(e), head: t(e.querySelector('h4')), list: [...e.querySelectorAll('li')].map(t), nav: [...e.querySelectorAll('li a')].map((a) => a.href) }; });
    const leave35 = async (p, t, want) => { await p.fill('#tripDepart', `${day(2)}T${t}`); await waitFor(p, ([v, w]) => document.querySelector('#tripSky time')?.innerText === v && document.getElementById('tripFuel').innerText.includes(w), [t, want]); return look35(p); };
    const begin = async (net, more = {}) => { const o = await open(browser, '#trip=sunmoonlake', { net: { service: true, cwa: true, leg: legs(), ...net }, ...more }); await waitFor(o.page, () => document.getElementById('trip').open); await o.page.evaluate(() => { document.getElementById('drive').open = true; }); await o.page.selectOption('#tripFrom', '臺中車站'); await o.page.click('#driveRoute'); await until(o.page, '回到臺中車站'); return o; };
    const { ctx, page: p, errors, hits } = await begin({ fuel: PUMPS });
    const am = await leave35(p, '08:00', '3 段');
    ok('35 行程列出每一段：幾點開到、營業時間、沒有的油、離路線多遠、備註，下一個在哪', am.head === '40 公里以上沒有開著的中油站：3 段' && /^過了半山站，50 公里 .*08:56 開到半山站（營業 06:00–19:00，沒有 98，離路線約 0\.5 公里，備註：12:00-13:30休息），先加好油。下一個是嶺下站（營業 09:00–17:00），.*10:26 到。 導航到半山站 ↗$/.test(am.list[0]) && /^過了嶺下站，60 公里 .*10:26 開到嶺下站.*下一個是回程再經過的嶺下站，.*13:14 到。/.test(am.list[1]) && /台塑石化體系查不到位置/.test(am.text), JSON.stringify(am));
    ok('35 導航到那一站的座標', am.nav[0] === 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=24.0045,120.9', am.nav.join());
    const cal = await calendar(p), oil = cal.events.map((e) => (e.say.match(/^加油：.*$/gm) || []).map((s) => s.slice(0, 26)));
    ok('35 加入行事曆：寫在開始沒有站的那段車程，不寫「明天」', cal.bad.length === 0 && oil.map((x) => x.length).join() === '2,0,1' && /加油：過了半山站，50 公里沒有開著的中油站。08:56 開到/.test(cal.events[0].say) && !/明天|後天/.test(cal.text), JSON.stringify([oil, cal.events[0].say]));
    const dawnish = await leave35(p, '02:00', '179'), pm = await leave35(p, '13:30', '129');
    ok('35 改成半夜出發：中間還沒開的不算，從最後一個開著的站算起', dawnish.list.length === 1 && /^過了山口站，179 公里 .*（24 小時營業），先加好油。下一個是半山站.*08:44 到。 中間 2 個站開到時都還沒開。/.test(dawnish.list[0]), JSON.stringify(dawnish.list));
    ok('35 下午出發：回程已經打烊的寫出幾點開到', pm.list.length === 2 && /^過了嶺下站，129 公里 .*下一個是山口站/.test(pm.list[1]) && /中間的嶺下站（營業 09:00–17:00）.*18:44 開到，已經或快要打烊。中間的半山站.*20:14 開到，已經或快要打烊。/.test(pm.list[1]), JSON.stringify(pm.list));
    ok('35 清單只讀一次，網址不帶行程', hits.fuel.length === 1 && /\/fuel$/.test(hits.fuel[0]), hits.fuel.join());
    ok('35 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();

    // 小手機：一開始讀不到，之後讀到
    const o = await begin({ fuel: false }, { mobile: true, viewport: { width: 320, height: 640 } }), q = o.page, none = await leave35(q, '08:00', '讀不到'), lost = await calendar(q);
    ok('35 讀不到：畫面與行事曆檔的第一段車程都寫明，時刻照算', none.text === '加油站資料暫時讀不到，上山前先加滿。' && lost.events.map((e) => /讀不到加油站資料/.test(e.say)).join() === 'true,false,false' && lost.list[0].includes('08:00–11:20'), JSON.stringify([none, lost.list, lost.events[0].say]));
    o.net.fuel = PUMPS;
    const again = await leave35(q, '08:10', '3 段'), box = await q.evaluate(() => { const d = document.getElementById('trip'); return { side: d.scrollWidth - d.clientWidth, tap: Math.min(...[...document.querySelectorAll('#tripFuel li a')].map((e) => e.getBoundingClientRect().height)) }; });
    ok('35 小手機：重算時再讀一次就有了，不左右溢出，導航連結好點', !/讀不到，/.test(again.text) && again.list.length === 3 && box.side <= 0 && box.tap >= 24, JSON.stringify([again.head, box]));
    if (OUT) { await q.evaluate(() => document.getElementById('tripFuel').scrollIntoView()); await q.screenshot({ path: `${OUT}/weather-trip-fuel-mobile.png` }); }
    ok('35 手機無 JS 錯誤', o.errors.length === 0, o.errors.slice(0, 3).join(' | '));
    await o.ctx.close();
    // 沒有 40 公里以上的空段就不佔位置
    const near = await begin({ fuel: [0, 1, 2, 3].map((k) => at(`路旁${k}站`, 120.8 + k * 0.29, '00:00-24:00')) });
    await waitFor(near.page, () => !document.getElementById('tripRoads').hidden || document.getElementById('tripFuel').hidden);
    ok('35 沿途都有站：不列', near.hits.fuel.length === 1 && (await look35(near.page)).hidden, JSON.stringify(await look35(near.page)));
    await near.ctx.close();
    // 一個站都沒有：畫面寫出發地的名字，行事曆檔沒勾「帶上出發地」就不能寫
    const hills = [{ duration: 10800, steps: [hill(xs)] }, { duration: 10800, steps: [hill([...xs].reverse())] }];
    let n = 0;
    const bare = await begin({ fuel: [], leg: () => hills[n++ % 2] }), lone = await leave35(bare.page, '08:00', '1 段'), saved = await calendar(bare.page), line = saved.events[0].say.match(/^加油：.*$/m)?.[0] || '';
    ok('35 行事曆檔沒帶上出發地時，加油那一行也不寫是哪裡', /^從臺中車站出發，200 公里.*一路到臺中車站都沒有。$/.test(lone.list[0]) && /^加油：從出發地出發，200 公里.*一路到出發地都沒有。$/.test(line) && !/臺中車站/.test(saved.text), JSON.stringify([lone.list, line]));
    await bare.ctx.close();
  });

  // 20. 稜線檔：每個導覽點與百岳都要有，座標或海拔改了要重烘；檔案讀不到時退回即時地形。另在手機寬度看名單
  part('20', async () => {
    const { ctx, page, errors } = await open(browser, '#cam=121.1,23.9,7,0,30&wx=dawn', { mobile: true });
    const bad = await page.evaluate(async () => {
      const get = async (f) => (await fetch(f)).json(), files = [await get('./dawn.json'), await get('./dusk.json')], { peaks } = await get('./peaks.json'), T = window.__tw3d;
      return [...T.SPOTS.map((s) => [s.short, s.lon, s.lat, Math.max(0, s.elev)]), ...peaks.map((p) => [p.name, p.lon, p.lat, p.h])].filter(([, lon, lat, h]) => files.some(({ points }) => { const r = points[`${lon.toFixed(4)},${lat.toFixed(4)}`]; return !r || r.length !== 72 || Math.abs(r[0] - h) > 0.51; })).map((x) => x[0]);
    });
    ok('20 東西兩側的稜線檔涵蓋每個導覽點與百岳，海拔一致（不符時執行 tools/bake-dawn.mjs）', bad.length === 0, bad.join('、'));
    const far = await page.evaluate(async () => { const T = window.__tw3d, s = T.SPOTS.find((x) => x.id === 'changhua_wind'); return (await T.dawnLight(s.lat, s.lon, 0, new Date('2026-12-22T17:00:00Z'))).delayMin; });
    ok('20 彰化外海的日出算進 100 公里外的中央山脈', far >= 7 && far <= 11, String(far));
    await waitFor(page, () => document.querySelectorAll('#wxPickList button').length);
    const m = await page.evaluate(() => { const e = document.getElementById('wxPick'); return { inside: !!e.closest('#wx'), open: e.open, over: document.documentElement.scrollWidth - innerWidth, seg: document.getElementById('wxSeg').scrollWidth - document.getElementById('wxSeg').clientWidth }; });
    ok('20 手機：名單在說明列裡、先收著，不撐寬畫面', m.inside && !m.open && m.over <= 0 && m.seg <= 0, JSON.stringify(m));
    await page.tap('#wxPick summary');
    await page.tap('#wxPickList button[data-spot=yushan]');
    await dawn(page);
    ok('20 手機點名單：開介紹卡，名單收起', await page.evaluate(() => document.getElementById('cardTitle').textContent.includes('玉山') && !document.getElementById('wxPick').offsetHeight));
    ok('20 無 JS 錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
    const alt = await browser.newContext(), p = await routable(await alt.newPage(), browser);
    await p.route('**/dawn.json*', (r) => r.fulfill({ status: 404, body: '' }));
    await p.goto(`${BASE}#cam=121,23.7,7,0,0`, { waitUntil: 'load' });
    await waitFor(p, () => window.__tw3d?.dawnLight);
    const live = await p.evaluate(async () => { const T = window.__tw3d, s = T.SPOTS.find((x) => x.id === 'sunmoonlake'); return (await T.dawnLight(s.lat, s.lon, s.elev, new Date('2026-12-22T17:00:00Z'), 90)).delayMin; });
    ok('20 稜線檔讀不到：改用即時地形，日月潭見光時刻相差不到 3 分鐘', Math.abs(live - 59) < 3, String(live));
    await alt.close();
  });
  await Promise.all(lanes);
}
