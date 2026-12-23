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
export const startName = () => (start.key === 'here' ? '目前位置' : start.key);

// 目前位置只取到 0.01 度（約 1 公里），估車程夠用，也不把精確位置交給車程服務
const here = () => new Promise((done, fail) => {
  const no = () => fail(Error('無法定位。請確認位置權限，或改選車站'));
  if (!navigator.geolocation) no();
  else navigator.geolocation.getCurrentPosition(({ coords: c }) => done([c.longitude, c.latitude].map((v) => Math.round(v * 100) / 100)), no, { timeout: 10000, maximumAge: 600000 });
  setTimeout(no, 30000); // 一直沒回應權限詢問時也要有結果
});
// 出發地當成一個地點。識別碼以 @ 開頭，和導覽點分得開
export async function startPlace() {
  const short = startName(), [, lon, lat, town] = start.key === 'here' ? ['', ...(spot ??= await here())] : STARTS.find(([name]) => name === start.key);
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

// 定時開放的山路，2026-12-23 查證。in 是那一段的範圍，open 是開放的鐘點，沒有寫的一律不走
// 台 7 線大曼（49.8K）11 月 9 日起一天只開三次，下雨或邊坡不穩就不開。台 14 甲線翠峰到大禹嶺只在結冰或積雪時封閉，南投縣公告 17:00 到隔天 07:00，12 月 20、21 日兩晚封到 08:00
// 台 8 線關原到太魯閣口每晚 18:30 到隔天 06:30 封閉；release 是天祥到太魯閣口白天放行的時段，free 是白天不管制的日子（公路局 12 月公告，每月下旬公布下個月的）。works：關原到天祥白天整點放行的工程做到哪一天（警廣清單，公路局登錄）
// crew：台 14 甲線翠峰、大禹嶺兩端 11 月起每週六、日與三天以上連假的 0 到 8 點只讓 3 人以上的小客車進去（公路局），這裡列落在平日的連假
export const GATES = {
  7: { in: ([x, y]) => Math.hypot(x - 121.4065, y - 24.6736) < 0.01, text: '台 7 線（北橫）大曼路段一天只開 08:00、12:00、17:30 各半小時，下雨就不開', then: '請改走國道 5 號或台 9 線' },
  8: { open: [6.5, 18.5], in: ([x]) => x > 121.35 && x < 121.6, release: [[6.5, 8], [10, 10 + 1 / 12], [12, 13], [15, 15 + 1 / 12], [17, 18]], free: ['2026-12-25', '2026-12-26', '2026-12-27'], works: '2027-04-30',
    text: '台 8 線大禹嶺到太魯閣每晚 18:30 到隔天 06:30 封閉，往西最晚 15:00 過太魯閣口，往東最晚 17:00 到天祥', then: '過不去，請改時間' },
  '14甲': { open: [8, 17], in: ([x]) => x > 121.2, months: [12, 1, 2, 3], crew: ['2026-12-25', '2027-01-01'], text: '台 14 甲線翠峰到大禹嶺結冰時，17:00 到隔天早上封閉', then: '出發前先查路況' },
};
const TIANXIANG = 121.494; // 天祥的經度
// 一段路會經過哪些：a、b 是出發後第幾秒開進去、開出來。台 8 線往東在天祥、往西在太魯閣口（at）等放行，c 是開到那裡的秒數，by 是最晚的鐘點
export function gates({ steps = [], duration }) {
  const total = steps.reduce((n, s) => n + s.duration, 0) || 1, met = {};
  let t = 0;
  for (const s of steps) {
    const key = !/國道|高速公路/.test(s.name) && (s.ref || '').split(/;\s*/).find((k) => GATES[k]), line = key ? s.geometry?.coordinates || [] : [];
    line.forEach((p, i) => { if (GATES[key].in(p)) (met[key] ||= []).push([p[0], ...[i, i + 1].map((n) => (t + s.duration * n / line.length) * duration / total)]); });
    t += s.duration;
  }
  return Object.entries(met).map(([key, path]) => {
    const [from, a] = path[0], [to, , b] = path.at(-1), gate = { key, a, b };
    if (key !== '8') return gate;
    gate.west = path.some(([x]) => x < TIANXIANG - 0.01);
    const mid = path.find(([x]) => (x - TIANXIANG) * (from - TIANXIANG) <= 0)?.[1]; // 開到天祥
    if (from < to) return mid === undefined ? gate : { ...gate, c: mid, by: 17, at: '天祥' };
    if (from > 121.58) return { ...gate, c: a, by: mid === undefined ? 18 : 15, at: '太魯閣口' };
    return { ...gate, c: mid, by: 16.5 }; // 從峽谷裡往西，16:30 後不能再進天祥以西
  });
}
export const DAY_S = 86400, TPE = 28800; // 臺灣時間的日界
export const dayOf = (sec) => Math.floor((sec + TPE) / DAY_S);
const hourAt = (t) => ((t + TPE) % DAY_S) / 3600;
const dateOf = (t) => new Date((t + TPE) * 1000).toISOString().slice(0, 10), free = (key, t) => GATES[key].free?.includes(dateOf(t));
// t 出發時，會在沒開的時候開到的那幾段
export const shut = (list, t) => list.filter(({ key, a, b, c, by }) => {
  const { open } = GATES[key], h = hourAt(t + a);
  return !open || h < open[0] || h + (b - a) / 3600 > open[1] || hourAt(t + c) > by && !free(key, t);
});
// 開到管制口要等到幾點才放行，回傳 { at, t, until }；不必等時 until 是 0
export function release({ key, c, at }, t) {
  const h = hourAt(t + c), next = at && !free(key, t) && GATES[key].release.find(([, to]) => h <= to);
  return next && { at, t: t + c, until: h < next[0] ? Math.round(t + c + (next[0] - h) * 3600) : 0 };
}
// 開進關原到天祥時正在施工，整點才放行
export const digging = ({ key, a, b, west }, t) => !!west && hourAt(t + b) >= 7 && hourAt(t + a) < 17 && !free(key, t + a) && dateOf(t + a) <= GATES[key].works;
// 開到翠峰或大禹嶺時只讓 3 人以上的車進去。已經在裡面的（a 是 0）不算
export const crewed = ({ key, a }, t) => !!GATES[key].crew && a > 0 && hourAt(t + a) < 8 && ([0, 6].includes((dayOf(t + a) + 4) % 7) || GATES[key].crew.includes(dateOf(t + a)));
export const barred = (leg) => gates(leg).some(({ key }) => !GATES[key].open);

// ---------------------------------------------------------------- 分天過夜
export const EARLY = 1800; // 趕日出、日落提早半小時到
export const clockAt = (day, sec) => day * DAY_S - TPE + sec; // 那一天的幾點
// 每晚都封閉的才影響排程；結冰才封的、一直不開的只提醒
const nightly = (list, t) => shut(list, t).filter(({ key }) => GATES[key].open && !GATES[key].months);
// 全程有幾段會在晚上封閉時開到
export const blocked = (legs, go) => legs.reduce((n, l, i) => n + nightly(l.gates, go[i]).length, 0);
// 開到時當天已經封了，要等隔天（還沒開的不算）
const missed = (list, t) => nightly(list, t).some(({ key, a }) => hourAt(t + a) >= GATES[key].open[0]);
// 排出各站抵達（at）與離開（go）的時刻，nights 是在哪幾站過夜。stay：中途每站停幾秒
// last 是每天最晚幾點到（當日秒數），0 是不分天，一路開下去。分天時，下一站來不及在那之前到，或開到時山路已經封了，就先過夜
// sleep[i]：自己選的，true 在第 i 站過夜、false 不住；wake[n]：第 n 天幾點出發，沒選就是 8 點
// sun：要趕的那一刻 { i: 第幾站, sec, dawn }，那一站從那一刻起算停留。held：隔天的時刻由它決定
export function plan(legs, { from, stay, last = 0, sleep = {}, wake = {}, sun = null }) {
  const at = [from], go = [], nights = [], sunDay = sun && dayOf(sun.sec);
  const ride = (i) => legs.slice(i, sun.i).reduce((n, l) => n + l.s, 0) + (sun.i - i - 1) * stay; // 從第 i 站出發到要趕的那一站
  let day = dayOf(from);
  legs.forEach((leg, i) => {
    let t = from;
    if (i) {
      t = Math.max(at[i], sun?.i === i ? sun.sec : 0) + stay;
      const wait = sun?.i === i && dayOf(at[i]) < sunDay; // 前一天先到，住下來等那一刻
      day = Math.max(day, dayOf(at[i] - 6 * 3600), sun?.i === i && !wait ? sunDay : 0); // 開到隔天早上六點以後才到的，算新的一天
      const due = sun?.i !== i + 1 || sun.dawn ? clockAt(day, last) : sunDay > day ? 0 : Math.max(clockAt(day, last), sun.sec); // 趕日落的那一站不提早一天去；夏天日落比每天最晚的時刻晚，照樣去
      if (last && (wait || (sleep[i] ?? (t + leg.s > due || missed(leg.gates, t))))) {
        day = wait ? sunDay : day + 1;
        const held = wait || (sun?.i > i && sunDay === day);
        nights.push({ i, held });
        if (!wait) t = Math.max(t, held ? Math.floor((sun.sec - EARLY - ride(i)) / 300) * 300 : clockAt(day, wake[nights.length + 1] ?? 8 * 3600));
      }
    }
    go.push(t);
    at.push(t + leg.s);
  });
  if (last && sun?.i === legs.length && dayOf(at.at(-1)) < sunDay) nights.push({ i: sun.i, held: true }); // 最後一站等隔天的日出
  return { at, go, nights };
}
// 要趕上 sun，第一天幾點出發。不分天就直接往回推；分天時少住一晚的優先，由好到差：不太早出門（日出那天 3 點、日落那天 6 點以後）也不碰到封閉的山路、不太早出門、趕得上就好
// 早上 8 點出門；now 是現在，今天過了 8 點就現在出門。都趕不上時是 null
export function leave(legs, opt, now = 0) {
  const { sun, stay, last } = opt, day = dayOf(sun.sec);
  const direct = Math.floor((sun.sec - EARLY - legs.slice(0, sun.i).reduce((n, l) => n + l.s, 0) - (sun.i - 1) * stay) / 300) * 300;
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
