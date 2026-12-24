// 天氣：雷達回波、測站氣溫、雨量、風、一週預報，日出、日落、觀星地點、海況與「這天去哪」總覽貼在 3D 地形上；介紹卡顯示最近測站的現況與一週預報；行程顯示各站抵達時的預報。
// app.js 第一次用到時才以 import() 載入。資料是中央氣象署開放資料（AWS 公開資料集 cwaopendata，免金鑰、允許跨來源讀取）。
// 兩份測站檔合計約 2 MB，先取交通服務瘦身後的 /weather、/rain（各約 27 KB）；服務失聯時在瀏覽器用同一個函式直接讀署方檔案。
import { DAY_S, GATES, TPE, EARLY, blocked, clockAt, crewed, dateOf, dayOf, digging, hourAt, leave, nightly, plan, release, setStart, shut, start, startName, startOptions, startPlace, travel } from './車程.js?v=2.43.0';
import { along, astray, readNotices, renew, timing } from './沿途管制.js?v=2.43.0';
import { NAV, dateText, driveText, passed, wishText } from './行程分享.js?v=2.43.0';
import { DRY, beside, dry, stationName } from './加油站.js?v=2.43.0';

const CWA = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/';
const SERVICE = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ? '/traffic' : 'https://taiwan-3d-traffic.samhuang68.workers.dev';
const REFRESH = 300000; // 署方雷達與雨量每 10 分鐘更新，每 5 分鐘查一次
const MAX_AGE = 3 * 3600; // 觀測超過 3 小時的測站不顯示
const RAD = Math.PI / 180;

let C, map, $;
const S = { mode: null, token: 0, timer: 0, radar: null, points: [], popup: null, day: null, sun: {}, field: null, fieldId: 0 }; // day、sun.dawn、sun.dusk、sun.star、sun.sea、sun.go：預報圖、日出圖、日落圖、觀星圖、海況圖與總覽選的日子（臺灣時間的日序）

// 色階：[值, 顏色]。雷達色標由署方圖檔與同時刻的數值網格（O-A0059-001）逐格比對得出
const RADAR_RAMP = [[0, '#00ffff'], [7, '#007fff'], [14, '#0000ff'], [15, '#00ff00'], [25, '#009600'], [30, '#ffff00'], [35, '#ffc800'], [40, '#ff7800'], [45, '#ff0000'], [55, '#b40000'], [60, '#ff00ff'], [65, '#9600ff']];
const TEMP_RAMP = [[-6, '#8f7bff'], [0, '#6fb4ff'], [8, '#58d6d6'], [15, '#8ee57f'], [21, '#f4e06a'], [27, '#ffab4a'], [33, '#ff6242'], [38, '#ff3a6e']];
const WIND_RAMP = [[0, '#a9bccb'], [3.4, '#7fe0c0'], [8, '#ffe06a'], [10.8, '#ffab4a'], [17.2, '#ff5a42'], [28, '#d24bff']];
// 雨量分級用署方的 24 小時門檻：大雨 80、豪雨 200、大豪雨 350、超大豪雨 500 毫米
const RAIN_RAMP = [[0.5, '#a9ecff'], [10, '#5cb6ff'], [40, '#5be08a'], [80, '#ffe04f'], [200, '#ff8a3d'], [350, '#ff4a4a'], [500, '#d24bff']];
// 光害：全天人造光與自然夜空亮度比值的對數（以 10 為底）
const GLOW_RAMP = [[-0.5, '#050916'], [0, '#0b1a40'], [0.6, '#2f4fa8'], [1, '#a8477f'], [1.5, '#ff9447'], [2, '#ffe7a3']];

// 浪高：示性波高，公尺。0.6、1.5、2.5 是署方波浪統計小浪、中浪、大浪的界線
const WAVE_RAMP = [[0, '#a9d8ff'], [0.6, '#6fdcc4'], [1.5, '#ffe06a'], [2.5, '#ff9a3d'], [4, '#ff4f45'], [6, '#d24bff']];

const mix = (a, b, t) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')}`;
function rampColor(ramp, v) {
  if (v <= ramp[0][0]) return ramp[0][1];
  for (let i = 1; i < ramp.length; i++) {
    if (v <= ramp[i][0]) return mix(ramp[i - 1][1], ramp[i][1], (v - ramp[i - 1][0]) / (ramp[i][0] - ramp[i - 1][0]));
  }
  return ramp.at(-1)[1];
}

const num = (v, d = 1) => v.toFixed(d).replace(/^-(?=0(\.0+)?$)/, '').replace('-', '−'); // 四捨五入成零時不帶負號
const clock = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const hm = (sec) => clock.format(sec * 1000);
// 蒲福風級的下限（公尺／秒）
const BEAUFORT = [0.3, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];
const beaufort = (v) => BEAUFORT.filter((x) => v >= x).length;
const windText = (dir, ws) => (ws < 0.3 ? '靜風' : `${dir === null ? '風' : `${C.compassWord(dir)}風`} ${num(ws)} m/s（${beaufort(ws)} 級）`);

// 日出圖的地點名單：寬螢幕放在右側，其餘放在說明列裡、先收著
const WIDE = matchMedia('(min-width: 1121px)');
function placePick() {
  const el = $('wxPick');
  el.classList.toggle('side', WIDE.matches);
  el.open = WIDE.matches;
  if (WIDE.matches) $('wx').after(el);
  else $('wxText').after(el);
}

export function init(api) {
  C = api;
  ({ map, $ } = api);
  bindTrip();
  bindDays();
  WIDE.addEventListener('change', placePick);
  placePick();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.mode) refresh(); });
}

// ---------------------------------------------------------------- 讀取
// 測站列見 scripts/路況服務.mjs 的 stationWeather、stationRain
const NAME = 0, LON = 1, LAT = 2, ALT = 3, PLACE = 4, AT = 5;
const T = 6, RH = 7, DIR = 8, WS = 9, GUST = 10, SKY = 11, DAY = 12, HI = 13, LO = 14;
const TODAY = 6, M10 = 7, H1 = 8, H3 = 9, H24 = 10;
const store = {};

// 預報檔的有效期較長；最後時段還沒過就能沿用
const isForecast = (kind) => !['weather', 'rain'].includes(kind);

async function read(kind) {
  let data;
  const alone = ['mountain-hours', 'tides'].includes(kind); // 原檔 10 MB 以上，不在瀏覽器直接讀，所以等久一點；仍讀不到時，高山退回逐日預報，海況圖只畫浪高
  try {
    const r = await fetch(`${SERVICE}/${kind}`, { signal: AbortSignal.timeout(alone ? 20000 : 9000) });
    if (!r.ok) throw Error('天氣服務沒有回應');
    data = await r.json();
  } catch (err) {
    if (alone) throw err;
    const m = await import('../scripts/路況服務.mjs?v=2.43.0');
    const signal = AbortSignal.timeout(20000);
    data = await (isForecast(kind) ? m.forecast(`/${kind}`, signal) : m[kind === 'weather' ? 'currentWeather' : 'currentRain'](signal));
  }
  if (isForecast(kind)) return data;
  const now = Date.now() / 1000;
  data.rows = data.rows.filter((r) => now - r[AT] < MAX_AGE && r[AT] - now < 900);
  if (!data.rows.length) throw Error('沒有三小時內的觀測');
  return data;
}

// 5 分鐘內共用同一份。更新失敗時沿用仍在時限內的上一份，並標示
function load(kind) {
  const c = store[kind] ||= {};
  if (c.data && Date.now() - c.tried < (isForecast(kind) ? 6 : 1) * REFRESH - 5000) return Promise.resolve(c.data);
  return c.pending ||= read(kind).then((d) => { c.data = d; c.failed = false; return d; }, (err) => {
    const now = Date.now() / 1000;
    const rows = c.data?.rows.filter((r) => (isForecast(kind) ? r[3].at(-1)[0] > now : now - r[AT] < MAX_AGE));
    if (!rows?.length) { c.data = null; throw err; }
    c.failed = true;
    return (c.data = { ...c.data, rows });
  }).finally(() => { c.tried = Date.now(); c.pending = null; });
}

// 署方雷達圖是等經緯度投影（115–126.5°E、17.75–29.25°N）；MapLibre 的影像圖源在四角之間依麥卡托內插，
// 直接貼上中段會南北偏移，所以逐列重取樣成麥卡托
async function loadRadar() {
  const signal = AbortSignal.timeout(20000);
  const get = async (f) => { const r = await fetch(CWA + f, { signal, cache: 'no-cache' }); if (!r.ok) throw Error('雷達圖沒有回應'); return r; };
  const d = (await (await get('Observation/O-A0058-005.json')).json()).cwaopendata.dataset;
  const at = Date.parse(d.DateTime) / 1000;
  if (S.radar?.at === at) return S.radar;
  const p = d.datasetInfo.parameterSet;
  const [w, e] = p.LongitudeRange.split('-').map(Number), [s, n] = p.LatitudeRange.split('-').map(Number);
  if (![at, w, e, s, n].every(Number.isFinite)) throw Error('雷達圖格式不符');
  const img = await createImageBitmap(await (await get('Observation/O-A0058-005.png')).blob());
  const my = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
  const cv = document.createElement('canvas');
  cv.width = C.isMobile() ? 1200 : 1800;
  cv.height = Math.round((cv.width * (my(n) - my(s))) / ((e - w) * RAD));
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = false;
  for (let y = 0; y < cv.height; y++) {
    const m = my(n) - ((y + 0.5) / cv.height) * (my(n) - my(s));
    const lat = (2 * Math.atan(Math.exp(m)) - Math.PI / 2) / RAD;
    g.drawImage(img, 0, Math.min(img.height - 1, Math.floor(((n - lat) / (n - s)) * img.height)), img.width, 1, 0, y, cv.width, 1);
  }
  img.close();
  const url = URL.createObjectURL(await new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(Error('雷達圖轉換失敗'))))));
  const old = S.radar?.url;
  S.radar = { at, url, coordinates: [[w, n], [e, n], [e, s], [w, s]], echo: null };
  if (old) setTimeout(() => URL.revokeObjectURL(old), 30000);
  return S.radar;
}

// ---------------------------------------------------------------- 圖層
const EMPTY = { type: 'FeatureCollection', features: [] };
function arrowImage() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 48;
  const g = cv.getContext('2d');
  g.beginPath();
  for (const [x, y] of [[24, 3], [38, 25], [28, 21], [28, 45], [20, 45], [20, 21], [10, 25]]) g.lineTo(x, y);
  g.closePath();
  g.fill();
  return g.getImageData(0, 0, 48, 48);
}

function addLayers() {
  if (map.getSource('wx')) return;
  map.addImage('wx-arrow', arrowImage(), { sdf: true, pixelRatio: 2 });
  map.addSource('wx', { type: 'geojson', data: EMPTY, attribution: '天氣 中央氣象署開放資料' });
  const top = map.getLayer('cursor') ? 'cursor' : undefined;
  const text = { 'text-color': ['get', 'c'], 'text-halo-color': 'rgba(6,9,14,0.92)', 'text-halo-width': 1.7 };
  map.addLayer({ id: 'wx-dot', type: 'circle', source: 'wx', filter: ['all', ['has', 'c'], ['!', ['has', 'rot']]], paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, ['*', 0.42, ['get', 'r']], 8, ['*', 0.6, ['get', 'r']], 10, ['get', 'r'], 13, ['*', 1.4, ['get', 'r']]],
    'circle-color': ['get', 'c'], 'circle-stroke-color': 'rgba(6,9,14,0.75)', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 7.5, 0, 9.5, 1], 'circle-opacity': 0.9 } }, top);
  map.addLayer({ id: 'wx-wind', type: 'symbol', source: 'wx', filter: ['has', 'rot'], layout: {
    'icon-image': 'wx-arrow', 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-size': ['interpolate', ['linear'], ['zoom'], 6, ['*', 0.95, ['get', 'r']], 10, ['*', 1.25, ['get', 'r']]],
    'icon-padding': 0, 'symbol-sort-key': ['get', 'k'] }, paint: { 'icon-color': ['get', 'c'], 'icon-halo-color': 'rgba(6,9,14,0.9)', 'icon-halo-width': 1 } }, top);
  map.addLayer({ id: 'wx-label', type: 'symbol', source: 'wx', filter: ['has', 'c'], layout: {
    'text-field': ['step', ['zoom'], ['get', 's'], 9.4, ['get', 'l']], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 10, 14],
    'text-offset': [0, 0.55], 'text-anchor': 'top', 'text-padding': 3, 'symbol-sort-key': ['get', 'k'] }, paint: text }, top);
}

// 預報圖：每個地點一個天氣圖示，氣溫在下方。圖示沿用畫面上的同一組線稿，墊深色圓底
async function addForecastLayer() {
  if (map.getLayer('wx-days')) return;
  await Promise.all([...RANK, 'star'].map(async (kind) => {
    const px = 56, el = document.getElementById(`i-wx-${kind}`), img = new Image();
    img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="-5 -5 34 34"><circle cx="12" cy="12" r="16" fill="#0b0f15" fill-opacity=".86" stroke="${KIND_COLOR[kind]}" stroke-opacity=".7"/><g fill="none" stroke="${KIND_COLOR[kind]}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${el.innerHTML}</g></svg>`)}`;
    await img.decode();
    if (!map.hasImage(`wx-${kind}`)) map.addImage(`wx-${kind}`, img, { pixelRatio: 2 });
  }));
  if (map.getLayer('wx-days')) return;
  map.addLayer({ id: 'wx-days', type: 'symbol', source: 'wx', filter: ['has', 'kind'], layout: {
    'icon-image': ['concat', 'wx-', ['get', 'kind']], 'icon-anchor': 'bottom', 'icon-offset': [0, -8], 'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.72, 9, 1], 'icon-padding': 0,
    'text-field': ['step', ['zoom'], ['get', 's'], 8.6, ['get', 'l']], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 11.5, 10, 13.5], 'text-offset': [0, 0.6], 'text-anchor': 'top', 'text-padding': 2,
    'symbol-sort-key': ['get', 'k'] }, paint: { 'text-color': ['coalesce', ['get', 'hue'], '#ffffff'], 'text-halo-color': 'rgba(6,9,14,0.92)', 'text-halo-width': 1.7,
    'icon-opacity': ['case', ['has', 'dim'], 0.5, 1], 'text-opacity': ['case', ['has', 'dim'], 0.6, 1] } }, map.getLayer('cursor') ? 'cursor' : undefined);
}

// ---------------------------------------------------------------- 氣溫場：把測站氣溫推估到整座地形
// 推估＝全臺直線遞減（a＋k×海拔）＋附近測站的殘差（距離立方反比，先算在 0.05 度網格上，像素之間雙線性）。
// 2026-12-22 以 835 站逐站剔除檢驗，平均誤差 0.83°C；只看海拔是 1.64、用最近站換算是 0.97。畫面寫的是當次資料的檢驗值
const CELL = 0.05, WEST = 118.1, SOUTH = 21.7, COLS = 84, ROWS = 98;
// 臺灣本島與澎湖、綠島、蘭嶼、北方三島，金門，馬祖。範圍外（中國大陸沿岸）沒有測站，不上色
const LAND = [[119.2, 21.8, 120.5, 25], [120.5, 21.8, 122.12, 25.7], [118.2, 24.37, 118.5, 24.535], [119.86, 25.93, 120.06, 26.245], [120.45, 26.33, 120.53, 26.4]];
const inLand = (lon, lat) => LAND.some(([w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n);

function makeField(rows) {
  const p = rows.filter((r) => r[T] !== null && inLand(r[LON], r[LAT])), n = p.length;
  const mean = (f) => p.reduce((s, r) => s + f(r), 0) / n;
  const mz = mean((r) => r[ALT]), mt = mean((r) => r[T]), k = mean((r) => (r[ALT] - mz) * (r[T] - mt)) / mean((r) => (r[ALT] - mz) ** 2), a = mt - k * mz;
  const xs = p.map((r) => r[LON] * 101.6), ys = p.map((r) => r[LAT] * 110.9), left = p.map((r) => r[T] - a - k * r[ALT]);
  const residual = (lon, lat, skip = -1) => {
    let s = 0, w = 0;
    for (let i = 0; i < n; i++) {
      if (i === skip) continue;
      const dx = xs[i] - lon * 101.6, dy = ys[i] - lat * 110.9, d = Math.sqrt(dx * dx + dy * dy) + 2, u = 1 / (d * d * d);
      s += u * left[i]; w += u;
    }
    return s / w;
  };
  let error = 0;
  p.forEach((r, i) => { error += Math.abs(residual(r[LON], r[LAT], i) - left[i]) / n; });
  if (!(error <= 2)) return null; // 測站太少或資料異常時不畫，只留測站讀數
  const grid = new Float32Array(COLS * ROWS).fill(NaN);
  const node = (i, j) => { const at = j * COLS + i; if (Number.isNaN(grid[at])) grid[at] = residual(WEST + i * CELL, SOUTH + j * CELL); return grid[at]; };
  const at = (lon, lat, z) => {
    const x = (lon - WEST) / CELL, y = (lat - SOUTH) / CELL, i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    return a + k * z + (node(i, j) * (1 - u) + node(i + 1, j) * u) * (1 - v) + (node(i, j + 1) * (1 - u) + node(i + 1, j + 1) * u) * v;
  };
  return { rows, n, error, at };
}

// 圖磚：陸地像素依推估氣溫上色，海面透明
async function fieldTile({ url }) {
  const [z, x, y] = url.split('://')[1].split('?')[0].split('/').map(Number), { size, h } = await C.demTile(z, x, y), f = S.field;
  const img = new ImageData(size, size), px = new Uint32Array(img.data.buffer), world = size * 2 ** z;
  const clamp = (v, hi) => Math.max(0, Math.min(hi, v)), land = (i, j) => h[clamp(j, size - 1) * size + clamp(i, size - 1)] > 0;
  for (let j = 0; j < size; j++) {
    const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * size + j + 0.5)) / world))) / RAD;
    for (let i = 0; i < size; i++) {
      const e = h[j * size + i], lon = ((x * size + i + 0.5) / world) * 360 - 180;
      // 盆地與下陷的沿海有零星 0 m 以下的陸地像素：四周 4 格外至少三面是陸地就補上，不留小洞
      if ((e > 0 || land(i - 4, j) + land(i + 4, j) + land(i, j - 4) + land(i, j + 4) >= 3) && inLand(lon, lat)) px[j * size + i] = SHADES[clamp(Math.round((f.at(lon, lat, Math.max(0, e)) + 10) * 5), SHADES.length - 1)];
    }
  }
  return { data: await createImageBitmap(img) };
}
// −10°C 起每 0.2°C 一色（ABGR）
const SHADES = Uint32Array.from({ length: 251 }, (_, i) => { const c = parseInt(rampColor(TEMP_RAMP, i / 5 - 10).slice(1), 16); return (0xff000000 | ((c & 255) << 16) | (c & 0xff00) | (c >> 16)) >>> 0; });

function showField(rows) {
  if (S.field?.rows !== rows) {
    S.field = makeField(rows);
    const tiles = [`wxtemp://{z}/{x}/{y}?${++S.fieldId}`], src = map.getSource('wx-field');
    if (S.field && src) src.setTiles(tiles);
    else if (S.field) {
      C.maplibregl.addProtocol('wxtemp', fieldTile);
      map.addSource('wx-field', { type: 'raster', tiles, tileSize: 256, minzoom: 4, maxzoom: 10, bounds: [118.15, 21.8, 122.12, 26.42] });
      // 只用到 zoom 10（約 140 m 一格）：zoom 11 起沒有水深，海岸外還有重取樣留下的正負波紋，海面會冒出假陸地。
      // 放在暈渲之下，山形的明暗仍看得到
      map.addLayer({ id: 'wx-field', type: 'raster', source: 'wx-field', paint: { 'raster-opacity': 0.72, 'raster-fade-duration': 0 } }, map.getLayer('shade') ? 'shade' : undefined);
    }
  }
  if (map.getLayer('wx-field')) map.setLayoutProperty('wx-field', 'visibility', S.field ? 'visible' : 'none');
}

