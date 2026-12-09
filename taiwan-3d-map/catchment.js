// 集水區與洪峰流量（Catchment & peak flow）：第一次按工具鈕（W）或開 #basin= 網址時才載入。
// 地形格網與可視範圍、日照時數共用 app.js 的 demGrid（Terrarium 圖磚）。先用 zoom 12、半邊 8 km（約 35 m 一格），
// 集水區碰到格網邊界就改 zoom 10、半邊 40 km（約 140 m），再不夠改 zoom 9、半邊 130 km（約 280 m）。
// 流向：Priority-Flood＋ε 填窪（Barnes et al. 2014）後取 D8 最陡下降；點選點吸附到附近上游面積最大的溪流格。
// 集流時間、降雨強度與洪峰流量依水土保持技術規範（114 年 5 月 7 日版）：
//   第 16 條無因次降雨強度公式、第 17 條合理化公式（1,000 公頃以內）、第 18 條逕流係數表、第 19 條集流時間（芮哈公式）。
// 網站沒有土地利用與年雨量資料：集水區狀況與年平均降雨量由使用者選擇或輸入；結果只供學習與量級參考。

let map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, openProfile, setProfileMessage, setProfileNote, setProfileSummary,
  prep, toast, isMobile, setSheet, stopTour, stopOrbit, stopRide, viewPadding, bs, reduceMQ, EMPTY, startCustomRide, announce;

// announce（app.js）：用頁面既有的 role=status 區域播報結果或錯誤給螢幕閱讀器
export function init(api) {
  ({ map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, openProfile, setProfileMessage, setProfileNote, setProfileSummary,
    prep, toast, isMobile, setSheet, stopTour, stopOrbit, stopRide, viewPadding, bs, reduceMQ, EMPTY, startCustomRide, announce } = api);
}

const RAD = Math.PI / 180;
const STAGES = [{ z: 12, km: 8 }, { z: 10, km: 40 }, { z: 9, km: 130 }];
const SNAP_M = 150; // 點選點吸附到這個半徑內上游面積最大的格
const STREAM_KM2 = [0.25, 2, 8]; // 各階段畫成溪流的上游面積門檻（km²）
const LIMIT_HA = 1000; // 第 17 條：合理化公式適用 1,000 公頃以內
const FLAT_PCT = 5; // 集水區平均坡度低於這個值就提醒：平地河道有堤防、排水靠渠道，地形格網分不太出流向
const OVERLAND_M = 300; // 第 19 條：集水區漫地流長度不得大於 300 m，超過部分併入流下時間
const OVERLAND_DEV_M = 100; // 第 19 條：開發坡面不得大於 100 m（選「整地後」「開發中」時整個集水區當開發坡面）
const V_OVERLAND = [0.6, 0.3]; // 第 19 條：漫地流流速一般採 0.3–0.6 m/s
const TS = [10, 25, 50, 100]; // 重現期距（年）
// 第 18 條逕流係數表：無開發整地區為區間，開發整地區整地後為單值（非農業使用 0.95–1.00），開發中以 1.0 計算
const CATS = [
  { k: 'steep', name: '陡峻山地', c: [0.75, 0.9], graded: [0.95, 0.95] },
  { k: 'ridge', name: '山嶺區', c: [0.7, 0.8], graded: [0.9, 0.9] },
  { k: 'hill', name: '丘陵地或森林', c: [0.5, 0.75], graded: [0.9, 0.9] },
  { k: 'farm', name: '平坦耕地', c: [0.45, 0.6], graded: [0.85, 0.85] },
  { k: 'urban', name: '非農業使用', c: [0.75, 0.95], graded: [0.95, 1.0] },
];
const DEVS = ['未開發整地', '整地後', '開發中'];
const inArea = (lon, lat) => lon > 118 && lon < 123 && lat > 21.5 && lat < 26.5; // 含金門（約 118.2–118.5°E）

// ---------------------------------------------------------------- 流向、累積流量與集水區
const EPS = 1e-4; // 填窪後每格至少比下游高 0.1 mm，保證每一格都有往下的鄰格
const NB = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

// 每列一格的地面面積（m²）。K 是球面公式（半徑 6,378,137 m）的格寬；Web Mercator 圖磚套的是 WGS84 經緯度，
// 一格東西向長 K·N/a、南北向長 K·M/a，面積為 K²·(1 − e²)/(1 − e² sin²φ)²，在台灣比 K² 小約 0.45%
const E2 = 0.00669438;
function cellArea(F) {
  const A = new Float64Array(F.G);
  for (let y = 0; y < F.G; y++) {
    const s = Math.sin(latAt(F.y0 + y + 0.5, F.WORLD) * RAD) ** 2, w = 1 - E2 * s;
    A[y] = (F.K[y] * F.K[y] * (1 - E2)) / (w * w);
  }
  return A;
}

