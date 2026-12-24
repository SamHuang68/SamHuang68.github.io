// 沿途的定時放行與封閉：讀警廣公開清單裡公路局的登錄（路況服務的 /events，和即時重算同一份），找出路線會經過、開到時正在管制的。
// 登錄是人寫的文字，只認得幾種固定寫法。認不出放行時間的照樣列出，請人看公告全文；單線雙向、機動管制這類不必久等的不列
import { DAY_S, GATES, TPE, dateOf, dayOf, dayOff, hourAt, longOff, shares } from './車程.js?v=2.43.3';

const pad = (n) => String(n).padStart(2, '0');
const hours = (s) => { const [h, m] = s.split(':').map(Number); return h + m / 60; };
const RANGE = '(\\d\\d:\\d\\d)(?:起)?(?:至|~|到)(翌日|隔日)?(\\d\\d:\\d\\d)';
const ranges = (text, tail = '') => [...text.matchAll(RegExp(RANGE + tail, 'g'))].map(([, a, next, b]) => [hours(a), hours(b) + (next || hours(b) < hours(a) ? 24 : 0)]);
// 全形轉半形、去空白，時間一律寫成 08:00
const tidy = (text) => text.normalize('NFKC').replace(/<br>|\s/g, '').replace(/連續假[期日]|3日以上連假/g, '連假')
  .replace(/(上午|中午|下午|晚上|晚間|夜間)?(\d{1,2})(?:[時點](?:(\d{1,2})分)?(?!段)|:(\d\d))/g, (_, half, h, m, n) => `${pad(+h + (h < 12 && (half === '下午' || (/晚|夜/.test(half) && h > 4)) ? 12 : 0))}:${pad(m || n || 0)}`)
  .replace(/(每日)(\d{1,2})(?=至\d\d:)/g, (_, a, h) => `${a}${pad(h)}:00`);

// 期限：自 115 年 12 月 10 日至 116 年 1 月 15 日；只寫一天的是當天；只寫「起」的沒有結束日。沒寫的回傳空字串
function term(text, year) {
  const day = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  let m = text.match(/(?:(\d{3})年)?(\d{1,2})月(\d{1,2})日[^至~]{0,24}(?:至|~)(?:(\d{3})年)?(\d{1,2})月(\d{1,2})日/);
  if (m) {
    const from = m[1] ? +m[1] + 1911 : year;
    return [day(from, m[2], m[3]), day(m[4] ? +m[4] + 1911 : from, m[5], m[6])];
  }
  m = text.match(/[自於](?:(\d{3})年)?(\d{1,2})月(\d{1,2})日(當日|起)?/);
  const from = m ? day(m[1] ? +m[1] + 1911 : year, m[2], m[3]) : '';
  return [from, m?.[4] === '起' ? '' : from];
}

// 公告裡列出的連續假期，例如（12/25~12/27連假不施工管制）。沒寫年份，取離 near 最近的那一年
function breaks(text, near) {
  const base = Date.parse(near) / 1000, day = (m, d) => [-1, 0, 1].map((k) => Date.UTC(+near.slice(0, 4) + k, m - 1, d) / 1000).reduce((a, b) => (Math.abs(b - base) < Math.abs(a - base) ? b : a)), out = [];
  for (const [part] of text.matchAll(/\([^()]*連假(?:暫停|不)[^()]*\)/g)) for (const [, a, b, c, d] of part.matchAll(/(\d+)\/(\d+)~(\d+)\/(\d+)/g)) {
    const from = day(a, b), to = day(c, d);
    for (let t = from; t <= to && t < from + 15 * DAY_S; t += DAY_S) out.push(new Date(t * 1000).toISOString().slice(0, 10));
  }
  return out;
}

// 怎麼放行。open：放行的時段；say：給人看的說法。不是定時放行也不是封閉的回傳 null
function rule(text) {
  const gaps = ranges(text, '施工管制'), list = text.match(/放行時段為?:?((?:\d\d:\d\d~\d\d:\d\d、?)+)/), daily = ranges(text, '')[0] || [0, 24];
  if (list) return { active: daily, open: ranges(list[1]), say: '固定時段放行' };
  if (gaps.length > 1) { // 只有一段的，看不出中間放不放行
    const active = [gaps[0][0], gaps.at(-1)[1]];
    return { active, open: gaps.slice(1).map(([a], i) => [gaps[i][1], a]).filter(([a, b]) => b > a), say: '分時段放行' };
  }
  const every = text.match(/整點放行(\d+)分鐘/);
  if (every) {
    const lunch = ranges(text, '不管制')[0], open = [];
    for (let h = Math.ceil(daily[0]); h < daily[1]; h++) open.push(lunch?.[0] === h ? lunch : [h, h + every[1] / 60]);
    return { active: daily, open, say: `每個整點放行 ${+every[1]} 分鐘` };
  }
  const loose = [[/一小時放行一次/, () => '一小時放行一次'], [/每(\d+)分鐘放行/, (n) => `每 ${n} 分鐘放行一次`], [/每半小時放行/, () => '每半小時放行一次'], [/每次封閉時間約(\d+)分鐘/, (n) => `有時雙向封閉，每次約 ${n} 分鐘`], [/每30分時放行(\d+)分鐘/, (n) => `每 30 分時放行 ${n} 分鐘`]].map(([re, say]) => { const m = text.match(re); return m && say(m[1]); }).find(Boolean);
  if (loose) return { active: daily, say: loose };
  if (/放行|管制時間如下/.test(text)) { const all = ranges(text); return { active: all.length ? [Math.min(...all.map((r) => r[0])), Math.max(...all.map((r) => r[1]))] : daily, say: '分時段放行' }; }
  return /全橋封閉|封閉全車道/.test(text) ? { active: /每日/.test(text) ? daily : [0, 24], shut: true, say: '公告封閉' } : null;
}