// 游標或點選處的讀數：氣溫圖是陸地上的推估氣溫，觀星圖是光害等級；其他情形回傳空字串
export function readingAt(lon, lat, elev) {
  if (S.mode === 'star') return S.glow ? glowWord(S.glow(lon, lat)) : '';
  return S.mode === 'temp' && S.field && elev > 0 && inLand(lon, lat) ? `氣溫約 <b>${num(S.field.at(lon, lat, elev))}°C</b>` : '';
}

function showRadar(r) {
  const src = map.getSource('wx-radar');
  if (src) { src.updateImage({ url: r.url, coordinates: r.coordinates }); map.setLayoutProperty('wx-radar', 'visibility', 'visible'); return; }
  map.addSource('wx-radar', { type: 'image', url: r.url, coordinates: r.coordinates });
  map.addLayer({ id: 'wx-radar', type: 'raster', source: 'wx-radar', paint: { 'raster-opacity': 0.74, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, map.getLayer('parks') ? 'parks' : undefined);
}

function stationFeatures(rows, mode) {
  const spec = {
    temp: (r) => r[T] !== null && { c: rampColor(TEMP_RAMP, r[T]), r: 4.6, k: -r[ALT], s: `${num(r[T], 0)}°`, l: `${r[NAME]}\n${num(r[T])}°C` },
    wind: (r) => r[WS] !== null && r[DIR] !== null && r[WS] >= 0.3 && { c: rampColor(WIND_RAMP, r[WS]), r: Math.min(1.15, 0.45 + r[WS] / 16), rot: (r[DIR] + 180) % 360, k: -r[WS], s: r[WS] >= 8 ? num(r[WS], 0) : '', l: `${r[NAME]}\n${num(r[WS])} m/s` },
    rain: (r) => r[H24] > 0 && { c: rampColor(RAIN_RAMP, r[H24]), r: Math.min(13, 4 + Math.sqrt(r[H24]) * 0.55), k: -r[H24], s: num(r[H24], r[H24] < 10 ? 1 : 0), l: `${r[NAME]}\n${num(r[H24])} mm` },
  }[mode];
  return rows.flatMap((r, i) => {
    const p = spec(r);
    return p ? [{ type: 'Feature', properties: { ...p, i }, geometry: { type: 'Point', coordinates: [r[LON], r[LAT]] } }] : [];
  });
}

// ---------------------------------------------------------------- 說明列
const LEGEND = {
  radar: { ramp: RADAR_RAMP, ticks: [0, 15, 30, 45, 60], unit: 'dBZ' },
  temp: { ramp: TEMP_RAMP, ticks: [0, 10, 20, 30], unit: '°C' },
  rain: { ramp: RAIN_RAMP, ticks: [10, 80, 200, 350, 500], unit: 'mm／24 小時', steps: true },
  wind: { ramp: WIND_RAMP, ticks: [0, 8, 17.2, 28], unit: 'm/s' },
  sea: { ramp: WAVE_RAMP, ticks: [[0.6, '0.6'], [1.5, '1.5'], [2.5, '2.5'], [4, '4']], unit: '浪高 m', steps: true },
  star: { ramp: GLOW_RAMP, ticks: [[0.05, '銀河清楚'], [0.8, '偏淡'], [1.5, '看不到銀河']], unit: '光害' },
};
function drawLegend(mode) {
  const { ramp, ticks, unit, steps } = LEGEND[mode];
  const lo = ramp[0][0], hi = ramp.at(-1)[0];
  // 雨量級距差很多，色條改成等寬分級
  const at = steps ? (v) => (ramp.findIndex((x) => x[0] === v) / (ramp.length - 1)) * 100 : (v) => ((v - lo) / (hi - lo)) * 100;
  $('wxBar').innerHTML = `<i style="background:linear-gradient(90deg,${ramp.map(([v, c]) => `${c} ${at(v).toFixed(1)}%`).join(',')})"></i>`
    + `<div>${ticks.map((v) => [v].flat()).map(([v, name = v]) => `<span style="left:${at(v).toFixed(1)}%">${name}</span>`).join('')}<em>${unit}</em></div>`;
}

const span = (rows) => {
  const ts = rows.map((r) => r[AT]), a = hm(Math.min(...ts)), b = hm(Math.max(...ts));
  return a === b ? a : `${a}–${b}`;
};
const best = (rows, k, sign = 1) => rows.reduce((a, b) => (b[k] !== null && (a === null || sign * b[k] > sign * a[k]) ? b : a), null);

// 0°C 高度：海拔 2,000 m 以上測站的氣溫對高度做直線迴歸。站數少或落在台灣山高以外就不寫
function freezingLevel(rows) {
  const p = rows.filter((r) => r[ALT] >= 2000 && r[T] !== null);
  if (p.length < 8) return null;
  const mz = p.reduce((a, r) => a + r[ALT], 0) / p.length, mt = p.reduce((a, r) => a + r[T], 0) / p.length;
  const k = p.reduce((a, r) => a + (r[ALT] - mz) * (r[T] - mt), 0) / p.reduce((a, r) => a + (r[ALT] - mz) ** 2, 0);
  const z = mz - mt / k;
  return k < -0.003 && z > 2000 && z < 3950 ? { z: Math.round(z / 100) * 100, n: p.length } : null;
}

const items = (...a) => a.filter(Boolean).map((x) => `<span>${x}</span>`).join(' ');
function describe(mode, data) {
  if (mode === 'star') return describeStar(data);
  if (mode === 'sea') return describeSea(data);
  if (mode === 'go') return describeGo(data);
  if (SUN[mode]) {
    const K = SUN[mode], on = S.sun[mode], { week, date } = dayName(on), good = goodTimes(data, on), ts = data.points.flatMap((p) => p.times.filter((m) => m.day === on).map((m) => m.sea));
    const spots = good.filter((x) => !x.p.official), peaks = good.length - spots.length, ocean = spots.filter((x) => x.m.ocean).length;
    return items(`<b>${date} ${week}</b> ${K.name} <b>${hm(Math.min(...ts))}–${hm(Math.max(...ts))}</b>`, good.length ? `晴或多雲、${K.seen}：導覽點 <b>${spots.length}</b> 處、山頂 ${peaks} 處` : `這天${K.part}沒有晴或多雲、${K.seen}的地方`,
      ocean && `其中 <b>${ocean}</b> 處${K.ocean}`, `${hm(data.issued)} 發布`, data.missing.length && `${data.missing.join('、')}暫時讀不到`);
  }
  if (mode === 'days') {
    const { week, date } = dayName(S.day), list = data.points.flatMap((p) => { const f = p.days.find((x) => x.day === S.day); return f && !p.official ? [{ ...f, p }] : []; });
    const wet = list.filter((f) => /雨|雪|雷/.test(f.text)).length, fine = list.filter((f) => fair(f.text)).length;
    const hi = list.reduce((a, b) => (b.hi > a.hi ? b : a)), lo = list.reduce((a, b) => (b.lo < a.lo ? b : a));
    return items(`<b>${date} ${week}</b> 晴或多雲 <b>${fine}</b> 處、陰或有霧 ${list.length - fine - wet} 處、有雨雪 ${wet} 處`, `最高 <b>${num(hi.hi, 0)}°C</b> ${C.esc(hi.p.name)}`, `最低 <b>${num(lo.lo, 0)}°C</b> ${C.esc(lo.p.name)}`, '點圖示看一週', `${hm(data.issued)} 發布`, data.missing.length && `${data.missing.length} 個縣市暫時讀不到`);
  }
  const old = store[mode === 'rain' ? 'rain' : 'weather']?.failed ? '（更新失敗，沿用上一份）' : '';
  if (mode === 'radar') {
    const late = Date.now() / 1000 - data.at > 2400;
    return items(`<b>${hm(data.at)}</b> 雷達回波`, '顏色愈暖，雨勢通常愈強', late && '超過 40 分鐘沒有新圖');
  }
  const { rows } = data;
  if (mode === 'temp') {
    const hi = best(rows, T), lo = best(rows, T, -1), z = freezingLevel(rows);
    return items(`最高 <b>${num(hi[T])}°C</b> ${C.esc(hi[NAME])}`, `最低 <b>${num(lo[T])}°C</b> ${C.esc(lo[NAME])}`,
      z && `0°C 約在海拔 <b>${C.fmtInt(z.z)} m</b>（${z.n} 個高山站推估）`, `${span(rows)} 觀測${old}`,
      S.field && `底色由 ${C.fmtInt(S.field.n)} 站與地形推估，平均誤差約 ${num(S.field.error)}°C`);
  }
  if (mode === 'wind') {
    const hi = best(rows, WS), g = best(rows, GUST);
    return items(`平均風最強 <b>${num(hi[WS])} m/s</b>（${beaufort(hi[WS])} 級）${C.esc(hi[NAME])}`,
      g && `前 1 小時最大陣風 <b>${num(g[GUST])} m/s</b>（${beaufort(g[GUST])} 級）${C.esc(g[NAME])}`, '箭頭指向風吹去的方向', `${span(rows)} 觀測${old}`);
  }
  const h = best(rows, H1), d = best(rows, H24), wet = rows.filter((r) => r[H1] > 0).length;
  return items(wet ? `近 1 小時 <b>${C.fmtInt(wet)}</b> 站有雨，最大 <b>${num(h[H1])} mm</b> ${C.esc(h[NAME])}` : `近 1 小時 ${C.fmtInt(rows.length)} 站都沒有量到雨`,
    d[H24] > 0 && `24 小時最多 <b>${num(d[H24])} mm</b> ${C.esc(d[NAME])}`, `${span(rows)} 觀測${old}`);
}

const active = (list) => (list || []).filter((w) => !w[2] || w[2] > Date.now() / 1000);
function showWarnings(data) {
  const el = $('wxWarn'), by = new Map();
  for (const [county, name, end] of active(data?.warnings)) by.set(`${name}|${end}`, [...(by.get(`${name}|${end}`) || []), county]);
  const lines = [...by].map(([k, v]) => { const [name, end] = k.split('|'); return `${name}：${v.join('、')}${+end ? `（至 ${hm(+end)}）` : ''}`; });
  el.textContent = data && data.warnings === null ? '警特報暫時讀不到，請看中央氣象署' : lines.join('；');
  el.hidden = !el.textContent;
}

// ---------------------------------------------------------------- 開關
export const mode = () => S.mode;
const SHOW = { days: showDays, dawn: showSun, dusk: showSun, star: showStar, sea: showSea, go: showGo };
const LOAD = { radar: loadRadar, days: loadDays, star: loadStar, sea: loadSea, go: loadGo };
const isPicker = (m) => !!SHOW[m]; // 選日子的六張圖

function paint() {
  $('tWeather').setAttribute('aria-pressed', String(!!S.mode));
  for (const b of document.querySelectorAll('[data-wx]')) {
    const on = b.dataset.wx === (S.mode || '');
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  $('wx').hidden = !S.mode;
  $('wxBar').hidden = !LEGEND[S.mode];
  $('wxDays').hidden = !isPicker(S.mode);
  $('wxPick').hidden = true; // 日出、日落、觀星、海況圖與總覽的名單，算好才顯示
}

export function setMode(m) {
  if (!LEGEND[m] && !isPicker(m)) m = null;
  S.mode = m;
  S.popup?.remove();
  clearInterval(S.timer);
  paint();
  addLayers();
  for (const id of ['wx-radar', 'wx-field', 'wx-sky']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
  // 關掉時連圖層一起隱藏，地圖右下角的資料來源才會跟著收起
  for (const id of ['wx-dot', 'wx-wind', 'wx-label']) map.setLayoutProperty(id, 'visibility', m ? 'visible' : 'none');
  // 海邊的點不多：箭頭一律畫出來，文字往下讓開
  map.setLayoutProperty('wx-wind', 'icon-allow-overlap', m === 'sea');
  map.setLayoutProperty('wx-label', 'text-offset', [0, m === 'sea' ? 0.95 : 0.55]);
  map.getSource('wx').setData(EMPTY);
  if (map.getLayer('wx-days')) map.setLayoutProperty('wx-days', 'visibility', isPicker(m) ? 'visible' : 'none');
  if (!m) { S.token++; C.relayout(); return; }
  if (LEGEND[m]) drawLegend(m);
  if (isPicker(m)) $('wxDays').replaceChildren();
  $('wxText').textContent = '讀取中央氣象署資料中…';
  $('wxWarn').hidden = true;
  S.timer = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH);
  return refresh();
}

async function refresh() {
  const token = ++S.token, m = S.mode;
  load('weather').then((d) => { if (token === S.token) showWarnings(d); }, () => { if (token === S.token) showWarnings({ warnings: null }); });
  try {
    const data = await (LOAD[m] ? LOAD[m]() : SUN[m] ? loadSun(m) : load(m === 'rain' ? 'rain' : 'weather'));
    if (token !== S.token) return;
    if (m === 'radar') showRadar(data);
    else if (isPicker(m)) SHOW[m](data);
    else {
      S.points = data.rows;
      if (m === 'temp') showField(data.rows);
      map.getSource('wx').setData({ type: 'FeatureCollection', features: stationFeatures(data.rows, m) });
    }
    $('wxText').innerHTML = describe(m, data);
    C.relayout(); // 說明列高度定了，把台灣移到它下方
  } catch (err) {
    if (token !== S.token) return;
    console.warn('[weather]', err);
    // 已有雷達圖時留著，時間照實標示；沒有任何資料才說讀不到
    $('wxText').innerHTML = m === 'radar' && S.radar ? `${describe(m, S.radar)}<span>更新失敗，沿用上一張</span>` : `<span>${err.what || '中央氣象署資料'}暫時讀不到，5 分鐘後自動再試。</span><button type="button" class="linklike" id="wxRetry">現在重試</button>`;
    if (m === 'radar' && S.radar) showRadar(S.radar);
    $('wxRetry')?.addEventListener('click', () => { for (const k in store) store[k].tried = 0; setMode(m); });
  }
}

// 點測站：完整讀數。回傳 true 表示已處理這次點擊
export function mapClick(box) {
  if (S.mode === 'sea') return seaClick(box);
  if (isPicker(S.mode)) return daysClick(box);
  if (!S.mode || S.mode === 'radar' || !map.getLayer('wx-dot')) return false;
  const f = map.queryRenderedFeatures(box, { layers: ['wx-label', 'wx-wind', 'wx-dot'] })[0];
  if (!f) return false;
  const r = S.points[f.properties.i], mm = (v) => (v === null ? '—' : `${num(v)} mm`);
  const body = S.mode === 'rain'
    ? `10 分鐘 ${mm(r[M10])} · 1 小時 ${mm(r[H1])}<br>3 小時 ${mm(r[H3])} · 24 小時 ${mm(r[H24])}<br>今日 ${mm(r[TODAY])}`
    : [r[T] !== null && `<b>${num(r[T])}°C</b>${r[SKY] ? ` ${C.esc(r[SKY])}` : ''}${r[RH] !== null ? ` · 濕度 ${r[RH]}%` : ''}`,
      r[WS] !== null && `${windText(r[DIR], r[WS])}${r[GUST] !== null ? ` · 前 1 小時最大陣風 ${num(r[GUST])} m/s` : ''}`,
      r[HI] !== null && r[LO] !== null && `今日 ${num(r[LO])}–${num(r[HI])}°C`, r[DAY] !== null && `今日雨量 ${mm(r[DAY])}`].filter(Boolean).join('<br>');
  S.popup?.remove();
  // 測站離說明列太近時，彈窗改開在測站下方，才不會被說明列蓋住
  const below = map.project([r[LON], r[LAT]]).y < $('wx').getBoundingClientRect().bottom + 150;
  S.popup = new C.maplibregl.Popup({ closeButton: false, offset: 10, maxWidth: '270px', ...(below && { anchor: 'top' }) }).setLngLat([r[LON], r[LAT]])
    .setHTML(`<b>${C.esc(r[NAME])}</b> · ${C.esc(r[PLACE])} · ${C.fmtInt(r[ALT])} m<br>${body}<br>${hm(r[AT])} 觀測 · 中央氣象署`).addTo(map);
  return true;
}

// ---------------------------------------------------------------- 介紹卡的此刻天氣
// 高山上水平近、高度差大的站不具代表性：海拔差 60 m 當作 1 km 計，選總距離最小的站，水平 30 km 以內才用。
// 只有氣溫、沒有風的站多算 3 km，附近有讀數完整的站就用那一站
// place：{ town: 縣市鄉鎮 }（導覽點）或 { peak: true, admin: [縣市…] }（百岳），警特報依所在縣市，不依測站
export async function cardWeather(lon, lat, elev, place = {}) {
  const data = await load('weather'), h = Math.max(0, elev);
  let pick = null, cost = Infinity;
  for (const r of data.rows) {
    if (r[T] === null) continue;
    const d = C.distanceKm([lon, lat], [r[LON], r[LAT]]), k = d + Math.abs(r[ALT] - h) / 60 + (r[WS] === null ? 3 : 0);
    if (d <= 30 && k < cost) { cost = k; pick = { r, d }; }
  }
  if (!pick) return '<span>此刻天氣：30 公里內沒有測站。</span>';
  const { r, d } = pick, dz = h - r[ALT], counties = place.admin || [(place.town || r[PLACE]).slice(0, 3)];
  const est = Math.abs(dz) >= 300 ? `換算到 ${C.fmtInt(h)} m 約 <b>${num(r[T] - dz * 0.006, 0)}°C</b>（每 100 m 以 0.6°C 估）` : '';
  const warn = active(data.warnings).filter((w) => counties.includes(w[0]));
  return `<span>此刻 <b>${num(r[T])}°C</b>${r[SKY] ? ` ${C.esc(r[SKY])}` : ''}${r[WS] !== null ? ` · ${windText(r[DIR], r[WS])}` : ''}${r[DAY] !== null ? ` · 今日雨量\u00a0${r[DAY] ? num(r[DAY]) : 0}\u00a0mm` : ''}</span>`
    + (est ? `<span>${est}</span>` : '')
    + `<small>${C.esc(r[NAME])}站 ${C.fmtInt(r[ALT])} m · 距 ${d < 10 ? d.toFixed(1) : Math.round(d)} km · ${hm(r[AT])} 觀測${store.weather.failed ? '（更新失敗，沿用上一份）' : ''}</small><button type="button" class="linklike" id="cardNowMap">看全臺天氣</button>`
    + warn.map(([county, name, end]) => `<em>${C.esc(county)} ${C.esc(name)}${end ? `，至 ${hm(end)}` : ''}</em>`).join('')
    + (data.warnings === null ? '<small>警特報暫時讀不到</small>' : '');
}

// ---------------------------------------------------------------- 預報
// 署方鄉鎮預報檔的縣市順序；第 n 個縣市的三天檔是 4n+1 號，一週檔是 4n+3 號
const COUNTIES = ['宜蘭縣', '桃園市', '新竹縣', '苗栗縣', '彰化縣', '南投縣', '雲林縣', '嘉義縣', '屏東縣', '臺東縣', '花蓮縣', '澎湖縣', '基隆市', '新竹市', '嘉義市', '臺北市', '高雄市', '新北市', '臺中市', '臺南市', '連江縣', '金門縣'];
// 時段欄位
const FROM = 0, TO = 1, LOW = 2, HIGH = 3, POP = 4, TEXT = 5, BF = 6;
const dayParts = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', weekday: 'narrow' });
function dayName(day) {
  const p = Object.fromEntries(dayParts.formatToParts((day * DAY_S - TPE + 43200) * 1000).map((x) => [x.type, x.value]));
  return { week: `週${p.weekday}`, date: `${p.month}/${p.day}` };
}
const minute = (date) => Math.round(date / 60000) * 60; // 時刻取整到分鐘（秒）
const relDay = (day) => ['今天', '明天'][day - dayOf(Date.now() / 1000)] || dayName(day).week;

const RANK = ['sun', 'part', 'cloud', 'fog', 'rain', 'snow', 'storm']; // 由好到差
const KIND_COLOR = { sun: '#ffd166', part: '#ffd166', cloud: '#cfd8df', fog: '#cfd8df', rain: '#7ec8ff', snow: '#d9f0ff', storm: '#ffab4a', star: '#c3cfff' }; // 同 app.css 的 .wx-*
const SKY_ICON = [[/雪/, 'snow'], [/雷/, 'storm'], [/雨/, 'rain'], [/霧/, 'fog'], [/晴.*雲|雲.*晴/, 'part'], [/晴/, 'sun']];
const skyKind = (t) => SKY_ICON.find(([re]) => re.test(t))?.[1] || 'cloud';
const fair = (t) => !/雨|雪|雷|霧/.test(t) && !t.startsWith('陰'); // 晴或多雲：「多雲時陰」算多雲，「陰時多雲」算陰
const icon = (kind) => `<svg class="ic wx-ic wx-${kind}" aria-hidden="true"><use href="#i-wx-${kind}"/></svg>`;
const skyIcon = (t) => icon(skyKind(t));
const range = (lo, hi) => (lo === null ? '—' : lo === hi ? `${num(lo, 0)}°C` : `${num(lo, 0)}–${num(hi, 0)}°C`);
const rainText = (p) => (p === null ? '—' : `${p}%`);

// 一個地點用哪一份預報：百岳與高山導覽點取 3 km 內的登山預報點；其餘取所在鄉鎮。
// 山區鄉鎮很大（武陵農場離和平區預報點 47 km），鄉鎮點超過 15 km 而 8 km 內有登山預報點時改用後者。
// 預報點與地點海拔差 300 m 以上時以每 100 m 0.6°C 換算（與「此刻」同一算法）
async function forecastPoint({ lon, lat, elev, town, peak }) {
  const away = (x) => C.distanceKm([lon, lat], [x[1], x[2]]);
  const convert = async (x) => {
    const z = Math.max(0, await C.elevationAt(x[1], x[2], 11)), dz = elev - z;
    return Math.abs(dz) < 300 ? { shift: 0, text: '' } : { shift: -dz * 0.006, text: `，氣溫由海拔 ${C.fmtInt(z)} m 換算到 ${C.fmtInt(elev)} m` };
  };
  const n = COUNTIES.indexOf(town?.slice(0, 3)), id = (k) => String(4 * n + k).padStart(3, '0'), name = town?.slice(3);
  const week = !peak && n >= 0 ? await load(`week-${id(3)}`) : null;
  const here = week?.rows.find((x) => x[0] === name), far = here ? away(here) : Infinity;
  if (peak || elev >= 1500 || (elev >= 400 && far > 15)) {
    const { rows, issued } = await load('mountains');
    const r = rows.reduce((a, x) => (away(x) < away(a) ? x : a)), d = away(r), high = peak || elev >= 1500;
    const hours = { hoursId: 'mountain-hours', name: r[0] };
    if (high && d <= 3) return { issued, week: r[3], ...hours, shift: 0, note: `署方登山預報點「${r[0]}」` };
    if (far > 15 && d <= 8) { const v = await convert(r); return { issued, week: r[3], ...hours, shift: v.shift, note: `署方登山預報點「${r[0]}」（距 ${d.toFixed(1)} km）${v.text}` }; }
  }
  if (far > 40) return null;
  const v = elev >= 400 ? await convert(here) : { shift: 0, text: '' };
  // 三天逐 3 小時檔只有行程與日出時段用得到，需要時才讀
  return { issued: week.issued, week: here[3], hoursId: `hours-${id(1)}`, name, shift: v.shift, note: `${town}的鄉鎮預報${v.text}` };
}

const shifted = (v, s) => (v === null ? null : v + s);
// 依開始日期（臺灣時間）合併成一天一筆；天氣取白天時段
function daily({ week, shift }) {
  const by = new Map(), now = Date.now() / 1000;
  for (const s of week) if (s[TO] > now) by.set(dayOf(s[FROM]), [...(by.get(dayOf(s[FROM])) || []), s]);
  return [...by].map(([day, list]) => {
    const nums = (k) => list.map((s) => s[k]).filter((v) => v !== null), noon = day * DAY_S - TPE + 43200;
    const main = list.find((s) => s[FROM] <= noon && s[TO] > noon) || list[0], pick = (k, f) => (nums(k).length ? f(...nums(k)) : null);
    return { day, lo: shifted(pick(LOW, Math.min), shift), hi: shifted(pick(HIGH, Math.max), shift), pop: pick(POP, Math.max), text: main[TEXT], bf: pick(BF, Math.max) };
  });
}

// 介紹卡的一週預報：摘要列寫明天，展開看每一天
export async function cardForecast(lon, lat, elev, place = {}) {
  const p = await forecastPoint({ lon, lat, elev: Math.max(0, elev), ...place });
  if (!p) return null;
  const days = daily(p), next = days.find((d) => d.day === dayOf(Date.now() / 1000) + 1) || days[0];
  if (!next) return null;
  return {
    summary: `<span>一週預報</span><span>${relDay(next.day)} ${skyIcon(next.text)}<b>${range(next.lo, next.hi)}</b> 降雨 ${rainText(next.pop)}</span>`,
    body: `${weekList(days)}<small>${C.esc(p.note)} · 中央氣象署 ${dayName(dayOf(p.issued)).date} ${hm(p.issued)} 發布。降雨機率只提供前三天。</small>`,
  };
}

// ---------------------------------------------------------------- 預報圖：選一天，看全臺哪裡放晴
// 導覽點沿用介紹卡的選點與換算；另加署方 151 個登山預報點，放大到山區時補滿
async function loadDays() {
  const missing = new Set(); // 個別縣市讀不到時略過並註明，不影響其他縣市
  const [mountains, ...spots] = await Promise.all([load('mountains'), ...C.SPOTS.map(async (s) => {
    const p = await forecastPoint({ lon: s.lon, lat: s.lat, elev: Math.max(0, s.elev), town: s.town }).catch(() => { missing.add(s.town.slice(0, 3)); });
    return p && { id: s.id, name: s.short, lon: s.lon, lat: s.lat, town: s.town, view: isView(s), rank: C.FEATURED.has(s.id) ? 0 : 1, issued: p.issued, days: daily(p) };
  })]);
  const points = [...spots.filter(Boolean), ...mountains.rows.map((r) => ({ official: true, name: r[0], lon: r[1], lat: r[2], rank: 2, days: daily({ week: r[3], shift: 0 }) }))];
  if (!spots.some(Boolean)) throw Error('鄉鎮預報沒有回應');
  return { points, missing: [...missing], issued: Math.min(...points.flatMap((p) => p.issued ?? [])) };
}

function dayButtons(data, days, on, total, count, what, now = [dayOf(Date.now() / 1000), '今天'], mark = () => ['', '']) {
  S.data = data;
  S.points = data.points;
  $('wxDays').setAttribute('aria-label', `選一天看預報；數字是${what}的導覽點`);
  $('wxDays').innerHTML = days.map((d) => {
    const { week, date } = dayName(d), n = count(d), [sign, words] = mark(d);
    return `<button type="button" data-day="${d}" aria-pressed="${d === on}" aria-label="${date} ${week}，${n} 處${what}${words}"><b>${d === now[0] ? now[1] : week}${sign}</b><i style="--v:${(n / total).toFixed(3)}"></i><small>${n} 處</small></button>`;
  }).join('');
}

function showDays(data) {
  const spots = data.points.filter((p) => !p.official), today = dayOf(Date.now() / 1000);
  // 多數地點都有預報的日子才能選；預設明天
  const days = [...new Set(spots.flatMap((p) => p.days.map((d) => d.day)))].sort((a, b) => a - b).filter((d) => spots.filter((p) => p.days.some((x) => x.day === d)).length > spots.length / 2);
  if (!days.includes(S.day)) S.day = days.includes(today + 1) ? today + 1 : days[0];
  dayButtons(data, days, S.day, spots.length, (d) => spots.filter((p) => fair(p.days.find((x) => x.day === d)?.text || '陰')).length, '晴或多雲');
  map.getSource('wx').setData({ type: 'FeatureCollection', features: data.points.flatMap((p, i) => {
    const f = p.days.find((x) => x.day === S.day);
    return f ? [{ type: 'Feature', properties: { i, kind: skyKind(f.text), k: p.rank, s: `${num(f.lo, 0)}–${num(f.hi, 0)}°`, l: `${p.name}\n${range(f.lo, f.hi)}` }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }] : [];
  }) });
  return addForecastLayer();
}

function bindDays() {
  $('wxPick').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.add) { C.trip.toggle(b.dataset.add); return; }
    if (b.id === 'goTrip') { openTripOn(S.sun.go); return; }
    if (b.id === 'goRetry') { setFrom(S.from.key); return; }
    if (b.dataset.sea) { openSea(+b.dataset.sea, true); return; }
    S.popup?.remove();
    C.selectSpot(b.dataset.spot);
    if (!$('wxPick').offsetHeight) $('cardClose').focus({ preventScroll: true }); // 名單讓給卡片，鍵盤焦點跟過去
  });
  $('wxPick').addEventListener('toggle', () => { if (!$('wxPick').hidden) C.relayout(); });
  $('goFrom').innerHTML = `<option value="">選出發地，看車程</option><option value="here">我的位置</option>${startOptions}`;
  followStart();
  $('goFrom').addEventListener('change', () => setFrom($('goFrom').value));
  $('wxDays').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !S.data) return;
    if (S.mode === 'days') S.day = +b.dataset.day; else S.sun[S.mode] = +b.dataset.day;
    const open = S.mode === 'sea' && S.popup?.isOpen() ? S.popup.sea : undefined;
    S.popup?.remove();
    SHOW[S.mode](S.data);
    $('wxText').innerHTML = describe(S.mode, S.data);
    $('wxDays').querySelector('[aria-pressed=true]').focus();
    if (open !== undefined) openSea(open); // 比較不同天時，同一處的彈窗跟著換日
    redrawCard();
  });
  // 總覽的各項處數：換到那張圖的同一天
  $('wxText').addEventListener('click', (e) => {
    const side = e.target.closest('[data-go]')?.dataset.go, tab = side && document.querySelector(`#wxSeg [data-wx=${side}]`);
    if (!side) return;
    if (side === 'days') S.day = S.sun.go; else S.sun[side] = S.sun.go;
    tab.click();
    tab.focus();
  });
}