// 從格網邊界與海面往內，每次取出最低的一格，沒走過的鄰格若比它低就墊高到比它高 ε；
// 取出順序（order）高程不減，倒過來走就能一次累積上游面積。每格流向填窪後最陡的下降鄰格（D8），邊界與海面為出口。
// 海面（sea）只算和格網邊界相連（8 鄰點）的 E ≤ 0：zoom 10、9 的圖磚沒有去坑（app.js 的 despike 只做 zoom 12 以上），
// 內陸有成塊的負值或 0 m 壞值，當成出口會把上游整片吸走（大漢溪石門水庫下游曾只算出 0.8 km²）；這些格交給填窪墊高
export function flow(F) {
  const { G, E } = F, N = G * G, A = cellArea(F);
  const Z = new Float64Array(N), down = new Int32Array(N).fill(-1), order = new Int32Array(N), seen = new Uint8Array(N), outlet = new Uint8Array(N), sea = new Uint8Array(N);
  let sh = 0, st = 0; // 廣度優先的佇列先借用 order：走完之後填窪才從 0 開始寫 order
  for (let c = 0; c < N; c++) {
    const x = c % G, y = (c - x) / G;
    if (E[c] <= 0 && (x === 0 || y === 0 || x === G - 1 || y === G - 1)) { sea[c] = 1; order[st++] = c; }
  }
  while (sh < st) {
    const c = order[sh++], x = c % G, y = (c - x) / G;
    for (const [dx, dy] of NB) {
      const u = x + dx, v = y + dy;
      if (u < 0 || v < 0 || u >= G || v >= G) continue;
      const b = v * G + u;
      if (!sea[b] && E[b] <= 0) { sea[b] = 1; order[st++] = b; }
    }
  }
  let hi = new Int32Array(N), hk = new Float64Array(N), size = 0;
  const push = (c, k) => {
    let i = size++;
    while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hi[i] = hi[p]; hk[i] = hk[p]; i = p; }
    hi[i] = c; hk[i] = k;
  };
  const pop = () => {
    const top = hi[0], c = hi[--size], k = hk[size];
    let i = 0;
    for (;;) {
      let j = 2 * i + 1;
      if (j >= size) break;
      if (j + 1 < size && hk[j + 1] < hk[j]) j++;
      if (hk[j] >= k) break;
      hi[i] = hi[j]; hk[i] = hk[j]; i = j;
    }
    hi[i] = c; hk[i] = k;
    return top;
  };
  for (let y = 0, c = 0; y < G; y++) for (let x = 0; x < G; x++, c++) {
    if (sea[c] || x === 0 || y === 0 || x === G - 1 || y === G - 1) { Z[c] = Math.max(0, E[c]); seen[c] = 1; outlet[c] = 1; push(c, Z[c]); }
  }
  let n = 0;
  while (size) {
    const c = pop(), x = c % G, y = (c - x) / G;
    order[n++] = c;
    for (const [dx, dy] of NB) {
      const u = x + dx, v = y + dy;
      if (u < 0 || v < 0 || u >= G || v >= G) continue;
      const b = v * G + u;
      if (seen[b]) continue;
      seen[b] = 1;
      Z[b] = Math.max(E[b], Z[c] + EPS);
      push(b, Z[b]);
    }
  }
  hi = null; hk = null;
  for (let c = 0; c < N; c++) {
    if (outlet[c]) continue;
    const x = c % G, y = (c - x) / G;
    let best = -1, bsl = 0;
    for (const [dx, dy] of NB) {
      const b = (y + dy) * G + x + dx, dz = Z[c] - Z[b];
      if (dz <= 0) continue;
      const s = dx && dy ? dz / Math.SQRT2 : dz;
      if (s > bsl) { bsl = s; best = b; }
    }
    down[c] = best;
  }
  // acc：上游面積（m²），含自己；edge：上游有格點離格網邊界 2 格以內（和 basin 的 edge 同一個定義），真正的集水區比格網內大
  const acc = new Float64Array(N), edge = new Uint8Array(N);
  for (let k = n - 1; k >= 0; k--) {
    const c = order[k], x = c % G, y = (c - x) / G;
    acc[c] += A[y];
    if (x < 2 || y < 2 || x > G - 3 || y > G - 3) edge[c] = 1;
    if (down[c] >= 0) { acc[down[c]] += acc[c]; if (edge[c]) edge[down[c]] = 1; }
  }
  return { down, acc, outlet, order, edge, sea };
}

// 點選點吸附到 r 格內最大的溪流（陸地格）：上游通到格網邊界的格優先（大河的上游多在格網外，
// 只比格網內的面積會輸給整條都在格網內的支流），其次比格網內的上游面積
export function snap(F, R, gx, gy, r) {
  const { G, E } = F, x0 = Math.floor(gx), y0 = Math.floor(gy);
  let best = -1, ba = -1;
  for (let y = Math.max(1, y0 - r); y <= Math.min(G - 2, y0 + r); y++) {
    for (let x = Math.max(1, x0 - r); x <= Math.min(G - 2, x0 + r); x++) {
      const c = y * G + x;
      if (E[c] <= 0 || (x + 0.5 - gx) ** 2 + (y + 0.5 - gy) ** 2 > (r + 0.5) ** 2) continue;
      const k = R.edge[c] * 1e15 + R.acc[c]; // 最大格網（半邊 130 km）內面積也不到 7e10 m²，1e15 讓「通到邊界」排在前面
      if (k > ba) { ba = k; best = c; }
    }
  }
  return best;
}

// 換到較粗格網時重新定位出口：海岸線與河道在粗格網會位移，只在舊出口旁吸附可能接到旁邊的小溝或匯流後的大河。
// 把上一階段集水區每一格的面積對到新格網、沿流向累積成「重疊面積」w；在舊出口 r 格內取
// 重疊面積 ÷ 聯集面積（上一階段集水區＋候選格在上一階段格網範圍內的上游面積 v－重疊）最大的陸地格：往上游會少掉重疊，往下游會多出聯集。
// 聯集只算上一階段格網範圍內：會換格網表示上一階段的集水區碰到邊界、只是真正集水區的一部分，範圍外的上游本來就不知道。
// 用候選格的整個上游面積時，主河道（上游大多在範圍外）會輸給整條都在範圍內的支流（瑞穗曾算成 235 km²，應約 1,700 km²）
export function relocate(F, R, P, gx, gy, r = 3) {
  const { G, E } = F, N = G * G, f = P.F, s = F.WORLD / f.WORLD, w = new Float64Array(N), v = new Float64Array(N), A = cellArea(F), Af = cellArea(f);
  for (let c = 0, M = f.G * f.G; c < M; c++) {
    if (!P.B.inB[c]) continue;
    const fx = c % f.G, fy = (c - fx) / f.G, x = Math.floor((f.x0 + fx + 0.5) * s - F.x0), y = Math.floor((f.y0 + fy + 0.5) * s - F.y0);
    if (x >= 0 && y >= 0 && x < G && y < G) w[y * G + x] += Af[fy];
  }
  for (let y = 0; y < G; y++) {
    const fy = (F.y0 + y + 0.5) / s - f.y0;
    if (fy < 0 || fy >= f.G) continue;
    for (let x = 0; x < G; x++) { const fx = (F.x0 + x + 0.5) / s - f.x0; if (fx >= 0 && fx < f.G) v[y * G + x] = A[y]; }
  }
  for (let k = N - 1; k >= 0; k--) { const c = R.order[k], d = R.down[c]; if (d >= 0) { w[d] += w[c]; v[d] += v[c]; } }
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  let best = -1, bj = 0;
  for (let y = Math.max(1, y0 - r); y <= Math.min(G - 2, y0 + r); y++) {
    for (let x = Math.max(1, x0 - r); x <= Math.min(G - 2, x0 + r); x++) {
      const c = y * G + x;
      if (E[c] <= 0 || (x + 0.5 - gx) ** 2 + (y + 0.5 - gy) ** 2 > (r + 0.5) ** 2) continue;
      const j = w[c] / Math.max(P.B.area + v[c] - w[c], 1);
      if (j > bj) { bj = j; best = c; }
    }
  }
  return best >= 0 ? best : snap(F, R, gx, gy, r);
}

