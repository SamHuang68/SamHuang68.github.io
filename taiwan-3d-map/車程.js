// 出發地與山路車程：行程、「去哪」名單與即時重算共用這一份
// 出發地是各縣市的主要車站（臺鐵車站基本資料；南投縣沒有合適的車站，用縣府）。選的車站記在瀏覽器，目前位置只留在記憶體
export const STARTS = [['基隆車站', 121.7384, 25.1319, '基隆市仁愛區'], ['臺北車站', 121.5171, 25.0478, '臺北市中正區'], ['板橋車站', 121.4638, 25.0143, '新北市板橋區'], ['桃園車站', 121.3145, 24.9889, '桃園市桃園區'], ['新竹車站', 120.9716, 24.8016, '新竹市東區'], ['竹北車站', 121.0095, 24.8392, '新竹縣竹北市'],
  ['苗栗車站', 120.8223, 24.57, '苗栗縣苗栗市'], ['臺中車站', 120.6869, 24.1373, '臺中市中區'], ['彰化車站', 120.5385, 24.0818, '彰化縣彰化市'], ['南投縣政府', 120.6901, 23.9024, '南投縣南投市'], ['斗六車站', 120.541, 23.7118, '雲林縣斗六市'], ['嘉義車站', 120.4411, 23.4792, '嘉義市西區'],
  ['臺南車站', 120.213, 22.9968, '臺南市東區'], ['高雄車站', 120.3029, 22.6395, '高雄市三民區'], ['屏東車站', 120.4862, 22.669, '屏東縣屏東市'], ['宜蘭車站', 121.758, 24.7546, '宜蘭縣宜蘭市'], ['花蓮車站', 121.6013, 23.9927, '花蓮縣花蓮市'], ['臺東車站', 121.1231, 22.7937, '臺東縣臺東市']];
export const startOptions = STARTS.map(([name]) => `<option>${name}</option>`).join('');
const KEY = 'tw3d-from-v1';
let spot = null; // 這次定位的結果
export const start = { key: '' };
try { const key = localStorage.getItem(KEY); if (STARTS.some(([name]) => name === key)) start.key = key; } catch { /* 私密模式等情況下每次重選 */ }
export function setStart(key) {
  start.key = key;
  spot = null;
  try { if (key && key !== 'here') localStorage.setItem(KEY, key); else localStorage.removeItem(KEY); } catch { /* 存不了就只留在這一頁 */ }
}
export const startName = (key = start.key) => (key === 'here' ? '目前位置' : key);

// 目前位置只取到 0.01 度（約 1 公里），估車程夠用，也不把精確位置交給車程服務
const here = () => new Promise((done, fail) => {
  const no = () => fail(Error('無法定位。請確認位置權限，或改選車站'));
  if (!navigator.geolocation) no();
  else navigator.geolocation.getCurrentPosition(({ coords: c }) => done([c.longitude, c.latitude].map((v) => Math.round(v * 100) / 100)), no, { timeout: 10000, maximumAge: 600000 });
  setTimeout(no, 30000); // 一直沒回應權限詢問時也要有結果
});
// 出發地當成一個地點。識別碼以 @ 開頭，和導覽點分得開
export async function startPlace(key = start.key) {
  const short = startName(key), [, lon, lat, town] = key === 'here' ? ['', ...(spot ??= await here())] : STARTS.find(([name]) => name === key);
  return { id: `@${lon},${lat}`, short, lon, lat, town };
}