// 開著的介紹卡一起換到圖上選的那天
function redrawCard() {
  const at = S.card;
  if (!at || $('cardNow').hidden) return;
  for (const side of S.mode === 'go' ? Object.keys(CARD) : CARD[S.mode] ? [S.mode] : []) cardSunTime(side, ...at).then((html) => {
    if (!html || S.card[0] !== at[0] || S.card[1] !== at[1]) return;
    $(CARD[side]).innerHTML = html;
    $(CARD[side]).hidden = false;
  });
}
// 圖上選了哪一天，介紹卡的那一行就寫哪一天；總覽開著時四行都跟著
const picked = (side) => (S.mode === side || S.mode === 'go') && S.sun[S.mode];

const weekList = (days) => `<ol class="wk">${days.map((d) => { const { week, date } = dayName(d.day), rel = relDay(d.day); return `<li><b>${rel}</b><i>${date}</i>${skyIcon(d.text)}<span>${C.esc(d.text)}</span><b>${range(d.lo, d.hi)}</b><span>${d.pop === null ? '—' : `降雨 ${d.pop}%`}</span></li>`; }).join('')}</ol>`;

// 手機開彈窗：收起名單，把地點移到說明列正下方，彈窗才不會被抽屜遮住。回傳彈窗可用的高度，放不下的在彈窗內捲動
function underBar(p, zoom) {
  $('wxPick').open = false;
  const padding = C.viewPadding(), y = $('wx').getBoundingClientRect().bottom + 10;
  map.easeTo({ center: [p.lon, p.lat], zoom, padding, offset: [0, y - (padding.top + innerHeight - padding.bottom) / 2], duration: 500 });
  return `${Math.floor($('panel').getBoundingClientRect().top - y - 14)}px`;
}

const narrow = () => Math.min(324, innerWidth - C.viewPadding().right - 8); // 手機彈窗的寬度，不超出畫面

// 點圖示：導覽點開介紹卡並展開一週預報，登山預報點用彈窗
function daysClick(box) {
  const f = map.getLayer('wx-days') && map.queryRenderedFeatures(box, { layers: ['wx-days'] })[0];
  if (!f) return false;
  const p = S.points[f.properties.i];
  S.popup?.remove();
  if (p.id) { if (S.mode === 'days') $('cardWeek').open = true; C.selectSpot(p.id); return true; }
  const phone = C.isMobile(), below = phone || map.project([p.lon, p.lat]).y < $('wx').getBoundingClientRect().bottom + 280;
  const room = phone && underBar(p, map.getZoom());
  S.popup = new C.maplibregl.Popup({ closeButton: false, offset: 10, maxWidth: `${phone ? narrow() : 330}px`, ...(below && { anchor: 'top' }) }).setLngLat([p.lon, p.lat])
    .setHTML(`<b>${C.esc(p.name)}</b> · 署方登山預報點${S.mode === 'star' ? starList(p) : SUN[S.mode] ? sunList(SUN[S.mode], p.times) : weekList(p.days)}中央氣象署 ${hm(S.data.issued)} 發布`).addTo(map);
  if (room) S.popup.getElement().style.setProperty('--room', room);
  return true;
}

const slotAt = (list, sec) => list.find((s) => s[FROM] <= sec && s[TO] > sec);
const slotForecast = (s, shift) => ({ lo: shifted(s[LOW], shift), hi: shifted(s[HIGH], shift), pop: s[POP], text: s[TEXT], bf: s[BF], from: s[FROM], hours: (s[TO] - s[FROM]) / 3600 });
// 某個時刻的預報：先找逐 3 小時，再找一週檔；超出範圍回傳 null
async function forecastAt(point, sec) {
  let s = null;
  // 登山逐 3 小時檔讀不到時退回逐日預報；鄉鎮檔讀不到就照實回報，讓行程顯示重試鈕
  const lost = (err) => { if (point.hoursId !== 'mountain-hours') throw err; return null; };
  if (point.hoursId) s = slotAt((await load(point.hoursId).catch(lost))?.rows.find((x) => x[0] === point.name)?.[3] || [], sec);
  s ||= slotAt(point.week, sec);
  return s ? slotForecast(s, point.shift) : null;
}

// ---------------------------------------------------------------- 日出與日落時段
// 日出與日落共用同一套算法，只差方向與用詞。limit：日出後或日落前幾分鐘內見得到太陽才列入；太陽離地平線愈高愈不像夕陽，日落取半小時（約 5°）
const SUN = {
  dawn: { name: '日出', part: '清晨', limit: 60, step: 1, seen: '又見得到太陽', ocean: '太陽從海面升起', tag: '海上', sea: '海上日出', miss: '山稜擋住，日出後一小時內見不到太陽', care: '天亮前園區與山路可能沒開，出發前先查。', ridge: '見光', hue: '#ffd88a', what: '晴或多雲又見得到日出',
    next: (...a) => C.nextSunrise(...a), light: (...a) => C.dawnLight(...a), behind: (t) => `，隔著山稜約 <b>${t}</b> 見光`, never: '，山稜擋住，上午照不到太陽' },
  dusk: { name: '日落', part: '傍晚', limit: 30, step: -1, seen: '日落前半小時還見得到太陽', ocean: '太陽落入海面', tag: '落海', sea: '落海', miss: '山稜擋住，日落前半小時就見不到太陽', care: '天黑後山路可能封閉，下山前先查。', ridge: '隱入山後', hue: '#ffb48a', what: '晴或多雲又見得到夕陽',
    next: (...a) => C.nextSunset(...a), light: (...a) => C.duskLight(...a), behind: (t) => `，約 <b>${t}</b> 隱入山後`, never: '，山稜擋住，下午照不到太陽' },
};
// 介紹卡：下一次日出或日落那個時段的預報。百岳卡片已有日出時刻與日照窗，只寫天氣；導覽點另寫時刻，有山稜時加寫見到太陽（或太陽隱入山後）的時刻。
// 寫日期不寫「明天」，卡片開著過了午夜也不會錯。日出圖或日落圖開著時寫圖上選的那天
export const CARD = { dawn: 'cardDawn', dusk: 'cardDusk', star: 'cardStar', sea: 'cardSea' };
export async function cardSunTime(side, lon, lat, elev, place = {}) {
  if (side === 'star') return cardStar(lon, lat, elev, place);
  if (side === 'sea') return cardSea(lon, lat, elev, place);
  S.card = [lon, lat, elev, place];
  const on = picked(side);
  return sunLine(SUN[side], lon, lat, elev, place, new Date(Math.max(Date.now(), on ? (on * DAY_S - TPE) * 1000 : 0)));
}
// now 之後第一次日出或日落：時刻、方位、山稜與那時的預報。介紹卡與行程共用
async function sunLine(K, lon, lat, elev, place, now) {
  const h = Math.max(0, elev), sea = K.next(lat, lon, h, now);
  const lost = (err) => { console.warn('[weather]', err); }; // 讀不到為 undefined，附近沒有預報點為 null
  const [lit, point] = await Promise.all([place.peak ? null : K.light(lat, lon, h, now).catch(lost), forecastPoint({ lon, lat, elev: h, ...place }).catch(lost)]);
  const sec = minute(sea.date), off = lit?.delayMin ?? 0, { date, week } = dayName(dayOf(sec));
  const ridge = !lit ? '' : !lit.date ? K.never : off >= 3 ? K.behind(hm(minute(lit.date))) : lit.ocean ? `，${K.ocean}` : '';
  const when = place.peak ? `${date} ${week}${K.name}時段` : `${date} ${week}${K.name} <b>${hm(sec)}</b>（${C.compassWord(sea.azimuth)}）${ridge}`;
  // 預報取見到太陽的時刻；離日出、日落超過一小時或見不到的取日出、日落時刻
  const f = point && await forecastAt(point, sec + (off <= 60 ? K.step * off * 60 : 0)).catch(lost);
  if (!f) return f === undefined ? `${when}<small>${K.part}預報暫時讀不到</small>` : place.peak ? null : when;
  const slot = f.hours > 12 ? '全日預報' : f.hours > 3 ? '半日預報' : `${hm(f.from).slice(0, 2)}–${hm(f.from + f.hours * 3600).slice(0, 2)} 時預報`;
  return `${when}<span>${skyIcon(f.text)}${C.esc(f.text)} <b>${range(f.lo, f.hi)}</b> · 降雨 ${rainText(f.pop)}${f.bf === null ? '' : ` · 風 ${f.bf} 級`}<small>${slot}</small></span>`;
}

