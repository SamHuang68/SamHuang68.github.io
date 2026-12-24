// 沿途加油站：整趟路上有 40 公里以上沒有開著的站時，提醒先在哪裡加。站點是路況服務的 /fuel（台灣中油開放資料，含加盟站）
// 台塑石化體系的站沒有公開座標，不在裡面，所以只說「中油站」
import { hourAt, travel } from './車程.js?v=2.43.0';

export const DRY = 40; // 公里
const NEAR = 1, SPARE = 0.25; // 離路線幾公里內才算；打烊前 15 分鐘內才到的當作趕不上

const span = (hours) => { const [a, b] = hours.split('-').map((s) => { const [h, m] = s.split(':').map(Number); return h + m / 60; }); return [a, b > a ? b : b + 24]; };
// 開到時為什麼加不到油；有開的是空字串。備註只認得寫明幾點到幾點的午休，公休不判斷，原文照列
export function closed([, , , hours, , note], t) {
  const [a, b] = span(hours), h = hourAt(t), nap = note.match(/(\d\d:\d\d-\d\d:\d\d)(?:休息|暫停營業)/), [c, d] = nap ? span(nap[1]) : [];
  if (h >= c && h < d) return '正在午休';
  return b - a >= 24 || [h, h + 24].some((x) => x >= a && x < b - SPARE) ? '' : h < a ? '還沒開' : '已經或快要打烊';
}
export const stationName = ([name]) => (name.endsWith('站') ? name : `${name}站`);

// 一段路旁邊的站，與開在高速、快速公路上的那幾截（有服務區與交流道，不算沒有油）。km、sec 是出發後第幾公里、第幾秒，off 是離路線幾公里
export function beside({ steps = [], duration }, stations) {
  const total = steps.reduce((n, s) => n + s.duration, 0) || 1, by = new Map(), fast = [], pad = NEAR / 100;
  let t = 0, km = 0;
  for (const s of steps) {
    const line = s.geometry?.coordinates || [], far = s.distance / 1000;
    if (/國道|高速公路|快速[公道]路/.test(s.name)) fast.push([km, km + far]);
    else if (line.length > 1) {
      const ends = line.map((p, i) => (i ? Math.hypot((p[0] - line[i - 1][0]) * 101.7, (p[1] - line[i - 1][1]) * 111.2) : 0)), long = ends.reduce((a, b) => a + b, 0) || 1; // 每一小截多長
      const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]), [w, e, b, n] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...ys) - pad, Math.max(...ys) + pad];
      for (const one of stations) {
        const [, lon, lat] = one;
        if (lon < w || lon > e || lat < b || lat > n) continue;
        const best = by.get(one) || { off: NEAR };
        for (let i = 1, gone = 0; i < line.length; gone += ends[i++]) {
          const [x, y] = [line[i - 1], line[i]].map((p) => [(p[0] - lon) * 101.7, (p[1] - lat) * 111.2]), dx = y[0] - x[0], dy = y[1] - x[1];
          const f = Math.max(0, Math.min(1, -(x[0] * dx + x[1] * dy) / (dx * dx + dy * dy || 1))), off = Math.hypot(x[0] + f * dx, x[1] + f * dy), part = (gone + ends[i] * f) / long;
          if (off < best.off) by.set(one, Object.assign(best, { one, off, km: km + far * part, sec: (t + s.duration * part) * duration / total }));
        }
      }
    }
    t += s.duration;
    km += far;
  }
  return { km, fast, by: [...by.values()] };
}

// 整趟連起來看，去回與過夜都算。legs[i].fuel 是上面那份，go[i] 是第 i 段幾點出發
// 回傳 { i, km, from, to, shut }：from、to 是 { one, t }（哪一站、幾點開到）、{ fast }（高速或快速公路）、{ edge }（起點或終點）；shut 是中間開到時沒開的站，why 是原因；i 是從第幾段路開始
export function dry(legs, go) {
  const all = [], out = [];
  let base = 0, last = { b: 0, i: 0, edge: true }, shut = [];
  legs.forEach((leg, i) => {
    const { by, fast, km } = leg.fuel;
    for (const { n, at } of travel({ ...leg, holds: [...leg.holds || [], ...by.map((n) => ({ sec: n.sec, n, until: () => 0 }))] }, go[i]).met) if (n.one) all.push({ i, one: n.one, off: n.off, t: at, a: base + n.km, b: base + n.km });
    for (const [a, b] of fast) all.push({ i, fast: true, a: base + a, b: base + b });
    base += km;
  });
  for (const x of [...all.sort((x, y) => x.a - y.a), { a: base, b: base, edge: true }]) {
    const why = x.one && closed(x.one, x.t);
    if (why) { shut.push({ ...x, why }); continue; }
    if (x.a - last.b >= DRY) out.push({ i: last.i, km: x.a - last.b, from: last, to: x, shut: shut.filter((y) => y.a > last.b) });
    if (x.b >= last.b) last = x;
    shut = [];
  }
  return out;
}
