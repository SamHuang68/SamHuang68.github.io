// 台灣 3D 地景 2.17
// MapLibre GL JS 6 globe + 3D terrain。影像與地形都即時串流公開圖磚：
//   衛星 Esri World Imagery、地形 AWS Terrarium（含海底水深）、地名與建築 OpenFreeMap。
// 游標高程、地形剖面與「海面壓平」地形都直接解碼同一份 Terrarium 圖磚，不另備資料。
// 地震目錄（USGS ComCat 快照＋即時補抓）與 PB2002 板塊邊界放在 quakes.json，開啟圖層時才載入。
// 旅遊專項（自行車環島、步道、百岳、GPX、飛覽）的程式在 travel.js，資料在三份 JSON，都在第一次用到時才載入。
import * as maplibregl from 'https://cdn.jsdelivr.net/npm/maplibre-gl@6.14.0/dist/maplibre-gl.mjs';
import { SPOTS, TOURS } from './data.js?v=2.43.7';
import { MARKS, ROWS, barred, climbed, gates, setStart, slowRoads, start, startName, startOptions, startPlace } from './車程.js?v=2.43.7';
import { packLink, planIcs, planText, readLink, readPlan, shareNote, stopNote, wishText } from './行程分享.js?v=2.43.7';

// ---------------------------------------------------------------- 常數
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const NIGHT = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png';
const OMT = 'https://tiles.openfreemap.org/planet';
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const CJK_FONT = '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif';
const ISLAND_CENTER = [120.98, 23.75];
const SUN_SITE = { lat: 23.7, lon: 121 };

const GROUPS = {
  mountain: { label: '山岳', color: '#f2c46d', rank: 0 },
  landscape: { label: '地景', color: '#7fd1ae', rank: 1 },
  ecology: { label: '生態', color: '#5ec2e6', rank: 2 },
  tech: { label: '科技', color: '#b59cff', rank: 3 },
  infra: { label: '建設', color: '#ff9b73', rank: 4 },
  heritage: { label: '人文', color: '#e98fb6', rank: 5 },
};

const QUAKES = [
  { name: '921 集集大地震', lon: 120.82, lat: 23.85, mag: 7.3, year: 1999 },
  { name: '美濃地震', lon: 120.54, lat: 22.92, mag: 6.6, year: 2016 },
  { name: '花蓮地震', lon: 121.69, lat: 24.14, mag: 6.2, year: 2018 },
  { name: '0403 花蓮強震', lon: 121.67, lat: 23.77, mag: 7.2, year: 2024 },
];

// 地震目錄：快照的查詢範圍與即時補抓相同，補抓只取快照最後一筆之後的地震
const CATALOG_URL = './quakes.json?v=2.1.0';
const USGS_QUERY = 'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minlatitude=20.5&maxlatitude=26.5&minlongitude=118.5&maxlongitude=124.5&minmagnitude=4&orderby=time-asc&eventtype=earthquake';
const CATALOG_Y0 = 1973;
// 震源深度色階（km）：地圖圓點、剖面與圖例共用
const DEPTH_STOPS = [0, '#ff3b30', 15, '#ff7a35', 35, '#ffc53d', 70, '#9be15d', 150, '#3cc4e6', 300, '#7c6cff'];
// 震源剖面：沿板塊隱沒方向橫切，線兩側的震源投影到剖面上
// half：線兩側取多寬（km）；馬尼拉一帶 M4 以上的深源地震較少，取寬一點
const SECTIONS = {
  ryukyu: { a: [122.9, 22.9], b: [122.1, 25.6], half: 30, note: '菲律賓海板塊向北隱沒到琉球島弧下方：震源由南往北愈來愈深，排成一條斜帶，最深約 300 km。' },
  manila: { a: [119.8, 20.75], b: [122.2, 20.75], half: 35, note: '南海所在的歐亞板塊向東隱沒到呂宋島弧下方：較深的震源集中在東側，愈往東愈深。' },
  collision: { a: [120.1, 23.75], b: [122.4, 23.75], half: 25, note: '台灣本島是弧陸碰撞帶：地震密集，但大多在 50 km 以內，看不到隱沒帶那種往深處延伸的斜帶。' },
};

const RELIEF_RAMP = ['interpolate', ['linear'], ['elevation'],
  -12000, '#081528', -8000, '#0a1a33', -5000, '#0f2b52', -3000, '#163f73', -1500, '#1f5a92', -500, '#2f78ad',
  -100, '#5b9cc6', -10, '#8fc2db', 0, '#5c8a5a', 60, '#6f9a62', 250, '#94b06e', 600, '#c3c486',
  1100, '#d7b47c', 1800, '#b98e64', 2600, '#9b7a62', 3200, '#a4998f', 3650, '#dcd7d0', 3952, '#ffffff', 9000, '#ffffff'];
const OCEAN_RAMP = ['interpolate', ['linear'], ['elevation'],
  -12000, '#030816', -7000, '#040b1f', -5500, '#071a3d', -4000, '#0b2d60', -2500, '#114a86', -1200, '#1a6aa6',
  -400, '#2a8bc0', -120, '#4fb0d6', -30, '#8fd3e6', -0.5, '#c4ecf2', 0, '#39433b', 1500, '#6d786e', 4000, '#d9dcd2', 9000, '#ffffff'];

// 衛星模式的海面：Esri 低縮放海域是不同年代的拼接影像，色塊明顯；以半透明水深色調統一，淺灘仍透出影像。
const SAT_SEA_RAMP = ['interpolate', ['linear'], ['elevation'],
  -12000, 'rgba(4,16,36,0.95)', -6000, 'rgba(5,20,42,0.94)', -3000, 'rgba(8,32,64,0.92)', -1000, 'rgba(12,50,88,0.88)', -200, 'rgba(17,66,104,0.8)',
  -40, 'rgba(26,86,120,0.62)', -8, 'rgba(36,104,132,0.35)', -1, 'rgba(40,110,140,0)', 9000, 'rgba(40,110,140,0)'];

const BASEMAP_HINT = {
  satellite: 'Esri 全球衛星影像，拉近可到街廓尺度。',
  relief: '依海拔分層設色：綠色平原、黃褐丘陵到白色高山，海域以深淺藍表示水深。',
  ocean: '保留真實水深的 3D 地形：東部外海數千公尺的海盆、海溝與澎湖淺灘一覽無遺。',
};

const SEASONS = { spring: [2, 20], summer: [5, 21], autumn: [8, 23], winter: [11, 22] };

const mobileMQ = matchMedia('(max-width: 760px)');
const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
const isMobile = () => mobileMQ.matches;

const HOME = () => isMobile()
  ? { center: [120.9, 23.66], zoom: 6.45, pitch: 46, bearing: 16 }
  : { center: [120.88, 23.72], zoom: 7.4, pitch: 52, bearing: 16 };

// 全島尺度只標這些代表點，其餘拉近（zoom ≥ 9.2）才出現，避免標籤擠成一團。
const FEATURED = new Set(['yushan', 'xueshan', 'taroko_gorge', 'sunmoonlake', 'alishan_clouds', 'taipei', 'hsinchu_sp',
  'kaohsiung_port', 'eluanbi_light', 'guishan_milky', 'suhua_qingshui', 'penghu_basalt', 'lanyu_green', 'luye_valley',
  'qigu_oyster', 'changhua_wind', 'hehuanshan_snow', 'matsu_blue_tears', 'tianliao_badlands', 'nanhu_cirque', 'jiaming_lake']);

// 地名標籤只取台澎與金門、馬祖範圍，避免全島視角被對岸城市名稱搶走注意力。
const TAIWAN_AREA = {
  type: 'MultiPolygon',
  coordinates: [
    [[[119.25, 21.7], [122.2, 21.7], [122.2, 25.5], [121.0, 25.5], [119.25, 23.9], [119.25, 21.7]]],
    [[[118.22, 24.38], [118.5, 24.38], [118.5, 24.52], [118.22, 24.52], [118.22, 24.38]]],
    [[[119.9, 25.92], [120.55, 25.92], [120.55, 26.42], [119.9, 26.42], [119.9, 25.92]]],
  ],
};

const $ = (id) => document.getElementById(id);
const byId = new Map(SPOTS.map((s, i) => [s.id, Object.assign(s, { index: i })]));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fmtInt = (n) => (Math.round(n) || 0).toLocaleString('zh-TW');

// ---------------------------------------------------------------- 狀態
const state = {
  base: 'satellite',
  exaggeration: 1.6,
  sea: 0,
  cloud: 0,
  sunMinutes: 630,
  season: 'today',
  group: 'all',
  current: null,
  overlays: {},
};

// ---------------------------------------------------------------- 地形圖磚解碼（游標高程、剖面、海面壓平）
const demCache = new Map();
const DEM_CACHE_MAX = 96;

function decodeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  return Object.assign(document.createElement('canvas'), { width: w, height: h });
}

// 每個圖磚請求最多等 12 秒，避免 HUD 與剖面卡在讀取中
function withTimeout(signal, ms = 12000) {
  const t = AbortSignal.timeout?.(ms);
  if (!t) return signal;
  if (!signal) return t;
  return AbortSignal.any ? AbortSignal.any([signal, t]) : signal;
}

// 讀一張 Terrarium 地形圖磚。逾時（不是 MapLibre 取消，也不是伺服器回錯）就用新的 12 秒再讀一次，
// 第二次仍失敗才丟錯，所以最多等 24 秒，仍有終止狀態。MapLibre 不會重抓失敗的圖磚：
// 沒有這一步，網路或電腦慢時逾時的地形圖磚會一直停在 errored，畫面缺一塊直到鏡頭移開。
// 逾時要看訊號的 reason：Chromium 在讀內容時被逾時中止，錯誤訊息卻寫成「The user aborted a request.」
async function fetchDemBlob(z, x, y, signal) {
  const url = TERRARIUM.replace('{z}', z).replace('{x}', x).replace('{y}', y);
  for (let attempt = 1; ; attempt++) {
    const s = withTimeout(signal);
    try {
      const res = await fetch(url, { signal: s, mode: 'cors' });
      if (!res.ok) throw new Error(`DEM ${res.status} ${z}/${x}/${y}`);
      return await res.blob();
    } catch (err) {
      if (attempt === 1 && s?.reason?.name === 'TimeoutError' && !signal?.aborted) continue;
      throw err;
    }
  }
}

function encodeTerrarium(d, i, e) {
  const v = e + 32768;
  d[i] = Math.floor(v / 256);
  d[i + 1] = Math.floor(v) % 256;
  d[i + 2] = Math.min(255, Math.round((v - Math.floor(v)) * 256));
}

// Terrarium 高縮放有往下掉的壞值：z14 圖磚 14/13698/7101 沿 121°E 整行約 −8,193 m（周圍約 2,700–3,400 m），
// 3D 地形會出現一條數千公尺深的直溝；清水斷崖沿岸與德基水庫等處也有零星坑點，游標高程與剖面也會讀到。
// z12 起一像素不到 40 m，真實地形不會在一格內陷下 400 m：比 8 鄰點中位數低 400 m 以上的像素補成中位數。
// 只往上補、不壓低任何像素，成片壞值的邊緣才不會被擴散出去。幾個像素連成一塊的壞值（德基水庫 14/13706/7053 有 3×2 一塊）
// 第一遍只補得到外圈，最多跑 4 遍由外往內補。回傳修正的次數。
const SPIKE_MIN_Z = 12, SPIKE_M = 400, SPIKE_PASSES = 4;
function despike(d, S) {
  const e = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) e[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  const nb = [];
  let fixed = 0;
  for (let pass = 0; pass < SPIKE_PASSES; pass++) {
    // 一遍之內只讀上一遍的結果，修正順序不影響結果
    const fix = [];
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x, v = e[i];
        // 上下左右都沒有高出 400 m 就不是坑，絕大多數像素在這裡略過
        if ((x === 0 || e[i - 1] - v <= SPIKE_M) && (x === S - 1 || e[i + 1] - v <= SPIKE_M)
          && (y === 0 || e[i - S] - v <= SPIKE_M) && (y === S - 1 || e[i + S] - v <= SPIKE_M)) continue;
        nb.length = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if ((dx || dy) && xx >= 0 && yy >= 0 && xx < S && yy < S) nb.push(e[yy * S + xx]);
          }
        }
        nb.sort((a, b) => a - b);
        const h = nb.length >> 1, med = nb.length % 2 ? nb[h] : (nb[h - 1] + nb[h]) / 2;
        if (med - v > SPIKE_M) fix.push(i, med);
      }
    }
    if (!fix.length) break;
    for (let k = 0; k < fix.length; k += 2) { e[fix[k]] = fix[k + 1]; encodeTerrarium(d, fix[k] * 4, fix[k + 1]); }
    fixed += fix.length / 2;
  }
  return fixed;
}
const demFixes = new Map(); // 除錯用：修正過的圖磚與像素數

// 往上竄的壞值只出現在 zoom 8–12 的縮小圖磚：基隆港、清水斷崖外海、宜蘭與雲林沿海等處冒出數百到 2,587 m 的假尖峰，zoom 13 起沒有。
// dem-fix.json 是逐格對照 zoom 13 真值的更正表（tools/scan-dem.mjs）：高過該處真實最高點 40 m 以上的格子改成真實高程。
// 讀不到時照原樣顯示，不擋住地形
const demFixTable = fetch('./dem-fix.json?v=2.43.7', { signal: AbortSignal.timeout(8000) }).then((r) => { if (!r.ok) throw Error(`dem-fix.json ${r.status}`); return r.json(); }).then((d) => d.tiles, (err) => { console.warn('[dem-fix]', err); return {}; });

async function fetchTerrarium(z, x, y, signal) {
  const bmp = await createImageBitmap(await fetchDemBlob(z, x, y, signal), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = decodeCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height), key = `${z}/${x}/${y}`;
  const table = z >= 8 && z <= 12 ? (await demFixTable)[key] : null;
  for (let i = 0; i < (table?.length || 0); i += 2) encodeTerrarium(img.data, table[i] * 4, table[i + 1]);
  const n = (table?.length || 0) / 2 + (z >= SPIKE_MIN_Z ? despike(img.data, img.width) : 0);
  if (n) demFixes.set(key, n);
  return { canvas, ctx, img };
}

function demTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  let p = demCache.get(key);
  if (p) { demCache.delete(key); demCache.set(key, p); return p; }
  p = fetchTerrarium(z, x, y).then(({ img }) => {
    const d = img.data, n = img.width * img.height, h = new Float32Array(n);
    for (let i = 0; i < n; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    return { size: img.width, h };
  });
  // 只刪自己：被淘汰後同 key 重抓的新請求不受舊請求失敗影響
  p.catch(() => { if (demCache.get(key) === p) demCache.delete(key); });
  demCache.set(key, p);
  if (demCache.size > DEM_CACHE_MAX) demCache.delete(demCache.keys().next().value);
  return p;
}

// Terrarium 的水深只到 zoom 10；zoom 11 起海域一律是 0 m（實測東部外海 122.80°E 23.81°N：z10 −3,351 m、z11 起 0 m）。
// 高縮放時，恰好 0 m 的像素改用 zoom 10 父圖磚補回水深。
const BATHY_MAX_Z = 10;

// 以圖磚內的像素座標（可為小數）做雙線性取樣，超出邊界時貼齊邊緣
function sampleTile(t, px, py) {
  const S = t.size, H = t.h;
  px = clamp(px, 0, S - 1); py = clamp(py, 0, S - 1);
  const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(S - 1, x0 + 1), y1 = Math.min(S - 1, y0 + 1);
  const dx = px - x0, dy = py - y0;
  const top = H[y0 * S + x0] * (1 - dx) + H[y0 * S + x1] * dx;
  const bot = H[y1 * S + x0] * (1 - dx) + H[y1 * S + x1] * dx;
  return top * (1 - dy) + bot * dy;
}

async function elevationAt(lng, lat, z = 12) {
  const n = 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  const fx = ((lng + 180) / 360) * n;
  const fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  const tx = Math.floor(fx), ty = Math.floor(fy);
  const t = await demTile(z, tx, ty);
  const v = sampleTile(t, (fx - tx) * t.size - 0.5, (fy - ty) * t.size - 0.5);
  if (z > BATHY_MAX_Z && Math.abs(v) < 0.5) {
    const b = await elevationAt(lng, lat, BATHY_MAX_Z);
    if (b < 0) return b;
  }
  return v;
}

// ---------------------------------------------------------------- 地形方格（可視範圍、山影共用）
const RAD = Math.PI / 180;
const worldX = (lon, WORLD) => ((lon + 180) / 360) * WORLD;
const worldY = (lat, WORLD) => { const s = Math.sin(lat * RAD); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD; };
const lonAt = (x, WORLD) => (x / WORLD) * 360 - 180;
const latAt = (y, WORLD) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) / RAD;

// 以 (lon, lat) 所在格為中心、半邊 km 公里的方格，zoom z 的 Terrarium 原始高程（含水深）：邊長 G＝2·half＋1 格，
// E 為各格高程，K 為各列每格公尺數（麥卡托的比例尺隨緯度變）
// 圖磚同時最多讀 6 張（瀏覽器對同一主機的 HTTP/1.1 連線數）：一次送出 20–49 張時，fetchDemBlob 的 12 秒逾時從送出就起算，
// 排在後面的圖磚在瀏覽器佇列裡就把兩次 12 秒用完，慢速網路下整片失敗。依序取用後，逾時只算實際讀取的時間；已在快取的圖磚照樣立刻回來。
const DEM_GRID_PARALLEL = 6;
async function demGrid(lon, lat, km, z) {
  const WORLD = 256 * 2 ** z;
  const ox = worldX(lon, WORLD), oy = worldY(lat, WORLD);
  const k0 = (2 * Math.PI * 6378137 * Math.cos(lat * RAD)) / WORLD;
  const half = Math.ceil((km * 1000) / k0) + 2, G = 2 * half + 1;
  const x0 = Math.floor(ox) - half, y0 = Math.floor(oy) - half;
  const want = [];
  for (let ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + G - 1) / 256); ty++) {
    for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + G - 1) / 256); tx++) want.push([tx, ty]);
  }
  // 一張失敗整片就失敗（同原本的 Promise.all），其餘工作者不再取新的圖磚
  const tiles = [];
  let next = 0, failed = false;
  const worker = async () => {
    while (!failed && next < want.length) {
      const [tx, ty] = want[next++];
      try { tiles.push({ tx, ty, t: await demTile(z, tx, ty) }); } catch (err) { failed = true; throw err; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(DEM_GRID_PARALLEL, want.length) }, worker));
  const E = new Float32Array(G * G);
  for (const { tx, ty, t } of tiles) {
    if (t.size !== 256) throw new Error(`地形圖磚大小 ${t.size}`);
    const gx0 = Math.max(0, tx * 256 - x0), gx1 = Math.min(G, (tx + 1) * 256 - x0);
    const gy0 = Math.max(0, ty * 256 - y0), gy1 = Math.min(G, (ty + 1) * 256 - y0);
    for (let gy = gy0; gy < gy1; gy++) {
      const src = (gy + y0 - ty * 256) * 256 - tx * 256 + x0;
      for (let gx = gx0; gx < gx1; gx++) E[gy * G + gx] = t.h[src + gx];
    }
  }
  const K = new Float32Array(G);
  for (let j = 0; j < G; j++) K[j] = (2 * Math.PI * 6378137 * Math.cos(latAt(y0 + j + 0.5, WORLD) * RAD)) / WORLD;
  return { z, WORLD, G, half, x0, y0, E, K };
}

// twdem://z/x/y?mode=flat：海面以下壓平到 0 m。衛星與地勢模式的 3D 地形用，避免海面影像被拉進數千公尺的海溝。
// twdem://z/x/y?mode=bathy：保留水深，zoom 11 以上補回 zoom 10 的水深。海底地形模式的地形與所有色階、暈渲用。
maplibregl.addProtocol('twdem', async (params, abort) => {
  const [path, query] = params.url.replace('twdem://', '').split('?');
  const [z, x, y] = path.split('/').map(Number);
  const mode = new URLSearchParams(query).get('mode') || 'flat';
  if (mode === 'bathy' && z <= BATHY_MAX_Z) return { data: await (await fetchDemBlob(z, x, y, abort.signal)).arrayBuffer() };
  const { canvas, ctx, img } = await fetchTerrarium(z, x, y, abort.signal);
  const d = img.data, S = img.width;
  if (mode === 'flat') {
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 128) { d[i] = 128; d[i + 1] = 0; d[i + 2] = 0; }
    }
  } else {
    let hasVoid = false;
    for (let i = 0; i < d.length && !hasVoid; i += 4) hasVoid = d[i] === 128 && d[i + 1] === 0 && d[i + 2] === 0;
    if (hasVoid) {
      const dz = z - BATHY_MAX_Z, k = 2 ** dz;
      const parent = await demTile(BATHY_MAX_Z, x >> dz, y >> dz);
      const ox = (x - (x >> dz) * k) / k, oy = (y - (y >> dz) * k) / k;
      const P = parent.size;
      for (let py = 0; py < S; py++) {
        for (let px = 0; px < S; px++) {
          const i = (py * S + px) * 4;
          if (d[i] !== 128 || d[i + 1] !== 0 || d[i + 2] !== 0) continue;
          const e = sampleTile(parent, (ox + (px + 0.5) / (S * k)) * P - 0.5, (oy + (py + 0.5) / (S * k)) * P - 0.5);
          if (e < 0) encodeTerrarium(d, i, e);
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return { data: await createImageBitmap(canvas) };
});

// ---------------------------------------------------------------- 太陽位置（NOAA 近似公式）
function sunPosition(date, lat = SUN_SITE.lat, lon = SUN_SITE.lon) {
  const rad = Math.PI / 180;
  const n = date.getTime() / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const eps = (23.439 - 0.0000004 * n) * rad;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const H = (gmst * 15 + lon) * rad - ra;
  const phi = lat * rad;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
  return { azimuth: ((az / rad) + 360) % 360, altitude: alt / rad };
}

// 山頂的下一次日出：太陽上緣碰到海平面地平線的時刻與方位。大氣折射加日面半徑取 0.833°；
// 山高讓地平線再往下沉約 1.76′·√h（含地面折射），玉山約 1.8°，比平地早約 8 分鐘。
// 只算到海平面地平線，東方有更高的山稜擋住時實際會晚一些。
function sunEvent(lat, lon, h, now, set) {
  const h0 = -0.833 - (1.76 / 60) * Math.sqrt(Math.max(0, h));
  const tw = new Date(now.getTime() + 8 * 3600e3);
  let t;
  for (let day = 0; day < 2; day++) {
    const mid = Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth(), tw.getUTCDate() + day) - 8 * 3600e3; // 台灣時間午夜
    let a = mid + (set ? 15 : 3) * 3600e3, b = a + 6 * 3600e3;
    for (let i = 0; i < 24; i++) {
      const m = (a + b) / 2;
      if ((sunPosition(new Date(m), lat, lon).altitude < h0) !== set) a = m; else b = m;
    }
    t = { date: new Date(b), tomorrow: day === 1 };
    if (b > now.getTime()) break;
  }
  return { ...t, azimuth: sunPosition(t.date, lat, lon).azimuth };
}
function nextSunrise(lat, lon, h, now = new Date()) { return sunEvent(lat, lon, h, now, false); }
function nextSunset(lat, lon, h, now = new Date()) { return sunEvent(lat, lon, h, now, true); } // 山高反而讓日落變晚

function sunDate() {
  const now = new Date();
  const tw = new Date(now.getTime() + 8 * 3600e3);
  let y = tw.getUTCFullYear(), m = tw.getUTCMonth(), d = tw.getUTCDate();
  if (state.season !== 'today') [m, d] = SEASONS[state.season];
  return new Date(Date.UTC(y, m, d, 0, state.sunMinutes) - 8 * 3600e3);
}

function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (p, s) => (p >> s) & 255;
  const c = [16, 8, 0].map((s) => Math.round(ch(pa, s) + (ch(pb, s) - ch(pa, s)) * t));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

const SKY = {
  night: { sky: '#03050b', horizon: '#141c32', fog: '#0b1020' },
  golden: { sky: '#3f5690', horizon: '#f0a978', fog: '#d99a7a' },
  day: { sky: '#4f86cf', horizon: '#cfe1f3', fog: '#d6e2ee' },
};

function skyFor(alt) {
  const a = smooth(-9, 2, alt), b = smooth(5, 26, alt);
  const pick = (k) => mixHex(mixHex(SKY.night[k], SKY.golden[k], a), SKY.day[k], b);
  return {
    'sky-color': pick('sky'),
    'horizon-color': pick('horizon'),
    'fog-color': pick('fog'),
    'sky-horizon-blend': 0.55,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.82,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4, 0.9, 7, 0],
  };
}

// ---------------------------------------------------------------- 地圖樣式
const NAME = ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh-TW'], ['get', 'name']];
const TEXT_PAINT = { 'text-color': '#f6f2ea', 'text-halo-color': 'rgba(8,10,14,0.82)', 'text-halo-width': 1.4, 'text-halo-blur': 0.4 };

function spotsGeoJSON() {
  return {
    type: 'FeatureCollection',
    features: SPOTS.map((s) => ({
      type: 'Feature',
      id: s.index,
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: { id: s.id, short: s.short, group: s.group, color: GROUPS[s.group].color, rank: GROUPS[s.group].rank, featured: FEATURED.has(s.id) },
    })),
  };
}

// 建築依高度由暖灰漸亮，夜間轉成帶燈光的暗色
const BUILDING_HEIGHT = ['coalesce', ['get', 'render_height'], 6];
const BUILDING_DAY = ['interpolate', ['linear'], BUILDING_HEIGHT, 0, '#cbc4b7', 40, '#e2dbcd', 150, '#f4ecdc', 400, '#fff6e6'];
const BUILDING_NIGHT = ['interpolate', ['linear'], BUILDING_HEIGHT, 0, '#2b2f3a', 40, '#3d3a3a', 150, '#6b5a3e', 400, '#b48a4a'];

function quakesGeoJSON() {
  return {
    type: 'FeatureCollection',
    features: QUAKES.map((q) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [q.lon, q.lat] },
      properties: { label: `${q.year} ${q.name}\nM${q.mag}`, mag: q.mag },
    })),
  };
}

// 由起點、方位角與距離推算終點（小範圍平面近似）
function offsetKm([lon, lat], bearing, km) {
  const r = Math.PI / 180;
  return [lon + (km * Math.sin(bearing * r)) / (111.32 * Math.cos(lat * r)), lat + (km * Math.cos(bearing * r)) / 110.57];
}

// 板塊名稱與菲律賓海板塊相對歐亞板塊的運動方向（約 8 cm／年，方位約 306°）
function plateNotes() {
  const from = [123.7, 22.2], dir = 306, len = 105;
  const tip = offsetKm(from, dir, len);
  const pt = (c, label, kind) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { label, kind } });
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [from, tip] }, properties: {} },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [offsetKm(tip, dir + 150, 24), tip, offsetKm(tip, dir - 150, 24)] }, properties: {} },
      pt([123.45, 21.55], '菲律賓海板塊', 'plate'),
      pt([119.4, 24.45], '歐亞板塊', 'plate'),
      pt(offsetKm(offsetKm(from, dir, len * 0.45), dir + 90, 26), '約 8 cm／年', 'rate'),
      // 海溝名稱放在 PB2002 線旁固定位置（沿線標籤在全島視角常被擠掉）
      pt([123.6, 23.2], '琉球海溝', 'trench'),
      pt([119.7, 21.05], '馬尼拉海溝', 'trench'),
      pt([123.0, 25.2], '沖繩海槽', 'rift'),
    ],
  };
}

// 震源圓點：半徑隨規模指數放大（每級約 1.85 倍），顏色是震源深度
const magScale = (k) => ['*', k, ['^', 1.85, ['-', ['get', 'm'], 4]]];
const DEPTH_COLOR = ['interpolate', ['linear'], ['get', 'd'], ...DEPTH_STOPS];

// 旅遊專項配色：環島坡度（%）、步道難度（林業保育署 0–6 級）
const GRADE_STOPS = [0, '#7fd1ae', 3, '#cfe27a', 5, '#f2c46d', 7, '#ff9b73', 10, '#ff5d6c'];
const GRADE_COLOR = ['interpolate', ['linear'], ['get', 'g'], ...GRADE_STOPS];
const DIF_COLORS = ['#7fd1ae', '#7fd1ae', '#cfe27a', '#f2c46d', '#ff9b73', '#ff6b6b', '#e07ad0'];
const DIF_EXPR = ['match', ['get', 'dif'], ...DIF_COLORS.flatMap((c, i) => [i, c]), '#cccccc'];

const EMPTY = { type: 'FeatureCollection', features: [] };
const SPOT_LABEL_LAYOUT = { 'text-field': ['get', 'short'], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 11, 13.5], 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.85, 'text-justify': 'auto', 'text-padding': 3, 'symbol-sort-key': ['get', 'rank'] };
const SPOT_LABEL_PAINT = { 'text-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#ffd88a', '#ffffff'], 'text-halo-color': 'rgba(8,10,14,0.88)', 'text-halo-width': 1.6 };
const spotRadius = (r) => ['case', ['boolean', ['feature-state', 'selected'], false], r + 3, ['boolean', ['feature-state', 'hover'], false], r + 1.8, r];