// 出口 o 的上游集水區：沿反向流向廣度優先（q 從出口往上游）；len 為各格沿流路到出口的距離（m）；
// 集水區有格點離格網邊界 2 格以內（edge）表示分水嶺可能在格網外
export function basin(F, R, o) {
  const { G, K } = F, { down } = R, N = G * G, A = cellArea(F);
  const inB = new Uint8Array(N), len = new Float32Array(N), q = new Int32Array(N);
  q[0] = o; inB[o] = 1;
  let h = 0, t = 1, area = 0, edge = false, far = o;
  while (h < t) {
    const c = q[h++], x = c % G, y = (c - x) / G;
    area += A[y];
    if (x < 2 || y < 2 || x > G - 3 || y > G - 3) edge = true;
    if (len[c] > len[far]) far = c;
    for (const [dx, dy] of NB) {
      const u = x + dx, v = y + dy;
      if (u < 0 || v < 0 || u >= G || v >= G) continue;
      const b = v * G + u;
      if (inB[b] || down[b] !== c) continue;
      inB[b] = 1;
      len[b] = len[c] + K[y] * (dx && dy ? Math.SQRT2 : 1);
      q[t++] = b;
    }
  }
  const path = [];
  for (let c = far; c >= 0; c = c === o ? -1 : down[c]) path.push(c);
  return { o, inB, len, q: q.subarray(0, t), n: t, area, edge, far, path };
}

// 集水區平均坡度（%）：各格高程的中央差分
export function meanSlope(F, B) {
  const { G, E, K } = F;
  let s = 0, n = 0;
  for (let i = 0; i < B.n; i++) {
    const c = B.q[i], x = c % G, y = (c - x) / G;
    if (x < 1 || y < 1 || x > G - 2 || y > G - 2) continue;
    s += Math.hypot((E[c + 1] - E[c - 1]) / (2 * K[y]), (E[c + G] - E[c - G]) / (2 * K[y])); n++;
  }
  return n ? (s / n) * 100 : 0;
}

// ---------------------------------------------------------------- 規範公式
// 第 19 條：tc = t1 + t2；t1 = l / v（l 不大於 lim）；天然河段 t2 = L / W，W = 72 (H / L)^0.6（km/h；H、L 為 km）。回傳分鐘
export function concTime(lenM, dropM, v, lim = OVERLAND_M) {
  const l = Math.min(lim, lenM), t1 = l / v / 60;
  const L = (lenM - l) / 1000, H = Math.max(dropM, 0) / 1000;
  if (L <= 0) return { t1, t2: 0, tc: t1 };
  const t2 = (L / (72 * Math.max(H / L, 1e-4) ** 0.6)) * 60;
  return { t1, t2, tc: t1 + t2 };
}

// 第 16 條無因次降雨強度公式：P 年平均降雨量（mm）、T 重現期距（年）、t 降雨延時或集流時間（分）→ mm/h
export function intensity(P, T, t) {
  const sq = (v) => v * v;
  const I6025 = sq(P / (25.29 + 0.094 * P));
  const A = sq(P / (-189.96 + 0.31 * P)), B = 55, C = sq(P / (-381.71 + 1.45 * P));
  const Gc = sq(P / (42.89 + 1.33 * P)), H = sq(P / (-65.33 + 1.836 * P));
  return I6025 * (Gc + H * Math.log10(T)) * A / (t + B) ** C;
}

// 第 17 條合理化公式：Qp = C·I·A / 360（m³/s；I mm/h；A 公頃）
export const rational = (C, I, ha) => (C * I * ha) / 360;

// 坡度分級（第 23 條）對到第 18 條的集水區狀況：本站的簡化預選，不是規範規定
const catBySlope = (s) => (s > 55 ? 0 : s > 30 ? 1 : s > 5 ? 2 : 3);

// ---------------------------------------------------------------- 圖層
const COL_IN = [96, 196, 255, 0.3], COL_EDGE = [190, 238, 255, 0.95], COL_STREAM = [86, 170, 255], COL_STREAM_IN = [150, 228, 255];
const run = { o: null, F: null, R: null, B: null, S: null, stage: 0, token: 0, frame: 0, anim: false, raf: 0, drawn: 0, hashT: 0, say: '' };
let canvas, cx2d, img;

