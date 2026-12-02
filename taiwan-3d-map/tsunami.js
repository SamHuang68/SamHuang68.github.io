// 海嘯走時模擬（Tsunami Travel Time）：第一次按工具鈕、開情境或地震彈窗時才載入。
// 方法與美國太平洋海嘯警報中心（PTWC）作業用的 TTT 軟體同一原理：惠更斯原理在格網上找最快路徑，
// 波速取長波速度 √(g·h)（海嘯波長遠大於水深）。只算第一波理論到達時間，不算浪高、溢淹，也不判斷會不會引發海嘯。
// 水深沿用網站的 Terrarium 地形圖磚（含海底地形），格網 zoom 6、約 2.2 km 一格。

let map, $, esc, fmtInt, clamp, demTile, openProfile, setProfileMessage, setProfileNote, setProfileSummary,
  prep, toast, isMobile, setSheet, stopTour, stopOrbit, stopRide, stopQuakes, viewPadding, tsu, reduceMQ, EMPTY;

export function init(api) {
  ({ map, $, esc, fmtInt, clamp, demTile, openProfile, setProfileMessage, setProfileNote, setProfileSummary,
    prep, toast, isMobile, setSheet, stopTour, stopOrbit, stopRide, stopQuakes, viewPadding, tsu, reduceMQ, EMPTY } = api);
}

// ---------------------------------------------------------------- 格網：zoom 6 的 3×2 張圖磚，112.5–129.4°E、16.6–27.1°N
const Z = 6, X0 = 52, Y0 = 27, NX = 3, NY = 2, S = 256;
const W = NX * S, H = NY * S, N = W * H, WORLD = S * 2 ** Z;
const R_EARTH = 6371008.8, G = 9.81;
// 沿岸格點的水深是陸地與海面的平均，常只有幾公尺；最淺以 10 m 計波速，避免一格就耽擱數十分鐘
const DMIN = 10;
const lonOf = (gx) => ((X0 * S + gx) / WORLD) * 360 - 180;
const latOf = (gy) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (Y0 * S + gy)) / WORLD))) * 180) / Math.PI;
function gridXY(lon, lat) {
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * WORLD - X0 * S, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD - Y0 * S];
}
const CORNERS = [[lonOf(0), latOf(0)], [lonOf(W), latOf(0)], [lonOf(W), latOf(H)], [lonOf(0), latOf(H)]];
const inGrid = (lon, lat) => lon > CORNERS[0][0] && lon < CORNERS[1][0] && lat < CORNERS[0][1] && lat > CORNERS[2][1];

let gridP = null;
function loadGrid() {
  if (!gridP) {
    const jobs = [];
    for (let ty = 0; ty < NY; ty++) for (let tx = 0; tx < NX; tx++) jobs.push(demTile(Z, X0 + tx, Y0 + ty).then((t) => ({ tx, ty, t })));
    gridP = Promise.all(jobs).then((tiles) => {
      const elev = new Float32Array(N);
      for (const { tx, ty, t } of tiles) {
        if (t.size !== S) throw new Error(`地形圖磚大小 ${t.size}`);
        for (let y = 0; y < S; y++) elev.set(t.h.subarray(y * S, (y + 1) * S), (ty * S + y) * W + tx * S);
      }
      // 每公尺所需秒數（波速倒數）；陸地為 0
      const slow = new Float32Array(N);
      for (let i = 0; i < N; i++) { const d = -elev[i]; slow[i] = d > 0 ? 1 / Math.sqrt(G * Math.max(d, DMIN)) : 0; }
      // 麥卡托格網一格的實際邊長隨緯度變（等角投影，東西與南北相同）
      const rowM = new Float64Array(H);
      for (let y = 0; y < H; y++) rowM[y] = (2 * Math.PI * R_EARTH * Math.cos((latOf(y + 0.5) * Math.PI) / 180)) / WORLD;
      return { elev, slow, rowM };
    });
    gridP.catch(() => { gridP = null; });
  }
  return gridP;
}