// ---------------------------------------------------------------- 山路
// 路網把沒標速限的山區省道當成時速 65 公里，上山會算得太快（臺北到武陵農場少一小時，翻過合歡山少一個半小時以上）。
// 公布的車程（分），2026-12-23 查證：埔里到合歡山 100、太魯閣到合歡山 150、石棹到阿里山 60、內灣到司馬庫斯 150–180、太平山莊到翠峰湖 40、臺北到武陵農場 210
// 知道走哪條路時，用公布車程反推的平均車速（公里／時）
const SLOW = { '7甲': 30, '14甲': 30, 8: 34, 18: 38, 竹60: 28, 翠峰景觀道路: 25 };
export function slowRoads(route) {
  route.extra = 0;
  for (const leg of route.legs) {
    let more = 0;
    for (const s of leg.steps) {
      if (/國道|高速公路/.test(s.name)) continue; // 國道 8 號的編號也是 8
      const refs = (s.ref || '').split(/;\s*/), kmh = [...refs, s.name].map((k) => SLOW[k]).find(Boolean);
      if (!kmh) continue;
      const t = s.distance * 3.6 / kmh;
      more += t - s.duration;
      s.duration = t;
      if (refs.includes('8') && s.geometry?.coordinates.some(([x]) => x > 121.35 && x < 121.6)) route.hwy8 = true; // 大禹嶺到太魯閣定時放行
    }
    leg.duration += more;
    route.extra += more;
  }
  route.duration += route.extra;
  return route;
}

export const DAY_S = 86400, TPE = 28800; // 臺灣時間的日界
export const dayOf = (sec) => Math.floor((sec + TPE) / DAY_S);
export const hourAt = (t) => ((t + TPE) % DAY_S) / 3600;
export const dateOf = (t) => new Date((t + TPE) * 1000).toISOString().slice(0, 10);
// 落在週一到週五的國定假日與補假（行政院人事行政總處辦公日曆表 115、116 年）
const HOLIDAYS = ['2026-12-25', '2027-01-01', '2027-02-04', '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10', '2027-03-01', '2027-04-05', '2027-04-06', '2027-04-30', '2027-06-09', '2027-09-15', '2027-09-28', '2027-10-11', '2027-10-25', '2027-12-24', '2027-12-31'];
export const dayOff = (day) => [0, 6].includes((day + 4) % 7) || HOLIDAYS.includes(dateOf(day * DAY_S));
export const longOff = (day) => [0, 1, 2].some((k) => [0, 1, 2].every((n) => dayOff(day - k + n))); // 三天以上的連續假期

