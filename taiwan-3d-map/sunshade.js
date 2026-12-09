// 山影與日照時數：第一次打開「山影」、「日照時數地圖」或開 #sunmap= 網址時才載入。
// 山影：沿太陽方位一格一格往背光側傳遞「陰影高度」（line sweep），每個太陽位置把全部格點掃一遍。
// 含地球曲率與大氣折射：等效地球半徑 7,323 km，與雙點通視、環景、可視範圍相同。
// 見光判斷：太陽上緣的視仰角（幾何仰角加大氣折射，再加日面半徑）高於地形就照得到，平地上與天文的日出、日落一致；
// 另外要高過平地的日出門檻（−0.833°，再加山高造成的地平線下沉，同 nextSunrise）。
// 整個範圍用中心點的太陽位置；離中心 40 km 處日出、日落時刻約差 2 分鐘。
// 地形是 Terrarium 圖磚（zoom 11／10，約 70／140 m 一格），不含建物、樹木與雲；只算直射，不算散射與雲量。

let map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, sunPosition, sunDate, state, SEASONS, setSeason,
  openProfile, closeProfile, setProfileMessage, setProfileNote, setProfileSummary, prep, toast, isMobile, setSheet,
  stopTour, stopOrbit, stopRide, viewPadding, sm, reduceMQ, compassWord, EMPTY, announce;

export function init(api) {
  ({ map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, sunPosition, sunDate, state, SEASONS, setSeason,
    openProfile, closeProfile, setProfileMessage, setProfileNote, setProfileSummary, prep, toast, isMobile, setSheet,
    stopTour, stopOrbit, stopRide, viewPadding, sm, reduceMQ, compassWord, EMPTY, announce } = api);
}

const RAD = Math.PI / 180;
const R_EFF = 7323e3; // 等效地球半徑（公尺）
const MARGIN_KM = 25; // 計算範圍外加的遮擋邊界：太陽仰角 5° 時，2,000 m 的落差影長約 23 km
const STEP = 10; // 日照時數每 10 分鐘取一次太陽位置（取每段中點）
const DAY0 = 270, DAY1 = 1140; // 台灣時間 04:30–19:00，同環景見光時窗
const NS = (DAY1 - DAY0) / STEP; // 87 段
const WORDS = Math.ceil(NS / 32); // 每格記錄哪幾段照得到（3 個 32 位元）
const H_MAX = 14; // 色階上限（小時）
const SEASON_WORDS = { today: '今天', spring: '春分', summer: '夏至', autumn: '秋分', winter: '冬至' };
// 範圍同 viewshed.js：含金門、馬祖、澎湖、蘭嶼與綠島
const inArea = (lon, lat) => lon > 118 && lon < 124 && lat > 20.5 && lat < 27;
// 平地日出門檻加山高的地平線下沉（同 nextSunrise）；反過來，某個太陽仰角下海拔至少多高才看得到太陽
const dipAlt = (e) => -0.833 - (1.76 / 60) * Math.sqrt(Math.max(0, e));
const needElev = (alt) => (alt >= -0.833 ? -Infinity : (((-0.833 - alt) * 60) / 1.76) ** 2);
// 太陽上緣的視仰角：大氣折射用 Sæmundsson 公式，日面半徑 0.267°；幾何仰角 −0.833° 時約為 0°。
// 上限 89.99°：太陽接近天頂（夏至正午的北回歸線一帶）時加上日面半徑會超過 90°，tan 變負，整片會被判成陰影
export const effAlt = (alt) => { const h = Math.max(-2, alt); return Math.min(89.99, alt + 1.02 / 60 / Math.tan((h + 10.3 / (h + 5.11)) * RAD) + 0.267); };

