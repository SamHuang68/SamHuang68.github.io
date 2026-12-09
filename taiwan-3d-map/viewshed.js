// 可視範圍（Viewshed）：第一次按工具鈕（V）、開 #view= 網址或在介紹卡按「視域」時才載入。
// 從觀測點朝計算範圍邊界的每一格投射視線（半徑 150 km 時約 4,300 條），沿途記住最大仰角：
// 某格的仰角不低於前面所有格點就看得到（放射掃描法，Franklin & Ray 1994 的 R2 近似）。
// 含地球曲率與大氣折射：等效地球半徑 7,323 km（折射係數 k ≈ 0.13，與 app.js 的雙點通視、環景相同）。
// 地形是 Terrarium 圖磚：半徑 30／80／150 km 分別用 zoom 11／10／9（約 70／140／280 m 一格），
// 不含建物、樹木與天氣；山頂與稜線被格網平滑後略低，遠方的山與遮擋都可能被低估。

let map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, elevationAt, openProfile, setProfileMessage, setProfileNote, setProfileSummary,
  prep, toast, isMobile, setSheet, stopTour, stopOrbit, stopRide, viewPadding, vs, reduceMQ, EMPTY, compassWord, distanceKm, bearingTo, loadPeaks, SPOTS, announce;

export function init(api) {
  ({ map, $, esc, fmtInt, clamp, demGrid, worldX, worldY, lonAt, latAt, elevationAt, openProfile, setProfileMessage, setProfileNote, setProfileSummary,
    prep, toast, isMobile, setSheet, stopTour, stopOrbit, stopRide, viewPadding, vs, reduceMQ, EMPTY, compassWord, distanceKm, bearingTo, loadPeaks, SPOTS, announce } = api);
}

const R_EFF = 7323e3; // 等效地球半徑（公尺）
const RAD = Math.PI / 180;
const EYES = [1.8, 30, 120];
const EYE_WORDS = { 1.8: '站著', 30: '十層樓', 120: '無人機' };
const RANGES = { 30: 11, 80: 10, 150: 9 }; // 半徑 km → 地形圖磚 zoom
const AZ_BINS = 720; // 掃描動畫與雷達圖的方位分格（0.5°）
// 情境：導覽點的座標與海拔取自 data.js；台北 101 的觀景台高度取自營運單位公布的 89 樓室內觀景台
const PRESETS = {
  yushan: { spot: 'yushan', km: 150 },
  xueshan: { spot: 'xueshan', km: 150 },
  hehuan: { spot: 'hehuanshan_snow', km: 80 },
  t101: { label: '台北 101 觀景台', short: '101 觀景台', lon: 121.5645, lat: 25.034, eye: 382, km: 80, note: '89 樓室內觀景台離地約 382 m。地形資料不含建物，周圍大樓的遮擋沒有算進去。' },
};
const inArea = (lon, lat) => lon > 118 && lon < 124 && lat > 20.5 && lat < 27;

// 放射掃描：vis 0＝範圍外、1＝看不到、2＝看得到；D 為各格到觀測點的距離（公尺）。
// 朝邊界每一格各投一條視線，相鄰兩條在任一行（列）相差不到一格，所以方格內每一格都至少被一條視線經過；
// 有一條視線看得到就算看得到。海面（高程 ≤ 0）以海平面計。
export function sweep(F, hO, Rm) {
  const { G, half, E, K } = F;
  const vis = new Uint8Array(G * G), D = new Float32Array(G * G);
  for (let j = 0; j < G; j++) {
    const k = (K[half] + K[j]) / 2, dy = j - half;
    for (let i = 0; i < G; i++) D[j * G + i] = Math.hypot(i - half, dy) * k;
  }
  const ray = (tx, ty) => {
    const dx = tx - half, dy = ty - half, n = Math.max(Math.abs(dx), Math.abs(dy));
    let maxT = -Infinity;
    for (let s = 1; s <= n; s++) {
      const i = (half + Math.round((dy * s) / n)) * G + half + Math.round((dx * s) / n), d = D[i];
      if (d > Rm) break;
      const e = E[i] > 0 ? E[i] : 0;
      const t = (e - (d * d) / (2 * R_EFF) - hO) / d;
      if (t >= maxT) { maxT = t; vis[i] = 2; } else if (!vis[i]) vis[i] = 1;
    }
  };
  for (let k = 0; k < G; k++) { ray(k, 0); ray(k, G - 1); ray(0, k); ray(G - 1, k); }
  vis[half * G + half] = 2;
  return { vis, D };
}