// ---------------------------------------------------------------- 最快路徑（Dijkstra，16 個方向）
// 只走上下左右與斜角時，斜向以外的方向會多算到 8%；加上 8 個「馬步」方向後誤差降到 3% 以內。
// 不穿過陸地：斜走時兩側至少一格是海，馬步經過的兩格都要是海。
const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
export function solve(g, seeds) {
  const { slow, rowM } = g;
  // 用 Float64：佇列裡的時間是 Float64，若存成 Float32 會被捨入變小，取出時誤判為過期而跳過（實測均勻水深只擴散約 400 格）
  const T = new Float64Array(N).fill(Infinity);
  let cap = N * 2, hi = new Int32Array(cap), hk = new Float64Array(cap), n = 0;
  const push = (i, k) => {
    if (n === cap) {
      cap *= 2;
      const a = new Int32Array(cap); a.set(hi); hi = a;
      const b = new Float64Array(cap); b.set(hk); hk = b;
    }
    let c = n++;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (hk[p] <= k) break;
      hi[c] = hi[p]; hk[c] = hk[p]; c = p;
    }
    hi[c] = i; hk[c] = k;
  };
  for (const i of seeds) if (slow[i] > 0 && T[i] > 0) { T[i] = 0; push(i, 0); }
  while (n) {
    const i = hi[0], k = hk[0];
    n--;
    if (n) {
      const li = hi[n], lk = hk[n];
      let c = 0;
      for (;;) {
        let l = 2 * c + 1;
        if (l >= n) break;
        if (l + 1 < n && hk[l + 1] < hk[l]) l++;
        if (hk[l] >= lk) break;
        hi[c] = hi[l]; hk[c] = hk[l]; c = l;
      }
      hi[c] = li; hk[c] = lk;
    }
    if (k > T[i]) continue;
    const x = i % W, y = (i - x) / W, si = slow[i];
    for (let q = 0; q < 16; q++) {
      const dx = NB[q][0], dy = NB[q][1], xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const j = yy * W + xx, sj = slow[j];
      if (!(sj > 0)) continue;
      let s;
      if (q < 4) s = (si + sj) / 2;
      else if (q < 8) {
        if (!(slow[y * W + xx] > 0) && !(slow[yy * W + x] > 0)) continue;
        s = (si + sj) / 2;
      } else {
        // 馬步經過的兩格：橫跨 2 格時是中間那一欄的上下兩格，縱跨 2 格時是中間那一列的左右兩格
        let a, b;
        if (dx === 2 || dx === -2) { const mx = x + dx / 2; a = slow[y * W + mx]; b = slow[yy * W + mx]; }
        else { const my = y + dy / 2; a = slow[my * W + x]; b = slow[my * W + xx]; }
        if (!(a > 0) || !(b > 0)) continue;
        s = (si + a + b + sj) / 4;
      }
      const t = k + Math.hypot(dx, dy) * ((rowM[y] + rowM[yy]) / 2) * s;
      if (t < T[j]) { T[j] = t; push(j, t); }
    }
  }
  return T;
}

// 最近的海上格點（震央在陸地時，PTWC 也是改用最近的海上點當震源）
function nearestSea(g, gx, gy, maxR) {
  const cx = Math.floor(gx), cy = Math.floor(gy);
  let best = -1, bd = Infinity;
  for (let r = 0; r <= maxR && best < 0; r++) {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x;
        if (!(g.slow[i] > 0)) continue;
        const d = Math.hypot(x + 0.5 - gx, y + 0.5 - gy);
        if (d < bd) { bd = d; best = i; }
      }
    }
  }
  return best;
}

function seedsFor(g, src) {
  const seeds = new Set();
  if (src.line) {
    // 斷層線：沿線每半格取一點，各自找最近的海上格點，同時起算
    for (let k = 0; k + 1 < src.line.length; k++) {
      const [ax, ay] = gridXY(...src.line[k]), [bx, by] = gridXY(...src.line[k + 1]);
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
      for (let s = 0; s <= steps; s++) {
        const i = nearestSea(g, ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps, 6);
        if (i >= 0) seeds.add(i);
      }
    }
  } else {
    const i = nearestSea(g, ...gridXY(src.lon, src.lat), 30);
    if (i >= 0) seeds.add(i);
  }
  return [...seeds];
}