// ---------------------------------------------------------------- 陰影掃描
// F：{ G, E, K }（E 已把海面壓成 0 m）；az、alt：太陽方位與仰角（度）。
// 結果寫進 B.lit（1＝照得到）；B.S 是各格的「陰影高度」，B.D 是到造成陰影那一格的水平距離（曲率用）。
// 從太陽那一側的邊界開始，每一格看上游（朝太陽）相鄰兩格內插出的陰影高度：
// 往背光側走一格 dl，陰影面下降 dl·tan(仰角)，再加地球曲率的下降；地面比陰影面高就照得到。
// 一律一列一列處理（記憶體連續，快約 4 倍）：太陽偏東、偏西時改在轉置的格網上算，B.T 為 true，
// 這時 lit 的索引是 x·G＋y。
export function sweep(F, az, alt, B) {
  const { G, K } = F, { S, D, lit } = B;
  const ux = Math.sin(az * RAD), uy = -Math.cos(az * RAD); // 朝太陽的方向；格網 y 朝南
  const T = Math.abs(ux) >= Math.abs(uy);
  const E = T ? (F.ET ||= transpose(F.E, G)) : F.E;
  const s = T ? Math.sign(ux) : Math.sign(uy), t = T ? uy / Math.abs(ux) : ux / Math.abs(uy); // 上游列在 r＋s，行再偏 t 格
  const fl = Math.floor(t), fr = t - fl, L = Math.hypot(1, t);
  const tanA = Math.tan(effAlt(alt) * RAD), k2 = 1 / (2 * R_EFF);
  const first = s > 0 ? G - 1 : 0;
  for (let q = 0; q < G; q++) { const c = first * G + q; S[c] = E[c]; D[c] = 0; lit[c] = 1; }
  for (let r = first - s; r >= 0 && r < G; r -= s) {
    const row = r * G, upRow = (r + s) * G, kRow = K[r] * L;
    for (let q = 0; q < G; q++) {
      const c = row + q, e = E[c], q0 = q + fl;
      if (q0 < 0 || q0 + 1 >= G) { S[c] = e; D[c] = 0; lit[c] = 1; continue; }
      const a = upRow + q0, b = a + 1, dl = T ? K[q] * L : kRow; // 每格公尺數隨緯度（原本的列）變
      const su = S[a] + (S[b] - S[a]) * fr, du = D[a] + (D[b] - D[a]) * fr;
      const cand = su - dl * tanA - (2 * du + dl) * dl * k2;
      if (e >= cand) { S[c] = e; D[c] = 0; lit[c] = 1; } else { S[c] = cand; D[c] = du + dl; lit[c] = 0; }
    }
  }
  B.T = T;
}

function transpose(E, G) {
  const out = new Float32Array(G * G);
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) out[x * G + y] = E[y * G + x];
  return out;
}

// ---------------------------------------------------------------- 計算範圍
// 畫面中央的方格（半邊 5–40 km，手機最多 30 km），外加遮擋邊界；半邊 25 km（手機 12 km）以內用 zoom 11，否則 zoom 10
export function viewArea() {
  const c = map.getCenter(), box = map.getContainer();
  const kmPx = (40075.016 * Math.cos(c.lat * RAD)) / (512 * 2 ** map.getZoom());
  const half = Math.round(clamp((Math.max(box.clientWidth, box.clientHeight) / 2) * kmPx, 5, isMobile() ? 30 : 40));
  return { lon: +c.lng.toFixed(4), lat: +c.lat.toFixed(4), half };
}
const zoomFor = (half) => (half <= (isMobile() ? 12 : 25) ? 11 : 10);

async function loadArea(v) {
  const z = zoomFor(v.half);
  const F = await demGrid(v.lon, v.lat, v.half + MARGIN_KM, z);
  const { E, G } = F;
  let maxE = 0;
  for (let c = 0; c < E.length; c++) { if (E[c] < 0) E[c] = 0; else if (E[c] > maxE) maxE = E[c]; }
  const hi = Math.ceil((v.half * 1000) / F.K[F.half]), nI = 2 * hi + 1, i0 = F.half - hi;
  const sea = new Uint8Array(nI * nI);
  for (let y = 0, i = 0; y < nI; y++) for (let x = 0; x < nI; x++, i++) sea[i] = E[(i0 + y) * G + i0 + x] <= 0 ? 1 : 0;
  return { ...v, z, F, maxE, i0, nI, sea, B: { S: new Float32Array(G * G), D: new Float32Array(G * G), lit: new Uint8Array(G * G) } };
}

// 目前的範圍還涵蓋畫面、解析度也合適時沿用，不重讀地形
function covers(A, v) {
  if (!A || zoomFor(v.half) !== A.z) return false;
  const dx = (v.lon - A.lon) * 111.32 * Math.cos(A.lat * RAD), dy = (v.lat - A.lat) * 110.57;
  return Math.hypot(dx, dy) + v.half <= A.half * 1.15 && v.half >= A.half * 0.45;
}

// ---------------------------------------------------------------- 圖層
const run = { token: 0, A: null, mode: null, H: null, frame: 0, anim: false, raf: 0, loading: null, shadeRaf: 0, moveTimer: 0, overlay: -1, replay: false };
let canvas, cx2d, img;