// 從觀測點到格網座標 (gx, gy)（以格為單位，可為小數）的單一條視線，半格一步。
// hT 為目標高度；目標前 skip 公尺內不算遮擋（山頂自己的山肩）。clear > 0 表示看得到，數值在目標處量（目標再低多少仍看得到）；
// over 在最高遮擋處量（視線比那道稜線高多少）。
export function sight(F, hO, gx, gy, hT, skip) {
  const { G, half, E, K } = F;
  const dx = gx - half, dy = gy - half, cells = Math.hypot(dx, dy);
  const dist = cells * ((K[half] + K[clamp(Math.round(gy), 0, G - 1)]) / 2);
  const n = Math.max(1, Math.ceil(cells * 2));
  let maxT = -Infinity, block = null;
  for (let s = 1; s < n; s++) {
    const f = s / n, d = f * dist;
    if (dist - d < skip) break;
    const x = Math.round(half + dx * f), y = Math.round(half + dy * f);
    const e = Math.max(0, E[y * G + x]);
    const t = (e - (d * d) / (2 * R_EFF) - hO) / d;
    if (t > maxT) { maxT = t; block = { d, e, x, y }; }
  }
  const tT = (hT - (dist * dist) / (2 * R_EFF) - hO) / dist;
  return { dist, tT, maxT, block, clear: block ? (tT - maxT) * dist : Infinity, over: block ? (tT - maxT) * block.d : Infinity };
}

// 面積、最遠可見陸地、各方位最遠看得到的距離，以及掃描動畫的方位排序
function summarize(F, vis, D, Rm) {
  const { G, half, E, K } = F;
  const reach = new Float32Array(AZ_BINS), AZ = new Uint16Array(G * G), cnt = new Uint32Array(AZ_BINS + 1);
  let visLand = 0, visSea = 0, land = 0, far = 0, farI = -1, inside = 0;
  for (let j = 0; j < G; j++) {
    const a = (K[j] * K[j]) / 1e6;
    for (let i = 0; i < G; i++) {
      const c = j * G + i, d = D[c];
      if (d > Rm) { vis[c] = 0; continue; }
      if (!vis[c]) vis[c] = 1;
      const b = Math.floor(((((Math.atan2(i - half, half - j) / RAD) + 360) % 360) * AZ_BINS) / 360) % AZ_BINS;
      AZ[c] = b; cnt[b + 1]++; inside++;
      const isLand = E[c] > 0;
      if (isLand) land += a;
      if (vis[c] !== 2) continue;
      if (isLand) { visLand += a; if (d > far) { far = d; farI = c; } } else visSea += a;
      if (d > reach[b]) reach[b] = d;
    }
  }
  for (let b = 0; b < AZ_BINS; b++) cnt[b + 1] += cnt[b];
  const order = new Int32Array(inside), fill = cnt.slice(0, AZ_BINS);
  for (let c = 0; c < G * G; c++) if (vis[c]) order[fill[AZ[c]]++] = c;
  return { visLand, visSea, land, far, farI, reach, order, start: cnt };
}

// ---------------------------------------------------------------- 繪圖：canvas 圖源，四角對齊麥卡托格網
// 看得到的陸地亮金、海面淡青，看不到的壓暗；範圍邊緣最後 3% 淡出
const COL_LAND = [255, 205, 96, 0.5], COL_SEA = [120, 214, 255, 0.28], COL_HID = [6, 9, 22, 0.56];
const run = { o: null, F: null, vis: null, D: null, S: null, peaks: [], spots: [], token: 0, frame: 0, anim: false, raf: 0, drawn: 0, sel: null };
let canvas, cx2d, img;