function ensureLayers() {
  if (map.getSource('basin')) return;
  canvas = document.createElement('canvas');
  canvas.width = 1; canvas.height = 1;
  cx2d = canvas.getContext('2d');
  const c = map.getCenter();
  map.addSource('basin', { type: 'canvas', canvas, coordinates: [[c.lng - 0.01, c.lat + 0.01], [c.lng + 0.01, c.lat + 0.01], [c.lng + 0.01, c.lat - 0.01], [c.lng - 0.01, c.lat - 0.01]], animate: false });
  map.addSource('basin-fx', { type: 'geojson', data: EMPTY, attribution: '地形 Mapzen Terrarium／集水區為本站計算' });
  const before = map.getLayer('parks') ? 'parks' : undefined;
  map.addLayer({ id: 'basin', type: 'raster', source: 'basin', paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } }, before);
  const top = map.getLayer('cursor') ? 'cursor' : undefined;
  const kind = (k) => ['==', ['get', 'kind'], k];
  map.addLayer({ id: 'basin-path', type: 'line', source: 'basin-fx', filter: kind('path'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffe27a', 'line-width': 2.6, 'line-opacity': 0.95 } }, top);
  map.addLayer({ id: 'basin-pt', type: 'circle', source: 'basin-fx', filter: ['in', ['get', 'kind'], ['literal', ['outlet', 'far']]], paint: { 'circle-radius': ['match', ['get', 'kind'], 'outlet', 7, 5], 'circle-color': ['match', ['get', 'kind'], 'outlet', '#ffffff', '#ffe27a'], 'circle-stroke-color': ['match', ['get', 'kind'], 'outlet', '#2f8fdc', '#0b0d10'], 'circle-stroke-width': ['match', ['get', 'kind'], 'outlet', 3, 1.4], 'circle-pitch-alignment': 'viewport' } }, top);
  map.addLayer({ id: 'basin-label', type: 'symbol', source: 'basin-fx', filter: ['in', ['get', 'kind'], ['literal', ['outlet', 'far']]], layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-offset': [0, -1.2], 'text-anchor': 'bottom' }, paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(8,10,14,0.92)', 'text-halo-width': 1.4 } }, top);
}

function upload() {
  cx2d.putImageData(img, 0, 0);
  const src = map.getSource('basin');
  // 同 tsunami.js、viewshed.js：3D 地形開著時，改一次 feature state 讓圖源 revision 遞增，地形貼圖才會重畫
  map.setFeatureState({ source: 'basin', id: 0 }, { frame: ++run.frame });
  src.play();
  if (!run.anim) requestAnimationFrame(() => requestAnimationFrame(() => { if (!run.anim) src.pause(); }));
  map.triggerRepaint();
}

const setPx = (o, col, a) => { const d = img.data; d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = a * 255; };
const streamAlpha = (acc, min) => Math.min(0.95, 0.45 + 0.12 * Math.log2(acc / min));

// 溪流（全格網，集水區外較暗）先畫；集水區格點依 q 的順序（從出口往上游）逐步上色
function paintStreams() {
  const { F, R, stage } = run, { G } = F, min = STREAM_KM2[stage] * 1e6;
  img.data.fill(0);
  for (let c = 0; c < G * G; c++) if (R.acc[c] >= min && !R.sea[c]) setPx(c * 4, COL_STREAM, streamAlpha(R.acc[c], min) * 0.55);
}

function paintBasin(from, to) {
  const { F, R, B, stage } = run, { G } = F, { inB, q } = B, min = STREAM_KM2[stage] * 1e6;
  for (let i = from; i < to; i++) {
    const c = q[i], x = c % G;
    const edge = x < 1 || x > G - 2 || !inB[c - 1] || !inB[c + 1] || !inB[c - G] || !inB[c + G];
    if (R.acc[c] >= min) setPx(c * 4, COL_STREAM_IN, streamAlpha(R.acc[c], min));
    else if (edge) setPx(c * 4, COL_EDGE, COL_EDGE[3]);
    else setPx(c * 4, COL_IN, COL_IN[3]);
  }
}

const cellLngLat = (c) => { const { G, x0, y0, WORLD } = run.F, x = c % G; return [lonAt(x0 + x + 0.5, WORLD), latAt(y0 + (c - x) / G + 0.5, WORLD)]; };

function fxFeatures(done) {
  const feats = [{ type: 'Feature', geometry: { type: 'Point', coordinates: cellLngLat(run.B.o) }, properties: { kind: 'outlet', label: '出口' } }];
  if (done && run.B.path.length > 1) {
    feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: run.B.path.map(cellLngLat) }, properties: { kind: 'path' } });
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: cellLngLat(run.B.far) }, properties: { kind: 'far', label: '最遠點' } });
  }
  map.getSource('basin-fx').setData({ type: 'FeatureCollection', features: feats });
}

// 集水區從出口往上游長出來：約 1.8 秒
function animate(token) {
  stopAnim();
  run.anim = true;
  run.drawn = 0;
  const n = run.B.n, t0 = performance.now(), DUR = 1800;
  let lastDraw = 0;
  const tick = (now) => {
    if (token !== run.token || !run.anim) return;
    if (now - lastDraw < 32 && now - t0 < DUR) { run.raf = requestAnimationFrame(tick); return; }
    lastDraw = now;
    const f = Math.min(1, (now - t0) / DUR), k = Math.round((1 - (1 - f) ** 2) * n);
    if (k > run.drawn) { paintBasin(run.drawn, k); run.drawn = k; upload(); }
    if (f >= 1) { run.anim = false; fxFeatures(true); upload(); return; }
    run.raf = requestAnimationFrame(tick);
  };
  run.raf = requestAnimationFrame(tick);
}

function stopAnim() {
  if (!run.anim) return;
  run.anim = false;
  cancelAnimationFrame(run.raf);
  // 動畫期間 upload 只 play 不排 pause：最後一段已畫完（drawn 等於格數）時停下，canvas 圖源會一直播放，地圖每幀重畫、不再閒置。
  // 下面補畫時 upload 會再 play，並因 anim 已是 false 自己排 pause
  map.getSource('basin')?.pause();
  if (run.B && run.drawn < run.B.n) { paintBasin(run.drawn, run.B.n); run.drawn = run.B.n; fxFeatures(true); upload(); }
}

// ---------------------------------------------------------------- 入口
export function startPicking() {
  prep();
  stopOrbit(); stopTour(); stopRide();
  bs.picking = true;
  document.body.classList.add('profile-bs', 'map-cursor-pick');
  $('tBasin').setAttribute('aria-pressed', 'true');
  openProfile();
  $('profileTitle').textContent = '集水區與洪峰流量';
  $('profileStats').textContent = '在地圖上點溪流或溝谷裡的一點，當集水區的出口';
  setProfileNote('依水土保持技術規範第 16–19 條估算集流時間、降雨強度與洪峰流量；結果只供學習與量級參考。');
  // 鍵盤與螢幕閱讀器沒辦法點地圖：比照可視範圍、海嘯的情境鈕，提供「以畫面中央為出口」（日照時數也以畫面中央計算）
  setProfileMessage('<div class="tsu-pick"><div class="chips" role="group" aria-label="集水區出口"><button class="chip" type="button" id="bsCenter">以畫面中央為出口</button></div><p>點一下：從那裡往上游找出所有雨水會流到這一點的範圍（集水區），量面積與最長流路，再用合理化公式估洪峰流量。點的位置會自動移到 150 m 內最大的溪流上；拉近地圖點小溪比較準。用鍵盤時先在地圖上以方向鍵移動畫面，再按「以畫面中央為出口」。</p></div>');
  $('bsCenter').addEventListener('click', () => pick(map.getCenter()));
  announce?.('集水區：在地圖上點溪流或溝谷裡的一點當出口，或按「以畫面中央為出口」。');
}