function ensureLayers() {
  if (map.getSource('sunshade')) return;
  canvas = document.createElement('canvas');
  canvas.width = 1; canvas.height = 1;
  cx2d = canvas.getContext('2d');
  const c = map.getCenter();
  map.addSource('sunshade', { type: 'canvas', canvas, coordinates: [[c.lng - 0.01, c.lat + 0.01], [c.lng + 0.01, c.lat + 0.01], [c.lng + 0.01, c.lat - 0.01], [c.lng - 0.01, c.lat - 0.01]], animate: false });
  map.addSource('sunshade-fx', { type: 'geojson', data: EMPTY, attribution: '地形 Mapzen Terrarium／山影與日照時數為本站計算' });
  // 山影一律在可視範圍、集水區、海嘯色塊下面：插在目前最下層的那一個（都還沒建時是 parks）之下；
  // 那三個工具插在 parks 正下方，之後才建也會在山影上面，疊放順序不再取決於先用哪個工具
  const before = map.getLayersOrder().find((id) => ['tsunami', 'viewshed', 'basin', 'parks'].includes(id));
  map.addLayer({ id: 'sunshade', type: 'raster', source: 'sunshade', layout: { visibility: 'none' }, paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, before);
  map.addLayer({ id: 'sunshade-box', type: 'line', source: 'sunshade-fx', layout: { visibility: 'none' }, paint: { 'line-color': '#ffd76a', 'line-width': 1.2, 'line-opacity': 0.6, 'line-dasharray': [3, 2] } }, map.getLayer('cursor') ? 'cursor' : undefined);
}

function place(A) {
  ensureLayers();
  const { F, i0, nI } = A, x0 = F.x0 + i0, y0 = F.y0 + i0, W = F.WORLD;
  if (canvas.width !== nI) { canvas.width = nI; canvas.height = nI; }
  img = cx2d.createImageData(nI, nI);
  const ring = [[lonAt(x0, W), latAt(y0, W)], [lonAt(x0 + nI, W), latAt(y0, W)], [lonAt(x0 + nI, W), latAt(y0 + nI, W)], [lonAt(x0, W), latAt(y0 + nI, W)]];
  map.getSource('sunshade').setCoordinates(ring);
  map.getSource('sunshade-fx').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: [...ring, ring[0]] }, properties: {} });
}

function show(on) {
  if (!map.getSource('sunshade')) return;
  map.setLayoutProperty('sunshade', 'visibility', on ? 'visible' : 'none');
  map.setLayoutProperty('sunshade-box', 'visibility', on ? 'visible' : 'none');
}

function upload() {
  cx2d.putImageData(img, 0, 0);
  const src = map.getSource('sunshade');
  // 同 tsunami.js、viewshed.js：3D 地形開著時，canvas 內容更新不會讓地形貼圖快取重畫，改一次 feature state 讓圖源 revision 遞增
  map.setFeatureState({ source: 'sunshade', id: 0 }, { frame: ++run.frame });
  src.play();
  if (!run.anim) requestAnimationFrame(() => requestAnimationFrame(() => { if (!run.anim) src.pause(); }));
  map.triggerRepaint();
}

// 範圍沿用或重讀；重讀時舊的圖還留在地圖上，讀完才換
async function ensureArea(v, token) {
  if (covers(run.A, v)) return run.A;
  const A = await loadArea(v);
  if (token !== run.token) return null;
  run.A = A;
  run.H = null;
  place(A);
  return A;
}

// 兩種圖都關掉時放掉格網與暫存（半邊 25 km、zoom 11 時約 40 MB）；地形圖磚仍在 demTile 的快取裡
function release() {
  run.A = null;
  run.H = null;
}

// ---------------------------------------------------------------- 山影（依日照滑桿的時刻）
const SHADE = [6, 10, 34, 174]; // 衛星影像本身偏暗，陰影要夠深才看得出來（不透明度約 0.68）

// lit 的索引：B.T 時是轉置的 x·G＋y（見 sweep）
const litStart = (B, G, i0, y) => (B.T ? i0 * G + i0 + y : (i0 + y) * G + i0);