// 位置讀不出來時，來源會放在那條路的起點。同一條路上兩筆的直線距離不該超過里程差，對不上最多次的先剔除；一樣多就分不出誰對，都剔除
function placed(list) {
  const off = (a, b) => a.ref === b.ref && Math.hypot((a.lon - b.lon) * 101.7, (a.lat - b.lat) * 111.2) > Math.abs(a.km - b.km) + 3;
  let left = list;
  for (;;) {
    const bad = left.map((a) => left.filter((b) => off(a, b)).length), most = Math.max(0, ...bad);
    if (!most) return left;
    left = left.filter((_, i) => bad[i] !== most);
  }
}

// 清單裡公路局自己登錄的（編號結尾 -0）。notes：定時放行與封閉；lost：同一類但位置放錯、對不上路線的；gorge：台 8 線天祥到太魯閣口的開放與放行時段
export function readNotices(rows) {
  const all = [];
  for (const row of rows) {
    const [, ref] = String(row.areaNm).normalize('NFKC').split('-').at(-1).match(/台(\d+[甲乙丙丁戊己]?)/) || [], [lon, lat] = [+row.x1, +row.y1];
    const text = tidy(row.comment || ''), km = +text.match(/在(\d+(?:\.\d+)?)公里/)?.[1];
    if (!ref || !row.UID.endsWith('-0') || !/公路局/.test(row.srcdetail) || /高速公路局/.test(row.srcdetail) || !(lon > 118 && lon < 123 && lat > 21 && lat < 27) || !(km >= 0)) continue;
    all.push({ id: row.UID, ref, km, lon, lat, text, row });
  }
  const notes = [], lost = [], good = new Set(placed(all)), today = rows.reduce((d, r) => (r.modDttm > d ? r.modDttm : d), '').slice(0, 10);
  let gorge = null;
  for (const one of all.sort((a, b) => (a.row.happendate < b.row.happendate ? 1 : -1))) {
    const { row, text, ...n } = one, [since, to] = term(text, +row.happendate.slice(0, 4));
    if (n.ref === '8' && /閣口/.test(text)) { // 這一段另外在車程.js 處理，其餘「配合閣口放行時段」的工程也算在裡面
      if (/放行時段:/.test(text) && since <= today) gorge ||= { text, free: breaks(text, row.modDttm.slice(0, 10)) };
      continue;
    }
    const how = rule(text);
    if (!how || (n.ref === '8' && /鐵門/.test(text)) || (GATES[n.ref]?.never && GATES[n.ref].in([n.lon, n.lat])) || GATES[n.ref]?.crew && /高乘載/.test(text)) continue;
    if (!good.has(one)) { lost.push({ ref: n.ref, km: n.km, to }); continue; }
    // 同一處重新登錄過，用新的；新的還沒開始時，舊的用到前一天
    const from = since || row.happendate, start = notes.filter((m) => m.ref === n.ref && Math.abs(m.km - n.km) < 0.3).map((m) => m.from).sort()[0], eve = start && dateOf(Date.parse(start) / 1000 - DAY_S);
    if (eve && (eve < today || eve < from)) continue;
    const end = +text.match(/在[\d.]+公里到(\d+(?:\.\d+)?)公里之間/)?.[1] || 0, place = text.match(/\(([^()]*(?:路段|附近|橋|隧道))\)/)?.[1] || '';
    const days = breaks(text, row.modDttm.slice(0, 10));
    notes.push({ ...n, ...how, from, to: eve && !(to < eve && to) ? eve : to, next: !!eve, end: Math.abs(end - n.km) >= 1 ? end : 0, place, side: text.match(/^([南北東西])[下上向行]/)?.[1], raw: row.comment.replace(/\s*<br>\s*/g, '\n').trim(), stamp: row.modDttm,
      rest: { off: /假日不(?:施工|管制)/.test(text), sunday: /星期日[^。]*不施工/.test(text), long: !days.length && /連假(?:暫停|不)(?:施工|管制)|連假維持單線/.test(text), days } });
  }
  return { notes, lost, gorge };
}