function ensureLayers() {
  if (map.getSource('viewshed')) return;
  canvas = document.createElement('canvas');
  canvas.width = 1; canvas.height = 1;
  cx2d = canvas.getContext('2d');
  const c = map.getCenter();
  map.addSource('viewshed', { type: 'canvas', canvas, coordinates: [[c.lng - 0.01, c.lat + 0.01], [c.lng + 0.01, c.lat + 0.01], [c.lng + 0.01, c.lat - 0.01], [c.lng - 0.01, c.lat - 0.01]], animate: false });
  map.addSource('viewshed-fx', { type: 'geojson', data: EMPTY, attribution: '地形 Mapzen Terrarium／可視範圍為本站計算' });
  const before = map.getLayer('parks') ? 'parks' : undefined;
  map.addLayer({ id: 'viewshed', type: 'raster', source: 'viewshed', paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, before);
  const top = map.getLayer('cursor') ? 'cursor' : undefined;
  const kind = (k) => ['==', ['get', 'kind'], k];
  map.addLayer({ id: 'viewshed-wedge', type: 'fill', source: 'viewshed-fx', filter: kind('wedge'), paint: { 'fill-color': '#ffd76a', 'fill-opacity': 0.18 } }, top);
  map.addLayer({ id: 'viewshed-ring', type: 'line', source: 'viewshed-fx', filter: kind('ring'), paint: { 'line-color': '#ffd76a', 'line-width': 1.4, 'line-opacity': 0.75, 'line-dasharray': [3, 2] } }, top);
  map.addLayer({ id: 'viewshed-beam', type: 'line', source: 'viewshed-fx', filter: kind('beam'), layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff3c4', 'line-width': 3, 'line-blur': 1.5 } }, top);
  map.addLayer({ id: 'viewshed-sight', type: 'line', source: 'viewshed-fx', filter: kind('sight'), layout: { 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 2.2, 'line-dasharray': [2, 1.2] } }, top);
  map.addLayer({ id: 'viewshed-peak', type: 'circle', source: 'viewshed-fx', filter: kind('peak'), paint: { 'circle-radius': 3.6, 'circle-color': '#ffd76a', 'circle-stroke-color': '#0b0d10', 'circle-stroke-width': 1.2, 'circle-pitch-alignment': 'viewport' } }, top);
  map.addLayer({ id: 'viewshed-peak-label', type: 'symbol', source: 'viewshed-fx', filter: kind('peak'), layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-padding': 2 }, paint: { 'text-color': '#ffe7a3', 'text-halo-color': 'rgba(8,10,14,0.92)', 'text-halo-width': 1.4 } }, top);
  map.addLayer({ id: 'viewshed-far', type: 'circle', source: 'viewshed-fx', filter: kind('far'), paint: { 'circle-radius': 5, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'viewport' } }, top);
  map.addLayer({ id: 'viewshed-far-label', type: 'symbol', source: 'viewshed-fx', filter: kind('far'), layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-offset': [0, -1.1], 'text-anchor': 'bottom' }, paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(8,10,14,0.92)', 'text-halo-width': 1.4 } }, top);
  map.addLayer({ id: 'viewshed-obs', type: 'circle', source: 'viewshed-fx', filter: kind('obs'), paint: { 'circle-radius': 7, 'circle-color': '#ffffff', 'circle-stroke-color': '#e9b44c', 'circle-stroke-width': 3, 'circle-pitch-alignment': 'viewport' } }, top);
}

function paintCells(from, to) {
  const { order } = run.S, { E } = run.F, { vis, D } = run, d = img.data, Rm = run.o.km * 1000, fade0 = Rm * 0.97;
  for (let k = from; k < to; k++) {
    const c = order[k], o = c * 4;
    const col = vis[c] === 2 ? (E[c] > 0 ? COL_LAND : COL_SEA) : COL_HID;
    const edge = D[c] > fade0 ? (Rm - D[c]) / (Rm - fade0) : 1;
    d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = col[3] * edge * 255;
  }
}

function upload() {
  cx2d.putImageData(img, 0, 0);
  const src = map.getSource('viewshed');
  // 同 tsunami.js：3D 地形開著時，canvas 內容更新不會讓地形貼圖快取重畫，改一次 feature state 讓圖源 revision 遞增
  map.setFeatureState({ source: 'viewshed', id: 0 }, { frame: ++run.frame });
  src.play();
  if (!run.anim) requestAnimationFrame(() => requestAnimationFrame(() => { if (!run.anim) src.pause(); }));
  map.triggerRepaint();
}

// 以觀測點為圓心、半徑 km 的圓（小範圍平面近似，與 app.js 的 offsetKm 相同）
function offset([lon, lat], az, km) {
  return [lon + (km * Math.sin(az * RAD)) / (111.32 * Math.cos(lat * RAD)), lat + (km * Math.cos(az * RAD)) / 110.57];
}

function fxFeatures(az) {
  const o = run.o, c = [o.lon, o.lat], feats = [];
  const ring = [];
  for (let a = 0; a <= 360; a += 3) ring.push(offset(c, a, o.km));
  feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: ring }, properties: { kind: 'ring' } });
  if (az != null) {
    const wedge = [c];
    for (let a = az - 14; a <= az; a += 2) wedge.push(offset(c, a, o.km));
    wedge.push(c);
    feats.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [wedge] }, properties: { kind: 'wedge' } });
    feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [c, offset(c, az, o.km)] }, properties: { kind: 'beam' } });
  } else {
    for (const p of run.peaks) feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { kind: 'peak', label: p.name } });
    const { S, F } = run;
    if (S.farI >= 0) {
      const c2 = [lonAt(F.x0 + (S.farI % F.G) + 0.5, F.WORLD), latAt(F.y0 + Math.floor(S.farI / F.G) + 0.5, F.WORLD)];
      feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c2 }, properties: { kind: 'far', label: `最遠看得到的陸地 ${fmtKm(S.far)}` } });
    }
    if (run.sel) feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [c, [run.sel.lon, run.sel.lat]] }, properties: { kind: 'sight' } });
  }
  feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { kind: 'obs' } });
  map.getSource('viewshed-fx').setData({ type: 'FeatureCollection', features: feats });
}

// 掃描動畫：像燈塔光束從正北順時針掃一圈，掃過的地方才顯示結果；約 2.6 秒
function animate(token) {
  stopAnim();
  const { start } = run.S;
  run.anim = true;
  run.drawn = 0;
  const t0 = performance.now(), DUR = 2600;
  let lastFx = -1, lastDraw = 0;
  const tick = (now) => {
    if (token !== run.token || !run.anim) return;
    if (now - lastDraw < 32 && now - t0 < DUR) { run.raf = requestAnimationFrame(tick); return; }
    lastDraw = now;
    const f = Math.min(1, (now - t0) / DUR), eased = 1 - (1 - f) ** 2, bin = Math.round(eased * AZ_BINS);
    if (bin > run.drawn) { paintCells(start[run.drawn], start[bin]); run.drawn = bin; upload(); }
    const az = (bin * 360) / AZ_BINS;
    if (f < 1 && Math.abs(az - lastFx) >= 1.5) { lastFx = az; fxFeatures(az); }
    if (f >= 1) { run.anim = false; fxFeatures(null); upload(); return; }
    run.raf = requestAnimationFrame(tick);
  };
  run.raf = requestAnimationFrame(tick);
}