function paintShade(A, need) {
  const { F, B, i0, nI, sea } = A, G = F.G, d = img.data, step = B.T ? G : 1;
  let land = 0, dark = 0;
  for (let y = 0, i = 0, o = 0; y < nI; y++) {
    let c = (i0 + y) * G + i0, l = litStart(B, G, i0, y);
    for (let x = 0; x < nI; x++, c++, l += step, i++, o += 4) {
      const lit = B.lit[l] && F.E[c] >= need;
      if (!sea[i]) { land++; if (!lit) dark++; }
      d[o] = SHADE[0]; d[o + 1] = SHADE[1]; d[o + 2] = SHADE[2]; d[o + 3] = lit ? 0 : SHADE[3];
    }
  }
  return land ? dark / land : 0;
}

function drawShade() {
  run.shadeRaf = 0;
  const A = run.A;
  if (run.mode !== 'shade' || !A) return;
  const { azimuth, altitude } = sunPosition(sunDate(), A.lat, A.lon);
  const hint = $('shadeHint');
  if (altitude < dipAlt(A.maxE)) {
    show(false);
    hint.textContent = '太陽在地平線下，沒有山影。';
    return;
  }
  sweep(A.F, azimuth, altitude, A.B);
  const frac = paintShade(A, needElev(altitude));
  upload();
  show(true);
  hint.textContent = `山影範圍：畫面中央 ${A.half * 2} km 見方，地形約 ${Math.round(A.F.K[A.F.half])} m 一格。此刻 ${Math.round(frac * 100)}% 的陸地在陰影裡。`;
}

export async function setShade(on) {
  sm.shade = on;
  $('sunShade').checked = on;
  const hint = $('shadeHint');
  if (!on) {
    if (run.mode === 'shade') { run.mode = null; run.token++; show(false); release(); }
    hint.hidden = true;
    hint.textContent = ''; // aria-describedby 指向它：隱藏時清空，螢幕閱讀器不會念到舊的範圍與失敗訊息
    return;
  }
  // 先檢查範圍：被拒絕時不動已開著的日照時數地圖
  const v = viewArea();
  if (!inArea(v.lon, v.lat)) { toast('請先把畫面移到台灣'); sm.shade = false; $('sunShade').checked = false; return; }
  if (sm.on) closeProfile(); // 日照時數地圖開著時先收掉，兩種圖不疊在一起
  run.mode = 'shade';
  hint.hidden = false;
  const token = ++run.token;
  if (!covers(run.A, v)) hint.textContent = '讀取地形…';
  try {
    if (!(await ensureArea(v, token))) return;
    drawShade();
  } catch (err) {
    console.warn('[sunshade]', err);
    if (token === run.token) { hint.textContent = '地形資料讀取失敗，請稍後再試。'; toast('山影的地形資料讀取失敗'); }
  }
}

// app.js 的日照滑桿與季節鈕會呼叫：what 為 'time' 或 'date'
export function onSun(what) {
  if (run.mode === 'shade') { if (!run.shadeRaf) run.shadeRaf = requestAnimationFrame(drawShade); return; }
  if (run.mode !== 'hours' || !run.A) return;
  if (what === 'date' || (run.H && run.H.key !== dateKey())) { computeHours(run.A); return; }
  if (run.H?.done && !run.anim) scrub();
}

// 山影模式下移動地圖：停下 0.4 秒後，範圍不夠或解析度不合才重讀
export function onMove() {
  if (run.mode !== 'shade') return;
  clearTimeout(run.moveTimer);
  run.moveTimer = setTimeout(() => {
    const v = viewArea();
    if (run.mode !== 'shade' || covers(run.A, v) || !inArea(v.lon, v.lat)) return;
    const token = ++run.token;
    // 讀取失敗時舊範圍的陰影還留著，說明列改寫失敗（手機面板可能收著，另跳提示）；token 過期（已關山影或又移動）不寫
    ensureArea(v, token).then((A) => { if (A) drawShade(); }, (err) => {
      console.warn('[sunshade]', err);
      if (token !== run.token) return;
      $('shadeHint').textContent = '地形資料讀取失敗，移動地圖或重新打開山影再試。';
      toast('山影的地形資料讀取失敗');
    });
  }, 400);
}

