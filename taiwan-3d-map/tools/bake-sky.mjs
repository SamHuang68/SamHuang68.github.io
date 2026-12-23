// 烘製光害底圖 sky.png：全天人造光與自然夜空亮度的比值（all-sky light pollution ratio，ALR）。
// 用法：node taiwan-3d-map/tools/bake-sky.mjs（只讀檔案裡涵蓋臺灣的圖塊，約 100 MB；讀過的存在系統暫存資料夾）
//
// 來源：VIIRS DNB 每月無雲合成（Earth Observation Group／NOAA NCEI），世界銀行 Light Every Night 開放資料，CC BY 4.0。
// 做法：Duriscoe 等人 2018（doi:10.1016/j.jqsrt.2018.04.028）的簡化模型。300 km 內每一格的向上輻射乘上 d^−α 加總，
//       α = 2.3(d/350)^0.28，除以 562.72。該係數以 24 處實地全天量測校準，格子約 450 m，這裡依實際格子面積換算。
//       十二個月取中位數，濾掉漁船集魚燈、火光與雲隙造成的單月異常。
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BUCKET = 'https://globalnightlight.s3.amazonaws.com/composites/';
const MONTHS = ['202407', '202408', '202409', '202410', '202411', '202412', '202501', '202502', '202503', '202504', '202505', '202506'];
const CACHE = path.join(os.tmpdir(), 'taiwan-3d-viirs');
const OUT = new URL('../sky.png', import.meta.url);

// 輸出格網與來源範圍（四周多取 300 km）
const GRID = { west: 118, south: 21.6, step: 0.02, cols: 230, rows: 246 };
const NEAR = 16, FAR = 300; // km：16 km 內用原始格子，其外用 8×8 合併的格子
const PX = 1 / 240, WEST = 115, NORTH = 29.4, W = 2640, H = 2616; // 15 角秒；W、H 是 8 的倍數
const KM = 111.195;

fs.mkdirSync(CACHE, { recursive: true });
async function range(url, from, n) {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url, { headers: { Range: `bytes=${from}-${from + n - 1}` }, signal: AbortSignal.timeout(60000) });
      if (r.status !== 206) throw Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (err) { if (k === 3) throw err; }
  }
}

// TIFF 的 LZW（高位元在前，字碼提早一格加寬）
function lzw(src, size) {
  const out = Buffer.alloc(size), prefix = new Int32Array(4096), suffix = new Uint8Array(4096), length = new Uint16Array(4096);
  for (let i = 0; i < 256; i++) { suffix[i] = i; length[i] = 1; }
  let next = 258, bits = 9, acc = 0, have = 0, at = 0, old = -1;
  for (const byte of src) {
    acc = ((acc << 8) | byte) >>> 0; have += 8;
    if (have < bits) continue;
    have -= bits;
    const code = (acc >>> have) & ((1 << bits) - 1);
    acc &= (1 << have) - 1;
    if (code === 257) break;
    if (code === 256) { next = 258; bits = 9; old = -1; continue; }
    const known = code < next, from = known ? code : old, len = length[from];
    let c = from;
    for (let i = at + len - 1; i >= at; i--) { out[i] = suffix[c]; c = prefix[c]; }
    const first = out[at];
    at += len;
    if (!known) out[at++] = first;
    if (old >= 0 && next < 4096) { prefix[next] = old; suffix[next] = first; length[next] = length[old] + 1; next++; }
    old = code;
    if (next >= (1 << bits) - 1 && bits < 12) bits++;
  }
  return out;
}

async function month(ym) {
  const file = path.join(CACHE, `${ym}.f32`);
  if (fs.existsSync(file)) return new Float32Array(new Uint8Array(fs.readFileSync(file)).buffer);
  const last = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(4), 0)).getUTCDate();
  const url = `${BUCKET}j01_${ym}_ops/DNB_j01_${ym}01-${ym}${last}_global_ecm-slexcl_v10_ops.avg_rade9.tif`;
  const head = await range(url, 0, 1024), tags = new Map(), n = Number(head.readBigUInt64LE(16));
  for (let i = 0; i < n; i++) { const p = 24 + i * 20; tags.set(head.readUInt16LE(p), p + 12); }
  const u32 = (t) => head.readUInt32LE(tags.get(t)), u64 = (t) => Number(head.readBigUInt64LE(tags.get(t)));
  const cols = u32(256), across = Math.ceil(cols / 256), count = across * Math.ceil((u32(257) & 0xffff) / 256);
  if ((u32(259) & 0xffff) !== 5 || (u32(317) & 0xffff) !== 1 || (u32(322) & 0xffff) !== 256) throw Error(`${ym} 檔案格式改了`);
  const x0 = Math.round((WEST + 180) / PX), y0 = Math.round((75 - NORTH) / PX);
  const need = [];
  for (let r = y0 >> 8; r <= (y0 + H - 1) >> 8; r++) for (let c = x0 >> 8; c <= (x0 + W - 1) >> 8; c++) need.push([r, c]);
  const first = need[0][0] * across, span = (need.at(-1)[0] + 1) * across - first;
  if (first + span > count) throw Error(`${ym} 範圍不符`);
  const [offs, lens] = await Promise.all([range(url, u64(324) + first * 8, span * 8), range(url, u64(325) + first * 8, span * 8)]);
  const grid = new Float32Array(W * H);
  let k = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (k < need.length) {
      const [r, c] = need[k++], i = r * across + c - first, len = Number(lens.readBigUInt64LE(i * 8));
      if (!len) continue;
      const tile = lzw(await range(url, Number(offs.readBigUInt64LE(i * 8)), len), 262144);
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        const X = c * 256 + x - x0, Y = r * 256 + y - y0;
        if (X >= 0 && X < W && Y >= 0 && Y < H) grid[Y * W + X] = tile.readFloatLE((y * 256 + x) * 4);
      }
    }
  }));
  fs.writeFileSync(file, Buffer.from(grid.buffer));
  console.log(ym, '讀完');
  return grid;
}