// ---------------------------------------------------------------- 港口與情境
// 座標取港口外緣海面；格網 2.2 km 一格，取離港口最近、海嘯到得了的格點
export const PORTS = [
  { id: 'keelung', name: '基隆', lon: 121.765, lat: 25.158 },
  { id: 'suao', name: '蘇澳', lon: 121.872, lat: 24.592 },
  { id: 'hualien', name: '花蓮', lon: 121.635, lat: 23.985 },
  { id: 'chenggong', name: '成功', lon: 121.380, lat: 23.097 },
  { id: 'fugang', name: '台東富岡', lon: 121.195, lat: 22.792 },
  { id: 'greenisland', name: '綠島', lon: 121.470, lat: 22.665 },
  { id: 'lanyu', name: '蘭嶼', lon: 121.505, lat: 22.054 },
  { id: 'houbihu', name: '後壁湖', lon: 120.745, lat: 21.945 },
  { id: 'liuqiu', name: '小琉球', lon: 120.375, lat: 22.350 },
  { id: 'donggang', name: '東港', lon: 120.440, lat: 22.462 },
  { id: 'kaohsiung', name: '高雄', lon: 120.265, lat: 22.610 },
  { id: 'anping', name: '安平', lon: 120.150, lat: 22.990 },
  { id: 'magong', name: '澎湖馬公', lon: 119.565, lat: 23.560 },
  { id: 'taichung', name: '台中港', lon: 120.495, lat: 24.285 },
  { id: 'zhuwei', name: '竹圍', lon: 121.240, lat: 25.120 },
  { id: 'tamsui', name: '淡水', lon: 121.410, lat: 25.185 },
  { id: 'kinmen', name: '金門料羅', lon: 118.430, lat: 24.415 },
  { id: 'xiamen', name: '廈門', lon: 118.070, lat: 24.455 },
  { id: 'kubura', name: '與那國島', lon: 122.942, lat: 24.451 },
  { id: 'ishigaki', name: '石垣島', lon: 124.155, lat: 24.333 },
  { id: 'miyako', name: '宮古島', lon: 125.280, lat: 24.807 },
  { id: 'naha', name: '那霸', lon: 127.665, lat: 26.215 },
];

// 海溝線取自網站板塊邊界資料（Bird 2003 PB2002，quakes.json 的 plates）
export const PRESETS = {
  hualien2024: {
    label: '2024 花蓮外海 M7.4', short: '2024 花蓮', lon: 121.598, lat: 23.836,
    note: 'USGS 震央（us7000m9g4）。',
    check: { port: 'kubura', observed: 16, text: '日本氣象廳：08:58 地震，與那國島久部良約 09:14 觀測到海嘯，琉球新報引述' },
  },
  pingtung2006: { label: '2006 屏東外海 M7.1', short: '2006 屏東', lon: 120.547, lat: 21.799, note: 'USGS 震央（usp000f114，雙主震的第一個）。' },
  manila: {
    label: '馬尼拉海溝（假想）', short: '馬尼拉海溝',
    line: [[120.452, 21.632], [120.344, 21.202], [120.29, 20.631], [120.502, 20.255], [120.441, 19.937], [120.115, 19.487], [119.795, 18.878]],
    note: '假想北段約 320 km 同時破裂，只看傳遞時間，不代表會發生或規模。',
  },
  ryukyu: {
    label: '琉球海溝西段（假想）', short: '琉球海溝',
    line: [[122.14, 23.949], [122.501, 23.643], [123.01, 23.469], [123.518, 23.454], [124.026, 23.438], [124.534, 23.42]],
    note: '假想八重山南方約 260 km 同時破裂，只看傳遞時間，不代表會發生或規模。',
  },
};

function portArrival(g, T, p) {
  const [gx, gy] = gridXY(p.lon, p.lat);
  const cx = Math.floor(gx), cy = Math.floor(gy);
  let best = Infinity, bd = Infinity;
  for (let y = cy - 4; y <= cy + 4; y++) {
    for (let x = cx - 4; x <= cx + 4; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const t = T[y * W + x];
      if (!Number.isFinite(t)) continue;
      const d = Math.hypot(x + 0.5 - gx, y + 0.5 - gy);
      if (d < bd - 1e-6 || (Math.abs(d - bd) < 1e-6 && t < best)) { bd = d; best = t; }
    }
  }
  return best;
}

// ---------------------------------------------------------------- 繪圖：canvas 圖源，對齊格網的麥卡托範圍
const LEVELS = [10, 20, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360].map((m) => m * 60);
// 到達時間色帶：第一小時內依警戒程度用紅、橘、琥珀，之後只留淡藍。底色淡、等時線用同色加亮，
// 黃、橘疊在深藍海面上會變成土黃，底色透明度因此壓低，靠等時線辨識時間
const RAMP = [[15, [255, 77, 94], 0.34], [30, [255, 138, 76], 0.24], [60, [240, 190, 70], 0.16], [120, [94, 194, 230], 0.13], [Infinity, [110, 150, 235], 0.1]];
const FRONT = 180, TAU = 1500, PERIOD = 540; // 波前亮帶 3 分鐘、尾波 25 分鐘內淡出、尾波間隔 9 分鐘（模擬時間）
let canvas, cx2d, img, field = null, base = null, baseA = null, contour = null, lineRGB = null, grid = null;
// 計算範圍四邊 24 格（約 50 km）內逐漸淡出，地圖上不留一條硬邊
const edge = new Float32Array(N);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const d = Math.min(x, y, W - 1 - x, H - 1 - y); edge[y * W + x] = Math.min(1, d / 24); }
const run = { src: null, T: null, ports: [], tEnd: 0, t: 0, playing: false, raf: 0, last: 0, token: 0, lastUi: 0, hits: null, frame: 0 };