export function pick(lngLat) {
  const lon = lngLat.lng ?? lngLat[0], lat = lngLat.lat ?? lngLat[1];
  if (!inArea(lon, lat)) { toast('請點台灣本島或離島的陸地'); return; }
  return compute({ lon, lat }, true);
}

// #basin=經度,緯度[,年雨量,重現期,集水區狀況,開發狀態]；集水區狀況 0–4、開發狀態 0–2 是選項序號，
// 集水區狀況留空表示依平均坡度預選。空欄位一律當成省略（Number('') 是 0，會變成年雨量 1,000 mm、陡峻山地）
export function openHash(v) {
  const [lon, lat, P, T, cat, dev] = String(v).split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || !inArea(lon, lat)) return startPicking();
  return compute({ lon, lat, P: Number.isFinite(P) ? clamp(Math.round(P / 100) * 100, 1000, 5000) : undefined, T: TS.includes(T) ? T : undefined,
    cat: CATS[cat] ? cat : undefined, dev: DEVS[dev] ? dev : undefined }, true);
}

async function compute(o, frame) {
  prep();
  const token = ++run.token;
  stopAnim();
  stopOrbit(); stopTour(); stopRide();
  if (isMobile()) setSheet(false);
  bs.picking = false;
  bs.on = true;
  document.body.classList.add('profile-bs');
  document.body.classList.remove('map-cursor-pick');
  $('tBasin').setAttribute('aria-pressed', 'true');
  openProfile();
  $('profileTitle').textContent = '集水區與洪峰流量';
  const where = `${o.lat.toFixed(3)}°N ${o.lon.toFixed(3)}°E`;
  setProfileNote('');
  ensureLayers();
  try {
    // known：前幾階段碰到邊界的集水區面積（真正的集水區至少這麼大）；short：較大範圍的地形讀取失敗，停在上一階段
    let F, R, B, out = -1, stage = 0, px = o.lon, py = o.lat, prev = null, known = 0, short = false;
    for (; stage < STAGES.length; stage++) {
      const s = STAGES[stage];
      $('profileStats').textContent = `${where} · 讀取地形（半邊 ${s.km} km）…`;
      setProfileMessage(`<div class="busy">${stage ? `集水區超出半邊 ${STAGES[stage - 1].km} km，改用半邊 ${s.km} km、較粗的地形重算…` : '讀取地形並計算水流方向…'}</div>`);
      try {
        F = await demGrid(px, py, s.km, s.z);
      } catch (err) {
        // 第 2、3 階段讀取失敗：F、R、B、out 仍是上一階段（碰到邊界）的結果，照「超出計算範圍」呈現已知的部分。
        // 第 1 階段失敗或這次計算已被取代，交給外層 catch
        if (!stage || token !== run.token) throw err;
        console.warn('[basin]', err);
        stage--; short = true;
        break;
      }
      if (token !== run.token) return;
      await new Promise((r) => setTimeout(r, 30)); // 讓「計算中」先畫出來
      if (token !== run.token) return;
      const t0 = performance.now();
      R = flow(F);
      const gx = worldX(px, F.WORLD) - F.x0, gy = worldY(py, F.WORLD) - F.y0;
      out = prev ? relocate(F, R, prev, gx, gy) : snap(F, R, gx, gy, Math.max(1, Math.round(SNAP_M / F.K[F.half])));
      if (out < 0) break;
      B = basin(F, R, out);
      run.ms = performance.now() - t0;
      if (!B.edge) break;
      // 下一階段以這一階段的出口為中心，用 relocate 找最能包住這一階段集水區的出口
      prev = { F, B };
      known = Math.max(known, B.area);
      [px, py] = [lonAt(F.x0 + (out % F.G) + 0.5, F.WORLD), latAt(F.y0 + Math.floor(out / F.G) + 0.5, F.WORLD)];
    }
    if (out < 0) {
      toast('這裡附近沒有陸地，請點溪流或山坡');
      startPicking();
      return;
    }
    stage = Math.min(stage, STAGES.length - 1);
    run.o = o; run.F = F; run.R = R; run.B = B; run.stage = stage;
    // 換到粗格網後的結果比細格網已知的下限還小：出口附近的河道在兩種解析度對不上，重新定位接到了別條溪，面板加註
    run.S = { ...stats(o), lower: B.area < 0.9 * known ? known : 0, short };
    canvas.width = F.G; canvas.height = F.G;
    img = cx2d.createImageData(F.G, F.G);
    const { x0, y0, G, WORLD } = F;
    map.getSource('basin').setCoordinates([[lonAt(x0, WORLD), latAt(y0, WORLD)], [lonAt(x0 + G, WORLD), latAt(y0, WORLD)], [lonAt(x0 + G, WORLD), latAt(y0 + G, WORLD)], [lonAt(x0, WORLD), latAt(y0 + G, WORLD)]]);
    map.setLayoutProperty('basin', 'visibility', 'visible');
    renderPanel();
    paintStreams();
    if (frame) frameView();
    if (reduceMQ.matches) { paintBasin(0, B.n); run.drawn = B.n; fxFeatures(true); upload(); }
    else { fxFeatures(false); upload(); animate(token); }
  } catch (err) {
    console.warn('[basin]', err);
    if (token !== run.token) return;
    // 面板的控制項已被讀取訊息取代：給一顆重試鈕（失敗的圖磚已從 demTile 快取移除，重試只重讀缺的）
    setProfileMessage('<div class="busy">地形資料讀取失敗，請稍後再試 <button class="chip" type="button" id="bsRetry">再試一次</button></div>');
    $('bsRetry').addEventListener('click', () => compute(o, frame));
    $('profileStats').textContent = `${where} · 讀取失敗`;
    announce?.('集水區地形資料讀取失敗，請稍後再試。');
  }
}