// ---------------------------------------------------------------- 日照時數地圖
// 色階：0 小時深紫 → 6 小時藍綠 → 12 小時以上暖黃
const STOPS = [[0, [40, 20, 78]], [3, [76, 48, 148]], [6, [44, 124, 184]], [8, [48, 170, 150]], [10, [150, 204, 92]], [12, [246, 214, 84]], [14, [255, 240, 176]]];
const LUT = Array.from({ length: NS + 1 }, (_, n) => {
  const h = Math.min(H_MAX, (n * STEP) / 60);
  let k = 1;
  while (k < STOPS.length - 1 && STOPS[k][0] < h) k++;
  const [h0, c0] = STOPS[k - 1], [h1, c1] = STOPS[k], f = clampF((h - h0) / (h1 - h0));
  return [0, 1, 2].map((i) => Math.round(c0[i] + (c1[i] - c0[i]) * f)).concat(158);
});
function clampF(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
const SHADOW_NOW = [8, 10, 26, 178];

function dateKey() {
  const t = new Date(sunDate().getTime() + 8 * 3600e3);
  return `${state.season}:${t.getUTCFullYear()}-${t.getUTCMonth() + 1}-${t.getUTCDate()}`;
}

function daySamples(A) {
  const t = new Date(sunDate().getTime() + 8 * 3600e3);
  const mid = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - 8 * 3600e3; // 台灣時間 00:00
  const samples = [];
  for (let k = 0; k < NS; k++) {
    const mins = DAY0 + k * STEP + STEP / 2;
    const p = sunPosition(new Date(mid + mins * 60000), A.lat, A.lon);
    samples.push({ k, mins, az: p.azimuth, alt: p.altitude, need: needElev(p.altitude) });
  }
  return { month: t.getUTCMonth() + 1, day: t.getUTCDate(), samples };
}

function accumulate(A, H, s) {
  const { F, B, i0, nI } = A, G = F.G, w = s.k >> 5, bit = 1 << (s.k & 31), step = B.T ? G : 1;
  for (let y = 0, i = 0; y < nI; y++) {
    let c = (i0 + y) * G + i0, l = litStart(B, G, i0, y);
    for (let x = 0; x < nI; x++, c++, l += step, i++) {
      if (B.lit[l] && F.E[c] >= s.need) { H.cnt[i]++; H.bits[i * WORDS + w] |= bit; }
    }
  }
}

const litAt = (H, i, k) => (H.bits[i * WORDS + (k >> 5)] >>> (k & 31)) & 1;

// cnt：各格累積到目前的段數；over：疊上第幾段的山影（−1 不疊）
function paintHours(A, cnt, H, over) {
  const d = img.data, n = A.nI * A.nI, sea = A.sea;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const col = over >= 0 && !litAt(H, i, over) ? SHADOW_NOW : sea[i] ? null : LUT[cnt[i]];
    if (!col) { d[o + 3] = 0; continue; }
    d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = col[3];
  }
}

const hm = (mins) => (mins >= 60 ? `${Math.floor(mins / 60)} 小時${mins % 60 ? ` ${mins % 60} 分` : ''}` : `${mins} 分`);
const clock = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
const dateText = (H) => `${SEASON_WORDS[state.season] || ''} ${H.month}/${H.day}`;
// 時數是晴天時地形允許的直射上限：氣象站的日照時數只計直接日射達 120 W/m² 的時間（WMO），太陽很低時不算。
// 說明列固定截成兩行，句尾再加字會把原本的限制句截掉，所以放在色階單位（看得到）與螢幕閱讀器摘要
const SKY_CAP = '數值是晴天時地形允許的直射上限；氣象站的日照時數只計直接日射達 120 W/m² 的時間，太陽很低時不算，數值會較低。';

export async function openHours(v) {
  // 先檢查範圍：被拒絕時不清掉原本的工具、剖面、導覽與山影
  v = v || viewArea();
  if (!inArea(v.lon, v.lat)) { toast('請先把畫面移到台灣'); return; }
  prep();
  stopOrbit(); stopTour(); stopRide();
  if (isMobile()) setSheet(false);
  if (sm.shade) setShade(false);
  sm.on = true;
  run.mode = 'hours';
  document.body.classList.add('profile-sm');
  openProfile();
  $('profileTitle').textContent = '日照時數';
  $('profileStats').textContent = '讀取地形格網…';
  setProfileNote('');
  setProfileMessage(`<div class="busy">讀取畫面中央 ${v.half * 2} km 見方的地形…</div>`);
  const token = ++run.token;
  try {
    const A = await ensureArea(v, token);
    if (A) computeHours(A);
  } catch (err) {
    console.warn('[sunshade]', err);
    if (token !== run.token) return;
    setProfileMessage('<div class="busy">地形資料讀取失敗，請稍後再試</div>');
    $('profileStats').textContent = '讀取失敗';
  }
}

