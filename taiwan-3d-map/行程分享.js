// 分享完整行程：把畫面上的時刻、過夜與要趕的日出日落寫成連結、文字或行事曆檔，並從連結讀回來
// plan 是 即時天氣.js 的 sharePlan()：{ stops, at, go, nights, round, set, stay, last, wake, sun, aim, day }，stops[0] 可能是出發地（識別碼以 @ 開頭）
// from 是要帶上的車站，空字串是不帶出發地
import { DAY_S, EARLY, STARTS, TPE, dateOf, dayOf } from './車程.js?v=2.43.7';

const local = (t) => new Date((t + TPE) * 1000).toISOString();
export const hm = (t) => local(t).slice(11, 16);
export const dateText = (day) => { const [, m, d] = local(day * DAY_S - TPE).split(/[-T]/); return `${+m}/${+d} 週${'日一二三四五六'[(((day + 4) % 7) + 7) % 7]}`; };
export const driveText = (m) => `約 ${m < 60 ? '' : `${Math.floor(m / 60)} 小時`}${m >= 60 && m % 60 ? ' ' : ''}${m % 60 ? `${m % 60} 分` : ''}`;
const whenText = (t) => `${dateText(dayOf(t))} ${hm(t)}`;
const SIDE = { dawn: '日出', dusk: '日落' };
const isHome = (s) => s.id[0] === '@';
const CARE = '車程是估算的，不含塞車，出發前請再看路況與公告。';
export const NAV = 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=';
// 有出發地而不帶上時是 1：時刻從離開第一站算起
const cutOf = ({ stops }, from) => +(isHome(stops[0]) && !from);
// 不帶出發地就只剩一站：沒有路程，也就沒有時刻可帶
const alone = ({ stops, round }, cut) => cut && stops.length - round < 3;
// 不帶出發地時，過了午夜才離開第一站、後面又要過夜：少了前一天，對方排出來會整整晚一天，連結就只帶站點
const midnight = ({ go, nights, sun }, cut) => cut && go[1] !== undefined && hm(go[1]) < '06:00' && sun?.i !== 1 && nights[0]?.i > 1;

export function packLink(plan, from) {
  const { stops, go, nights, round, set, stay, last, wake, aim, day } = plan, cut = cutOf(plan, from), one = alone(plan, cut);
  if ((one && !aim) || midnight(plan, cut)) return '';
  const beds = nights.map(({ i }, k) => [i, wake[k + 2]]).filter(([i]) => i > cut).map(([i, w]) => stops[i].id + (w === undefined ? '' : `.${hm(w - TPE).replace(':', '')}`));
  return [...set && !one ? [`at=${local(go[cut]).slice(0, 16)}`] : [], `stay=${stay}`, ...last ? [`last=${last}`] : [], ...last && beds.length ? [`sleep=${beds.join()}`] : [],
    ...aim ? [`aim=${aim.replace(' ', '.')}.${dateOf(day * DAY_S)}`] : [], ...from ? [`from=${encodeURIComponent(from)}`] : [], ...isHome(stops[0]) && !round ? ['back=0'] : []].map((x) => `&${x}`).join('');
}