// 定時開放的山路，2026-12-23、24 查證。in 是那一段的範圍，open 是開放的鐘點（有的看日子），never 是一律不走
// 台 7 線大曼（49.8K）11 月 9 日起一天只開三次，下雨或邊坡不穩就不開。台 14 甲線翠峰到大禹嶺只在結冰或積雪時封閉，南投縣公告 17:00 到隔天 07:00，12 月 20、21 日兩晚封到 08:00；crew：兩端每週六、日與三天以上連假的 0 到 8 點只讓 3 人以上的小客車進去（公路局）
// 台 8 線關原到太魯閣口每晚 18:30 到隔天 06:30 封閉；release 是天祥到太魯閣口白天放行的時段，free 是白天不管制的日子。by：最晚幾點往東到天祥、往西過太魯閣口、只進峽谷。這幾項讀到公路局登錄時改用登錄的（沿途管制.js），這裡是讀不到時的 12 月公告。works：關原到天祥白天整點放行的工程做到哪一天，也是讀不到登錄時才用
// 太平山入口售票站（宜專一線 3K）平日 6 點、假日 4 點開，18:00 停止入園，20:00 關閉；翠峰景觀道路 4 到 9 月 4 點開、其餘 5 點，16:00 關閉（林業署宜蘭分署）。曾文水庫道路 8 到 17 點（南區水資源分署）
// PARK：太平山公告的特別日子，元旦 3 點開園；2 月 4 日中午起到除夕只開鳩之澤，初一 8 點全區開放。once：只有那一天的管制，8 點或 9 點就結束
// 司馬庫斯產業道路單線管制，up、down 是可以上山、下山的時段（部落官網，依新竹縣政府公告）
const PARK = { '2027-01-01': [3, 20], '2027-02-04': [4, 12], '2027-02-05': [0, 0], '2027-02-06': [8, 20] };
export const GATES = {
  7: { never: true, in: ([x, y]) => Math.hypot(x - 121.4065, y - 24.6736) < 0.01, text: '台 7 線（北橫）大曼路段一天只開 08:00、12:00、17:30 各半小時，下雨就不開', then: '請改走國道 5 號或台 9 線' },
  8: { name: '台 8 線', open: [6.5, 18.5], in: ([x]) => x > 121.35 && x < 121.6, release: [[6.5, 8], [10, 10 + 1 / 12], [12, 13], [15, 15 + 1 / 12], [17, 18]], free: ['2026-12-25', '2026-12-26', '2026-12-27'], works: '2027-04-30', by: { east: 17, west: 15, in: 18 },
    text: '台 8 線大禹嶺到太魯閣每晚 18:30 到隔天 06:30 封閉，往西最晚 15:00 過太魯閣口，往東最晚 17:00 到天祥', then: '過不去，請改時間' },
  '14甲': { open: [8, 17], in: ([x]) => x > 121.2, months: [12, 1, 2, 3], crew: true, text: '台 14 甲線翠峰到大禹嶺結冰時，17:00 到隔天早上封閉', then: '出發前先查路況' },
  宜專1: { name: '太平山道路', open: (day) => PARK[dateOf(day * DAY_S)] || [dayOff(day) ? 4 : 6, 20], in: ([, y]) => y < 24.5575, text: '太平山入口平日 06:00、假日 04:00 開，18:00 停止入園，20:00 關閉（2027 年元旦 03:00、初一 08:00 開，2 月 4 日 12:00 到除夕只開鳩之澤）', then: '過不去，請改時間' },
  翠峰景觀道路: { name: '翠峰景觀道路', open: (day) => [dateOf(day * DAY_S) === '2027-01-01' ? 3 : /-0[4-9]-/.test(dateOf(day * DAY_S)) ? 4 : 5, 16], in: () => true, once: { '2027-01-01': [9, '翠峰景觀道路元旦 03:00–09:00 單向通行：往翠峰湖 06:30 後不能進，回太平山 08:00 前不能走'] }, text: '翠峰景觀道路 4 到 9 月 04:00–16:00、其餘月份 05:00–16:00 開放', then: '過不去，請改時間' },
  曾文水庫道路: { name: '曾文水庫道路', open: [8, 17], in: () => true, text: '曾文水庫道路每天 08:00–17:00 開放', then: '過不去，請改時間' },
  司馬庫斯產業道路: { up: [[0, 38 / 3], [15, 24]], down: [[0, 14], [49 / 3, 24]], in: () => true },
};
const openAt = (key, day) => { const { open } = GATES[key]; return typeof open === 'function' ? open(day) : open; };
const TIANXIANG = 121.494; // 天祥的經度
// 折線上每一點是開了這一截的幾分之幾，照長度算：山路用固定車速換算，本來就和長度成正比；折線的點在彎路上比較密，不能照點數分
export function shares(line) {
  let sum = 0;
  const at = line.map((p, i) => (sum += i ? Math.hypot((p[0] - line[i - 1][0]) * 101.7, (p[1] - line[i - 1][1]) * 111.2) : 0));
  return at.map((x) => x / (sum || 1));
}
// 一段路會經過哪些：a、b 是出發後第幾秒開進去、開出來。台 8 線往東在天祥、往西在太魯閣口（at）等放行，c 是開到那裡的秒數，by 是最晚的鐘點，或 GATES 裡 by 的哪一項
export function gates({ steps = [], duration }) {
  const total = steps.reduce((n, s) => n + s.duration, 0) || 1, met = {};
  let t = 0;
  for (const s of steps) {
    const key = !/國道|高速公路/.test(s.name) && [...(s.ref || '').split(/;\s*/), s.name].find((k) => GATES[k]), line = key ? s.geometry?.coordinates || [] : [], at = shares(line);
    line.forEach((p, i) => { if (GATES[key].in(p)) (met[key] ||= []).push([p[0], ...[at[i], at[i + 1] ?? 1].map((n) => (t + s.duration * n) * duration / total)]); });
    t += s.duration;
  }
  return Object.entries(met).filter(([key, [[, a]]]) => key !== '曾文水庫道路' || a > 120).map(([key, path]) => { // 曾文水庫晚上只管制進入，從裡面出來的不算
    const [from, a] = path[0], [to, , b] = path.at(-1), gate = { key, a, b };
    if (key === '宜專1' && from < to) return { ...gate, c: a, by: 18 }; // 上山
    if (key === '司馬庫斯產業道路') return { ...gate, c: a, ...from < to ? { way: 'up', at: '泰崗岔路口' } : { way: 'down', at: '司馬庫斯' } };
    if (key !== '8') return gate;
    gate.west = path.some(([x]) => x < TIANXIANG - 0.01);
    const mid = path.find(([x]) => (x - TIANXIANG) * (from - TIANXIANG) <= 0)?.[1]; // 開到天祥
    if (from < to) return mid === undefined ? gate : { ...gate, c: mid, by: 'east', at: '天祥' };
    if (from > 121.58) return { ...gate, c: a, by: mid === undefined ? 'in' : 'west', at: '太魯閣口' };
    return { ...gate, c: mid, by: 16.5 }; // 從峽谷裡往西，16:30 後不能再進天祥以西
  });
}
const free = (key, t) => GATES[key].free?.includes(dateOf(t));
// t 出發時，會在沒開的時候開到的那幾段
export const shut = (list, t) => list.filter(({ key, a, b, c, by }) => {
  const open = openAt(key, dayOf(t + a)), h = hourAt(t + a);
  return GATES[key].never || !!open && (h < open[0] || h + (b - a) / 3600 > open[1] || hourAt(t + c) > (GATES[key].by?.[by] ?? by) && !free(key, t + c));
});
// 開到管制口要等到幾點才放行，回傳 { at, t, until, end }；還沒開放的不算等候（shut 會說過不去）；不必等時 until 是 0，end 是還剩不到 15 分鐘就截止的時刻
export function release({ key, c, at, way = 'release' }, t) {
  const h = hourAt(t + c), next = at && !(h < openAt(key, dayOf(t + c))?.[0]) && !free(key, t + c) && GATES[key][way].find(([, to]) => h <= to);
  return next && { at, t: t + c, until: h < next[0] ? Math.round(t + c + (next[0] - h) * 3600) : 0, end: h >= next[0] && next[1] < 24 && next[1] - h < 0.25 ? Math.round(t + c + (next[1] - h) * 3600) : 0 };
}
// t 出發，照順序等過沿途的放行（台 8 線、司馬庫斯，以及公告裡的 holds：sec 是平常第幾秒開到，until 給開到的時刻、回傳要等到幾點）
// 回傳 s：含等候的秒數；gates：各段順延後的時刻；met：每一處公告 { n, at, until }
export function travel({ s, gates: list, holds = [] }, t) {
  const waits = [], met = [], late = (sec) => waits.reduce((n, [x, w]) => n + (x < sec ? w : 0), 0);
  for (const { sec, until, n } of [...list.filter((g) => g.at).map((g) => ({ sec: g.c, until: (at) => release({ ...g, c: 0 }, at)?.until })), ...holds].sort((a, b) => a.sec - b.sec)) {
    const at = t + sec + waits.reduce((sum, [, w]) => sum + w, 0), to = until(at) || 0;
    if (n) met.push({ n, at, until: to });
    if (to > at) waits.push([sec, to - at]);
  }
  return { s: s + late(Infinity), met, gates: waits.length ? list.map((g) => ({ ...g, a: g.a + late(g.a), b: g.b + late(g.b), ...g.c === undefined ? {} : { c: g.c + late(g.c) } })) : list };
}
// 開進關原到天祥時正在施工，整點才放行
export const digging = ({ key, a, b, west }, t) => !!west && hourAt(t + b) >= 7 && hourAt(t + a) < 17 && !free(key, t + a) && dateOf(t + a) <= GATES[key].works;
// 開到翠峰或大禹嶺時只讓 3 人以上的車進去。已經在裡面的（a 是 0）不算
export const crewed = ({ key, a }, t) => !!GATES[key].crew && a > 0 && hourAt(t + a) < 8 && (longOff(dayOf(t + a)) || [0, 6].includes((dayOf(t + a) + 4) % 7));
export const barred = (leg) => gates(leg).some(({ key }) => GATES[key].never);