function ensureLayers() {
  if (map.getSource('tsunami')) return;
  canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  cx2d = canvas.getContext('2d');
  img = cx2d.createImageData(W, H);
  map.addSource('tsunami', { type: 'canvas', canvas, coordinates: CORNERS, animate: false });
  map.addSource('tsunami-pts', { type: 'geojson', data: EMPTY, attribution: '水深 Mapzen Terrarium／海嘯走時為本站模擬' });
  const before = map.getLayer('parks') ? 'parks' : undefined;
  map.addLayer({ id: 'tsunami', type: 'raster', source: 'tsunami', paint: { 'raster-opacity': 0.92, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, before);
  const top = map.getLayer('cursor') ? 'cursor' : undefined;
  map.addLayer({ id: 'tsunami-src', type: 'circle', source: 'tsunami-pts', filter: ['==', ['get', 'kind'], 'src'], paint: { 'circle-radius': 6, 'circle-color': '#ff5d73', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'viewport' } }, top);
  map.addLayer({ id: 'tsunami-port', type: 'circle', source: 'tsunami-pts', filter: ['==', ['get', 'kind'], 'port'], paint: { 'circle-radius': 4.5, 'circle-color': ['case', ['boolean', ['feature-state', 'hit'], false], '#ffffff', 'rgba(255,255,255,0.25)'], 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 1.5, 'circle-pitch-alignment': 'viewport' } }, top);
  map.addLayer({ id: 'tsunami-port-label', type: 'symbol', source: 'tsunami-pts', filter: ['==', ['get', 'kind'], 'port'], layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-offset': [0, 0.95], 'text-anchor': 'top', 'text-padding': 3 }, paint: { 'text-color': '#e6fbff', 'text-halo-color': 'rgba(8,10,14,0.9)', 'text-halo-width': 1.6 } }, top);
}

function rampOf(sec) {
  const m = sec / 60;
  for (const r of RAMP) if (m < r[0]) return r;
  return RAMP[RAMP.length - 1];
}

function prepareField(T) {
  field = T;
  base = new Uint8Array(N * 3);
  baseA = new Float32Array(N);
  contour = new Uint8Array(N);
  lineRGB = new Uint8Array(N * 3);
  const lv = new Int8Array(N);
  for (let i = 0; i < N; i++) {
    const t = T[i];
    if (!Number.isFinite(t)) { lv[i] = -1; continue; }
    const [, c, al] = rampOf(t);
    base[i * 3] = c[0]; base[i * 3 + 1] = c[1]; base[i * 3 + 2] = c[2]; baseA[i] = al;
    let k = 0;
    while (k < LEVELS.length && t >= LEVELS[k]) k++;
    lv[i] = k;
  }
  // 等時線：和右邊或下面的格點落在不同時間區間的格點
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x, a = lv[i];
      if (a < 0) continue;
      const r = x + 1 < W ? lv[i + 1] : a, d = y + 1 < H ? lv[i + W] : a;
      let k = 99;
      if (r >= 0 && r !== a) k = Math.min(k, a, r);
      if (d >= 0 && d !== a) k = Math.min(k, a, d);
      if (k === 99) continue;
      contour[i] = 1;
      const lim = LEVELS[k], c = lim <= 3600 ? rampOf(lim - 1)[1] : [255, 255, 255];
      lineRGB[i * 3] = c[0] + (255 - c[0]) * 0.3; lineRGB[i * 3 + 1] = c[1] + (255 - c[1]) * 0.3; lineRGB[i * 3 + 2] = c[2] + (255 - c[2]) * 0.3;
    }
  }
}

// t：震後秒數；still：靜態圖（減少動態或播完），不畫波前與尾波
function draw(t, still) {
  const d = img.data;
  for (let i = 0, o = 0; i < N; i++, o += 4) {
    const ti = field[i];
    if (!(ti <= t)) { d[o + 3] = 0; continue; }
    let r = base[i * 3], g = base[i * 3 + 1], b = base[i * 3 + 2], a = baseA[i] * edge[i];
    if (!still) {
      const age = t - ti;
      const front = age < FRONT ? 1 - age / FRONT : 0;
      const wake = Math.exp(-age / TAU) * (0.5 + 0.5 * Math.cos((2 * Math.PI * age) / PERIOD)) * 0.7;
      const k = front > wake ? front : wake;
      r += (240 - r) * k; g += (252 - g) * k; b += (255 - b) * k; a += (0.95 * edge[i] - a) * k;
    }
    if (contour[i]) { r = lineRGB[i * 3]; g = lineRGB[i * 3 + 1]; b = lineRGB[i * 3 + 2]; if (a < 0.8 * edge[i]) a = 0.8 * edge[i]; }
    d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = a * 255;
  }
  cx2d.putImageData(img, 0, 0);
  const src = map.getSource('tsunami');
  // 3D 地形開著時，圖層先畫進地形圖磚的快取貼圖；MapLibre 6.14 只在圖源 revision 改變時重畫快取，
  // canvas 內容更新不會改 revision（實測只有部分圖磚更新、其餘停在舊畫面）。改一次 feature state 讓 revision 遞增
  map.setFeatureState({ source: 'tsunami', id: 0 }, { frame: ++run.frame });
  // canvas 圖源只在播放狀態下重新上傳；靜態畫完播一格再停
  src.play();
  if (!run.playing) requestAnimationFrame(() => requestAnimationFrame(() => { if (!run.playing) src.pause(); }));
  map.triggerRepaint();
}

// ---------------------------------------------------------------- 面板
const fmtMin = (sec) => {
  if (!Number.isFinite(sec)) return '—';
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} 分` : `${Math.floor(m / 60)} 小時 ${String(m % 60).padStart(2, '0')} 分`;
};
const fmtClock = (sec) => { const m = Math.floor(sec / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

function speedWords(kmh) {
  if (kmh >= 600) return '和噴射客機差不多';
  if (kmh >= 250) return '和高鐵差不多';
  if (kmh >= 100) return '和高速公路上的汽車差不多';
  return '慢下來、浪也開始堆高';
}

// prep（app.js）：收掉其他剖面工具與上一次的海嘯模擬
export function startPicking() {
  prep();
  stopOrbit(); stopTour(); stopRide();
  tsu.picking = true;
  document.body.classList.add('profile-tsu');
  $('tWave').setAttribute('aria-pressed', 'true');
  document.body.classList.add('map-cursor-pick');
  openProfile();
  $('profileTitle').textContent = '海嘯走時模擬';
  $('profileStats').textContent = '在海上點一下當作震源，或選一個情境';
  setProfileNote('惠更斯原理＋長波波速 √(g·h)，與美國太平洋海嘯警報中心的走時軟體同一原理；只算第一波理論到達時間，不算浪高。實際警報以中央氣象署為準。');
  setProfileMessage(`<div class="tsu-pick"><div class="chips" role="group" aria-label="海嘯情境">${Object.entries(PRESETS).map(([k, p]) => `<button class="chip" type="button" data-preset="${k}"><i style="--c:${p.line ? '#ff8a5c' : '#ff5d73'}"></i>${esc(p.label)}</button>`).join('')}</div><p>也可以打開地震目錄，點震央後按「海嘯走時」。</p></div>`);
  $('profileChart').querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => runPreset(b.dataset.preset)));
}

export function pick(lngLat) {
  const lon = lngLat.lng ?? lngLat[0], lat = lngLat.lat ?? lngLat[1];
  if (!inGrid(lon, lat)) { toast('請點台灣周邊海域（112.5–129°E、16.7–27°N）'); return; }
  runSource({ lon, lat, label: `${lat.toFixed(2)}°N ${lon.toFixed(2)}°E`, hash: `${lon.toFixed(3)},${lat.toFixed(3)}` });
}

export function runPreset(key) {
  const p = PRESETS[key];
  if (!p) return Promise.resolve();
  return runSource({ ...p, key, hash: key });
}

// q：地震目錄的一筆（lon、lat、m、id），when 由 app.js 依台灣時間格式化
export function runQuake(q) {
  return runSource({ lon: q.lon, lat: q.lat, label: `M${q.m.toFixed(1)} 地震（${q.when}）`, short: `M${q.m.toFixed(1)}`, note: `USGS 震央（${q.id}）。海嘯要淺源大地震讓海床大幅變形才會發生；這裡只算「假如引發海嘯」的傳遞時間。`, hash: `${q.lon.toFixed(3)},${q.lat.toFixed(3)}` });
}

export function openHash(v) {
  if (PRESETS[v]) return runPreset(v);
  const [lon, lat] = String(v).split(',').map(Number);
  if (Number.isFinite(lon) && Number.isFinite(lat) && inGrid(lon, lat)) return runSource({ lon, lat, label: `${lat.toFixed(2)}°N ${lon.toFixed(2)}°E`, hash: `${lon.toFixed(3)},${lat.toFixed(3)}` });
  return startPicking();
}

async function runSource(src) {
  prep();
  const token = ++run.token;
  stopOrbit(); stopTour(); stopRide(); stopQuakes();
  if (isMobile()) setSheet(false);
  tsu.picking = false;
  tsu.on = true;
  document.body.classList.add('profile-tsu');
  $('tWave').setAttribute('aria-pressed', 'true');
  document.body.classList.remove('map-cursor-pick');
  openProfile();
  $('profileTitle').textContent = '海嘯走時模擬';
  $('profileStats').textContent = `${src.label} · 讀取水深格網…`;
  setProfileNote(src.note || '');
  setProfileMessage('<div class="busy">讀取 2.2 km 水深格網並計算各地最快到達時間…</div>');
  ensureLayers();
  try {
    grid = await loadGrid();
    if (token !== run.token) return;
    // 讓「計算中」先畫出來再跑約 0.3 秒的計算
    await new Promise((r) => setTimeout(r, 30));
    if (token !== run.token) return;
    const seeds = seedsFor(grid, src);
    if (!seeds.length) { toast('附近 60 km 內找不到海面，請點海上'); startPicking(); return; }
    const t0 = performance.now();
    const T = solve(grid, seeds);
    const ms = performance.now() - t0;
    if (token !== run.token) return;
    prepareField(T);
    const ports = PORTS.map((p) => ({ ...p, t: portArrival(grid, T, p) })).sort((a, b) => a.t - b.t);
    const reached = ports.filter((p) => Number.isFinite(p.t));
    run.src = src; run.T = T; run.ports = ports; run.ms = ms;
    run.tEnd = clamp((reached.length ? reached[reached.length - 1].t : 3600) + 900, 3600, 6 * 3600);
    run.hits = new Set();
    const srcFeats = src.line
      ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: src.line }, properties: { kind: 'line' } }, ...src.line.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { kind: 'src' } }))]
      : [{ type: 'Feature', geometry: { type: 'Point', coordinates: [src.lon, src.lat] }, properties: { kind: 'src' } }];
    map.getSource('tsunami-pts').setData({
      type: 'FeatureCollection',
      features: [...srcFeats, ...reached.map((p) => ({ type: 'Feature', id: PORTS.indexOf(PORTS.find((x) => x.id === p.id)), geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { kind: 'port', label: `${p.name} ${fmtMin(p.t)}` } }))],
    });
    map.setLayoutProperty('tsunami', 'visibility', 'visible');
    if (src.hash) history.replaceState(null, '', `#tsunami=${src.hash}`);
    renderPanel(src, ports);
    frameView(src, seeds);
    if (reduceMQ.matches) setTime(run.tEnd, true);
    else { setTime(0); play(); }
  } catch (err) {
    console.warn('[tsunami]', err);
    if (token !== run.token) return;
    setProfileMessage('<div class="busy">水深格網讀取失敗，請稍後再試</div>');
    $('profileStats').textContent = `${src.label} · 讀取失敗`;
  }
}