const STAY = [60, 0, 30, 120, 180], LAST = [0, 18, 20, 22];
const isStart = (from) => STARTS.some(([name]) => name === from);
// 連結與瀏覽器裡記的都讀成同一種設定：{ at, stay, last, sleep, wake, aim, day, typed, from, back }
// sleep 是各站住不住（識別碼 → 真假，沒寫的自動安排），wake 是第幾天幾點出發，typed 見 即時天氣.js 的 trip。at 是 0 表示沒填出發時間
// 只有站點的舊連結回傳 null。看不懂的項目略過
export function readLink(params, ids) {
  if (!params.has('stay')) return null;
  const num = (key, list) => list.find((v) => String(v) === params.get(key)) ?? list[0], text = (key) => params.get(key) || '';
  const time = (s) => { const t = Date.parse(`${s}:00+08:00`) / 1000; return Number.isFinite(t) ? t : 0; };
  const [side, id, date] = text('aim').split('.'), day = /^\d{4}-\d\d-\d\d$/.test(date) && time(`${date}T12:00`), aim = Object.hasOwn(SIDE, side) && ids.includes(id) && day;
  const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(text('at')) ? time(text('at')) : 0, last = num('last', LAST), from = isStart(text('from')) ? text('from') : '';
  // 過夜的站全部寫明，對方看到的才會是同一份
  const order = ([x]) => ids.indexOf(x), beds = text('sleep').split(',').map((x) => x.split('.')).filter((b) => order(b) >= (from ? 0 : 1)).sort((a, b) => order(a) - order(b));
  return {
    at, stay: num('stay', STAY), last, sleep: last ? Object.fromEntries(ids.map((x) => [x, beds.some(([y]) => y === x)])) : {},
    wake: Object.fromEntries(beds.map(([, w], k) => [k + 2, w]).filter(([, w]) => /^([01]\d|2[0-3])[0-5]\d$/.test(w)).map(([k, w]) => [k, w.slice(0, 2) * 3600 + w.slice(2) * 60])),
    aim: aim ? `${side} ${id}` : '', day: aim ? dayOf(day) : null, typed: at && aim ? 'link' : false, from, back: text('back') !== '0',
  };
}
// 自己上次的設定，記在瀏覽器裡。same：站點沒改過；改過的，過夜重新安排
export function readPlan(text, ids) {
  let p;
  try { p = JSON.parse(text); } catch { return null; }
  const [side, id] = String(p?.aim).split(' '), whole = (o) => o && typeof o === 'object';
  if (!Array.isArray(p?.trip) || !Number.isFinite(p.at) || !STAY.includes(p.stay) || !LAST.includes(p.last) || !whole(p.sleep) || !whole(p.wake) || !(p.from === '' || p.from === 'here' || isStart(p.from))) return null;
  const same = p.trip.join() === ids.join(), aim = Object.hasOwn(SIDE, side) && ids.includes(id);
  return { ...p, same, kept: true, ...!same && { sleep: {}, wake: {} }, ...!aim && { aim: '', day: null, typed: false } };
}

// 那一天的日出、日落過了沒有：早上八點、晚上七點以後就算過了
export const passed = (aim, day) => dayOf(Date.now() / 1000 - (aim.startsWith('dawn') ? 8 : 19) * 3600) >= day;

// 要趕的那一站是第一站時，得先有出發地
export const wishText = (short, aim, day) => `這份行程要在${short}看${passed(aim, day) ? '' : ` ${dateText(day)}的`}${SIDE[aim.split(' ')[0]]}。選自己的出發地，再計算車程，就會算出幾點要出門。`;

// 複製後告訴使用者連結帶了什麼
export function shareNote(plan, from, start) {
  if (!plan) return '只有站點。先計算車程，才會帶上出發時間與過夜安排。';
  const { stops, go, nights, set, aim } = plan, cut = cutOf(plan, from), sun = aim && SIDE[aim.split(' ')[0]];
  const no = start === 'here' ? '目前位置不會帶進連結' : '沒有帶出發地';
  if (alone(plan, cut)) return aim ? `${no}，對方選了自己的出發地，就會算出幾點出門看${sun}。` : `${no}，所以只有站點。`;
  if (midnight(plan, cut)) return `${no}，離開${stops[1].short}時已經過了午夜，所以只有站點。完整時刻可以用文字行程傳。`;
  if (cut) return set ? `${no}，時刻從 ${whenText(go[1])} 離開${stops[1].short}算起。` : `${no}。沒填出發時間，對方打開時從當下離開${stops[1].short}算起。`;
  return `帶了${set ? ` ${whenText(go[0])} ` : ''}從${stops[0].short}出發${nights.length ? `、分 ${nights.length + 1} 天過夜` : ''}${aim ? `、看${sun}` : ''}的安排。${set ? '' : '沒填出發時間，對方打開時從當下算起。'}`;
}

// 每一件事一筆：{ t, i, say }。過夜的站分成前一天抵達與隔天離開
function events(plan, from) {
  const { stops, at, go, nights, round, sun } = plan, out = [], cut = cutOf(plan, from);
  stops.forEach(({ short }, i) => {
    if (i < cut || (cut && isHome(stops[i]))) return;
    if (!i) { out.push({ t: go[0], i, say: `從${short}出發` }); return; }
    if (round && i === stops.length - 1) { out.push({ t: at[i], i, say: `回到${short}` }); return; }
    const see = sun?.i === i && `${hm(sun.sec)} 看${sun.dawn ? '日出' : '日落'}`, off = go[i] === undefined ? '' : `${hm(go[i])} 離開`, night = nights.find((n) => n.i === i), wait = see && night && dayOf(sun.sec) > dayOf(at[i]);
    out.push({ t: at[i], i, say: [`到${short}`, wait ? '' : see, night ? '在附近過夜' : off].filter(Boolean).join('，') });
    if (night && wait) out.push({ t: sun.sec, i, say: [`在${short}看${sun.dawn ? '日出' : '日落'}`, off].filter(Boolean).join('，') });
    else if (night && off) out.push({ t: go[i], i, say: cut && round && i === stops.length - 2 ? `離開${short}，回程` : `從${short}出發` });
  });
  return out;
}