function buildStyle() {
  return {
    version: 8,
    projection: { type: 'globe' },
    glyphs: GLYPHS,
    sky: skyFor(40),
    sources: {
      sat: { type: 'raster', tiles: [ESRI], tileSize: 256, maxzoom: 19, attribution: '影像 © Esri, Maxar, Earthstar Geographics' },
      night: { type: 'raster', tiles: [NIGHT], tileSize: 256, maxzoom: 8, attribution: '夜光 NASA Black Marble' },
      'dem-flat': { type: 'raster-dem', tiles: ['twdem://{z}/{x}/{y}?mode=flat'], encoding: 'terrarium', tileSize: 256, maxzoom: 14, attribution: '地形 Mapzen Terrarium / AWS Open Data' },
      'dem-raw': { type: 'raster-dem', tiles: ['twdem://{z}/{x}/{y}?mode=bathy'], encoding: 'terrarium', tileSize: 256, maxzoom: 14 },
      'dem-shade': { type: 'raster-dem', tiles: ['twdem://{z}/{x}/{y}?mode=bathy'], encoding: 'terrarium', tileSize: 256, maxzoom: 13 },
      omt: { type: 'vector', url: OMT },
      spots: { type: 'geojson', data: spotsGeoJSON() },
      quakes: { type: 'geojson', data: quakesGeoJSON() },
      catalog: { type: 'geojson', data: EMPTY, attribution: '地震目錄 USGS ComCat' },
      plates: { type: 'geojson', data: EMPTY, attribution: '板塊邊界 Bird (2003) PB2002' },
      'plate-notes': { type: 'geojson', data: plateNotes() },
      'bike-route': { type: 'geojson', data: EMPTY, attribution: '環島 1 號線與沿線設施 © OpenStreetMap 貢獻者' },
      'bike-hl': { type: 'geojson', data: EMPTY },
      'bike-pois': { type: 'geojson', data: EMPTY },
      'bike-stages': { type: 'geojson', data: EMPTY },
      trails: { type: 'geojson', data: EMPTY, attribution: '步道 林業及自然保育署' },
      'trail-heads': { type: 'geojson', data: EMPTY },
      peaks: { type: 'geojson', data: EMPTY },
      profile: { type: 'geojson', data: EMPTY },
      cursor: { type: 'geojson', data: EMPTY },
      rain: { type: 'geojson', data: EMPTY },
      gpx: { type: 'geojson', data: EMPTY },
      'gpx-wpts': { type: 'geojson', data: EMPTY },
      skyline: { type: 'geojson', data: EMPTY },
    },
    terrain: { source: 'dem-flat', exaggeration: state.exaggeration },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#0d1117' } },
      { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 250 } },
      { id: 'seatint', type: 'color-relief', source: 'dem-shade', paint: { 'color-relief-color': SAT_SEA_RAMP } },
      { id: 'tint', type: 'color-relief', source: 'dem-shade', layout: { visibility: 'none' }, paint: { 'color-relief-color': RELIEF_RAMP } },
      { id: 'night', type: 'raster', source: 'night', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 } },
      { id: 'sea', type: 'color-relief', source: 'dem-shade', layout: { visibility: 'none' }, paint: { 'color-relief-color': seaRamp(1) } },
      {
        id: 'shade', type: 'hillshade', source: 'dem-shade',
        paint: { 'hillshade-method': 'combined', 'hillshade-illumination-anchor': 'map', 'hillshade-exaggeration': 0.3, 'hillshade-shadow-color': 'rgba(6,10,22,0.6)', 'hillshade-highlight-color': 'rgba(255,248,232,0.16)', 'hillshade-accent-color': 'rgba(0,0,0,0)' },
      },
      { id: 'cloud-sea', type: 'color-relief', source: 'dem-shade', layout: { visibility: 'none' }, paint: { 'color-relief-color': cloudRamp(2200) } },
      { id: 'parks', type: 'line', source: 'omt', 'source-layer': 'park', filter: ['==', ['get', 'class'], 'national_park'], layout: { visibility: 'none' }, paint: { 'line-color': '#a6e38a', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 12, 2.4], 'line-dasharray': [3, 2], 'line-opacity': 0.9 } },
      { id: 'rivers', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 6, filter: ['==', ['get', 'class'], 'river'], layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#7ad6ff', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.7, 10, 1.6, 14, 3.5], 'line-opacity': 0.9 } },
      { id: 'roads', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 6, filter: ['match', ['get', 'class'], ['motorway', 'trunk'], true, false], layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffd38a', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.6, 10, 1.4, 14, 3], 'line-opacity': 0.85 } },
      { id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 7, filter: ['==', ['get', 'class'], 'rail'], layout: { visibility: 'none' }, paint: { 'line-color': '#ff9b73', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.8, 14, 2.6], 'line-dasharray': [2, 1.2], 'line-opacity': 0.9 } },
      { id: 'buildings', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 13, paint: { 'fill-extrusion-color': BUILDING_DAY, 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 0.88] } },
      { id: 'plates-rift', type: 'line', source: 'plates', filter: ['==', ['get', 'kind'], 'okinawa'], layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': '#ffb36b', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.4, 9, 2.6], 'line-dasharray': [2.2, 1.6], 'line-opacity': 0.85 } },
      { id: 'plates-line', type: 'line', source: 'plates', filter: ['!=', ['get', 'kind'], 'okinawa'], layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ff6b8b', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.8, 9, 3.4], 'line-opacity': 0.9 } },
      { id: 'plates-arrow', type: 'line', source: 'plate-notes', filter: ['==', ['geometry-type'], 'LineString'], layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2, 9, 3.2], 'line-opacity': 0.85 } },
      // 播放時新出現的地震擴散一圈，約半年內淡出
      { id: 'catalog-flash', type: 'circle', source: 'catalog', filter: ['<', ['get', 'age'], 0.6], layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['*', magScale(1.4), ['+', 1.4, ['*', 9, ['get', 'age']]]], 11, ['*', magScale(2.8), ['+', 1.4, ['*', 9, ['get', 'age']]]]], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': DEPTH_COLOR, 'circle-stroke-width': 1.6, 'circle-stroke-opacity': ['interpolate', ['linear'], ['get', 'age'], 0, 0.95, 0.6, 0], 'circle-pitch-alignment': 'map' } },
      { id: 'catalog-dot', type: 'circle', source: 'catalog', layout: { visibility: 'none', 'circle-sort-key': ['get', 'm'] }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, magScale(1.4), 8, magScale(1.9), 11, magScale(2.6), 14, magScale(3.4)], 'circle-color': DEPTH_COLOR, 'circle-opacity': ['interpolate', ['linear'], ['get', 'age'], 0, 0.95, 3, 0.85, 20, 0.66], 'circle-stroke-color': ['case', ['<', ['get', 'age'], 0.08], '#ffffff', 'rgba(8,10,14,0.75)'], 'circle-stroke-width': ['case', ['<', ['get', 'age'], 0.08], 1.4, 0.6] } },
      // 旅遊專項：環島依坡度著色（g：0.5 km 平均坡度 %），步道依難度著色
      { id: 'bike-route-casing', type: 'line', source: 'bike-route', layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': 'rgba(8,10,14,0.7)', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 4, 12, 9] } },
      { id: 'bike-route', type: 'line', source: 'bike-route', layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': GRADE_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2.2, 12, 5] } },
      { id: 'bike-hl', type: 'line', source: 'bike-hl', layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2, 12, 3.5], 'line-dasharray': [1.6, 1.2], 'line-opacity': 0.95 } },
      { id: 'trail-line', type: 'line', source: 'trails', layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': DIF_EXPR, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.4, 13, 3.4], 'line-opacity': 0.9 } },
      { id: 'trail-hl', type: 'line', source: 'trails', filter: ['==', ['get', 'id'], ''], layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 13, 6], 'line-opacity': 0.9 } },
      { id: 'profile-line-casing', type: 'line', source: 'profile', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': 'rgba(0,0,0,0.45)', 'line-width': 5 } },
      { id: 'profile-line', type: 'line', source: 'profile', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 2.2, 'line-dasharray': [2, 1.4] } },
      { id: 'profile-ends', type: 'circle', source: 'profile', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#e9b44c', 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 2 } },
      { id: 'rain-glow', type: 'line', source: 'rain', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': 'rgba(94,194,230,0.38)', 'line-width': 8 } },
      { id: 'rain-line', type: 'line', source: 'rain', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#5ec2e6', 'line-width': 3 } },
      { id: 'rain-ends', type: 'circle', source: 'rain', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5.5, 'circle-color': ['coalesce', ['get', 'color'], '#5ec2e6'], 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 2 } },
      { id: 'gpx-casing', type: 'line', source: 'gpx', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': 'rgba(8,10,14,0.75)', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 4.5, 13, 8.5] } },
      { id: 'gpx-line', type: 'line', source: 'gpx', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': GRADE_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2.6, 13, 5] } },
      { id: 'gpx-wpt', type: 'circle', source: 'gpx-wpts', paint: { 'circle-radius': 5.5, 'circle-color': '#e9b44c', 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 2 } },
      { id: 'gpx-wpt-label', type: 'symbol', source: 'gpx-wpts', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-offset': [0, 0.9], 'text-anchor': 'top' }, paint: { ...TEXT_PAINT, 'text-color': '#ffd88a' } },
      { id: 'skyline-ray', type: 'line', source: 'skyline', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#e9b44c', 'line-width': 2.2, 'line-dasharray': [2, 1.4] } },
      { id: 'quakes-ring', type: 'circle', source: 'quakes', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['*', ['-', ['get', 'mag'], 5], 9], 10, ['*', ['-', ['get', 'mag'], 5], 30]], 'circle-color': 'rgba(255,122,89,0.16)', 'circle-stroke-color': '#ff7a59', 'circle-stroke-width': 1.6, 'circle-pitch-alignment': 'map' } },
      { id: 'parks-label', type: 'symbol', source: 'omt', 'source-layer': 'park', minzoom: 8, filter: ['==', ['get', 'class'], 'national_park'], layout: { visibility: 'none', 'text-field': NAME, 'text-font': ['Noto Sans Italic'], 'text-size': 12, 'text-max-width': 7 }, paint: { ...TEXT_PAINT, 'text-color': '#c7f0b2' } },
      { id: 'rivers-label', type: 'symbol', source: 'omt', 'source-layer': 'waterway', minzoom: 9, filter: ['==', ['get', 'class'], 'river'], layout: { visibility: 'none', 'symbol-placement': 'line', 'text-field': NAME, 'text-font': ['Noto Sans Italic'], 'text-size': 11.5, 'text-letter-spacing': 0.1 }, paint: { ...TEXT_PAINT, 'text-color': '#a9e6ff' } },
      { id: 'places-village', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 11.5, filter: ['all', ['==', ['get', 'class'], 'village'], ['within', TAIWAN_AREA]], layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-padding': 6 }, paint: { ...TEXT_PAINT, 'text-color': '#d9d4cb' } },
      { id: 'places-town', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 9, filter: ['all', ['==', ['get', 'class'], 'town'], ['within', TAIWAN_AREA]], layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-padding': 6, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] }, paint: TEXT_PAINT },
      { id: 'places-city', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 8.2, filter: ['all', ['==', ['get', 'class'], 'city'], ['within', TAIWAN_AREA]], layout: { 'text-field': NAME, 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 12.5, 11, 15], 'text-padding': 8, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] }, paint: TEXT_PAINT },
      { id: 'peaks-dot', type: 'circle', source: 'omt', 'source-layer': 'mountain_peak', minzoom: 9.5, filter: ['has', 'ele'], paint: { 'circle-radius': 2.4, 'circle-color': '#f2c46d', 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 1 } },
      { id: 'peaks-label', type: 'symbol', source: 'omt', 'source-layer': 'mountain_peak', minzoom: 9.5, filter: ['has', 'ele'], layout: { 'text-field': ['format', NAME, {}, '\n', {}, ['concat', ['to-string', ['get', 'ele']], ' m'], { 'font-scale': 0.82, 'text-color': '#f2c46d' }], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 0.45], 'text-padding': 4, 'symbol-sort-key': ['*', -1, ['to-number', ['get', 'ele'], 0]] }, paint: TEXT_PAINT },
      { id: 'quakes-label', type: 'symbol', source: 'quakes', layout: { visibility: 'none', 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-allow-overlap': true }, paint: { ...TEXT_PAINT, 'text-color': '#ffb39e' } },
      { id: 'plates-name', type: 'symbol', source: 'plate-notes', filter: ['==', ['geometry-type'], 'Point'], layout: { visibility: 'none', 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': ['match', ['get', 'kind'], 'plate', 16, 12.5], 'text-letter-spacing': ['match', ['get', 'kind'], 'plate', 0.35, 'rate', 0.04, 0.18], 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { ...TEXT_PAINT, 'text-color': ['match', ['get', 'kind'], 'trench', '#ffb8c6', 'rift', '#ffd2a8', 'rgba(255,255,255,0.94)'], 'text-halo-width': 2 } },
      // 補給點拉近才顯示：全島尺度只留依坡度著色的路線與每日終點
      { id: 'bike-poi', type: 'circle', source: 'bike-pois', minzoom: 8.5, filter: ['in', ['get', 'kind'], ['literal', ['station']]], layout: { visibility: 'none', 'circle-sort-key': ['match', ['get', 'kind'], 'station', 2, 1] }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, ['match', ['get', 'kind'], 'station', 3.6, 2.4], 12, ['match', ['get', 'kind'], 'station', 6, 4.5]], 'circle-color': ['match', ['get', 'kind'], 'station', '#ffffff', 'store', '#9be15d', 'police', '#5ec2e6', '#e9b44c'], 'circle-stroke-color': 'rgba(8,10,14,0.9)', 'circle-stroke-width': 1.2 } },
      { id: 'bike-poi-label', type: 'symbol', source: 'bike-pois', minzoom: 9, filter: ['==', ['get', 'kind'], 'station'], layout: { visibility: 'none', 'text-field': ['concat', ['get', 'name'], '站'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-offset': [0, 1.05], 'text-anchor': 'top', 'text-padding': 4 }, paint: { ...TEXT_PAINT, 'text-color': '#ffffff' } },
      { id: 'bike-stage', type: 'circle', source: 'bike-stages', layout: { visibility: 'none' }, paint: { 'circle-radius': 7, 'circle-color': '#e9b44c', 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'viewport' } },
      { id: 'bike-stage-label', type: 'symbol', source: 'bike-stages', layout: { visibility: 'none', 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-variable-anchor': ['left', 'right'], 'text-radial-offset': 1, 'text-allow-overlap': true }, paint: { ...TEXT_PAINT, 'text-color': '#ffd88a' } },
      { id: 'trail-head', type: 'circle', source: 'trail-heads', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 3.4, 12, 6], 'circle-color': DIF_EXPR, 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 1.4, 'circle-pitch-alignment': 'viewport' } },
      { id: 'trail-label', type: 'symbol', source: 'trail-heads', minzoom: 9.5, layout: { visibility: 'none', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-padding': 4 }, paint: { ...TEXT_PAINT, 'text-color': '#d9f2c8' } },
      { id: 'peak-dot', type: 'circle', source: 'peaks', layout: { visibility: 'none', 'circle-sort-key': ['-', 0, ['get', 'rank']] }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 3, 10, 5.5, 13, 7], 'circle-color': ['case', ['get', 'done'], '#e9b44c', '#ffffff'], 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 1.4, 'circle-pitch-alignment': 'viewport' } },
      { id: 'peak-label', type: 'symbol', source: 'peaks', minzoom: 8.6, layout: { visibility: 'none', 'text-field': ['format', ['get', 'name'], {}, '\n', {}, ['concat', ['to-string', ['get', 'h']], ' m'], { 'font-scale': 0.82 }], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 0.7], 'text-padding': 3, 'symbol-sort-key': ['get', 'rank'] }, paint: { ...TEXT_PAINT, 'text-color': ['case', ['get', 'done'], '#ffd88a', '#ffffff'] } },
      { id: 'spots-halo', type: 'circle', source: 'spots', paint: { 'circle-radius': ['case', ['boolean', ['feature-state', 'selected'], false], 16, 0], 'circle-color': 'rgba(233,180,76,0.22)', 'circle-stroke-color': 'rgba(233,180,76,0.85)', 'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 1.2, 0], 'circle-pitch-alignment': 'viewport' } },
      { id: 'spots-dot', type: 'circle', source: 'spots', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, spotRadius(3.4), 9, spotRadius(5), 13, spotRadius(6)], 'circle-color': ['get', 'color'], 'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#ffffff', 'rgba(8,10,14,0.9)'], 'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2.4, 1.4], 'circle-pitch-alignment': 'viewport' } },
      { id: 'spots-label-major', type: 'symbol', source: 'spots', minzoom: 5.6, maxzoom: 9.2, filter: ['get', 'featured'], layout: SPOT_LABEL_LAYOUT, paint: SPOT_LABEL_PAINT },
      { id: 'spots-label', type: 'symbol', source: 'spots', minzoom: 9.2, layout: SPOT_LABEL_LAYOUT, paint: SPOT_LABEL_PAINT },
      { id: 'cursor', type: 'circle', source: 'cursor', paint: { 'circle-radius': 6, 'circle-color': '#ffffff', 'circle-stroke-color': '#e9b44c', 'circle-stroke-width': 3, 'circle-pitch-alignment': 'viewport' } },
    ],
  };
}

const OVERLAY_LAYERS = {
  places: ['places-city', 'places-town', 'places-village'],
  peaks: ['peaks-dot', 'peaks-label'],
  rivers: ['rivers', 'rivers-label'],
  roads: ['roads', 'rail'],
  buildings: ['buildings'],
  parks: ['parks', 'parks-label'],
  quakes: ['quakes-ring', 'quakes-label'],
  spots: ['spots-halo', 'spots-dot', 'spots-label-major', 'spots-label'],
};

// ---------------------------------------------------------------- 建立地圖
let map;
try {
  map = new maplibregl.Map({
    container: 'map',
    style: buildStyle(),
    center: [121, 23.7],
    zoom: isMobile() ? 2.3 : 3, // 開場看得到地球弧線；離台灣近一點，進場只要 4 秒
    pitch: 0,
    bearing: 0,
    minZoom: 1,
    maxZoom: 18.5,
    maxPitch: 80,
    attributionControl: false,
    localIdeographFontFamily: CJK_FONT,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  });
} catch (err) {
  console.error(err);
  $('veil').querySelector('.veil-sub').innerHTML = '這個瀏覽器無法啟用 WebGL。<a href="classic.html" style="color:var(--accent)">改看舊版介面</a>';
  throw err;
}

// WebKit 偶爾在樣式表套用前就執行本模組，地圖以未套樣式的容器尺寸（例如 1424×304）建立。
// MapLibre 6.14 在地球投影的 style.load 只把 transform 改成新尺寸、不動畫布；ResizeObserver 第一次回報時
// 容器和 transform 一樣大就略過，畫布便一直停在半截、下方全黑。頁面載入完（樣式表都已套用）時畫布和容器不同就補一次 resize。
addEventListener('load', () => {
  const c = map.getContainer(), cv = map.getCanvas();
  if (cv.clientWidth !== c.clientWidth || cv.clientHeight !== c.clientHeight) map.resize();
}, { once: true });

// 地球還在載入時就先抓全島視角要用的衛星圖塊，飛抵時直接從瀏覽器快取取用，不會先看到模糊的台灣。
// 這些圖塊抵達後本來就要下載；分享連結開的是別處，不預抓
if (!location.hash) {
  const z = isMobile() ? 7 : 8, n = 2 ** z; // 圖塊 256 px，層級比鏡頭縮放大 1
  const tx = (lon) => Math.floor(((lon + 180) / 360) * n), ty = (lat) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  for (let x = tx(118.5); x <= tx(123); x++) for (let y = ty(26); y <= ty(21.5); y++) fetch(ESRI.replace('{z}', z).replace('{x}', x).replace('{y}', y)).catch(() => {});
}

const attribution = new maplibregl.AttributionControl({ compact: true, customAttribution: 'MapLibre GL JS' });
map.addControl(attribution, 'bottom-right');
// 寬螢幕上 compact 仍預設展開；收成「i」按鈕，點開才顯示完整來源。
const foldAttribution = () => attribution._container?.classList.remove('maplibregl-compact-show');
map.once('idle', foldAttribution);
map.addControl(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 110 }), 'bottom-left');
// 附上圖源與圖磚，偶發的請求錯誤才查得到是哪個圖層（例如「The user aborted a request.」）
map.on('error', (e) => console.warn('[map]', e.error?.message || e, e.sourceId ? `(${e.sourceId}${e.tile ? ` ${e.tile.tileID.canonical.z}/${e.tile.tileID.canonical.x}/${e.tile.tileID.canonical.y}` : ''})` : ''));
// 樣式就緒即可加圖源、圖層與飛行。不等 load：它要衛星、地形、向量圖磚與字型全部到齊，第一次開啟常要 4–6 秒
const mapReady = new Promise((resolve) => map.once('style.load', resolve));

const beaconEl = document.createElement('div');
beaconEl.className = 'beacon';
const beacon = new maplibregl.Marker({ element: beaconEl, pitchAlignment: 'viewport' });
const style = document.createElement('style');
style.textContent = `.beacon{width:14px;height:14px;pointer-events:none}.beacon::before,.beacon::after{content:"";position:absolute;inset:-12px;border:1.5px solid #e9b44c;border-radius:50%;animation:beacon 2.4s cubic-bezier(.2,.6,.3,1) infinite;opacity:0}.beacon::after{animation-delay:1.2s}@keyframes beacon{0%{transform:scale(.35);opacity:.9}100%{transform:scale(1.9);opacity:0}}@media (prefers-reduced-motion:reduce){.beacon::before,.beacon::after{animation:none;opacity:.7;transform:scale(1)}}`;
document.head.append(style);

// ---------------------------------------------------------------- 版面 padding（讓飛行目標落在面板以外的可視中心）
const panelEl = $('panel'), cardEl = $('card'), profileEl = $('profile');

// 剖面高度依是否附帶震源層與視窗高度而不同（CSS 變數 --profile-h）；手機抽屜開著時剖面不顯示，用原本的高度
const profileHeight = () => profileEl.offsetHeight || (isMobile() ? 190 : 212);

function viewPadding() {
  const p = { top: 0, bottom: 0, left: 0, right: 0 };
  const bar = $('wx').offsetHeight ? Math.min($('wx').getBoundingClientRect().bottom, innerHeight * 0.4) : 0; // 天氣說明列
  if (isMobile()) {
    p.top = Math.max(56, bar); p.right = 52; p.bottom = 58;
    if (document.body.classList.contains('sheet-open')) return { ...p, right: 0, bottom: panelEl.offsetHeight }; // 抽屜開著時工具列收起
    if (!profileEl.hidden) p.bottom += profileHeight() + 10;
    else if (!cardEl.hidden) p.bottom += Math.min(cardEl.offsetHeight, innerHeight * 0.5) + 8;
    return p;
  }
  const cs = getComputedStyle(document.documentElement);
  const gap = parseFloat(cs.getPropertyValue('--gap')) || 20;
  if (!document.body.classList.contains('panel-collapsed')) p.left = gap + (parseFloat(cs.getPropertyValue('--panel-w')) || 344);
  const side = cardEl.hidden ? document.querySelector('.wx-pick.side:not([hidden])') : cardEl; // 介紹卡，或日出圖的地點名單
  p.right = side ? innerWidth - side.getBoundingClientRect().left : 64;
  if (!profileEl.hidden) p.bottom = profileHeight() + 24;
  p.top = bar * 0.3; // 只讓出台灣北端；整條讓出來會把恆春推出畫面
  return p;
}

function relayout(duration = 450) {
  // 飛行中不能 setPadding（等於 jumpTo，會中斷飛行）；進行中的 flyTo／easeTo 本來就帶 padding
  if (map.isMoving()) return;
  if (tour.playing || orbit.on) { map.setPadding(viewPadding()); return; }
  map.easeTo({ padding: viewPadding(), duration: reduceMQ.matches ? 0 : duration });
}

// 飛行中就等它結束。延後一拍：jumpTo、flyTo 會先送出上一段的 moveend，立刻補位會把鏡頭拉回舊位置
const settleLayout = () => (map.isMoving() ? map.once('moveend', () => setTimeout(relayout)) : relayout());

// 剖面面板跟著文字長高：ⓘ、工具列與路線播放列照實際高度讓位（CSS 變數 --profile-now），地圖等鏡頭停下再補留白
let profileTall = 0;
const fitProfile = () => {
  if (map.isMoving()) map.once('moveend', () => setTimeout(fitProfile));
  else if (Math.abs(map.getPadding().bottom - viewPadding().bottom) > 1) relayout();
};
new ResizeObserver(() => {
  const under = profileUnder(), h = profileEl.offsetHeight; // 介紹卡開關也會改變寬度
  if (!h || h === profileTall) return;
  profileTall = h;
  document.documentElement.style.setProperty('--profile-now', `${h}px`);
  if (under) showPicked();
  fitProfile();
}).observe(profileEl);
// 圖區大小變了就照新尺寸重畫：視窗縮放、收合探索面板（面板有 0.45 秒的移動動畫，資料可能先到）
let redrawTimer = 0;
new ResizeObserver(() => {
  clearTimeout(redrawTimer);
  redrawTimer = setTimeout(() => {
    const box = $('profileChart'), drawn = box.querySelector(':scope > svg')?.viewBox.baseVal;
    if (drawn?.width !== box.clientWidth - 24 || drawn.height !== box.clientHeight - 12) drawProfile();
  }, 150);
}).observe($('profileChart'));

// 窄桌面（2.11.2）：借用面板的工具（海嘯、可視範圍、日照時數、集水區）開啟或重算時，結果面板被左邊的探索面板與
// 右邊的介紹卡夾住、寬度不到 420 px，就自動收起探索面板。寬度算法同 app.css 的 --inset-l、--inset-r（.profile 的左右界）。
// 地形剖面、震源剖面、旅遊路線剖面多半從探索面板開，不收：剖面往左延伸到探索面板下方，探索面板縮短、清單照樣捲動（profileUnder）。
// 中間不到 200 px 時（直放的平板、橫放的手機開著介紹卡）連地圖上的線都看不到，開剖面時照樣自動收起；
// 使用者自己展開回來，或剖面開著時才跳出介紹卡，就排到下方，不把剖面擠扁。
// 視窗高度不到 640 px 時，縮短後放不下清單，剖面留在中間。
// 只還原自動收的：結果面板開著時使用者自己按過收合鈕，就照使用者的；關掉結果面板時，自動收起的才展開回來
const TOOL_PANEL_MIN_W = 420, PROFILE_MIN_W = 200, UNDER_MIN_H = 640;
const panelAuto = { tool: false, collapsed: false, user: false };

// 探索面板展開時，結果面板夾在中間的寬度
function profileRoom() {
  const cs = getComputedStyle(document.documentElement), px = (name, d) => parseFloat(cs.getPropertyValue(name)) || d;
  return innerWidth - px('--gap', 20) - px('--panel-w', 344) - 12 - parseFloat(getComputedStyle(profileEl).right);
}

function profileUnder(min = -Infinity) {
  const room = profileEl.hidden || isMobile() || panelAuto.tool || innerHeight < UNDER_MIN_H ? Infinity : profileRoom();
  const under = room < TOOL_PANEL_MIN_W && room >= min;
  if (under !== document.body.classList.contains('profile-under')) {
    document.body.classList.toggle('profile-under', under);
    if (under) showPicked();
  }
  return under;
}

// 探索面板縮短後，選到的項目還要看得到
function showPicked() {
  panelEl.querySelector('[role=tabpanel]:not([hidden]) [aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}

function setPanelCollapsed(collapsed) {
  document.body.classList.toggle('panel-collapsed', collapsed);
  $('panelToggle').setAttribute('aria-expanded', String(!collapsed));
  $('panelToggle').title = collapsed ? '展開面板' : '收合面板';
  syncInert();
}

function fitToolPanel() {
  if (profileUnder(panelAuto.user ? undefined : PROFILE_MIN_W) || panelAuto.user || isMobile() || profileEl.hidden || document.body.classList.contains('panel-collapsed')) return false;
  if (profileRoom() >= (panelAuto.tool ? TOOL_PANEL_MIN_W : PROFILE_MIN_W)) return false;
  // 焦點在探索面板裡（例如在面板上按快捷鍵開工具）：面板收起後會變 inert，焦點改放到結果面板標題
  const focusIn = panelEl.contains(document.activeElement);
  setPanelCollapsed(true);
  panelAuto.collapsed = true;
  if (focusIn) $('profileTitle').focus();
  return true;
}

// ---------------------------------------------------------------- 日照
// 夜光圖磚（NASA Black Marble）全島視角約 3.5–4.5 MB，白天看不到，預設不載。
// 一碰日照時間或季節控制就先載入，拖到黃昏時圖磚已經備妥，不會一格格冒出來。
let nightWarm = false;
function warmNight() {
  if (nightWarm) return;
  nightWarm = true;
  mapReady.then(applySun);
}

function applySun() {
  const date = sunDate();
  const { azimuth, altitude } = sunPosition(date);
  const day = smooth(-7, 7, altitude);
  const low = 1 - smooth(6, 40, altitude);
  const golden = altitude > -4 ? 1 - smooth(3, 20, altitude) : 0;
  const isSat = state.base === 'satellite';

  map.setSky(skyFor(altitude));
  map.setPaintProperty('shade', 'hillshade-illumination-direction', Math.round(azimuth));
  map.setPaintProperty('shade', 'hillshade-illumination-altitude', clamp(altitude, 2, 88));
  // 遠景時 3D 起伏不明顯，暈渲加重；拉近後交給真實地形。
  const ex = isSat ? 0.22 + 0.3 * low * day : 0.5 + 0.25 * low;
  map.setPaintProperty('shade', 'hillshade-exaggeration', ['interpolate', ['linear'], ['zoom'], 5, Math.min(1, ex * 2.2), 9, Math.min(1, ex * 1.3), 12, ex]);
  map.setPaintProperty('shade', 'hillshade-shadow-color', `rgba(6,10,24,${(0.38 + 0.22 * low).toFixed(2)})`);
  map.setPaintProperty('shade', 'hillshade-highlight-color', golden > 0.2
    ? `rgba(255,180,110,${(0.12 + 0.2 * golden).toFixed(2)})`
    : `rgba(255,248,232,${(0.16 * day).toFixed(2)})`);

  map.setPaintProperty('sat', 'raster-brightness-max', 0.16 + 0.84 * day);
  map.setPaintProperty('sat', 'raster-saturation', -0.45 * (1 - day) + 0.08 * golden);
  map.setPaintProperty('tint', 'color-relief-opacity', 0.25 + 0.75 * day);

  const lights = 1 - smooth(-8, 1, altitude);
  map.setLayoutProperty('night', 'visibility', lights > 0 || nightWarm ? 'visible' : 'none');
  map.setPaintProperty('night', 'raster-opacity', ['interpolate', ['linear'], ['zoom'], 5, 0.95 * lights, 9, 0.7 * lights, 12, 0.3 * lights]);

  map.setLight({ anchor: 'map', position: [1.2, azimuth, 90 - clamp(altitude, 8, 80)], color: golden > 0.3 ? '#ffd2a1' : '#ffffff', intensity: 0.2 + 0.35 * day });
  map.setPaintProperty('buildings', 'fill-extrusion-color', day < 0.3 ? BUILDING_NIGHT : BUILDING_DAY);

  const hh = String(Math.floor(state.sunMinutes / 60)).padStart(2, '0');
  const mm = String(state.sunMinutes % 60).padStart(2, '0');
  $('sunOut').textContent = `${hh}:${mm}`;
  $('sunHint').textContent = altitude < -0.8
    ? `太陽在地平線下 ${Math.abs(altitude).toFixed(0)}°，城市燈火浮現。`
    : `太陽方位 ${azimuth.toFixed(0)}°（${compassWord(azimuth)}）· 仰角 ${altitude.toFixed(0)}°`;
}

function compassWord(deg) {
  return ['北', '東北', '東', '東南', '南', '西南', '西', '西北'][Math.round(deg / 45) % 8];
}

// ---------------------------------------------------------------- 海平面
// color-relief 在色階範圍外不會穩定維持透明（實測陸地被塗黑），兩端一律補上 −12000／9000 m 的透明色階。
function seaRamp(L) {
  const clear = 'rgba(0,0,0,0)';
  if (L > 0) {
    return ['interpolate', ['linear'], ['elevation'],
      -12000, clear, -1, clear, 0, 'rgba(28,88,148,0.9)', L - 0.5, 'rgba(72,150,200,0.82)', L, clear, 9000, clear];
  }
  return ['interpolate', ['linear'], ['elevation'],
    -12000, clear, L - 0.5, clear, L, 'rgba(92,110,68,0.95)', -0.5, 'rgba(152,154,106,0.95)', 0, clear, 9000, clear];
}

function seaCaption(L) {
  if (L <= -100) return '末次冰期（約兩萬年前）海平面低約 120 m：台灣海峽大多露出，台灣與澎湖、大陸相連成陸橋。';
  if (L < -40) return '海峽中央的淺灘先露出，澎湖與台灣西岸之間逐漸連成陸地。';
  if (L < 0) return '近岸大陸棚露出，西部海岸線向外推進。';
  if (L === 0) return '現今海平面。';
  if (L <= 10) return '西南沿海低地、潟湖與河口最先被淹沒；格陵蘭冰蓋全融約可使海平面上升 7 m。';
  if (L <= 40) return '蘭陽、嘉南與屏東平原大面積淹沒，臺北盆地成為內灣。';
  return '全球冰層全融約使海平面上升 70 m：西部平原幾乎全沒入海中，只剩丘陵與山地。';
}

function applySea() {
  const L = state.sea;
  $('seaOut').textContent = `${L > 0 ? '+' : L < 0 ? '−' : ''}${Math.abs(L)} m`;
  $('seaHint').textContent = seaCaption(L);
  if (L === 0) { map.setLayoutProperty('sea', 'visibility', 'none'); return; }
  map.setPaintProperty('sea', 'color-relief-color', seaRamp(L));
  map.setLayoutProperty('sea', 'visibility', 'visible');
}

// ---------------------------------------------------------------- 高山雲海（逆溫層）模擬
function cloudRamp(H) {
  const clear = 'rgba(0,0,0,0)';
  const base = Math.max(60, H - 750);
  const mid = Math.max(base + 40, H - 220);
  const top = Math.max(mid + 20, H - 25);
  return ['interpolate', ['linear'], ['elevation'],
    -12000, clear,
    Math.max(10, base - 80), clear,
    base, 'rgba(218,230,246,0.32)',
    mid, 'rgba(238,245,253,0.84)',
    top, 'rgba(250,253,255,0.95)',
    H + 15, 'rgba(255,248,235,0.52)',
    H + 55, clear,
    9000, clear];
}

function cloudCaption(H) {
  if (H <= 0) return '關閉雲海。拉動滑桿可模擬台灣高山逆溫層雲海與百岳破雲群峰景觀。';
  if (H <= 1400) return `雲頂海拔 ${fmtInt(H)} m：低海拔山谷與盆地（日月潭、溪頭、臺北盆地周緣）湧現晨霧雲海。`;
  if (H <= 2500) return `雲頂海拔 ${fmtInt(H)} m：典型秋冬逆溫層高度，阿里山、大雪山、太平山可俯瞰壯闊山谷雲海。`;
  return `雲頂海拔 ${fmtInt(H)} m：高空雲海淹沒中低山稜，僅玉山、雪山、中央山脈等三千公尺百岳如群島浮出雲面。`;
}

function applyCloud() {
  const H = state.cloud;
  $('cloudOut').textContent = H <= 0 ? '關閉' : `${fmtInt(H)} m`;
  $('cloudHint').textContent = cloudCaption(H);
  if (H <= 0) { map.setLayoutProperty('cloud-sea', 'visibility', 'none'); return; }
  map.setPaintProperty('cloud-sea', 'color-relief-color', cloudRamp(H));
  map.setLayoutProperty('cloud-sea', 'visibility', 'visible');
}

// ---------------------------------------------------------------- 底圖與圖層
function applyBase() {
  const b = state.base;
  map.setLayoutProperty('sat', 'visibility', b === 'satellite' ? 'visible' : 'none');
  map.setLayoutProperty('seatint', 'visibility', b === 'satellite' ? 'visible' : 'none');
  map.setLayoutProperty('tint', 'visibility', b === 'satellite' ? 'none' : 'visible');
  map.setPaintProperty('tint', 'color-relief-color', b === 'ocean' ? OCEAN_RAMP : RELIEF_RAMP);
  map.setTerrain({ source: b === 'ocean' ? 'dem-raw' : 'dem-flat', exaggeration: state.exaggeration });
  $('basemapHint').textContent = BASEMAP_HINT[b];
  document.querySelectorAll('#basemapSeg button').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.base === b)));
  applySun();
}

function applyOverlay(key, on) {
  state.overlays[key] = on;
  for (const id of OVERLAY_LAYERS[key]) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  if (key === 'spots') beaconEl.style.display = on ? '' : 'none';
}

function applyGroupFilter() {
  const f = state.group === 'all' ? null : ['==', ['get', 'group'], state.group];
  for (const id of OVERLAY_LAYERS.spots) {
    map.setFilter(id, id === 'spots-label-major' ? (f ? ['all', ['get', 'featured'], f] : ['get', 'featured']) : f);
  }
}

// ---------------------------------------------------------------- 面板：導覽點、路線
function renderChips() {
  const wrap = $('groupChips');
  const counts = {};
  SPOTS.forEach((s) => (counts[s.group] = (counts[s.group] || 0) + 1));
  const make = (key, label, color, n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.group = key;
    b.setAttribute('aria-pressed', String(state.group === key));
    if (color) b.style.setProperty('--c', color);
    b.innerHTML = `${color ? '<i></i>' : ''}<span></span><b>${n}</b>`;
    b.querySelector('span').textContent = label;
    b.addEventListener('click', () => {
      state.group = key;
      wrap.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.group === key)));
      renderSpotList();
      applyGroupFilter();
    });
    return b;
  };
  wrap.append(make('all', '全部', null, SPOTS.length));
  for (const [k, g] of Object.entries(GROUPS)) wrap.append(make(k, g.label, g.color, counts[k] || 0));
}

function renderSpotList() {
  const ol = $('spotList');
  ol.replaceChildren();
  for (const s of SPOTS) {
    if (state.group !== 'all' && s.group !== state.group) continue;
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = s.id;
    b.style.setProperty('--c', GROUPS[s.group].color);
    b.innerHTML = '<span class="n"></span><span class="t"><i></i><span></span></span><span class="e"></span><span class="b"></span>';
    b.querySelector('.n').textContent = String(s.index + 1).padStart(2, '0');
    b.querySelector('.t span').textContent = s.short;
    b.querySelector('.e').textContent = s.elev < 0 ? `−${fmtInt(-s.elev)} m` : `${fmtInt(s.elev)} m`;
    b.querySelector('.b').textContent = s.badge;
    if (state.current?.id === s.id) b.setAttribute('aria-current', 'true');
    // 手機先收抽屜：卡片才會顯示，飛行 padding 才算得到卡片高度
    b.addEventListener('click', () => { if (isMobile()) setSheet(false); stopTour(); selectSpot(s); });
    li.append(b);
    ol.append(li);
  }
}

function renderTours() {
  const ul = $('tourList');
  for (const t of TOURS) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tour = t.id;
    b.innerHTML = '<span class="tt"></span><span class="tc"></span><span class="tb"></span><span class="td"></span>';
    b.querySelector('.tt').textContent = t.title;
    b.querySelector('.tc').textContent = `${t.stops.length} 站`;
    b.querySelector('.tb').textContent = t.blurb;
    const dots = b.querySelector('.td');
    for (const id of t.stops.slice(0, 40)) {
      const i = document.createElement('i');
      i.style.setProperty('--c', GROUPS[byId.get(id).group].color);
      dots.append(i);
    }
    b.addEventListener('click', () => { if (isMobile()) setSheet(false); startTour(t, 0); });
    li.append(b);
    ul.append(li);
  }
}

function markListCurrent() {
  $('spotList').querySelectorAll('button[data-id]').forEach((b) => {
    const on = b.dataset.id === state.current?.id;
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    if (on && !$('pane-spots').hidden) b.scrollIntoView({ block: 'nearest', behavior: reduceMQ.matches ? 'auto' : 'smooth' });
  });
}

// ---------------------------------------------------------------- 選取與飛行
function bearingTo([lon1, lat1], [lon2, lat2]) {
  const r = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return Math.atan2(y, x) / r;
}

function distanceKm([lon1, lat1], [lon2, lat2]) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

// 鏡頭朝島中央看：沿海點會以山脈當背景，山區點則順著稜線。
function cameraFor(s) {
  const here = [s.lon, s.lat];
  const far = distanceKm(here, ISLAND_CENTER) > 12;
  const bearing = far ? bearingTo(here, ISLAND_CENTER) : (s.index * 47) % 360 - 180;
  const pitch = s.elev < -500 ? 52 : s.group === 'mountain' ? 66 : s.group === 'tech' ? 58 : 63;
  return { center: here, zoom: s.zoom - (isMobile() ? 0.7 : 0), pitch, bearing };
}

function flyToSpot(s, extra = {}) {
  const cam = cameraFor(s);
  map.flyTo({ ...cam, ...extra, padding: viewPadding(), speed: 0.85, curve: 1.45, maxDuration: 9000 });
  return cam;
}

let selectedFid = null;
function selectSpot(s, { fly = true } = {}) {
  endPreview();
  stopOrbit();
  stopRide();
  clearTravelSel();
  state.current = s;
  if (selectedFid !== null) map.setFeatureState({ source: 'spots', id: selectedFid }, { selected: false });
  selectedFid = s.index;
  map.setFeatureState({ source: 'spots', id: s.index }, { selected: true });
  beacon.setLngLat([s.lon, s.lat]).addTo(map);
  renderCard(s);
  markListCurrent();
  history.replaceState(null, '', `#spot=${s.id}`);
  if (fly) flyToSpot(s);
}

function renderCard(s) {
  syncTripButtons();
  const g = GROUPS[s.group];
  cardEl.style.setProperty('--c', g.color);
  $('cardTag').textContent = g.label;
  $('cardIndex').textContent = tour.def
    ? `${tour.def.title} · 第 ${tour.i + 1} / ${tour.def.stops.length} 站`
    : `${String(s.index + 1).padStart(2, '0')} / ${SPOTS.length}`;
  $('cardTitle').textContent = s.name;
  $('cardBadge').textContent = s.badge;
  $('cardElevLabel').textContent = '海拔';
  $('cardCoordLabel').textContent = '座標';
  $('cardElev').textContent = s.elev < 0 ? `水深 ${fmtInt(-s.elev)} m` : `${fmtInt(s.elev)} m`;
  $('cardCoord').textContent = `${s.lat.toFixed(3)}°N ${s.lon.toFixed(3)}°E`;
  renderCardNow([s.lon, s.lat, s.elev, { town: s.town }]);
  $('cardRide').hidden = true;
  $('cardGpx').hidden = true;
  $('cardSun').hidden = true;
  $('cardHorizon').hidden = true;
  $('cardSkyline').hidden = s.elev < -100;
  $('cardView').hidden = s.elev < -100;
  $('cardOrbit').hidden = false;
  $('cardPrev').setAttribute('aria-label', '上一個導覽點');
  $('cardNext').setAttribute('aria-label', '下一個導覽點');
  $('cardMetric').textContent = s.metric;
  $('cardDesc').textContent = s.desc;
  const tr = spotTransect(s);
  $('cardProfileLabel').textContent = tr.btnLabel;
  $('cardProfile').title = `${tr.title}（${tr.aLabel} → ${tr.bLabel}）`;
  renderSpotContext(s, tr);
  const wasHidden = cardEl.hidden;
  cardEl.hidden = false;
  document.body.classList.add('card-open');
  if (wasHidden && !map.isMoving()) relayout();
  announceCard();
}

// ---------------------------------------------------------------- 導覽點專屬深度情報與局部特徵剖面
const GROUP_SPEC_LABELS = {
  mountain: ['山岳定位', '測高與地標', '高山地形剖面'],
  landscape: ['地貌成因', '地質／水文尺度', '地景特徵剖面'],
  ecology: ['生態與綠能', '棲地／容量指標', '棲地環境剖面'],
  tech: ['核心技術定位', '產能／觀測規格', '園區台地剖面'],
  infra: ['工程樞紐定位', '建設規格與運量', '工程廊道剖面'],
  heritage: ['文化資產定位', '歷史年代與規模', '遺址地貌剖面'],
};