function stopAnim() {
  if (!run.anim) return;
  run.anim = false;
  cancelAnimationFrame(run.raf);
  // 動畫中 upload() 讓 canvas 圖源一直播放；不暫停的話地圖每一幀都重畫、不會閒置（例如最後一段方位已畫完、時間還沒到時停下）。
  // 下面補畫時 upload() 會再播放，兩幀後自己暫停
  map.getSource('viewshed')?.pause();
  // 中途停下時補畫剩下的格點，畫面才不會只有半圈
  if (run.S && run.drawn < AZ_BINS) { paintCells(run.S.start[run.drawn], run.S.start[AZ_BINS]); run.drawn = AZ_BINS; upload(); }
}

// ---------------------------------------------------------------- 入口
const fmtKm = (m) => (m >= 10000 ? `${fmtInt(m / 1000)} km` : `${(m / 1000).toFixed(1)} km`);
const eyeText = (h) => (h < 10 ? `${h.toFixed(1)} m` : `${fmtInt(h)} m`);
// 游標讀數的預設說明：手機沒有游標，點一下地圖時瀏覽器補送的 mousemove 一樣會更新讀數
const cursorHint = () => `${isMobile() ? '點地圖上一處' : '游標移到地圖上'}：看那裡看不看得到、被哪道稜線擋住。`;

function spotTarget(id) {
  const s = SPOTS.find((x) => x.id === id);
  return s && { label: s.name, short: s.short, lon: s.lon, lat: s.lat, ground: s.elev >= 5 ? s.elev : null };
}

// prep（app.js）：收掉其他剖面工具、海嘯模擬與上一次的可視範圍
export function startPicking() {
  prep();
  stopOrbit(); stopTour(); stopRide();
  vs.picking = true;
  document.body.classList.add('profile-vs', 'map-cursor-pick');
  $('tView').setAttribute('aria-pressed', 'true');
  openProfile();
  $('profileTitle').textContent = '可視範圍';
  $('profileStats').textContent = '在地圖上點一下當觀測點，或選一個情境';
  announce?.('可視範圍：在地圖上點一下當觀測點，或選一個情境。');
  setProfileNote('從觀測點朝四周每一格投射視線，含地球曲率與大氣折射；地形約 70–280 m 一格，不含建物、樹木與天氣。');
  const chips = Object.entries(PRESETS).map(([k, p]) => `<button class="chip" type="button" data-vs-preset="${k}">${esc(p.short || spotTarget(p.spot)?.short || k)}</button>`).join('');
  setProfileMessage(`<div class="tsu-pick"><div class="chips" role="group" aria-label="可視範圍情境">${chips}</div><p>也可以點地圖任一處：以地面加眼高 1.8 m、半徑 80 km 計算，算完可改眼高與半徑。百岳與導覽點的介紹卡也有「視域」。</p></div>`);
  $('profileChart').querySelectorAll('[data-vs-preset]').forEach((b) => b.addEventListener('click', () => runPreset(b.dataset.vsPreset)));
}

export function pick(lngLat) {
  const lon = lngLat.lng ?? lngLat[0], lat = lngLat.lat ?? lngLat[1];
  if (!inArea(lon, lat)) { toast('請點台灣本島、離島或周邊海域'); return; }
  return runTarget({ lon, lat });
}

export function runPreset(key) {
  const p = PRESETS[key];
  if (!p) return Promise.resolve();
  const t = p.spot ? spotTarget(p.spot) : { label: p.label, short: p.short, lon: p.lon, lat: p.lat, note: p.note };
  return runTarget({ ...t, eye: p.eye ?? 1.8, km: p.km, key });
}

// target：導覽點（name、short、lon、lat、elev）、百岳（name、lon、lat、h）或 { lon, lat }
export function runTarget(target) {
  const ground = Number.isFinite(target.ground) ? target.ground : Number.isFinite(target.h) ? target.h : Number.isFinite(target.elev) && target.elev >= 5 ? target.elev : null;
  return compute({
    lon: target.lon, lat: target.lat, ground, label: target.label || target.name || null, short: target.short || null, note: target.note || '',
    eye: Number.isFinite(target.eye) ? target.eye : 1.8, km: RANGES[target.km] ? target.km : ground != null && ground > 1500 ? 150 : 80, key: target.key || null,
  }, true);
}

