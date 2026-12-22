// 替導覽點、百岳、署方登山預報點烘製兩側稜線：東側方位 60–130° 輸出 dawn.json、西側 230–300° 輸出 dusk.json，每 1° 一個地形仰角
// 子站用它換算「隔著山稜幾點見光、幾點隱入山後」，不必在使用者的裝置上下載地形圖磚。以子站本身的 Terrarium 解碼取高程
// 用法：node taiwan-3d-map/tools/bake-dawn.mjs [--out=<目錄>] [--playwright=<playwright 套件目錄>] [--port=4192]
// 導覽點座標或海拔改了、百岳名單或署方預報點有變動時重跑；沒有對應資料的地點，子站會退回即時計算
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { forecast } from '../../scripts/路況服務.mjs';
import { SPOTS } from '../data.js';
import { OUT, ROOT, args, readJson, writeJson } from './lib.mjs';

// 全年日出方位 64–117°、日出後一小時內不超過 126°；日落對稱
const SIDES = [{ file: 'dawn.json', side: '東', from: 60, to: 130 }, { file: 'dusk.json', side: '西', from: 230, to: 300 }];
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
const bake = (page, part) => page.evaluate(async ({ part, SIDES }) => {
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
    const eye = Math.max(0, p.h, top) + 1.8, h = Math.round(p.snap ? Math.max(0, top) : p.h);
    // 海平線：看出去最高的就是海平面、海平線前後（z10 有水深）都是海。海平線超過 80 km（眼高約 435 m 以上）多半隱在霞霧裡，不算
    const rim = Math.sqrt((eye * R2) / 1000), dip = Math.atan2(-2 * eye, rim * 1000) / RAD, water = rim <= 80 ? [0.6, 0.8, 1, 1.2].map((k) => k * rim) : [];
    const sides = [];
    for (const { from, to } of SIDES) {
      const rays = [], seas = [], row = [h], sea = [];
      for (let az = from; az <= to; az++) { rays.push(D.map((d) => place(...move(lon, lat, az, d), zoom(d)))); seas.push(water.map((d) => place(...move(lon, lat, az, d), 10))); }
      await need([...rays, ...seas].flat().map((s) => s.key));
      rays.forEach((ray, n) => {
        let a = -90;
        ray.forEach((s, i) => { a = Math.max(a, Math.atan2(Math.max(0, at(s)) - eye - (D[i] * D[i] * 1000) / R2, D[i] * 1000) / RAD); });
        row.push(Math.round(a * 10));
        if (water.length && a <= dip + 0.03 && seas[n].every((s) => at(s) < -0.5)) { if (sea.at(-1) === from + n - 1) sea[sea.length - 1]++; else sea.push(from + n, from + n); }
      });
      sides.push([row, sea]);
    }
    res.push([`${p.lon.toFixed(4)},${p.lat.toFixed(4)}`, sides]);
    while (tiles.size > 400) tiles.delete(tiles.keys().next().value);
  }
  return res;
}, { part, SIDES });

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
  const keys = [...new Set(points.map(key))];
  if (keys.some((k) => SIDES.some(({ from, to }, n) => { const v = found.get(k)?.[n][0]; return v?.length !== to - from + 2 || !v.every(Number.isFinite); }))) throw new Error('有地點的稜線不完整，不寫檔');
  SIDES.forEach(({ file, side, from, to }, n) => {
    const size = writeJson(path.join(OUT, file), { source: `Terrarium 高程（AWS Terrain Tiles），z12–z9，向${side}取樣到 260 km`, baked: new Date(Date.now() + 288e5).toISOString().slice(0, 10),
      note: `鍵是「經度,緯度」；points 的值是 [海拔 m, 方位 ${from}° … ${to}° 的地形仰角（0.1°）]；sea 的值是看得到海平線的方位範圍 [起, 迄, 起, 迄 …]`,
      from, points: Object.fromEntries(keys.map((k) => [k, found.get(k)[n][0]])), sea: Object.fromEntries(keys.map((k) => [k, found.get(k)[n][1]]).filter(([, v]) => v.length)) });
    console.log(`${file} ${keys.length} 處、${size} bytes`);
  });
  console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s`);
} finally {
  await browser?.close();
  server.kill();
}