// ---------------------------------------------------------------- 日出圖與日落圖：接下來幾個早晨或傍晚，哪裡放晴又見得到太陽
// 只用逐 3 小時預報涵蓋到的日子。山稜後面的，預報取見到太陽那一刻；日出後一小時、日落前半小時都被擋住的不列入
const LATE = 180; // 差不到 3 分鐘就當作日出、日落時見到（同介紹卡）
// 名單只列看得到太陽、也到得了的導覽點；水下與海上地點、科技園區、港口機場與工程設施仍在地圖上
const NOT_VIEW = new Set(['changhua_wind', 'thsr_express', 'kaohsiung_port', 'taoyuan_aero', 'xueshan_tunnel', 'yuanshanzi', 'huwei_thsr_settlement', 'kaohsiung_hydrogen_hub']);
const isView = (s) => s.elev >= 0 && (s.group !== 'tech' || s.id === 'lulin_observatory') && !NOT_VIEW.has(s.id);
const REGIONS = [['北部', '基隆市臺北市新北市桃園市新竹市新竹縣'], ['中部', '苗栗縣臺中市彰化縣南投縣雲林縣'], ['南部', '嘉義縣嘉義市臺南市高雄市屏東縣'], ['東部', '宜蘭縣花蓮縣臺東縣'], ['離島', '澎湖縣金門縣連江縣']];

// 導覽點與登山預報點逐一取逐 3 小時預報，交給 build(地點, 海拔, 時段, 氣溫換算) 算出每天一筆
const slotsOf = async (point) => (await load(point.hoursId)).rows.find((x) => x[0] === point.name)?.[3] || [];
async function loadPlaces(build) {
  const missing = new Set(); // 個別縣市讀不到時略過並註明，不影響其他地點
  const [{ rows, issued }, high] = await Promise.all([load('mountains'), load('mountain-hours').catch(() => null)]);
  if (!high) missing.add('高山逐時預報');
  const times = async (p, h, point) => {
    if (point.hoursId === 'mountain-hours' && !high) return [];
    return build(p, h, await slotsOf(point), point.shift);
  };
  const points = await Promise.all([
    ...C.SPOTS.map(async (s) => {
      const h = Math.max(0, s.elev);
      try {
        const point = await forecastPoint({ lon: s.lon, lat: s.lat, elev: h, town: s.town });
        return point && { id: s.id, name: s.short, lon: s.lon, lat: s.lat, town: s.town, view: isView(s), rank: C.FEATURED.has(s.id) ? 0 : 1, issued: point.issued, times: await times(s, h, point) };
      } catch { missing.add(s.town.slice(0, 3)); return null; }
    }),
    // 署方登山預報點都是山頂；沒有烘製過稜線的新點，海拔取地形
    ...(high ? rows : []).map(async ([name, lon, lat]) => {
      const h = (await C.ridgeSite(lon, lat))?.h ?? Math.max(0, await C.elevationAt(lon, lat, 11));
      return { official: true, view: true, name, lon, lat, rank: 2, issued, times: await times({ lon, lat }, h, { hoursId: 'mountain-hours', name, shift: 0 }) };
    }).map((p) => p.catch(() => null)),
  ]);
  const known = points.filter((p) => p?.times.length);
  if (!known.some((p) => p.id)) throw Error('逐 3 小時預報沒有回應');
  return { points: known, missing: [...missing], issued: Math.min(...known.map((p) => p.issued)) };
}

const loadSun = (side) => loadPlaces(async (p, h, slots, shift) => {
  const K = SUN[side], out = [];
  for (let k = 0; k < 5; k++) {
    const { sea, date, ocean } = await K.light(p.lat, p.lon, h, new Date(Date.now() + k * DAY_S * 1000), K.limit), sec = minute(sea.date), lit = date && minute(date);
    const s = slotAt(slots, lit || sec), near = lit && Math.abs(lit - sec) < LATE;
    // 今天傍晚太陽已經隱入山後的地方不再列出
    if (s && (lit || sec) > Date.now() / 1000) out.push({ day: dayOf(sec), sea: sec, lit: near ? sec : lit, ocean: near && ocean, f: slotForecast(s, shift) });
  }
  return out;
});

const goodTimes = (data, day) => data.points.flatMap((p) => { const m = p.view && p.times.find((x) => x.day === day); return m && m.lit && fair(m.f.text) ? [{ p, m }] : []; });

// 多數地點都有預報的日子才能選；還沒選過就用最近的一天
function pickDays(mode, spots) {
  const days = [...new Set(spots.flatMap((p) => p.times.map((m) => m.day)))].sort((a, b) => a - b).filter((d) => spots.filter((p) => p.times.some((m) => m.day === d)).length > spots.length / 2);
  if (!days.includes(S.sun[mode])) S.sun[mode] = days[0];
  return days;
}

// 地點名單，預設依地區分組；總覽自己給分組、每列的內容與加入行程鈕
const BY_REGION = REGIONS.map(([name, counties]) => [name, (x) => counties.includes(x.p.town.slice(0, 3))]);
function drawPick(sorted, hue, row, { groups = BY_REGION, title = '依地區挑地點', foot = '' } = {}) {
  const html = groups.map(([name, has]) => {
    const list = sorted.filter(has);
    return list.length ? `<div><b>${name}</b><span>${list.map((x) => { const r = row(x); return `<button type="button" ${x.p.id ? `data-spot="${x.p.id}"` : `data-sea="${x.p.i}"`} aria-label="${C.esc(x.p.name)}，${C.esc(r.words)}">${r.html || `${r.icon}${C.esc(x.p.name)} <i>${r.tag ? `<small>${r.tag}</small>` : ''}<b>${r.time}</b></i>`}</button>${r.after || ''}`; }).join('')}</span></div>` : '';
  }).join('') + foot;
  $('wxPick').querySelector('summary').textContent = title;
  $('wxPick').classList.toggle('go', S.mode === 'go');
  $('wxFrom').hidden = S.mode !== 'go';
  if (S.pick !== html) $('wxPickList').innerHTML = S.pick = html; // 定時更新而內容沒變時不重畫，捲動位置與焦點留著
  $('wxPick').style.setProperty('--sun', hue);
  $('wxPick').hidden = !sorted.length;
}

function showSun(data) {
  const side = S.mode, K = SUN[side];
  const spots = data.points.filter((p) => p.id);
  const days = pickDays(side, spots);
  dayButtons(data, days, S.sun[side], spots.filter((p) => p.view).length, (d) => goodTimes(data, d).filter((x) => x.p.id).length, K.what);
  const good = goodTimes(data, S.sun[side]), set = new Set(good.map((x) => x.p));
  // 名單依地區分組，晴在前、降雨機率低的在前
  const sorted = good.filter((x) => x.p.id).sort((a, b) => RANK.indexOf(skyKind(a.m.f.text)) - RANK.indexOf(skyKind(b.m.f.text)) || (a.m.f.pop ?? 0) - (b.m.f.pop ?? 0) || a.p.rank - b.p.rank || a.m.lit - b.m.lit);
  drawPick(sorted, K.hue, ({ m }) => ({ icon: skyIcon(m.f.text), tag: m.ocean && K.tag, time: hm(m.lit), words: `${m.f.text}，${hm(m.lit)} ${sunWord(K, m)}` }));
  map.getSource('wx').setData({ type: 'FeatureCollection', features: data.points.flatMap((p, i) => {
    const m = p.times.find((x) => x.day === S.sun[side]), on = set.has(p);
    return m ? [{ type: 'Feature', properties: { i, kind: skyKind(m.f.text), k: p.rank + (on ? 0 : 3), ...(on ? { hue: K.hue } : { dim: 1 }), s: m.lit ? hm(m.lit) : '', l: `${p.name}\n${m.lit ? `${hm(m.lit)} ` : ''}${sunWord(K, m)}` }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }] : [];
  }) });
  return addForecastLayer();
}

const sunWord = (K, m) => (!m.lit ? '山稜擋住' : m.lit !== m.sea ? K.ridge : m.ocean ? K.sea : K.name);
const sunList = (K, list) => `<ol class="wk mornings">${list.map((m) => { const { day, lit, f } = m; return `<li><b>${relDay(day)}</b><i>${dayName(day).date}</i>${skyIcon(f.text)}<span>${C.esc(f.text)}</span><b>${range(f.lo, f.hi)}</b><span>${lit ? `${hm(lit)} ` : ''}${sunWord(K, m)}</span></li>`; }).join('')}</ol>`;

// ---------------------------------------------------------------- 觀星圖：接下來幾晚，哪裡放晴又少光害，幾點沒有月光
// 光害是全天人造光與自然夜空亮度的比值，由 tools/bake-sky.mjs 算成 8 位元格網 sky.png（值 = 56 × log10(比值) + 113）。
// 10 以上看不到銀河（Duriscoe 等人 2018）；4 約為天頂每平方角秒 21 等，銀河看得清楚，以此為列入名單的界線
const GLOW = { west: 118, south: 21.6, step: 0.02 }, DARK_SITE = 4; // 格網同 bake-sky.mjs 的 GRID
const glowWord = (v) => (v <= 1 ? '光害很少' : v <= DARK_SITE ? '光害少' : v <= 10 ? '光害中等，銀河偏淡' : '光害重，看不到銀河');
const STAR_HUE = '#b9c8ff';

let glowJob = null;
const loadGlow = () => glowJob ||= (async () => {
  const r = await fetch('./sky.png?v=2.43.0', { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw Error(`sky.png ${r.status}`);
  const img = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' }), { width: w, height: h } = img;
  const cv = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, w, h).data, at = (i, j) => px[(Math.max(0, Math.min(h - 1, j)) * w + Math.max(0, Math.min(w - 1, i))) * 4];
  // 格心之間雙線性內插（對數值）
  S.glow = (lon, lat) => {
    const x = (lon - GLOW.west) / GLOW.step - 0.5, y = h - 0.5 - (lat - GLOW.south) / GLOW.step, i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    return 10 ** (((at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v - 113) / 56);
  };
  S.glowBox = [GLOW.west, GLOW.south, GLOW.west + w * GLOW.step, GLOW.south + h * GLOW.step];
  return S.glow;
})().catch((err) => { glowJob = null; throw Object.assign(err, { what: '光害資料' }); });

// 光害底色：逐列換成麥卡托，四邊淡出，不留方框
async function showGlow() {
  if (!map.getLayer('wx-sky')) {
    const [w, s, e, n] = S.glowBox, W = 460, my = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)), H = Math.round((W * (my(n) - my(s))) / ((e - w) * RAD));
    const cv = document.createElement('canvas'), img = new ImageData(W, H);
    Object.assign(cv, { width: W, height: H });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const lat = (2 * Math.atan(Math.exp(my(n) - ((y + 0.5) / H) * (my(n) - my(s)))) - Math.PI / 2) / RAD, lon = w + ((x + 0.5) / W) * (e - w);
      const c = parseInt(rampColor(GLOW_RAMP, Math.log10(S.glow(lon, lat))).slice(1), 16), edge = Math.min(x, y, W - 1 - x, H - 1 - y) / 36;
      img.data.set([c >> 16, (c >> 8) & 255, c & 255, 255 * Math.min(1, edge) ** 1.5], (y * W + x) * 4);
    }
    cv.getContext('2d').putImageData(img, 0, 0);
    if (!map.getSource('wx-sky')) map.addSource('wx-sky', { type: 'image', url: cv.toDataURL(), coordinates: [[w, n], [e, n], [e, s], [w, s]] });
    map.getSource('wx-sky').attribution = '夜間燈光 VIIRS，EOG／世界銀行（CC BY 4.0）'; // image 來源不收 attribution 選項，直接設在物件上
    map.addLayer({ id: 'wx-sky', type: 'raster', source: 'wx-sky', paint: { 'raster-opacity': 0.8, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, map.getLayer('shade') ? 'shade' : undefined);
  }
  map.setLayoutProperty('wx-sky', 'visibility', 'visible');
}

// 月亮的位置與被照亮的比例：《天文年曆》低精度公式，位置誤差約 0.3°
function moonAt(sec) {
  const n = sec / DAY_S + 2440587.5 - 2451545, t = n / 36525, sin = (a, b) => Math.sin((a + b * t) * RAD), cos = (a, b) => Math.cos((a + b * t) * RAD);
  const l = RAD * (218.32 + 481267.881 * t + 6.29 * sin(135, 477198.87) - 1.27 * sin(259.3, -413335.36) + 0.66 * sin(235.7, 890534.22) + 0.21 * sin(269.9, 954397.74) - 0.19 * sin(357.5, 35999.05) - 0.11 * sin(186.5, 966404.03));
  const b = RAD * (5.13 * sin(93.3, 483202.02) + 0.28 * sin(228.2, 960400.89) - 0.28 * sin(318.3, 6003.15) - 0.17 * sin(217.6, -407332.21));
  const sun = RAD * (280.46 + 0.9856474 * n + 1.915 * sin(357.528, 35999.05)), tilt = 23.439 * RAD;
  return {
    ra: Math.atan2(Math.sin(l) * Math.cos(tilt) - Math.tan(b) * Math.sin(tilt), Math.cos(l)), dec: Math.asin(Math.sin(b) * Math.cos(tilt) + Math.cos(b) * Math.sin(tilt) * Math.sin(l)),
    parallax: 0.9508 + 0.0518 * cos(135, 477198.87) + 0.0095 * cos(259.3, -413335.36) + 0.0078 * cos(235.7, 890534.22) + 0.0028 * cos(269.9, 954397.74),
    lit: (1 - Math.cos(b) * Math.cos(l - sun)) / 2, waxing: Math.sin(l - sun) > 0,
  };
}
// 赤經赤緯（弧度）在某地某時的高度角（度）
function altitudeOf({ ra, dec }, sec, lat, lon) {
  const gmst = 18.697374558 + 24.06570982441908 * (sec / DAY_S + 2440587.5 - 2451545), H = (gmst * 15 + lon) * RAD - ra;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(H)) / RAD;
}
const MILKY = { ra: 266.417 * RAD, dec: -29.008 * RAD }; // 銀河中心（人馬座 A*）

// 一個晚上（當天中午到隔天中午）：dark 是太陽低於地平線 18° 的時段；win 是其中最長一段沒有月亮的時間，不到一小時就用整段 dark 並標 moon
const nights = new Map();
export function nightOf(day, lat, lon) {
  const la = +lat.toFixed(1), lo = +lon.toFixed(1), key = `${day},${la},${lo}`; // 0.1° 內共用，時刻差不到半分鐘
  if (nights.has(key)) return nights.get(key);
  const noon = day * DAY_S - TPE + 43200, STEP = 600;
  // f 大於 0 的各段起訖，10 分鐘取樣、中間線性內插
  const spans = (f) => {
    const out = [];
    let before = f(noon), from = before > 0 ? noon : null;
    for (let s = noon + STEP; s <= noon + DAY_S; s += STEP) {
      const v = f(s), cross = s - (STEP * v) / (v - before);
      if (v > 0 && from === null) from = cross;
      if (v <= 0 && from !== null) { out.push([from, cross]); from = null; }
      before = v;
    }
    if (from !== null) out.push([from, noon + DAY_S]);
    return out;
  };
  const longest = (list, [a, b]) => list.map(([x, y]) => [Math.max(a, x), Math.min(b, y)]).reduce((m, x) => (x[1] - x[0] > (m ? m[1] - m[0] : 0) ? x : m), null);
  const long = (x) => x && x[1] - x[0] >= 3600;
  // 月亮上緣高過地平線（折射與月半徑合計 0.833°）；近處天體要扣視差
  const up = (sec) => { const m = moonAt(sec), a = altitudeOf(m, sec, la, lo); return a - m.parallax * Math.cos(a * RAD) + 0.833; };
  const dark = spans((s) => -18 - C.sunPosition(new Date(s * 1000), la, lo).altitude)[0], gap = longest(spans((s) => -up(s)), dark), moon = !long(gap), win = moon ? dark : gap;
  const milky = moon ? null : longest(spans((s) => altitudeOf(MILKY, s, la, lo) - 10), win), { lit, waxing } = moonAt((win[0] + win[1]) / 2);
  const night = { dark, win, moon, always: !gap, lit, waxing, milky: long(milky) ? milky : null };
  nights.set(key, night);
  return night;
}
const tonight = () => dayOf(Date.now() / 1000 - 6 * 3600); // 清晨六點前還算前一晚
const spanText = ([a, b]) => `${hm(minute(a * 1000))}–${hm(minute(b * 1000))}`;
const percent = (v) => `${Math.round(v * 100)}%`;

// 這一晚的逐 3 小時預報：segs 是各時段天氣，run 是 win 裡最長一段晴天（至少一小時）
const clear = (t) => ['sun', 'part'].includes(skyKind(t));
function starTime(day, lat, lon, slots, shift, from = 0) {
  const night = nightOf(day, lat, lon), a = Math.max(night.win[0], from), b = night.win[1];
  const list = slots.filter((s) => s[TO] > a && s[FROM] < b);
  if (b - a < 1800 || !list.length || list[0][FROM] > a || list.at(-1)[TO] < b - 3600) return null; // 夜晚過了，或預報沒有涵蓋
  const segs = [];
  let run = null, now = null;
  for (const s of list) {
    const x = Math.max(a, s[FROM]), y = Math.min(b, s[TO]), last = segs.at(-1);
    if (last?.text === s[TEXT]) last.to = y; else segs.push({ from: x, to: y, text: s[TEXT] });
    now = clear(s[TEXT]) ? [now ? now[0] : x, y] : null;
    if (now && now[1] - now[0] > (run ? run[1] - run[0] : 0)) run = now;
  }
  const nums = (k) => list.map((s) => s[k]).filter((v) => v !== null), pick = (k, f) => (nums(k).length ? f(...nums(k)) : null);
  const main = segs.reduce((m, s) => (s.to - s.from > m.to - m.from ? s : m));
  return { day, night, segs, run: run && run[1] - run[0] >= 3600 ? run : null, f: { text: main.text, lo: shifted(pick(LOW, Math.min), shift), hi: shifted(pick(HIGH, Math.max), shift), pop: pick(POP, Math.max), bf: pick(BF, Math.max) } };
}

async function loadStar() {
  const glow = await loadGlow(), first = tonight();
  const data = await loadPlaces((p, h, slots, shift) => [0, 1, 2, 3, 4].map((k) => starTime(first + k, p.lat, p.lon, slots, shift, Date.now() / 1000)).filter(Boolean));
  for (const p of data.points) p.glow = glow(p.lon, p.lat);
  return data;
}

const goodNights = (data, day) => data.points.flatMap((p) => { const m = p.view && p.glow <= DARK_SITE && p.times.find((x) => x.day === day); return m && m.run ? [{ p, m }] : []; });

// 月相：亮的一側在盈月是右邊、虧月是左邊
const moonIcon = ({ lit, waxing }) => { const r = 5 * Math.abs(1 - 2 * lit); return `<svg class="moon" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5"/><path d="M6 1A5 5 0 0 1 6 11A${r.toFixed(2)} 5 0 0 ${lit > 0.5 ? 1 : 0} 6 1Z"${waxing ? '' : ' transform="rotate(180 6 6)"'}/></svg>`; };
const middle = (day) => nightOf(day, 23.7, 121); // 說明列與月相用臺灣中央的時刻，各地差幾分鐘