// ---------------------------------------------------------------- 分天過夜
export const EARLY = 1800; // 趕日出、日落提早半小時到
export const clockAt = (day, sec) => day * DAY_S - TPE + sec; // 那一天的幾點
// 每晚都封閉的才影響排程；結冰才封的、一直不開的只提醒
export const nightly = (list, t) => shut(list, t).filter(({ key }) => GATES[key].name);
// 全程有幾段會在晚上封閉時開到
export const blocked = (legs, go) => legs.reduce((n, l, i) => n + nightly(travel(l, go[i]).gates, go[i]).length, 0);
// 開到時當天已經封了，要等隔天（還沒開的不算）
const missed = (list, t) => nightly(list, t).some(({ key, a }) => hourAt(t + a) >= openAt(key, dayOf(t + a))[0]);
// 從第 i 站最晚幾點出發，才能在要趕的那一刻半小時前到。每 5 分鐘往前試，沿途要等放行的會再早一點
function latest(legs, i, { sun, stay }) {
  const due = sun.sec - EARLY, reach = (t) => { for (let k = i; k < sun.i; k++) t += (k > i ? stay : 0) + travel(legs[k], t + (k > i ? stay : 0)).s; return t; };
  let t = Math.floor((due - legs.slice(i, sun.i).reduce((n, l) => n + l.s, 0) - (sun.i - i - 1) * stay) / 300) * 300;
  for (let n = 0; n < 288 && reach(t) > due; n++) t -= 300;
  return t;
}
// 排出各站抵達（at）與離開（go）的時刻，nights 是在哪幾站過夜。stay：中途每站停幾秒
// last 是每天最晚幾點到（當日秒數），0 是不分天，一路開下去。分天時，下一站來不及在那之前到，或開到時山路已經封了，就先過夜
// sleep[i]：自己選的，true 在第 i 站過夜、false 不住；wake[n]：第 n 天幾點出發，沒選就是 8 點
// sun：要趕的那一刻 { i: 第幾站, sec, dawn }，那一站從那一刻起算停留。held：隔天的時刻由它決定
export function plan(legs, { from, stay, last = 0, sleep = {}, wake = {}, sun = null }) {
  const at = [from], go = [], nights = [], sunDay = sun && dayOf(sun.sec);
  let day = dayOf(from);
  legs.forEach((leg, i) => {
    let t = from;
    if (i) {
      t = Math.max(at[i], sun?.i === i ? sun.sec : 0) + stay;
      const wait = sun?.i === i && dayOf(at[i]) < sunDay; // 前一天先到，住下來等那一刻
      day = Math.max(day, dayOf(at[i] - 6 * 3600), sun?.i === i && !wait ? sunDay : 0); // 開到隔天早上六點以後才到的，算新的一天
      const due = sun?.i !== i + 1 || sun.dawn ? clockAt(day, last) : sunDay > day ? 0 : Math.max(clockAt(day, last), sun.sec); // 趕日落的那一站不提早一天去；夏天日落比每天最晚的時刻晚，照樣去
      if (last && (wait || (sleep[i] ?? (t + travel(leg, t).s > due || missed(travel(leg, t).gates, t))))) {
        day = wait ? sunDay : day + 1;
        const held = wait || (sun?.i > i && sunDay === day);
        nights.push({ i, held });
        if (!wait) t = Math.max(t, held ? latest(legs, i, { sun, stay }) : clockAt(day, wake[nights.length + 1] ?? 8 * 3600));
      }
    }
    go.push(t);
    at.push(t + travel(leg, t).s);
  });
  if (last && sun?.i === legs.length && dayOf(at.at(-1)) < sunDay) nights.push({ i: sun.i, held: true }); // 最後一站等隔天的日出
  return { at, go, nights };
}
// 要趕上 sun，第一天幾點出發。不分天就直接往回推；分天時少住一晚的優先，由好到差：不太早出門（日出那天 3 點、日落那天 6 點以後）也不碰到封閉的山路、不太早出門、趕得上就好
// 早上 8 點出門；now 是現在，今天過了 8 點就現在出門。都趕不上時是 null
export function leave(legs, opt, now = 0) {
  const { sun, stay, last } = opt, day = dayOf(sun.sec);
  const direct = latest(legs, 0, opt);
  if (!last) return direct;
  for (const need of [2, 1, 0]) for (let k = 0; k <= sun.i; k++) {
    const eight = clockAt(day - k, 8 * 3600), from = !k ? direct : day - k === dayOf(now) ? Math.max(eight, Math.floor(now / 300 + 1) * 300) : eight;
    if (from <= now) continue;
    const { at, go, nights } = plan(legs, { ...opt, from });
    const slept = nights.some((n) => n.i === sun.i && n.held), start = nights.filter((n) => n.i < sun.i).at(-1)?.i ?? 0; // 那天從哪一站出發
    if (start && !k) continue; // 往回推的時刻只給當天直達用，中間要過夜的從前幾天的早上出門
    const fine = slept || go[start] >= clockAt(day, (sun.dawn ? 3 : 6) * 3600), clear = !blocked(legs.slice(0, sun.i), go);
    if (at[sun.i] <= sun.sec - EARLY + 1 && (fine ? 1 + clear : 0) >= need) return from;
  }
  return null;
}

