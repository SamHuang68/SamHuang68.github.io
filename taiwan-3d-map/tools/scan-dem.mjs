// 找出 Terrarium 縮小圖磚（zoom 8–12）的壞值，輸出 dem-fix.json，子站解碼圖磚時照著改
// 用法：node taiwan-3d-map/tools/scan-dem.mjs [--out=<目錄>] [--playwright=<playwright 套件目錄>]
// 基隆港、清水斷崖外海等處的 zoom 8–12 有高達 2,587 m 的假尖峰，zoom 13 起沒有。所以拿 zoom 13 當真值：
// 縮小圖磚的一格不可能高過它與四周各一格範圍內的真實最高點，內陸的也不可能低過真實最低點；差 OVER 公尺以上就是壞值，改成真實平均高程。
// 來源圖磚自 2017 年起沒有更新，平常不必重跑
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OUT, args, writeJson } from './lib.mjs';

const OVER = Number(args.over || 40);
// 臺灣本島與澎湖等離島、金門、馬祖
const BOXES = [[119.2, 21.8, 122.2, 25.75], [118.15, 24.35, 118.52, 24.56], [119.85, 25.9, 120.55, 26.42]];
const spec = args.playwright || process.env.PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(fs.existsSync(spec) ? pathToFileURL(path.join(spec, 'index.mjs')).href : spec);
const LANES = 3, t0 = Date.now();