const clockLine = (H, s) => `${esc(dateText(H))} · <b>${clock(s.mins - STEP / 2)}</b> 太陽方位 ${Math.round(s.az)}°（${compassWord(s.az)}）· 仰角 ${Math.max(0, Math.round(s.alt))}°`;

// 一天的山影掃過畫面、日照時數同時累積：每一幀最多算 40 ms，整段至少 2.4 秒；減少動態時算完才畫
function computeHours(A) {
  stopAnim();
  const token = ++run.token;
  const day = daySamples(A), n = A.nI * A.nI;
  const H = { key: dateKey(), month: day.month, day: day.day, samples: day.samples, cnt: new Uint8Array(n), bits: new Uint32Array(n * WORDS), done: false };
  run.H = H;
  run.overlay = -1;
  const active = H.samples.filter((s) => s.need <= A.maxE);
  history.replaceState(null, '', `#sunmap=${A.lon.toFixed(4)},${A.lat.toFixed(4)},${A.half},${state.season}`);
  renderPanel(true);
  const quiet = reduceMQ.matches, t0 = performance.now(), DUR = 2400;
  let next = 0, shown = 0;
  run.anim = !quiet;
  const tick = () => {
    if (token !== run.token) return;
    const start = performance.now(), goal = quiet ? active.length : Math.max(1, Math.ceil((active.length * (start - t0)) / DUR));
    while (next < Math.min(goal, active.length)) {
      const s = active[next++];
      sweep(A.F, s.az, s.alt, A.B);
      accumulate(A, H, s);
      if (performance.now() - start > 40) break;
    }
    if (next < active.length) {
      if (!quiet && next > shown) {
        shown = next;
        paintHours(A, H.cnt, H, active[next - 1].k);
        upload();
        show(true);
        $('profileStats').innerHTML = clockLine(H, active[next - 1]);
      }
      run.raf = requestAnimationFrame(tick);
      return;
    }
    run.anim = false;
    H.done = true;
    paintHours(A, H.cnt, H, -1);
    upload();
    show(true);
    renderPanel(false);
  };
  run.raf = requestAnimationFrame(tick);
}

// 動畫中 upload() 只 play 不 pause；中途停下時要自己 pause，否則圖源一直在播放，地圖每一幀都重畫、不會閒置
function stopAnim() {
  if (!run.anim) return;
  run.anim = false;
  run.replay = false;
  cancelAnimationFrame(run.raf);
  map.getSource('sunshade')?.pause();
}

// 重播：從已記錄的每段見光位元重畫一天，不必重算
function replay() {
  const { A, H } = run;
  if (!A || !H?.done) return;
  stopAnim();
  const token = ++run.token, cur = new Uint8Array(H.cnt.length), n = cur.length;
  const active = H.samples.filter((s) => s.need <= A.maxE);
  const t0 = performance.now(), DUR = 2400;
  let k = 0;
  run.anim = true;
  run.replay = true;
  run.overlay = -1;
  const sc = $('smScrub');
  if (sc) sc.textContent = '';
  const tick = (now) => {
    if (token !== run.token || !run.anim) return;
    const goal = Math.min(active.length, Math.ceil((active.length * (now - t0)) / DUR));
    for (; k < goal; k++) { const s = active[k].k; for (let i = 0; i < n; i++) cur[i] += litAt(H, i, s); }
    if (k < active.length) {
      const s = active[Math.max(0, k - 1)];
      paintHours(A, cur, H, s.k);
      upload();
      $('profileStats').innerHTML = clockLine(H, s);
      run.raf = requestAnimationFrame(tick);
      return;
    }
    run.anim = false;
    run.replay = false;
    paintHours(A, H.cnt, H, -1);
    upload();
    renderPanel(false);
  };
  run.raf = requestAnimationFrame(tick);
}

// 拖日照滑桿：疊上那個時刻（最近的 10 分鐘段）的山影；滑桿在日出前或日落後時不疊
function scrub() {
  const { A, H } = run, k = Math.round((state.sunMinutes - DAY0 - STEP / 2) / STEP);
  const s = H.samples[k];
  run.overlay = s && s.need <= A.maxE ? k : -1;
  paintHours(A, H.cnt, H, run.overlay);
  upload();
  const el = $('smScrub');
  if (el) el.textContent = run.overlay >= 0 ? `深色是 ${clock(s.mins - STEP / 2)} 的山影（日照時間滑桿）` : '';
}