function frameView(src, seeds) {
  let w = 119.2, e = 122.4, s = 21.7, n = 25.5; // 台灣與澎湖
  // 手機寬度只有 300 多像素，連震源一起框會縮到 zoom 4 左右、只看到一顆地球；只框台灣沿岸（港口到達時間所在）
  if (!isMobile()) for (const i of seeds) {
    const lon = lonOf((i % W) + 0.5), lat = latOf(Math.floor(i / W) + 0.5);
    w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat);
  }
  // 不用 fitBounds：地球投影下搭配大片 padding（又碰上前一個 padding 動畫）時，實測會算出 zoom −2、
  // 鏡頭跑到南極。改在麥卡托座標自己算出框住範圍的中心與 zoom，再用帶 padding 的 flyTo（和網站其他鏡頭移動相同）
  w -= 0.6; e += 0.6; s -= 0.6; n += 0.6;
  const pad = viewPadding(), box = map.getContainer();
  const mx = (lon) => (lon + 180) / 360;
  const my = (lat) => { const t = Math.sin((lat * Math.PI) / 180); return 0.5 - Math.log((1 + t) / (1 - t)) / (4 * Math.PI); };
  const aw = Math.max(120, box.clientWidth - pad.left - pad.right), ah = Math.max(120, box.clientHeight - pad.top - pad.bottom);
  const zoom = clamp(Math.log2(Math.min(aw / ((mx(e) - mx(w)) * 512), ah / ((my(s) - my(n)) * 512))), 3, 6.8);
  const cy = (my(s) + my(n)) / 2;
  const center = [(w + e) / 2, (Math.atan(Math.sinh(Math.PI * (1 - 2 * cy))) * 180) / Math.PI];
  const cam = { center, zoom, padding: pad, pitch: isMobile() ? 20 : 32, bearing: 0 };
  if (reduceMQ.matches) map.jumpTo(cam);
  else map.flyTo({ ...cam, duration: 1600, essential: false });
}