function showStar(data) {
  const spots = data.points.filter((p) => p.id), days = pickDays('star', spots), on = S.sun.star, now = tonight();
  dayButtons(data, days, on, spots.filter((p) => p.view && p.glow <= DARK_SITE).length, (d) => goodNights(data, d).filter((x) => x.p.id).length, '放晴又少光害', [now, '今晚'],
    (d) => [moonIcon(middle(d)), `，月亮 ${percent(middle(d).lit)}`]);
  const good = goodNights(data, on), set = new Set(good.map((x) => x.p)), len = (x) => x.m.run[1] - x.m.run[0];
  drawPick(good.filter((x) => x.p.id).sort((a, b) => len(b) - len(a) || a.p.glow - b.p.glow), STAR_HUE, ({ p, m }) => ({ icon: icon('star'), tag: p.glow <= 1 && '很暗', time: spanText(m.run), words: `${spanText(m.run)} 放晴，${glowWord(p.glow)}` }));
  const hour = (sec) => +hm(minute(sec * 1000) + 1800).slice(0, 2);
  map.getSource('wx').setData({ type: 'FeatureCollection', features: data.points.flatMap((p, i) => {
    const m = p.times.find((x) => x.day === on), ok = set.has(p);
    if (!m) return [];
    return [{ type: 'Feature', properties: { i, kind: m.run ? 'star' : skyKind(m.f.text), k: p.rank + (ok ? 0 : 3), ...(ok ? { hue: STAR_HUE } : { dim: 1 }), s: ok ? `${hour(m.run[0])}–${hour(m.run[1]) || 24} 時` : '', l: `${p.name}\n${ok ? spanText(m.run) : m.run ? glowWord(p.glow).split('，')[0] : m.f.text}` }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }];
  }) });
  showGlow();
  redrawCard();
  return addForecastLayer();
}

const moonNote = ({ dark, win, moon, always, lit }) => {
  const late = win[0] - dark[0] > 60, early = dark[1] - win[1] > 60, at = (s) => `<b>${hm(minute(s * 1000))}</b>`;
  return `月亮 ${percent(lit)}，${moon ? `${always ? '' : '幾乎'}整夜有月光，看得到亮星、看不到銀河` : late && early ? `${at(win[0])}–${at(win[1])} 沒有月光` : late ? `${at(win[0])} 月落後沒有月光` : early ? `${at(win[1])} 月出前沒有月光` : '整夜沒有月光'}`;
};
function describeStar(data) {
  const on = S.sun.star, { week, date } = dayName(on), n = middle(on), good = goodNights(data, on), spots = good.filter((x) => !x.p.official).length;
  const part = n.moon || spanText(n.win) === spanText(n.dark) ? '' : '沒有月光時'; // 名單只看沒有月光的那一段
  return items(`<b>${date} ${week}</b>晚上 天黑 <b>${spanText(n.dark)}</b>`, moonNote(n), n.milky && `銀河中心 <b>${spanText(n.milky)}</b> 在南方天空`,
    good.length ? `${part}放晴又少光害：導覽點 <b>${spots}</b> 處、山頂 ${good.length - spots} 處` : `這晚${part}沒有放晴又少光害的地方`, `${hm(data.issued)} 發布`, data.missing.length && `${data.missing.join('、')}暫時讀不到`);
}
const starList = (p) => `<br>${glowWord(p.glow)}<ol class="wk mornings">${p.times.map((m) => `<li><b>${m.day === tonight() ? '今晚' : dayName(m.day).week}</b><i>${dayName(m.day).date}</i>${icon(m.run ? 'star' : skyKind(m.f.text))}<span>${C.esc(m.run ? '晴' : m.f.text)}</span><b>${range(m.f.lo, m.f.hi)}</b><span>${m.run ? spanText(m.run) : ''}</span></li>`).join('')}</ol>`;

// 介紹卡的觀星時段：天黑後沒有月光的時間、光害與各時段天氣。光害中等以上的地方只在觀星圖開著時寫
async function cardStar(lon, lat, elev, place) {
  S.card = [lon, lat, elev, place];
  const lost = (err) => { console.warn('[weather]', err); }, glow = (await loadGlow().catch(lost))?.(lon, lat);
  if (glow === undefined || (glow > DARK_SITE && S.mode !== 'star')) return null;
  const now = Date.now() / 1000;
  let day = picked('star') || tonight();
  if (nightOf(day, lat, lon).win[1] < now + 1800) day++;
  const n = nightOf(day, lat, lon), { date, week } = dayName(day), late = n.win[0] - n.dark[0] > 60, early = n.dark[1] - n.win[1] > 60;
  const when = `${date} ${week}觀星 <b>${spanText(n.win)}</b>${n.moon ? `，整夜有月光（月亮 ${percent(n.lit)}）` : late && early ? '（沒有月光）' : late ? '（月落後）' : early ? '（月出前）' : '，沒有月光'}，${glowWord(glow)}`;
  const point = await forecastPoint({ lon, lat, elev: Math.max(0, elev), ...place }).catch(lost), slots = point && await slotsOf(point).catch(lost);
  if (!slots) return point === null ? when : `${when}<small>夜間預報暫時讀不到</small>`;
  const m = starTime(day, lat, lon, slots, point.shift);
  if (!m) return when;
  const { f } = m, one = m.segs.length === 1;
  return `${when}<span>${m.segs.map((s) => `${icon(clear(s.text) ? 'star' : skyKind(s.text))}${one ? '' : `${spanText([s.from, s.to])} `}${C.esc(s.text)}`).join(' ')} <b>${range(f.lo, f.hi)}</b> · 降雨 ${rainText(f.pop)}${f.bf === null ? '' : ` · 風 ${f.bf} 級`}</span>`;
}

// ---------------------------------------------------------------- 海況圖：選一天，看海邊哪裡浪小、幾點乾潮
// 浪高是署方海水浴場、衝浪、潛水、海釣與漁港的逐 3 小時模式預報（約三天），潮汐是同一批地點與沿海鄉鎮的乾滿潮預報。
// 週期 8 秒以上且浪高 1.5 公尺以上寫成長浪，同署方長浪監測的警戒條件
const HEIGHT = 1, PERIOD = 2, COMING = 3, ID = 4; // 波浪時段的欄位；ID 是地點列的署方編號
const CM = 1, HIGH_TIDE = 2, TIDE_SIZE = 3; // 乾滿潮的欄位
const MODERATE = 1.5, SEA_HUE = '#8fdcff';
const SEA_KIND = { A: '海水浴場', O: '衝浪點', N: '潛點', B: '海釣點', I: '漁港' }; // 署方編號的第一個字母；同名又相距不到 3 km 的併成一處
// 看得到海、踩得到水或在海上的導覽點，介紹卡會寫海況
const COAST = new Set(['kl_island', 'gaomei_wind', 'dadu_estuary', 'qigu_oyster', 'qigu_blackfaced_spoonbill', 'taijiang_wetland', 'donggang_cage', 'liuqiu_canyon', 'eluanbi_light', 'kenting_southern_cross',
  'lanyu_green', 'hoover_wreck', 'baxiandong_caves', 'suhua_qingshui', 'guishan_milky', 'kueishan_vent', 'penghu_basalt', 'penghu_cage', 'jiangjun_wreck', 'matsu_blue_tears']);
const waveWord = (h) => (h < 0.6 ? '' : h < MODERATE ? '小浪' : h < 2.5 ? '中浪' : h <= 6 ? '大浪' : '巨浪');
const between = (lo, hi, d = 1) => (num(lo, d) === num(hi, d) ? num(hi, d) : `${num(lo, d)}–${num(hi, d)}`);
const seaName = (name) => name.replace(/^(海水浴場|衝浪|潛點|海釣|漁港)/, '').replace('防坡堤', '防波堤'); // 署方檔案的筆誤

function nearestRow(rows, lon, lat, max) {
  let best = null;
  for (const row of rows) { const d = C.distanceKm([lon, lat], [row[LON], row[LAT]]); if (d <= max && !(best?.d <= d)) best = { row, d }; }
  return best;
}
// 導覽點取 12 km 內最近的潮汐點與波浪點
const seaRows = (waves) => waves.rows.filter((r) => SEA_KIND[r[ID][0]]);
function coastPoint(lon, lat, tides, waves) {
  const t = tides && nearestRow(tides.rows, lon, lat, 12), w = waves && nearestRow(seaRows(waves), lon, lat, 12);
  const from = (x) => `${seaName(x.row[NAME])}（${x.d.toFixed(1)} km）`;
  return { tide: t?.row[3], wave: w?.row[3], from: [t && `潮汐取${from(t)}`, w && `浪高取${from(w)}`].filter(Boolean).join('、') };
}

async function loadSea() {
  const missing = [], tideJob = load('tides').catch((err) => { console.warn('[weather]', err); missing.push('潮汐'); return null; });
  const waves = await load('waves').catch((cause) => { throw Object.assign(Error('波浪預報沒有回應', { cause }), { what: '浪高預報' }); });
  const tides = await tideJob, byId = new Map(tides?.rows.map((r) => [r[ID], r])), towns = (tides?.rows || []).filter((r) => !SEA_KIND[r[ID][0]]);
  const places = towns.length ? towns : C.SPOTS.map((s) => [s.town, s.lon, s.lat]), townOf = (lon, lat) => nearestRow(places, lon, lat, Infinity).row[NAME];
  const points = C.SPOTS.filter((s) => COAST.has(s.id)).map((s) => ({ id: s.id, name: s.short, lon: s.lon, lat: s.lat, town: s.town, rank: C.FEATURED.has(s.id) ? 0 : 1, ...coastPoint(s.lon, s.lat, tides, waves) }));
  const seen = [];
  Object.entries(SEA_KIND).forEach(([letter, kind], k) => {
    for (const w of waves.rows) {
      if (w[ID][0] !== letter) continue;
      const t = byId.get(w[ID]), [title, lon, lat] = t || w, name = seaName(title), same = seen.find((p) => p.base === name && C.distanceKm([p.lon, p.lat], [lon, lat]) < 3);
      if (same) { same.kinds.push(kind); continue; }
      seen.push({ base: name, name: letter === 'I' && !name.endsWith('漁港') ? `${name}漁港` : name, kinds: [kind], lon, lat, town: townOf(lon, lat), rank: k + 1, tide: t?.[3], wave: w[3] });
    }
  });
  // 附近 6 km 沒有上面這些地點的沿海鄉鎮（蘭嶼、東引等）只有潮汐
  const far = towns.filter((t) => !seen.some((p) => C.distanceKm([p.lon, p.lat], [t[LON], t[LAT]]) < 6)).map((t) => ({ name: t[NAME].slice(3), kinds: ['沿海鄉鎮'], lon: t[LON], lat: t[LAT], town: t[NAME], rank: 6, tide: t[3] }));
  return { points: [...points, ...seen, ...far].map((p, i) => Object.assign(p, { i })), missing, issued: waves.issued, alerts: waves.alerts, seen: waves.seen };
}

// 一處一天：白天（6 到 18 時）還沒過的浪高，與當天的乾滿潮
const daylight = (sec, day) => sec >= day * DAY_S - TPE + 21600 && sec <= day * DAY_S - TPE + 64800;
function seaDay(p, day) {
  const now = Date.now() / 1000, waves = (p.wave || []).filter((s) => daylight(s[0], day) && s[0] > now - 5400), hs = waves.map((s) => s[HEIGHT]);
  const tides = (p.tide || []).filter((e) => dayOf(e[0]) === day), cm = tides.map((e) => e[CM]);
  return { waves, lo: Math.min(...hs), hi: hs.length ? Math.max(...hs) : null, top: waves.find((s) => s[HEIGHT] === Math.max(...hs)), swell: waves.some((s) => s[HEIGHT] >= MODERATE && s[PERIOD] >= 8),
    tides, span: tides.length > 1 ? (Math.max(...cm) - Math.min(...cm)) / 100 : null, low: tides.find((e) => !e[HIGH_TIDE] && daylight(e[0], day) && e[0] > now) };
}
// 波浪預報涵蓋到下午三點的日子才列
const seaDays = (points) => [0, 1, 2, 3].map((k) => dayOf(Date.now() / 1000) + k).filter((d) => points.some((p) => p.wave?.at(-1)[0] >= d * DAY_S - TPE + 54000 && seaDay(p, d).waves.length));
const onShore = (p) => p.wave && (p.id || p.kinds.some((k) => ['海水浴場', '衝浪點', '潛點'].includes(k))); // 名單與處數：導覽點、海水浴場、衝浪點與潛點
const waveDot = (h) => `<svg class="wx-dot" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill="${rampColor(WAVE_RAMP, h)}"/></svg>`;

function showSea(data) {
  const days = seaDays(data.points), list = data.points.filter(onShore);
  if (!days.length) throw Object.assign(Error('波浪預報已過期'), { what: '浪高預報' });
  if (!days.includes(S.sun.sea)) S.sun.sea = days[0];
  const on = S.sun.sea;
  dayButtons(data, days, on, list.length, (d) => list.filter((p) => seaDay(p, d).hi < MODERATE).length, '白天浪高不到 1.5 公尺');
  $('wxDays').setAttribute('aria-label', '選一天看海況；數字是白天浪高不到 1.5 公尺的海邊地點');
  drawPick(list.map((p) => ({ p, m: seaDay(p, on) })).sort((a, b) => a.m.hi - b.m.hi), SEA_HUE,
    ({ m }) => ({ icon: waveDot(m.hi), tag: m.low && `乾潮 ${hm(m.low[0])}`, time: `${num(m.hi)} m`, words: `白天浪高最大 ${num(m.hi)} 公尺${m.low ? `，乾潮 ${hm(m.low[0])}` : ''}` }));
  map.getSource('wx').setData({ type: 'FeatureCollection', features: data.points.flatMap((p) => {
    const m = seaDay(p, on), low = m.low ? `乾潮 ${hm(m.low[0])}` : '', head = m.top && TOWARD[m.top[COMING]];
    if (m.hi === null && !m.tides.length) return [];
    const look = m.hi === null ? { c: '#a9bccb', r: 4.6, s: '' } : { c: rampColor(WAVE_RAMP, m.hi), s: num(m.hi), ...(head === undefined ? { r: 5 } : { rot: head, r: 0.5 + Math.min(m.hi, 4) / 6 }) };
    return [{ type: 'Feature', properties: { i: p.i, k: p.rank, ...look, l: `${p.name}\n${[m.hi === null ? '' : `${num(m.hi)} m`, low].filter(Boolean).join(' · ')}` }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }];
  }) });
}
// 來向換成箭頭方向：浪往哪裡走
const TOWARD = Object.fromEntries(['北', '北北東', '東北', '東北東', '東', '東南東', '東南', '南南東', '南', '南南西', '西南', '西南西', '西', '西北西', '西北', '北北西'].map((w, i) => [w, (i * 22.5 + 180) % 360]));

const kindNote = (p) => (p.id || p.kinds[0] === '漁港' ? '' : `（${p.kinds[0]}）`);
function describeSea(data) {
  const on = S.sun.sea, { week, date } = dayName(on), all = data.points.map((p) => ({ p, m: seaDay(p, on) })), list = all.filter((x) => onShore(x.p));
  const calm = list.filter((x) => x.m.hi < MODERATE).length, big = all.filter((x) => x.m.hi !== null).reduce((a, b) => (b.m.hi > a.m.hi ? b : a)), tide = all.reduce((a, b) => (b.m.span > (a?.m.span ?? 0) ? b : a), null), swell = all.filter((x) => x.m.swell).length;
  return items(`<b>${date} ${week}</b> 白天浪高不到 1.5 m 的海邊地點 <b>${calm}</b> 處，共 ${list.length} 處`, `浪最大 <b>${num(big.m.hi)} m</b> ${C.esc(big.p.name)}${kindNote(big.p)}`, swell && `<em>有長浪 ${swell} 處</em>`,
    tide && `潮差最大 <b>${num(tide.m.span)} m</b> ${C.esc(tide.p.name)}`, '箭頭是浪前進的方向', `${hm(data.issued)} 發布`,
    data.alerts?.length && `<em>長浪監測（${hm(data.seen)} 前）：${data.alerts.map(([name, state, h]) => `${C.esc(name)} ${C.esc(state)}${h === null ? '' : ` ${num(h)} m`}`).join('、')}</em>`,
    data.alerts === null && '長浪監測暫時讀不到', data.missing.length && `${data.missing.join('、')}暫時讀不到`);
}

// 一天的潮位曲線：乾滿潮之間以餘弦內插；淺色帶是白天（6 到 18 時）。下方是逐 3 小時的浪高
export function tideAt(list, sec) {
  const i = list.findIndex((e, k) => e[0] <= sec && list[k + 1]?.[0] > sec);
  if (i < 0) return null;
  const [a, b] = [list[i], list[i + 1]];
  return { cm: (a[CM] + b[CM]) / 2 + ((a[CM] - b[CM]) / 2) * Math.cos((Math.PI * (sec - a[0])) / (b[0] - a[0])), rising: b[CM] > a[CM] };
}
function seaChart(p, day) {
  const start = day * DAY_S - TPE, L = 34, W = 290, x = (sec) => +(L + ((sec - start) / DAY_S) * W).toFixed(1), { tides } = seaDay(p, day), now = Date.now() / 1000;
  const waves = (p.wave || []).filter((s) => dayOf(s[0]) === day), at = (y, title, cells) => `<text class="t" x="0" y="${y}">${title}</text>${cells.join('')}`;
  const cm = tides.map((e) => e[CM]), mid = (Math.max(...cm) + Math.min(...cm)) / 2, half = Math.max(50, (Math.max(...cm) - Math.min(...cm)) / 2), y = (v) => +(38 - ((v - mid) / half) * 20).toFixed(1); // 潮差小的地方曲線畫得平
  const curve = tides.length ? [...Array(97)].flatMap((_, i) => { const v = tideAt(p.tide, start + i * 900); return v ? [`${x(start + i * 900)} ${y(v.cm)}`] : []; }) : [];
  const live = dayOf(now) === day && tides.length && tideAt(p.tide, now);
  const label = (e) => { const px = x(e[0]), side = px < L + 30 ? 'start' : px > L + W - 30 ? 'end' : 'middle'; return `<circle cx="${px}" cy="${y(e[CM])}" r="3.5"/><text class="v" text-anchor="${side}" x="${side === 'middle' ? px : side === 'start' ? Math.max(L, px - 4) : Math.min(L + W, px + 4)}" y="${y(e[CM]) + (e[HIGH_TIDE] ? -8 : 16)}">${hm(e[0])} <tspan>${Math.round(e[CM] / 10) > 0 ? '+' : ''}${num(e[CM] / 100)}</tspan></text>`; };
  const words = [tides.length && `潮位：${tides.map((e) => `${hm(e[0])} ${e[HIGH_TIDE] ? '滿潮' : '乾潮'} ${num(e[CM] / 100)} 公尺`).join('、')}`, waves.length && `浪高：${waves.map((s) => `${+hm(s[0]).slice(0, 2)} 時 ${num(s[HEIGHT])} 公尺`).join('、')}`].filter(Boolean).join('；');
  const top = curve.length ? 0 : 74;
  return `<svg class="sea-chart" viewBox="0 ${top} 326 ${(waves.length ? 108 : 92) - top}" role="img" aria-label="${words}">`
    + (curve.length ? `<rect class="day" x="${x(start + 21600)}" y="4" width="${W / 2}" height="72" rx="3"/><path class="fill" d="M${curve[0].split(' ')[0]} 76L${curve.join('L')}L${curve.at(-1).split(' ')[0]} 76Z"/><path class="line" d="M${curve.join('L')}"/>${live ? `<path class="now" d="M${x(now)} 4V76"/>` : ''}${tides.map(label).join('')}` : '')
    + at(88, '時', [0, 3, 6, 9, 12, 15, 18, 21].map((h) => `<text class="t" text-anchor="middle" x="${x(start + h * 3600) + (h ? 0 : 4)}" y="88">${h}</text>`))
    + (waves.length ? at(103, '浪 m', waves.map((s) => `<text text-anchor="middle" x="${x(s[0]) + (s[0] === start ? 4 : 0)}" y="103">${num(s[HEIGHT])}</text>`)) : '') + '</svg>';
}
function seaBlock(p, day, chart) {
  const m = seaDay(p, day), { week, date } = dayName(day), at = (k) => m.tides.filter((e) => e[HIGH_TIDE] === k).map((e) => `<b>${hm(e[0])}</b>`).join('、'), ts = m.waves.map((s) => s[PERIOD]).filter((v) => v !== null);
  const low = at(0), high = at(1), live = dayOf(Date.now() / 1000) === day && p.tide && tideAt(p.tide, Date.now() / 1000), size = ['小', '中', '大'][m.tides[0]?.[TIDE_SIZE]];
  return `${date} ${week}${low && ` 乾潮 ${low}`}${high && `${low ? '，' : ' '}滿潮 ${high}`}${m.span === null ? '' : `，潮差 ${num(m.span)} m${size ? `（${size}潮）` : ''}`}${live ? `，現在${live.rising ? '漲潮' : '退潮'}中` : ''}`
    + (m.hi === null ? '' : `<span>${waveDot(m.hi)}白天浪高 <b>${between(m.lo, m.hi)} m</b>${waveWord(m.hi) && `（${waveWord(m.hi)}）`} · ${C.esc(m.top[COMING])}來浪${ts.length ? ` · 週期 ${between(Math.min(...ts), Math.max(...ts), 0)} 秒` : ''}</span>`)
    + (m.swell ? '<em>有長浪：浪高 1.5 m 以上、週期 8 秒以上，岸邊可能突然捲上大浪</em>' : '')
    + (chart ? seaChart(p, day) : '');
}
const SEA_NOTE = '署方模式預報，下水前看現場警示';