// #view=yushan，或 #view=經度,緯度[,眼高,半徑]
export function openHash(v) {
  // 只認情境自己的鍵：constructor、__proto__ 這類原型屬性名當成無效網址
  if (Object.hasOwn(PRESETS, v)) return runPreset(v);
  // 空欄位當成沒給（Number('') 是 0），眼高、半徑回到預設
  const [lon, lat, eye, km] = String(v).split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
  if (Number.isFinite(lon) && Number.isFinite(lat) && inArea(lon, lat)) {
    // 情境改過眼高或半徑時網址寫成座標；座標和有自己經緯度的情境（101 觀景台）相同，就認回名稱與說明
    const key = Object.keys(PRESETS).find((k) => PRESETS[k].lon != null && PRESETS[k].lon.toFixed(4) === lon.toFixed(4) && PRESETS[k].lat.toFixed(4) === lat.toFixed(4));
    const p = key ? PRESETS[key] : {};
    return runTarget({ label: p.label, short: p.short, note: p.note, key, lon, lat, eye: Number.isFinite(eye) ? clamp(eye, 0, 1000) : undefined, km: RANGES[km] ? km : undefined });
  }
  return startPicking();
}

// 沒有名稱的觀測點：0.3 km 內有導覽點或百岳就借用它的名稱、座標與海拔（分享網址還原時也是這樣認回名稱）
function nameOf(o, peaks) {
  let best = null, bd = 0.3;
  for (const s of SPOTS) { const d = distanceKm([o.lon, o.lat], [s.lon, s.lat]); if (d < bd) { bd = d; best = { label: s.name, short: s.short, lon: s.lon, lat: s.lat, ground: s.elev >= 5 ? s.elev : null }; } }
  for (const p of peaks) { const d = distanceKm([o.lon, o.lat], [p.lon, p.lat]); if (d < bd) { bd = d; best = { label: p.name, short: p.name, lon: p.lon, lat: p.lat, ground: p.h }; } }
  return best;
}

async function compute(o, frame) {
  prep();
  const token = ++run.token;
  stopAnim();
  stopOrbit(); stopTour(); stopRide();
  if (isMobile()) setSheet(false);
  vs.picking = false;
  vs.on = true;
  run.sel = null;
  run.drawn = 0;
  document.body.classList.add('profile-vs');
  document.body.classList.remove('map-cursor-pick');
  $('tView').setAttribute('aria-pressed', 'true');
  openProfile();
  $('profileTitle').textContent = '可視範圍';
  const where = o.label || `${o.lat.toFixed(3)}°N ${o.lon.toFixed(3)}°E`;
  $('profileStats').textContent = `${where} · 讀取地形格網…`;
  setProfileNote(o.note || '');
  setProfileMessage(`<div class="busy">讀取半徑 ${o.km} km 的地形並投射視線…</div>`);
  ensureLayers();
  try {
    // 先認名稱（可能換成導覽點或百岳的座標），格網才以最後的觀測點為中心
    // 百岳清單讀不到時照樣算地形，但面板要說清單讀取失敗，不能寫成「看得到的百岳 0 座」
    let peaksOk = true;
    const peaks = await loadPeaks().then((d) => d?.peaks || []).catch((err) => { console.warn('[viewshed]', err); peaksOk = false; return []; });
    if (token !== run.token) return;
    if (!o.label) { const n = nameOf(o, peaks); if (n) Object.assign(o, n); }
    // 來源海拔（名錄高度、資料海拔；null 表示讀 zoom 12）另外記住。改眼高、半徑時從它重算，不拿上一次抬高到所在格的值當起點，
    // 結果才不會因切換的順序而不同，也和直接開同一個網址相同
    if (!('src' in o)) o.src = Number.isFinite(o.ground) ? o.ground : null;
    const [F, ground0] = await Promise.all([demGrid(o.lon, o.lat, o.km, RANGES[o.km]), o.src != null ? o.src : elevationAt(o.lon, o.lat, 12)]);
    if (token !== run.token) return;
    // 觀測點不低於自己那一格：格網把地面平均成 70–280 m 一格，觀測點若比所在格低，鄰格會擋住近處幾乎所有視線
    o.ground = Math.max(0, ground0, F.E[F.half * F.G + F.half]);
    // 讓「計算中」先畫出來
    await new Promise((r) => setTimeout(r, 30));
    if (token !== run.token) return;
    const t0 = performance.now();
    const hO = o.ground + o.eye, Rm = o.km * 1000;
    const { vis, D } = sweep(F, hO, Rm);
    const S = summarize(F, vis, D, Rm);
    run.o = o; run.F = F; run.vis = vis; run.D = D; run.S = S; run.hO = hO; run.peaksOk = peaksOk;
    run.peaks = visibleTargets(peaks.map((p) => ({ name: p.name, lon: p.lon, lat: p.lat, h: p.h, rank: p.rank })), 'peak');
    // 山頂型導覽點（1 km 內有百岳、海拔相差不到 50 m）只列在百岳，避免同一座山兩種判斷；
    // 鞍部、湖泊、山屋（武嶺、嘉明湖、排雲山莊比旁邊的百岳低 140 m 以上）照導覽點自己的視線判斷
    const summit = (s) => peaks.some((p) => distanceKm([s.lon, s.lat], [p.lon, p.lat]) < 1 && Math.abs(s.elev - p.h) < 50);
    run.spots = visibleTargets(SPOTS.filter((s) => s.elev > -5 && !summit(s)).map((s) => ({ name: s.short, lon: s.lon, lat: s.lat, h: Math.max(0, s.elev) + 2, id: s.id })), 'spot');
    run.ms = performance.now() - t0;
    canvas.width = F.G; canvas.height = F.G;
    img = cx2d.createImageData(F.G, F.G);
    const { x0, y0, G, WORLD } = F;
    map.getSource('viewshed').setCoordinates([[lonAt(x0, WORLD), latAt(y0, WORLD)], [lonAt(x0 + G, WORLD), latAt(y0, WORLD)], [lonAt(x0 + G, WORLD), latAt(y0 + G, WORLD)], [lonAt(x0, WORLD), latAt(y0 + G, WORLD)]]);
    map.setLayoutProperty('viewshed', 'visibility', 'visible');
    const hash = o.key && o.eye === (PRESETS[o.key].eye ?? 1.8) && o.km === PRESETS[o.key].km ? o.key : `${o.lon.toFixed(4)},${o.lat.toFixed(4)},${o.eye},${o.km}`;
    history.replaceState(null, '', `#view=${hash}`);
    renderPanel();
    if (frame) frameView();
    if (reduceMQ.matches) { paintCells(0, S.order.length); run.drawn = AZ_BINS; fxFeatures(null); upload(); }
    else { fxFeatures(0); animate(token); }
  } catch (err) {
    console.warn('[viewshed]', err);
    if (token !== run.token) return;
    // 面板的控制項已被換掉：給「再試一次」（同一組設定；失敗的圖磚不會留在快取）與「換觀測點」，不必先關再開工具
    setProfileMessage('<div class="tsu-pick"><p>地形資料讀取失敗，請稍後再試</p><div class="chips"><button class="chip" type="button" id="vsRetry">再試一次</button><button class="chip" type="button" id="vsAgain">換觀測點</button></div></div>');
    $('profileStats').textContent = `${where} · 讀取失敗`;
    $('vsRetry').addEventListener('click', () => compute(o, frame));
    $('vsAgain').addEventListener('click', () => startPicking());
    announce?.('可視範圍：地形資料讀取失敗，請稍後再試');
  }
}