const browser = await chromium.launch();
try {
  const parts = await Promise.all([...Array(LANES)].map(async (_, lane) => {
    const page = await (await browser.newContext()).newPage();
    await page.route('http://localhost:4399/', (r) => r.fulfill({ contentType: 'text/html', body: '<p></p>' }));
    await page.goto('http://localhost:4399/'); // 圖磚伺服器要求有來源網域才允許讀取
    return page.evaluate(async ({ BOXES, OVER, LANES, lane }) => {
      const S = 256, RAD = Math.PI / 180, cache = new Map();
      const read = async (z, x, y, tries = 3) => {
        try {
          const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, { signal: AbortSignal.timeout(20000) });
          if (!r.ok) throw Error(`${r.status}`);
          const m = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), g = new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true });
          g.drawImage(m, 0, 0);
          const d = g.getImageData(0, 0, S, S).data, h = new Float32Array(S * S);
          for (let i = 0; i < h.length; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
          return h;
        } catch (err) { if (tries > 1) return read(z, x, y, tries - 1); throw Error(`${z}/${x}/${y} ${err.message}`); }
      };
      const tile = (z, x, y) => { const k = `${z}/${x}/${y}`; if (!cache.has(k)) cache.set(k, read(z, x, y)); return cache.get(k); };
      const tx = (lon) => ((lon + 180) / 360) * 2048, ty = (lat) => { const s = Math.sin(lat * RAD); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2048; };
      const all = [...new Set(BOXES.flatMap(([w, s, e, n]) => { const o = []; for (let x = Math.floor(tx(w)); x <= tx(e); x++) for (let y = Math.floor(ty(n)); y <= ty(s); y++) o.push(`${x},${y}`); return o; }))].map((k) => k.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      const mine = all.slice(Math.floor((all.length * lane) / LANES), Math.floor((all.length * (lane + 1)) / LANES));
      // zoom 11 圖磚的這一塊在各層有沒有高過海面的格子；都沒有就是純海面
      const landy = new Map(), isLand = (x, y) => { const k = `${x},${y}`; if (!landy.has(k)) landy.set(k, (async () => {
        for (const z of [11, 10, 9]) { const f = 2 ** (11 - z), w = S / f, h = await tile(z, Math.floor(x / f), Math.floor(y / f)); for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) if (h[((y % f) * w + j) * S + (x % f) * w + i] > 3) return true; }
        return false; })()); return landy.get(k); };
      const out = [], hist = {};
      let k = 0;
      const work = async () => {
        while (k < mine.length) {
          const [X, Y] = mine[k++];
          if (!await isLand(X, Y)) continue;
          // zoom 13 真值：這塊 4×4 張，外加一圈
          const N = 6 * S, G = new Float32Array(N * N);
          await Promise.all([...Array(36)].map(async (_, n) => {
            const a = n % 6, b = Math.floor(n / 6), x = 4 * X - 1 + a, y = 4 * Y - 1 + b;
            if (!await isLand(Math.floor(x / 4), Math.floor(y / 4))) return;
            const h = await tile(13, x, y);
            for (let j = 0; j < S; j++) G.set(h.subarray(j * S, (j + 1) * S), (b * S + j) * N + a * S);
          }));
          for (let z = 12; z >= 8; z--) {
            const f = 2 ** (13 - z), M = N / f, top = new Float32Array(M * M).fill(-1e5), low = new Float32Array(M * M).fill(1e5), sum = new Float32Array(M * M); // 每格內 zoom 13 的最高、最低與總和
            for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const q = Math.floor(j / f) * M + Math.floor(i / f), v = G[j * N + i]; if (v > top[q]) top[q] = v; if (v < low[q]) low[q] = v; sum[q] += v; }
            const m0 = S / f, m1 = M - m0, sc = 2 ** (z - 11); // m0…m1 是這塊本身的格子
            const load = new Map();
            for (let j = m0; j < m1; j++) for (let i = m0; i < m1; i++) {
              const px = X * S * sc + i - m0, py = Y * S * sc + j - m0, t = `${Math.floor(px / S)}/${Math.floor(py / S)}`;
              if (!load.has(t)) load.set(t, await tile(z, ...t.split('/').map(Number)));
              const h = load.get(t), at = (py % S) * S + (px % S), v = h[at];
              let real = -1e5, floor = 1e5;
              for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const q = (j + b) * M + i + a; real = Math.max(real, top[q]); floor = Math.min(floor, low[q]); }
              const under = floor > 5 ? floor - v : 0, over = Math.max(v - Math.max(0, real), under); // 四周都高過 5 m 才算內陸
              for (const T of [20, 40, 60, 100, 200, 500]) if (over > T) { const n = `z${z}${under === over ? '低' : '高'}${T}`; hist[n] = (hist[n] || 0) + 1; }
              if (over <= OVER) continue;
              let fix = sum[j * M + i] / (f * f);
              if (z <= 10 && real < 1) { // 海上：zoom 10 以下有水深，取附近海面格子的中位數
                const sea = [];
                for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const x = (px % S) + a, y = (py % S) + b; if (x >= 0 && y >= 0 && x < S && y < S && h[y * S + x] < 0) sea.push(h[y * S + x]); }
                fix = sea.sort((a, b) => a - b)[sea.length >> 1] ?? 0;
              }
              out.push([`${z}/${t}`, at, Math.round(fix), Math.round(v), Math.round(real)]);
            }
          }
          for (const key of cache.keys()) if (cache.size > 500) cache.delete(key); else break;
        }
      };
      await Promise.all([...Array(6)].map(work));
      return { out, hist };
    }, { BOXES, OVER, LANES, lane });
  }));
  const hist = {}, tiles = {};
  for (const p of parts) for (const [k, n] of Object.entries(p.hist)) hist[k] = (hist[k] || 0) + n;
  for (const [t, at, h, v, real] of parts.flatMap((p) => p.out)) (tiles[t] ||= []).push([at, h, v, real]);
  if (args.debug) fs.writeFileSync(args.debug, JSON.stringify(tiles));
  const n = Object.values(tiles).reduce((a, l) => a + l.length, 0);
  // 每張圖磚：[格子序號, 高程, 格子序號, 高程 …]
  const size = writeJson(path.join(OUT, 'dem-fix.json'), { source: 'Terrarium（AWS Terrain Tiles）zoom 8–12 對照 zoom 13', over: OVER, tiles: Object.fromEntries(Object.entries(tiles).sort().map(([t, l]) => [t, l.sort((a, b) => a[0] - b[0]).flatMap(([at, h]) => [at, h])])) });
  console.log(`高過真實最高點、低過真實最低點的格數 ${JSON.stringify(hist)}`);
  console.log(`dem-fix.json ${Object.keys(tiles).length} 張圖磚、${n} 格、${size} bytes、${((Date.now() - t0) / 1000).toFixed(0)} s`);
} finally {
  await browser.close();
}