// 介紹卡的海況：海邊的導覽點才寫；海況圖開著時附潮位曲線
async function cardSea(lon, lat, elev, place) {
  S.card = [lon, lat, elev, place];
  if (!C.SPOTS.some((s) => s.lon === lon && s.lat === lat && COAST.has(s.id))) return null;
  const lost = (err) => { console.warn('[weather]', err); return null; }, [tides, waves] = await Promise.all([load('tides').catch(lost), load('waves').catch(lost)]);
  if (!tides && !waves) return '<small>海況暫時讀不到</small>';
  const p = coastPoint(lon, lat, tides, waves), now = Date.now() / 1000, on = picked('sea'), today = dayOf(now);
  const day = on || (daylight(now, today) || now < today * DAY_S - TPE + 21600 ? today : today + 1); // 傍晚六點後寫明天
  return `${seaBlock(p, day, S.mode === 'sea')}<small>${C.esc(p.from)}${tides && waves ? '' : `；${tides ? '浪高' : '潮汐'}暫時讀不到`} · ${SEA_NOTE}</small>`;
}

// ---------------------------------------------------------------- 這天去哪：把同一天的晴或多雲、日出、日落、觀星與海況合成一張名單
// 條件與判斷函式都是各張圖自己的，不另外評分；符合愈多項的排愈前面。海況只看海邊的導覽點
const GO = [['days', '晴或多雲', 'sun'], ['dawn', '日出', 'dawn'], ['dusk', '日落', 'dusk'], ['star', '觀星', 'star'], ['sea', '浪小', 'sea']];
const GO_HUE = '#a6ecb6', MANY = 3; // 符合幾項以上才標亮並列入名單
const HIKE = new Set(['yushan', 'xueshan', 'jiaming_lake', 'nanhu_cirque', 'dabajian_peak', 'paiyun_lodge', 'central_range_shield', 'qicai_lake_alpine']); // 沒有車路，要走一天以上
// 2026-12-23 查證，開放情形改變時一併更新：翡翠、德基水庫不開放一般遊客，鹿林天文台只收團體預約，彭佳嶼漁場在海上；龜山島每年 3 月到 11 月才開放登島
const NOT_OPEN = new Set(['feitsui_watershed', 'deji_hydro', 'lulin_observatory', 'pengjia_fishery']);
export const inSeason = (p, day) => { const m = +dayName(day).date.split('/')[0]; return p.id !== 'guishan_milky' || (m >= 3 && m <= 11); };
const LIMITED = { taroko_gorge: '通行管制' }; // 台 8 線定時放行、多條步道封閉

// 出發地與山路的換算在 車程.js
const BANDS = [[60, '1 小時內'], [120, '1–2 小時'], [180, '2–3 小時'], [240, '3–4 小時'], [Infinity, '4 小時以上']];
const driveMin = (id) => { const s = S.from?.times?.get(id); return s === undefined ? undefined : s === null ? null : Math.max(5, Math.round(s / 300) * 5); }; // 車程取到 5 分；null 是開車到不了
// 出發地在這裡或行程視窗改了，名單就重新估
export function followStart() {
  $('goFrom').value = start.key;
  S.from = start.key ? { key: start.key } : null;
  redrawGo();
}
const setFrom = (key) => { C.trip.ownStart(key); setStart(key); followStart(); };

// 選了出發地而還沒有車程時才去問；換了出發地，晚到的結果不採用
async function askDrive(from) {
  if (!from || from.times || from.busy || from.fail) return;
  from.busy = true;
  try {
    Object.assign(from, await C.driveTimes(await startPlace(), C.SPOTS.filter((s) => isView(s) && !NOT_OPEN.has(s.id))));
  } catch (err) {
    console.warn('[weather]', err);
    from.fail = /^[一-龥]/.test(err.message) ? err.message : '車程暫時讀不到';
  }
  from.busy = false;
  if (from === S.from) redrawGo();
}

function redrawGo() {
  if (S.mode !== 'go' || !S.data?.maps) return;
  showGo(S.data);
  $('wxText').innerHTML = describeGo(S.data);
}

// 名單上的加號與行程站數跟著行程走
export function markTrip() {
  for (const b of $('wxPickList').querySelectorAll('[data-add]')) { const on = C.trip.has(b.dataset.add); b.setAttribute('aria-pressed', on); b.textContent = on ? '✓' : '＋'; }
  $('goTrip').hidden = !C.trip.count();
  $('goTrip').textContent = `行程 · ${C.trip.count()} 站`;
}

// 從名單打開行程：還沒填出發時間時，先填選的那天早上八點，沿途天氣才對得上
function openTripOn(day) {
  const at = day * DAY_S - TPE + 8 * 3600;
  C.trip.open();
  if (!$('tripDepart').value && at > Date.now() / 1000) { $('tripDepart').value = localInput(at); trip.clock = 8 * 3600; }
  if (start.key) $('drive').open = true;
}

async function loadGo() {
  const lost = [], or = (what) => (err) => { console.warn('[weather]', err); lost.push(what); return null; };
  const [days, dawn, dusk, star, sea] = await Promise.all([loadDays(), loadSun('dawn').catch(or('日出')), loadSun('dusk').catch(or('日落')), loadStar().catch(or('觀星')), loadSea().catch(or('浪高'))]);
  const points = days.points.filter((p) => p.view && !NOT_OPEN.has(p.id)).map((p, i) => ({ ...p, i, hike: HIKE.has(p.id) }));
  return { points, maps: { days, dawn, dusk, star, sea }, missing: [...new Set([...lost, ...[days, dawn, dusk, star].flatMap((d) => d?.missing || [])])], issued: days.issued };
}

// 一天裡各項符合的地點：編號 → 那張圖當天的一筆；null 是那天沒有這一項的預報，或時刻已過
function goDay({ points, maps }, day) {
  const by = (list) => new Map(list.filter((x) => x.p.id).map((x) => [x.p.id, x.m])), has = (d) => d?.points.some((p) => p.times.some((m) => m.day === day));
  const met = {
    days: Date.now() / 1000 < day * DAY_S - TPE + 64800 ? by(maps.days.points.flatMap((p) => { const m = p.days.find((x) => x.day === day); return m && fair(m.text) ? [{ p, m }] : []; })) : null,
    dawn: has(maps.dawn) ? by(goodTimes(maps.dawn, day)) : null,
    dusk: has(maps.dusk) ? by(goodTimes(maps.dusk, day)) : null,
    star: has(maps.star) ? by(goodNights(maps.star, day)) : null,
    sea: maps.sea && seaDays(maps.sea.points).includes(day) ? by(maps.sea.points.filter((p) => p.id && p.wave).map((p) => ({ p, m: seaDay(p, day) })).filter((x) => x.m.hi !== null && x.m.hi < MODERATE)) : null,
  };
  const rows = points.filter((p) => inSeason(p, day)).map((p) => ({ p, f: p.days.find((x) => x.day === day), got: GO.filter(([k]) => met[k]?.has(p.id)) }));
  return { met, rows, good: rows.filter((x) => x.got.length >= MANY) };
}

function showGo(data) {
  const today = dayOf(Date.now() / 1000), days = [0, 1, 2, 3, 4].map((k) => today + k).filter((d) => { const { met } = goDay(data, d); return met.dusk || met.star; }); // 只剩清晨有預報的那天不列，湊不到三項
  if (!days.includes(S.sun.go)) S.sun.go = days.includes(today + 1) ? today + 1 : days[0]; // 同預報圖，預設明天
  const on = S.sun.go, { met, rows, good } = goDay(data, on);
  dayButtons(data, days, on, rows.length, (d) => goDay(data, d).good.length, `符合 ${MANY} 項以上`);
  const near = !!S.from?.times, min = (x) => driveMin(x.p.id);
  good.sort((a, b) => b.got.length - a.got.length || (near ? (min(a) ?? 1e4) - (min(b) ?? 1e4) : 0) || (a.f?.pop ?? 0) - (b.f?.pop ?? 0) || a.p.rank - b.p.rank);
  // 風大或有長浪的照樣列入，名稱旁加註
  const swell = new Set(data.maps.sea?.points.filter((p) => p.id && seaDay(p, on).swell).map((p) => p.id));
  const care = ({ p, f }) => [f?.bf >= 6 && `風 ${f.bf} 級`, swell.has(p.id) && '長浪', LIMITED[p.id], S.from?.hwy8?.has(p.id) && '台 8 線管制'].filter(Boolean);
  // 選了出發地就依車程分組，否則依地區；登山的地點另成一組
  const road = near ? [...BANDS.map(([top, name], k) => [name, (x) => min(x) !== null && min(x) <= top && min(x) > (BANDS[k - 1]?.[0] ?? 0)]), ['要搭船、搭飛機或步行', (x) => min(x) === null]] : BY_REGION;
  drawPick(good, GO_HUE, (x) => {
    const notes = care(x), time = near && !x.p.hike && min(x) ? driveText(min(x)) : '', name = C.esc(x.p.name);
    return { words: [`符合 ${x.got.length} 項：${x.got.map((g) => g[1]).join('、')}`, time && `車程${time}`, ...notes].filter(Boolean).join('，'),
      html: `<span class="go-name">${name}${time || notes.length ? `<small>${time}${notes.map((t) => `<em>${t}</em>`).join('')}</small>` : ''}</span><i>${GO.map((g) => (met[g[0]] && (g[0] !== 'sea' || COAST.has(x.p.id)) ? `<span class="${x.got.includes(g) ? 'on' : ''}">${icon(g[2])}</span>` : '<span></span>')).join('')}</i>`,
      after: `<button type="button" class="go-add" data-add="${x.p.id}" aria-label="把${name}加入行程">＋</button>` };
  }, { groups: [...road.map(([name, has]) => [name, (x) => !x.p.hike && has(x)]), ['登山才到得了', (x) => x.p.hike]], title: near ? '依車程挑地點' : '挑地點，可選出發地', foot: '<small>出發前請查開放時間與管制</small>' });
  markTrip();
  $('goNote').innerHTML = !S.from ? '' : S.from.fail ? `${C.esc(S.from.fail)}。<button type="button" class="linklike" id="goRetry">重試</button>` : !near ? `${S.from.key === 'here' ? '定位並' : ''}估算車程中…`
    : `${S.from.key === 'here' ? '位置只取到約 1 公里，不儲存。' : ''}主要山路用公布的車程換算，其餘依路網估算，不含塞車。© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap 貢獻者</a>`;
  askDrive(S.from);
  map.getSource('wx').setData({ type: 'FeatureCollection', features: rows.flatMap(({ p, got, f }) => {
    const ok = got.length >= MANY;
    return f || got.length ? [{ type: 'Feature', properties: { i: p.i, kind: skyKind(f?.text || '晴'), k: p.rank + 5 - got.length + (ok ? 0 : 5), ...(ok ? { hue: GO_HUE } : { dim: 1 }), s: ok ? `${got.length} 項` : '', l: [p.name, f?.text, got.filter((g) => g[0] !== 'days').map((g) => g[1]).join(' '), near && !p.hike && driveMin(p.id) && `車程${driveText(driveMin(p.id))}`].filter(Boolean).join('\n') }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }] : [];
  }) });
  redrawCard();
  return addForecastLayer();
}

function describeGo(data) {
  const on = S.sun.go, { week, date } = dayName(on), { met, rows, good } = goDay(data, on), some = GO.filter(([k]) => met[k]), now = Date.now() / 1000, count = (k) => rows.filter((x) => met[k].has(x.p.id)).length;
  return items(`<b>${date} ${week}</b> ${some.length < MANY ? `只剩${some.map((g) => g[1]).join('、')}，湊不到 ${MANY} 項` : `符合 ${MANY} 項以上的導覽點 <b>${good.length}</b> 處，共 ${rows.length} 處`}`, good.length && S.from?.times && `從${startName()}出發，車程 2 小時內 <b>${good.filter((x) => !x.p.hike && driveMin(x.p.id) && driveMin(x.p.id) <= 120).length}</b> 處`,
    GO.map(([k, name, kind]) => met[k] && `<button type="button" class="wx-go" data-go="${k}" aria-label="${name} ${count(k)} 處，看這天的圖">${icon(kind)}${name} <b>${count(k)}</b></button>`).filter(Boolean).join(''), met.star && moonNote(middle(on)),
    ...GO.map(([k, name]) => !met[k] && data.maps[k] && (on > dayOf(now) ? `${name}還沒有預報` : k !== 'days' && `今天${name === '浪小' ? '白天' : name}已過`)), `${hm(data.issued)} 發布`, data.missing.length && `${data.missing.join('、')}暫時讀不到`);
}

function openSea(i, go) {
  const p = S.points[i], phone = C.isMobile(), zoom = Math.max(map.getZoom(), go ? 9.6 : 0);
  S.popup?.remove();
  const room = phone && underBar(p, zoom);
  if (!phone && go) map.easeTo({ center: [p.lon, p.lat], zoom, duration: 700 });
  const below = phone || go || map.project([p.lon, p.lat]).y < $('wx').getBoundingClientRect().bottom + 280;
  S.popup = new C.maplibregl.Popup({ closeButton: false, offset: phone ? 10 : 12, maxWidth: `${phone ? narrow() : 344}px`, ...(below && { anchor: 'top' }) }).setLngLat([p.lon, p.lat])
    .setHTML(`<b>${C.esc(p.name)}</b> · ${p.kinds.join('、')}<div class="sea-pop">${seaBlock(p, S.sun.sea, true)}</div>中央氣象署 ${hm(S.data.issued)} 發布 · ${SEA_NOTE}`).addTo(map);
  if (room) S.popup.getElement().style.setProperty('--room', room);
  S.popup.sea = i;
}
function seaClick(box) {
  const f = map.getLayer('wx-dot') && map.queryRenderedFeatures(box, { layers: ['wx-label', 'wx-wind', 'wx-dot'] })[0];
  if (!f) return false;
  const p = S.points[f.properties.i];
  if (p.id) { S.popup?.remove(); C.selectSpot(p.id); } else openSea(p.i);
  return true;
}