// 為不同導覽點量身定制有實際地理意義的局部特徵剖面（取代過去千篇一律的 120.0°E–121.95°E 全島 200 km 橫切）
const CUSTOM_TRANSECTS = {
  yushan: { a: [120.892, 23.476], b: [121.022, 23.464], aLabel: '塔塔加鞍部', bLabel: '玉山東峰・秀姑巒源', btnLabel: '登頂剖面', title: '玉山登頂稜線剖面', note: '自塔塔加鞍部經排雲山莊攀升至玉山主峰（3,952 m）與東峰之完整登頂高程變化。' },
  paiyun_lodge: { a: [120.892, 23.476], b: [120.975, 23.470], aLabel: '塔塔加登山口', bLabel: '玉山主峰頂', btnLabel: '登頂剖面', title: '排雲山莊登頂剖面', note: '塔塔加登山口至排雲山莊（3,402 m）及最後 2.4 公里碎石陡坡攻頂玉山主峰的路線剖面。' },
  xueshan: { a: [121.215, 24.375], b: [121.315, 24.370], aLabel: '雪山主峰頂', bLabel: '一號圈谷・七家灣溪', btnLabel: '圈谷剖面', title: '雪山冰斗圈谷剖面', note: '自雪山主峰（3,886 m）東北坡下切雪山一號冰斗圈谷，一路降至武陵七家灣溪谷的冰河地形剖面。' },
  nanhu_cirque: { a: [121.355, 24.385], b: [121.465, 24.355], aLabel: '思源埡口・蘭陽溪源', bLabel: '南湖上下圈谷・主峰', btnLabel: '圈谷剖面', title: '南湖大山冰河圈谷剖面', note: '跨越蘭陽溪與大甲溪分水嶺、爬升至南湖大山上下冰河圈谷與主峰（3,742 m）的高山剖面。' },
  dabajian_peak: { a: [121.185, 24.475], b: [121.295, 24.455], aLabel: '馬達拉溪溪谷', bLabel: '大霸尖山・聖稜北端', btnLabel: '奇峰剖面', title: '大霸尖山酒桶孤峰剖面', note: '展現大霸尖山（3,492 m）水平砂頁岩互層在山脊上突起的酒桶狀懸壁地形。' },
  taroko_gorge: { a: [121.567, 24.212], b: [121.567, 24.135], aLabel: '錐麓山北稜', bLabel: '立霧溪谷・塔山南稜', btnLabel: '峽谷剖面', title: '太魯閣大理岩峽谷橫剖面', note: '南北向垂直橫切立霧溪峽谷，呈現兩側逾 1,100 m 大理岩斷崖夾峙深邃溪谷的 V 型下切地貌。' },
  suhua_qingshui: { a: [121.630, 24.225], b: [121.775, 24.225], aLabel: '清水大山 (2,408m)', bLabel: '太平洋深海', btnLabel: '山海斷崖', title: '清水斷崖山海落差剖面', note: '短短 15 公里內由海拔 2,408 m 的清水大山近乎垂直墜入太平洋千米深海的極限海崖地形。' },
  kuroshio_waves: { a: [121.625, 24.210], b: [121.820, 24.210], aLabel: '蘇花海岸山嶺', bLabel: '黑潮暖流深海槽', btnLabel: '海崖水深', title: '清水斷崖與黑潮海槽剖面', note: '自蘇花臨海斷崖直落太平洋大陸斜坡，呈現黑潮暖流緊貼東岸陡峭深海北上的海底地形。' },
  xueshan_tunnel: { a: [121.665, 24.965], b: [121.785, 24.855], aLabel: '坪林北勢溪西口', bLabel: '頭城蘭陽平原東口', btnLabel: '隧道剖面', title: '國道五號雪山隧道岩體縱剖面', note: '沿雪山隧道 12.9 km 軸線切開雪山山脈，呈現隧道上方最高約 700 m 覆蓋岩層與四稜砂岩山體。' },
  yuanshanzi: { a: [121.812, 25.088], b: [121.838, 25.126], aLabel: '瑞芳基隆河攔河堰', bLabel: '分洪隧道山嶺・東海出水口', btnLabel: '分洪剖面', title: '員山子分洪隧道縱剖面', note: '自基隆河上游瑞芳河段穿過 2.48 km 分洪隧道山體直排東海的防洪工程剖面。' },
  dulishan_spiral: { a: [120.575, 23.535], b: [120.642, 23.538], aLabel: '樟腦寮站 (543m)', bLabel: '獨立山螺旋頂・梨園寮', btnLabel: '螺旋爬升', title: '獨立山三連螺旋鐵路爬升剖面', note: '阿里山林鐵自樟腦寮（543 m）繞獨立山三圈爬升 200 m 至獨立山站（743 m）的陡坡地形。' },
  alishan_railway: { a: [120.575, 23.538], b: [120.645, 23.538], aLabel: '嘉南平原麓・樟腦寮', bLabel: '獨立山螺旋段・交力坪', btnLabel: '林鐵爬升', title: '阿里山林鐵獨立山爬升剖面', note: '展現林業鐵路自平原山麓切入獨立山陡峭山嶺的螺旋爬升梯度。' },
  luye_valley: { a: [121.020, 22.925], b: [121.250, 22.925], aLabel: '中央山脈東麓', bLabel: '鹿野高台・海岸山脈', btnLabel: '縱谷剖面', title: '花東縱谷鹿野高台橫剖面', note: '橫跨中央山脈、鹿野高台河階、卑南溪谷與海岸山脈的板塊縫合縱谷地形。' },
  chishang_fault: { a: [121.100, 23.122], b: [121.340, 23.122], aLabel: '中央山脈東坡', bLabel: '池上斷層縱谷・海岸山脈', btnLabel: '斷層縱谷', title: '花東縱谷與池上斷層橫剖面', note: '橫切歐亞板塊（中央山脈）與菲律賓海板塊（海岸山脈）碰撞縫合之池上縱谷平原。' },
  guanshan_yuli: { a: [121.210, 23.332], b: [121.440, 23.332], aLabel: '中央山脈側', bLabel: '秀姑巒溪玉里斷層・海岸山脈', btnLabel: '板塊交界', title: '玉里秀姑巒溪板塊交界橫剖面', note: '跨越秀姑巒溪河谷與玉富自行車道板塊交界帶的東西向縱谷剖面。' },
  changhua_wind: { a: [119.860, 24.040], b: [120.360, 24.040], aLabel: '大彰化外海風場', bLabel: '彰芳風場・芳苑海岸', btnLabel: '風場水深', title: '彰化外海離岸風場水深剖面', note: '展現台灣海峽大陸棚自芳苑海岸向外延伸 50 公里、水深約 15–45 m 的離岸風場海床。' },
  hsinchu_sp: { a: [121.008, 24.830], b: [121.008, 24.715], aLabel: '頭前溪谷（竹北）', bLabel: '竹科寶山台地・北埔丘陵', btnLabel: '台地剖面', title: '新竹科學園區與寶山台地剖面', note: '南北向切過頭前溪沖積平原、新竹科學園區隆起台地與寶山丘陵的階地地形。' },
  hsinchu_baoshan_2nm: { a: [121.005, 24.820], b: [121.005, 24.715], aLabel: '頭前溪南岸', bLabel: '竹科・寶山 Fab 20 台地', btnLabel: '台地剖面', title: '新竹寶山 2nm 晶圓廠台地剖面', note: '呈現寶山晶圓二十廠座落於新竹台地南側丘陵鞍部的穩固地貌。' },
  central_sp: { a: [120.515, 24.212], b: [120.695, 24.212], aLabel: '臺中港海岸平原', bLabel: '大肚台地（中科）・臺中盆地', btnLabel: '台地剖面', title: '大肚台地與中部科學園區剖面', note: '東西向跨越海岸平原、大肚台地背斜隆起（中科園區所在）與臺中盆地的完整剖面。' },
  southern_sp: { a: [120.080, 23.105], b: [120.380, 23.105], aLabel: '七股潟湖海岸', bLabel: '嘉南平原（南科）・新化丘陵', btnLabel: '平原剖面', title: '嘉南平原與南部科學園區剖面', note: '由台江七股海岸經嘉南平原南科園區延伸至東側新化丘陵的平緩沖積地形。' },
  tsmc_fab18_nanotech: { a: [120.120, 23.112], b: [120.370, 23.112], aLabel: '西側濱海平原', bLabel: '南科 Fab 18・東側新化丘陵', btnLabel: '平原剖面', title: '南科晶圓十八廠嘉南平原剖面', note: '展現南科 3nm/5nm 基地所在的嘉南平原地勢與東西兩側高程變化。' },
  taipei: { a: [121.390, 25.042], b: [121.630, 25.042], aLabel: '林口台地（西緣）', bLabel: '淡水河臺北盆地・南港山系', btnLabel: '盆地剖面', title: '臺北盆地與林口台地橫剖面', note: '一眼看清西側海拔 250 m 林口台地陡降至海拔僅 5–15 m 的臺北陷落盆地與東側丘陵。' },
  guandu_confluence: { a: [121.415, 25.095], b: [121.525, 25.155], aLabel: '觀音山 (616m)', bLabel: '關渡門淡水河口・大屯火山群', btnLabel: '峽口剖面', title: '關渡門雙山夾峙峽口剖面', note: '橫跨觀音山與大屯火山群夾峙的「關渡門」淡水河出海隘口與紅樹林濕地。' },
  guishan_milky: { a: [121.905, 24.842], b: [122.015, 24.842], aLabel: '蘭陽外海海盆', bLabel: '龜山島火山錐 (398m)・熱泉海域', btnLabel: '火山島剖面', title: '龜山島活火山與海底熱泉剖面', note: '自海底隆起至海拔 398 m 龜甲山峰、東側緊鄰淺海硫磺熱液噴口的火山島地形。' },
  kueishan_vent: { a: [121.925, 24.838], b: [122.035, 24.830], aLabel: '龜山島主峰', bLabel: '龜首淺海熱液噴口・沖繩海槽', btnLabel: '熱泉水深', title: '龜山島海底熱液噴口水深剖面', note: '自龜山島陸域延伸至東側水深 5–30 m 熱液噴口群及沖繩海槽西端斜坡。' },
  sunmoonlake: { a: [120.855, 23.858], b: [120.985, 23.858], aLabel: '水社大山西麓', bLabel: '日月潭盆地 (748m)・水社大山 (2,059m)', btnLabel: '湖盆剖面', title: '日月潭高山湖盆與水社大山剖面', note: '呈現海拔 748 m 日月潭蓄水盆地與東側海拔 2,059 m 水社大山的高差對比。' },
  deji_hydro: { a: [121.115, 24.254], b: [121.220, 24.254], aLabel: '大甲溪下游谷關方向', bLabel: '德基雙曲拱壩 (1,408m)・上游集水谷', btnLabel: '水庫峽谷', title: '大甲溪德基水庫峽谷剖面', note: '呈現大甲溪深切高山峽谷與海拔 1,408 m 德基水庫蓄水谷地的陡峻地勢。' },
  feitsui_watershed: { a: [121.525, 24.908], b: [121.645, 24.908], aLabel: '新店溪下游側', bLabel: '翡翠水庫拱壩・北勢溪千島湖', btnLabel: '水庫谷地', title: '翡翠水庫與北勢溪曲流谷地剖面', note: '橫切北勢溪淹沒曲流峽灣與茶園山巒交錯的水庫集水區地形。' },
  liuqiu_canyon: { a: [120.260, 22.310], b: [120.460, 22.390], aLabel: '高屏海底峽谷深槽', bLabel: '小琉球珊瑚礁島・東港海岸', btnLabel: '海谷與礁島', title: '高屏海底峽谷與小琉球珊瑚島剖面', note: '展現小琉球隆起珊瑚礁島西側緊鄰水深逾數百公尺之高屏海底峽谷陡槽。' },
  ryukyu_trench_abyss: { a: [121.550, 23.450], b: [123.250, 23.050], aLabel: '東台灣海岸山脈', bLabel: '琉球海溝深淵 (-6,030m)', btnLabel: '海溝深淵', title: '東台灣陸坡至琉球海溝深淵剖面', note: '自花東海岸跨越陡峭大陸斜坡直抵水深逾 6,000 公尺的琉球海溝板塊隱沒前緣。' },
};

function spotTransect(s) {
  if (CUSTOM_TRANSECTS[s.id]) {
    const c = CUSTOM_TRANSECTS[s.id];
    const total = distanceKm(c.a, c.b);
    const dSpot = clamp(distanceKm(c.a, [s.lon, s.lat]), 0, total);
    return { ...c, spotDist: dSpot, spotLabel: s.short || s.name };
  }
  // 依導覽點類別與海陸位置自動建立高解析度局部特徵剖面（10–22 km）
  const isSea = (s.elev ?? 0) < -5;
  const isHigh = (s.elev ?? s.h ?? 0) > 1200;
  const isEast = s.lon > 121.35;
  const spanLon = isSea ? 0.14 : isHigh ? 0.08 : 0.09;
  const spanLat = isEast ? 0.03 : 0.015;
  const a = [s.lon - spanLon, s.lat - spanLat];
  const b = [s.lon + spanLon, s.lat + spanLat];
  const total = distanceKm(a, b);
  const gInfo = GROUP_SPEC_LABELS[s.group] || ['地景定位', '現地指標', '局部地形剖面'];
  const btnLabel = isSea ? '水深剖面' : isHigh ? '山稜剖面' : s.group === 'tech' ? '台地剖面' : s.group === 'infra' ? '工程剖面' : '局部剖面';
  const aLabel = isEast ? '西側山嶺' : isSea ? '西側海域' : '西側平原／山麓';
  const bLabel = isEast ? '東側太平洋岸' : isSea ? '東側海床' : '東側丘陵／山稜';
  return {
    a, b, aLabel, bLabel, btnLabel,
    title: `${s.short || s.name}・${gInfo[2]}`,
    note: `以「${s.short || s.name}」為中心之 ${(total).toFixed(1)} km 局部實測${isSea ? '海床水深' : '地形'}橫切剖面與雙點通視分析。`,
    spotDist: total / 2,
    spotLabel: s.short || s.name,
  };
}

// ---------------------------------------------------------------- 高山標準大氣物理（ICAO 氣壓、有效含氧率、Clausius-Clapeyron 水沸點）與路線坡度結構光譜
function alpinePhysics(h) {
  const alt = Math.max(0, h);
  // ICAO 國際標準大氣對流層氣壓方程 (hPa)
  const pHpa = 1013.25 * (1 - 2.25577e-5 * alt) ** 5.25588;
  const o2Pct = Math.round((pHpa / 1013.25) * 100);
  // Clausius-Clapeyron 水沸點方程 (ΔH_vap = 40660 J/mol, R = 8.31446 J/mol·K, T0 = 373.15 K)
  const invT = 1 / 373.15 - (8.31446 / 40660) * Math.log(pHpa / 1013.25);
  const boilC = 1 / invT - 273.15;
  // 台灣山地濕絕熱垂直遞減率約 -6.0°C / km
  const tempDropC = (alt * 0.006).toFixed(1);
  return { alt: Math.round(alt), pHpa: Math.round(pHpa), o2Pct, boilC: +boilC.toFixed(1), tempDropC: +tempDropC };
}

function renderAlpineAtmoHtml(h) {
  if (!(h >= 1000)) return '';
  const a = alpinePhysics(h);
  return `<div class="ctx-atmo">高山大氣物理：氣壓 <b>${a.pHpa} hPa</b> · 有效含氧 <b>${a.o2Pct}%</b> · 水沸點 <b>${a.boilC}°C</b> · 垂直溫差 <b>−${a.tempDropC}°C</b></div>`;
}

// 掃描路徑取樣點 [{p, d, e}]，解算 4 級坡度里程分布與 Naismith-Scarf 體能等效平路里程
function analyzePathGrades(P, upM = null) {
  if (!P || P.length < 2) return null;
  const totalKm = P[P.length - 1].d - P[0].d;
  if (!(totalKm > 0.05)) return null;
  const bands = [0, 0, 0, 0]; // <3%, 3-7%, 7-12%, >=12%
  let calcUp = 0, ref = P[0].e;
  for (let i = 1; i < P.length; i++) {
    const dk = P[i].d - P[i - 1].d;
    if (!(dk > 0)) continue;
    const de = P[i].e - P[i - 1].e;
    const g = (Math.abs(de) / (dk * 1000)) * 100;
    if (g < 3) bands[0] += dk;
    else if (g < 7) bands[1] += dk;
    else if (g < 12) bands[2] += dk;
    else bands[3] += dk;
    if (P[i].e - ref >= 3) { calcUp += P[i].e - ref; ref = P[i].e; }
    else if (ref - P[i].e >= 3) { ref = P[i].e; }
  }
  const up = upM != null ? upM : calcUp;
  // Naismith-Scarf 等效耗能平路里程：每爬升 100 m 等效於 +0.792 km 平路耗能
  const eqKm = totalKm + (up / 1000) * 7.92;
  const bonusPct = Math.round(((eqKm - totalKm) / totalKm) * 100);
  const pcts = bands.map((b) => Math.round((b / totalKm) * 100));
  return { totalKm, up, eqKm: +eqKm.toFixed(1), bonusPct, bands, pcts };
}

function renderPathGradeHtml(P, upM = null, maxElev = 0) {
  const g = analyzePathGrades(P, upM);
  if (!g) return renderAlpineAtmoHtml(maxElev);
  const colors = ['#7fd1ae', '#cfe27a', '#f2c46d', '#ff5d6c'];
  const labels = ['平緩 <3%', '緩坡 3–7%', '中陡 7–12%', '陡牆 ≥12%'];
  const bars = g.bands.map((km, i) => (km > 0 ? `<i style="flex:${km.toFixed(3)};background:${colors[i]}"></i>` : '')).join('');
  const leg = labels.map((lb, i) => `<span><i style="background:${colors[i]}"></i>${lb} <b>${g.pcts[i]}%</b></span>`).join('');
  return `<div class="ctx-grade">
    <div class="ctx-grade-head"><span>坡度光譜</span><span>等效平路 <b>${g.eqKm} km</b>（爬升 +${g.bonusPct}%）</span></div>
    <div class="ctx-grade-bar">${bars}</div>
    <div class="ctx-grade-legend">${leg}</div>
  </div>${renderAlpineAtmoHtml(maxElev)}`;
}

let spotCtxToken = 0;
function renderSpotContext(s, tr) {
  const box = $('cardContext');
  if (!box) return;
  const token = ++spotCtxToken;
  const gLabels = GROUP_SPEC_LABELS[s.group] || ['導覽定位', '關鍵數據', '局部剖面'];
  const badgeParts = (s.badge || '').split(/\s*·\s*/).filter(Boolean);
  const metricParts = (s.metric || '').split(/\s*·\s*/).filter(Boolean);
  const spec1 = badgeParts[1] || badgeParts[0] || s.badge;
  const spec2 = metricParts[0] || s.metric;

  // 找出距離最近的 3 個鄰近導覽點
  const nearby = SPOTS
    .filter((o) => o.id !== s.id)
    .map((o) => ({ s: o, d: distanceKm([s.lon, s.lat], [o.lon, o.lat]), dir: compassWord((bearingTo([s.lon, s.lat], [o.lon, o.lat]) + 360) % 360) }))
    .sort((u, v) => u.d - v.d)
    .slice(0, 3);

  // 找出收錄此導覽點的主題路線（排除全島 80 站）
  const inTours = TOURS.filter((t) => t.id !== 'all' && t.stops.includes(s.id));

  box.innerHTML = `
    <div class="ctx-specs">
      <div class="ctx-spec"><span class="ctx-spec-k">${esc(gLabels[0])}</span><span class="ctx-spec-v">${esc(spec1)}</span></div>
      <div class="ctx-spec"><span class="ctx-spec-k">${esc(gLabels[1])}</span><span class="ctx-spec-v">${esc(spec2)}</span></div>
    </div>
    <div class="ctx-relief" id="cardLocalRelief">正在實測方圓 2.5 km 3D 地形與坡向…</div>
    ${renderAlpineAtmoHtml(s.elev)}
    <div class="ctx-row" id="cardNearbyRow"><span class="ctx-label">鄰近導覽</span></div>
    ${inTours.length ? '<div class="ctx-row" id="cardTourRow"><span class="ctx-label">主題路線</span></div>' : ''}
  `;
  box.hidden = false;

  const nearRow = $('cardNearbyRow');
  for (const n of nearby) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ctx-pill';
    btn.style.setProperty('--c', GROUPS[n.s.group].color);
    btn.innerHTML = `<i></i><span>${esc(n.s.short)}</span><small>${n.d < 10 ? n.d.toFixed(1) : Math.round(n.d)}km ${n.dir}</small>`;
    btn.addEventListener('click', () => { stopTour(); selectSpot(n.s); });
    nearRow.append(btn);
  }

  if (inTours.length) {
    const tourRow = $('cardTourRow');
    for (const t of inTours) {
      const idx = t.stops.indexOf(s.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ctx-pill';
      btn.innerHTML = `<span>🧭 ${esc(t.title)}</span><small>第 ${idx + 1}/${t.stops.length} 站</small>`;
      btn.addEventListener('click', () => { if (isMobile()) setSheet(false); startTour(t, idx); });
      tourRow.append(btn);
    }
  }

  // 非同步實測該導覽點方圓 2.5 km 九宮格 DEM 高程與坡向特徵
  const dirs = [0, 45, 90, 135, 180, 225, 270, 315];
  const sampleCoords = [[s.lon, s.lat], ...dirs.map((az) => offsetKm([s.lon, s.lat], az, 2.5))];
  Promise.all(sampleCoords.map(([x, y]) => elevationAt(x, y, 11))).then((es) => {
    if (token !== spotCtxToken || state.current?.id !== s.id) return;
    const el = $('cardLocalRelief');
    if (!el) return;
    const minE = Math.min(...es), maxE = Math.max(...es), span = Math.max(0, maxE - minE);
    // 找出最低方向作為主坡向／出海方向
    let lowIdx = 1;
    for (let i = 2; i < es.length; i++) { if (es[i] < es[lowIdx]) lowIdx = i; }
    const lowDir = compassWord(dirs[lowIdx - 1]);
    let landform = '';
    if (maxE <= 0) landform = span > 300 ? `大陸斜坡陡降海床 · 向${lowDir}加深` : `平緩大陸棚海域 · 水深變化 ${fmtInt(span)} m`;
    else if (minE < 0) landform = `山海交界海岸帶 · 向${lowDir}入海`;
    else if (span > 700) landform = `高山陡峻峽谷／稜脊 · 向${lowDir}傾降`;
    else if (span > 180) landform = `丘陵階地與河谷 · 主坡朝${lowDir}`;
    else landform = `開闊台地／沖積平原 · 起伏僅 ${fmtInt(span)} m`;

    const rangeTxt = maxE <= 0
      ? `水深 <b>${fmtInt(-maxE)}–${fmtInt(-minE)} m</b>`
      : minE < 0
      ? `水深 <b>${fmtInt(-minE)} m</b> 至海拔 <b>${fmtInt(maxE)} m</b>`
      : `海拔 <b>${fmtInt(minE)}–${fmtInt(maxE)} m</b>`;
    el.innerHTML = `現地 2.5 km 實測：${rangeTxt} · 高差 <b>${fmtInt(span)} m</b>（${landform}）`;
  }).catch(() => {});
}

// 介紹卡的螢幕閱讀器播報。卡片本身不設 aria-live：逐欄更新時 NVDA 會拆成零碎片段、順序錯亂地念
// （2026-11 以 NVDA 2026.3 實測；加 aria-atomic 則整張卡連按鈕名稱重複念好幾遍）。
// 改在同一輪的欄位都填好後，依畫面順序把卡片文字整理成一段放進 #cardStatus（role=status），只念一次。
let cardAnnouncePending = false;
function announceCard() {
  if (cardAnnouncePending) return;
  cardAnnouncePending = true;
  queueMicrotask(() => {
    cardAnnouncePending = false;
    if (cardEl.hidden) return;
    const text = (id) => ($(id).hidden ? '' : $(id).textContent.trim().replace(/[。\s]+$/, ''));
    const parts = [`${text('cardTag')} ${text('cardIndex')}`, text('cardTitle'), text('cardBadge'), `${text('cardElevLabel')} ${text('cardElev')}`,
      `${text('cardCoordLabel')} ${text('cardCoord')}`, text('cardMetric'), text('cardSun'), text('cardDesc')];
    $('cardStatus').textContent = `${parts.map((s) => s.trim()).filter(Boolean).join('。')}。`;
  });
}

// 只清掉導覽點的選取（地圖高亮、信標、清單標記），不關卡片
function clearSpot() {
  $('tripAdd').hidden = true;
  if (selectedFid !== null) map.setFeatureState({ source: 'spots', id: selectedFid }, { selected: false });
  selectedFid = null;
  state.current = null;
  beacon.remove();
  markListCurrent();
}

function closeCard() {
  cardEl.hidden = true;
  document.body.classList.remove('card-open');
  clearSpot();
  clearTravelSel();
  // 只清卡片自己的網址：借用面板的工具（海嘯、可視範圍、日照時數地圖、集水區）算完寫入的網址留著，「分享」才帶得到仍在畫面上的結果
  if (!/^#(tsunami|view|sunmap|basin)=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
  if (!tour.playing) relayout();
}

function stepSpot(delta) {
  if (tour.def) return tourStep(delta);
  const list = state.group === 'all' ? SPOTS : SPOTS.filter((s) => s.group === state.group);
  if (!list.length) return;
  const i = state.current ? list.indexOf(state.current) : -1;
  selectSpot(list[(i + delta + list.length) % list.length]);
}

// ---------------------------------------------------------------- 路線播放
const DWELL = 8500;
const tour = { def: null, i: 0, playing: false, token: 0, dwellDone: 0, raf: 0, timer: 0, cam: null, arrived: false };

function startTour(def, i = 0) {
  stopOrbit();
  stopRide();
  tour.def = def;
  tour.i = i;
  tour.playing = true;
  $('player').hidden = false;
  $('playerTour').textContent = def.title;
  const track = $('playerTrack');
  track.replaceChildren(...def.stops.map((_, k) => {
    const el = document.createElement('i');
    el.addEventListener('click', () => { tour.i = k; tour.playing = true; goStop(); });
    return el;
  }));
  document.querySelectorAll('#tourList button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.tour === def.id)));
  history.replaceState(null, '', tourHash(def));
  goStop();
}

function clearTourTimers() {
  cancelAnimationFrame(tour.raf);
  clearTimeout(tour.timer);
}

function paintTrack(progress = 0) {
  const items = $('playerTrack').children;
  for (let k = 0; k < items.length; k++) {
    items[k].className = k < tour.i ? 'done' : k === tour.i ? 'cur' : '';
    if (k === tour.i) items[k].style.setProperty('--p', progress.toFixed(3));
  }
}

// 播放器同時服務路線導覽與虛擬騎乘
function setPlayIcon() {
  const btn = $('pPlay');
  const playing = ride.on ? ride.playing : tour.playing;
  btn.querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play');
  btn.setAttribute('aria-label', playing ? '暫停' : '播放');
}

function goStop() {
  clearTourTimers();
  const token = ++tour.token;
  const s = byId.get(tour.def.stops[tour.i]);
  selectSpot(s, { fly: false });
  history.replaceState(null, '', tourHash(tour.def));
  $('playerStop').textContent = `${tour.i + 1}. ${s.short}`;
  tour.dwellDone = 0;
  tour.arrived = false;
  paintTrack(0);
  setPlayIcon();
  const cam = cameraFor(s);
  tour.cam = cam;
  // flyTo 會先停掉上一段飛行並送出那段的 moveend，所以監聽要在呼叫之後才掛；
  // 減少動態模式或飛行過長時 flyTo 直接同步跳轉、不會再有 moveend，就立即進入停留。
  map.flyTo({ ...cam, bearing: cam.bearing - 18, padding: viewPadding(), speed: 0.75, curve: 1.5, maxDuration: 8000 });
  if (!map.isMoving()) { arrive(token); return; }
  map.once('moveend', () => arrive(token));
}

// 只有鏡頭真的到站才開始停留；被其他操作打斷（停在半空）就暫停，不在錯的位置環繞
function arrive(token) {
  if (token !== tour.token || !tour.playing) return;
  const c = map.getCenter();
  const off = distanceKm([c.lng, c.lat], tour.cam.center);
  if (off > 1.5 || Math.abs(map.getZoom() - tour.cam.zoom) > 0.35) { pauseTour('已暫停路線，按播放鍵繼續'); return; }
  tour.arrived = true;
  // 到站後常有幾秒在載高縮放圖磚；等畫面 idle 再開始停留，最多等 3 秒
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    clearTimeout(tour.timer);
    if (token === tour.token && tour.playing) dwell(token);
  };
  map.once('idle', start);
  tour.timer = setTimeout(start, 3000);
}

function dwell(token) {
  const left = DWELL - tour.dwellDone;
  map.easeTo({ bearing: map.getBearing() + 36 * (left / DWELL), duration: left, easing: (t) => t, padding: viewPadding() });
  let last = performance.now();
  const tick = (now) => {
    if (token !== tour.token || !tour.playing) return;
    // 停留以畫格累計、每格最多 250 ms：數秒的畫面卡頓不算進停留，每秒 4 格以上仍是實際時間
    tour.dwellDone += clamp(now - last, 0, 250);
    last = now;
    paintTrack(clamp(tour.dwellDone / DWELL, 0, 1));
    if (tour.dwellDone >= DWELL) return tourStep(1);
    tour.raf = requestAnimationFrame(tick);
  };
  tour.raf = requestAnimationFrame(tick);
}

function pauseTour(reason) {
  if (!tour.def || !tour.playing) return;
  tour.playing = false;
  tour.token++;
  clearTourTimers();
  // stop(true)：保留進行中的手勢，使用者第一次拖曳就能直接移動地圖
  map.stop(true);
  setPlayIcon();
  if (reason) toast(reason);
}

function resumeTour() {
  if (!tour.def) return;
  stopOrbit();
  tour.playing = true;
  setPlayIcon();
  const c = map.getCenter();
  const far = distanceKm([c.lng, c.lat], tour.cam.center) > 1.5 || Math.abs(map.getZoom() - tour.cam.zoom) > 0.35;
  // 尚未到站或使用者已移開鏡頭：重新飛回本站，停留時間從頭算
  if (!tour.arrived || far) return goStop();
  dwell(++tour.token);
}

function tourStep(delta) {
  if (!tour.def) return;
  const n = tour.def.stops.length;
  const next = tour.i + delta;
  if (next >= n) { stopTour(); toast('路線結束'); return; }
  tour.i = (next + n) % n;
  tour.playing = true;
  goStop();
}

function stopTour() {
  if (!tour.def) return;
  tour.token++;
  clearTourTimers();
  map.stop(true);
  tour.def = null;
  tour.playing = false;
  $('player').hidden = true;
  document.querySelectorAll('#tourList button').forEach((b) => b.setAttribute('aria-current', 'false'));
  if (state.current) { renderCard(state.current); history.replaceState(null, '', `#spot=${state.current.id}`); }
}

// ---------------------------------------------------------------- 環繞
const orbit = { on: false, raf: 0, last: 0 };
function startOrbit() {
  if (orbit.on) return;
  pauseTour();
  stopRide();
  orbit.on = true;
  $('tOrbit').setAttribute('aria-pressed', 'true');
  $('cardOrbit').setAttribute('aria-pressed', 'true');
  if (map.getPitch() < 35) map.easeTo({ pitch: 60, duration: 900 });
  orbit.last = performance.now();
  const step = (now) => {
    if (!orbit.on) return;
    // 低幀率裝置也維持每秒約 4.5°；上限只用來避免切回分頁時一次轉太多
    const dt = Math.min(250, now - orbit.last);
    orbit.last = now;
    // 開始環繞時可能還在 easeTo 俯角；等它結束再轉，避免 setBearing 打斷
    if (!map.isMoving()) map.setBearing(map.getBearing() + dt * 0.0045);
    orbit.raf = requestAnimationFrame(step);
  };
  orbit.raf = requestAnimationFrame(step);
}
function stopOrbit() {
  if (!orbit.on) return;
  orbit.on = false;
  cancelAnimationFrame(orbit.raf);
  $('tOrbit').setAttribute('aria-pressed', 'false');
  $('cardOrbit').setAttribute('aria-pressed', 'false');
}

// ---------------------------------------------------------------- 地形剖面
// path：沿路徑剖面（旅遊專項、落雨順流、自訂 GPX）的標題、統計、標記與點選回呼；直線剖面為 null
const profile = { picking: false, pts: [], samples: null, token: 0, section: null, path: null, skyline: null, showAt: null };
const rain = { picking: false, token: 0, samples: null };
// 海嘯走時模擬：picking＝等著點震源，on＝畫面上有一次模擬結果（程式在 tsunami.js）
const tsu = { picking: false, on: false };
// 可視範圍：picking＝等著點觀測點，on＝畫面上有一次計算結果（程式在 viewshed.js）
const vs = { picking: false, on: false };
const sm = { shade: false, on: false }; // 山影開關；on＝日照時數地圖開著
const bs = { picking: false, on: false }; // 集水區：picking＝等點選、on＝結果開著

// 地震目錄開著時，直線剖面加高並多畫一層震源深度
function syncProfileDepth() {
  const deep = quake.on && !!quake.list && !profileEl.hidden && !profile.path;
  if (document.body.classList.contains('profile-deep') === deep) return;
  document.body.classList.toggle('profile-deep', deep);
  relayout();
}

function setProfileNote(text) {
  $('profileNote').textContent = text || '';
  $('profileNote').hidden = !text;
}

// 剖面區顯示提示文字（點選中、讀取中、失敗）時不是可操作的游標，拿掉 slider 角色與鍵盤焦點
const SLIDER_ATTRS = ['tabindex', 'role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'];
// 面板內容整個換掉時，焦點若在被換掉的按鈕上會掉回 body，鍵盤使用者要重新 Tab 找回面板。
// 換之前記下那顆按鈕（id，沒有就用第一個 data-* 屬性），新內容有同一顆可用的按鈕就聚焦回去；
// 沒有（讀取中、按鈕停用中）先聚焦面板標題，下一次換內容時焦點若還在標題，就還原到同一顆按鈕。
// 只在焦點本來就在面板裡時動作：滑鼠點面板不會把焦點移進來（見 #profileChart 的 mousedown），焦點在別處也不會被搶走。
// #profileChart 本身是剖面 slider 時不算在內，既有剖面的鍵盤行為不變。
let profileRefocus = null;
const focusSelector = (el) => {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const a = [...el.attributes].find((x) => x.name.startsWith('data-'));
  return a ? `[${a.name}="${CSS.escape(a.value)}"]` : '';
};
function setProfileMessage(html) {
  const box = $('profileChart'), title = $('profileTitle'), act = document.activeElement;
  if (act && act !== box && box.contains(act)) profileRefocus = focusSelector(act);
  else if (act !== title) profileRefocus = null;
  box.innerHTML = html;
  for (const a of SLIDER_ATTRS) box.removeAttribute(a);
  setProfileSummary('');
  if (profileRefocus === null) return;
  const el = profileRefocus && box.querySelector(profileRefocus);
  el?.focus();
  if (el && document.activeElement === el) profileRefocus = null;
  else if (document.activeElement !== title) title.focus({ preventScroll: true });
}

// 借用面板的工具（海嘯、可視範圍、日照時數、集水區）的結果與錯誤播報，由 init 傳給模組（api.announce）。
// 沿用介紹卡的 #cardStatus（role=status），不另建 live 區。同一句話連續寫入時 role=status 不會重念，
// 所以先清空、50 ms 後才寫入；50 ms 內又有新的播報就只念新的。
let announceTimer = 0;
function announce(text) {
  const el = $('cardStatus');
  clearTimeout(announceTimer);
  el.textContent = '';
  if (text) announceTimer = setTimeout(() => { el.textContent = text; }, 50);
}

// 給螢幕閱讀器的文字摘要，由剖面的 aria-describedby 在聚焦時讀出。
// 不用 aria-live：地震播放時剖面每 250 ms 重畫、震源筆數一直變，會被反覆朗讀。
function setProfileSummary(text) {
  $('profileSummary').textContent = text;
}

// 離開震源剖面預設：清掉說明與 #section 網址
function clearSection() {
  profile.section = null;
  setProfileNote('');
  if (location.hash.startsWith('#section=')) history.replaceState(null, '', location.pathname + location.search);
}

function stopPicking() {
  profile.picking = false;
  profile.pts = [];
  rain.picking = false;
  tsu.picking = false;
  vs.picking = false;
  bs.picking = false;
  $('tRain')?.setAttribute('aria-pressed', 'false');
  $('tWave')?.setAttribute('aria-pressed', String(tsu.on));
  $('tView')?.setAttribute('aria-pressed', String(vs.on));
  $('tBasin')?.setAttribute('aria-pressed', String(bs.on));
  document.body.classList.remove('map-cursor-pick');
}

function openProfile(tool) {
  stopOrbit();
  pauseTour();
  profileEl.hidden = false;
  document.body.classList.add('profile-open');
  $('tProfile').setAttribute('aria-pressed', 'true');
  syncProfileDepth();
  panelAuto.tool = tool === true;
  fitToolPanel();
  relayout();
}

function closeProfile() {
  profileEl.hidden = true;
  profile.picking = false;
  rain.picking = false;
  profile.pts = [];
  profile.samples = null;
  profile.path = null;
  profile.skyline = null;
  profile.showAt = null;
  $('profileTitle').textContent = '地形剖面';
  $('profileAction').hidden = true;
  profile.token++;
  clearSection();
  document.body.classList.remove('profile-open', 'map-cursor-pick', 'profile-deep', 'profile-under');
  $('tProfile').setAttribute('aria-pressed', 'false');
  $('tRain')?.setAttribute('aria-pressed', 'false');
  clearPanelTools();
  map.getSource('profile').setData(EMPTY);
  map.getSource('cursor').setData(EMPTY);
  map.getSource('skyline')?.setData(EMPTY);
  if (panelAuto.collapsed) setPanelCollapsed(false);
  panelAuto.tool = panelAuto.collapsed = panelAuto.user = false;
  relayout();
}

function startPicking() {
  openProfile();
  resetPathProfile();
  profile.picking = true;
  profile.pts = [];
  profile.samples = null;
  profile.token++;
  clearSection();
  document.body.classList.add('map-cursor-pick');
  map.getSource('profile').setData(EMPTY);
  $('profileStats').textContent = '在地圖上點選起點';
  setProfileMessage('<div class="busy">點地圖兩下：起點、終點。也可在導覽點介紹卡按「剖面」看東西向橫切。</div>');
}

function pickPoint(lngLat) {
  profile.pts.push([lngLat.lng, lngLat.lat]);
  const feats = profile.pts.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c } }));
  map.getSource('profile').setData({ type: 'FeatureCollection', features: feats });
  if (profile.pts.length === 1) { $('profileStats').textContent = '再點選終點'; return; }
  profile.picking = false;
  document.body.classList.remove('map-cursor-pick');
  runProfile(profile.pts[0], profile.pts[1], { frame: false });
}

function profileForSpot(s) {
  const tr = spotTransect(s);
  stopPicking();
  clearSection();
  openProfile();
  runProfile(tr.a, tr.b, { frame: true, meta: tr });
}