// 百岳與導覽點：從觀測點到真實高度的視線，目標前 2.5 格（至少 300 m）內的山肩不算遮擋
function visibleTargets(list, kind) {
  const { F, hO, o } = run, Rm = o.km * 1000, out = [];
  for (const p of list) {
    const d = distanceKm([o.lon, o.lat], [p.lon, p.lat]) * 1000;
    if (d < 300 || d > Rm) continue;
    const gx = worldX(p.lon, F.WORLD) - F.x0 - 0.5, gy = worldY(p.lat, F.WORLD) - F.y0 - 0.5;
    const s = sight(F, hO, gx, gy, p.h, Math.max(300, 2.5 * F.K[F.half]));
    if (s.tT >= s.maxT) out.push({ ...p, kind, d, az: (bearingTo([o.lon, o.lat], [p.lon, p.lat]) + 360) % 360, over: s.over });
  }
  return out.sort((a, b) => a.d - b.d);
}

function frameView() {
  const o = run.o, pad = viewPadding(), box = map.getContainer();
  const dLat = o.km / 110.57, dLon = o.km / (111.32 * Math.cos(o.lat * RAD));
  const my = (lat) => { const t = Math.sin(lat * RAD); return 0.5 - Math.log((1 + t) / (1 - t)) / (4 * Math.PI); };
  const aw = Math.max(120, box.clientWidth - pad.left - pad.right), ah = Math.max(120, box.clientHeight - pad.top - pad.bottom);
  const zoom = clamp(Math.log2(Math.min(aw / (((2 * dLon) / 360) * 512 * 1.15), ah / ((my(o.lat - dLat) - my(o.lat + dLat)) * 512 * 1.3))), 5, 12);
  const cam = { center: [o.lon, o.lat], zoom, padding: pad, pitch: isMobile() ? 30 : 48, bearing: 0 };
  if (reduceMQ.matches) map.jumpTo(cam);
  else map.flyTo({ ...cam, duration: 1600, essential: false });
}

// ---------------------------------------------------------------- 面板
const PEAKS_FAIL = '百岳清單讀取失敗，這次沒有列出百岳';