function frameArea(v) {
  const pad = viewPadding(), box = map.getContainer();
  const aw = Math.max(120, box.clientWidth - pad.left - pad.right), ah = Math.max(120, box.clientHeight - pad.top - pad.bottom);
  const zoom = clamp(Math.log2((40075.016 * Math.cos(v.lat * RAD) * Math.min(aw, ah)) / 2 / (512 * v.half * 1.1)), 7, 13);
  const cam = { center: [v.lon, v.lat], zoom, padding: pad, pitch: isMobile() ? 30 : 45 };
  if (reduceMQ.matches) map.jumpTo(cam);
  else map.flyTo({ ...cam, duration: 1400, essential: false });
}

function stats() {
  const { A, H } = run, n = H.cnt.length;
  let land = 0, sum = 0, low = 0, min = Infinity, max = 0;
  for (let i = 0; i < n; i++) {
    if (A.sea[i]) continue;
    const c = H.cnt[i];
    land++; sum += c;
    if (c * STEP < 240) low++;
    if (c < min) min = c;
    if (c > max) max = c;
  }
  const flat = H.samples.filter((s) => s.alt >= -0.833).length * STEP;
  return { land, avg: land ? (sum * STEP) / land : 0, low: land ? low / land : 0, min: land ? min * STEP : 0, max: max * STEP, flat };
}