// 震源剖面預設：自動打開地震目錄，再沿隱沒方向切剖面
let sectionReq = 0;
async function openSection(key) {
  const s = SECTIONS[key];
  if (!s) return;
  if (isMobile()) setSheet(false);
  stopTour();
  stopRide();
  stopQuakes();
  stopPicking();
  quake.T = Infinity;
  $('qTime').value = $('qTime').max;
  const req = ++sectionReq, token = profile.token, spot = state.current;
  if (!quake.on) await setCatalog(true);
  else if (!quake.list) await loadCatalog().catch(() => {});
  else pushCatalog();
  // 載入期間關掉目錄、又按了別的剖面、自己點了剖面、選了導覽點或開了路線，就不再接手
  if (req !== sectionReq || !quake.on || !quake.list || profile.token !== token || state.current !== spot || tour.def) return;
  openProfile();
  profile.section = key;
  setProfileNote(s.note);
  history.replaceState(null, '', `#section=${key}`);
  runProfile(s.a, s.b, { frame: true });
}

// 改回直線剖面：清掉路徑剖面的標題與設定，必要時恢復震源層
function resetPathProfile() {
  clearPanelTools();
  profile.skyline = null;
  profile.meta = null;
  map.getSource('skyline')?.setData(EMPTY);
  $('profileAction').hidden = true;
  if (!profile.path) { $('profileTitle').textContent = '地形剖面'; return; }
  profile.path = null;
  profile.showAt = null;
  $('profileTitle').textContent = '地形剖面';
  syncProfileDepth();
}

// ---------------------------------------------------------------- A↔B 雙點通視分析（Line-of-Sight，含地球曲率與大氣折射）
const R_EFF_KM = 7323; // 等效地球半徑（含大氣折射係數 k ≈ 0.13）
function computeLineOfSight(S) {
  if (!S || S.length < 3) return null;
  const len = S[S.length - 1].d;
  if (!(len > 0.05)) return null;
  const eA = Math.max(0, S[0].e) + 1.8, eB = Math.max(0, S[S.length - 1].e) + 1.8;
  let maxDiff = -Infinity, blockIdx = -1;
  for (let i = 1; i < S.length - 1; i++) {
    const d = S[i].d;
    const drop = (d * (len - d) * 1000) / (2 * R_EFF_KM);
    const losE = eA + ((eB - eA) * d) / len - drop;
    const diff = S[i].e - losE;
    if (diff > maxDiff) { maxDiff = diff; blockIdx = i; }
  }
  return { eA, eB, blocked: maxDiff > 0, maxDiff, blockIdx, blockSample: blockIdx >= 0 ? S[blockIdx] : null };
}

async function runProfile(a, b, { frame, meta = null } = {}) {
  const token = ++profile.token;
  profile.samples = null;
  resetPathProfile();
  profile.meta = meta;
  if (meta?.title) $('profileTitle').textContent = meta.title;
  const len = distanceKm(a, b);
  const N = 240;
  const z = len > 140 ? 10 : len > 45 ? 11 : 12;
  const line = { type: 'Feature', geometry: { type: 'LineString', coordinates: [a, b] } };
  const ends = [a, b].map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c } }));
  map.getSource('profile').setData({ type: 'FeatureCollection', features: [line, ...ends] });
  $('profileStats').textContent = '讀取地形中…';
  setProfileMessage('<div class="busy">解碼地形圖磚中…</div>');

  if (frame) {
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const lineBearing = bearingTo(a, b);
    const pad = viewPadding();
    const visible = Math.max(200, innerWidth - pad.left - pad.right);
    // 線段水平橫過畫面：以可視寬度換算 zoom，再留 30% 邊界給透視
    const zoom = clamp(Math.log2((40075 * Math.cos((mid[1] * Math.PI) / 180) * visible) / (512 * len * 1.3)), 5, 14);
    map.flyTo({ center: mid, zoom, pitch: 58, bearing: lineBearing - 90, padding: pad, speed: 1.1 });
  }

  const pts = [];
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  let elev;
  try {
    elev = await Promise.all(pts.map(([x, y]) => elevationAt(x, y, z)));
  } catch (err) {
    if (token !== profile.token) return;
    console.warn(err);
    $('profileStats').textContent = '地形資料讀取失敗，請稍後再試。';
    setProfileMessage('');
    return;
  }
  if (token !== profile.token) return;
  profile.samples = pts.map((p, i) => ({ p, d: (len * i) / (N - 1), e: elev[i] }));
  drawProfile();
}

function niceStep(range, target) {
  // 長度為 0 時會算出 0，刻度迴圈就停不下來（只有一個點的步道主線曾讓分頁卡住約 5 秒）
  if (!(range > 0)) return 1;
  const raw = range / target, mag = 10 ** Math.floor(Math.log10(raw)), r = raw / mag;
  return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
}

// 線兩側的震源投影到剖面：局部平面 km 座標，沿線距離再換回與地形同一把尺
function quakeSection(S) {
  if (!quake.on || !quake.list || profile.path) return null;
  const a = S[0].p, b = S[S.length - 1].p, len = S[S.length - 1].d;
  const half = SECTIONS[profile.section]?.half ?? Math.round(clamp(len * 0.1, 12, 30));
  const kx = 111.32 * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180), ky = 110.57;
  const bx = (b[0] - a[0]) * kx, by = (b[1] - a[1]) * ky, flat = Math.hypot(bx, by) || 1;
  const ux = bx / flat, uy = by / flat, scale = len / flat;
  const pts = [];
  let deepest = 0;
  for (const q of visibleQuakes().out) {
    const px = (q.lon - a[0]) * kx, py = (q.lat - a[1]) * ky;
    const along = px * ux + py * uy;
    if (along < 0 || along > flat || Math.abs(py * ux - px * uy) > half) continue;
    pts.push({ q, d: along * scale });
    deepest = Math.max(deepest, q.d);
  }
  pts.sort((u, v) => u.q.m - v.q.m);
  const dmax = [50, 100, 150, 200, 250, 350, 500, 700].find((v) => v >= deepest * 1.06) || 700;
  const metrics = computeSeismogenicMetrics(pts, len);
  return { pts, half, dmax, metrics };
}

// ---------------------------------------------------------------- 震源剖面地球物理定量解算（Aki-Utsu b-value、地震矩能量、Wadati-Benioff 隱沒板塊界面擬合）
function computeSeismogenicMetrics(pts, len) {
  const n = pts.length;
  if (!n) return null;
  const mc = Math.max(4.0, quake.minMag || 4.0);
  let sumM = 0, nMc = 0, sumEnergyJ = 0, shallowCount = 0, deepCount = 0, maxQ = pts[0].q;
  for (const { q } of pts) {
    if (q.m >= mc) { sumM += q.m; nMc++; }
    // Gutenberg-Richter 地震波輻射能量 log10(E) = 4.8 + 1.5 * M (Joules)
    sumEnergyJ += 10 ** (4.8 + 1.5 * q.m);
    if (q.d <= 25) shallowCount++;
    if (q.d >= 60) deepCount++;
    if (q.m > maxQ.m) maxQ = q;
  }
  const meanM = nMc > 0 ? sumM / nMc : mc;
  // Aki-Utsu (1965) 最大概似法 b 值估計（取樣步長 ΔM = 0.1）
  const bVal = nMc >= 12 && meanM > mc - 0.02 ? Math.LOG10E / (meanM - (mc - 0.05)) : null;
  const bErr = bVal ? bVal / Math.sqrt(nMc) : null;
  const eqMw = sumEnergyJ > 0 ? (Math.log10(sumEnergyJ) - 4.8) / 1.5 : 0;
  const energyText = sumEnergyJ >= 1e15
    ? `${(sumEnergyJ / 1e15).toFixed(1)} PJ`
    : `${(sumEnergyJ / 1e12).toFixed(1)} TJ`;
  const shallowPct = Math.round((shallowCount / n) * 100);

  // 自動擬合 Wadati-Benioff 隱沒板塊震源帶中軸／上界面包絡線（當深源地震 >= 15 筆時啟用）
  const slabPts = [];
  let dipDeg = null;
  if (deepCount >= 15 && len > 40) {
    const bins = 9;
    for (let k = 0; k < bins; k++) {
      const d0 = (len * k) / bins, d1 = (len * (k + 1)) / bins;
      const inBin = pts.filter((p) => p.d >= d0 && p.d < d1 && !p.q.fx).map((p) => p.q.d).sort((a, b) => a - b);
      if (inBin.length >= 5) {
        // 取 35% 分位深度代表隱沒板塊上緣發震界面
        const dep = inBin[Math.floor(inBin.length * 0.35)];
        slabPts.push({ xKm: (d0 + d1) / 2, dep });
      }
    }
    if (slabPts.length >= 3) {
      const first = slabPts[0], last = slabPts[slabPts.length - 1];
      const dx = Math.abs(last.xKm - first.xKm), dz = Math.abs(last.dep - first.dep);
      if (dx > 20 && dz > 25) dipDeg = Math.round((Math.atan2(dz, dx) * 180) / Math.PI);
    }
  }
  return { n, bVal, bErr, energyText, eqMw, shallowPct, maxQ, slabPts: dipDeg ? slabPts : [], dipDeg };
}

function hexMix(c1, c2, t) {
  const p = (c, i) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(c1, i) + (p(c2, i) - p(c1, i)) * t)).join(',')})`;
}

function depthColor(d) {
  const s = DEPTH_STOPS;
  for (let i = 2; i < s.length; i += 2) {
    if (d <= s[i] || i === s.length - 2) return hexMix(s[i - 1], s[i + 1], clamp((d - s[i - 2]) / (s[i] - s[i - 2]), 0, 1));
  }
}

// 圖上的文字先量寬度，再找不相疊的位置（2.43.5）。放不下就多排一行，圖跟著長高（--label-h），不縮小也不省略
const LABEL_ROW = 12, labelCtx = document.createElement('canvas').getContext('2d');
function labelWidth(text, bold) {
  labelCtx.font = `${bold ? 600 : 400} 10px ${getComputedStyle(document.documentElement).getPropertyValue('--mono')}`;
  return labelCtx.measureText(text).width;
}

// 剖面圖上緣的地名：由下往上排，第 0 行最靠近圖。items 是 { text, bold, x }（標記線在 x，文字置中或靠線的一側）
// 或 { text, at }（兩端的地名，文字從 at 開始）。標記線不穿過別的文字；回傳共幾行
function layRows(items, W) {
  const rows = [], clear = (r, a, b) => !rows[r]?.some((q) => a < q.b + 6 && b > q.a - 6);
  for (const it of items) {
    // 自訂 GPX 的航點名可能比圖還長
    while ((it.w = labelWidth(it.text, it.bold)) > W && it.text.length > 2) it.text = `${it.text.replace(/…$/, '').slice(0, -1)}…`;
    const inside = (a) => clamp(a, 0, W - it.w), spots = it.at != null ? [inside(it.at)] : [inside(it.x - it.w / 2), it.x + 3, it.x - 3 - it.w].filter((a) => a >= 0 && a + it.w <= W);
    const ok = (r, a) => clear(r, a, a + it.w)
      && !rows.slice(r + 1).flat().some((q) => q.x > a - 3 && q.x < a + it.w + 3)
      && (it.x == null || rows.slice(0, r).every((_, i) => clear(i, it.x + 4, it.x - 4)));
    let r = 0;
    while (r < rows.length && !spots.some((a) => ok(r, a))) r++;
    it.a = spots.find((a) => ok(r, a)) ?? spots[0];
    it.b = it.a + it.w; it.row = r;
    (rows[r] ||= []).push(it);
  }
  return rows.length;
}

// 游標說明：放在游標線右邊或左邊，不超出面板。texts 是同一段話的幾種排法（一行、分兩行、分三行），取第一個不超過半張圖寬的，
// 這樣不管游標在哪裡，總有一邊放得下。topOf(h) 回傳說明框的上緣
function placeTip(g, W, px, py, topOf, texts) {
  const wide = (l) => Math.ceil(Math.max(...l.map((s) => labelWidth(s, true))) * 1.1) + 12; // 說明的字是 11 px
  const l = texts.find((t) => wide(t) <= W / 2) || texts.at(-1), tw = wide(l), h = 6 + 14 * l.length, ty = topOf(h);
  const a = clamp(px + tw + 12 > W ? px - tw - 8 : px + 4, -8, Math.max(-8, W + 8 - tw));
  const set = (sel, o) => { for (const k in o) g.querySelector(sel).setAttribute(k, o[k]); };
  g.setAttribute('visibility', 'visible');
  set('line', { x1: px, x2: px }); set('circle', { cx: px, cy: py });
  set('rect', { x: a, y: ty, width: tw, height: h });
  g.querySelector('text').innerHTML = l.map((s, i) => `<tspan x="${a + 6}" y="${ty + 14 * (i + 1)}">${esc(s)}</tspan>`).join('');
}

// 滑鼠移過、手指點或橫著拖都會動游標。手指放開後說明留著（手指擋住的地方才看得到），滑鼠移開才收起
function bindCursor(hit, move, hide) {
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') hide(); });
}

function drawProfile() {
  if (profile.skyline) { drawSkyline(); return; }
  const S = profile.samples;
  if (!S) return;
  const { path, meta } = profile, len = S[S.length - 1].d;
  // 只有一個點或起終點重合時沒有剖面可畫
  const flat = S.length < 2 || !(len > 0.005);
  let emin = Infinity, emax = -Infinity, gain = 0;
  S.forEach((s, i) => { if (s.e < emin) emin = s.e; if (s.e > emax) emax = s.e; if (i) gain += Math.max(0, s.e - S[i - 1].e); });
  // 統計與說明先寫，再量圖的大小：文字換行會改變上方的高度
  $('profileStats').innerHTML = path?.stats || (flat ? '' : `長 <b>${len.toFixed(1)}</b> km · 最高 <b>${fmtInt(emax)}</b> m · 最低 <b>${fmtInt(emin)}</b> m · 累積爬升 <b>${fmtInt(gain)}</b> m`);
  const los = path || flat ? null : computeLineOfSight(S); // 直線剖面：兩端看不看得到對方（雙點通視）
  if (los && !profile.section) {
    const losTxt = los.blocked
      ? `雙點通視：視線於 ${los.blockSample.d.toFixed(1)} km 處受阻（海拔 ${fmtInt(los.blockSample.e)} m）`
      : `雙點通視：兩端全線直線通視（最低餘裕 ${fmtInt(Math.abs(los.maxDiff))} m）`;
    setProfileNote(meta?.note ? `${meta.note}（${losTxt}）` : losTxt);
  }
  const box = $('profileChart');
  const W = box.clientWidth - 24, L = 46, R = 8, B = 18;
  if (W < 50) return;
  if (flat) {
    setProfileMessage('<div class="busy">這段剖面太短，無法繪製。</div>');
    return;
  }
  const sec = quakeSection(S);
  const x = (d) => L + ((W - L - R) * d) / len;
  // 標記（導覽點、每日終點、爬坡頂點）與兩端的地名排在圖的上方，不壓到稜線與受阻點
  const markList = (path?.marks || (meta?.spotDist != null ? [{ d: meta.spotDist, label: `📍 ${meta.spotLabel}`, accent: true }] : []))
    .map((m) => ({ text: m.label, bold: m.accent, x: x(clamp(m.d, 0, len)) }));
  const endA = { text: path?.a ?? meta?.aLabel ?? 'A', at: L + 2 }, endB = { text: path?.b ?? meta?.bLabel ?? 'B' };
  endB.at = W - R - 2 - labelWidth(endB.text);
  const T = layRows([...markList, endA, endB], W) * LABEL_ROW + 4;
  box.style.setProperty('--label-h', `${T - 8}px`);
  const H = box.clientHeight - 12;
  if (H < 40) return;
  // 有震源層時，上方約三分之一畫地形，下方畫地底震源
  const tBot = sec ? T + Math.round((H - T - B) * 0.34) : H - B;
  const dTop = tBot + 16, dBot = H - B;
  // 山區步道從最低點附近畫起；直線剖面與環島保留海平面基準
  let lo = path?.floor && emin > 60 ? emin : Math.min(0, emin), hi = Math.max(10, emax);
  // 高低差不到 10 m 的步道：縱軸至少 10 m，平路不畫成山；完全沒有高低差時原本會除以 0，整張圖空白
  if (hi - lo < 10) { lo = (lo + hi) / 2 - 5; hi = lo + 10; }
  const padY = (hi - lo) * 0.08;
  hi += padY; lo -= lo < 0 || path?.floor ? padY : 0;
  const y = (e) => T + ((tBot - T) * (hi - e)) / (hi - lo);

  const top = S.map((s) => `${x(s.d).toFixed(1)},${y(s.e).toFixed(1)}`).join(' L');
  const base = y(lo);
  const y0 = y(0);
  // x 軸刻度依寬度調整，窄螢幕不擠在一起
  const ys = niceStep(hi - lo, sec ? 2 : 4), xs = niceStep(len, clamp(Math.floor((W - L - R) / 90), 2, 6));
  let grid = '';
  for (let v = Math.ceil(lo / ys) * ys; v <= hi; v += ys) {
    grid += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${fmtInt(v)}</text>`;
  }
  const xd = Math.max(1, -Math.floor(Math.log10(xs) + 1e-9)); // 很短的步道，刻度間隔不到 0.1 km，小數要多幾位
  for (let v = 0; v <= len + 1e-6; v += xs) {
    grid += `<text class="axis" x="${x(v)}" y="${H - 4}" text-anchor="middle">${+v.toFixed(xd)} km</text>`;
  }

  let deep = '';
  const dy = sec ? (d) => dTop + ((dBot - dTop) * d) / sec.dmax : null;
  if (sec) {
    deep += `<rect class="crust" x="${L}" y="${dTop}" width="${W - L - R}" height="${dBot - dTop}" rx="3"/>`;
    const ds = niceStep(sec.dmax, 3);
    for (let v = 0; v <= sec.dmax; v += ds) {
      deep += `<line class="grid" x1="${L}" x2="${W - R}" y1="${dy(v)}" y2="${dy(v)}"/><text class="axis" x="${L - 6}" y="${dy(v) + 3}" text-anchor="end">${v}</text>`;
    }
    // 定值深度（定位時固定在 10／33／35 km）畫成空心，避免被讀成真的地層
    for (const { q, d } of sec.pts) {
      const r = clamp(1.3 * 1.75 ** (q.m - 4), 1.3, 11), c = depthColor(q.d);
      deep += q.fx
        ? `<circle class="hypo-fixed" cx="${x(d).toFixed(1)}" cy="${dy(q.d).toFixed(1)}" r="${r.toFixed(1)}" stroke="${c}"/>`
        : `<circle class="hypo" cx="${x(d).toFixed(1)}" cy="${dy(q.d).toFixed(1)}" r="${r.toFixed(1)}" fill="${c}" fill-opacity=".85"/>`;
    }
    // 繪製 Wadati-Benioff 隱沒板塊發震帶擬合曲線與傾角
    const sm = sec.metrics;
    if (sm?.slabPts?.length >= 3) {
      const sp = sm.slabPts.map((p) => `${x(p.xKm).toFixed(1)},${dy(p.dep).toFixed(1)}`).join(' L');
      deep += `<path d="M${sp}" fill="none" stroke="#5ec2e6" stroke-width="1.8" stroke-dasharray="5 3" opacity="0.92"/>`;
    }
    // 左下角定量地震學指標（b-value、累積地震矩能量、淺源占比、隱沒傾角）
    const bTxt = sm?.bVal ? ` · b=${sm.bVal.toFixed(2)}` : '';
    const eTxt = sm ? ` · 能量 ${sm.energyText} (等效 Mw${sm.eqMw.toFixed(1)}) · 淺源 ${sm.shallowPct}%` : '';
    const dipTxt = sm?.dipDeg ? ` · 隱沒傾角 ~${sm.dipDeg}°` : '';
    const label = W > 560
      ? `震源 ${fmtInt(sec.pts.length)} 筆（±${sec.half}km）${bTxt}${eTxt}${dipTxt}`
      : `震源 ${fmtInt(sec.pts.length)} 筆${bTxt} · 淺源 ${sm?.shallowPct ?? 0}%`;
    // 有空心圈就要說明它代表什麼，另起一行，窄螢幕才放得下
    const fixed = sec.pts.some(({ q }) => q.fx);
    deep += `<text class="panel-label" y="${dBot - (fixed ? 21 : 7)}">${fixed ? `<tspan x="${L + 8}">空心圈＝定值深度</tspan>` : ''}<tspan x="${L + 8}"${fixed ? ' dy="14"' : ''}>${label}</tspan></text>`;
  }

  // 路徑剖面：區段底色（例如目前這一天）與標記線（每日終點、爬坡頂點）
  let marks = '';
  if (path?.range) {
    const [r0, r1] = path.range;
    marks += `<rect x="${x(r0).toFixed(1)}" y="${T}" width="${Math.max(1, x(r1) - x(r0)).toFixed(1)}" height="${tBot - T}" fill="rgba(233,180,76,.12)"/>`;
  }
  const rowY = (it) => T - 4 - it.row * LABEL_ROW;
  for (const m of markList) marks += `<line x1="${m.x.toFixed(1)}" x2="${m.x.toFixed(1)}" y1="${rowY(m) + 3}" y2="${tBot}" stroke="${m.bold ? 'rgba(233,180,76,.75)' : 'rgba(255,255,255,.28)'}" stroke-dasharray="2 3"/>`;
  for (const it of [...markList, endA, endB]) marks += `<text class="axis place" x="${it.a.toFixed(1)}" y="${rowY(it)}"${it.bold ? ' style="fill:#ffd88a;font-weight:600"' : ''}>${esc(it.text)}</text>`;

  // 直線剖面：標出兩端的視線與最高的阻擋山稜
  let losSvg = '';
  if (los) {
    const c = los.blocked ? '#ff7a59' : '#7fd1ae';
    losSvg += `<line x1="${x(0).toFixed(1)}" y1="${y(los.eA).toFixed(1)}" x2="${x(len).toFixed(1)}" y2="${y(los.eB).toFixed(1)}" stroke="${c}" stroke-width="1.3" stroke-dasharray="4 3" opacity="0.9"/>`;
    if (los.blocked && los.blockSample) {
      const bx = x(los.blockSample.d).toFixed(1), by = y(los.blockSample.e).toFixed(1);
      losSvg += `<circle cx="${bx}" cy="${by}" r="3.8" fill="#ff7a59" stroke="#0b0d10" stroke-width="1.4"/>`;
    }
  }

  const stops = [[0, '#c9c3bd'], [0.35, '#b98e64'], [0.7, '#94b06e'], [1, '#5c8a5a']];
  const landTop = y(Math.max(hi, 1)), landBot = y0;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${sec ? '地形與震源深度剖面圖' : path ? `${esc(path.title)}高度剖面圖` : '地形剖面圖'}">
    <defs>
      <linearGradient id="pgLand" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${landTop}" y2="${landBot}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="0.9"/>`).join('')}</linearGradient>
      <linearGradient id="pgSea" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y0}" y2="${base}"><stop offset="0" stop-color="#5ec2e6" stop-opacity=".55"/><stop offset="1" stop-color="#0b2d60" stop-opacity=".85"/></linearGradient>
      <clipPath id="pgAbove"><rect x="0" y="0" width="${W}" height="${y0}"/></clipPath>
      <clipPath id="pgBelow"><rect x="0" y="${y0}" width="${W}" height="${H}"/></clipPath>
    </defs>
    ${grid}
    ${marks}
    <path d="M${x(0)},${y0} L${x(len)},${y0} L${x(len)},${base} L${x(0)},${base}Z" fill="url(#pgSea)" clip-path="url(#pgBelow)"/>
    <path d="M${x(0)},${base} L${top} L${x(len)},${base}Z" fill="url(#pgLand)" clip-path="url(#pgAbove)"/>
    <path d="M${x(0)},${base} L${top} L${x(len)},${base}Z" fill="#1b2a3a" clip-path="url(#pgBelow)"/>
    <line class="sea" x1="${L}" x2="${W - R}" y1="${y0}" y2="${y0}"/>
    <path d="M${top}" fill="none" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/>
    ${losSvg}
    ${deep}
    <g id="pgHover" visibility="hidden">
      <line x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="#e9b44c" stroke-width="1"/>
      <circle r="4" fill="#e9b44c" stroke="#0b0d10" stroke-width="1.5"/>
      <rect class="tip-bg" rx="5" height="20" width="128"/>
      <text class="tip"></text>
    </g>
    <rect id="pgHit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/>
  </svg>`;

  const g = box.querySelector('#pgHover');
  const hit = box.querySelector('#pgHit');
  const move = (ev) => {
    const r = hit.getBoundingClientRect();
    const sx = L + ((ev.clientX - r.left) / r.width) * (W - L - R);
    const sy = T + ((ev.clientY - r.top) / r.height) * (H - T - B);
    // 地底區：找游標附近最近的震源，地圖上同步標出震央
    if (sec && sy > tBot + 6) {
      let best = null, bd = 196;
      for (const p of sec.pts) {
        const dd = (x(p.d) - sx) ** 2 + (dy(p.q.d) - sy) ** 2;
        if (dd < bd) { bd = dd; best = p; }
      }
      if (best) {
        const q = best.q;
        const when = `${quakeTime(q.t).slice(0, 10)} · M${q.m.toFixed(1)}`, deepTxt = `深 ${fmtInt(q.d)} km${q.fx ? '（定值）' : ''}`;
        placeTip(g, W, x(best.d), dy(q.d), (h) => clamp(dy(q.d) - 6 - h, dTop + 2, dBot - 2 - h), [[`${when} · ${deepTxt}`], [when, deepTxt]]);
        map.getSource('cursor').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: [q.lon, q.lat] } });
        return;
      }
    }
    showAt(clamp(((sx - L) / (W - L - R)) * len, 0, len));
  };
  // 路徑剖面若是整條路線中的一段（offset：從第幾公里開始），另外標出全線里程
  const dp = kmDigits(len), whole = (s) => `全線 ${(s.d + path.offset).toFixed(1)} km`;
  const at = (s) => (path?.offset ? `${s.d.toFixed(1)} km（${whole(s)}）` : `${s.d.toFixed(dp)} km`);
  const setValue = (i) => {
    const s = S[i];
    box.setAttribute('aria-valuenow', s.d.toFixed(dp));
    box.setAttribute('aria-valuetext', `${at(s)}，${s.e < 0 ? `水深 ${fmtInt(-s.e)}` : `海拔 ${fmtInt(s.e)}`} m`);
  };
  // i 是樣本索引。user：滑鼠或鍵盤指定的位置，也就是 slider 的值（profile.keyI）。
  // 飛覽每 120 ms 更新的位置只畫游標；剖面有鍵盤焦點且已指定位置時連游標也不動，免得把移好的位置拉回去、讓螢幕閱讀器連續朗讀
  const showIdx = (i, user = true) => {
    const j = clamp(i, 0, S.length - 1), s = S[j];
    if (!user && profile.keyI != null && document.activeElement === box) return s;
    const m = `${s.e < 0 ? '水深 ' + fmtInt(-s.e) : fmtInt(s.e)} m`;
    placeTip(g, W, x(s.d), y(s.e), () => T + 2, [[`${at(s)} · ${m}`], ...(path?.offset ? [[`${s.d.toFixed(1)} km · ${m}`, whole(s)]] : [])]);
    map.getSource('cursor').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: s.p } });
    if (user) { profile.keyI = j; setValue(j); }
    return s;
  };
  // 沿線距離換成最近的樣本：路徑樣本不等距，不能用比例換算
  const showAt = (d, user = true) => {
    d = clamp(d, 0, len);
    const i = pathIndex(S, d);
    return showIdx(i > 0 && d - S[i - 1].d < S[i].d - d ? i - 1 : i, user);
  };
  const hide = () => { g.setAttribute('visibility', 'hidden'); map.getSource('cursor').setData(EMPTY); profile.keyI = null; setValue(0); };
  profile.showAt = showAt;
  profile.showIdx = showIdx;
  profile.hideCursor = hide;
  // 鍵盤也能操作：剖面整區是一個 slider，值是沿線距離（km）。重畫（視窗縮放、地震播放）時保留鍵盤正在用的位置
  const title = sec ? '地形與震源剖面' : path ? path.title : '地形剖面';
  if (profile.keyS !== S || document.activeElement !== box) profile.keyI = null;
  profile.keyS = S;
  box.tabIndex = 0;
  box.setAttribute('role', 'slider');
  box.setAttribute('aria-label', `剖面位置：${title}`);
  box.setAttribute('aria-valuemin', '0');
  box.setAttribute('aria-valuemax', len.toFixed(dp));
  if (profile.keyI != null) showIdx(profile.keyI); else setValue(0);
  setProfileSummary(profileSummaryText(S, title, sec));
  bindCursor(hit, move, hide);
  if (path?.onPick) {
    hit.style.cursor = 'pointer';
    hit.addEventListener('click', (ev) => {
      const r = hit.getBoundingClientRect();
      path.onPick(clamp(((ev.clientX - r.left) / r.width) * len, 0, len));
    });
  }
}

// 全長不到 1 km 的步道，里程多標一位小數
const kmDigits = (len) => (len < 1 ? 2 : 1);

// 剖面的文字摘要：長度、起終點、最高與最低點的位置（累積爬升在畫面上的統計列，算法依剖面種類不同，這裡不重算）
function profileSummaryText(S, title, sec) {
  const len = S[S.length - 1].d;
  let hiS = S[0], loS = S[0];
  for (const s of S) { if (s.e > hiS.e) hiS = s; if (s.e < loS.e) loS = s; }
  const m = (e) => (e < 0 ? `水深 ${fmtInt(-e)} m` : `海拔 ${fmtInt(e)} m`), dp = kmDigits(len);
  return `${title}，全長 ${len.toFixed(dp)} km。起點${m(S[0].e)}，終點${m(S[S.length - 1].e)}；`
    + `最高點${m(hiS.e)}，在 ${hiS.d.toFixed(dp)} km 處；最低點${m(loS.e)}，在 ${loS.d.toFixed(dp)} km 處。`
    + (sec ? `下方標出線兩側 ${sec.half} km 內的 ${fmtInt(sec.pts.length)} 筆震源。` : '')
    + `聚焦剖面後可用左右鍵移動游標${!profile.path?.onPick ? '' : profile.path.ride === 'hike' ? '，飛覽中按 Enter 跳到該處' : '，按 Enter 等同點選該處'}。`;
}

// 剖面鍵盤操作：以樣本為單位，左右（上下）鍵一次約 1%、至少一點，加 Shift 或用 PageUp／PageDown 一次約 10%，Home／End 到兩端；
// Enter 等同點選（環島全線剖面選取該天，飛覽中跳到該處）。處理過的按鍵不再傳給全站的左右鍵切換導覽點。
function profileKey(e) {
  const isSky = !!profile.skyline;
  const S = isSky ? profile.skyline.rays : profile.samples;
  if (!S || S.length < 2 || !profile.showIdx || e.altKey || e.ctrlKey || e.metaKey) return;
  const n = S.length - 1, step = isSky ? 1 : Math.max(1, Math.round(n / 100)), big = isSky ? 10 : Math.max(1, Math.round(n / 10)), i = profile.keyI;
  let next;
  switch (e.key) {
    case 'ArrowRight': case 'ArrowUp': next = i == null ? 0 : i + (e.shiftKey ? big : step); break;
    case 'ArrowLeft': case 'ArrowDown': next = i == null ? 0 : i - (e.shiftKey ? big : step); break;
    case 'PageUp': next = (i ?? 0) + big; break;
    case 'PageDown': next = (i ?? 0) - big; break;
    case 'Home': next = 0; break;
    case 'End': next = n; break;
    case 'Enter':
      if (isSky || !profile.path?.onPick || i == null) return;
      e.preventDefault();
      e.stopPropagation();
      profile.path.onPick(S[i].d);
      return;
    default: return;
  }
  e.preventDefault();
  e.stopPropagation();
  profile.showIdx(isSky ? ((next % S.length) + S.length) % S.length : next);
}

// 沿路徑的高度剖面（環島分段、步道、落雨順流、自訂 GPX）：samples 為 [{ p, d, e }]，d 從 0 起算
function showPathProfile(samples, opts) {
  stopPicking();
  clearPanelTools();
  clearSection();
  profile.token++;
  profile.skyline = null;
  profile.path = opts;
  profile.samples = samples;
  map.getSource('profile').setData(EMPTY);
  map.getSource('skyline')?.setData(EMPTY);
  openProfile();
  $('profileTitle').textContent = opts.title;
  const actBtn = $('profileAction');
  if (opts.actionLabel && opts.onAction) {
    actBtn.querySelector('span').textContent = opts.actionLabel;
    actBtn.onclick = opts.onAction;
    actBtn.hidden = false;
  } else {
    actBtn.hidden = true;
    actBtn.onclick = null;
  }
  setProfileNote(opts.note || '');
  drawProfile();
}

// ---------------------------------------------------------------- 360° 真實山稜天際線、山谷見光時窗與三節氣太陽軌跡儀（Insolation & Solar Envelope）
// 太陽上緣的視仰角：幾何仰角加大氣折射（Sæmundsson 公式）再加日面半徑 0.267°，同 sunshade.js 的 effAlt
const sunTop = (alt) => { const a = Math.max(-2, alt); return alt + 1.02 / 60 / Math.tan((a + 10.3 / (a + 5.11)) * RAD) + 0.267; };
// 一個方位上的地形仰角：由近到遠 90 m–70 km 約 90 點，近處用較細的圖磚；海面當 0 m
const RIDGE_KM = [];
for (let d = 0.09; d < 70; d *= 1.08) RIDGE_KM.push(d);
async function ridgeAngle(lon, lat, hObs, az) {
  const e = await Promise.all(RIDGE_KM.map((d) => elevationAt(...offsetKm([lon, lat], az, d), d < 5 ? 12 : d < 16 ? 11 : 10)));
  return Math.max(...RIDGE_KM.map((d, i) => Math.atan2(Math.max(0, e[i]) - hObs - (d * d * 1000) / (2 * R_EFF_KM), d * 1000) / RAD));
}
// 導覽點、百岳與登山預報點兩側的稜線已用細密取樣算到 260 km，東側存在 dawn.json、西側存在 dusk.json（tools/bake-dawn.mjs）。
// 中央山脈在 100 km 外仍高出海平線 1° 以上，澎湖與西部沿海的日出會因此晚幾分鐘；檔案讀不到、沒有這個地點或方位在範圍外時，才即時取地形（到 70 km）
const ridgeFiles = {};
const ridgeFile = (side) => ridgeFiles[side] ||= fetch(`./${side}.json?v=2.43.7`, { signal: AbortSignal.timeout(12000) }).then((r) => { if (!r.ok) throw Error(`${side}.json ${r.status}`); return r.json(); })
  .catch((err) => { console.warn('[ridge]', err); ridgeFiles[side] = null; return null; });
// ocean：這個方位看出去是海平線
async function ridgeSite(lon, lat, side = 'dawn') {
  const file = await ridgeFile(side), key = `${lon.toFixed(4)},${lat.toFixed(4)}`, row = file?.points[key], sea = file?.sea?.[key] || [];
  return row ? { h: row[0], ridge: (az) => (az >= file.from && row[az - file.from + 1] !== undefined ? row[az - file.from + 1] / 10 : undefined),
    ocean: (az) => sea.some((from, i) => i % 2 === 0 && az >= from && az <= sea[i + 1]) } : null;
}
// 從 start 起一分鐘一步（step 為 1 往後、−1 往回），找太陽上緣高過它所在方位地形的第一個時刻；limit 分鐘內都被擋住時 date 為 null。
// 太陽越升越偏南，一小時可以移 10° 以上，所以每一步都看當時方位的稜線，不能只看日出方位
async function litFrom(lat, lon, h, start, step, limit) {
  const h0 = -0.833 - (1.76 / 60) * Math.sqrt(Math.max(0, h)), memo = new Map(), site = await ridgeSite(lon, lat, step > 0 ? 'dawn' : 'dusk');
  let eye = null;
  const live = async (az) => ridgeAngle(lon, lat, await (eye ||= elevationAt(lon, lat, 12).then((e) => Math.max(0, h, e) + 1.8)), az);
  const at = (az) => { if (!memo.has(az)) memo.set(az, site?.ridge(az) ?? live(az)); return memo.get(az); };
  for (let i = 0; i <= limit; i++) {
    const date = new Date(+start + step * i * 60000), { azimuth, altitude } = sunPosition(date, lat, lon);
    if (altitude < h0 - 0.01) continue;
    const a = Math.floor(azimuth), f = azimuth - a, [r0, r1] = await Promise.all([at(a), at(a + 1)]), angle = r0 * (1 - f) + r1 * f;
    if (sunTop(altitude) >= angle) return { date, delayMin: i, angle, ocean: !!site?.ocean(azimuth) };
  }
  return { date: null, delayMin: null, angle: null, ocean: false };
}
// 下一次日出（海平面地平線）與東側山稜後面第一次見到太陽的時刻；日出後 limit 分鐘內都被擋住時 date 為 null
async function dawnLight(lat, lon, h, now = new Date(), limit = 360) {
  const sea = nextSunrise(lat, lon, h, now);
  return { sea, ...await litFrom(lat, lon, h, sea.date, 1, limit) };
}
// 下一次日落與最後一次見到太陽、隨後隱入西側山稜的時刻；delayMin 是比日落早幾分鐘
async function duskLight(lat, lon, h, now = new Date(), limit = 360) {
  const sea = nextSunset(lat, lon, h, now);
  return { sea, ...await litFrom(lat, lon, h, sea.date, -1, limit) };
}
async function computeHorizonSunrise(lat, lon, h, now = new Date()) {
  const east = await dawnLight(lat, lon, h, now), tw = new Date(east.sea.date.getTime() + 8 * 3600e3);
  // 同日西稜入影：從 19:00 往回找最後一次照得到的時刻
  const seven = Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth(), tw.getUTCDate()) + 11 * 3600e3;
  const west = await litFrom(lat, lon, h, seven, -1, 420);
  const directHours = Math.max(0, (west.date - east.date) / 3600e3);
  return { maxAngle: east.angle, westAngle: west.angle, ridgeDate: east.date, shadowDate: west.date, directHours, delayMin: east.delayMin, seaSunrise: east.sea };
}

