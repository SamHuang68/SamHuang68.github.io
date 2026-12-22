// 替日出地點（導覽點、百岳、署方登山預報點）烘製東側稜線：方位 60–130° 每 1° 一個地形仰角，輸出 dawn.json
// 子站用它換算「隔著山稜幾點見光」，不必在使用者的裝置上下載地形圖磚。以子站本身的 Terrarium 解碼取高程
// 用法：node taiwan-3d-map/tools/bake-dawn.mjs [--out=<目錄>] [--playwright=<playwright 套件目錄>] [--port=4192]
// 導覽點座標或海拔改了、百岳名單或署方預報點有變動時重跑；沒有對應資料的地點，子站會退回即時計算
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { forecast } from '../../scripts/路況服務.mjs';
import { SPOTS } from '../data.js';
import { OUT, ROOT, args, readJson, writeJson } from './lib.mjs';

const FROM = 60, TO = 130; // 全年日出方位 64–117°，日出後一小時內不超過 126°
const spec = args.playwright || process.env.PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(fs.existsSync(spec) ? pathToFileURL(path.join(spec, 'index.mjs')).href : spec);
const port = Number(args.port || 4192);

// 署方有些登山預報點的座標只到小數兩位（約 1 km），改以附近地形最高點當觀測位置；snap 是搜尋半徑（公里）
const coarse = (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const { rows } = await forecast('/mountains', AbortSignal.timeout(60000));
const points = [
  ...SPOTS.map((s) => ({ lon: s.lon, lat: s.lat, h: Math.max(0, s.elev), snap: 0 })),
  ...readJson(path.join(ROOT, 'taiwan-3d-map/peaks.json')).peaks.map((p) => ({ lon: p.lon, lat: p.lat, h: p.h, snap: 0 })),
  ...rows.map(([, lon, lat]) => ({ lon, lat, h: 0, snap: coarse(lon) && coarse(lat) ? 0.8 : 0.25 })),
].sort((a, b) => a.lat - b.lat);

const key = (p) => `${p.lon.toFixed(4)},${p.lat.toFixed(4)}`;
const bake = (page, part) => page.evaluate(async ({ part, FROM, TO }) => {
  const RAD = Math.PI / 180, R2 = 2 * 7323; // 等效地球半徑（含折射），同 app.js 的 R_EFF_KM
  // 取樣距離：近處每 35 m、最遠到 260 km，間距與所用圖磚的一格相當
  const D = [];
  for (let d = 0.09; d < 260; d += d < 5 ? 0.035 : d < 16 ? 0.07 : d < 90 ? 0.14 : 0.28) D.push(d);
  const zoom = (d) => (d < 5 ? 12 : d < 16 ? 11 : d < 90 ? 10 : 9);
  const tiles = window.__dawnTiles ||= new Map();
  const place = (lon, lat, z) => {
    const n = 2 ** z, s = Math.sin(lat * RAD), x = ((lon + 180) / 360) * n, y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    return { key: `${z}/${Math.floor(x)}/${Math.floor(y)}`, z, x, y };
  };
  const need = async (list) => { await Promise.all([...new Set(list)].filter((k) => !tiles.has(k)).map(async (k) => { const t = await window.__tw3d.demTile(...k.split('/').map(Number)); tiles.set(k, t); })); };
  const at = ({ key, x, y }) => {
    const { size: S, h } = tiles.get(key), px = Math.max(0, Math.min(S - 1, (x % 1) * S - 0.5)), py = Math.max(0, Math.min(S - 1, (y % 1) * S - 0.5));
    const i = Math.floor(px), j = Math.floor(py), i1 = Math.min(S - 1, i + 1), j1 = Math.min(S - 1, j + 1), u = px - i, v = py - j;
    return (h[j * S + i] * (1 - u) + h[j * S + i1] * u) * (1 - v) + (h[j1 * S + i] * (1 - u) + h[j1 * S + i1] * u) * v;
  };
  const move = (lon, lat, az, d) => [lon + (d * Math.sin(az * RAD)) / (111.32 * Math.cos(lat * RAD)), lat + (d * Math.cos(az * RAD)) / 110.57];
  const res = [];
  for (const p of part) {
    let { lon, lat } = p, top = -Infinity;
    const r = p.snap, near = [];
    for (let dx = -r; dx <= r + 1e-9; dx += 0.03) for (let dy = -r; dy <= r + 1e-9; dy += 0.03) if (Math.hypot(dx, dy) <= r + 1e-9) near.push([lon + dx / (111.32 * Math.cos(lat * RAD)), lat + dy / 110.57]);
    const spots = near.map(([x, y]) => place(x, y, 12));
    await need(spots.map((s) => s.key));
    spots.forEach((s, i) => { const e = at(s); if (e > top) { top = e; [lon, lat] = near[i]; } });
    const eye = Math.max(0, p.h, top) + 1.8, row = [Math.round(p.snap ? Math.max(0, top) : p.h)];
    const rays = [];
    for (let az = FROM; az <= TO; az++) rays.push(D.map((d) => place(...move(lon, lat, az, d), zoom(d))));
    await need(rays.flat().map((s) => s.key));
    for (const ray of rays) {
      let a = -90;
      ray.forEach((s, i) => { a = Math.max(a, Math.atan2(Math.max(0, at(s)) - eye - (D[i] * D[i] * 1000) / R2, D[i] * 1000) / RAD); });
      row.push(Math.round(a * 10));
    }
    res.push([`${p.lon.toFixed(4)},${p.lat.toFixed(4)}`, row]);
    while (tiles.size > 400) tiles.delete(tiles.keys().next().value);
  }
  return res;
}, { part, FROM, TO });

const server = spawn(process.execPath, ['scripts/serve-local.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
let browser = null;
try {
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('本機伺服器 10 秒內沒有啟動')), 10000);
    server.stdout.on('data', (d) => { if (String(d).includes(`:${port}`)) { clearTimeout(timer); ok(); } });
    server.on('exit', (c) => fail(new Error(`本機伺服器結束（${c}）`)));
  });
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const t0 = Date.now(), found = new Map(), jobs = [];
  for (let i = 0; i < points.length; i += 12) jobs.push(points.slice(i, i + 12));
  // 三個分頁同時算；依緯度排過序，相鄰的地點共用圖磚
  const lane = async (list) => {
    const page = await (await browser.newContext({ viewport: { width: 320, height: 240 } })).newPage();
    await page.goto(`http://127.0.0.1:${port}/taiwan-3d-map/#cam=121,23.7,7,0,0`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__tw3d?.demTile, null, { timeout: 90000 });
    for (const job of list) for (const [k, v] of await bake(page, job)) found.set(k, v);
  };
  const third = Math.ceil(jobs.length / 3);
  await Promise.all([0, 1, 2].map((n) => lane(jobs.slice(n * third, (n + 1) * third))));
  const out = Object.fromEntries(points.map((p) => key(p)).map((k) => [k, found.get(k)]));
  if (Object.values(out).some((v) => v?.length !== TO - FROM + 2 || !v.every(Number.isFinite))) throw new Error('有地點的稜線不完整，不寫檔');
  const size = writeJson(path.join(OUT, 'dawn.json'), { source: 'Terrarium 高程（AWS Terrain Tiles），z12–z9，向東取樣到 260 km', baked: new Date(Date.now() + 288e5).toISOString().slice(0, 10), note: '鍵是「經度,緯度」；值是 [海拔 m, 方位 60°, 61° … 130° 的地形仰角（0.1°）]', from: FROM, points: out });
  console.log(`dawn.json ${Object.keys(out).length} 處、${size} bytes、${((Date.now() - t0) / 1000).toFixed(0)} s`);
} finally {
  await browser?.close();
  server.kill();
}