const stack = [];
for (const ym of MONTHS) stack.push(await month(ym));
// 沒有無雲觀測的月份是 0，不列入中位數
const rad = new Float32Array(W * H), list = [];
for (let i = 0; i < rad.length; i++) {
  list.length = 0;
  for (const g of stack) if (g[i] !== 0) list.push(g[i]);
  if (list.length) { list.sort((a, b) => a - b); rad[i] = list[list.length >> 1]; }
}

// 0.5 nW/cm²/sr 以下當作感測器雜訊與氣輝（同論文）
for (let i = 0; i < rad.length; i++) if (rad[i] < 0.5) rad[i] = 0;

const CELL = 0.45 * 0.45; // 模型校準時的格子面積（km²）
const weight = (d) => d ** (-2.3 * (d / 350) ** 0.28) / 562.72;
const table = Float64Array.from({ length: FAR * 20 + 2 }, (_, i) => weight(Math.max(i / 20, 0.2)));
const N = 8, FW = W / N, FH = H / N, far = new Float64Array(FW * FH);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) far[(y >> 3) * FW + (x >> 3)] += rad[y * W + x];

export function glow(lon, lat) {
  const kx = Math.cos((lat * Math.PI) / 180) * KM, sx = (lon - WEST) / PX, sy = (NORTH - lat) / PX;
  // 觀測點周圍的 8×8 大格改用原始格子，兩層不重疊也不漏
  const bx = Math.floor(sx / N), by = Math.floor(sy / N), R = Math.ceil(NEAR / (N * PX * kx));
  let sum = 0;
  const add = (cells, w, size, x0, x1, y0, y1, skip) => {
    const px = size * PX;
    for (let y = y0; y < y1; y++) {
      const dy = (y + 0.5 - sy / size) * px * KM, area = ((PX * KM) ** 2 * Math.cos(((NORTH - (y + 0.5) * px) * Math.PI) / 180)) / CELL;
      let row = 0;
      for (let x = x0; x < x1; x++) {
        const v = cells[y * w + x];
        if (!v || (skip && Math.abs(x - bx) <= R && Math.abs(y - by) <= R)) continue;
        const dx = (x + 0.5 - sx / size) * px * kx, d = Math.sqrt(dx * dx + dy * dy);
        if (d < FAR) row += v * table[Math.round(d * 20)];
      }
      sum += row * area;
    }
  };
  const rx = Math.ceil(FAR / (N * PX * kx)), ry = Math.ceil(FAR / (N * PX * KM));
  add(far, FW, N, Math.max(0, bx - rx), Math.min(FW, bx + rx + 1), Math.max(0, by - ry), Math.min(FH, by + ry + 1), true);
  add(rad, W, 1, Math.max(0, (bx - R) * N), Math.min(W, (bx + R + 1) * N), Math.max(0, (by - R) * N), Math.min(H, (by + R + 1) * N), false);
  return sum;
}

// 8 位元灰階：值 = 56 × log10(ALR) + 113，約每階 4%；0.01 → 1，360 → 255
export const encode = (alr) => Math.max(1, Math.min(255, Math.round(56 * Math.log10(alr) + 113)));

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { west, south, step, cols, rows } = GRID, raw = Buffer.alloc((cols + 1) * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) raw[r * (cols + 1) + 1 + c] = encode(glow(west + (c + 0.5) * step, south + (rows - r - 0.5) * step));
  const crc = (b) => { let v = ~0; for (const x of b) { v ^= x; for (let i = 0; i < 8; i++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0); } return ~v >>> 0; };
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(cols, 0); ihdr.writeUInt32BE(rows, 4); ihdr[8] = 8;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(OUT, png);
  console.log('sky.png', png.length, 'bytes', cols, '×', rows);
}