// 依據完整 360° 實測天際線 rays 解算某日的真實見光時窗與太陽軌跡點列
function solveDayInsolation(lat, lon, hObs, rays, stepAz, year, month, day) {
  const N = rays.length;
  const h0 = -0.833 - (1.76 / 60) * Math.sqrt(Math.max(0, hObs));
  const horizonAt = (az) => {
    const u = ((az % 360) + 360) % 360 / stepAz;
    const i0 = Math.floor(u) % N, i1 = (i0 + 1) % N, t = u - Math.floor(u);
    return rays[i0].far * (1 - t) + rays[i1].far * t;
  };
  const mid = Date.UTC(year, month, day) - 8 * 3600e3; // 台灣時間 00:00
  const stepMin = 4;
  const arc = [];
  let directMins = 0, flatMins = 0, firstLight = null, lastLight = null;
  for (let m = 270; m <= 1140; m += stepMin) {
    const t = new Date(mid + m * 60000);
    const { azimuth, altitude } = sunPosition(t, lat, lon);
    const ridge = horizonAt(azimuth);
    const thresh = Math.max(h0, ridge - 0.53);
    const lit = altitude >= thresh;
    const flatLit = altitude >= h0;
    if (flatLit) flatMins += stepMin;
    if (lit) {
      directMins += stepMin;
      if (!firstLight) firstLight = { mins: m, az: azimuth, alt: altitude };
      lastLight = { mins: m, az: azimuth, alt: altitude };
    }
    if (altitude >= -8) arc.push({ mins: m, az: azimuth, alt: altitude, lit, ridge });
  }
  const fmtHm = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  return {
    arc,
    directHours: directMins / 60,
    flatHours: flatMins / 60,
    lossHours: Math.max(0, (flatMins - directMins) / 60),
    firstHm: firstLight ? fmtHm(firstLight.mins) : '—',
    lastHm: lastLight ? fmtHm(lastLight.mins) : '—',
    firstLight,
    lastLight,
  };
}

function computeSolarEnvelope(lat, lon, hObs, rays, stepAz, now = new Date()) {
  const tw = new Date(now.getTime() + 8 * 3600e3);
  const y = tw.getUTCFullYear(), m = tw.getUTCMonth(), d = tw.getUTCDate();
  return {
    today: solveDayInsolation(lat, lon, hObs, rays, stepAz, y, m, d),
    summer: solveDayInsolation(lat, lon, hObs, rays, stepAz, y, 5, 21),
    equinox: solveDayInsolation(lat, lon, hObs, rays, stepAz, y, 2, 20),
    winter: solveDayInsolation(lat, lon, hObs, rays, stepAz, y, 11, 22),
  };
}

async function openSkyline(target) {
  if (!target) return;
  if (isMobile()) setSheet(false);
  stopPicking();
  clearPanelTools();
  clearSection();
  const token = ++profile.token;
  profile.path = null;
  profile.samples = null;
  profile.skyline = null;
  $('profileAction').hidden = true;
  openProfile();
  $('profileTitle').textContent = `360° 環景稜線 · ${target.short || target.name}`;
  $('profileStats').textContent = '解算 360° 實測山稜天際線與可見百岳中…';
  setProfileNote('');
  setProfileMessage('<div class="busy">投射 360° 地形射線與百岳通視中…</div>');

  const lon = target.lon, lat = target.lat;
  let h0 = Number.isFinite(target.h) ? target.h : Number.isFinite(target.elev) ? target.elev : null;
  try {
    if (h0 == null || h0 < 5) h0 = await elevationAt(lon, lat, 11);
    const hObs = Math.max(0, h0) + 2;
    const stepAz = 3, N = 360 / stepAz;
    const dists = [1.0, 2.2, 4.0, 6.8, 10.5, 15.5, 22, 32];
    const queries = [];
    for (let i = 0; i < N; i++) {
      const az = i * stepAz;
      for (const d of dists) queries.push({ i, az, d, c: offsetKm([lon, lat], az, d) });
    }
    const [elevs] = await Promise.all([
      Promise.all(queries.map((q) => elevationAt(q.c[0], q.c[1], 10))),
      travel.data.peaks ? Promise.resolve() : useTravel().then((t) => t.loadTravel('peaks')).catch(() => {}),
    ]);
    if (token !== profile.token) return;

    const rays = Array.from({ length: N }, (_, i) => ({
      az: i * stepAz, near: -15, mid: -15, far: -15, maxAng: -15, maxDist: 10, maxElev: 0, maxCoord: offsetKm([lon, lat], i * stepAz, 15),
    }));
    for (let k = 0; k < queries.length; k++) {
      const { i, d, c } = queries[k], e = elevs[k];
      const drop = (d * d * 1000) / (2 * R_EFF_KM);
      const ang = (Math.atan2(e - hObs - drop, d * 1000) * 180) / Math.PI;
      const r = rays[i];
      if (d <= 4.5 && ang > r.near) r.near = ang;
      if (d <= 15.5 && ang > r.mid) r.mid = ang;
      if (ang > r.far) r.far = ang;
      if (ang > r.maxAng) { r.maxAng = ang; r.maxDist = d; r.maxElev = e; r.maxCoord = c; }
    }

    // 篩選 42 km 內且不被前排山稜遮擋的百岳
    const visPeaks = [];
    for (const p of travel.data.peaks?.peaks || []) {
      const d = distanceKm([lon, lat], [p.lon, p.lat]);
      if (d < 0.4 || d > 42) continue;
      const az = (bearingTo([lon, lat], [p.lon, p.lat]) + 360) % 360;
      const drop = (d * d * 1000) / (2 * R_EFF_KM);
      const ang = (Math.atan2(p.h - hObs - drop, d * 1000) * 180) / Math.PI;
      const idx = Math.round(az / stepAz) % N;
      const block = d <= 5 ? -15 : d <= 16 ? rays[idx].near : rays[idx].mid;
      if (ang >= block - 0.35) visPeaks.push({ name: p.name, rank: p.rank, h: p.h, d, az, ang });
    }
    visPeaks.sort((a, b) => b.h - a.h);

    const solar = computeSolarEnvelope(lat, lon, hObs, rays, stepAz);
    profile.skyline = { target, lon, lat, hObs, rays, stepAz, visPeaks: visPeaks.slice(0, 14), solar };
    drawSkyline();
  } catch (err) {
    if (token !== profile.token) return;
    console.warn('[skyline]', err);
    $('profileStats').textContent = '環景天際線讀取失敗，請稍後再試。';
    setProfileMessage('');
  }
}

function drawSkyline() {
  const sk = profile.skyline;
  if (!sk) return;
  const { rays, visPeaks, solar, lon, lat, hObs } = sk;
  const td = solar.today;
  const lossTxt = td.lossHours >= 0.25 ? `（地形遮蔽 −${td.lossHours.toFixed(1)} hr）` : '';
  $('profileStats').innerHTML = `觀測高 <b>${fmtInt(hObs)}</b> m · 可見百岳 <b>${visPeaks.length}</b> 座 · 今日見光 <b>${td.firstHm} → ${td.lastHm}</b> · 直照 <b>${td.directHours.toFixed(1)}</b> hr${lossTxt}`;
  setProfileNote(`全年日照時窗：夏至直照 ${solar.summer.directHours.toFixed(1)} hr（${solar.summer.firstHm}–${solar.summer.lastHm}）· 春秋分 ${solar.equinox.directHours.toFixed(1)} hr · 冬至 ${solar.winter.directHours.toFixed(1)} hr。圖中三色弧線為夏至／春秋分／冬至太陽軌跡。`);
  const box = $('profileChart');
  const W = box.clientWidth - 24, L = 38, R = 10, T = 12;
  if (W < 50) return;
  // 八個方位擠不下一行時，東北、東南、西南、西北移到下一行
  const tight = (W - L - R) / 8 < (labelWidth('南 180°') + labelWidth('東南')) / 2 + 4, B = tight ? 18 + LABEL_ROW : 18;
  let maxA = 14, minA = -6;
  for (const r of rays) { if (r.maxAng > maxA) maxA = r.maxAng; }
  for (const p of visPeaks) { if (p.ang > maxA) maxA = p.ang; }
  const hi = Math.min(42, Math.ceil(maxA + 6)), lo = Math.max(-12, Math.floor(minA - 2));
  // 仰角每 5 度一個數字：間隔不到 11 px 會疊在一起，圖就長高到排得下（2.43.6）
  const grow = (px) => { box.style.setProperty('--label-h', `${B - 18 + px}px`); return box.clientHeight - 12; };
  let H = grow(0);
  const need = Math.ceil((11 * (hi - lo)) / 5) + T + B;
  if (H < need) H = grow(need - H);
  if (H < 40) return;
  const x = (az) => L + ((W - L - R) * clamp(az, 0, 360)) / 360;
  const y = (ang) => T + ((H - T - B) * (hi - clamp(ang, lo, hi))) / (hi - lo);
  const yRaw = (ang) => T + ((H - T - B) * (hi - ang)) / (hi - lo);
  const y0 = y(0), base = H - B;

  const poly = (key) => {
    const pts = rays.map((r) => `${x(r.az).toFixed(1)},${y(r[key]).toFixed(1)}`);
    pts.push(`${x(360).toFixed(1)},${y(rays[0][key]).toFixed(1)}`);
    return `M${x(0).toFixed(1)},${base} L${pts.join(' L')} L${x(360).toFixed(1)},${base}Z`;
  };
  const crest = rays.map((r) => `${x(r.az).toFixed(1)},${y(r.far).toFixed(1)}`).concat(`${x(360).toFixed(1)},${y(rays[0].far).toFixed(1)}`).join(' L');

  let grid = '';
  for (const a of [-5, 0, 5, 10, 15, 20, 25]) {
    if (a < lo || a > hi) continue;
    grid += `<line class="${a === 0 ? 'sea' : 'grid'}" x1="${L}" x2="${W - R}" y1="${y(a)}" y2="${y(a)}"/><text class="axis" x="${L - 5}" y="${y(a) + 3}" text-anchor="end">${a > 0 ? '+' + a : a}°</text>`;
  }
  const dirs = [[0, '北 0°'], [45, '東北'], [90, '東 90°'], [135, '東南'], [180, '南 180°'], [225, '西南'], [270, '西 270°'], [315, '西北'], [360, '北']];
  for (const [az, lb] of dirs) {
    grid += `<line class="grid" x1="${x(az)}" x2="${x(az)}" y1="${T}" y2="${base}"/><text class="axis" x="${x(az)}" y="${H - 4 - (tight && az % 90 === 0 ? LABEL_ROW : 0)}" text-anchor="middle">${lb}</text>`;
  }

  // 圖裡的文字（見光與隱入時刻、山名）：放在圓點上方，碰到別的文字或圓點就挪到最近的空位，並用細線連回圓點
  const taken = [], hits = (q) => taken.some((o) => q[0] < o[1] && q[1] > o[0] && q[2] < o[3] && q[3] > o[2]);
  const keep = (px, py, r) => taken.push([px - r, px + r, py - r, py + r]);
  const tag = (px, py, r, text, color) => {
    const w = labelWidth(text, true), fit = (a) => clamp(a, L + 2, W - R - w), spots = [];
    for (let by = py - r; by >= T + 9; by -= 4) for (const s of [0, 8, 24, 40, 56]) for (const a of s ? [px + s - 6, px + 6 - s - w] : [px - w / 2]) spots.push([fit(a), by, py - r - by + s]);
    for (const a of [px + r, px - r - w]) spots.push([fit(a), Math.max(T + 9, py + 3), 30]); // 圓點貼著上緣（太陽很高）：改放旁邊
    spots.sort((p, q) => p[2] - q[2]);
    const [a, by] = spots.find(([a, by]) => !hits([a - 2, a + w + 2, by - 9, by + 2])) || spots[0];
    taken.push([a - 2, a + w + 2, by - 9, by + 2]);
    const near = clamp(px, a, a + w);
    return (py - r - by > 3 || Math.abs(near - px) > 6 ? `<line x1="${near.toFixed(1)}" x2="${px.toFixed(1)}" y1="${(by + (py > by + 3 ? 3 : 0)).toFixed(1)}" y2="${(py - r + 1).toFixed(1)}" stroke="${color}" stroke-width=".8" opacity=".7"/>` : '')
      + `<text class="axis place" x="${a.toFixed(1)}" y="${by.toFixed(1)}" style="fill:${color};font-weight:600">${esc(text)}</text>`;
  };

  // 繪製夏至、春秋分、冬至三條太陽軌跡弧線（只連接相鄰方位角差 < 35° 的點，避免跨 360° 邊界拉橫線；超出頂部由 skClip 裁切）
  const arcPath = (pts, filterFn = () => true) => {
    let d = '';
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!filterFn(p)) continue;
      const prev = i > 0 ? pts[i - 1] : null;
      const cmd = !prev || !filterFn(prev) || Math.abs(p.az - prev.az) > 35 ? 'M' : 'L';
      d += `${cmd}${x(p.az).toFixed(1)},${yRaw(p.alt).toFixed(1)} `;
    }
    return d.trim();
  };
  let sunPaths = '', sunMarkers = '';
  const suns = [];
  for (const [key, color, dash] of [['winter', '#5ec2e6', '3 3'], ['equinox', '#e9b44c', '4 3'], ['summer', '#ff9b73', '3 3']]) {
    const dLit = arcPath(solar[key].arc, (p) => p.lit);
    if (dLit) sunPaths += `<path d="${dLit}" fill="none" stroke="${color}" stroke-width="1.2" stroke-dasharray="${dash}" opacity="0.72"/>`;
  }
  const dTodayLit = arcPath(td.arc, (p) => p.lit);
  if (dTodayLit) sunPaths += `<path d="${dTodayLit}" fill="none" stroke="#ffd88a" stroke-width="2" opacity="0.95"/>`;
  if (td.firstLight) {
    const fx = x(td.firstLight.az), fy = y(td.firstLight.alt);
    suns.push([fx, fy, `☀↑${td.firstHm}`, '#ffd88a']);
    sunMarkers += `<circle cx="${fx.toFixed(1)}" cy="${fy.toFixed(1)}" r="4.8" fill="#e9b44c" stroke="#fff" stroke-width="1.4"/>`;
  }
  if (td.lastLight && Math.abs(td.lastLight.az - (td.firstLight?.az ?? 0)) > 20) {
    const lx = x(td.lastLight.az), ly = y(td.lastLight.alt);
    suns.push([lx, ly, `☀↓${td.lastHm}`, '#ffb39e']);
    sunMarkers += `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4.4" fill="#ff9b73" stroke="#fff" stroke-width="1.3"/>`;
  }
  let peakSvg = '';
  const usedX = [], tops = visPeaks.map((p) => [x(p.az), y(p.ang), p.name]);
  for (const [px, py] of suns) keep(px, py, 5);
  for (const [px, py] of tops) {
    keep(px, py, 2.8);
    peakSvg += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.8" fill="#f2c46d" stroke="#0b0d10" stroke-width="1"/>`;
  }
  for (const [px, py, text, color] of suns) sunMarkers += tag(px, py, 7, text, color);
  // 視線可見的百岳：山頭太密時只標名單前面的，其餘移動游標看
  for (const [px, py, name] of tops) {
    if (py <= T + 12 || usedX.some((ux) => Math.abs(ux - px) < 44)) continue;
    usedX.push(px);
    peakSvg += tag(px, py, 5, name, '#ffd88a');
  }

  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="360度真實山稜天際線與百岳指認圖">
    <defs>
      <clipPath id="skClip"><rect x="${L}" y="${T}" width="${W - L - R}" height="${base - T}"/></clipPath>
      <linearGradient id="skFar" x1="0" x2="0" y1="${T}" y2="${base}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#8ab4d8" stop-opacity="0.55"/><stop offset="1" stop-color="#1d2c3f" stop-opacity="0.85"/></linearGradient>
      <linearGradient id="skMid" x1="0" x2="0" y1="${T}" y2="${base}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#6b9678" stop-opacity="0.65"/><stop offset="1" stop-color="#17241e" stop-opacity="0.92"/></linearGradient>
      <linearGradient id="skNear" x1="0" x2="0" y1="${T}" y2="${base}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#b98e64" stop-opacity="0.72"/><stop offset="1" stop-color="#181512" stop-opacity="0.96"/></linearGradient>
    </defs>
    ${grid}
    <path d="${poly('far')}" fill="url(#skFar)"/>
    <path d="${poly('mid')}" fill="url(#skMid)"/>
    <path d="${poly('near')}" fill="url(#skNear)"/>
    <path d="M${crest}" fill="none" stroke="#ece8e1" stroke-width="1.3"/>
    <g clip-path="url(#skClip)">${sunPaths}</g>
    ${peakSvg}
    ${sunMarkers}
    <g id="pgHover" visibility="hidden">
      <line x1="0" x2="0" y1="${T}" y2="${base}" stroke="#e9b44c" stroke-width="1"/>
      <circle r="4" fill="#e9b44c" stroke="#0b0d10" stroke-width="1.5"/>
      <rect class="tip-bg" rx="5" height="20" width="160"/>
      <text class="tip"></text>
    </g>
    <rect id="pgHit" x="${L}" y="${T}" width="${W - L - R}" height="${base - T}" fill="transparent"/>
  </svg>`;

  const g = box.querySelector('#pgHover'), hit = box.querySelector('#pgHit');
  const showIdx = (i, user = true) => {
    const j = ((i % rays.length) + rays.length) % rays.length;
    const r = rays[j];
    const nearPeak = visPeaks.find((p) => Math.abs(p.az - r.az) <= 3.5);
    const dir = `方位 ${r.az}°（${compassWord(r.az)}）`;
    const [what, far] = nearPeak
      ? [`${nearPeak.name} ${fmtInt(nearPeak.h)} m`, `距 ${nearPeak.d.toFixed(1)} km`]
      : [`稜線仰角 ${r.maxAng >= 0 ? '+' : ''}${r.maxAng.toFixed(1)}°`, `距 ${r.maxDist.toFixed(1)} km · ${fmtInt(r.maxElev)} m`];
    const label = `${dir}· ${what}（${far}）`;
    placeTip(g, W, x(r.az), y(nearPeak ? nearPeak.ang : r.maxAng), () => T + 2, [[label], [dir, `${what}（${far}）`], [dir, what, far]]);

    map.getSource('skyline').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[lon, lat], r.maxCoord] } });
    map.getSource('cursor').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: r.maxCoord } });
    if (user) {
      profile.keyI = j;
      box.setAttribute('aria-valuenow', String(r.az));
      box.setAttribute('aria-valuetext', label);
      if (!map.isMoving()) map.setBearing(r.az);
    }
    return r;
  };
  const hide = () => { g.setAttribute('visibility', 'hidden'); map.getSource('skyline').setData(EMPTY); map.getSource('cursor').setData(EMPTY); };
  profile.showIdx = showIdx;
  profile.hideCursor = hide;
  box.tabIndex = 0;
  box.setAttribute('role', 'slider');
  box.setAttribute('aria-label', `360度環景方位：${sk.target.short || sk.target.name}`);
  box.setAttribute('aria-valuemin', '0');
  box.setAttribute('aria-valuemax', '357');
  box.setAttribute('aria-valuenow', '90');
  setProfileSummary(`360度環景稜線，觀測高度 ${fmtInt(hObs)} 公尺，視線內可見 ${visPeaks.length} 座百岳。今日破稜見光時窗 ${td.firstHm} 至 ${td.lastHm}，實際直照 ${td.directHours.toFixed(1)} 小時。`);
  bindCursor(hit, (ev) => {
    const rect = hit.getBoundingClientRect();
    const az = clamp(((ev.clientX - rect.left) / rect.width) * 360, 0, 359.9);
    showIdx(Math.floor(az / sk.stepAz));
  }, hide);
}

// ---------------------------------------------------------------- 落雨順流追蹤（Raindrop Hydrology Steepest-Descent Trace）
function startRainPicking() {
  stopOrbit();
  pauseTour();
  stopRide();
  profile.picking = false;
  profile.pts = [];
  profile.samples = null; // 圖區大小一變就會重畫，不清掉的話舊剖面會蓋掉提示
  rain.picking = true;
  openProfile();
  resetPathProfile();
  $('tProfile').setAttribute('aria-pressed', 'false');
  $('tRain').setAttribute('aria-pressed', 'true');
  document.body.classList.add('map-cursor-pick');
  $('profileTitle').textContent = '落雨順流追蹤';
  $('profileStats').textContent = '在地圖任意山坡點一下，追蹤雨水順地形流向大海的路徑';
  setProfileNote('');
  setProfileMessage('<div class="busy">點選台灣任一山嶺或坡面，系統將依 Terrarium 實測地形梯度追蹤水流匯入溪谷至出海口的 3D 水路。</div>');
}

async function traceRaindrop(startLngLat) {
  const token = ++rain.token;
  rain.picking = false;
  $('tRain').setAttribute('aria-pressed', 'false');
  document.body.classList.remove('map-cursor-pick');
  const p0 = [startLngLat.lng ?? startLngLat[0], startLngLat.lat ?? startLngLat[1]];
  profile.samples = null;
  openProfile();
  $('profileTitle').textContent = '落雨順流追蹤';
  $('profileStats').textContent = '解算地形梯度與集水區順流路徑中…';
  setProfileMessage('<div class="busy">沿實測 DEM 梯度追蹤順流水路中…</div>');

  try {
    const e0 = await elevationAt(p0[0], p0[1], 11);
    if (token !== rain.token) return;
    if (e0 <= 0.5) {
      toast('此處已是海平面，請點選山坡或陸地');
      startRainPicking();
      return;
    }
    const divideLon = 121.02;
    const seaDir = p0[0] >= divideLon ? 95 : 265;
    const path = [{ p: p0, d: 0, e: e0 }];
    let cur = p0, curE = e0, cumD = 0, prevAz = seaDir;
    const dirs = Array.from({ length: 16 }, (_, i) => i * 22.5);

    for (let step = 0; step < 220; step++) {
      // 先看 0.38 km 鄰域；若遇平緩河谷或水庫微凹坑，擴大半徑至 1.1 km／2.4 km 尋找下游出口
      let nextP = null, nextE = curE, stepKm = 0.38, bestAz = prevAz;
      for (const rad of [0.38, 0.95, 2.1]) {
        const candidates = dirs.map((az) => ({ az, c: offsetKm(cur, az, rad) }));
        const elevs = await Promise.all(candidates.map((x) => elevationAt(x.c[0], x.c[1], 10)));
        if (token !== rain.token) return;
        let bestScore = Infinity;
        for (let i = 0; i < candidates.length; i++) {
          const e = elevs[i], az = candidates[i].az;
          const turn = Math.abs((((az - prevAz) % 360) + 540) % 360 - 180);
          if (turn > 135 && rad < 1.5) continue;
          // 優先往低處流，並微幅偏好延續下游流向與朝海岸方向
          const score = e + turn * 0.015;
          if (e < curE - 0.2 && score < bestScore) {
            bestScore = score; nextP = candidates[i].c; nextE = e; stepKm = rad; bestAz = az;
          }
        }
        if (nextP) break;
      }
      if (!nextP) {
        // 平原緩坡強制朝向近海方向推進
        const c = offsetKm(cur, seaDir, 0.85);
        const e = await elevationAt(c[0], c[1], 10);
        if (token !== rain.token) return;
        nextP = c; nextE = Math.min(curE, e); stepKm = 0.85; bestAz = seaDir;
      }
      cumD += stepKm;
      curE = Math.min(curE, Math.max(0, nextE));
      cur = nextP;
      prevAz = bestAz;
      path.push({ p: cur, d: cumD, e: curE });
      if (nextE <= 0.5) break;
    }

    rain.samples = path;
    const coords = path.map((s) => s.p);
    const endP = path[path.length - 1];
    const reachedSea = endP.e <= 2;
    map.getSource('rain').setData({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} },
        { type: 'Feature', geometry: { type: 'Point', coordinates: p0 }, properties: { color: '#ffd88a' } },
        { type: 'Feature', geometry: { type: 'Point', coordinates: endP.p }, properties: { color: '#5ec2e6' } },
      ],
    });
    const dropM = Math.max(0, e0 - endP.e);
    const avgSlope = cumD > 0 ? ((dropM / (cumD * 1000)) * 100).toFixed(1) : '0.0';
    showPathProfile(path, {
      title: '落雨順流縱剖面',
      a: `落雨點 ${fmtInt(e0)}m`,
      b: reachedSea ? '出海口 0m' : `下游 ${fmtInt(endP.e)}m`,
      stats: `流路長 <b>${cumD.toFixed(1)}</b> km · 總落差 <b>${fmtInt(dropM)}</b> m · 平均坡降 <b>${avgSlope}%</b> · 終點 <b>${reachedSea ? '注入海洋' : `海拔 ${fmtInt(endP.e)} m`}</b>`,
      note: `落雨點（${p0[1].toFixed(3)}°N, ${p0[0].toFixed(3)}°E，海拔 ${fmtInt(e0)} m）順地形最陡梯度流經 ${cumD.toFixed(1)} km 匯入${p0[0] >= divideLon ? '太平洋／東海岸' : '台灣海峽／西海岸'}。`,
      actionLabel: '沿水路飛覽',
      onAction: () => {
        useTravel().then((t) => t.startCustomRide({ path, title: `落雨順流飛覽（落差 ${fmtInt(dropM)} m）`, kmps: Math.max(0.25, cumD / 32), zoom: 12.6, look: 1.0 }), rideLoadFailed);
      },
    });
  } catch (err) {
    console.warn('[rain]', err);
    toast('落雨追蹤讀取地形失敗，請稍後再試');
  }
}

// ---------------------------------------------------------------- 個人 GPX 軌跡拖曳／選檔匯入與 3D 飛覽室
const DEMO_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="台灣 3D 地景" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>能高安東軍縱走（示範 GPX 軌跡）</name></metadata>
  <wpt lat="24.0472" lon="121.2165"><ele>2050</ele><name>屯原登山口</name></wpt>
  <wpt lat="24.0428" lon="121.2862"><ele>2860</ele><name>天池山莊</name></wpt>
  <wpt lat="23.9925" lon="121.2600"><ele>3262</ele><name>能高山主峰</name></wpt>
  <wpt lat="23.9567" lon="121.2775"><ele>3349</ele><name>能高山南峰</name></wpt>
  <wpt lat="23.9080" lon="121.2738"><ele>3110</ele><name>白石山</name></wpt>
  <wpt lat="23.8722" lon="121.2647"><ele>3068</ele><name>安東軍山</name></wpt>
  <trk><name>能高安東軍縱走</name><trkseg>
    <trkpt lat="24.0472" lon="121.2165"><ele>2050</ele></trkpt>
    <trkpt lat="24.0479" lon="121.2420"><ele>2360</ele></trkpt>
    <trkpt lat="24.0455" lon="121.2685"><ele>2610</ele></trkpt>
    <trkpt lat="24.0428" lon="121.2862"><ele>2860</ele></trkpt>
    <trkpt lat="24.0315" lon="121.2850"><ele>2880</ele></trkpt>
    <trkpt lat="24.0120" lon="121.2725"><ele>3010</ele></trkpt>
    <trkpt lat="23.9925" lon="121.2600"><ele>3262</ele></trkpt>
    <trkpt lat="23.9740" lon="121.2690"><ele>3150</ele></trkpt>
    <trkpt lat="23.9567" lon="121.2775"><ele>3349</ele></trkpt>
    <trkpt lat="23.9410" lon="121.2795"><ele>2960</ele></trkpt>
    <trkpt lat="23.9278" lon="121.2762"><ele>3060</ele></trkpt>
    <trkpt lat="23.9185" lon="121.2750"><ele>2770</ele></trkpt>
    <trkpt lat="23.9080" lon="121.2738"><ele>3110</ele></trkpt>
    <trkpt lat="23.8965" lon="121.2712"><ele>2790</ele></trkpt>
    <trkpt lat="23.8840" lon="121.2680"><ele>2840</ele></trkpt>
    <trkpt lat="23.8722" lon="121.2647"><ele>3068</ele></trkpt>
  </trkseg></trk>
</gpx>`;

async function importGpxText(xmlText, fallbackName = '自訂 GPX 軌跡') {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) { toast('GPX 檔案格式無法解析'); return; }
  const name = doc.querySelector('trk > name, rte > name, metadata > name')?.textContent?.trim() || fallbackName.replace(/\.gpx$/i, '');
  const rawNodes = [...doc.querySelectorAll('trkpt, rtept')];
  const wptNodes = [...doc.querySelectorAll('wpt')];
  const nodes = rawNodes.length >= 2 ? rawNodes : wptNodes;
  if (nodes.length < 2) { toast('GPX 檔內找不到足夠的軌跡座標點'); return; }

  const rawPts = [];
  for (const n of nodes) {
    const lat = parseFloat(n.getAttribute('lat')), lon = parseFloat(n.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleText = n.querySelector('ele')?.textContent;
    const ele = eleText != null ? parseFloat(eleText) : NaN;
    rawPts.push({ p: [lon, lat], e: Number.isFinite(ele) ? ele : null });
  }
  if (rawPts.length < 2) { toast('GPX 座標無效'); return; }

  // 細化長線段並補齊缺失的地形高程
  const dense = [rawPts[0]];
  for (let i = 1; i < rawPts.length; i++) {
    const a = rawPts[i - 1], b = rawPts[i];
    const segKm = distanceKm(a.p, b.p);
    const steps = clamp(Math.ceil(segKm / 0.25), 1, 16);
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      dense.push({
        p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t],
        e: a.e != null && b.e != null ? a.e + (b.e - a.e) * t : null,
      });
    }
  }
  const needDem = dense.some((x) => x.e == null);
  if (needDem) {
    const sampled = await Promise.all(dense.map((x) => (x.e != null ? Promise.resolve(x.e) : elevationAt(x.p[0], x.p[1], 11))));
    sampled.forEach((v, i) => { dense[i].e = v; });
  }

  let cumD = 0, up = 0, down = 0, ref = dense[0].e, minE = Infinity, maxE = -Infinity, maxGrade = 0;
  const path = [];
  const segFeats = [];
  for (let i = 0; i < dense.length; i++) {
    if (i > 0) {
      const ds = distanceKm(dense[i - 1].p, dense[i].p);
      cumD += ds;
      const de = dense[i].e - dense[i - 1].e;
      const g = ds > 0.02 ? (Math.abs(de) / (ds * 1000)) * 100 : 0;
      if (g > maxGrade) maxGrade = g;
      segFeats.push({
        type: 'Feature',
        properties: { g: Math.round(g * 10) / 10 },
        geometry: { type: 'LineString', coordinates: [dense[i - 1].p, dense[i].p] },
      });
    }
    const v = dense[i].e;
    if (v < minE) minE = v;
    if (v > maxE) maxE = v;
    if (v - ref >= 3) { up += v - ref; ref = v; } else if (ref - v >= 3) { down += ref - v; ref = v; }
    path.push({ p: dense[i].p, d: cumD, e: v });
  }

  const wpts = wptNodes.map((w) => ({
    name: w.querySelector('name')?.textContent?.trim() || '航點',
    p: [parseFloat(w.getAttribute('lon')), parseFloat(w.getAttribute('lat'))],
  })).filter((w) => Number.isFinite(w.p[0]) && Number.isFinite(w.p[1]));
  if (!wpts.length) {
    wpts.push({ name: 'GPX 起點', p: path[0].p }, { name: 'GPX 終點', p: path.at(-1).p });
  }

  await mapReady;
  stopTour();
  stopOrbit();
  stopRide();
  clearSpot();
  clearTravelSel();
  map.getSource('gpx').setData({ type: 'FeatureCollection', features: segFeats });
  map.getSource('gpx-wpts').setData({
    type: 'FeatureCollection',
    features: wpts.map((w) => ({ type: 'Feature', properties: { name: w.name }, geometry: { type: 'Point', coordinates: w.p } })),
  });

  // 顯示介紹卡與高度剖面，並綁定一鍵 3D 沿線飛覽
  cardEl.style.setProperty('--c', '#e9b44c');
  $('cardTag').textContent = 'GPX 3D 軌跡';
  $('cardIndex').textContent = `${dense.length} 取樣點 · ${wpts.length} 航點`;
  $('cardTitle').textContent = name;
  $('cardBadge').textContent = '3D 地形貼合 · 坡度著色 · 第一人稱沿線飛覽';
  $('cardElevLabel').textContent = '總距離';
  $('cardElev').textContent = `${cumD.toFixed(1)} km`;
  $('cardCoordLabel').textContent = '累積爬升';
  $('cardCoord').textContent = `↑ ${fmtInt(up)} m`;
  $('cardMetric').textContent = `累積下降 ↓ ${fmtInt(down)} m · 海拔範圍 ${fmtInt(minE)}–${fmtInt(maxE)} m · 最大坡度 ${maxGrade.toFixed(1)}%`;
  $('cardDesc').textContent = `已匯入「${name}」並貼合 3D 地形。路線依坡度陡峭度著色（平緩綠 → 琥珀 → 陡坡珊瑚紅）。點擊「飛覽」可啟動第一人稱鏡頭沿此 GPX 軌跡自動飛行。`;
  $('cardSun').hidden = true;
  $('cardHorizon').hidden = true;
  $('cardContext').innerHTML = renderPathGradeHtml(path, up, maxE);
  $('cardContext').hidden = false;
  $('cardProfileLabel').textContent = '軌跡剖面';
  $('cardOrbit').hidden = true;
  $('cardSkyline').hidden = true;
  $('cardView').hidden = true;
  $('cardGpx').hidden = true;
  $('cardRide').hidden = false;
  cardEl.hidden = false;
  document.body.classList.add('card-open');
  announceCard();

  const startGpxFly = () => {
    if (isMobile()) setSheet(false);
    useTravel().then((t) => t.startCustomRide({ path, title: `GPX 飛覽 · ${name}`, kmps: clamp(cumD / 36, 0.08, 0.6), zoom: 13.8, look: clamp(cumD * 0.04, 0.2, 1.0) }), rideLoadFailed);
  };
  travel.customRide = startGpxFly;

  showPathProfile(path, {
    title: `GPX · ${name}`,
    floor: true,
    a: wpts[0]?.name || '起點',
    b: wpts.at(-1)?.name || '終點',
    stats: `全長 <b>${cumD.toFixed(1)}</b> km · 爬升 <b>${fmtInt(up)}</b> m · 下降 <b>${fmtInt(down)}</b> m · 海拔 <b>${fmtInt(minE)}–${fmtInt(maxE)}</b> m`,
    actionLabel: '飛覽軌跡',
    onAction: startGpxFly,
    onPick: (d) => { if (ride.on && ride.mode === 'custom') useTravel().then((t) => t.rideSeek?.(d)); },
    ride: 'custom',
  });

  useTravel().then((t) => t.fitCoords(path.map((x) => x.p), { maxZoom: 13.5, pitch: 58 }));
  toast(`已匯入 GPX：${name}（${cumD.toFixed(1)} km）`);
}