// ---------------------------------------------------------------- 行程沿途天氣
// clock：自訂的出發時刻（當日秒數），換日比較時沿用。aim：要趕的「日出或日落 站點」；day：從哪一天起找；sun：那一站的順序與那一刻
// sleep、wake：分天時自己改的過夜地點與各天出發時刻。typed：分天趕日出、日落時，出發時間是自己填的（link 是照分享連結的，只趕連結寫的那一天）
// began：分享的行程已經在路上，照原本的出發時刻。want：要趕的那一站現在是第一站，有了出發地才趕得到。tell：給開連結的人看的說明。shown：畫面上這一份的時刻與設定
const blank = () => ({ stops: null, legs: null, go: [], round: false, token: 0, clock: null, aim: '', day: null, sun: null, sleep: {}, wake: {}, typed: false, began: 0, want: null, tell: '', shown: null });
const trip = blank();
const localInput = (sec) => new Date((sec + TPE) * 1000).toISOString().slice(0, 16); // datetime-local 一律當作臺灣時間
const departAt = () => {
  const v = $('tripDepart').value, now = Math.floor(Date.now() / 1000), t = v ? Date.parse(`${v}:00+08:00`) / 1000 : now;
  return Number.isFinite(t) && (t > now || t === trip.began) ? t : now;
};
const nextEight = () => { const now = Date.now() / 1000, t = clockAt(dayOf(now), 8 * 3600); return t > now ? t : t + DAY_S; };
// 各站抵達與離開的時刻；停留時間只算中途站，出發地與最後一站不算。趕日出、日落的那一站從那一刻起算停留
const options = () => ({ stay: +$('tripStay').value * 60, last: +$('tripLast').value * 3600, sleep: trip.sleep, wake: trip.wake, sun: trip.sun });
const timetable = (from) => plan(trip.legs, { ...options(), from });
// 接下來七天，那一站的日出或日落（有山稜時是見到太陽或太陽隱入山後）是幾點。一天都見不到時是空的
async function aimTimes(K, i) {
  const p = trip.stops[i], out = [], first = Math.min(departAt() * 1000, Date.now());
  for (let k = 0; k < 7; k++) {
    const { sea, date } = await K.light(p.lat, p.lon, Math.max(0, p.elev), new Date(first + k * DAY_S * 1000), K.limit);
    if (!date) continue;
    const flat = minute(sea.date), late = minute(date), sec = Math.abs(late - flat) < LATE ? flat : late;
    out.push({ day: dayOf(sec), sec, sun: { i, sec, dawn: K === SUN.dawn }, word: sec === flat ? K.name : K.ridge });
  }
  return out;
}
// 每天那一刻各要幾點出發（來不及的是 0），以及要趕哪一天。day：想看哪一天，它或之後第一個來得及的。自己填了出發時間，就趕第一個來得及的
function aimFor(list, sleep = trip.sleep) {
  const now = Date.now() / 1000, own = departAt(), opt = { ...options(), sleep };
  const aims = list.map((a) => { const from = leave(trip.legs, { ...opt, sun: a.sun }, now); return { ...a, from: from > now ? from : 0 }; }), ready = aims.filter((a) => a.from);
  const kept = trip.typed && aims.find((a) => (trip.typed !== 'link' || a.day === trip.day) && plan(trip.legs, { ...opt, sun: a.sun, from: own }).at[a.sun.i] <= a.sec - (trip.began ? 0 : EARLY) + 1); // 已經在路上的，那一刻之前到就好
  if (kept) kept.from = own;
  const day = trip.day ?? (opt.last ? ready.find((a) => dayOf(a.from) >= dayOf(own))?.day ?? 0 : dayOf(own));
  return { aims, day: kept ? kept.day : day, pick: trip.typed ? kept : ready.find((a) => a.day >= day) || ready[0] };
}
const nearDay = (t) => `${dayOf(t) === dayOf(Date.now() / 1000) ? '' : `${relDay(dayOf(t))} `}${hm(t)}`;
// 會在封閉時段開到的山路，以及要等放行的。months：只有這幾個月才需要提醒。only：只看這一段；when：時刻怎麼寫
function gateNotes(go, only, when = nearDay) {
  const met = {}, waits = [], turns = [], crew = [], once = {}, on = (i) => only === undefined || i === only, posted = dateOf(road.at || Date.now() / 1000);
  trip.legs.forEach((leg, i) => {
    if (!on(i)) return;
    const { gates } = travel(leg, go[i]), bad = shut(gates, go[i]);
    for (const g of gates) {
      const { months } = GATES[g.key], t = go[i] + g.a, wait = !bad.includes(g) && release(g, go[i]);
      if (bad.includes(g) && !(months && !months.includes(+dayName(dayOf(t)).date.split('/')[0]))) (met[g.key] ||= []).push(`${when(t)}–${hm(go[i] + g.b)}`);
      if (wait && (!g.way || wait.until || wait.end)) (g.way ? turns : waits).push(`${when(wait.t)} 到${wait.at}${wait.until ? `，要等到 ${hm(wait.until)}` : wait.end ? `，${hm(wait.end)} 前要通過` : ''}`);
      if (crewed(g, go[i])) crew.push(when(t));
      const [until, say] = GATES[g.key].once?.[dateOf(t)] || [];
      if (hourAt(t) < until) (once[say] ||= []).push(when(t));
    }
  });
  return [...Object.entries(met).map(([key, list]) => `${GATES[key].text}。這趟經過的時間：${list.join('、')}，${GATES[key].then}。`),
    ...waits.length ? [`台 8 線天祥到太魯閣口白天只在 ${GATES[8].release.map((r) => r.map((h) => hm(Math.round(h * 3600) - TPE)).join('–')).join('、')} 放行。這趟約${waits.join('；')}。${!go.some((t, i) => on(i) && dateOf(t).slice(0, 7) > posted.slice(0, 7)) ? '' : only === undefined ? '這是目前公告的時段，下個月的要到月底才公布，連假也可能不管制。' : `這是 ${+posted.slice(5, 7)} 月公告的時段，這一天的要再查，連假也可能不管制。`}`] : [],
    ...turns.length ? [`司馬庫斯產業道路單線管制，12:40–15:00 不能上山，14:00–16:20 不能下山。這趟${turns.join('；')}。`] : [],
    ...!road.notes && trip.legs.some((leg, i) => on(i) && travel(leg, go[i]).gates.some((g) => digging(g, go[i]))) ? ['台 8 線關原到天祥白天有施工路段，整點才放行約 10 分鐘（連續假期不施工），抵達時間沒有算進這段的等候。'] : [],
    ...Object.entries(once).map(([say, list]) => `${say}。這趟${list.join('、')} 開到那裡。`),
    ...crew.length ? [`台 14 甲線翠峰到大禹嶺在週六、日與三天以上連假的 00:00–08:00 只讓 3 人以上的小客車進去。這趟${crew.join('、')} 開到那裡，不到 3 人請改日子或晚點到。`] : []];
}
// 沿途定時放行與封閉的公路局登錄，10 分鐘內共用一份
const road = { notes: null, lost: [], at: 0, tried: 0, failed: false, pending: null, html: '' };
const ROADS = 'https://www.pbs.gov.tw/pbs-road';
function askRoads() {
  if (Date.now() - road.tried < 600000) return Promise.resolve();
  return road.pending ||= fetch(`${SERVICE}/events`, { signal: AbortSignal.timeout(16000) }).then((r) => { if (!r.ok) throw Error('路況服務沒有回應'); return r.json(); }).then(({ result }) => {
    const at = Date.parse(`${result.reduce((a, r) => (r.modDttm > a ? r.modDttm : a), '').slice(0, 19).replace(' ', 'T')}+08:00`) / 1000;
    if (!(Date.now() / 1000 - at < 6 * 3600)) throw Error('警廣清單逾時');
    const { notes, lost, gorge } = readNotices(result);
    Object.assign(road, { notes, lost, at, tried: Date.now(), failed: false });
    if (gorge) renew(gorge);
  }).finally(() => { road.pending = null; });
}
// 把讀到的公告排進各段路，等候才算得進抵達時間
function setHolds() {
  for (const leg of trip.legs) leg.holds = along({ steps: leg.steps, duration: leg.s }, road.notes || []).map(({ n, sec }) => ({ n, sec, until: (t) => timing(n, t)?.until }));
}
// 中油體系的站，這一頁讀一次
const fuel = { rows: null, failed: false, pending: null, html: '' };
function askFuel() {
  if (fuel.rows) return Promise.resolve();
  return fuel.pending ||= fetch(`${SERVICE}/fuel`, { signal: AbortSignal.timeout(16000) }).then((r) => { if (!r.ok) throw Error('路況服務沒有回應'); return r.json(); })
    .then(({ rows }) => { Object.assign(fuel, { rows, failed: false }); }, (err) => { console.warn('[weather]', err); fuel.failed = true; }).finally(() => { fuel.pending = null; });
}
// 沿途每一段 40 公里以上沒有開著的站：從哪裡起、下一個在哪、中間有哪些站開到時沒開。when：時刻怎麼寫。home：出發地怎麼寫
function fuelNotes(when, home = trip.stops[0].short) {
  if (!fuel.rows) return [];
  for (const leg of trip.legs) leg.fuel ||= beside({ steps: leg.steps, duration: leg.s }, fuel.rows);
  const shop = ({ one: [, , , hours, lacks, note], off }) => `（${[hours === '00:00-24:00' ? '24 小時營業' : `營業 ${hours.replace('-', '–')}`, lacks && `沒有 ${lacks}`, off > 0.3 && `離路線約 ${num(off)} 公里`, note && `備註：${note}`].filter(Boolean).join('，')}）`;
  return dry(trip.legs, trip.go).map(({ i, km, from, to, shut }) => {
    const name = from.one && stationName(from.one), why = [...new Set(shut.map((x) => x.why))], first = trip.stops[0].id[0] === '@' ? home : trip.stops[0].short;
    return { i, one: from.one, name, title: `${from.one ? `過了${name}` : from.fast ? '下高速或快速公路後' : `從${first}出發`}，${Math.round(km)} 公里`,
      say: `${from.one ? `${when(from.t)} 開到${name}${shop(from)}，先加好油` : from.fast ? '先在服務區或交流道附近加好油' : '出發前先加好油'}。${to.one ? `下一個是${to.one === from.one ? '回程再經過的' : ''}${stationName(to.one)}${to.one === from.one ? '' : shop(to)}，${when(to.t)} 到。` : to.fast ? '之後接上高速或快速公路。' : trip.round ? `一路到${first}都沒有。` : `到${trip.stops.at(-1).short}都沒有，記得留回頭的油。`}`,
      shut: !shut.length ? '' : shut.length < 3 ? shut.map((x) => `中間的${stationName(x.one)}${shop(x)}${when(x.t)} 開到，${x.why}。`).join('') : `中間 ${new Set(shut.map((x) => x.one)).size} 個站開到時都${why.length > 1 ? '沒開' : why[0]}。` };
  });
}
const fuelHtml = (list) => (list.length ? `<h4>${DRY} 公里以上沒有開著的中油站：${list.length} 段</h4><ul>${list.map(({ one, name, title, say, shut }) => `<li><b>${C.esc(title)}</b><span>${C.esc(say)}</span>${shut ? `<small>${C.esc(shut)}</small>` : ''}${one ? `<a href="${NAV}${one[2]},${one[1]}" target="_blank" rel="noopener noreferrer">導航到${C.esc(name)} ↗</a>` : ''}</li>`).join('')}</ul><p>站點與營業時間是<a href="https://data.gov.tw/dataset/6065" target="_blank" rel="noopener noreferrer">台灣中油開放資料 ↗</a>（含加盟站），離路線 1 公里內的才算。台塑石化體系查不到位置，中間可能還有。</p>` : '')
  + (fuel.failed ? '<p>加油站資料暫時讀不到，上山前先加滿。</p>' : '');
const siteText = (n) => `台 ${n.ref} 線 ${num(n.km)}K${n.end ? `–${num(n.end)}K` : ''}${n.place ? ` ${n.place}` : ''}`;
const waitText = (w) => (w.until ? `，要等到 ${hm(w.until)}` : w.open ? `，正在放行，到 ${hm(w.open)} 為止` : '');
const sayText = (n) => `${n.say}${n.shut ? '，改走哪裡看公告' : ''}${n.end ? `，時刻是開到 ${num(n.km)}K 那一端的` : ''}`;
const monthDay = (date) => `${+date.slice(5, 7)}/${+date.slice(8)}`;
const outdated = (n, t) => n.to && dateOf(t) > n.to; // 公告期限過了才開到
const misplaced = () => astray(trip.legs, road.lost, dateOf(trip.go[0]));
// 寫進行事曆的：第 i 段路要等放行、會遇到封閉或說不準的。山上看得到檔案、看不到網頁，所以讀不到公告也要寫；不寫「明天」這種過了就不對的字
export function legNotes(i) {
  const leg = trip.legs[i], { s, met } = travel(leg, trip.go[i]), queue = Math.round((s - leg.s) / 60), refs = new Set((leg.steps || []).flatMap((x) => (x.ref || '').split(/;\s*/)));
  return [...queue ? [`含等放行${driveText(queue)}。`] : [], ...gateNotes(trip.go, i, hm),
    ...met.map(({ n, at }) => { const w = timing(n, at); return w ? `${siteText(n)}：${hm(at)} 到${waitText(w)}。${sayText(n)}${n.open ? '' : '，抵達時間沒有算進等候'}。` : outdated(n, at) && !n.next ? `${siteText(n)}：公告只登錄到 ${monthDay(n.to)}，有沒有延長還不知道。` : ''; }).filter(Boolean),
    ...road.notes ? misplaced().filter((n) => refs.has(n.ref)).map((n) => `${siteText({ ...n, end: 0, place: '' })}：有定時管制的公告，但清單裡的位置標錯，不知道會不會開到，也沒有算進等候。`) : [],
    ...fuelNotes((t) => (dayOf(t) === dayOf(trip.go[i]) ? hm(t) : `${monthDay(dateOf(t))} ${hm(t)}`), '出發地').filter((x) => x.i === i).map(({ title, say, shut }) => `加油：${title}沒有開著的中油站。${say}${shut}`),
    ...fuel.failed && !i ? ['存檔時讀不到加油站資料，不知道沿途哪一段沒有加油站，上山前先加滿。'] : [],
    ...road.failed ? [`存檔時讀不到${road.notes ? '新的' : ''}沿途施工放行公告${road.notes ? `，用的是 ${monthDay(dateOf(road.at))} ${hm(road.at)} 的` : ''}，出發前請看警廣清單：${ROADS}`] : []];
}
// 等沿途公告與加油站讀完、時刻重排好；回傳哪些沒讀到
export async function unread() {
  for (let p; p !== trip.ready;) await (p = trip.ready);
  return [road.failed && '沿途施工放行的公告', fuel.failed && '加油站資料'].filter(Boolean);
}
// 每一處這趟幾點開到、要不要等。去回各經過一次的寫在同一列；開到時沒在管制的只列名字，還沒開始的與已經換成新登錄的不提
function roadNotes(go) {
  const met = new Map();
  trip.legs.forEach((leg, i) => { for (const { n, at } of travel(leg, go[i]).met) met.set(n, [...met.get(n) || [], at]); });
  const on = [], off = [], over = [], open = [], counted = [false, false];
  for (const [n, times] of met) {
    const busy = times.map((t) => [t, timing(n, t)]).filter(([, w]) => w);
    if (busy.length) counted[+!!n.open] = true;
    if (busy.length) on.push(`<li><b>${C.esc(siteText(n))}</b><span>${busy.map(([t, w]) => `${nearDay(t)} 到${waitText(w)}`).join('；')}</span><small>${sayText(n)}</small><details><summary>公告全文</summary><p>${C.esc(n.raw)}</p></details></li>`);
    else if (times.every((t) => dateOf(t) < n.from)) continue;
    else if (times.some((t) => outdated(n, t))) { if (!n.next) over.push(`${siteText(n)}（登錄到 ${monthDay(n.to)}）`); } else (n.shut ? open : off).push(siteText(n));
  }
  const lost = misplaced().map((n) => `台 ${n.ref} 線 ${num(n.km)}K`);
  return (on.length ? `<h4>沿途定時放行或封閉 ${on.length} 處</h4><ul>${on.join('')}</ul>` : '')
    + (off.length ? `<p>${C.esc(off.join('、'))}：平常有定時放行，這趟經過時沒在管制。</p>` : '')
    + (open.length ? `<p>${C.esc(open.join('、'))}：有封閉公告，這趟經過時沒有封閉。</p>` : '')
    + (over.length ? `<p>${C.esc(over.join('、'))}：公告期限過了才開到，有沒有延長還不知道，出發前請再看清單。</p>` : '')
    + (lost.length ? `<p>${C.esc(lost.join('、'))}：有定時管制的公告，但清單裡的位置標錯，看不出這趟會不會開到，也沒有算進等候。</p>` : '')
    + (on.length + off.length + open.length + over.length + lost.length ? `<p>${counted[1] ? `抵達時間已算進${counted[0] ? '有寫明幾點放行的' : ''}等候。` : on.length ? '抵達時間沒有算進等候。' : ''}公路局登錄，<a href="${ROADS}" target="_blank" rel="noopener noreferrer">警廣清單 ↗</a> ${nearDay(road.at)} 更新。</p>` : '');
}
// failed：公告讀不到；先前讀到過、還在 6 小時內的照樣用，並寫明
function paintGate() {
  const gate = gateNotes(trip.go).join('\n'), html = (road.notes ? roadNotes(trip.go) : '') + (road.failed ? `<p>沿途施工放行的公告暫時讀不到${road.notes ? `新的，這裡用的是 ${nearDay(road.at)} 的` : ''}，出發前請看<a href="${ROADS}" target="_blank" rel="noopener noreferrer">警廣清單 ↗</a>。</p>` : '');
  $('tripGate').hidden = !gate;
  if ($('tripGate').textContent !== gate) $('tripGate').textContent = gate;
  $('tripRoads').hidden = !html;
  if (road.html !== html) $('tripRoads').innerHTML = road.html = html; // 沒變就不重畫，展開的公告留著
  const oil = fuelHtml(fuelNotes(nearDay));
  $('tripFuel').hidden = !oil;
  if (fuel.html !== oil) $('tripFuel').innerHTML = fuel.html = oil;
}
const rough = (f) => f && ((f.pop ?? 0) >= 60 || /雷|雪|大雨|豪雨/.test(f.text) || (f.bf ?? 0) >= 6);
// 看風景的站，日落 20 分鐘後到隔天日出前 20 分鐘之間抵達就看不到了：那時下一次日出比下一次日落早
const dark = (s, t) => isView(s) && [-1200, 1200].every((d) => { const at = [s.lat, s.lon, Math.max(0, s.elev), new Date((t + d) * 1000)]; return SUN.dawn.next(...at).date < SUN.dusk.next(...at).date; });

// 分天：沒填出發時間時從下一個早上八點出發，不從現在（可能是深夜）
function split() {
  Object.assign(trip, { sleep: {}, typed: false });
  if (+$('tripLast').value && !$('tripDepart').value) {
    $('tripDepart').value = localInput(nextEight());
    trip.clock = 8 * 3600;
  }
  return drawTrip();
}
function bindTrip() {
  $('tripAim').addEventListener('change', () => { Object.assign(trip, { aim: $('tripAim').value, day: null, typed: false, want: null, tell: '' }); drawTrip(); });
  $('tripDepart').addEventListener('change', () => {
    const v = $('tripDepart').value.slice(11, 16).split(':').map(Number);
    trip.clock = v.length === 2 ? v[0] * 3600 + v[1] * 60 : null;
    // 自己填了出發時間，就不再往回推。分天時，照新的時間出門仍趕得上的就繼續趕
    Object.assign(trip, { typed: !!trip.aim && !!+$('tripLast').value, began: 0, tell: '' });
    if (!trip.typed) trip.aim = $('tripAim').value = '';
    drawTrip();
  });
  $('tripStay').addEventListener('change', () => drawTrip());
  $('tripLast').addEventListener('change', split);
  $('tripLong').addEventListener('click', (e) => {
    if (!e.target.closest('button')) return;
    if (!+$('tripLast').value) $('tripLast').value = '20';
    split();
    $('tripLast').focus();
  });
  $('tripDays').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    Object.assign(trip, { began: 0, tell: '' });
    if (b.dataset.day) Object.assign(trip, { day: +b.dataset.day, typed: false });
    else $('tripDepart').value = b.dataset.at ? localInput(+b.dataset.at) : '';
    drawTrip().then(() => $('tripDays').querySelector('[aria-pressed=true]')?.focus());
  });
  // 改過夜地點或某一天的出發時刻；重畫後焦點留在同一個選單
  $('tripSky').addEventListener('change', ({ target: e }) => {
    const { wake, night, at } = e.dataset;
    if (wake) trip.wake[wake] = +e.value;
    else trip.sleep = moved(+at, +e.value);
    drawTrip().then(() => ($('tripSky').querySelector(wake ? `[data-wake="${wake}"]` : `[data-night="${night}"]`) || $('tripLast')).focus());
  });
}

// 分享用：畫面上的時刻。ids 是現在的站點，和算的時候不同就不是這一份了
export const sharePlan = (ids) => (trip.shown && trip.stops.filter((s) => s.id[0] !== '@').map((s) => s.id).join() === ids.join() ? { ...trip.shown, stops: trip.stops, round: trip.round } : null);
// 記在瀏覽器裡的：畫面上的設定，不是算出來的結果
export function ownPlan() {
  const v = $('tripDepart').value, { aim, day } = trip.want || { aim: trip.aim, day: trip.shown?.day ?? trip.day };
  return { at: v ? Date.parse(`${v}:00+08:00`) / 1000 : 0, stay: +$('tripStay').value, last: +$('tripLast').value, sleep: Object.fromEntries(Object.entries(trip.sleep).map(([i, on]) => [trip.stops[i].id, on])), wake: trip.wake, aim, day, typed: trip.typed };
}
// 看分享的行程前記下自己這份的設定，看完放回來
const BOXES = ['tripDepart', 'tripStay', 'tripLast'];
export const tripState = () => ({ trip: { ...trip }, boxes: BOXES.map((id) => $(id).value) });
export function putTrip(state = { trip: blank(), boxes: ['', '60', '0'] }) {
  Object.assign(trip, state.trip, { token: trip.token + 1 });
  BOXES.forEach((id, i) => { $(id).value = state.boxes[i]; });
}
// 套用分享連結帶來的、或自己上次的設定（格式見 行程分享.js）。已經出發的照原本的時刻列；整趟走完超過兩小時的，改成下一個同一時刻
function take({ at, stay, last, sleep, wake, aim, day, typed, from: start, kept }) {
  const now = Date.now() / 1000;
  $('tripStay').value = stay;
  $('tripLast').value = last;
  Object.assign(trip, { aim, day, typed, began: 0, want: null, tell: '', wake: { ...wake }, sleep: Object.fromEntries(trip.legs.slice(1).map((_, k) => [k + 1, sleep[trip.stops[k + 1].id]]).filter(([, on]) => on !== undefined)) });
  let from = at;
  if (at && at <= now) {
    // 住下來等的日出、日落還沒過，就算人已經到了也還沒走完。要趕的是第一站時，離開那裡以後就不用趕了
    const was = `這份行程 ${dateText(dayOf(at))} ${hm(at)} 出發`, chase = aim && aim.split(' ')[1] !== trip.stops[0].id;
    if ((chase && !passed(aim, day)) || plan(trip.legs, { ...options(), sun: null, from: at }).at.at(-1) + 7200 > now) {
      // 我的位置沒有記下來，現在的位置配不上原本的時刻
      if (start === 'here') { from = 0; Object.assign(trip, { typed: false, tell: `${was}，已經在路上。當時的位置沒有記下來，改從目前位置重新算。` }); }
      else Object.assign(trip, { typed: aim ? 'link' : false, began: at, tell: `${was}，已經在路上，照原本的時刻列出。` });
    } else {
      from = at + Math.ceil((now - at) / DAY_S) * DAY_S;
      Object.assign(trip, { typed: false, tell: `${was}，已經走完了。${chase ? `下面改排最近趕得上的${SUN[aim.split(' ')[0]].name}。` : `下面改成 ${dateText(dayOf(from))} 同一時刻出發。`}` });
    }
  }
  if (kept && !from) return; // 自己沒填出發時間：從名單打開時先填的那天留著
  $('tripDepart').value = from ? localInput(from) : '';
  trip.clock = from ? (from + TPE) % DAY_S : null;
}