function renderPanel(src, ports) {
  const reached = ports.filter((p) => Number.isFinite(p.t));
  const first = reached[0];
  $('profileStats').innerHTML = `${esc(src.label)} · <b>${reached.length}</b> 處港口在 ${fmtMin(run.tEnd - 900)}內到達${first ? ` · 最快 <b>${esc(first.name)} ${fmtMin(first.t)}</b>` : ''}`;
  const chk = src.check && ports.find((p) => p.id === src.check.port);
  const checkHtml = chk ? `<p class="tsu-check">對照實測：<b>${esc(chk.name)}</b> 模擬 <b>${fmtMin(chk.t)}</b>，實測約 <b>${src.check.observed} 分</b></p>` : '';
  // 近距離時點震源偏慢：實際海床變形延伸到外海數十公里，第一波從離觀測點更近的地方出發
  if (chk) setProfileNote(`${src.note || ""}${src.check.text}。模擬把震央當成一個點；實際海床變形延伸到外海數十公里，距離近時第一波會比模擬早到。`);
  const max = run.tEnd;
  setProfileMessage(`<div class="tsu">
    <div class="tsu-row">
      <button class="icon-btn tsu-play" id="tsuPlay" type="button" aria-label="播放"><svg class="ic" aria-hidden="true"><use href="#i-play"/></svg></button>
      <div class="tsu-track" id="tsuTrack" role="slider" tabindex="0" aria-label="震後經過時間" aria-valuemin="0" aria-valuemax="${Math.round(max / 60)}" aria-valuenow="0" aria-valuetext="震後 0 分"><i id="tsuFill"></i></div>
      <output class="tsu-clock" id="tsuClock">震後 0:00</output>
      <button class="chip tsu-again" id="tsuAgain" type="button">換震源</button>
    </div>
    ${checkHtml}
    <ol class="tsu-list" id="tsuList" tabindex="0" aria-label="各港口第一波理論到達時間，由快到慢">${ports.map((p) => `<li data-id="${p.id}"${Number.isFinite(p.t) ? '' : ' class="none"'}><span>${esc(p.name)}</span><b>${fmtMin(p.t)}</b></li>`).join('')}</ol>
    <p class="tsu-cursor" id="tsuCursor">游標移到海上：看水深、海嘯波速與到達時間。等時線：紅 10、20 分，橘 30 分，琥珀 45、60 分，白 1.5、2、2.5、3、4、5、6 小時。</p>
  </div>`);
  setProfileSummary(`${src.label}。${reached.slice(0, 8).map((p) => `${p.name} ${fmtMin(p.t)}`).join('、')}${chk ? `。對照實測：${chk.name}模擬 ${fmtMin(chk.t)}，實測約 ${src.check.observed} 分` : ''}。`);
  // 時間軸底色：和地圖同一套到達時間色帶
  let from = 0;
  const stops = RAMP.map(([lim, c]) => { const to = Math.min(100, ((lim * 60) / run.tEnd) * 100); const s = `rgb(${c.join(',')}) ${from.toFixed(1)}% ${to.toFixed(1)}%`; from = to; return s; });
  $('tsuTrack').style.setProperty('--grad', `linear-gradient(90deg, ${stops.join(', ')})`);
  $('tsuPlay').addEventListener('click', () => (run.playing ? stopPlay() : play()));
  $('tsuAgain').addEventListener('click', () => startPicking());
  const track = $('tsuTrack');
  const seek = (ev) => {
    const r = track.getBoundingClientRect();
    stopPlay();
    setTime(clamp((ev.clientX - r.left) / r.width, 0, 1) * run.tEnd);
  };
  track.addEventListener('pointerdown', (ev) => { track.setPointerCapture(ev.pointerId); seek(ev); });
  track.addEventListener('pointermove', (ev) => { if (track.hasPointerCapture(ev.pointerId)) seek(ev); });
  // 處理過的按鍵不再傳給全站的左右鍵切換導覽點（同 app.js 的 profileKey）
  track.addEventListener('keydown', (ev) => {
    const step = { ArrowRight: 60, ArrowUp: 60, ArrowLeft: -60, ArrowDown: -60, PageUp: 600, PageDown: -600 }[ev.key];
    if (step) { ev.preventDefault(); ev.stopPropagation(); stopPlay(); setTime(clamp(run.t + step, 0, run.tEnd)); }
    else if (ev.key === 'Home' || ev.key === 'End') { ev.preventDefault(); ev.stopPropagation(); stopPlay(); setTime(ev.key === 'Home' ? 0 : run.tEnd); }
  });
}