// ---------------------------------------------------------------- 地震目錄與板塊
// T：顯示到哪個時間（小數年）；Infinity 代表「到現在」。播放時逐格推進，約 80 ms 更新一次圖資。
const quake = { on: false, plates: false, list: null, loading: null, snapshot: '', live: 'pending', T: Infinity, minMag: 4, playing: false, raf: 0, pushAt: 0, drawAt: 0 };
// 即時補抓的 GeoJSON 摘要沒有深度誤差，只能以 ComCat 慣用的定值深度判斷
const FIXED_DEPTHS = [10, 33, 35];
const yearOf = (ms) => 1970 + ms / 31556952000;
const PLATE_LAYERS = ['plates-rift', 'plates-line', 'plates-arrow', 'plates-name'];
const taipeiFmt = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function quakeTime(ms) {
  const p = Object.fromEntries(taipeiFmt.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

function loadCatalog() {
  if (quake.loading) return quake.loading;
  quake.loading = (async () => {
    const res = await fetch(CATALOG_URL, { signal: withTimeout(null, 20000) });
    if (!res.ok) throw new Error(`catalog ${res.status}`);
    const j = await res.json();
    const fixed = new Set(j.fixed);
    quake.list = j.time.map((t, i) => ({ i, lon: j.lon[i], lat: j.lat[i], d: j.depth[i], fx: fixed.has(i), m: j.mag[i], t: t * 60000, y: yearOf(t * 60000), id: j.id[i] }));
    quake.snapshot = j.retrieved;
    map.getSource('plates').setData({ type: 'FeatureCollection', features: j.plates.features });
    fetchLiveQuakes();
    return quake.list;
  })();
  quake.loading.catch(() => { quake.loading = null; });
  return quake.loading;
}

// 快照之後的地震向 USGS 即時補抓；失敗就沿用快照，不阻擋圖層
async function fetchLiveQuakes() {
  const since = quake.list.at(-1).t + 1000;
  try {
    const res = await fetch(`${USGS_QUERY}&starttime=${new Date(since).toISOString().slice(0, 19)}`, { signal: withTimeout(null, 10000) });
    if (!res.ok) throw new Error(`USGS ${res.status}`);
    const gj = await res.json();
    const seen = new Set(quake.list.map((q) => q.id));
    const add = gj.features
      .filter((f) => !seen.has(f.id) && f.properties.type === 'earthquake' && Number.isFinite(f.properties.mag) && f.properties.time >= since)
      .map((f) => ({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], d: Math.round(f.geometry.coordinates[2] * 10) / 10, m: Math.round(f.properties.mag * 10) / 10, t: f.properties.time, id: f.id }))
      .sort((a, b) => a.t - b.t);
    for (const q of add) quake.list.push({ ...q, i: quake.list.length, y: yearOf(q.t), fx: FIXED_DEPTHS.includes(q.d) });
    quake.live = add.length;
  } catch (err) {
    console.warn('[quakes] 即時補抓失敗', err);
    quake.live = 'failed';
  }
  syncTimeRange();
  if (quake.on) pushCatalog();
  updateQuakeHint();
}

function syncTimeRange() {
  const max = Math.ceil(yearOf(Date.now()) * 100) / 100;
  $('qTime').max = max;
  if (!Number.isFinite(quake.T)) $('qTime').value = max;
}

// 依時間與規模篩選：list 依時間排序，超過 T 就停
function visibleQuakes() {
  const ty = Number.isFinite(quake.T) ? quake.T : yearOf(Date.now());
  const out = [];
  for (const q of quake.list || []) {
    if (q.y > ty) break;
    if (q.m >= quake.minMag) out.push(q);
  }
  return { out, ty };
}

function pushCatalog() {
  if (!quake.list) return;
  const { out, ty } = visibleQuakes();
  map.getSource('catalog').setData({
    type: 'FeatureCollection',
    features: out.map((q) => ({ type: 'Feature', id: q.i, geometry: { type: 'Point', coordinates: [q.lon, q.lat] }, properties: { i: q.i, d: q.d, m: q.m, age: ty - q.y } })),
  });
  const y = Math.floor(ty), mo = Math.min(12, Math.floor((ty - y) * 12) + 1);
  $('qOut').textContent = Number.isFinite(quake.T) ? `${y} 年 ${mo} 月 · ${fmtInt(out.length)} 筆` : `${fmtInt(out.length)} 筆`;
  $('qTime').setAttribute('aria-valuetext', Number.isFinite(quake.T) ? `${y} 年 ${mo} 月` : '到現在');
  // 播放中剖面每 250 ms 才重畫一次（上千個 SVG 圓點），停下時補畫
  const now = performance.now();
  if (profile.samples && !profileEl.hidden && (!quake.playing || now - quake.drawAt > 250)) {
    quake.drawAt = now;
    drawProfile();
  }
}

function updateQuakeHint(msg) {
  if (msg) { $('qHint').textContent = msg; return; }
  if (!quake.list) return;
  const live = quake.live === 'pending' ? '，正在向 USGS 檢查最新地震'
    : quake.live === 'failed' ? '，目前連不上 USGS，未補上之後的地震'
    : quake.live > 0 ? `，另即時補上 ${quake.live} 筆` : '，已是最新';
  $('qHint').textContent = `USGS 地震目錄 ${fmtInt(quake.list.length)} 筆（${quake.snapshot} 快照${live}）。顏色是震源深度，圓的大小是規模。早年測站較少，小地震紀錄偏少；約三成地震的深度是定位時固定的 10、33 或 35 km，並非實測。`;
  const last = quake.list.at(-1);
  const btn = $('qLatest');
  btn.hidden = false;
  btn.textContent = `最新一筆：${quakeTime(last.t)}　M${last.m.toFixed(1)}　深 ${fmtInt(last.d)} km →`;
}

async function setCatalog(on) {
  quake.on = on;
  $('qCatalog').checked = on;
  $('quakeBody').hidden = !on;
  if (!on) {
    stopQuakes();
    map.setLayoutProperty('catalog-dot', 'visibility', 'none');
    quakePopup?.remove();
    $('qOut').textContent = '';
    // 剖面留著當地形剖面，但震源說明與 #section 已不適用
    if (profile.section) clearSection();
    syncProfileDepth();
    drawProfile();
    return;
  }
  if (!quake.list) updateQuakeHint('載入地震目錄中…');
  try {
    await loadCatalog();
  } catch (err) {
    console.warn('[quakes]', err);
    if (quake.on) { toast('地震目錄載入失敗，請稍後再試'); setCatalog(false); }
    return;
  }
  if (!quake.on) return; // 載入期間已關掉
  syncTimeRange();
  map.setLayoutProperty('catalog-dot', 'visibility', 'visible');
  pushCatalog();
  updateQuakeHint();
  syncProfileDepth();
  drawProfile();
}

async function setPlates(on) {
  quake.plates = on;
  $('qPlates').checked = on;
  if (on) {
    try { await loadCatalog(); } catch (err) {
      console.warn('[plates]', err);
      if (quake.plates) { toast('板塊資料載入失敗，請稍後再試'); setPlates(false); }
      return;
    }
    if (!quake.plates) return;
  }
  for (const id of PLATE_LAYERS) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
}

function setQuakePlayIcon() {
  $('qPlay').querySelector('use').setAttribute('href', quake.playing ? '#i-pause' : '#i-play');
  $('qPlay').setAttribute('aria-label', quake.playing ? '暫停播放' : '播放：逐年看地震出現');
}

// 約 40 秒播完 1973 年至今；新地震閃一圈（減少動態時不閃）
function playQuakes() {
  if (!quake.list) return;
  const end = yearOf(Date.now());
  if (!Number.isFinite(quake.T) || quake.T >= end - 0.05) quake.T = CATALOG_Y0;
  quake.playing = true;
  setQuakePlayIcon();
  map.setLayoutProperty('catalog-flash', 'visibility', reduceMQ.matches ? 'none' : 'visible');
  const rate = (end - CATALOG_Y0) / 40000;
  let last = performance.now();
  const tick = (now) => {
    if (!quake.playing) return;
    quake.T += clamp(now - last, 0, 100) * rate;
    last = now;
    if (quake.T >= end) {
      quake.T = Infinity;
      stopQuakes();
      syncTimeRange();
      pushCatalog();
      return;
    }
    $('qTime').value = quake.T;
    if (now - quake.pushAt > 80) { quake.pushAt = now; pushCatalog(); }
    quake.raf = requestAnimationFrame(tick);
  };
  quake.raf = requestAnimationFrame(tick);
}

function stopQuakes() {
  if (!quake.playing) return;
  quake.playing = false;
  cancelAnimationFrame(quake.raf);
  map.setLayoutProperty('catalog-flash', 'visibility', 'none');
  setQuakePlayIcon();
  if (profile.samples && !profileEl.hidden) drawProfile();
}

let quakePopup = null;
function showQuakePopup(q) {
  quakePopup?.remove();
  quakePopup = new maplibregl.Popup({ closeButton: false, offset: 10, maxWidth: '260px' })
    .setLngLat([q.lon, q.lat])
    .setHTML(`<b>M${q.m.toFixed(1)}</b> · 震源深 ${fmtInt(q.d)} km${q.fx ? '（定值，實際深度不確定）' : ''}<br>${quakeTime(q.t)}（台灣時間）<br><a href="https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(q.id)}" target="_blank" rel="noopener">USGS 事件頁</a> · <button class="pop-link" type="button" data-tsu>海嘯走時</button>`)
    .addTo(map);
  quakePopup.getElement().querySelector('[data-tsu]').addEventListener('click', () => {
    quakePopup?.remove();
    openTsunami((m) => m.runQuake({ ...q, when: quakeTime(q.t) }));
  });
}

function flyToLatestQuake() {
  const q = quake.list?.at(-1);
  if (!q) return;
  if (isMobile()) setSheet(false);
  stopTour(); stopOrbit(); stopRide();
  quake.T = Infinity;
  syncTimeRange();
  pushCatalog();
  map.flyTo({ center: [q.lon, q.lat], zoom: 8.2, pitch: 50, padding: viewPadding(), speed: 1.1 });
  // 減少動態時 flyTo 立即完成，moveend 早於監聽
  if (map.isMoving()) map.once('moveend', () => showQuakePopup(q));
  else showQuakePopup(q);
}

// ---------------------------------------------------------------- 旅遊專項（程式在 travel.js，第一次用到時才載入）
// 狀態物件留在這裡：模組載入前，導覽、搜尋、鍵盤與播放器也要判斷有沒有選取、是否正在騎乘。
// req：每次選取遞增；網址或搜尋觸發的延遲選取若期間已有新選取就放棄
const travel = { mode: 'bike', data: {}, loading: {}, sel: null, req: 0, dir: 'ccw', days: 9, plan: null, poi: new Set(['station']), hikeDif: 'all', hikeQ: '', hikeList: [], peakFilter: 'all', peakList: [], done: new Set() };
const ride = { on: false, playing: false, mode: null, path: null, pos: 0, end: 0, speedIdx: 0, kmps: 0.5, zoom: 13, pitch: 62, look: 1, raf: 0, last: 0, upd: 0, bearing: null, segs: [], jump: false };

// 字串放進 innerHTML 或 SVG 屬性前跳脫（地名、站名來自外部資料）
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function pathIndex(P, d) {
  let lo = 0, hi = P.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (P[mid].d < d) lo = mid + 1; else hi = mid; }
  return lo;
}

// 載入旅遊模組（只載一次；失敗時下次再試）。模組用到的共用名稱一次傳入。
// 瀏覽器會記住同一網址的模組載入失敗、不再重新請求，所以重試時換一個網址。
let T = null, travelImport = null, travelTries = 0;
// 模組下載期間按到的旅遊分頁按鈕（方向、全線剖面、GPX 等），載入後重放；滑桿、勾選與篩選字由模組載入時讀畫面上的值
const travelEarlyClicks = [];
function useTravel() {
  if (!travelImport) {
    travelTries++;
    travelImport = import(`./travel.js?v=2.43.7${travelTries > 1 ? `&retry=${travelTries}` : ''}`).then((m) => {
      m.init({ maplibregl, map, $, travel, ride, profile, beacon, cardEl, esc, pathIndex, clamp, fmtInt, isMobile, withTimeout,
        mapReady, viewPadding, relayout, distanceKm, bearingTo, compassWord, nextSunrise, computeHorizonSunrise, alpinePhysics, renderAlpineAtmoHtml, renderPathGradeHtml, renderCardNow, clearSpot, closeCard, setPlayIcon, stopTour, stopOrbit,
        stopQuakes, closeProfile, profileForSpot, showPathProfile, setSheet, toast, announceCard, announce, GRADE_STOPS, DIF_COLORS, EMPTY });
      T = m;
      for (const b of travelEarlyClicks.splice(0)) b.click();
      return m;
    });
    travelImport.catch(() => { travelImport = null; travelEarlyClicks.length = 0; });
  }
  return travelImport;
}
// 落雨、GPX、集水區的飛覽要先載入旅遊模組；載入失敗時提示，再按一次就換網址重試
const rideLoadFailed = (err) => { console.warn('[travel]', err); toast('飛覽載入失敗，請稍後再試'); };

// ---------------------------------------------------------------- 此刻天氣（程式在 即時天氣.js，第一次開介紹卡或天氣圖層時才載入）
let WX = null, wxImport = null, wxTries = 0;
function useWeather() {
  if (!wxImport) {
    wxTries++;
    wxImport = import(`./即時天氣.js?v=2.43.7${wxTries > 1 ? `&retry=${wxTries}` : ''}`).then(async (m) => {
      await mapReady;
      m.init({ maplibregl, map, $, esc, fmtInt, isMobile, distanceKm, compassWord, elevationAt, demTile, sunPosition, nextSunrise, nextSunset, dawnLight, duskLight, ridgeSite, SPOTS, FEATURED, relayout: settleLayout, viewPadding, selectSpot: (id) => { stopTour(); selectSpot(byId.get(id)); }, driveTimes,
        trip: { has: (id) => savedStops.includes(id), count: () => savedStops.length, open: openMine, toggle: toggleStop, ownStart, drawn: planDrawn } });
      WX = m;
      return m;
    });
    wxImport.catch(() => { wxImport = null; });
  }
  return wxImport;
}

// mode：temp、radar、rain、wind、days（預報）、dawn（日出）、dusk（日落）、star（觀星）、sea（海況）、go（去哪），其他值為關閉
let wxWant = null;
function setWeather(mode) {
  wxWant = mode || null;
  if (!mode && !WX) return;
  if (mode && isMobile()) setSheet(false);
  $('tWeather').setAttribute('aria-pressed', String(!!mode));
  useWeather().then((m) => m.setMode(wxWant), (err) => {
    console.warn('[weather]', err);
    $('tWeather').setAttribute('aria-pressed', 'false');
    toast('天氣圖層載入失敗，請稍後再試');
  });
}

// 介紹卡的此刻天氣與一週預報。at 為 [經度, 緯度, 海拔, 所在地]；路線類卡片沒有單一地點，不顯示
let nowToken = 0;
function renderCardNow(at) {
  const el = $('cardNow'), token = ++nowToken;
  el.hidden = !at;
  $('cardWeek').hidden = true;
  $('cardDawn').hidden = $('cardDusk').hidden = $('cardStar').hidden = $('cardSea').hidden = true;
  if (!at) return;
  el.textContent = '此刻天氣讀取中…';
  useWeather().then((m) => m.cardWeather(...at)).then((html) => { if (token === nowToken) el.innerHTML = html; }, (err) => {
    console.warn('[weather]', err);
    if (token === nowToken) el.textContent = '此刻天氣暫時讀不到。';
  });
  // 展開狀態留著：逐座看百岳時不必每張都再點開
  useWeather().then((m) => m.cardForecast(...at)).then((f) => {
    if (token !== nowToken || !f) return;
    $('cardWeekSum').innerHTML = f.summary;
    $('cardWeekBody').innerHTML = f.body;
    $('cardWeek').hidden = false;
  }, (err) => {
    console.warn('[weather]', err);
    if (token !== nowToken) return;
    $('cardWeekSum').textContent = '一週預報暫時讀不到';
    $('cardWeekBody').replaceChildren();
    $('cardWeek').hidden = false;
  });
  // 日出、日落、觀星、海況依序排；圖上開著的那一種排最前面，手機的卡片不必往下捲就看得到
  const lines = [['dawn', 'cardDawn'], ['dusk', 'cardDusk'], ['star', 'cardStar'], ['sea', 'cardSea']], first = WX?.mode();
  $('cardDesc').before(...[...lines].sort((a, b) => (b[0] === first) - (a[0] === first)).map(([, id]) => $(id)));
  for (const [side, id] of lines) {
    useWeather().then((m) => m.cardSunTime(side, ...at)).then((html) => {
      if (token !== nowToken || !html) return;
      $(id).innerHTML = html;
      $(id).hidden = false;
    }, (err) => console.warn('[weather]', err));
  }
}

// ---------------------------------------------------------------- 海嘯走時模擬（程式在 tsunami.js，第一次用到時才載入）
let W = null, tsuImport = null, tsuTries = 0;
function useTsunami() {
  if (!tsuImport) {
    tsuTries++;
    tsuImport = import(`./tsunami.js?v=2.13.0${tsuTries > 1 ? `&retry=${tsuTries}` : ''}`).then((m) => {
      m.init({ map, $, esc, fmtInt, clamp, demTile, openProfile: openToolPanel, setProfileMessage, setProfileNote, setProfileSummary,
        prep: prepPanelTool, toast, announce, isMobile, setSheet, stopTour, stopOrbit, stopRide, stopQuakes, viewPadding, tsu, reduceMQ, EMPTY });
      W = m;
      return m;
    });
    tsuImport.catch(() => { tsuImport = null; });
  }
  return tsuImport;
}

// 海嘯模擬、可視範圍、日照時數地圖與集水區借用剖面面板：先收掉直線剖面、震源剖面、落雨與這幾個工具，視窗縮放時才不會重畫舊剖面
function prepPanelTool() {
  profile.picking = false;
  profile.pts = [];
  profile.samples = null;
  profile.token++;
  rain.picking = false;
  rain.token++;
  clearSection();
  resetPathProfile();
  $('tProfile').setAttribute('aria-pressed', 'false');
  $('tRain').setAttribute('aria-pressed', 'false');
  map.getSource('profile').setData(EMPTY);
  map.getSource('cursor').setData(EMPTY);
  syncProfileDepth();
}

// 傳給借用面板工具的 openProfile：面板被工具占用時「地形剖面」鈕不算按下（同落雨順流），按它就改開直線剖面
function openToolPanel() {
  openProfile(true);
  $('tProfile').setAttribute('aria-pressed', 'false');
}

function clearTsunami() {
  W?.clear();
  tsu.picking = false;
  tsu.on = false;
  $('tWave')?.setAttribute('aria-pressed', 'false');
}

// 下載模組期間改開別的工具、關面板或再按一次，按鈕會被 clearPanelTools／closeProfile 設回未按下；模組到了就不再接手（可視範圍、集水區同）
function openTsunami(fn) {
  $('tWave').setAttribute('aria-pressed', 'true');
  return useTsunami().then((m) => { if ($('tWave').getAttribute('aria-pressed') === 'true') return fn(m); }, (err) => {
    console.warn('[tsunami]', err);
    $('tWave').setAttribute('aria-pressed', String(tsu.on));
    toast('海嘯走時模擬載入失敗，請稍後再試');
  });
}

// ---------------------------------------------------------------- 可視範圍（程式在 viewshed.js，第一次用到時才載入）
let V = null, vsImport = null, vsTries = 0;
// 百岳清單在旅遊模組的資料裡；環景稜線也是這樣借用
const loadPeaks = () => (travel.data.peaks ? Promise.resolve(travel.data.peaks) : useTravel().then((t) => t.loadTravel('peaks')));
function useViewshed() {
  if (!vsImport) {
    vsTries++;
    vsImport = import(`./viewshed.js?v=2.13.0${vsTries > 1 ? `&retry=${vsTries}` : ''}`).then((m) => {
      m.init({ map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, elevationAt, openProfile: openToolPanel, setProfileMessage, setProfileNote, setProfileSummary,
        prep: prepPanelTool, toast, announce, isMobile, setSheet, stopTour, stopOrbit, stopRide, viewPadding, vs, reduceMQ, EMPTY, compassWord, distanceKm, bearingTo, loadPeaks, SPOTS });
      V = m;
      return m;
    });
    vsImport.catch(() => { vsImport = null; });
  }
  return vsImport;
}

function clearViewshed() {
  V?.clear();
  vs.picking = false;
  vs.on = false;
  $('tView')?.setAttribute('aria-pressed', 'false');
}

function openViewshed(fn) {
  $('tView').setAttribute('aria-pressed', 'true');
  return useViewshed().then((m) => { if ($('tView').getAttribute('aria-pressed') === 'true') return fn(m); }, (err) => {
    console.warn('[viewshed]', err);
    $('tView').setAttribute('aria-pressed', String(vs.on));
    toast('可視範圍載入失敗，請稍後再試');
  });
}

// ---------------------------------------------------------------- 山影與日照時數（程式在 sunshade.js，第一次用到時才載入）
let SM = null, smImport = null, smTries = 0;
// 日照時數地圖的日期鈕沿用「日照時間」的季節鈕：按一下同一顆按鈕，太陽光源、季節狀態與地圖一起更新
const setSeason = (k) => document.querySelector(`#seasonSeg [data-season="${k}"]`)?.click();
function useSunshade() {
  if (!smImport) {
    smTries++;
    smImport = import(`./sunshade.js?v=2.13.0${smTries > 1 ? `&retry=${smTries}` : ''}`).then((m) => {
      m.init({ map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, sunPosition, sunDate, state, SEASONS, setSeason,
        openProfile: openToolPanel, closeProfile, setProfileMessage, setProfileNote, setProfileSummary, prep: prepPanelTool, toast, announce, isMobile, setSheet,
        stopTour, stopOrbit, stopRide, viewPadding, sm, reduceMQ, compassWord, EMPTY });
      SM = m;
      return m;
    });
    smImport.catch(() => { smImport = null; });
  }
  return smImport;
}

function clearSunMap() {
  SM?.clear();
  sm.on = false;
}

function openSunMap(fn) {
  return useSunshade().then(fn, (err) => {
    console.warn('[sunshade]', err);
    toast('日照時數地圖載入失敗，請稍後再試');
  });
}

// ---------------------------------------------------------------- 集水區與洪峰流量（程式在 catchment.js，第一次用到時才載入）
let BS = null, bsImport = null, bsTries = 0;
function useBasin() {
  if (!bsImport) {
    bsTries++;
    bsImport = import(`./catchment.js?v=2.13.0${bsTries > 1 ? `&retry=${bsTries}` : ''}`).then((m) => {
      m.init({ map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, openProfile: openToolPanel, setProfileMessage, setProfileNote, setProfileSummary,
        prep: prepPanelTool, toast, announce, isMobile, setSheet, stopTour, stopOrbit, stopRide, viewPadding, bs, reduceMQ, EMPTY,
        // travel.js 第一次下載期間關了集水區就不起飛；下載失敗要有提示
        startCustomRide: (opts) => useTravel().then((t) => { if (bs.on) t.startCustomRide(opts); }, rideLoadFailed) });
      BS = m;
      return m;
    });
    bsImport.catch(() => { bsImport = null; });
  }
  return bsImport;
}

function clearBasin() {
  BS?.clear();
  bs.picking = false;
  bs.on = false;
  $('tBasin')?.setAttribute('aria-pressed', 'false');
}

function openBasin(fn) {
  $('tBasin').setAttribute('aria-pressed', 'true');
  return useBasin().then((m) => { if ($('tBasin').getAttribute('aria-pressed') === 'true') return fn(m); }, (err) => {
    console.warn('[basin]', err);
    $('tBasin').setAttribute('aria-pressed', String(bs.on));
    toast('集水區工具載入失敗，請稍後再試');
  });
}

// 借用剖面面板的工具（海嘯模擬、可視範圍、日照時數地圖、集水區）一起收掉
function clearPanelTools() {
  clearTsunami();
  clearViewshed();
  clearSunMap();
  clearBasin();
}

// 模組還沒載入時不會有旅遊選取或騎乘，這些動作直接略過
const stopRide = () => T?.stopRide();
const pauseRide = () => T?.pauseRide();
const clearTravelSel = () => T?.clearTravelSel();
const syncTravelLayers = () => T?.syncTravelLayers();