// t 時開到那裡：沒在管制回傳 null；否則 until 是要等到幾點，open 是正在放行、到幾點為止。只知道多久放行一次的兩個都沒有
export function timing({ active: [s, e], open, from, to, rest }, t) {
  let h = hourAt(t), day = dayOf(t);
  if (e > 24 && h < e - 24) { h += 24; day -= 1; } // 跨夜的管制，半夜算前一天的
  const date = dateOf(day * DAY_S - TPE);
  if (h < s || h >= e || date < from || (to && date > to)) return null;
  if ((rest.off && dayOff(day)) || (rest.sunday && (day + 4) % 7 === 0) || (rest.long && longOff(day)) || rest.days.includes(date)) return null;
  const at = (x) => Math.round(t + (x - h) * 3600), next = open?.find(([, b]) => h < b);
  return !open ? {} : !next ? { until: at(e) } : h < next[0] ? { until: at(Math.min(next[0], e)) } : { open: at(next[1]) };
}

// 這段路開到哪些公告的位置：同一條省道、離路線 150 公尺內。sec 是出發後第幾秒開到
export function along({ steps = [], duration }, notes) {
  const total = steps.reduce((n, s) => n + s.duration, 0) || 1, met = new Map();
  let t = 0;
  for (const s of steps) {
    const refs = /國道|高速公路/.test(s.name) ? [] : (s.ref || '').split(/;\s*/), line = s.geometry?.coordinates || [];
    let at;
    for (const n of notes) {
      if (!refs.includes(n.ref)) continue;
      at ||= shares(line);
      const ends = met.get(n) || { gap: 0.15, head: line[0] };
      ends.tail = line.at(-1);
      met.set(n, ends);
      for (let i = 1; i < line.length; i++) {
        const [x, y] = [line[i - 1], line[i]].map(([lon, lat]) => [(lon - n.lon) * 101.7, (lat - n.lat) * 111.2]), dx = y[0] - x[0], dy = y[1] - x[1];
        const f = Math.max(0, Math.min(1, -(x[0] * dx + x[1] * dy) / (dx * dx + dy * dy || 1))), gap = Math.hypot(x[0] + f * dx, x[1] + f * dy);
        if (gap < ends.gap) Object.assign(ends, { gap, sec: (t + s.duration * (at[i - 1] + (at[i] - at[i - 1]) * f)) * duration / total });
      }
    }
    t += s.duration;
  }
  // 只管一個方向的，看這段路在那條省道上是往哪邊開
  const same = (side, [x, y], [u, v]) => !side || { 南: v < y, 北: v > y, 東: u > x, 西: u < x }[side];
  return [...met].filter(([n, m]) => m.sec !== undefined && same(n.side, m.head, m.tail)).map(([n, { sec }]) => ({ n, sec })).sort((a, b) => a.sec - b.sec);
}

// 位置對不上的那幾筆，走那條省道 5 公里以上才提。day 是出發那天
export function astray(legs, lost, day) {
  const far = (ref) => legs.reduce((sum, { steps = [] }) => sum + steps.reduce((m, s) => m + (!/國道|高速公路/.test(s.name) && (s.ref || '').split(/;\s*/).includes(ref) ? s.distance : 0), 0), 0);
  return lost.filter((n) => !(n.to && n.to < day) && far(n.ref) > 5000);
}

// 台 8 線天祥到太魯閣口：夜間封閉、白天放行時段與連假不管制的日子改用最新的登錄。讀不出來的那一項留著原本的。有變動時回傳 true
export function renew({ text, free }) {
  const g = GATES[8], all = () => JSON.stringify([g.open, g.release, g.free]), was = all(), hour = (h) => `${pad(Math.floor(h))}:${pad(Math.round(h % 1 * 60))}`;
  const night = text.match(/(\d\d:\d\d)至翌日(\d\d:\d\d)(?:實施)?夜間封閉/), list = ranges(text.split(/放行時段:/)[1]), times = JSON.stringify([g.open, g.release]);
  if (night) g.open = [hours(night[2]), hours(night[1])];
  if (list.length) g.release = list;
  if (free.length) g.free = free;
  if (times === JSON.stringify([g.open, g.release])) return was !== all();
  const last = g.release.at(-1)[1];
  g.by = { east: last, in: last, west: g.release.filter(([from]) => from + 0.5 <= 16.5).at(-1)?.[1] || 0 }; // 往西約半小時後要在 16:30 前進天祥以西
  g.text = `台 8 線大禹嶺到太魯閣每晚 ${hour(g.open[1])} 到隔天 ${hour(g.open[0])} 封閉，放行時段剛改過，最晚幾點進去請看公路局公告`;
  return true;
}