function setTime(t, still = false) {
  run.t = t;
  draw(t, still || (!run.playing && t >= run.tEnd));
  syncUi(true);
}

function syncUi(force) {
  const now = performance.now();
  if (!force && now - run.lastUi < 120) return;
  run.lastUi = now;
  const t = run.t, track = $('tsuTrack');
  if (!track) return;
  $('tsuFill').style.width = `${(t / run.tEnd) * 100}%`;
  $('tsuClock').textContent = `震後 ${fmtClock(t)}`;
  track.setAttribute('aria-valuenow', String(Math.round(t / 60)));
  track.setAttribute('aria-valuetext', `震後 ${fmtMin(t)}，已到達 ${run.ports.filter((p) => p.t <= t).length} 處港口`);
  for (const p of run.ports) {
    if (!Number.isFinite(p.t)) continue;
    const hit = p.t <= t, id = PORTS.findIndex((x) => x.id === p.id);
    if (hit === run.hits.has(p.id)) continue;
    if (hit) run.hits.add(p.id); else run.hits.delete(p.id);
    map.setFeatureState({ source: 'tsunami-pts', id }, { hit });
    document.querySelector(`#tsuList li[data-id="${p.id}"]`)?.classList.toggle('hit', hit);
  }
}

function play() {
  if (!run.T) return;
  if (run.t >= run.tEnd) run.t = 0;
  run.playing = true;
  const btn = $('tsuPlay');
  if (btn) { btn.querySelector('use').setAttribute('href', '#i-pause'); btn.setAttribute('aria-label', '暫停'); }
  // 整段播放約 24 秒（模擬時間依到達最晚的港口而定）
  const rate = run.tEnd / 24;
  run.last = performance.now();
  let drawn = 0;
  const tick = (now) => {
    if (!run.playing) return;
    run.t = Math.min(run.tEnd, run.t + ((now - run.last) / 1000) * rate);
    run.last = now;
    // 每格要重算 39 萬個格點並重畫地形貼圖，最多每秒 30 次就夠順
    if (now - drawn < 32 && run.t < run.tEnd) { run.raf = requestAnimationFrame(tick); return; }
    drawn = now;
    draw(run.t, false);
    syncUi(false);
    if (run.t >= run.tEnd) { stopPlay(); setTime(run.tEnd, true); return; }
    run.raf = requestAnimationFrame(tick);
  };
  run.raf = requestAnimationFrame(tick);
}