export function planText(plan, from, url) {
  const list = events(plan, from), days = [...new Set(list.map(({ t }) => dayOf(t)))];
  return [`台灣 3D 地景行程${days.length > 1 ? `（${days.length} 天）` : ''}`, ...days.map((d) => [dateText(d), ...list.filter(({ t }) => dayOf(t) === d).map(({ t, say }) => `${hm(t)} ${say}`)].join('\n')),
    `${CARE}\n${url}`].join('\n\n');
}

// 行事曆檔（iCalendar，RFC 5545）：每段車程、每一站各一件事。沒勾選出發地時只寫「出發地」
// notes(i) 是第 i 段路要等放行或封閉的說明。同一份重複加入識別碼不變，不會變兩份；改過的整份換新的識別碼，iPhone 才加得進去
export function planIcs(plan, from, url, notes = () => []) {
  const { stops, at, go, nights, round, sun, stay } = plan, end = stops.length - 1, some = (stay || 30) * 60, list = [];
  const name = (i) => (isHome(stops[i]) && !from ? '出發地' : stops[i].short), spot = (s) => ({ where: `${s.town || ''}${s.short}`, geo: `${s.lat};${s.lon}` });
  stops.forEach((s, i) => {
    if (i && !(round && i === end)) {
      const see = sun?.i === i && (sun.dawn ? '日出' : '日落'), night = nights.find((n) => n.i === i), wait = see && night && dayOf(sun.sec) > dayOf(at[i]), look = `${s.short}看${see}（${see && hm(sun.sec)}）`;
      const stop = { kind: 'stop', i, ...spot(s), say: [s.name] };
      if (night) list.push({ ...stop, a: at[i], b: Math.min((see && !wait ? sun.sec : at[i]) + some, wait ? sun.sec - EARLY : go[i] ?? Infinity), title: `${see && !wait ? look : s.short}，在附近過夜` });
      if (wait || !night) list.push({ ...stop, a: wait ? sun.sec - EARLY : at[i], b: go[i] ?? (see ? sun.sec : at[i]) + some, title: see ? look : s.short });
    }
    if (i === end) return;
    const next = stops[i + 1], known = !isHome(next) || from;
    list.push({ kind: 'drive', i, a: go[i], b: at[i + 1], title: `${isHome(next) ? '開車回' : '開車到'}${name(i + 1)}`, ...known && spot(next),
      say: [`從${name(i)}出發，${driveText(Math.round((at[i + 1] - go[i]) / 60))}`, ...notes(i), ...known ? [`導航：${NAV}${next.lat},${next.lon}`] : []] });
  });
  const time = (t) => `${new Date(Math.floor(t / 60) * 60000).toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`, text = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
  const rows = list.filter(({ a, b }) => Math.floor(b / 60) > Math.floor(a / 60)).map(({ a, b, title, where, geo, say }, k) => [`DTSTART:${time(a)}`, `DTEND:${time(b)}`, `SUMMARY:${text(title)}`, ...where ? [`LOCATION:${text(where)}`, `GEO:${geo}`] : [],
    `DESCRIPTION:${text([...say, ...k ? [] : [CARE], `行程：${url}`].join('\n'))}`]);
  const key = [...JSON.stringify(rows)].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261).toString(36), stamp = time(Date.now() / 1000);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//taiwan-3d-map//trip//ZH-TW', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...rows.flatMap((r, k) => ['BEGIN:VEVENT', `UID:${key}-${k}@taiwan-3d-map`, `DTSTAMP:${stamp}`, ...r, 'END:VEVENT']), 'END:VCALENDAR'];
  return { count: rows.length, text: `${lines.map(fold).join('\r\n')}\r\n` };
}
// 每行最多 75 個位元組，接續的下一行以空格開頭；一個字不能拆開
function fold(line) {
  let out = '', n = 0;
  for (const c of line) {
    const size = c.codePointAt(0) < 128 ? 1 : new TextEncoder().encode(c).length;
    if (n + size > 75) { out += '\r\n '; n = 1; }
    out += c; n += size;
  }
  return out;
}

// GPX 航點的說明：那一站的時刻
export const stopNote = (plan, id) => events(plan, '').filter(({ i }) => plan.stops[i].id === id).map(({ t, say }) => `${whenText(t)} ${say}`).join('；');