function renderPanel(busy) {
  const { A, H } = run;
  let say = '';
  const kind = (k) => `<button class="chip" type="button" data-sm-season="${k}" aria-pressed="${state.season === k}">${SEASON_WORDS[k]}</button>`;
  setProfileNote(`每 10 分鐘取一次太陽位置（整個範圍用中心點的太陽位置），沿太陽方位投影山影，含地球曲率與大氣折射；見光判斷同環景稜線。地形約 ${Math.round(A.F.K[A.F.half])} m 一格，不含建物、樹木與雲，只算直射、不算散射與雲量。`);
  const s = busy ? null : stats();
  if (s) $('profileStats').innerHTML = `${esc(dateText(H))} · ${A.half * 2} km 見方 · 陸地平均直射 <b>${hm(Math.round(s.avg / 10) * 10)}</b>（沒有山擋 ${hm(s.flat)}）· 不到 4 小時的陸地 <b>${Math.round(s.low * 100)}%</b>`;
  const ticks = [0, 2, 4, 6, 8, 10, 12, 14].map((h) => `<span>${h}</span>`).join('');
  setProfileMessage(`<div class="sm">
    <div class="sm-side">
      <div class="sm-legend" aria-hidden="true"><div class="sm-bar"></div><div class="sm-ticks">${ticks}</div><div class="sm-unit">一天直射陽光（小時，晴天上限）</div></div>
      <div class="vs-row" role="group" aria-label="日期"><span class="vs-k">日期</span>${Object.keys(SEASON_WORDS).map(kind).join('')}</div>
      <div class="vs-row"><button class="chip" type="button" id="smReplay"${busy ? ' disabled' : ''}>重播一天</button><button class="chip" type="button" id="smAgain">改算目前畫面</button></div>
      ${s ? `<p class="vs-h">陸地最少 <b>${hm(s.min)}</b>、最多 <b>${hm(s.max)}</b> · 拖「日照時間」滑桿可看各時刻的山影</p>` : '<p class="vs-h">一天的山影正在掃過…</p>'}
      <p class="sm-scrub" id="smScrub"></p>
    </div>
    <div class="sm-side">
      <p class="sm-cursor" id="smCursor">${isMobile() ? '點地圖上一處' : '游標移到地圖上'}：看那裡一天直射幾小時、幾點照到。</p>
      <div id="smStrip"></div>
    </div>
  </div>`);
  // 摘要要在 setProfileMessage 之後寫：setProfileMessage 會清空摘要（同 viewshed.js）
  // 算完（busy 為 false）播報一次；動畫期間不念
  if (s) setProfileSummary(say = `${dateText(H)}，畫面中央 ${A.half * 2} 公里見方內，陸地平均一天直射陽光 ${hm(Math.round(s.avg / 10) * 10)}，沒有山擋時為 ${hm(s.flat)}；最少 ${hm(s.min)}、最多 ${hm(s.max)}；不到 4 小時的陸地占 ${Math.round(s.low * 100)}%。${SKY_CAP}`);
  if (s && !busy) announce?.(say);
  const box = $('profileChart');
  box.querySelectorAll('[data-sm-season]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.smSeason !== state.season) setSeason(b.dataset.smSeason); }));
  $('smReplay').addEventListener('click', replay);
  $('smAgain').addEventListener('click', () => openHours(viewArea()));
}

// 一天的見光時段：上列這裡、下列沒有山擋時
function strip(i, e) {
  const { H } = run, W = 300, X = (m) => ((m - DAY0) / (DAY1 - DAY0)) * W;
  const runs = (test, attrs) => {
    let out = '', from = -1;
    for (let k = 0; k <= NS; k++) {
      const on = k < NS && test(H.samples[k], k);
      if (on && from < 0) from = k;
      else if (!on && from >= 0) {
        const x0 = X(DAY0 + from * STEP);
        out += `<rect x="${x0.toFixed(1)}" width="${(X(DAY0 + k * STEP) - x0).toFixed(1)}" ${attrs}/>`;
        from = -1;
      }
    }
    return out;
  };
  const here = runs((s, k) => litAt(H, i, k), 'y="2" height="11" class="sm-lit"');
  const open = runs((s) => s.alt >= dipAlt(e), 'y="17" height="6" class="sm-open"');
  const ticks = [6, 9, 12, 15, 18].map((h) => `<line class="sm-tick" x1="${X(h * 60)}" x2="${X(h * 60)}" y1="0" y2="25"/><text class="sm-axis" x="${X(h * 60)}" y="35" text-anchor="middle">${h}</text>`).join('');
  return `<svg class="sm-strip" viewBox="0 0 ${W} 37" role="img" aria-label="這裡一天中照得到太陽的時段（上列）與沒有山擋時（下列）">${ticks}${open}${here}</svg>`;
}

export function hover(lngLat) {
  const el = $('smCursor');
  if (!el || run.mode !== 'hours' || !run.H?.done) return;
  const { A, H } = run, F = A.F;
  const x = Math.floor(worldX(lngLat.lng, F.WORLD) - F.x0) - A.i0, y = Math.floor(worldY(lngLat.lat, F.WORLD) - F.y0) - A.i0;
  if (x < 0 || y < 0 || x >= A.nI || y >= A.nI) { el.textContent = '游標在計算範圍外。'; $('smStrip').innerHTML = ''; return; }
  const i = y * A.nI + x, e = F.E[(y + A.i0) * F.G + x + A.i0];
  const mins = H.cnt[i] * STEP, open = H.samples.filter((s) => s.alt >= dipAlt(e)).length * STEP;
  let first = -1, last = -1;
  for (let k = 0; k < NS; k++) if (litAt(H, i, k)) { if (first < 0) first = k; last = k; }
  const where = A.sea[i] ? '海面' : `海拔 ${fmtInt(e)} m`;
  const loss = open - mins >= STEP ? `，少 ${hm(open - mins)}` : '';
  el.innerHTML = `${where} · 直射 <b>${hm(mins)}</b>（沒有山擋 ${hm(open)}${loss}）${first >= 0 ? ` · 第一道陽光 <b>${clock(DAY0 + first * STEP)}</b> · 最後 <b>${clock(DAY0 + (last + 1) * STEP)}</b>` : ' · 整天照不到太陽'}`;
  $('smStrip').innerHTML = strip(i, e);
}

// #sunmap=經度,緯度[,半邊 km,季節]
export function openHash(v) {
  const [lon, lat, half, season] = String(v).split(',');
  const o = { lon: +lon, lat: +lat, half: Math.round(clamp(+half || 20, 5, 40)) };
  if (season && season !== state.season && SEASON_WORDS[season]) setSeason(season);
  if (!Number.isFinite(o.lon) || !Number.isFinite(o.lat) || !inArea(o.lon, o.lat)) return openHours();
  // 先開面板再框鏡頭：openHours 在第一個 await 之前已同步打開面板、停掉導覽，
  // frameArea 的 padding 才含面板高度，飛行也不會被 stopTour 的 map.stop 中斷
  const p = openHours(o);
  frameArea(o);
  return p;
}

// 收掉日照時數地圖（關剖面面板、換其他面板工具時）；山影開關不受影響
export function clear() {
  if (run.mode !== 'hours' && !sm.on) return;
  run.token++;
  stopAnim();
  sm.on = false;
  run.mode = null;
  run.H = null;
  document.body.classList.remove('profile-sm');
  show(false);
  release();
  if (location.hash.startsWith('#sunmap=')) history.replaceState(null, '', location.pathname + location.search);
}

export const debug = { run, sweep, effAlt, dipAlt, viewArea, NS, STEP, DAY0, R_EFF, get canvas() { return canvas; } };