// 只有車程表、不知道走哪條路時：上山用「到山腳的估算＋公布的車程」，人已經在山上時取估算的兩倍；翻過武嶺的拆成上山、下山兩段，
// 再和繞東澳（蘇花）、金崙（南迴）比，取快的。會經過北橫大曼的，改估繞三星（雪山隧道）或坪林。前十個（ROWS）還要查從那裡出發的車程，順序不能動
export const MARKS = [['武嶺', 121.275, 24.137], ['埔里', 120.9645, 23.9664], ['太魯閣', 121.6215, 24.1585], ['棲蘭', 121.5129, 24.597], ['東澳', 121.835812, 24.495606], ['金崙', 120.969288, 22.536757], ['大曼', 121.4065, 24.6736], ['三星', 121.652, 24.668], ['坪林', 121.712, 24.938], ['石棹', 120.6975, 23.4745], ['內灣', 121.1812, 24.7053], ['太平山莊', 121.534, 24.494]].map(([id, lon, lat]) => ({ id, lon, lat }));
export const ROWS = 10;
const HEHUAN = [['埔里', 100], ['太魯閣', 150], ['棲蘭', 221]], WULING = [['棲蘭', 115]]; // 棲蘭到合歡山沒有公布，用上面的車速換算；武陵由臺北出發的 210 分扣掉到棲蘭的估算
const CLIMB = { 武嶺: HEHUAN, hehuanshan_snow: HEHUAN, hehuanshan_submm: HEHUAN, wuling_salmon: WULING, qijiawan_salmon: WULING, alishan_clouds: [['石棹', 60]], smangus_giant_cypress: [['內灣', 165]], taipingshan_cueifeng: [['太平山莊', 40]] };
// t(a, b) 是兩地的估算秒數，到不了給 Infinity。回傳 (a, b) => [秒數, 經過的山腳或繞行點]
export function climbed(t) {
  const over = (a, b, m) => t(a, m) + t(m, b) - t(a, b) < 120;
  const best = (list) => list.reduce((x, y) => (y[0] < x[0] ? y : x));
  const plain = (a, b) => {
    const round = over(a, b, '大曼') ? ['三星', '坪林'].filter((c) => !over(a, c, '大曼') && !over(c, b, '大曼')).map((c) => [t(a, c) + t(c, b), [c]]) : [];
    return round.length ? best(round) : [t(a, b), []];
  };
  const via = (a, b, base) => {
    const ways = [[CLIMB[a] || CLIMB[b] ? 2 * t(a, b) : Infinity, []]];
    for (const [f, m] of CLIMB[a] || [[a, 0]]) for (const [g, n] of CLIMB[b] || [[b, 0]]) {
      const [s, mid] = base(f, g);
      ways.push([s + (m + n) * 60, [...m ? [f] : [], ...mid, ...n ? [g] : []]]);
    }
    return best(ways);
  };
  const low = (a, b) => {
    if (!over(a, b, '武嶺')) return plain(a, b);
    const join = ([s, m], mid, [u, n]) => [s + u, [...m, ...mid, ...n]];
    return best([join(via(a, '武嶺', plain), [], via('武嶺', b, plain)), ...['東澳', '金崙'].filter((c) => !over(a, c, '武嶺') && !over(c, b, '武嶺')).map((c) => join(plain(a, c), [c], plain(c, b)))]);
  };
  return (a, b) => via(a, b, low);
}