function radarSvg() {
  const { reach } = run.S, Rm = run.o.km * 1000, R = 100, pts = [];
  // 各方位最遠看得到的距離（每 2° 取最遠一格），畫成一圈輪廓
  for (let b = 0; b < AZ_BINS; b += 4) {
    let m = 0;
    for (let k = b; k < b + 4; k++) if (reach[k] > m) m = reach[k];
    const a = ((b + 2) * 360) / AZ_BINS, r = (m / Rm) * R;
    pts.push(`${(r * Math.sin(a * RAD)).toFixed(1)},${(-r * Math.cos(a * RAD)).toFixed(1)}`);
  }
  const rings = [1 / 3, 2 / 3, 1].map((f) => `<circle class="vs-ring" r="${(R * f).toFixed(1)}"/><text class="vs-axis" x="${(R * f - 2).toFixed(1)}" y="9" text-anchor="end">${fmtInt(run.o.km * f)}</text>`).join('');
  const dirs = [['北', 0, -R - 6], ['東', R + 8, 4], ['南', 0, R + 14], ['西', -R - 8, 4]].map(([t, x, y]) => `<text class="vs-dir" x="${x}" y="${y}" text-anchor="middle">${t}</text>`).join('');
  const dots = run.peaks.map((p) => `<circle class="vs-dot" cx="${((p.d / Rm) * R * Math.sin(p.az * RAD)).toFixed(1)}" cy="${(-(p.d / Rm) * R * Math.cos(p.az * RAD)).toFixed(1)}" r="1.8"/>`).join('');
  return `<svg class="vs-radar" viewBox="-122 -122 244 244" role="img" aria-label="各方位最遠看得到的距離，外圈為 ${run.o.km} km">${rings}<line class="vs-ring" x1="0" y1="${-R}" x2="0" y2="${R}"/><line class="vs-ring" x1="${-R}" y1="0" x2="${R}" y2="0"/><polygon class="vs-reach" points="${pts.join(' ')}"/>${dots}<circle class="vs-me" r="3.2"/>${dirs}</svg>`;
}

function renderPanel() {
  const { o, S } = run, where = o.label || `${o.lat.toFixed(3)}°N ${o.lon.toFixed(3)}°E`;
  const pct = S.land > 0 ? Math.round((S.visLand / S.land) * 100) : 0;
  const farDir = S.farI >= 0 ? compassWord((((Math.atan2((S.farI % run.F.G) - run.F.half, run.F.half - Math.floor(S.farI / run.F.G)) / RAD) + 360) % 360)) : '';
  const farPeak = run.peaks.length ? run.peaks[run.peaks.length - 1] : null;
  $('profileStats').innerHTML = `${esc(o.short || where)} · 看得到陸地 <b>${fmtInt(S.visLand)} km²</b>（範圍內 ${pct}%）${S.farI >= 0 ? ` · 最遠 <b>${fmtKm(S.far)}</b>（${farDir}）` : ''}`;
  // 情境自己的說明（101 觀景台 382 m）只配情境的眼高；改了眼高就先寫一般說明，情境說明接在後面，情境的眼高鈕也保留
  const presetEye = PRESETS[o.key]?.eye, otherEye = Number.isFinite(presetEye) && o.eye !== presetEye;
  if (!o.note || otherEye) setProfileNote(`觀測點海拔 ${fmtInt(o.ground)} m＋眼高 ${eyeText(o.eye)}。從觀測點朝四周每一格投射視線，含地球曲率與大氣折射；地形約 ${Math.round(run.F.K[run.F.half])} m 一格，不含建物、樹木與天氣，山頂與稜線被平滑後略低。${o.note || ''}`);
  const eyeChips = [...new Set([...EYES, o.eye, presetEye].filter(Number.isFinite))].sort((a, b) => a - b).map((h) => `<button class="chip" type="button" data-vs-eye="${h}" aria-pressed="${h === o.eye}">${EYE_WORDS[h] ? `${EYE_WORDS[h]} ` : ''}${eyeText(h)}</button>`).join('');
  const kmChips = Object.keys(RANGES).map((k) => `<button class="chip" type="button" data-vs-km="${k}" aria-pressed="${+k === o.km}">${k} km</button>`).join('');
  const item = (p, i) => `<li><button type="button" class="vs-t${p.kind === 'spot' ? ' spot' : ''}" data-vs-i="${i}"><span>${esc(p.name)}</span><b>${fmtKm(p.d)}</b></button></li>`;
  const all = [...run.peaks, ...run.spots];
  setProfileMessage(`<div class="vs">
    ${radarSvg()}
    <div class="vs-side">
      <div class="vs-row" role="group" aria-label="眼高"><span class="vs-k">眼高</span>${eyeChips}</div>
      <div class="vs-row" role="group" aria-label="計算半徑"><span class="vs-k">半徑</span>${kmChips}<button class="chip vs-again" id="vsAgain" type="button">換觀測點</button></div>
      <p class="vs-h">${run.peaksOk ? `看得到的百岳 <b>${run.peaks.length}</b> 座${farPeak ? `，最遠 <b>${esc(farPeak.name)} ${fmtKm(farPeak.d)}</b>` : ''}` : PEAKS_FAIL} · 導覽點 <b>${run.spots.length}</b> 處</p>
      <ul class="vs-list" id="vsList" aria-label="看得到的百岳與導覽點，由近到遠；按一下在地圖上畫出視線">${all.map(item).join('')}</ul>
      <p class="vs-cursor" id="vsCursor">${cursorHint()}</p>
    </div>
  </div>`);
  const peaksText = run.peaksOk ? `看得到的百岳 ${run.peaks.length} 座${run.peaks.length ? `：${run.peaks.slice(0, 12).map((p) => p.name).join('、')}${run.peaks.length > 12 ? ' 等' : ''}` : ''}` : PEAKS_FAIL;
  const say = `${where}，眼高 ${eyeText(o.eye)}，半徑 ${o.km} km 內看得到陸地 ${fmtInt(S.visLand)} 平方公里（${pct}%）、海面 ${fmtInt(S.visSea)} 平方公里。${peaksText}。`;
  setProfileSummary(say);
  announce?.(say);
  const box = $('profileChart');
  box.querySelectorAll('[data-vs-eye]').forEach((b) => b.addEventListener('click', () => { if (+b.dataset.vsEye !== run.o.eye) compute({ ...run.o, eye: +b.dataset.vsEye }, false); }));
  box.querySelectorAll('[data-vs-km]').forEach((b) => b.addEventListener('click', () => { if (+b.dataset.vsKm !== run.o.km) compute({ ...run.o, km: +b.dataset.vsKm }, true); }));
  $('vsAgain').addEventListener('click', () => startPicking());
  box.querySelectorAll('[data-vs-i]').forEach((b) => b.addEventListener('click', () => selectTarget(all[+b.dataset.vsI], b)));
}