// 模式、分段鈕與子面板立刻切換（不等模組下載），載入失敗的提示才看得到
function setTravelMode(mode) {
  travel.mode = mode;
  document.querySelectorAll('#travelSeg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
  for (const m of ['bike', 'hike', 'peaks']) $(`travel-${m}`).hidden = m !== mode;
  return useTravel().then((t) => t.setTravelMode(mode), (err) => {
    console.warn('[travel]', err);
    $({ bike: 'bikeHint', hike: 'hikeHint', peaks: 'peakHint' }[mode]).textContent = '旅遊專項載入失敗，請稍後再試。';
  });
}

// 網址、搜尋：等模組與資料載入後才選取；等待期間若使用者已選了別的就不再接手。pick 收到模組
function openTravelThen(mode, pick) {
  const req = ++travel.req, spot = state.current;
  travel.mode = mode; // 先改模式，setTab 才不會順便載入上一個專項的資料
  setTab('travel');
  return setTravelMode(mode).then(() => {
    if (T && req === travel.req && state.current === spot && !tour.def) pick(T);
  });
}

// ---------------------------------------------------------------- HUD
let hudPending = null, hudBusy = false;
function updateHudPos(lngLat) {
  hudPending = lngLat;
  if (hudBusy) return;
  hudBusy = true;
  requestAnimationFrame(async () => {
    const ll = hudPending;
    hudPending = null;
    const z = clamp(Math.floor(map.getZoom()) + 1, 6, 12);
    let txt = `${ll.lat.toFixed(4)}°N ${ll.lng.toFixed(4)}°E`;
    try {
      const e = await elevationAt(ll.lng, ll.lat, z);
      if (e < 0) txt += ` · 水深 <b>${fmtInt(-e)}</b> m`;
      else if (e >= 1500) txt += ` · 海拔 <b>${fmtInt(e)}</b> m · 含氧 <b>${alpinePhysics(e).o2Pct}%</b>`;
      else txt += ` · 海拔 <b>${fmtInt(e)}</b> m`;
      const t = WX?.readingAt(ll.lng, ll.lat, e);
      if (t) txt += ` · ${t}`;
    } catch { /* 圖磚未取得時只顯示座標 */ }
    $('hudPos').innerHTML = txt;
    hudBusy = false;
    if (hudPending) updateHudPos(hudPending);
  });
}

function updateHudCam() {
  const b = (map.getBearing() + 360) % 360;
  $('tCompass').querySelector('.ic').style.transform = `rotate(${-map.getBearing()}deg)`;
  // globe 投影取不到自由相機位置，以 zoom、俯角與預設視角 36.87° 換算鏡頭離中心點的高度（近似值）
  const c = map.getCenter();
  const mpp = (40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
  const dist = (0.5 * map.getCanvas().clientHeight) / Math.tan((36.87 / 2) * (Math.PI / 180));
  const m = mpp * dist * Math.cos((map.getPitch() * Math.PI) / 180);
  const alt = m > 9500 ? `${(m / 1000).toFixed(0)} km` : `${(m / 1000).toFixed(1)} km`;
  $('hudCam').textContent = `視高約 ${alt} · 俯角 ${map.getPitch().toFixed(0)}° · 朝${compassWord(b)}`;
  $('tPitch').setAttribute('aria-pressed', String(map.getPitch() > 8));
}

// ---------------------------------------------------------------- 自訂行程
// 行程只保存既有導覽點識別碼。分享預覽與個人清單分開，定位結果不寫入儲存空間或網址。
// 算過車程的，連結另外帶上時刻與過夜安排；出發地的車站要勾選才帶。自己的設定記在瀏覽器裡，「我的位置」只記得選了它
const tripKey = 'tw3d-trip-v1', planKey = 'tw3d-plan-v1';
const tripDialog = $('trip');
const tripPoint = s => [s.lon, s.lat];
// lent：開著的行程從分享連結帶來的出發地（空字串是沒帶），null 是用自己選的。given：還沒套用的分享安排。mine：看分享行程時先收起來的自己那份，set 是正在看的安排
// lent 也用在自己上次的行程：當時的出發地和現在選的不同（加入別人的行程、我的位置，或在別的分頁改過）
let lent = null, given = null, mine = null;
const fromKey = () => lent ?? start.key;
const tripPlan = ids => $('driveResult').hidden ? null : WX?.sharePlan(ids) || null;
const linkStart = () => $('tripShareFrom').checked && fromKey() !== 'here' ? fromKey() : '';
const tripHash = (ids,from = linkStart()) => {
  const plan = tripPlan(ids);
  return '#trip=' + ids.join(',') + (plan ? packLink(plan,from) : '');
};
const tourHash = def => def.custom ? tripHash(def.stops) : '#tour=' + def.id;
const validStops = ids => Array.isArray(ids) && ids.length <= SPOTS.length &&
  new Set(ids).size === ids.length && ids.every(id => byId.has(id));
let savedStops = [], sharedStops = null, originPoint, originLabel, locationRequest = 0;
let storageWarning = '';
try {
  const ids = JSON.parse(localStorage.getItem(tripKey) ?? '[]');
  if (!validStops(ids)) throw Error();
  savedStops = ids;
} catch {
  storageWarning = '無法讀取原行程，本次變更只留在此頁。';
}

// 上次的設定。fresh：這次開網頁後還沒算過自己的行程，第一次算的時候套用
let fresh = true;
function keptPlan() {
  try { return savedStops.length ? readPlan(localStorage.getItem(planKey),savedStops) : null; } catch { return null; }
}
function keepPlan(plan) {
  if (storageWarning) return;
  try { localStorage.setItem(planKey,JSON.stringify({...plan,trip:savedStops,from:fromKey(),back:$('tripReturn').checked})); } catch { /* 存不了就只留在這一頁 */ }
}
// 還沒重算就先記下的改動
function patchPlan(change) {
  try {
    const kept = JSON.parse(localStorage.getItem(planKey));
    if (kept) localStorage.setItem(planKey,JSON.stringify({...kept,...change}));
  } catch { /* 沒有存就不用改 */ }
}
// 時刻表畫好時呼叫
function planDrawn() {
  if (sharedStops || !tripPlan(savedStops)) return;
  fresh = false;
  keepPlan(WX.ownPlan());
}
{
  const kept = keptPlan();
  if (kept) $('tripReturn').checked = kept.back;
  if (kept && kept.from !== start.key) lent = kept.from;
}

function syncTripButtons() {
  $('tripOpen').textContent = '我的行程 · ' + savedStops.length;
  $('tripAdd').hidden = !state.current;
  $('tripAdd').textContent = savedStops.includes(state.current?.id) ? '查看行程' : '＋ 行程';
  WX?.markTrip();
}

// 「去哪」名單的加號：加入或移除一站，不打開行程視窗
function toggleStop(id) {
  const on = !savedStops.includes(id);
  endPreview();
  saveStops(on ? [...savedStops, id] : savedStops.filter((x) => x !== id));
  toast(`${byId.get(id).short}${on ? '已加入行程' : '已從行程移除'}，共 ${savedStops.length} 站`);
}

function saveStops(ids) {
  savedStops = ids;
  if (!storageWarning) {
    try { localStorage.setItem(tripKey, JSON.stringify(ids)); }
    catch { storageWarning = '無法儲存，關閉頁面前請先複製連結。'; }
  }
  if (!ids.length) try { localStorage.removeItem(planKey); } catch { /* 本來就沒有存 */ }
  syncTripButtons();
  renderTrip();
}

// set 是分享連結帶來的安排（只有站點的舊連結是 null）：用它的出發地與時刻，看完再換回自己的
function swapPlan(shared, set) {
  if (!mine && !shared) return;
  mine ??= {lent,given,back:$('tripReturn').checked,ticked:$('tripShareFrom').checked,state:WX?.tripState()};
  mine.set = set;
  given = set ?? (shared ? null : mine.given);
  lent = set ? set.from : shared ? null : mine.lent;
  $('tripReturn').checked = set ? set.back : mine.back;
  $('tripShareFrom').checked = set ? !!set.from : !shared && mine.ticked;
  if (!set) WX?.putTrip(mine.state);
  if (!shared) mine = null;
}
// 自己選了出發地：不再用連結帶來的，要不要帶進連結也重新勾選。viewing：在分享的行程裡選的，只用在那一份，自己排好的照舊
function ownStart(key, viewing = false) {
  if (viewing && (keptPlan() || mine.state?.trip.stops)) mine.lent ??= start.key;
  else {
    if (mine) mine.lent = null;
    patchPlan({from:key});
  }
  lent = null;
  if (mine) mine.ticked = false;
  $('tripShareFrom').checked = false;
}
$('tripShareFrom').checked = false; // 重新整理時不沿用瀏覽器還原的勾選

function openTrip(shared = null, set = null) {
  if (shared !== sharedStops || set) swapPlan(shared,set);
  endPreview();
  pauseTour();
  pauseRide();
  stopOrbit();
  sharedStops = shared;
  $('tripQuery').value = '';
  const c = map.getCenter();
  originPoint = [c.lng, c.lat];
  originLabel = '地圖中心';
  renderTrip();
  if (!tripDialog.open) tripDialog.showModal();
  tripDialog.scrollTop = 0;
  resumeTraffic();
  if (!set) return;
  // 完整的行程直接算出來；還沒往下捲的話，帶到時刻那裡
  $('drive').open = true;
  if (driveCount() > 1) queryDrive(false).then(() => {
    if (sharedStops === shared && !tripDialog.scrollTop) $('driveResult').scrollIntoView();
  });
}
// 上次算過的行程，打開就照原本的安排算出來。從我的位置出發的要先定位，等使用者自己按
function resumePlan() {
  if (sharedStops || !keptPlan()?.same || !$('driveResult').hidden || $('driveRoute').disabled) return;
  $('drive').open = true;
  if (fromKey() !== 'here') queryDrive(false);
  else $('driveMessage').textContent = '從目前位置出發。按「計算車程」定位，就照上次的時刻排。';
}
function openMine() {
  openTrip();
  resumePlan();
}

function tripRow(s, caption, number) {
  const row = document.createElement('li');
  if (number) {
    const badge = document.createElement('b');
    badge.textContent = number;
    row.append(badge);
  }
  const name = document.createElement('button');
  name.className = 'trip-name';
  name.textContent = s.short;
  const detail = document.createElement('small');
  detail.textContent = caption;
  name.append(detail);
  name.onclick = () => {
    tripDialog.close();
    if (isMobile()) setSheet(false);
    stopTour();
    selectSpot(s);
  };
  row.append(name);
  return row;
}

function rowAction(row, text, label, disabled, click) {
  const button = document.createElement('button');
  button.className = 'btn';
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.disabled = disabled;
  button.onclick = click;
  row.append(button);
}

function renderTrip() {
  const from = fromKey();
  $('tripFrom').value = from;
  $('tripReturnRow').hidden = $('tripShareFromRow').hidden = !from;
  $('tripShareFrom').disabled = from === 'here';
  $('tripShareFromText').textContent = from === 'here' ? '目前位置不會帶進連結' : '帶上出發地（' + from + '）';
  resetDrive();
  const ids = sharedStops || savedStops;
  $('tripTitle').textContent = sharedStops ? '分享的行程' : '我的行程';
  $('tripMerge').hidden = !sharedStops;
  $('tripFind').hidden = !!sharedStops;
  $('tripNotice').textContent = !sharedStops ? storageWarning || '站點、時刻與過夜安排自動儲存在此瀏覽器。點選地名可查看地景。' :
    !mine?.set || savedStops.length ? '預覽不會更動你的行程。加入時只會附加未重複的站點。' : '預覽不會更動你的行程。加入後，時刻與過夜安排一起留下。';
  for (const id of ['tripMap','tripPlay','tripGpx','tripShare']) $(id).disabled = !ids.length;
  let total = 0;
  $('tripStops').replaceChildren(...ids.map((id, i) => {
    const s = byId.get(id);
    const km = i ? distanceKm(tripPoint(byId.get(ids[i-1])), tripPoint(s)) : 0;
    total += km;
    const row = tripRow(s, i ? '距前站 ' + km.toFixed(1) + ' 公里' : from ? '第一站' : '起點', i+1);
    if (!sharedStops) {
      const change = (to, action) => {
        const next = ids.slice();
        next.splice(i, 1);
        if (to >= 0) next.splice(to, 0, id);
        saveStops(next);
        const dest = to < 0 ? Math.min(i, next.length-1) : to;
        const buttons = $('tripStops').children[dest]?.querySelectorAll('button');
        (buttons && !buttons[action].disabled ? buttons[action] : buttons?.[0] || $('tripQuery')).focus();
      };
      rowAction(row, '↑', '上移' + s.short, !i, () => change(i-1,1));
      rowAction(row, '↓', '下移' + s.short, i === ids.length-1, () => change(i+1,2));
      rowAction(row, '×', '移除' + s.short, false, () => change(-1,3));
    }
    return row;
  }));
  $('tripSummary').textContent = ids.length ? ids.length + ' 站 · 直線合計 ' + total.toFixed(1) + ' 公里，非道路里程。GPX 僅含航點。' : '從下方加入第一站，或從景點卡片加入行程。';
  if (!sharedStops) renderMatches();
}

function renderMatches() {
  if (!originPoint) return; // 行程視窗沒開著，打開時會重畫
  const key = $('tripQuery').value.trim().replaceAll('臺','台').toLowerCase();
  const list = SPOTS.filter(s => !savedStops.includes(s.id) &&
    [s.name,s.short,s.badge,GROUPS[s.group].label].join(' ').replaceAll('臺','台').toLowerCase().includes(key))
    .map(s => ({s,km:distanceKm(originPoint,tripPoint(s))})).sort((a,b) => a.km-b.km);
  $('tripOrigin').textContent = list.length ? '依與' + originLabel + '的直線距離排序 · ' + list.length + ' 處' : '沒有符合的未加入景點，請換個關鍵字。';
  $('tripMatches').replaceChildren(...list.map(({s,km},i) => {
    const row = tripRow(s, GROUPS[s.group].label + ' · ' + km.toFixed(1) + ' 公里');
    rowAction(row, '加入', '加入' + s.short, false, () => {
      saveStops([...savedStops,s.id]);
      const rows = $('tripMatches').children;
      (rows[Math.min(i,rows.length-1)]?.lastElementChild || $('tripQuery')).focus();
    });
    return row;
  }));
}

$('tripOpen').onclick = openMine;
$('tripClose').onclick = () => tripDialog.close();
$('tripAdd').onclick = () => {
  const id = state.current?.id;
  if (!id) return;
  openTrip();
  if (!savedStops.includes(id)) saveStops([...savedStops,id]);
  resumePlan();
};
$('tripQuery').oninput = renderMatches;
$('tripMerge').onclick = () => {
  // 自己還沒有行程：連結帶來的、或在這裡算過的時刻與過夜一起留下
  const merged = [...new Set([...savedStops,...sharedStops])], empty = !savedStops.length, whole = empty && (mine?.set || tripPlan(sharedStops));
  if (empty) { sharedStops = mine = null; fresh = false; }
  openTrip();
  saveStops(merged);
  if (whole) {
    keepPlan(given ?? WX.ownPlan());
    if (driveCount() > 1) queryDrive(false);
  } else resumePlan();
  $('tripClose').focus();
};
$('tripCenter').onclick = () => {
  locationRequest++;
  const c = map.getCenter();
  originPoint = [c.lng,c.lat];
  originLabel = '地圖中心';
  renderMatches();
};
tripDialog.addEventListener('close', () => {
  locationRequest++;
  originPoint = null;
  if (location.hash.startsWith('#trip=') && !tour.def?.custom && $('tripBack').hidden)
    history.replaceState(null,'',location.pathname + location.search);
});
function locateNearby() {
  const request = ++locationRequest;
  const fail = () => {
    if (request !== locationRequest) return;
    $('tripCenter').click();
    $('tripOrigin').textContent = '無法定位，已依地圖中心排序。請確認位置權限後重試。';
  };
  if (!navigator.geolocation) return fail();
  $('tripOrigin').textContent = '定位中，位置只用於本頁排序…';
  navigator.geolocation.getCurrentPosition(({coords}) => {
    if (request !== locationRequest) return;
    originPoint = [coords.longitude,coords.latitude];
    originLabel = '目前位置';
    renderMatches();
  }, fail, {timeout:10000});
}
$('tripLocate').onclick = locateNearby;
$('tripNear').onclick = () => { openTrip(); locateNearby(); };
async function copyTrip(what,make) {
  const ids = sharedStops || savedStops, plan = tripPlan(ids), text = make(location.origin + location.pathname + tripHash(ids),plan);
  try {
    await navigator.clipboard.writeText(text);
    $('tripNotice').textContent = '已複製' + what + '，' + shareNote(plan,linkStart(),fromKey()) + storageWarning;
  } catch { prompt('請複製' + what,text); }
}
$('tripShare').onclick = () => copyTrip('行程連結',url => url);
$('tripText').onclick = () => copyTrip('文字行程與連結',(url,plan) => plan ? planText(plan,linkStart(),url) : url);
$('tripGpx').onclick = async () => {
  const ids = sharedStops || savedStops, plan = tripPlan(ids);
  try {
    const m = await useTravel();
    m.downloadGpx({mode:'trip',name:'我的行程',file:'臺灣地景行程',hash:tripHash(ids,''),trks:[],
      wpts:ids.map((id,i) => {
        const s = byId.get(id);
        return {p:tripPoint(s),e:s.elev,name:(i+1) + '. ' + s.short,desc:s.name + (plan ? '。' + stopNote(plan,id) : '')};
      })});
  } catch { $('tripNotice').textContent = '匯出失敗，請確認網路後重試。'; }
};
$('tripIcs').onclick = async () => {
  if (!tripPlan(sharedStops || savedStops)) return;
  $('tripIcs').disabled = true;
  $('tripNotice').textContent = '正在讀取沿途公告與加油站…';
  try {
    const {saveFile} = await useTravel(), missing = await WX.unread(), ids = sharedStops || savedStops, plan = tripPlan(ids), from = linkStart();
    if (!plan) { $('tripNotice').textContent = '行程改過了，算好車程再按一次。'; return; }
    const {count,text} = planIcs(plan,from,location.origin + location.pathname + tripHash(ids),WX.legNotes);
    saveFile('臺灣地景行程.ics',text,'text/calendar;charset=utf-8');
    $('tripNotice').textContent = '已下載行事曆檔，共 ' + count + ' 件事' + (fromKey() && !from ? '，出發地只寫「出發地」' : '') + '。' + (missing.length ? missing.join('、') + '這次讀不到，檔案裡有註明。' : '') + '打開檔案，在行事曆選「全部加入」。之後改了行程，要先刪掉舊的再加入。' + storageWarning;
  } catch { $('tripNotice').textContent = '匯出失敗，請確認網路後重試。'; }
  finally { $('tripIcs').disabled = false; }
};
$('tripPlay').onclick = () => {
  const stops = sharedStops || savedStops;
  tripDialog.close();
  if (isMobile()) setSheet(false);
  startTour({id:'custom',custom:true,title:'自訂行程',stops});
};

// 有向車程矩陣。小行程用子集合動態規劃，大行程比較原順序與最近鄰，再逐對改善。
// back：各點回到出發地的時間；沒有回程就不給
function driveOrder(times, lock, back) {
  const n = times.length;
  const original = times.map((_,i) => i);
  const home = i => back ? back[i] : 0;
  const cost = order => order.slice(1).reduce((sum,j,i) => sum + times[order[i]][j],home(order.at(-1)));
  const before = cost(original);
  let order = original.slice();
  if (n <= 14) {
    const last = (1 << (n-1)) - 1;
    const dp = new Float64Array((last+1)*n).fill(Infinity);
    const parent = new Int8Array(dp.length);
    dp[0] = 0;
    for (let mask=0; mask<last; mask++) {
      for (let i=0; i<n; i++) {
        const current = dp[mask*n+i];
        if (!Number.isFinite(current)) continue;
        for (let j=1; j<n; j++) {
          const bit = 1 << (j-1);
          if (mask & bit) continue;
          const next = (mask|bit)*n+j;
          const value = current + times[i][j];
          if (value < dp[next]) { dp[next] = value; parent[next] = i; }
        }
      }
    }
    let end = n-1;
    if (!lock) for (let j=1; j<n; j++) if (dp[last*n+j] + home(j) < dp[last*n+end] + home(end)) end = j;
    let mask = last;
    for (let pos=n-1; pos>0; pos--) {
      order[pos] = end;
      end = parent[mask*n+end];
      mask ^= 1 << (order[pos]-1);
    }
  } else {
    const remaining = original.slice(1,lock ? n-1 : n);
    const greedy = [0];
    while (remaining.length) {
      const row = times[greedy.at(-1)];
      const next = remaining.reduce((a,b) => row[a] <= row[b] ? a : b);
      greedy.push(next);
      remaining.splice(remaining.indexOf(next),1);
    }
    if (lock) greedy.push(n-1);
    if (cost(greedy) < before) order = greedy;
    let best = cost(order);
    for (let round=0; round<6; round++) {
      const start = best;
      for (let i=1; i<n; i++) for (let j=i+1; j<n-Number(lock); j++) {
        [order[i],order[j]] = [order[j],order[i]];
        const score = cost(order);
        if (score < best) best = score;
        else [order[i],order[j]] = [order[j],order[i]];
      }
      if (best === start) break;
    }
  }
  const after = cost(order);
  return {order, before, after};
}

const driveIds = () => sharedStops || savedStops;
// 出發地排在站序最前面（算回程時也排在最後），識別碼以 @ 開頭。不進清單與 GPX，車站要勾選才進連結
let home = null;
const placeOf = id => id === home?.id ? home : byId.get(id);
const driveCount = () => driveIds().length && driveIds().length + Number(!!fromKey());
const driveTime = seconds => {
  const mins = Math.ceil(seconds/60);
  return (mins >= 60 ? Math.floor(mins/60) + ' 小時 ' : '') + mins%60 + ' 分';
};
const driveLength = metres => (metres/1000).toFixed(1) + ' 公里';
const drivePoint = id => tripPoint(placeOf(id)).reverse().join(',');
const directions = 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=';
let driveKey = null, drivePath = null, proposal = null, requestId = 0, nextQuery = 0;

function setTraffic(show) {
  const panel = $('driveFrame');
  panel.replaceChildren();
  panel.hidden = !show;
  $('driveLive').setAttribute('aria-expanded', String(show));
  $('driveLive').textContent = show ? '收合路況' : '即時路況';
  if (!show) return;
  const spot = byId.get($('driveTarget').value);
  const frame = document.createElement('iframe');
  frame.title = spot.short + '附近的 Waze 即時路況';
  frame.src = 'https://embed.waze.com/iframe?zoom=13&lat=' + spot.lat + '&lon=' + spot.lon + '&pin=1';
  const caption = document.createElement('p');
  caption.textContent = 'Waze 即時路況 · ' + spot.short + '附近。未顯示事件不代表道路暢通，若無法載入請改看下方路況。';
  panel.append(caption,frame);
}

function selectDestination() {
  const id = $('driveTarget').value;
  if (!id) return;
  $('driveGo').href = directions + drivePoint(id) + '&dir_action=navigate';
  $('driveTraffic').href = 'https://www.google.com/maps/@?api=1&map_action=map&layer=traffic&zoom=13&center=' + drivePoint(id);
  if (!$('driveFrame').hidden) setTraffic(true);
}

function resetDrive() {
  const ids = driveIds();
  const count = driveCount();
  const key = [ids,!!sharedStops,fromKey(),$('tripReturn').checked].join();
  if (key === driveKey) return;
  driveKey = key;
  invalidateDrive();
  lastLive=0;
  $('trafficRefresh').disabled=false;
  $('trafficOption').hidden=count<2 || ids.length>5;
  if ($('trafficOption').hidden) $('trafficOn').checked=false;
  $('devicePanel').hidden=$('trafficRefresh').hidden=!$('trafficOn').checked;
  $('trafficHint').textContent=ids.length>5?'即時比對限 2 至 5 站，較長行程仍可使用一般路網排序。':'即時重算開啟後，行程或道路預覽可見時每兩分鐘更新。';
  drivePath = proposal = null;
  $('drive').hidden = !ids.length;
  $('driveResult').hidden = $('driveApply').hidden = true;
  const wish = given ?? (sharedStops ? null : keptPlan());
  $('driveMessage').textContent = count < 2 ? wish?.aim ? wishText(byId.get(wish.aim.split(' ')[1]).short,wish.aim,wish.day) : '選出發地，或加入第二站，就能估算車程。' :
    sharedStops ? '若要調整順序，請先加入我的行程。' : (fromKey() ? '從' + startName(fromKey()) + '出發' : '固定起點') + '，依道路預估時間排序。';
  $('driveRoute').disabled = count < 2;
  $('lockText').textContent = fromKey() ? '固定最後一站' : '固定終點（起點一律固定）';
  $('driveSort').hidden = $('driveLock').hidden = !!sharedStops;
  $('driveSort').disabled = count < 3;
  setTraffic(false);
  $('driveTarget').replaceChildren(...ids.map((id,i) => new Option((i+1) + ' · ' + byId.get(id).short,id)));
  selectDestination();
}

// 以同一次路況快照比較通行時間，避免拿不同時間的估算互相比較。
function legChoices(leg, index) {
  const box = document.createElement('details');
  box.className = 'leg-choices';
  box.dataset.leg = index;
  const summary = document.createElement('summary');
  const first = leg.choices[0];
  const saving = first.duration - leg.duration;
  const reason = first.blocked ? '原路疑似封閉，已改道' :
    saving > 0 ? '改道省約 ' + (saving < 60 ? Math.round(saving) + ' 秒' : Math.round(saving/60) + ' 分') :
    leg.choices.length === 1 ? '僅有一條候選道路' : '原路估時最短';
  summary.textContent = reason + ' · 查看比較';
  box.append(summary);
  for (const [i,option] of leg.choices.entries()) {
    const item = document.createElement('div');
    item.className = 'leg-choice';
    if (option.selected) item.classList.add('chosen');
    const title = document.createElement('strong');
    title.textContent = (option.selected ? '✓ ' : '') + (i ? '替代 ' + i : '原路') + ' · ' + option.name;
    const time = document.createElement('strong');
    time.textContent = option.blocked ? '疑似封路' : driveTime(option.duration);
    const detail = document.createElement('small');
    detail.textContent = driveLength(option.distance) + ' · 車速涵蓋 ' + driveLength(Math.min(option.distance,option.covered)) +
      (option.events ? ' · ' + option.events : '') +
      (option.blocked ? ' · 已排除' : ' · 估計延誤 ' + Math.ceil(option.delay/60) + ' 分');
    item.append(title,time,detail);
    box.append(item);
  }
  return box;
}

let speedLine = null;
const roadDot = document.createElement('div');
roadDot.className = 'speed-dot';
const roadMarker = new maplibregl.Marker({element:roadDot});
const speedSlider = $('speedSlider');
function buildSpeedLine(route) {
  const samples = [], features = [], stops = [];
  let distance = 0, slow = null;
  for (const [legIndex,leg] of route.legs.entries()) {
    const length = leg.bands.reduce((sum,b)=>sum+b.len,0);
    let feature;
    for (const band of leg.bands) {
      const speed = band.speed;
      const color = speed == null ? '#bbc3cf' : speed < 40 ? '#ff795e' : speed < 70 ? '#ffc45b' : '#52e6c4';
      const start = distance;
      distance += band.len * leg.distance / length;
      const sample = {...band,start,end:distance,color,legIndex};
      samples.push(sample);
      if (speed != null && (!slow || speed < slow.speed)) slow = sample;
      if (!feature || feature.properties.color !== color) {
        feature = {type:'Feature',properties:{color},geometry:{type:'LineString',coordinates:[band.a]}};
        features.push(feature);
        stops.push({color,start});
      }
      feature.geometry.coordinates.push(band.b);
    }
  }
  const cameras={type:'FeatureCollection',features:[...new Set(route.legs.flatMap(l=>l.cameras||[]))].map(c=>({
    type:'Feature',properties:{limit:String(c.limit)},geometry:{type:'Point',coordinates:[c.lon,c.lat]}
  }))};
  return distance ? {distance,samples,slow,stops,cameras,data:{type:'FeatureCollection',features}} : null;
}

function locateSpeed(move=false,zoom=false) {
  if (!speedLine) return;
  const position = Math.min(+speedSlider.value,speedLine.distance);
  const b = speedLine.samples.find(s=>s.end>=position) || speedLine.samples.at(-1);
  const f = clamp((position-b.start)/(b.end-b.start || 1),0,1);
  const center = b.a.map((x,i)=>x+(b.b[i]-x)*f);
  const label = b.speed == null ? '無車速資料' : b.speed + ' km/h';
  $('speedPlace').textContent = driveLength(position) + ' · ' + b.name;
  $('speedReading').textContent = label;
  $('speedReading').style.color = roadDot.style.background = b.color;
  speedSlider.setAttribute('aria-valuetext','第 ' + (b.legIndex+1) + ' 段，' + $('speedPlace').textContent + '，' + label);
  roadMarker.setLngLat(center);
  if (move) map.easeTo({center,zoom:zoom ? 12 : map.getZoom(),duration:reduceMQ.matches ? 0 : zoom ? 560 : 90});
}

function showSpeedLine() {
  const strip = $('speedStrip');
  if (!speedLine) return clearSpeedLine();
  const {distance,stops,slow,data} = speedLine;
  if (map.getSource('trip-speeds')) map.getSource('trip-speeds').setData(data);
  else {
    map.addSource('trip-speeds',{type:'geojson',data});
    map.addLayer({id:'trip-speeds',type:'line',source:'trip-speeds',
      paint:{'line-width':5,'line-color':['get','color']}});
  }
  if (map.getSource('trip-limits')) map.getSource('trip-limits').setData(speedLine.cameras);
  else {
    map.addSource('trip-limits',{type:'geojson',data:speedLine.cameras});
    map.addLayer({id:'trip-limits',type:'circle',source:'trip-limits',minzoom:11,
      paint:{'circle-radius':12,'circle-color':'#fff','circle-stroke-width':2,'circle-stroke-color':'#ce303a'}});
    map.addLayer({id:'trip-limit-text',type:'symbol',source:'trip-limits',minzoom:11,
      layout:{'text-field':['get','limit'],'text-font':['Noto Sans Bold'],'text-size':11,'text-allow-overlap':true},
      paint:{'text-color':'#16202c'}});
  }
  const old = strip.hidden ? null : +speedSlider.value;
  strip.hidden=false;
  speedSlider.max=Math.ceil(distance);
  speedSlider.value=old ?? (slow ? (slow.start+slow.end)/2 : distance/2);
  $('speedBar').style.background='linear-gradient(to right,'+stops.map((s,i)=>
    s.color+' '+100*s.start/distance+'% '+100*(stops[i+1]?.start ?? distance)/distance+'%').join(',')+')';
  $('speedSlow').disabled=!slow;
  $('speedSlow').textContent=slow ? '最低速 ' + slow.speed + ' km/h' : '無車速資料';
  locateSpeed();
  roadMarker.addTo(map);
}

function clearSpeedLine() {
  $('speedStrip').hidden=true;
  roadMarker.remove();
  for (const id of ['trip-limit-text','trip-limits']) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource('trip-limits')) map.removeSource('trip-limits');
  if (map.getLayer('trip-speeds')) map.removeLayer('trip-speeds');
  if (map.getSource('trip-speeds')) map.removeSource('trip-speeds');
}

speedSlider.oninput=()=>locateSpeed(true);
$('speedSlow').onclick=()=>{
  const slow=speedLine?.slow;
  if (!slow) return;
  speedSlider.value=(slow.start+slow.end)/2;
  locateSpeed(true,true);
};
$('speedAll').onclick=()=>fitDrive();
function fitDrive() {
  if (!drivePath?.length) return;
  const bounds=new maplibregl.LngLatBounds();
  drivePath.forEach(point=>bounds.extend(point));
  driveIds().forEach(id=>bounds.extend(tripPoint(byId.get(id))));
  const pad=viewPadding();
  const room=innerHeight-pad.top-pad.bottom;
  const bottom=Math.min(room*0.49,innerHeight-$('speedStrip').getBoundingClientRect().top-pad.bottom+18);
  map.fitBounds(bounds,{padding:{top:Math.min(72,room*0.22),bottom:Math.max(0,bottom),left:26,right:26},maxZoom:12,pitch:0,linear:true});
}

function renderDriveRoute(ids,route) {
  speedLine=route.legs.every(leg=>leg.bands) ? buildSpeedLine(route) : null;
  const expanded=new Set([...$('driveLegs').querySelectorAll('details[open]')].map(el=>el.dataset.leg));
  drivePath = route.geometry.coordinates;
  const round = ids.at(-1) === ids[0];
  $('driveTotal').textContent = driveLength(route.distance) + ' · 約 ' + driveTime(route.duration) + (round ? '，含回程' : '');
  $('driveLegs').replaceChildren(...route.legs.map((leg,i) => {
    const row = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = placeOf(ids[i]).short + ' → ' + placeOf(ids[i+1]).short;
    const info = document.createElement('small');
    info.textContent = driveLength(leg.distance) + ' · ' + driveTime(leg.duration);
    if (leg.hits) {
      const kinds=[...new Set(leg.hits.map(e=>e.kind))].join('、');
      info.textContent+=' · '+(kinds?kinds+'，':'')+'延誤約 '+Math.ceil(leg.delay/60)+' 分';
    }
    text.append(info);
    const link = document.createElement('a');
    link.className = 'btn';
    link.href = directions + drivePoint(ids[i+1]) + (fromKey() === 'here' && !i ? '' : '&origin=' + drivePoint(ids[i])); // 不帶起點時 Google 用目前位置
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = '路線 ↗';
    link.setAttribute('aria-label',text.firstChild.textContent + '的 Google 地圖路線');
    row.append(text,link);
    if (leg.choices) {
      const choices=legChoices(leg,i);
      choices.open=expanded.has(String(i));
      row.append(choices);
    }
    return row;
  }));
  $('driveResult').hidden=false;
  const key = driveKey, stops = ids.map(placeOf);
  useWeather().then((m) => {
    if (key !== driveKey) return; // 等模組載入時換了行程或出發地
    const link = given ?? (fresh && !sharedStops ? keptPlan() : null);
    given = null;
    m.renderTrip(stops, route.legs.map((l) => ({ s: l.duration, gates: gates(l), steps: l.steps })), round, link);
  }, (err) => {
    console.warn('[weather]', err);
    $('tripSkyNote').textContent = '沿途預報暫時讀不到。';
  });
}

let autoTimer, liveSort=false, lastLive=0;
let deviceWatch=null,deviceTimer,deviceRun=0,samplePair=null;
function stopDevice(message='') {
  deviceRun++;
  if (deviceWatch!==null) navigator.geolocation.clearWatch(deviceWatch);
  clearTimeout(deviceTimer);
  deviceWatch=null;
  samplePair=null;
  $('deviceState').textContent=message;
  $('deviceStart').textContent='開始取樣';
}
$('deviceStart').onclick=async()=>{
  if (deviceWatch!==null) return stopDevice('已停止取樣。');
  if (!navigator.geolocation) return stopDevice('這個裝置不支援定位。');
  if ($('driveRoute').disabled) return stopDevice('請等目前路況查詢完成再取樣。');
  const run=++deviceRun;
  let first;
  $('deviceStart').textContent='停止取樣';
  $('deviceState').textContent='等候兩個可靠定位點…';
  deviceTimer=setTimeout(()=>stopDevice('取樣不足，沿用現有路況估時。'),20000);
  try {
    deviceWatch=navigator.geolocation.watchPosition(async position=>{
      if (run!==deviceRun) return;
      const {latitude:lat,longitude:lon,accuracy,speed}=position.coords;
      if (!(accuracy>0 && accuracy<=12)) return;
      const point={lon,lat,accuracy,speed,time:position.timestamp};
      if (!first || point.time-first.time>20000) {first=point;return;}
      if (point.time-first.time<4000) return;
      try {
        const api=await import('./即時交通.js?v=2.43.7');
        if (run!==deviceRun) return;
        const base={local:{reports:[]},speeds:new Map()};
        const measured=api.withDeviceSpeed(base,first,point);
        if (measured===base) {first=point;return;}
        const value=measured.speeds.get('機定位');
        stopDevice('本次測得 '+value+' 公里／時。是否符合選路請查看下方路況。');
        samplePair=[first,point];
        queryDrive(liveSort,false);
      } catch {if (run===deviceRun) stopDevice('無法計算本次測速。');}
    },()=>{if (run===deviceRun) stopDevice('未取得位置，沿用現有路況估時。');},
    {enableHighAccuracy:true,maximumAge:0,timeout:20000});
  } catch {stopDevice('定位暫不可用。');}
};
$('devicePanel').addEventListener('toggle',()=>{if (!$('devicePanel').open) stopDevice();});
tripDialog.addEventListener('close',()=>stopDevice());
$('drive').addEventListener('toggle',()=>{if (!$('drive').open) stopDevice();});
document.addEventListener('visibilitychange',()=>{if (document.hidden) stopDevice();});
function invalidateDrive() {
  stopDevice();
  clearTimeout(autoTimer);
  requestId++;
  liveSort=false;
  speedLine=null;
  drivePath=proposal=null;
  $('driveResult').hidden=$('driveApply').hidden=true;
  $('trafficState').textContent='';
  $('localSources').hidden=true;
}
function scheduleTraffic() {
  clearTimeout(autoTimer);
  if (!$('trafficOn').checked || !lastLive) return;
  autoTimer=setTimeout(()=>{
    if (!document.hidden && ((tripDialog.open && $('drive').open) || !$('driveCredit').hidden)) {
      queryDrive(liveSort,true);
    }
  },Math.max(1000,120000-(Date.now()-lastLive)));
}
function resumeTraffic() {
  if (document.hidden || !$('trafficOn').checked || !lastLive || $('driveRoute').disabled) return;
  if (Date.now()-lastLive>=120000 && ((tripDialog.open && $('drive').open) || !$('driveCredit').hidden))
    queryDrive(liveSort,true);
  else scheduleTraffic();
}
document.addEventListener('visibilitychange',resumeTraffic);
$('drive').addEventListener('toggle',resumeTraffic);
$('trafficOn').onchange=()=>{
  invalidateDrive();
  lastLive=0;
  $('devicePanel').hidden=$('trafficRefresh').hidden=!$('trafficOn').checked;
  $('trafficRefresh').disabled=false;
  $('driveRoute').disabled=driveCount()<2;
  $('driveSort').disabled=driveCount()<3;
  $('driveMessage').textContent='已切換為一般路網估時。';
  if ($('trafficOn').checked) queryDrive(false,true);
};
$('trafficRefresh').onclick=()=>queryDrive(liveSort,true);

// 一般路網的查詢共用一個節流；active 回報還要不要這個答案
async function askRoad(path, active = () => true) {
  const at = Math.max(Date.now(),nextQuery);
  nextQuery = at + 1150;
  await new Promise(resolve => setTimeout(resolve,at-Date.now()));
  if (!active()) throw Error();
  const response = await fetch('https://routing.openstreetmap.de/routed-car/' + path,{signal:AbortSignal.timeout(20000)});
  if (response.status === 429) nextQuery = Date.now() + 10000;
  if (!response.ok && response.status !== 400) throw Error();
  return response.json();
}
// 同樣的查詢只問一次
const driveCache = new Map();
async function remember(key, ask) {
  let data = driveCache.get(key);
  if (!data) {
    data = await ask();
    if (data.code !== 'Ok') return data;
    if (driveCache.size >= 12) driveCache.delete(driveCache.keys().next().value);
    driveCache.set(key,data);
  }
  return data;
}

// 車程表，連同武嶺與各山腳一起問，山路才換算得出來。all 為假時只問從第一個地點出發（另加翻山與繞行要用的幾列）
async function askTable(places, all, active) {
  const list = [places[0],...MARKS,...places.slice(1)], row = new Map(list.map((p,i) => [p.id,i]));
  const rows = all ? list.length : ROWS;
  const d = await askRoad('table/v1/driving/' + list.map(p => tripPoint(p).map(v => v.toFixed(4)).join(',')).join(';') + '?annotations=duration' + (all ? '' : '&sources=' + [...Array(rows).keys()].join(';')),active);
  if (d.code !== 'Ok') return d;
  if (d.durations.length !== rows || d.durations.some(r => r.length !== list.length) || d.destinations.length !== list.length) throw Error();
  return {code:'Ok', off:id => d.destinations[row.get(id)].distance, cost:climbed((a,b) => d.durations[row.get(a)]?.[row.get(b)] ?? Infinity)};
}

// 從一個出發地到各導覽點的車程（秒）。離道路一公里以上、接不到、或超過 12 小時（渡輪繞行）的給 null
async function driveTimes(from, spots) {
  const {code,off,cost} = await askTable([from,...spots]);
  if (code !== 'Ok') throw Error('車程暫時讀不到');
  if (!(off(from.id) <= 3000)) throw Error('出發地附近沒有道路');
  const times = new Map(), hwy8 = new Set();
  for (const s of spots) {
    const [t,feet] = cost(from.id,s.id), ok = t <= 43200 && off(s.id) <= 1000;
    times.set(s.id,ok ? t : null);
    if (ok && feet.includes('太魯閣')) hwy8.add(s.id);
  }
  return {times,hwy8};
}

const askWay = (path, active) => askRoad('route/v1/driving/' + path.map(id => tripPoint(placeOf(id) || MARKS.find(m => m.id === id)).join(',')).join(';') + '?overview=full&geometries=geojson&steps=true&continue_straight=false',active);
// feet[i] 是第 i 段要經過的山腳或繞行點。查完把各段併回原來的站
async function wayBy(ids, feet, active) {
  const data = await askWay(ids.flatMap((id,i) => [id,...feet[i] || []]),active);
  if (data.code !== 'Ok') return null;
  const route = slowRoads(data.routes[0]);
  let k = 0;
  route.legs = feet.map(f => route.legs.slice(k,k += f.length + 1).reduce((a,b) => ({distance:a.distance + b.distance,duration:a.duration + b.duration,steps:[...a.steps,...b.steps]})));
  return route;
}
// 依站序的道路。路網以為山路快，可能挑了比較慢的那一條（臺北到合歡山繞宜蘭）；車程表看得出從另一個山腳上去、或不翻山改走蘇花或南迴快十分鐘以上時，改走那裡。
// 路網也不知道北橫大曼一天只開三次，經過那裡的一律改走車程表給的繞行點
const askRoute = (ids, active) => remember('route' + ids.join(','), async () => {
  const data = await askWay(ids,active);
  if (data.code !== 'Ok') return data;
  const route = slowRoads(data.routes[0]), shutLeg = route.legs.map(barred), stuck = shutLeg.includes(true);
  if (!(route.extra > 600) && !stuck) return data;
  const table = await rideTable(ids,active).catch(() => null);
  const feet = route.legs.map((leg,i) => { const [t,by] = table?.cost?.(ids[i],ids[i+1]) || [Infinity,[]]; return shutLeg[i] || t < leg.duration - 600 ? by : []; });
  const other = feet.flat().length ? await wayBy(ids,feet,active) : null;
  return other && (stuck ? !other.legs.some(barred) : other.duration < route.duration) ? {...data,routes:[other]} : data;
});
const rideTable = (ids, active) => { const once = [...new Set(ids)]; return remember('table' + once.slice().sort().join(','),() => askTable(once.map(placeOf),true,active)); };

async function fetchPair(points,token,ids,i,j) {
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,nextQuery-Date.now())));
  if (token!==requestId) throw Error('行程已變更');
  nextQuery=Date.now()+1200;
  const coords=points.map(p=>p.join(',')).join(';');
  const url='https://routing.openstreetmap.de/routed-car/route/v1/driving/'+coords+
    '?overview=full&geometries=geojson&steps=true&alternatives=3';
  const r=await fetch(url,{signal:AbortSignal.timeout(20000)});
  if (r.status===429) nextQuery=Date.now()+30000;
  if (!r.ok && r.status!==400) throw Error('道路服務暫時無法使用。');
  const data=await r.json();
  if (data.code!=='Ok') return data;
  data.routes.forEach(slowRoads);
  // 經過北橫大曼的不列入。剩下的每條都要翻山時，和一般估時一樣再看有沒有別的走法，當成另一條候選
  const open=data.routes.filter(r=>!r.legs.some(barred));
  if (open.some(r=>r.extra<=600)) return {...data,routes:open};
  const active=()=>token===requestId;
  const [t,by]=(await rideTable(ids,active).catch(()=>null))?.cost?.(ids[i],ids[j]) || [Infinity,[]];
  const other=by.length && t<Math.min(...open.map(r=>r.duration))-600 ? await wayBy([ids[i],ids[j]],[by],active).catch(()=>null) : null;
  const routes=other ? [...open,other] : open;
  return {...data,routes:routes.length ? routes : data.routes};
}

function updateLiveMap() {
  if ($('driveCredit').hidden) return;
  if (!drivePath) {
    endPreview();
    openTrip(sharedStops);
    return;
  }
  map.getSource('trip-path')?.setData({type:'Feature',properties:{},geometry:{type:'LineString',coordinates:drivePath}});
  showSpeedLine();
}

async function queryTraffic(ids,sort,force,token) {
  const api=await import('./即時交通.js?v=2.43.7');
  const round=ids.at(-1)===ids[0];
  let live=await api.traffic(force,ids.map(id=>tripPoint(placeOf(id))));
  if (token!==requestId) return;
  if (samplePair) {
    live=api.withDeviceSpeed(live,...samplePair);
    samplePair=null;
  } else if (deviceWatch===null) $('deviceState').textContent='';
  const result=await api.compare(ids,ids.map(id=>tripPoint(placeOf(id))),live,sort,
    (points,i,j)=>fetchPair(points,token,ids,i,j),()=>token===requestId,
    (i,n)=>$('driveMessage').textContent='比對候選道路 '+i+' / '+n+'…');
  if (!result || token!==requestId) return;
  const status=$('driveMessage');
  $('trafficState').textContent=result.messages;
  $('localList').textContent=result.sources.join('\n');
  $('localSources').hidden=!result.sources.length;
  drivePath=null;
  $('driveResult').hidden=true;
  if (result.route) {
    renderDriveRoute(ids,result.route);
    status.textContent='已依最新可用資料選路。未涵蓋的路段沿用一般估時。';
  } else status.textContent='目前順序有路段封閉或無法通行，沒有可用的替代道路。';
  if (sort) {
    const n=ids.length-Number(round),costs=result.costs.slice(0,n);
    const {order,before,after}=driveOrder(costs.map(row=>row.slice(0,n)),$('lockEnd').checked,round && costs.map(row=>row[n]));
    if (!Number.isFinite(after)) status.textContent='候選道路無法連通所有站點，未變更行程。';
    else if (after>=before-0.01) status.textContent='依目前路況，未找到更快的站序。';
    else {
      proposal=order.map(i=>ids[i]).filter(id=>byId.has(id));
      status.textContent=(Number.isFinite(before)?driveTime(before):'原順序無法通行')+' → '+driveTime(after)+'。\n'+proposal.map(id=>byId.get(id).short).join(' → ');
      $('driveApply').hidden=false;
    }
  }
  updateLiveMap();
}

async function queryDrive(sort,force=false) {
  const useLive=$('trafficOn').checked;
  if (useLive && driveCount()<2) return;
  if (useLive) {
    clearTimeout(autoTimer);
    liveSort=sort;
    $('trafficRefresh').disabled=true;
    $('localSources').hidden=true;
    $('trafficState').textContent='正在更新車速、事故、施工與道路管制…';
  }
  const token = ++requestId;
  const active = () => token === requestId;
  const status = $('driveMessage');
  $('driveRoute').disabled = $('driveSort').disabled = true;
  $('driveApply').hidden = true;
  proposal = null;
  if (fromKey() === 'here') status.textContent = '定位中…';
  try {
    home = fromKey() ? await startPlace(fromKey()) : null;
    if (!active()) return;
    status.textContent = sort ? '正在比較各站之間的行車時間…' : '正在取得汽車路線…';
    const ids = [...home ? [home.id] : [],...driveIds()], stops = ids.length, round = !!home && $('tripReturn').checked;
    if (round) ids.push(home.id);
    if (useLive) {
      try { await queryTraffic(ids,sort,force,token); }
      catch (error) {
        if (token!==requestId) return;
        drivePath=null;
        $('driveResult').hidden=true;
        $('trafficState').textContent='資料不完整，未沿用先前估算。';
        status.textContent=/^[一-龥]/.test(error.message)?error.message:'無法取得路況，請稍後重試或關閉即時重算。';
        updateLiveMap();
      }
      return;
    }
    const data = await (sort ? rideTable(ids,active) : askRoute(ids,active));
    if (!active()) return;
    if (data.code !== 'Ok') {
      status.textContent = '無法串接這些站點。請確認是否跨海、離開道路或站點過多，調整行程後重試。';
      return;
    }
    const list = ids.slice(0,stops), off = sort ? data.off : id => data.waypoints[ids.indexOf(id)]?.distance;
    const far = list.filter(id => !(off(id) <= (id === home?.id ? 3000 : 1000)));
    if (far.length) {
      status.textContent = far[0] === home?.id ? '出發地附近沒有道路，請改選車站。' : far.map(id => byId.get(id).short).join('、') + '沒有一公里內的可用道路。請改選鄰近入口，原行程已保留。';
      return;
    }
    if (sort) {
      const matrix = list.map(a => list.map(b => a === b ? 0 : data.cost(a,b)[0]));
      if (matrix.flat().includes(Infinity)) {
        status.textContent = '有站點無法互通，請確認跨海路段或道路限制。未變更行程。';
        return;
      }
      const {order} = driveOrder(matrix,$('lockEnd').checked,round && matrix.map(row => row[0]));
      const next = order.map(i => list[i]);
      const method = stops <= 14 ? '最短預估車程' : '近似建議（超過 14 站）';
      // 兩種站序都照實際道路算一次，數字才會和「計算車程」一致
      const total = async path => { const r = await askRoute(path,active); if (r.code !== 'Ok') throw Error(); return r.routes[0].duration; };
      const before = await total(ids), after = await total([...next,...ids.slice(stops)]);
      if (!active()) return;
      if (after >= before - 0.01) {
        status.textContent = method + ' · ' + driveTime(before) + '，未找到更快的順序。';
        return;
      }
      proposal = next.filter(id => byId.has(id));
      const saving = Math.floor((before-after)/60);
      status.textContent = method + ' · ' + driveTime(before) + ' → ' + driveTime(after) +
        '，可省' + (saving ? '約 ' + driveTime(saving*60) : '不到 1 分') + '。\n' + proposal.map(id => byId.get(id).short).join(' → ');
      $('driveApply').hidden = false;
    } else {
      const route = data.routes[0];
      if (route.legs.length !== ids.length-1 || !route.geometry?.coordinates?.length ||
          ![route,...route.legs].every(x => Number.isFinite(x.duration) && Number.isFinite(x.distance))) throw Error();
      renderDriveRoute(ids,route);
      const offsets = driveIds().flatMap(id => off(id) >= 100 ? [byId.get(id).short + '約 ' + Math.round(off(id)) + ' 公尺'] : []);
      status.textContent = [offsets.length ? '景點與道路有落差，請確認入口。' + offsets.join('、') : '依路網估算，不含即時路況。',
        route.extra >= 300 && '山路改用公布的車程換算，比路網多算 ' + driveTime(route.extra) + '。',
        route.hwy8 && '會走台 8 線大禹嶺到太魯閣一帶，出發前先查放行時段。'].filter(Boolean).join('\n');
      $('driveResult').hidden = false;
    }
  } catch (error) {
    if (active()) status.textContent = /^[一-龥]/.test(error.message) ? error.message : '道路服務暫時無法回應。請稍後重試，或使用下方 Google 地圖導航。';
  } finally {
    if (token === requestId) {
      if (useLive) {
        $('trafficRefresh').disabled=false;
        lastLive=Date.now();
        scheduleTraffic();
      }
      $('driveRoute').disabled = false;
      $('driveSort').disabled = driveCount() < 3;
    }
  }
}
$('tripFrom').innerHTML = '<option value="">不設，從第一站算起</option><option value="here">我的位置</option>' + startOptions;
$('tripFrom').onchange = () => {
  ownStart($('tripFrom').value,!!sharedStops);
  setStart($('tripFrom').value);
  WX?.followStart();
  renderTrip();
};
$('tripReturn').onchange = () => {
  if (!sharedStops) patchPlan({back:$('tripReturn').checked});
  resetDrive();
};
$('driveRoute').onclick = () => queryDrive(false);
$('driveSort').onclick = () => queryDrive(true);
$('lockEnd').onchange = () => {
  if ($('trafficOn').checked && liveSort) { queryDrive(true); return; }
  if (proposal) {
    proposal = null;
    $('driveApply').hidden = true;
    $('driveMessage').textContent = '終點條件已變更，請重新排序。';
  }
};
$('driveApply').onclick = () => {
  if (!proposal || sharedStops) return;
  if ($('trafficOn').checked && Date.now()-lastLive>=120000) { queryDrive(true,true); return; }
  saveStops(proposal);
  queryDrive($('trafficOn').checked);
};
$('driveTarget').onchange = selectDestination;
$('driveLive').onclick = () => setTraffic($('driveFrame').hidden);
$('drive').ontoggle = () => { if (!$('drive').open) setTraffic(false); };
tripDialog.addEventListener('close', () => setTraffic(false));
$('driveMap').onclick = () => previewTrip(drivePath);