// round：最後一段是回到出發地。link：從分享連結帶來的、或自己上次的設定，只在第一次套用
export function renderTrip(stops, legs, round, link) {
  const same = trip.stops && trip.stops.map((s) => s.id).join() === stops.map((s) => s.id).join();
  if (!same && trip.began) $('tripDepart').value = '';
  Object.assign(trip, { stops, legs, round, shown: null }, !same && { sleep: {}, wake: {}, typed: false, began: 0, tell: '' }); // 即時重算換路不換站，自己改的過夜地點留著
  setHolds();
  if (link) take(link);
  const now = Date.now() / 1000;
  $('tripDepart').min = localInput(trip.began || now);
  $('tripDepart').max = localInput(now + 6 * DAY_S);
  // 行程從第一站（或出發地）開始，那裡不用趕
  const views = stops.slice(1, round ? -1 : undefined).filter((s) => isView(s) && !HIKE.has(s.id));
  $('tripAim').innerHTML = `<option value="">不用</option>${views.flatMap((s) => Object.entries(SUN).map(([side, K]) => `<option value="${side} ${s.id}">${C.esc(s.short)}${K.name}</option>`)).join('')}`;
  $('tripAimRow').hidden = !views.length;
  const has = (aim) => [...$('tripAim').options].some((o) => o.value === aim);
  if (trip.want && has(trip.want.aim)) Object.assign(trip, trip.want, { want: null, typed: false });
  if (link && !has(trip.aim) && trip.aim.endsWith(` ${stops[0].id}`)) Object.assign(trip, { want: { aim: trip.aim, day: trip.day }, tell: trip.began ? trip.tell : trip.tell + wishText(stops[0].short, trip.aim, trip.tell ? 0 : trip.day) });
  if (!has(trip.aim)) Object.assign(trip, { aim: '', typed: false });
  $('tripAim').value = trip.aim;
  return drawTrip();
}

const nearestSpot = (p) => C.SPOTS.reduce((a, s) => (C.distanceKm([p.lon, p.lat], [s.lon, s.lat]) < C.distanceKm([p.lon, p.lat], [a.lon, a.lat]) ? s : a));
const townOf = (s) => s.town || nearestSpot(s).town;
// 沿途列出的時刻，n 是第幾天。過夜的站列兩次：前一天抵達，隔天出發（或在那裡看日出、日落）
function visits({ at, go, nights }, K) {
  const out = [];
  let n = 1;
  at.forEach((t, i) => {
    out.push({ i, t, n, what: !i ? '出發' : trip.round && i === trip.legs.length ? '回到出發地' : '抵達', arrive: !!i });
    const night = nights.find((x) => x.i === i);
    if (!night) return;
    n += 1;
    out.push(night.held && trip.sun.i === i ? { i, t: trip.sun.sec, n, what: `看${K.name}${go[i] ? `，${hm(go[i])} 離開` : ''}` } : { i, t: go[i], n, what: '出發' });
  });
  return out;
}
// 每一天的標題（第二天起可改出發時刻）與晚上住哪裡（可改在哪一站）
const CLOCKS = [...Array(21)].map((_, i) => (4 + i / 2) * 3600);
function dayHead({ at, go, nights }, n) {
  const a = nights[n - 2]?.i ?? 0, b = nights[n - 1]?.i ?? trip.legs.length, { date, week } = dayName(dayOf(go[a] ?? trip.sun.sec)), ride = Math.round(trip.legs.slice(a, b).reduce((s, l) => s + l.s, 0) / 60), now = (go[a] + TPE) % DAY_S;
  return `<li class="day"><h4>第 ${n} 天 <small>${date} ${week}</small>${ride ? ` <small>開車${driveText(ride)}</small>` : ''}</h4>${n < 2 || nights[n - 2].held ? '' : `<label>出發<select data-wake="${n}" aria-label="第 ${n} 天出發時間">${[...new Set([...CLOCKS, now])].sort((x, y) => x - y).map((c) => `<option value="${c}"${c === now ? ' selected' : ''}>${hm(c - TPE)}</option>`).join('')}</select></label>`}</li>`;
}
// 原本住第 x 站，改住第 y 站（0 是不住）
function moved(x, y) {
  const sleep = Object.fromEntries(Object.entries(trip.sleep).filter(([i]) => i < Math.min(x, y || x)));
  for (let i = x; i < y; i++) sleep[i] = false;
  return { ...sleep, [y || x]: !!y };
}
function nightRow({ nights }, k) {
  const { i, held } = nights[k], s = trip.stops[i], day = trip.sun?.sec && dayOf(trip.sun.sec);
  // 先照改了以後的排排看：真的當晚到、隔天走，要趕的日出、日落也還是同一天，才列出來
  const works = (y) => {
    const sleep = moved(i, y), pick = trip.sun && aimFor(trip.aims, sleep).pick, { at, go, nights: list } = plan(trip.legs, { ...options(), sleep, from: pick ? pick.from : departAt() });
    return pick?.day === day && (y ? list[k]?.i === y && dayOf(go[y] ?? trip.sun.sec) - dayOf(at[y] - 6 * 3600) === 1 : !list.some((n) => n.i === i));
  };
  const stops = trip.stops.map((p, j) => [p, j]).filter(([, j]) => j === i || (j > (nights[k - 1]?.i ?? 0) && works(j)));
  return `<li class="night">${icon('star')}<label>晚上住<select data-night="${k}" data-at="${i}" aria-label="第 ${k + 1} 天晚上住哪裡">${stops.map(([p, j]) => `<option value="${j}"${j === i ? ' selected' : ''}>${C.esc(p.short)}</option>`).join('')}${works(0) ? '<option value="0">不住，繼續開</option>' : ''}</select>附近</label><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${townOf(s)} ${s.short} 住宿`)}" target="_blank" rel="noopener noreferrer" aria-label="在 Google 地圖找${C.esc(s.short)}附近的住宿">找住宿 ↗</a></li>`;
}

async function drawTrip() {
  if (!trip.stops) return;
  const token = ++trip.token, now = Math.floor(Date.now() / 1000), today = dayOf(now), when = (t, day) => `${dayOf(t) === day ? '' : `${relDay(dayOf(t))} `}${hm(t)}`, stay = $('tripStay'), { last } = options();
  const [side, id] = trip.aim.split(' '), K = SUN[side], spot = K ? trip.stops.findIndex((s) => s.id === id) : -1, note = $('tripAimNote');
  let aims = [], pick = null;
  trip.sun = null;
  if (K) {
    const list = await aimTimes(K, spot).catch((err) => { console.warn('[weather]', err); return null; });
    if (token !== trip.token) return;
    trip.aims = list;
    aims = null;
    if (list) ({ aims, pick, day: trip.day } = aimFor(list));
    // 照自己填的時間出門，七天內都來不及：不趕了
    if (list && trip.typed && !pick) {
      if (trip.began) Object.assign(trip, { aim: $('tripAim').value = '', typed: false, tell: `${trip.tell}${trip.stops[spot].short}的${K.name}趕不上了。` });
      else Object.assign(trip, trip.typed !== 'link' && { aim: $('tripAim').value = '' }, { typed: false, tell: '' }); // 照連結的時刻趕不上那一天了：重新往回推
      return drawTrip();
    }
    note.className = side;
    note.innerHTML = pick ? '' : !aims ? `暫時算不出${K.name}時刻，請稍後再選一次。` : aims.length ? `接下來七天的${K.name}都趕不上。` : `${C.esc(trip.stops[spot].short)}：${K.miss}。`;
  }
  let ahead = false, wait = false; // 趕的那一站在後面幾天；前一天先到，住下來等
  if (pick) {
    const late = aims.find((a) => a.day >= trip.day && a.day < pick.day);
    Object.assign(trip, { sun: pick.sun, clock: (pick.from + TPE) % DAY_S });
    if (!trip.typed) $('tripDepart').value = localInput(pick.from); // 自己填的不改寫，可能還在打字
    const { at, nights } = timetable(pick.from);
    wait = nights.some((n) => n.held && n.i === spot);
    ahead = wait || nights.some((n) => n.i < spot);
    const p = trip.stops[spot], head = `<b>${when(pick.from, today)} 出發</b>，${when(at[spot], dayOf(pick.from))} 到${C.esc(p.short)}${wait ? '，住下來等' : ''}${late ? `（${relDay(late.day)}的${K.name}趕不上）` : ''}<br>`;
    note.innerHTML = head;
    sunLine(K, p.lon, p.lat, p.elev, { town: p.town }, new Date((pick.sec - 7200) * 1000)).then((html) => { if (token === trip.token) note.innerHTML = head + html; });
  }
  note.hidden = !K;
  const word = pick && `${pick.word === K.name ? '' : K === SUN.dusk ? '太陽' : ''}${pick.word}`;
  $('tripDepartHint').textContent = !pick ? '留空為現在出發。抵達時間用上面的車程估算。'
    : ahead ? `${wait ? '前一天先到那一站住下來' : `那一天比${word}早半小時到`}，停留從${word}算起。可以改第一天的出發時間，趕不上時就不再趕${K.name}。${K.care}` : `比${word}早半小時到，那一站的停留從那時算起。自己改出發時間就不再往回推。${K.care}`;
  $('tripDays').setAttribute('aria-label', pick ? `比較未來七天的${K.name}` : '比較未來七天同一時間出發');
  const from = departAt();
  if (trip.began && from !== trip.began) Object.assign(trip, { began: 0, tell: '' });
  const table = timetable(from), { at: times, go, nights } = table, clock = trip.clock ?? (now + TPE) % DAY_S, end = trip.stops.at(-1);
  Object.assign(trip, { go, shown: { ...table, set: !!$('tripDepart').value, stay: +stay.value, last: last / 3600, wake: { ...trip.wake }, sun: trip.sun, aim: pick ? trip.aim : '', day: pick?.day } });
  C.trip.drawn();
  $('tripShared').hidden = !trip.tell;
  $('tripShared').textContent = trip.tell;
  paintGate();
  // 公告讀到後，有改變沿途的等候才重排。ready：讀完並重排好，存行事曆檔前要等它
  const rules = () => JSON.stringify([GATES[8], trip.legs.map((l) => l.holds.map(({ n, sec }) => [n.id, n.stamp, sec]))]), was = rules();
  trip.ready = Promise.all([askFuel().then(() => { if (token === trip.token) paintGate(); }), askRoads().catch((err) => { console.warn('[weather]', err); road.failed = true; if (Date.now() / 1000 - road.at > 6 * 3600) road.notes = null; }).then(() => { if (token !== trip.token) return; setHolds(); if (rules() === was) paintGate(); else return drawTrip(); })]);
  $('tripHome').hidden = !trip.round && !last && !trip.legs.some((l, i) => times[i + 1] - go[i] - l.s >= 60);
  const queue = Math.round(trip.legs.reduce((n, l, i) => n + times[i + 1] - go[i] - l.s, 0) / 60);
  $('tripHome').innerHTML = `${!last ? '' : nights.length ? `分 ${nights.length + 1} 天，` : dayOf(times.at(-1)) === dayOf(from) ? '一天走得完，' : '不過夜，'}${when(from, today)} 出發，${+stay.value ? `每站停留 ${stay.selectedOptions[0].text}` : '不停留'}${queue ? `，等放行${driveText(queue)}` : ''}，約<b>${when(times.at(-1), dayOf(from))}</b>${trip.round ? `回到${C.esc(trip.stops[0].short)}` : `到${C.esc(end.short)}`}`;
  $('tripLong').innerHTML = last ? `${overdue(table, last)}${Object.keys(trip.sleep).length ? ' <button type="button" class="btn">恢復自動安排過夜</button>' : ''}` : askSplit(pick);
  $('tripLong').hidden = !$('tripLong').innerHTML;
  // 讀不到預報時 points 是空的；分天仍列出每天的時刻
  const beds = nights.map((_, k) => nightRow(table, k)), seen = visits(table, K), paint = (list, points) => {
    $('tripSky').innerHTML = seen.map(({ i, t, n, what, arrive }, j) => {
      const f = list[j], s = trip.stops[i], base = dayOf(nights.length ? go[nights[n - 2]?.i ?? 0] ?? t : from), day = dayOf(t) === base ? '' : `${relDay(dayOf(t))} `, fresh = nights.length && n !== seen[j - 1]?.n;
      return (fresh && n > 1 ? beds[n - 2] : '') + (fresh ? dayHead(table, n) : '')
        + `<li${rough(f) ? ' class="rough"' : ''}><time>${day}${hm(t)}</time><span><b>${C.esc(s.short)}</b><small>${what}${arrive && i !== spot && dark(s, t) ? ' · 天黑後' : ''}${f ? ` · ${C.esc(f.text)}${f.bf === null ? '' : ` · 風 ${f.bf} 級`}${f.hours > 12 ? ' · 全日預報' : f.hours > 3 ? ' · 半日預報' : ''}` : ''}</small></span>`
        + (f ? `${skyIcon(f.text)}<span class="sky-t">${range(f.lo, f.hi)}<small>降雨 ${rainText(f.pop)}</small></span>` : points ? `<small>${!points[i] ? '沒有預報點' : t < now ? '時刻已過' : '超出預報範圍'}</small>` : '') + '</li>';
    }).join('');
  };
  if (!$('tripSky').childElementCount) {
    $('tripSkyNote').textContent = '讀取沿途預報中…';
    if (last) paint([]);
  }
  try {
    const points = await Promise.all(trip.stops.map(async (s) => forecastPoint({ ...s, town: townOf(s), elev: Math.max(0, s.elev ?? await C.elevationAt(s.lon, s.lat, 11)) })));
    const at = (list) => Promise.all(list.map(({ i, t }) => points[i] && forecastAt(points[i], t)));
    // 未來七天同一時刻出發。今天那個時刻已過就用現在
    const starts = [...Array(7)].map((_, i) => (i ? (today + i) * DAY_S - TPE + clock : Math.max(now, today * DAY_S - TPE + clock)));
    const [list, ...week] = await Promise.all([at(seen), ...(pick ? aims.map((a) => (a.from && points[spot] ? forecastAt(points[spot], a.sec) : null)) : starts.map((t) => at(visits(timetable(t), K))))]);
    if (token !== trip.token) return;
    paint(list, points);
    const button = (on, data, words, name, text, pop) => `<button type="button" aria-pressed="${on}" ${data} aria-label="${words}"><b>${name}</b>${skyIcon(text)}<small>${rainText(pop)}</small></button>`;
    // 趕日出、日落時每天的圖示是那一刻的天氣
    $('tripDays').innerHTML = pick ? week.map((f, i) => {
      const a = aims[i], { week: wd, date } = f ? dayName(a.day) : {};
      return f ? button(a === pick, `data-day="${a.day}"`, `${date} ${wd} ${hm(a.sec)} ${a.word}，${C.esc(f.text)}${f.pop === null ? '' : `，降雨機率 ${f.pop}%`}，${when(a.from, today)} 出發`, a.day === today ? '今天' : wd, f.text, f.pop) : '';
    }).join('') : week.map((w, i) => {
      const known = w.filter(Boolean);
      if (known.length < w.length) return '';
      const worst = known.reduce((a, b) => (RANK.indexOf(skyKind(b.text)) > RANK.indexOf(skyKind(a.text)) ? b : a)), pops = known.map((f) => f.pop).filter((v) => v !== null);
      const { week: wd, date } = dayName(today + i), pop = pops.length === known.length ? Math.max(...pops) : null, on = dayOf(from) === today + i;
      return button(on, `data-at="${i || starts[0] > now ? starts[i] : ''}"`, `${date} ${wd}出發，沿途最差${C.esc(worst.text)}${pop === null ? '' : `，最高降雨機率 ${pop}%`}`, i ? wd : '今天', worst.text, pop);
    }).join('');
    const issued = Math.min(...points.filter(Boolean).map((p) => p.issued)), moved = points.some((p) => p?.shift);
    $('tripSkyNote').textContent = (Number.isFinite(issued) ? `中央氣象署 ${dayName(dayOf(issued)).date} ${hm(issued)} 發布。${pick ? `每天的圖示是${K.name}那時的天氣，百分比是降雨機率` : '每天的圖示取沿途最差的天氣，百分比是最高降雨機率'}（只提供前三天）。${moved ? '海拔差大的站已換算氣溫。' : ''}` : '這些站點附近沒有預報點。')
      + (nights.length ? '沒有查各站附近有沒有住宿或空房，出發前請先訂。' : '');
  } catch (err) {
    if (token !== trip.token) return;
    console.warn('[weather]', err);
    if (last) paint([]);
    else $('tripSky').replaceChildren();
    $('tripDays').replaceChildren();
    $('tripSkyNote').innerHTML = '沿途預報暫時讀不到。<button type="button" class="linklike" id="tripSkyRetry">重試</button>';
    $('tripSkyRetry').addEventListener('click', () => drawTrip());
  }
}
// 分天後仍比設定的時刻晚到的：中間沒有站可以停，或自己選了不住
function overdue({ at, go, nights }, last) {
  const late = [0, ...nights.map((n) => n.i)].flatMap((a, k) => {
    const b = nights[k]?.i ?? trip.legs.length, due = a < b && clockAt(dayOf(go[a]), last), i = due ? at.findIndex((t, j) => j > a && j <= b && t > due) : -1;
    return i < 0 ? [] : [`第 ${k + 1} 天${dayOf(at[i]) === dayOf(go[a]) ? ' ' : '要到隔天 '}${hm(at[i])} 才到${C.esc(trip.stops[i].short)}`];
  });
  return late.length ? `${late.join('，')}，比 ${hm(last - TPE)} 晚。` : '';
}
// 沒分天時，會開過午夜、太早出門或碰上晚上封閉的山路，而且分天有幫助，才問要不要分天。沒填出發時間就看早上八點出發的話
function askSplit(pick) {
  const set = $('tripDepart').value, from = set ? departAt() : nextEight(), { at, go } = timetable(from), end = at.at(-1);
  const opt = { ...options(), last: 20 * 3600 }, start = pick ? leave(trip.legs, opt, Date.now() / 1000) : from, days = start && plan(trip.legs, { ...opt, from: start });
  if (!days?.nights.length) return '';
  const why = dayOf(end) > dayOf(from) ? (set ? `一路開完要到${relDay(dayOf(end))} ${hm(end)}。` : `全程約 ${Math.round((end - from) / 3600)} 小時，一天走不完。`) : pick && from < clockAt(dayOf(from), 3 * 3600) ? `要 ${hm(from)} 就出發。` : blocked(trip.legs, go) > blocked(trip.legs, days.go) ? `會碰到封閉的${[...new Set(trip.legs.flatMap((l, i) => nightly(travel(l, go[i]).gates, go[i]).map(({ key }) => GATES[key].name)))].join('、')}。` : '';
  return why && `${why} <button type="button" class="btn">改成分天過夜</button>`;
}