function stopPlay() {
  run.playing = false;
  cancelAnimationFrame(run.raf);
  const btn = $('tsuPlay');
  if (btn) { btn.querySelector('use').setAttribute('href', '#i-play'); btn.setAttribute('aria-label', '播放'); }
}

export function togglePlay() { if (run.T) (run.playing ? stopPlay() : play()); }

// 游標處的水深、波速與到達時間（直接讀記憶體中的格網，不另抓圖磚）
export function hover(lngLat) {
  const el = $('tsuCursor');
  if (!el || !grid || !run.T) return;
  const [gx, gy] = gridXY(lngLat.lng, lngLat.lat);
  const x = Math.floor(gx), y = Math.floor(gy);
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = y * W + x, depth = -grid.elev[i];
  if (!(depth > 0)) { el.textContent = '游標在陸地上；移到海上看水深與海嘯波速。'; return; }
  const kmh = Math.sqrt(G * Math.max(depth, DMIN)) * 3.6;
  const t = run.T[i];
  el.innerHTML = `水深 <b>${fmtInt(depth)} m</b> · 海嘯波速約 <b>${fmtInt(kmh)} km/h</b>（${speedWords(kmh)}）· ${Number.isFinite(t) ? `震後 <b>${fmtMin(t)}</b> 到達` : '這次模擬到不了'}`;
}

export function clear() {
  run.token++;
  stopPlay();
  tsu.picking = false;
  tsu.on = false;
  run.T = null;
  document.body.classList.remove('profile-tsu');
  if (!map.getSource('tsunami')) return;
  map.setLayoutProperty('tsunami', 'visibility', 'none');
  map.getSource('tsunami-pts').setData(EMPTY);
  map.removeFeatureState({ source: 'tsunami-pts' });
  if (location.hash.startsWith('#tsunami=')) history.replaceState(null, '', location.pathname + location.search);
}

// 測試與除錯用
export const debug = { W, H, CORNERS, gridXY, lonOf, latOf, loadGrid, run, portArrival };