const tripPins = [];
function endPreview() {
  if ($('tripBack').hidden) return;
  clearSpeedLine();
  tripPins.splice(0).forEach(pin => pin.remove());
  if (map.getLayer('trip-path')) map.removeLayer('trip-path');
  if (map.getSource('trip-path')) map.removeSource('trip-path');
  $('driveCredit').hidden = true;
  $('tripBack').hidden = true;
  if (location.hash.startsWith('#trip=')) history.replaceState(null,'',location.pathname + location.search);
}
$('tripMap').onclick = () => previewTrip(null);
function previewTrip(path) {
  const ids = sharedStops || savedStops;
  tripDialog.close();
  if (isMobile()) setSheet(false);
  stopTour();
  stopRide();
  closeProfile();
  closeCard();
  const points = ids.map(id => tripPoint(byId.get(id)));
  const bounds = new maplibregl.LngLatBounds();
  points.forEach((point,i) => {
    bounds.extend(point);
    const element = document.createElement('div');
    element.className = 'trip-pin';
    element.textContent = i+1;
    tripPins.push(new maplibregl.Marker({element}).setLngLat(point).addTo(map));
  });
  if (path && fromKey()) {
    const element = document.createElement('div');
    element.className = 'trip-pin start';
    element.textContent = '起';
    tripPins.push(new maplibregl.Marker({element}).setLngLat(tripPoint(home)).addTo(map));
  }
  $('driveCredit').hidden = !path;
  $('tripBack').textContent = path ? '道路預覽 · 返回行程' : '返回行程';
  if (path) path.forEach(point => bounds.extend(point));
  if (path || points.length > 1) {
    map.addSource('trip-path',{type:'geojson',data:{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:path || points}}});
    map.addLayer({id:'trip-path',type:'line',source:'trip-path',paint:path
      ? {'line-color':speedLine?'#132830':'#63ffe0','line-width':speedLine?8:5}
      : {'line-color':'#ffcb62','line-width':3,'line-dasharray':[2,2]}});
  }
  $('tripBack').hidden = false;
  history.replaceState(null,'',tripHash(ids));
  map.stop();
  map.setPadding(viewPadding());
  if (path && speedLine) { showSpeedLine(); fitDrive(); }
  else if (!path && points.length === 1) map.easeTo({center:points[0],zoom:11,pitch:0});
  else map.fitBounds(bounds,{padding:{top:clamp(innerHeight*0.16,64,120),bottom:64,left:30,right:30},maxZoom:12,pitch:0,linear:true}); // 讓開上方的搜尋列與返回鈕
};
$('tripBack').onclick = () => {
  const road=!$('driveCredit').hidden;
  openTrip(sharedStops);
  if (road && !$('driveResult').hidden) {
    $('driveMap').focus({preventScroll:true});
    $('driveTotal').scrollIntoView({block:'center'});
  }
};
syncTripButtons();

// ---------------------------------------------------------------- 搜尋
const searchDlg = $('search'), searchInput = $('searchInput'), searchList = $('searchResults');
let searchItems = [], searchSel = 0;
const SEARCH_PICKS = ['yushan', 'taroko_gorge', 'sunmoonlake', 'alishan_clouds', 'hsinchu_sp', 'suhua_qingshui'];

const BIKE_WORDS = ['環島', '自行車', '單車', '腳踏車', '1號線', '一號線', '騎車', 'bike', 'cycling'];

function openSearch() {
  if (searchDlg.open) return;
  searchDlg.showModal();
  searchInput.value = '';
  runSearch('');
  searchInput.focus();
  // 百岳與步道名稱也可搜尋：背景載入，到了就重跑一次
  for (const kind of ['peaks', 'hike']) {
    if (travel.data[kind]) continue;
    useTravel().then((t) => t.loadTravel(kind)).then(() => { if (searchDlg.open) runSearch(searchInput.value); }).catch(() => {});
  }
}

function runSearch(q) {
  const k = q.trim().toLowerCase();
  let items;
  if (!k) {
    items = [
      ...SEARCH_PICKS.map((id) => ({ kind: 'spot', s: byId.get(id) })),
      { kind: 'bike' },
      ...TOURS.slice(1, 4).map((t) => ({ kind: 'tour', t })),
    ];
  } else {
    const scored = [];
    for (const s of SPOTS) {
      let sc = 0;
      const sh = s.short.toLowerCase(), nm = s.name.toLowerCase();
      if (sh.startsWith(k)) sc = 5; else if (sh.includes(k)) sc = 4; else if (nm.includes(k)) sc = 3;
      else if (s.badge.toLowerCase().includes(k) || s.metric.toLowerCase().includes(k)) sc = 2;
      else if (s.desc.toLowerCase().includes(k) || GROUPS[s.group].label === k) sc = 1;
      if (sc) scored.push({ kind: 'spot', s, sc });
    }
    for (const t of TOURS) {
      if (t.title.toLowerCase().includes(k) || t.blurb.toLowerCase().includes(k)) scored.push({ kind: 'tour', t, sc: 3.5 });
    }
    if (BIKE_WORDS.some((w) => w.includes(k) || k.includes(w))) scored.push({ kind: 'bike', sc: 4.5 });
    for (const p of travel.data.peaks?.peaks || []) {
      const nm = p.name.toLowerCase();
      const sc = nm.startsWith(k) ? 4.8 : nm.includes(k) ? 4.2 : p.alias.some((a) => a.includes(k)) ? 3.6 : k === '百岳' || p.routes.some((r) => r.includes(k)) ? 1.2 : 0;
      if (sc) scored.push({ kind: 'peak', p, sc });
    }
    for (const t of travel.data.hike?.trails || []) {
      const nm = t.name.toLowerCase();
      const sc = nm.startsWith(k) ? 4.6 : nm.includes(k) ? 4 : `${t.sys} ${t.sub}`.includes(k) ? 2 : t.pos.includes(k) ? 1.5 : 0;
      if (sc) scored.push({ kind: 'trail', t, sc });
    }
    items = scored.sort((a, b) => b.sc - a.sc).slice(0, 12);
  }
  searchItems = items;
  searchSel = 0;
  searchList.replaceChildren();
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = `找不到「${q}」。試試「玉山」、「濕地」或「科學園區」。`;
    searchList.append(li);
    return;
  }
  items.forEach((it, i) => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.id = `sr-${i}`;
    li.innerHTML = '<span class="dot"></span><span class="nm"></span><span class="kind"></span><span class="sub"></span>';
    const set = (dot, nm, kind, sub) => {
      li.querySelector('.dot').style.background = dot;
      li.querySelector('.nm').textContent = nm;
      li.querySelector('.kind').textContent = kind;
      li.querySelector('.sub').textContent = sub;
    };
    if (it.kind === 'spot') {
      set(GROUPS[it.s.group].color, it.s.short, GROUPS[it.s.group].label, it.s.name === it.s.short ? it.s.badge : it.s.name);
    } else if (it.kind === 'bike') {
      set('#e9b44c', '自行車環島 1 號線', '旅遊專項', '全線距離、爬坡、每日行程與補給點');
    } else if (it.kind === 'peak') {
      set('#f2c46d', it.p.name, `百岳 #${it.p.rank}`, `${fmtInt(it.p.h)} m · ${it.p.range.join('・')}`);
    } else if (it.kind === 'trail') {
      set(DIF_COLORS[it.t.dif] || '#ccc', it.t.name, `步道 · ${it.t.dif} 級`, `${it.t.pos} · ${it.t.lenText || ''}`);
    } else {
      li.querySelector('.dot').style.background = '#e9b44c';
      li.querySelector('.nm').textContent = it.t.title;
      li.querySelector('.kind').textContent = `路線 · ${it.t.stops.length} 站`;
      li.querySelector('.sub').textContent = it.t.blurb;
    }
    li.addEventListener('mousemove', () => { if (searchSel !== i) markSearch(i, false); });
    li.addEventListener('click', () => chooseSearch(i));
    searchList.append(li);
  });
  markSearch(0);
}

// 只有鍵盤移動才捲動清單；滑鼠停在邊緣項目時不自動捲動
function markSearch(i, scroll = true) {
  searchSel = i;
  [...searchList.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
  searchInput.setAttribute('aria-activedescendant', `sr-${i}`);
  if (scroll) searchList.children[i]?.scrollIntoView({ block: 'nearest' });
}

function chooseSearch(i) {
  const it = searchItems[i];
  if (!it) return;
  searchDlg.close();
  if (isMobile()) setSheet(false);
  if (it.kind === 'spot') { stopTour(); selectSpot(it.s); }
  else if (it.kind === 'tour') startTour(it.t, 0);
  else if (it.kind === 'bike') { stopTour(); stopRide(); openTravelThen('bike', () => map.flyTo({ ...HOME(), padding: viewPadding(), speed: 1.2 })); }
  else if (it.kind === 'peak') { stopTour(); openTravelThen('peaks', (t) => t.selectPeak(it.p)); }
  else if (it.kind === 'trail') { stopTour(); openTravelThen('hike', (t) => t.selectTrail(it.t)); }
}

searchInput.addEventListener('input', () => runSearch(searchInput.value));
searchInput.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return; // 注音等輸入法選字中
  if (e.key === 'ArrowDown') { e.preventDefault(); markSearch(Math.min(searchItems.length - 1, searchSel + 1)); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); markSearch(Math.max(0, searchSel - 1)); }
  else if (e.key === 'Enter') { e.preventDefault(); chooseSearch(searchSel); }
});
searchDlg.addEventListener('click', (e) => { if (e.target === searchDlg) searchDlg.close(); });
$('searchOpen').addEventListener('click', openSearch);

// ---------------------------------------------------------------- 匯出、分享、提示
let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2400);
}

function shareUrl() {
  const base = location.origin + location.pathname;
  if (tour.def) return base + tourHash(tour.def);
  if (!$('tripBack').hidden) return base + tripHash(sharedStops || savedStops);
  // 海嘯模擬算完才會寫入網址、清除時移除；之後又選了導覽點等，網址已換成那一項
  if (tsu.on && location.hash.startsWith('#tsunami=')) return base + location.hash;
  if (vs.on && location.hash.startsWith('#view=')) return base + location.hash;
  if (sm.on && location.hash.startsWith('#sunmap=')) return base + location.hash;
  if (bs.on && location.hash.startsWith('#basin=')) return base + location.hash;
  if (profile.section && !profileEl.hidden) return `${base}#section=${profile.section}`;
  if (state.current) return `${base}#spot=${state.current.id}`;
  if (travel.sel) return `${base}${T.travelHash()}`;
  const c = map.getCenter();
  return `${base}#cam=${c.lng.toFixed(4)},${c.lat.toFixed(4)},${map.getZoom().toFixed(2)},${map.getBearing().toFixed(0)},${map.getPitch().toFixed(0)}`;
}

async function share() {
  const wx = WX?.mode();
  const url = shareUrl() + (wx ? `&wx=${wx}` : '');
  const title = url.includes('#tsunami=') ? '海嘯走時模擬｜台灣 3D 地景' : state.current ?`${state.current.short}｜台灣 3D 地景` : travel.sel ? `${$('cardTitle').textContent}｜台灣 3D 地景` : '台灣 3D 地景';
  if (navigator.share && isMobile()) {
    try { await navigator.share({ title, url }); return; } catch { /* 使用者取消時改複製 */ }
  }
  try { await navigator.clipboard.writeText(url); toast('已複製分享連結'); } catch { prompt('複製這個連結：', url); }
}

function exportShot() {
  map.once('render', () => {
    const src = map.getCanvas();
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const ctx = c.getContext('2d');
    try { ctx.drawImage(src, 0, 0); } catch (err) { console.warn(err); toast('目前畫面無法匯出'); return; }
    const k = c.width / src.clientWidth;
    const h = 64 * k;
    const grad = ctx.createLinearGradient(0, c.height - h * 1.6, 0, c.height);
    grad.addColorStop(0, 'rgba(8,10,14,0)');
    grad.addColorStop(1, 'rgba(8,10,14,0.85)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, c.height - h * 1.6, c.width, h * 1.6);
    ctx.fillStyle = '#ece8e1';
    ctx.font = `700 ${20 * k}px "Noto Serif TC", serif`;
    ctx.fillText(state.current ? `${state.current.short} · 台灣 3D 地景` : travel.sel ? `${$('cardTitle').textContent} · 台灣 3D 地景` : '台灣 3D 地景', 22 * k, c.height - 30 * k);
    ctx.fillStyle = 'rgba(236,232,225,0.65)';
    ctx.font = `${11 * k}px ui-monospace, monospace`;
    ctx.fillText(`影像 Esri, Maxar, Earthstar Geographics · 地形 Mapzen Terrarium / AWS · 地名 © OpenStreetMap${WX?.mode() ? ' · 天氣 中央氣象署' : ''}`, 22 * k, c.height - 12 * k);
    c.toBlob((blob) => {
      if (!blob) { toast('目前畫面無法匯出'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `taiwan-3d-${state.current?.id || 'view'}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('已匯出 PNG');
    }, 'image/png');
  });
  map.triggerRepaint();
}

// ---------------------------------------------------------------- 面板、抽屜
function setTab(name, focus = false) {
  document.querySelectorAll('.tabs [role=tab]').forEach((t) => {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    if (on && focus) t.focus();
    $(`pane-${t.dataset.tab}`).hidden = !on;
  });
  if (name === 'spots') markListCurrent();
  if (name === 'travel') setTravelMode(travel.mode);
  else syncTravelLayers();
}

function setSheet(open) {
  document.body.classList.toggle('sheet-open', open);
  $('sheetHandle').setAttribute('aria-expanded', String(open));
  syncInert();
  // 地圖中心移到抽屜以外的可視範圍；呼叫端接著飛行時 relayout 會自己略過
  if (isMobile()) setTimeout(relayout, 60);
}

// 手機抽屜可以上下滑：跟著手指移動，放開時依位置與速度決定開合。移動不到 8 px 仍算點按
function bindSheetDrag() {
  let start = null, last = null, dragged = false;
  const hiddenBy = () => panelEl.offsetHeight - $('sheetHandle').offsetHeight - document.querySelector('.tabs').offsetHeight;
  for (const el of [$('sheetHandle'), document.querySelector('.tabs')]) {
    el.addEventListener('pointerdown', (e) => { dragged = false; start = isMobile() && e.isPrimary ? { y: e.clientY, base: document.body.classList.contains('sheet-open') ? 0 : hiddenBy() } : null; });
    el.addEventListener('pointermove', (e) => {
      if (!start || (!dragged && Math.abs(e.clientY - start.y) < 8)) return;
      if (!dragged) { dragged = true; el.setPointerCapture(e.pointerId); panelEl.classList.add('dragging'); }
      const at = clamp(start.base + e.clientY - start.y, 0, hiddenBy());
      last = { at, v: last && e.timeStamp > last.t ? (e.clientY - last.y) / (e.timeStamp - last.t) : 0, y: e.clientY, t: e.timeStamp };
      panelEl.style.transform = `translateY(${at}px)`;
    });
    const end = () => {
      if (!start) return;
      start = null;
      if (!dragged) return;
      panelEl.classList.remove('dragging');
      panelEl.style.transform = '';
      setSheet(Math.abs(last.v) > 0.4 ? last.v < 0 : last.at < hiddenBy() / 2);
      last = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    // 拖曳放開後瀏覽器仍會送出 click，攔下來才不會又切換一次
    el.addEventListener('click', (e) => { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true);
  }
}

function togglePanel() {
  setPanelCollapsed(!document.body.classList.contains('panel-collapsed'));
  // 結果面板開著時使用者自己收合或展開：這次不再自動收，關面板時也不替使用者展開
  if (!profileEl.hidden) { panelAuto.user = true; panelAuto.collapsed = false; profileUnder(); }
  setTimeout(() => relayout(), 60);
}

// 看不見的面板內容不能被 Tab 或輔助技術進入：桌面收合時整個面板 inert；
// 手機抽屜收合時只露出把手與分頁，其餘內容 inert。
function syncInert() {
  const body = document.body.classList;
  const hiddenContent = isMobile() ? !body.contains('sheet-open') : body.contains('panel-collapsed');
  panelEl.inert = !isMobile() && hiddenContent;
  for (const el of panelEl.querySelectorAll('.pane, .panel-foot')) el.inert = isMobile() && hiddenContent;
}

// 工具列與快捷鍵的鏡頭操作會中斷飛行，先暫停路線
function cameraAction(fn) {
  return () => { pauseTour(); pauseRide(); stopOrbit(); fn(); };
}

// role="radio" 群組支援方向鍵切換（roving tabindex）
function bindRadioGroup(selector) {
  const items = [...document.querySelectorAll(selector)];
  const sync = () => items.forEach((b) => (b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1));
  items.forEach((b, i) => {
    b.addEventListener('click', () => setTimeout(sync));
    b.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const n = items[(i + d + items.length) % items.length];
      n.click();
      n.focus();
    });
  });
  sync();
}

function goHome() {
  endPreview();
  stopTour(); stopOrbit(); stopRide();
  map.flyTo({ ...HOME(), padding: viewPadding(), speed: 1.1, curve: 1.4 });
}

// ---------------------------------------------------------------- 綁定 UI
function bindUI() {
  document.querySelectorAll('.tabs [role=tab]').forEach((t, i, all) => {
    t.addEventListener('click', () => { setTab(t.dataset.tab); if (isMobile()) setSheet(true); });
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const n = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
      setTab(n.dataset.tab, true);
    });
  });
  bindSheetDrag();
  $('sheetHandle').addEventListener('click', () => setSheet(!document.body.classList.contains('sheet-open')));
  $('panelToggle').addEventListener('click', togglePanel);
  $('brandHome').addEventListener('click', goHome);

  document.querySelectorAll('#basemapSeg button').forEach((b) => b.addEventListener('click', () => { state.base = b.dataset.base; applyBase(); }));
  document.querySelectorAll('#overlayToggles input').forEach((inp) => {
    inp.addEventListener('change', () => applyOverlay(inp.dataset.overlay, inp.checked));
  });
  // setTerrain 會重建地形與 render-to-texture 資源，拖動時每個畫格最多套用一次
  let exagFrame = 0;
  $('exag').addEventListener('input', (e) => {
    state.exaggeration = +e.target.value;
    $('exagOut').textContent = `${state.exaggeration.toFixed(1)}×`;
    if (exagFrame) return;
    exagFrame = requestAnimationFrame(() => {
      exagFrame = 0;
      map.setTerrain({ source: state.base === 'ocean' ? 'dem-raw' : 'dem-flat', exaggeration: state.exaggeration });
    });
  });
  $('sun').addEventListener('input', (e) => { state.sunMinutes = +e.target.value; applySun(); SM?.onSun('time'); });
  for (const el of [$('sun'), $('seasonSeg')]) for (const ev of ['pointerdown', 'focusin']) el.addEventListener(ev, warmNight, { once: true });
  document.querySelectorAll('#seasonSeg button').forEach((b) => b.addEventListener('click', () => {
    state.season = b.dataset.season;
    document.querySelectorAll('#seasonSeg button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    applySun();
    SM?.onSun('date');
  }));
  $('sunShade').addEventListener('change', (e) => {
    const on = e.target.checked;
    useSunshade().then((m) => m.setShade(on), (err) => {
      console.warn('[sunshade]', err);
      e.target.checked = false;
      sm.shade = false;
      toast('山影載入失敗，請稍後再試');
    });
  });
  $('sunMapBtn').addEventListener('click', () => openSunMap((m) => m.openHours()));
  $('qCatalog').addEventListener('change', (e) => setCatalog(e.target.checked));
  $('qPlates').addEventListener('change', (e) => setPlates(e.target.checked));
  $('qPlay').addEventListener('click', () => (quake.playing ? stopQuakes() : playQuakes()));
  let qFrame = 0;
  $('qTime').addEventListener('input', (e) => {
    stopQuakes();
    const v = +e.target.value;
    quake.T = v >= +e.target.max - 0.005 ? Infinity : v;
    if (!qFrame) qFrame = requestAnimationFrame(() => { qFrame = 0; pushCatalog(); });
  });
  document.querySelectorAll('#qMagSeg button').forEach((b) => b.addEventListener('click', () => {
    quake.minMag = +b.dataset.mag;
    document.querySelectorAll('#qMagSeg button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    pushCatalog();
  }));
  document.querySelectorAll('#qSections button').forEach((b) => b.addEventListener('click', () => openSection(b.dataset.section)));
  $('qLatest').addEventListener('click', flyToLatestQuake);
  $('sea').addEventListener('input', (e) => { state.sea = +e.target.value; applySea(); });
  document.querySelectorAll('#seaPresets button').forEach((b) => b.addEventListener('click', () => {
    state.sea = +b.dataset.sea;
    $('sea').value = state.sea;
    applySea();
    if (state.sea !== 0 && map.getZoom() > 9) map.flyTo({ ...HOME(), padding: viewPadding() });
  }));
  $('cloud').addEventListener('input', (e) => { state.cloud = +e.target.value; applyCloud(); });
  document.querySelectorAll('#cloudPresets button').forEach((b) => b.addEventListener('click', () => {
    state.cloud = +b.dataset.cloud;
    $('cloud').value = state.cloud;
    applyCloud();
  }));

  $('cardClose').addEventListener('click', () => { stopTour(); closeCard(); });
  $('cardPrev').addEventListener('click', () => (travel.sel && !tour.def ? T.travelStep(-1) : stepSpot(-1)));
  $('cardNext').addEventListener('click', () => (travel.sel && !tour.def ? T.travelStep(1) : stepSpot(1)));
  $('cardOrbit').addEventListener('click', () => (orbit.on ? stopOrbit() : startOrbit()));
  $('cardProfile').addEventListener('click', () => (travel.sel ? T.travelProfile() : state.current && profileForSpot(state.current)));
  $('cardSkyline').addEventListener('click', () => {
    const target = travel.sel?.kind === 'peak' ? T?.peakByRank(travel.sel.rank) : state.current;
    if (target) openSkyline(target);
  });
  $('cardView').addEventListener('click', () => {
    const target = travel.sel?.kind === 'peak' ? T?.peakByRank(travel.sel.rank) : state.current;
    if (target) openViewshed((m) => m.runTarget(target));
  });
  $('cardRide').addEventListener('click', () => {
    if (!travel.sel && travel.customRide) travel.customRide();
  });
  $('cardShare').addEventListener('click', share);

  $('tHome').addEventListener('click', goHome);
  $('tCompass').addEventListener('click', cameraAction(() => map.easeTo({ bearing: 0, duration: 700 })));
  $('tZoomIn').addEventListener('click', cameraAction(() => map.zoomIn()));
  $('tZoomOut').addEventListener('click', cameraAction(() => map.zoomOut()));
  $('tPitch').addEventListener('click', cameraAction(() => map.easeTo({ pitch: map.getPitch() > 8 ? 0 : 60, duration: 900 })));
  $('tOrbit').addEventListener('click', () => (orbit.on ? stopOrbit() : startOrbit()));
  // 面板被海嘯、可視範圍等工具占用時「地形剖面」不是按下狀態（openToolPanel），按它改開直線剖面
  $('tProfile').addEventListener('click', () => (profileEl.hidden || rain.picking || $('tProfile').getAttribute('aria-pressed') === 'false' ? startPicking() : closeProfile()));
  $('tWeather').addEventListener('click', () => setWeather($('tWeather').getAttribute('aria-pressed') === 'true' ? null : 'temp'));
  $('cardNow').addEventListener('click', (e) => { if (e.target.id === 'cardNowMap') setWeather('temp'); });
  $('wxClose').addEventListener('click', () => { setWeather(null); $('tWeather').focus(); });
  document.querySelectorAll('[data-wx]').forEach((b) => b.addEventListener('click', () => setWeather(b.dataset.wx)));
  $('tRain').addEventListener('click', () => (rain.picking ? closeProfile() : startRainPicking()));
  // 模組第一次下載中（按鈕已顯示按下）再按一次就取消
  const loading = (id, mod) => !mod && $(id).getAttribute('aria-pressed') === 'true';
  $('tWave').addEventListener('click', () => (tsu.picking || tsu.on || loading('tWave', W) ? closeProfile() : openTsunami((m) => m.startPicking())));
  $('tView').addEventListener('click', () => (vs.picking || vs.on || loading('tView', V) ? closeProfile() : openViewshed((m) => m.startPicking())));
  $('tBasin').addEventListener('click', () => (bs.picking || bs.on || loading('tBasin', BS) ? closeProfile() : openBasin((m) => m.startPicking())));
  $('tShot').addEventListener('click', exportShot);
  $('tShare').addEventListener('click', share);
  $('tFull').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => toast('瀏覽器不允許全螢幕'));
  });
  $('profileClose').addEventListener('click', closeProfile);
  $('profileChart').addEventListener('keydown', profileKey);
  $('profileChart').addEventListener('blur', () => profile.hideCursor?.());
  // 滑鼠或觸控點剖面不搶走焦點，全站左右鍵（切換導覽點、每日行程）照舊；用 Tab 進來才是鍵盤 slider
  $('profileChart').addEventListener('mousedown', (e) => { if (document.activeElement !== e.currentTarget) e.preventDefault(); });

  $('pPlay').addEventListener('click', () => (ride.on ? (ride.playing ? T.pauseRide() : T.resumeRide()) : tour.playing ? pauseTour() : resumeTour()));
  $('pPrev').addEventListener('click', () => (ride.on ? T.rideStep(-1) : tourStep(-1)));
  $('pNext').addEventListener('click', () => (ride.on ? T.rideStep(1) : tourStep(1)));
  $('pStop').addEventListener('click', () => (ride.on ? stopRide() : stopTour()));
  $('pSpeed').addEventListener('click', () => ride.on && T.setRideSpeed((ride.speedIdx + 1) % T.RIDE_SPEEDS.length));

  // 旅遊專項：其餘控制項由 travel.js 載入時綁定；載入前按到的按鈕先記下，載入後重放
  document.querySelectorAll('#travelSeg button').forEach((b) => b.addEventListener('click', () => setTravelMode(b.dataset.mode)));
  $('pane-travel').addEventListener('click', (e) => {
    const b = !T && e.target.closest('button');
    if (b && !b.closest('#travelSeg') && !b.closest('#gpxBar')) travelEarlyClicks.push(b);
  }, true);
  $('gpxImportBtn').addEventListener('click', () => $('gpxFile').click());
  $('gpxFile').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    await importGpxText(await f.text(), f.name);
    e.target.value = '';
  });
  $('gpxDemoBtn').addEventListener('click', () => importGpxText(DEMO_GPX, '能高安東軍縱走'));
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; $('dropVeil').hidden = false; }
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) { dragDepth = 0; $('dropVeil').hidden = true; }
  });
  window.addEventListener('drop', async (e) => {
    dragDepth = 0;
    $('dropVeil').hidden = true;
    const f = [...(e.dataTransfer?.files || [])].find((x) => /\.gpx$/i.test(x.name) || x.type.includes('xml'));
    if (!f) return;
    e.preventDefault();
    await importGpxText(await f.text(), f.name);
  });
  $('aboutOpen').addEventListener('click', () => $('about').showModal());

  document.addEventListener('keydown', (e) => {
    if (tripDialog.open) return;
    const tag = e.target.tagName;
    // 焦點在滑桿、核取方塊、選項鈕上時只放行 Esc（關面板、停止飛覽）；方向鍵與字母快捷鍵仍留給控制項本身
    const typing = (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable)
      && !(e.key === 'Escape' && tag === 'INPUT' && /^(range|checkbox|radio)$/.test(e.target.type));
    if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) { e.preventDefault(); openSearch(); return; }
    if (typing || searchDlg.open || $('about').open || e.ctrlKey || e.metaKey || e.altKey) return;
    const onMap = e.target.classList?.contains('maplibregl-canvas');
    if (e.key === 'Escape') {
      if (ride.on) stopRide();
      else if (profile.picking || !profileEl.hidden) closeProfile();
      else if (tour.def) stopTour();
      else if (!cardEl.hidden) closeCard();
      return;
    }
    if (e.key === ' ' && tsu.on && W && tag !== 'BUTTON' && !profileEl.hidden) { e.preventDefault(); W.togglePlay(); return; }
    if (e.key === ' ' && ride.on && tag !== 'BUTTON') { e.preventDefault(); ride.playing ? T.pauseRide() : T.resumeRide(); return; }
    if (e.key === ' ' && tour.def && tag !== 'BUTTON') { e.preventDefault(); tour.playing ? pauseTour() : resumeTour(); return; }
    if (!onMap && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && (tour.def || state.current || travel.sel) && tag !== 'BUTTON' && e.target.getAttribute?.('role') !== 'tab') {
      e.preventDefault();
      const delta = e.key === 'ArrowRight' ? 1 : -1;
      if (travel.sel && !tour.def) T.travelStep(delta); else stepSpot(delta);
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'h') goHome();
    else if (k === 'n') $('tCompass').click();
    else if (k === 'p') $('tPitch').click();
    else if (k === 'o') $('tOrbit').click();
    else if (k === 'r') $('tRain').click();
    else if (k === 't') $('tWave').click();
    else if (k === 'v') $('tView').click();
    else if (k === 'w') $('tBasin').click();
    else if (k === 'f') $('tFull').click();
  });

  bindRadioGroup('#basemapSeg [role=radio]');
  bindRadioGroup('#seasonSeg [role=radio]');
  bindRadioGroup('#wxPaneSeg [role=radio]');
  bindRadioGroup('#wxSeg [role=radio]');
  bindRadioGroup('#qMagSeg [role=radio]');
  bindRadioGroup('#travelSeg [role=radio]');
  bindRadioGroup('#bikeDirSeg [role=radio]');
  syncInert();
  mobileMQ.addEventListener('change', () => { syncInert(); relayout(0); });
  let resizeTimer = 0;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (fitToolPanel()) relayout(); }, 150); });
}

// ---------------------------------------------------------------- 地圖互動
function bindMap() {
  let hoverId = null;
  const setHover = (id) => {
    if (hoverId === id) return;
    if (hoverId !== null) map.setFeatureState({ source: 'spots', id: hoverId }, { hover: false });
    hoverId = id;
    if (id !== null) map.setFeatureState({ source: 'spots', id }, { hover: true });
    map.getCanvas().style.cursor = id !== null ? 'pointer' : '';
  };
  for (const layer of ['spots-dot', 'spots-label-major', 'spots-label']) {
    map.on('mousemove', layer, (e) => { if (!profile.picking) setHover(e.features[0].id); });
    map.on('mouseleave', layer, () => setHover(null));
  }

  map.on('click', (e) => {
    if (tsu.picking) { W?.pick(e.lngLat); return; }
    if (vs.picking) { V?.pick(e.lngLat); return; }
    if (bs.picking) { BS?.pick(e.lngLat); return; }
    if (sm.on) SM?.hover(e.lngLat); // 手機沒有游標：點一下讀日照時數，不擋原本的點選
    if (bs.on) BS?.hover(e.lngLat); // 同上：點一下讀上游集水面積
    if (rain.picking) { traceRaindrop(e.lngLat); return; }
    if (profile.picking) { pickPoint(e.lngLat); return; }
    const pad = isMobile() ? 14 : 6;
    const hits = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ['spots-dot', 'spots-label-major', 'spots-label'] });
    if (hits.length) {
      stopTour();
      selectSpot(byId.get(hits[0].properties.id));
      return;
    }
    // 旅遊專項：百岳、步道、每日終點、沿線設施
    if (T?.mapClick([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]])) return;
    if (WX?.mapClick([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]])) return;
    // 震源圓點：重疊時取規模最大的那筆
    const qHits = quake.on ? map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ['catalog-dot'] }) : [];
    if (qHits.length) {
      const f = qHits.reduce((a, b) => (b.properties.m > a.properties.m ? b : a));
      showQuakePopup(quake.list[f.properties.i]);
      return;
    }
    // 手機沒有游標：點一下讀座標與海拔。開著氣溫圖或觀星圖時桌面也能點，多一行推估氣溫或光害
    const phone = isMobile();
    if (phone || ['temp', 'star'].includes(WX?.mode())) {
      if (phone) setSheet(false);
      elevationAt(e.lngLat.lng, e.lngLat.lat, clamp(Math.floor(map.getZoom()) + 1, 6, 12)).then((v) => {
        const t = WX?.readingAt(e.lngLat.lng, e.lngLat.lat, v);
        if (!phone && !t) return;
        new maplibregl.Popup({ closeButton: false, offset: 8, maxWidth: '240px' })
          .setLngLat(e.lngLat)
          .setHTML(`${e.lngLat.lat.toFixed(4)}°N ${e.lngLat.lng.toFixed(4)}°E<br>${v < 0 ? '水深' : '海拔'} <b>${fmtInt(Math.abs(v))}</b> m${t ? `<br>${t.startsWith('氣溫') ? '推估' : ''}${t}` : ''}`)
          .addTo(map);
      }).catch(() => {});
    }
  });

  for (const layer of ['catalog-dot', 'peak-dot', 'trail-head', 'trail-line', 'bike-stage', 'bike-poi', 'wx-dot', 'wx-wind', 'wx-label']) {
    map.on('mouseenter', layer, () => { if (!profile.picking) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layer, () => { if (hoverId === null) map.getCanvas().style.cursor = ''; });
  }
  map.on('mousemove', (e) => { updateHudPos(e.lngLat); if (tsu.on) W?.hover(e.lngLat); if (vs.on) V?.hover(e.lngLat); if (sm.on) SM?.hover(e.lngLat); if (bs.on) BS?.hover(e.lngLat); });
  map.on('moveend', () => SM?.onMove());
  map.on('move', updateHudCam);

  // 使用者動手操作就暫停路線、停止環繞
  const userMove = (e) => {
    if (!e.originalEvent) return;
    if (tour.playing) pauseTour('已暫停路線，按空白鍵或播放鍵繼續');
    if (ride.playing) { pauseRide(); toast('已暫停，按播放鍵回到路線上繼續'); }
    stopOrbit();
  };
  map.on('dragstart', userMove);
  map.on('rotatestart', userMove);
  map.on('pitchstart', userMove);
  map.on('zoomstart', userMove); // 雙擊、雙指縮放、地圖焦點下的 +/- 鍵
  map.on('wheel', (e) => { if (tour.playing) pauseTour('已暫停路線，按空白鍵或播放鍵繼續'); pauseRide(); stopOrbit(); });
}

// ---------------------------------------------------------------- 網址狀態
function applyHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.has('wx')) setWeather(h.get('wx')); // 天氣圖層可與其他狀態並存，不影響後面的飛行
  if (h.has('trip')) {
    const ids = h.get('trip').split(',');
    if (validStops(ids)) { openTrip(ids,readLink(h,ids)); return true; }
    toast('行程連結含有重複或未知的站點');
  }
  if (h.has('spot') && byId.has(h.get('spot'))) { selectSpot(byId.get(h.get('spot'))); return true; }
  if (h.has('section') && SECTIONS[h.get('section')]) {
    if (profile.section !== h.get('section')) openSection(h.get('section'));
    return true;
  }
  if (h.has('tsunami')) {
    const v = h.get('tsunami');
    openTsunami((m) => m.openHash(v));
    return true;
  }
  if (h.has('view')) {
    const v = h.get('view');
    openViewshed((m) => m.openHash(v));
    return true;
  }
  if (h.has('sunmap')) {
    const v = h.get('sunmap');
    openSunMap((m) => m.openHash(v));
    return true;
  }
  if (h.has('basin')) {
    const v = h.get('basin');
    openBasin((m) => m.openHash(v));
    return true;
  }
  if (h.has('bike')) {
    openTravelThen('bike', () => { if (!travel.sel) map.flyTo({ ...HOME(), padding: viewPadding(), speed: 1.2 }); });
    return true;
  }
  if (h.has('trail')) {
    const id = h.get('trail');
    openTravelThen('hike', (t) => t.selectTrail(travel.data.hike?.trails.find((x) => x.id === id)));
    return true;
  }
  if (h.has('peak')) {
    const rank = +h.get('peak');
    openTravelThen('peaks', (t) => t.selectPeak(t.peakByRank(rank)));
    return true;
  }
  if (h.has('tour')) {
    const t = TOURS.find((x) => x.id === h.get('tour'));
    if (t) { startTour(t, 0); return true; }
  }
  if (h.has('cam')) {
    const [lng, lat, zoom, bearing, pitch] = h.get('cam').split(',').map(Number);
    if ([lng, lat, zoom].every(Number.isFinite)) {
      map.flyTo({ center: [lng, lat], zoom, bearing: bearing || 0, pitch: pitch || 0, padding: viewPadding(), speed: 1.2 });
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- 啟動
// 瀏覽器重新整理會還原表單值；以畫面上的滑桿為準，避免顯示與地圖狀態不一致。
state.exaggeration = +$('exag').value;
state.sunMinutes = +$('sun').value;
state.sea = +$('sea').value;
state.cloud = +$('cloud').value;
$('sunShade').checked = false; // 山影模組首屏不載入，開關以地圖狀態（未開）為準，不沿用瀏覽器還原的勾選
$('exagOut').textContent = `${state.exaggeration.toFixed(1)}×`;
renderChips();
renderSpotList();
renderTours();
bindUI();

mapReady.then(() => {
  bindMap();
  applyBase();
  applySea();
  applyCloud();
  for (const inp of document.querySelectorAll('#overlayToggles input')) applyOverlay(inp.dataset.overlay, inp.checked);
  updateHudCam();

  let started = false;
  const go = () => {
    if (started) return;
    started = true;
    map.off('render', check);
    foldAttribution();
    $('veil').classList.add('out');
    if (applyHash()) return;
    if (reduceMQ.matches) map.jumpTo({ ...HOME(), padding: viewPadding() });
    else map.flyTo({ ...HOME(), padding: viewPadding(), duration: 4000, curve: 1.5, essential: false });
  };
  // 地球的衛星影像一到就揭幕並起飛，最多等 2.5 秒；其餘圖層在進場途中補上
  const check = () => { if (map.isSourceLoaded('sat')) go(); };
  map.on('render', check);
  setTimeout(go, reduceMQ.matches ? 0 : 2500);
});

addEventListener('hashchange', () => applyHash());

// 方便除錯：在 console 存取 map
window.__tw3d = { map, state, tour, quake, profile, rain, tsu, useTsunami, vs, useViewshed, sm, useSunshade, bs, useBasin, useWeather, travel, ride, SPOTS, TOURS, elevationAt, demTile, sunPosition, nextSunrise, nextSunset, dawnLight, duskLight, computeHorizonSunrise, computeSolarEnvelope, computeSeismogenicMetrics, alpinePhysics, analyzePathGrades, computeLineOfSight, openSkyline, traceRaindrop, importGpxText, demFixes, demGrid, announce };