// 面積、最長流路、落差、坡度與預選的集水區狀況
function stats(o) {
  const { F, B } = run, { E } = F, path = B.path, Lt = B.len[B.far];
  const eOut = Math.max(0, E[B.o]), eFar = Math.max(0, E[B.far]);
  // 最長流路從最遠點起算的前 300 m（開發坡面 100 m）當漫地流，其後的高程差當河道落差
  const eAt = (m) => {
    let k = 0;
    while (k < path.length - 1 && Lt - B.len[path[k]] < m) k++;
    return Math.max(0, E[path[k]]);
  };
  const slope = meanSlope(F, B);
  return {
    ha: B.area / 1e4, km2: B.area / 1e6, Lt, eOut, eFar, e300: eAt(OVERLAND_M), e100: eAt(OVERLAND_DEV_M), slope, truncated: B.edge,
    P: o.P ?? 2500, T: o.T ?? 25, cat: o.cat ?? catBySlope(slope), dev: o.dev ?? 0, auto: o.cat == null,
  };
}

// 依目前的年雨量、重現期、集水區狀況算集流時間、降雨強度與洪峰流量（區間）。
// 開發狀態選「整地後」「開發中」時逕流係數已把整個集水區當開發整地區，漫地流長度也照第 19 條開發坡面取 100 m
function hydro() {
  const S = run.S, lim = S.dev ? OVERLAND_DEV_M : OVERLAND_M, eTop = S.dev ? S.e100 : S.e300, drop = eTop - S.eOut;
  const fast = concTime(S.Lt, drop, V_OVERLAND[0], lim), slow = concTime(S.Lt, drop, V_OVERLAND[1], lim);
  const cat = CATS[S.cat], C = S.dev === 2 ? [1, 1] : S.dev === 1 ? cat.graded : cat.c;
  const Ihi = intensity(S.P, S.T, fast.tc), Ilo = intensity(S.P, S.T, slow.tc);
  const ok = !S.truncated && S.ha <= LIMIT_HA;
  return { fast, slow, C, Ihi, Ilo, Qlo: rational(C[0], Ilo, S.ha), Qhi: rational(C[1], Ihi, S.ha), ok, lim, eTop };
}