// 清單項目：在地圖上畫出觀測點到目標的視線，游標列說明距離、方位與視線高出遮擋多少
function selectTarget(p, btn) {
  if (!p) return;
  stopAnim();
  run.sel = run.sel === p ? null : p;
  document.querySelectorAll('#vsList .vs-t').forEach((b) => b.setAttribute('aria-pressed', String(b === btn && !!run.sel)));
  fxFeatures(null);
  const el = $('vsCursor');
  if (!el) return;
  if (!run.sel) { el.textContent = cursorHint(); return; }
  // 在稜線處量（over），不是目標處：稜線離觀測點很近時，目標處的數字會大好幾倍
  const margin = Number.isFinite(p.over) ? `，視線比沿途最高的稜線高 ${fmtInt(Math.max(0, p.over))} m` : '';
  el.innerHTML = `<b>${esc(p.name)}</b>${p.kind === 'peak' ? ` ${fmtInt(p.h)} m` : ''} · ${fmtKm(p.d)} · 方位 ${Math.round(p.az)}°（${compassWord(p.az)}）${margin}`;
}

// 游標處看不看得到；看不到時說明被哪道稜線擋住、要再高多少（直接讀記憶體中的格網，不另抓圖磚）
export function hover(lngLat) {
  const el = $('vsCursor');
  if (!el || !run.F) return;
  const F = run.F, gx = worldX(lngLat.lng, F.WORLD) - F.x0, gy = worldY(lngLat.lat, F.WORLD) - F.y0;
  const x = Math.floor(gx), y = Math.floor(gy);
  if (x < 0 || y < 0 || x >= F.G || y >= F.G || !run.vis[y * F.G + x]) { el.textContent = `游標在計算範圍（半徑 ${run.o.km} km）外。`; return; }
  const c = y * F.G + x, e = F.E[c], d = run.D[c];
  const what = e > 0 ? `海拔 ${fmtInt(e)} m` : '海面';
  if (run.vis[c] === 2) { el.innerHTML = `<b>看得到</b> · ${what} · 距 ${fmtKm(d)} · 方位 ${compassWord((bearingTo([run.o.lon, run.o.lat], [lngLat.lng, lngLat.lat]) + 360) % 360)}`; return; }
  const s = sight(F, run.hO, gx - 0.5, gy - 0.5, Math.max(0, e), 1.5 * F.K[F.half]);
  const b = s.block;
  el.innerHTML = b
    ? `<b>看不到</b> · ${what} · 距 ${fmtKm(d)} · 被 ${fmtKm(b.d)} 外、海拔 ${fmtInt(b.e)} m 的${b.e > 0 ? '稜線' : '海面弧度'}擋住，要再高約 <b>${fmtInt(Math.max(1, -s.clear))} m</b> 才看得到`
    : `<b>看不到</b> · ${what} · 距 ${fmtKm(d)}`;
}

export function clear() {
  run.token++;
  stopAnim();
  vs.picking = false;
  vs.on = false;
  run.F = null; run.vis = null; run.D = null; run.S = null; run.sel = null;
  document.body.classList.remove('profile-vs');
  if (!map.getSource('viewshed')) return;
  map.setLayoutProperty('viewshed', 'visibility', 'none');
  map.getSource('viewshed-fx').setData(EMPTY);
  if (location.hash.startsWith('#view=')) history.replaceState(null, '', location.pathname + location.search);
}

// 測試與除錯用
export const debug = { run, PRESETS, RANGES, EYES, sweep, sight, get canvas() { return canvas; } };