// 不用 fitBounds：地球投影下搭配大片 padding 會算出錯的 zoom、鏡頭停在地球全景（tsunami.js 的 frameView 有同樣記錄）。
// 和可視範圍一樣，在麥卡托座標算出框住集水區的中心與 zoom，再用帶 padding 的 flyTo
function frameView() {
  const { F, B } = run, { G, WORLD } = F, pad = viewPadding(), box = map.getContainer();
  let x0 = G, x1 = 0, y0 = G, y1 = 0;
  for (let i = 0; i < B.n; i++) { const c = B.q[i], x = c % G, y = (c - x) / G; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const aw = Math.max(120, box.clientWidth - pad.left - pad.right), ah = Math.max(120, box.clientHeight - pad.top - pad.bottom);
  const fw = (x1 - x0 + 1) / WORLD, fh = (y1 - y0 + 1) / WORLD; // 集水區佔整個世界（麥卡托）的寬、高比例
  const zoom = clamp(Math.log2(Math.min(aw / (fw * 512 * 1.15), ah / (fh * 512 * 1.3))), 5, 14);
  const cam = { center: [lonAt(F.x0 + (x0 + x1 + 1) / 2, WORLD), latAt(F.y0 + (y0 + y1 + 1) / 2, WORLD)], zoom, padding: pad, pitch: isMobile() ? 30 : 45, bearing: 0 };
  if (reduceMQ.matches) map.jumpTo(cam);
  else map.flyTo({ ...cam, duration: 1500, essential: false });
}

// ---------------------------------------------------------------- 面板
const fmtArea = (S) => (S.ha < 100 ? `${S.ha.toFixed(1)} 公頃` : S.km2 < 100 ? `${fmtInt(S.ha)} 公頃（${S.km2.toFixed(1)} km²）` : `${fmtInt(S.km2)} km²`);
const fmtKm = (m) => (m >= 10000 ? `${fmtInt(m / 1000)} km` : `${(m / 1000).toFixed(m >= 1000 ? 1 : 2)} km`);
// 門檻取四捨五入後的值（9.97 顯示「10」不是「10.0」）；不到 1 m³/s 取兩位有效數字，不顯示「0.0」
const fmtQ = (q) => (q >= 99.5 ? fmtInt(q) : q >= 9.95 ? q.toFixed(0) : q >= 0.995 ? q.toFixed(1) : q.toPrecision(2));
const range = (a, b, f) => (f(a) === f(b) ? f(a) : `${f(a)}–${f(b)}`);

// 最長流路縱剖面（從最遠點到出口）。集水區只有出口一格（小礁岩、一格寬沙洲）時最長流路為 0：
// 不畫折線與填色（0/0 會讓座標變成 NaN），軸標文字照常
function pathSvg() {
  const { F, B, S } = run, { E } = F, W = 220, H = 92, top = Math.max(S.eFar, ...B.path.map((c) => E[c])), bot = Math.min(S.eOut, 0);
  const pts = B.path.map((c) => `${(((S.Lt - B.len[c]) / S.Lt) * W).toFixed(1)},${(H - ((Math.max(0, E[c]) - bot) / Math.max(1, top - bot)) * H).toFixed(1)}`);
  return `<svg class="bs-prof" viewBox="-4 -14 ${W + 8} ${H + 30}" role="img" aria-label="最長流路縱剖面：長 ${fmtKm(S.Lt)}，從海拔 ${fmtInt(S.eFar)} m 到出口 ${fmtInt(S.eOut)} m">
    ${S.Lt > 0 ? `<polygon class="bs-prof-fill" points="0,${H} ${pts.join(' ')} ${W},${H}"/><polyline class="bs-prof-line" points="${pts.join(' ')}"/>` : ''}
    <text class="bs-axis" x="0" y="-4">${fmtInt(S.eFar)} m</text><text class="bs-axis" x="${W}" y="-4" text-anchor="end">出口 ${fmtInt(S.eOut)} m</text>
    <text class="bs-axis" x="0" y="${H + 13}">最遠點</text><text class="bs-axis" x="${W}" y="${H + 13}" text-anchor="end">${fmtKm(S.Lt)}</text></svg>`;
}

function renderPanel() {
  const { S } = run, where = `${run.o.lat.toFixed(3)}°N ${run.o.lon.toFixed(3)}°E`;
  $('profileStats').innerHTML = S.truncated
    ? `${esc(where)} · 集水面積超過 <b>${fmtArea(S)}</b>（超出計算範圍）`
    : `${esc(where)} · 集水面積 <b>${fmtArea(S)}</b> · 最長流路 <b>${fmtKm(S.Lt)}</b> · 落差 <b>${fmtInt(S.eFar - S.eOut)} m</b> · 平均坡度 <b>${Math.round(S.slope)}%</b>`;
  setProfileNote(`依水土保持技術規範（114 年 5 月 7 日版）第 16–19 條。地形約 ${Math.round(run.F.K[run.F.half])} m 一格（Terrarium），流向以 D8 最陡下降計算，不含人工排水、涵管、水庫操作與土地利用；年雨量與集水區狀況請依當地資料選。結果只供學習與量級參考，不能取代水土保持計畫或水利設計。`);
  const tChips = TS.map((t) => `<button class="chip" type="button" data-bs-t="${t}" aria-pressed="${t === S.T}">${t} 年</button>`).join('');
  const cChips = CATS.map((c, i) => `<button class="chip" type="button" data-bs-cat="${i}" aria-pressed="${i === S.cat}" title="無開發整地 ${c.c.join('–')}；整地後 ${[...new Set(c.graded)].join('–')}">${c.name}</button>`).join('');
  const dChips = DEVS.map((d, i) => `<button class="chip" type="button" data-bs-dev="${i}" aria-pressed="${i === S.dev}">${d}</button>`).join('');
  setProfileMessage(`<div class="bs">
    <div class="bs-left">${S.truncated ? '' : pathSvg()}<p class="bs-cursor" id="bsCursor">${isMobile() ? '點地圖上一處' : '游標移到地圖上'}：看那一點的上游集水面積。</p></div>
    <div class="bs-side">
      <div class="bs-row"><label class="bs-k" for="bsP">年平均雨量</label><input class="range" type="range" id="bsP" min="1000" max="5000" step="100" value="${S.P}" aria-valuetext="${fmtInt(S.P)} 毫米"><b id="bsPv">${fmtInt(S.P)} mm</b></div>
      <div class="bs-row" role="group" aria-label="重現期距"><span class="bs-k">重現期距</span>${tChips}</div>
      <div class="bs-row" role="group" aria-label="集水區狀況（逕流係數）"><span class="bs-k">集水區狀況</span>${cChips}</div>
      <div class="bs-row" role="group" aria-label="開發狀態"><span class="bs-k">開發</span>${dChips}</div>
      <div class="bs-out" id="bsOut"></div>
      <div class="bs-row"><button class="chip" type="button" id="bsRide"${S.truncated || run.B.path.length < 3 ? ' hidden' : ''}>沿最長流路飛覽</button><button class="chip" type="button" id="bsAgain">換一點</button></div>
    </div>
  </div>`);
  const box = $('profileChart');
  // 拖動滑桿時數字即時更新，網址與播報等停手 0.4 秒後才做（見 renderOut）
  $('bsP').addEventListener('input', (e) => { S.P = +e.target.value; $('bsPv').textContent = `${fmtInt(S.P)} mm`; e.target.setAttribute('aria-valuetext', `${fmtInt(S.P)} 毫米`); renderOut(false); });
  box.querySelectorAll('[data-bs-t]').forEach((b) => b.addEventListener('click', () => { S.T = +b.dataset.bsT; pressOnly(box, 'data-bs-t', b); renderOut(); }));
  box.querySelectorAll('[data-bs-cat]').forEach((b) => b.addEventListener('click', () => { S.cat = +b.dataset.bsCat; S.auto = false; pressOnly(box, 'data-bs-cat', b); renderOut(); }));
  box.querySelectorAll('[data-bs-dev]').forEach((b) => b.addEventListener('click', () => { S.dev = +b.dataset.bsDev; pressOnly(box, 'data-bs-dev', b); renderOut(); }));
  $('bsAgain').addEventListener('click', () => startPicking());
  $('bsRide').addEventListener('click', ride);
  renderOut();
}

function pressOnly(box, attr, btn) {
  box.querySelectorAll(`[${attr}]`).forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
}

// 網址與螢幕閱讀器播報在面板數字更新完之後才做；拖動滑桿時（now 為 false）等停手 0.4 秒。
// WebKit 10 秒內 replaceState 超過 100 次會丟 SecurityError：舊版每次 input 都在更新數字之前寫網址，
// 拖幾趟滑桿後例外讓集流時間、洪峰流量停在舊值。網址的經緯度存 6 位小數，重開時吸附到同一格；集水區狀況是預選時留空
function settleOut() {
  clearTimeout(run.hashT);
  if (!run.S) return;
  const { S } = run, u = `#basin=${run.o.lon.toFixed(6)},${run.o.lat.toFixed(6)},${S.P},${S.T},${S.auto ? '' : S.cat},${S.dev}`;
  if (location.hash !== u) {
    try { history.replaceState(null, '', u); } catch (err) { console.warn('[basin]', err); }
  }
  announce?.(run.say);
}

function renderOut(now = true) {
  const { S } = run, el = $('bsOut');
  if (!el) return;
  const low = S.lower ? fmtArea({ ha: S.lower / 1e4, km2: S.lower / 1e6 }) : '';
  const lowWarn = low ? `<p class="bs-warn">換用較粗的地形後，出口附近的河道和較細的地形對不上，這個集水區可能偏小（較細的地形已知至少 ${low}）。請把點移到上游一點的主河道溪流線上再試。</p>` : '';
  const lowSay = low ? `較粗與較細的地形河道對不上，集水區可能偏小，較細的地形已知至少 ${low}。` : '';
  let say;
  if (S.truncated) {
    el.innerHTML = `<p class="bs-warn">集水區超出計算範圍（半邊 ${STAGES[run.stage].km} km${S.short ? '；更大範圍的地形讀取失敗' : ''}），只知道面積至少 ${fmtArea(S)}；不估集流時間與洪峰流量。</p>${lowWarn}`;
    say = `集水區超出計算範圍，面積至少 ${fmtArea(S)}。${S.short ? '更大範圍的地形讀取失敗。' : ''}${lowSay}`;
  } else {
    const h = hydro(), cat = CATS[S.cat];
    const tc = range(h.fast.tc, h.slow.tc, (v) => fmtInt(v));
    const cText = h.C[0] === h.C[1] ? h.C[0].toFixed(2) : `${h.C[0].toFixed(2)}–${h.C[1].toFixed(2)}`;
    const q = h.ok
      ? `<dt>洪峰流量 Q<sub>p</sub></dt><dd><b>${range(h.Qlo, h.Qhi, fmtQ)} m³/s</b>（C ${cText}，${esc(DEVS[S.dev])}・${esc(cat.name)}${S.auto ? '，依平均坡度預選' : ''}）· 每 km² ${range(h.Qlo / S.km2, h.Qhi / S.km2, (v) => v.toFixed(1))} m³/s</dd>`
      : `<dt>洪峰流量</dt><dd class="bs-warn">集水面積 ${fmtInt(S.ha)} 公頃，超過 1,000 公頃：第 17 條的合理化公式只用於 1,000 公頃以內（無實測資料時），這裡不估；較大的集水區一般依實測資料做單位歷線等分析。</dd>`;
    el.innerHTML = `<dl>
    <dt>集流時間 t<sub>c</sub></dt><dd><b>${tc} 分</b>（漫地流 ${fmtInt(Math.min(h.lim, S.Lt))} m${S.dev ? '（開發坡面上限）' : ''} ÷ 0.6–0.3 m/s ＝ ${range(h.fast.t1, h.slow.t1, (v) => fmtInt(v))} 分；河道 ${fmtKm(Math.max(0, S.Lt - h.lim))}、落差 ${fmtInt(Math.max(0, h.eTop - S.eOut))} m，芮哈公式 ${fmtInt(h.fast.t2)} 分）</dd>
    <dt>降雨強度 I</dt><dd><b>${range(h.Ilo, h.Ihi, (v) => fmtInt(v))} mm/h</b>（${S.T} 年重現期、延時＝集流時間、年雨量 ${fmtInt(S.P)} mm）</dd>
    ${q}
  </dl>${S.slope < FLAT_PCT ? `<p class="bs-warn">集水區平均坡度不到 ${FLAT_PCT}%：平地的河道有堤防、河床寬平，排水靠渠道，地形格網分不太出水往哪流，範圍可能偏小或偏離。大河請點在出山口的河道上。</p>` : ''}${lowWarn}`;
    say = `集水面積 ${fmtArea(S)}，最長流路 ${fmtKm(S.Lt)}，集流時間 ${tc} 分，${S.T} 年重現期降雨強度 ${range(h.Ilo, h.Ihi, (v) => fmtInt(v))} 毫米每小時，${h.ok ? `洪峰流量約 ${range(h.Qlo, h.Qhi, fmtQ)} 立方公尺每秒。` : '面積超過 1,000 公頃，不以合理化公式估洪峰流量。'}${lowSay}`;
  }
  setProfileSummary(say);
  run.say = say;
  clearTimeout(run.hashT);
  if (now) settleOut();
  else run.hashT = setTimeout(settleOut, 400);
}

function ride() {
  const { F, B, S } = run, { E } = F;
  const path = B.path.map((c) => ({ p: cellLngLat(c), d: (S.Lt - B.len[c]) / 1000, e: Math.max(0, E[c]) }));
  startCustomRide({ path, title: `集水區最長流路飛覽（${fmtKm(S.Lt)}）`, kmps: Math.max(0.2, S.Lt / 1000 / 32), zoom: run.stage ? 11.6 : 13, look: Math.min(1, S.Lt / 1000 / 12) });
}

// 游標處的上游集水面積；在集水區內時加上沿流路到出口的距離（直接讀記憶體中的格網）
export function hover(lngLat) {
  const el = $('bsCursor');
  if (!el || !run.F) return;
  const F = run.F, x = Math.floor(worldX(lngLat.lng, F.WORLD) - F.x0), y = Math.floor(worldY(lngLat.lat, F.WORLD) - F.y0);
  if (x < 0 || y < 0 || x >= F.G || y >= F.G) { el.textContent = '游標在計算範圍外。'; return; }
  const c = y * F.G + x, e = F.E[c];
  if (run.R.sea[c]) { el.textContent = '海面'; return; }
  const a = run.R.acc[c] / 1e4, up = a < 100 ? `${a.toFixed(1)} 公頃` : a < 10000 ? `${fmtInt(a)} 公頃` : `${fmtInt(a / 100)} km²`;
  el.innerHTML = `海拔 ${fmtInt(e)} m · 這一點的上游集水 <b>${up}</b>${run.B.inB[c] ? ` · 在集水區內，沿流路到出口 <b>${fmtKm(run.B.len[c])}</b>` : ' · 不在這個集水區'}`;
}

export function clear() {
  run.token++;
  clearTimeout(run.hashT);
  stopAnim();
  bs.picking = false;
  bs.on = false;
  run.F = null; run.R = null; run.B = null; run.S = null;
  document.body.classList.remove('profile-bs');
  if (!map.getSource('basin')) return;
  map.setLayoutProperty('basin', 'visibility', 'none');
  map.getSource('basin-fx').setData(EMPTY);
  // 同 settleOut：WebKit 寫網址超量時丟例外，不能讓它中斷 clearPanelTools 後面的收尾
  if (location.hash.startsWith('#basin=')) try { history.replaceState(null, '', location.pathname + location.search); } catch (err) { console.warn('[basin]', err); }
}

// 測試與除錯用
export const debug = { run, STAGES, CATS, FLAT_PCT, flow, snap, relocate, basin, meanSlope, concTime, intensity, rational, hydro, fmtQ, get canvas() { return canvas; } };
