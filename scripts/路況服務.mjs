// 僅轉送指定的公開資料。不接收行程、座標、查詢字串或任意網址。
const freeway = 'https://tisvcloud.freeway.gov.tw/history/motc20/';
const provincial = 'https://thbapp.thb.gov.tw/opendata/section/';
const weatherData='https://cwaopendata.s3.ap-northeast-1.amazonaws.com/';
const fireAreas=new Map([
  ['/changhua','彰化縣'],['/nantou','南投縣'],['/fire-taoyuan','桃園市'],
  ['/fire-taichung','臺中市'],['/fire-kaohsiung','高雄市'],['/fire-yunlin','雲林縣'],
  ['/fire-chiayi','嘉義縣'],['/fire-keelung','基隆市'],['/fire-yilan','宜蘭縣']
]);
const feeds = new Map([
  ['/speed', [freeway + 'LiveTraffic.xml', 55, '<SectionID>']],
  ['/nfb-sites', [freeway+'VD.xml',43200,'<VDList']],
  ['/nfb-flow', [freeway+'VDLive.xml',60,'<VDLiveList']],
  ['/sections', [freeway + 'SectionShape.xml', 43200, '<SectionID>']],
  ['/events-1968', ['https://1968.freeway.gov.tw/getIncidentData',60,'']],
  ['/freeway-events', [freeway + 'LiveEvents.xml', 60, '<LiveEventList']],
  ['/incident-page', ['https://www.pbs.gov.tw/pbs-road', 60, 'data-row-name']],
  ['/events', ['https://rtr.pbs.gov.tw/NMP103_PbsWS/resources/roadData/opendata', 60, '"result"']],
  ['/provincial-sections', [provincial + 'sectionshapeinfo/SectionShapeList.xml', 43200, '<SectionShapeList']],
  ['/provincial-roads', [provincial + 'sectioninfo/SectionList.xml', 43200, '<SectionList']],
  ['/provincial-speed', [provincial + 'livetrafficdata/LiveTrafficList.xml', 90, '<LiveTrafficList']],
  ['/controls', ['https://bobe168.tw/api/motcthb/opendata/getControlEvent', 120, '<kml']],
  ['/road-news', ['https://thbapp.thb.gov.tw/opendata/new/info/VCMSList.xml', 90, '<VCMSList']],
  ['/thb-sites', ['https://thbapp.thb.gov.tw/opendata/vd/info/VDList.xml', 43200, '<VDList']],
  ['/thb-speed', ['https://thbapp.thb.gov.tw/opendata/vd/one/VDLiveList.xml', 90, '<VDLiveList']],
  ['/penghu-works', ['https://pipegis.penghu.gov.tw/PHPub/Home/Get_AppNoXY?type=3', 300, '[']],
  ['/keelung-works', ['https://kct.klcg.gov.tw/klroad/Models/MapPublic.ashx', 300, '']],
  ['/yilan-works', ['https://mntengmgt.e-land.gov.tw/YilandSvc/Default.aspx', 300, '']],
  ['/matsu-works', ['https://pub.matsu.gov.tw/MatsuPipe/Map/CaseLIst', 900, '施工位置']],
  ['/kinmen-notices', ['https://www.kinmen.gov.tw/News.aspx?PageSize=100&n=1BC6B0D9638A6EE2&page=1&sms=A2C62D68901B977C', 900, 'News_Content.aspx']],
  ['/city-flow', ['https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=501b4858-8078-4508-9a50-368789a1a2a7', 90, 'datacollecttime']],
  ['/ntpc-works', ['https://data.ntpc.gov.tw/api/datasets/e4014a7a-e41b-4430-859e-092a97608327/csv/file', 300, 'checkindatetime_yyymmddhhmmroc']],
  ['/fire-taoyuan', ['https://www.tyfd.gov.tw/cht/index.php?act=caselist', 120, '發生時間']],
  ['/fire-taichung', ['https://www.fire.taichung.gov.tw/caselist/index.asp?Parser=99,8,226', 120, '受理時間']],
  ['/fire-kaohsiung', ['https://119dts.fdkc.gov.tw/DTS/caselist/html', 120, '受理時間']],
  ['/fire-yunlin', ['https://119.ylfire.gov.tw/DTS/caselist/html', 120, '受理時間']],
  ['/fire-chiayi', ['https://cycfb.cyhg.gov.tw/DisasterPrevent.aspx?n=5F10482409025004&sms=ED4E0CDDC2EA92E6', 120, '受理時間']],
  ['/fire-keelung', ['https://klc-dt.klfd.klcg.gov.tw/DTS/caselist/html', 120, '受理時間']],
  ['/fire-yilan', ['https://nfa119.e-land.gov.tw/DTS/caselist/html', 120, '受理時間']],
  ['/changhua', ['https://www.chfd.gov.tw/RealInfo/index.aspx?Parser=99', 120, '執行狀況']],
  ['/nantou', ['https://www.ntfd.gov.tw/index.php?act=caselist', 120, '執行狀況']],
  ['/taipei-works', ['https://tpnco.blob.core.windows.net/blobfs/Todaywork.json', 600, 'IsBlock']],
  ['/taipei-speed', ['https://tcgbusfs.blob.core.windows.net/blobtisv/GetVD.xml.gz', 65, '<vd:ExchangeData']],
  ['/taoyuan-sites', ['https://opendata.tycg.gov.tw/api/dataset/eee1cc30-aa46-4420-b099-5cd51fc0f1a4/resource/4cdc358d-dd7b-4087-83c5-46e4f3323036/download', 43200, '<VDList']],
  ['/taoyuan-speed', ['https://opendata.tycg.gov.tw/api/dataset/6449c1a9-f99b-4c66-8498-062e159641d6/resource/c7ea1c3a-05ab-4ddd-b601-07d74f10f5b7/download', 90, '<VDLiveList']],
  ['/taichung-works', ['https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=d5adb71a-00bb-4573-b67e-ffdccfc7cd27', 600, '是否開工']],
  ['/pingtung-permits', ['https://e-road.pthg.gov.tw/openDataService.aspx', 900, '屏東縣道路挖掘施工資訊']],
  ['/weather', [weatherData+'Observation/O-A0001-001.json', 300, '']],
  ['/rain', [weatherData+'Observation/O-A0002-001.json', 300, '']],
  ['/mountains', [weatherData+'Forecast/F-B0053-031.json', 1800, '']],
  ['/mountain-hours', [weatherData+'Forecast/F-B0053-035.json', 1800, '']],
  ['/tides', [weatherData+'Forecast/F-A0021-001.json', 10800, '']],
  ['/waves', [weatherData+'Model/M-B0078-001.json', 900, '']],
  ['/fuel', ['https://vipmbr.cpc.com.tw/opendata/getstationinfo', 21600, '營業時間']],
]);
// 鄉鎮預報每縣市兩檔，編號依署方順序：未來三天逐 3 小時（001、005…085）與一週逐 12 小時（003、007…087）
for (let n=1;n<=85;n+=4) for (const [kind,k] of [['hours',n],['week',n+2]]) {
  const id=String(k).padStart(3,'0');
  feeds.set(`/${kind}-${id}`,[`${weatherData}Forecast/F-D0047-${id}.json`,1800,'']);
}

// 中央氣象署測站檔瘦身。負的缺值代碼（-99、-990）一律改成 null，不當成觀測值。
const seconds=t=>Math.floor(Date.parse(t)/1000);
const reading=(v,low=0)=>{ const n=Number(v); return v!=null && v!=='' && Number.isFinite(n) && n>=low?n:null; };
function stationHead(s) {
  const at=s.GeoInfo.Coordinates.find(c=>c.CoordinateName==='WGS84');
  return [s.StationName,+(+at.StationLongitude).toFixed(4),+(+at.StationLatitude).toFixed(4),
    Math.round(Number(s.GeoInfo.StationAltitude)||0),s.GeoInfo.CountyName+s.GeoInfo.TownName,seconds(s.ObsTime.DateTime)];
}

// 每列：站名、經度、緯度、海拔、縣市鄉鎮、觀測時間（秒）、氣溫、相對濕度、風向、風速、前一小時最大陣風、天氣、當日雨量、當日最高、當日最低。
// 逐時檔測站多、含高山站；十分鐘檔較新。同一站以較新且有氣溫的一筆為準。
export function stationWeather(hourly,recent) {
  const rows=new Map();
  for (const s of [...hourly,...recent]) {
    const w=s.WeatherElement,t=reading(w.AirTemperature,-30);
    const old=rows.get(s.StationId);
    if (old && (t===null || seconds(s.ObsTime.DateTime)<=old[5])) continue;
    rows.set(s.StationId,[...stationHead(s),t,reading(w.RelativeHumidity),reading(w.WindDirection),reading(w.WindSpeed),
      reading(w.GustInfo?.PeakGustSpeed),/^-/.test(w.Weather)?null:w.Weather,reading(w.Now?.Precipitation),
      reading(w.DailyExtreme?.DailyHigh?.TemperatureInfo?.AirTemperature,-30),reading(w.DailyExtreme?.DailyLow?.TemperatureInfo?.AirTemperature,-30)]);
  }
  return [...rows.values()].filter(r=>r[6]!==null || r[9]!==null);
}

// 每列：站名、經度、緯度、海拔、縣市鄉鎮、觀測時間（秒）、當日、10 分鐘、1 小時、3 小時、24 小時雨量（毫米）。
export function stationRain(stations) {
  const mm=(s,k)=>reading(s.RainfallElement[k]?.Precipitation);
  return stations.map(s=>[...stationHead(s),mm(s,'Now'),mm(s,'Past10Min'),mm(s,'Past1hr'),mm(s,'Past3hr'),mm(s,'Past24hr')])
    .filter(r=>r[8]!==null || r[10]!==null);
}

// 縣市警特報：[縣市, 名稱, 結束時間（秒）]。同一縣市可能同時有多則。
export function countyWarnings(locations) {
  const list=v=>v==null?[]:Array.isArray(v)?v:[v];
  return locations.flatMap(l=>list(l.hazardConditions?.hazards).flatMap(h=>list(h.info?h:h.hazard).map(x=>
    [l.locationName,(x.info.phenomena||'')+(x.info.significance||''),seconds((x.validTime||h.validTime)?.endTime)||null])));
}

// 瀏覽器在服務失聯時也用這個函式直接讀署方檔案。警特報讀不到時標示缺漏，不當成沒有警特報。
export async function currentWeather(signal) {
  const get=async f=>{
    const r=await fetch(weatherData+f,{signal});
    if (!r.ok) throw Error('氣象資料無回應');
    return (await r.json()).cwaopendata.dataset;
  };
  const [hourly,recent,alerts]=await Promise.allSettled(['Observation/O-A0001-001.json','Observation/O-A0003-001.json','Warning/W-C0033-001.json'].map(get));
  if (hourly.status==='rejected' && recent.status==='rejected') throw hourly.reason;
  const rows=stationWeather(hourly.value?.Station||[],recent.value?.Station||[]);
  if (!rows.length) throw Error('沒有可用測站');
  let warnings=null;
  try { warnings=countyWarnings(alerts.value.location); } catch { /* 保留 null，表示未取得 */ }
  return {rows,warnings};
}

// 預報每點：[地名, 經度, 緯度, 時段]；時段為 [開始秒, 結束秒, 低溫, 高溫, 降雨機率, 天氣, 蒲福風級]。
// 四種預報檔（登山逐日、登山逐 3 小時、鄉鎮逐 3 小時、鄉鎮逐 12 小時）共用。登山逐 3 小時原檔 12 MB，時間只解析一次以節省運算。署方只給前三天的降雨機率，其後為「-」，保留 null。
export function forecastPoints(dataset) {
  return [].concat(dataset.Locations).flatMap(g=>g.Location).map(l=>{
    const by=Object.fromEntries(l.WeatherElement.map(e=>[e.ElementName.replace(/^\d+小時/,''),e.Time]));
    const parsed={};
    const pick=(name,key,from,to)=>(parsed[name]||=(by[name]||[]).map(t=>[seconds(t.StartTime||t.DataTime),[].concat(t.ElementValue)[0]]))
      .filter(([s])=>s>=from && s<to).map(([,v])=>v[key]);
    const slots=by['天氣現象'].map(t=>{
      const from=seconds(t.StartTime),to=seconds(t.EndTime);
      const temps=[...pick('溫度','Temperature',from,to),...pick('最低溫度','MinTemperature',from,to),...pick('最高溫度','MaxTemperature',from,to)].map(v=>reading(v,-30)).filter(v=>v!==null);
      const wind=pick('風速','BeaufortScale',from,to).map(v=>Number(/\d+(?=\D*$)/.exec(v)?.[0])).filter(Number.isFinite);
      return [from,to,temps.length?Math.min(...temps):null,temps.length?Math.max(...temps):null,
        reading(pick('降雨機率','ProbabilityOfPrecipitation',from,to)[0]?.trim()||null),[].concat(t.ElementValue)[0].Weather,wind.length?Math.max(...wind):null];
    });
    return [l.LocationName,+(+l.Longitude).toFixed(4),+(+l.Latitude).toFixed(4),slots];
  });
}

// 潮汐每點：[地名, 經度, 緯度, 乾滿潮, 編號]；乾滿潮為 [時刻秒, 相對當地平均海平面的公分數, 滿潮 1 乾潮 0, 潮差 0 小 1 中 2 大]。
// 原檔有一個月、10 MB，每天更新一次，只取前六天。
export function tidePoints(list) {
  return list.map(({Location:l})=>[l.LocationName,+(+l.Longitude).toFixed(4),+(+l.Latitude).toFixed(4),
    l.TimePeriods.Daily.slice(0,6).flatMap(d=>[].concat(d.Time||[]).map(t=>
      [seconds(t.DateTime),reading(t.TideHeights.AboveLocalMSL,-2000),t.Tide==='滿潮'?1:0,'小中大'.indexOf(d.TideRange)])).filter(t=>t[1]!==null),l.LocationId])
    .filter(r=>r[3].length>1);
}

// 波浪每點：[地名, 經度, 緯度, 逐 3 小時預報, 編號]；每筆為 [時刻秒, 示性波高公尺, 週期秒, 來向]。
export function wavePoints(list) {
  const rows=new Map();
  for (const x of list) {
    const height=reading(x.SignificantWaveHeight);
    if (height===null) continue;
    if (!rows.has(x.LocationCode)) rows.set(x.LocationCode,[x.LocationName,+x.Longitude,+x.Latitude,[],x.LocationCode]);
    rows.get(x.LocationCode)[3].push([seconds(x.DateTime),height,reading(x.WavePeriod),x.WaveDirectionForecast.replace(/\(.*/,'')]);
  }
  return [...rows.values()];
}

// 長浪監測：達到警戒的浮標 [站名, 狀態, 最大浪高公尺]。
export const swellAlerts=list=>list.map(({Location:l})=>[l.StationName,l.StationObsTimes.StationObsTime.WeatherElements])
  .filter(([,w])=>/^(長浪|巨浪)警戒/.test(w.WarningStatus)).map(([name,w])=>[name,w.WarningStatus,reading(w.MaximumWaveHeight)]);

async function seaForecast(path,signal) {
  const get=async f=>{
    const r=await fetch(weatherData+f,{signal});
    if (!r.ok) throw Error('海象資料無回應');
    return (await r.json()).cwaopendata;
  };
  if (path==='/tides') {
    const data=await get('Forecast/F-A0021-001.json'),rows=tidePoints(data.Resources.Resource.Data.TideForecasts);
    if (!rows.length) throw Error('沒有可用潮汐');
    return {issued:seconds(data.Sent),rows};
  }
  const [model,swell]=await Promise.allSettled(['Model/M-B0078-001.json','Observation/O-B0070-001.json'].map(get));
  if (model.status==='rejected') throw model.reason;
  const {datasetInfo,location}=model.value.dataset,rows=wavePoints(location);
  if (!rows.length) throw Error('沒有可用波浪預報');
  let alerts=null,seen=null; // null 表示長浪監測讀不到，不當成沒有長浪
  try {
    const {Metadata,Data}=swell.value.Resources.Resource;
    alerts=swellAlerts(Data.SeaSurfaceObs);
    seen=seconds(Metadata.Temporal.EndTime);
  } catch { /* 保留 null */ }
  return {issued:seconds(datasetInfo.IssueTime),rows,alerts,seen};
}

export async function forecast(path,signal) {
  if (path==='/tides' || path==='/waves') return seaForecast(path,signal);
  const r=await fetch(feeds.get(path)[0],{signal});
  if (!r.ok) throw Error('預報無回應');
  const dataset=(await r.json()).cwaopendata.Dataset,rows=forecastPoints(dataset);
  if (!rows.length) throw Error('沒有可用預報');
  return {issued:seconds(dataset.DatasetInfo.Update),rows};
}

export async function currentRain(signal) {
  const r=await fetch(weatherData+'Observation/O-A0002-001.json',{signal});
  if (!r.ok) throw Error('雨量資料無回應');
  const rows=stationRain((await r.json()).cwaopendata.dataset.Station);
  if (!rows.length) throw Error('沒有可用雨量站');
  return {rows};
}

// 新北 CSV 的工區座標含逗點，逐欄解碼引號及跳脫字元。僅輸出當日已報到的道路與時段。
function newTaipeiWorks(text) {
  const rows=[],today=new Date(Date.now()+28800000).toISOString().slice(0,10).replaceAll('-','')-19110000;
  const records=Array.isArray(text)?text:null;
  const [header,...lines]=(records?'':text).replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
  const parse=line=>Array.from((','+line).matchAll(/,(?:"((?:[^"]|"")*)"|([^,]*))/g),m=>m[1]?.replaceAll('""','"')??m[2]);
  if (records && !records.length) return rows;
  const keys=records?Object.keys(records[0]):parse(header);
  if (!['twd97x','twd97y','workperiod','checkindatetime_yyymmddhhmmroc','road'].every(k=>keys.includes(k))) throw Error('新北欄位變更');
  for (const line of records||lines) {
    const values=records?keys.map(k=>String(line[k]??'')):parse(line);
    if (keys.length!==values.length) continue;
    const get=k=>values[keys.indexOf(k)];
    const stamp=get('checkindatetime_yyymmddhhmmroc');
    if (!/^\d{11}$/.test(stamp) || +stamp.slice(0,7)!==today) continue;
    const street=get('road')?get('road')+'路':get('street')?get('street')+'街':get('boulevard')?get('boulevard')+'大道':'';
    if (!/^[\u4e00-\u9fff0-9]{2,12}$/.test(street) || get('lane') || get('alley')) continue;
    const name=street+(get('section')?get('section')+'段':'');
    const reported=+stamp.slice(7,9)*60+Number(stamp.slice(9));
    for (const part of get('workperiod').split('；')) {
      const m=part.match(/(\d{3})年(\d\d?)月(\d\d?)日起(\d{3})年(\d\d?)月(\d\d?)日止.*?(\d\d?)時(?:(\d\d?)分)?至(\d\d?)時(?:(\d\d?)分)?$/);
      if (!m || /例假日|除外|暫停/.test(part)) continue;
      const day=i=>m[i]*10000+m[i+1]*100+Number(m[i+2]);
      if (day(1)>today || day(4)<today) continue;
      rows.push([today,today,+get('twd97x'),+get('twd97y'),name,Math.max(reported,m[7]*60+Number(m[8]||0)),m[9]*60+Number(m[10]||0)]);
    }
  }
  return rows;
}

// 同一個市府資料集。檔案端點偶爾回傳 HTTP 200 的拒絕頁，分頁端點則可能有合法空清單。
async function ntpc(source,signal) {
  const page=async index=>{
    const r=await fetch(source.replace('/csv/file','/json?page='+index+'&size=100'),{signal,redirect:'manual',cache:'no-store'});
    if (!r.ok) throw Error('新北施工分頁無回應');
    const items=await r.json();
    if (!Array.isArray(items)) throw Error('新北清單格式不符');
    return items;
  };
  try {
    const items=await page(0);
    let partial=false;
    while (items.length && items.length%100===0) {
      if (items.length>=1000) {partial=true;break;}
      try {
        const more=await page(items.length/100);
        if (!more.length) break;
        items.push(...more);
      } catch {partial=true;break;}
    }
    return {rows:newTaipeiWorks(items),channel:'市府分頁',partial};
  } catch {
    const r=await fetch(source,{signal,redirect:'manual'});
    if (!r.ok) throw Error('新北施工清單失聯');
    return {rows:newTaipeiWorks(await r.text()),channel:'市府檔案'};
  }
}

// 地方施工原檔含聯絡人與電話。僅傳回日期及座標，不快取原始名冊。
function works(path, text) {
  if (path==='/penghu-works') {
    // 縣府今日施工地圖使用 Web Mercator，清單僅保留點位。
    const value=JSON.parse(text),items=typeof value==='string'?JSON.parse(value):value;
    if (!Array.isArray(items)) throw Error('澎湖清單格式變更');
    const rows=[];
    for (const item of items) {
      const lon=Number(item.X)/6378137*180/Math.PI;
      const lat=Math.atan(Math.sinh(Number(item.Y)/6378137))*180/Math.PI;
      if (lon>119.25 && lon<119.8 && lat>23.1 && lat<23.85) rows.push([lon,lat]);
    }
    if (items.length && !rows.length) throw Error('澎湖座標無效');
    return rows;
  }
  if (path==='/taipei-works') {
    const rows=[];
    for (const {properties:p} of JSON.parse(text).features) {
      if (p.IsBlock!=='是' || /人行道|測試/.test(p.Addr)) continue;
      const name=p.Addr?.match(/^(?:[\u4e00-\u9fff]{2,3}區)?([\u4e00-\u9fff]{1,7}?(?:大道|路|街))/)?.[1];
      const time=p.Co_Ti?.normalize('NFKC').match(/^自?(\d{1,2})時?(\d\d)分?(?:至|-)(\d{1,2})時?(\d\d)分?(?:;|$|\()/);
      if (!time || !name) continue;
      rows.push([p.Cb_Da.replaceAll('/',''),p.Ce_Da.replaceAll('/',''),+p.X,+p.Y,name,
        +time[1]*60+Number(time[2]),+time[3]*60+Number(time[4])]);
    }
    return rows;
  }
  if (path==='/taichung-works') {
    return JSON.parse(text).filter(row=>row.是否開工==='是')
      .map(row=>[row.核准起日期,row.核准迄日期,+row.經度,+row.緯度]);
  }
  const rows=[];
  for (const [block] of text.matchAll(/<屏東縣道路挖掘施工案件>[\s\S]*?<\/屏東縣道路挖掘施工案件>/g)) {
    const value=key=>block.split('<'+key+'>')[1]?.split('<')[0];
    rows.push([value('核准施工起始日期'),value('核准施工終止日期'),+value('X座標_TWD97'),+value('Y座標_TWD97')]);
  }
  return rows;
}

// 消防局公開案件只取仍在處理的車禍。白名單限鄉鎮、道路名稱與分鐘，不轉送原文或門牌。
export async function kaohsiungCases() {
  const path='/fire-kaohsiung';
  const direct=await fetch(feeds.get(path)[0],{
    credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(5500)
  });
  if (!direct.ok) throw Error('高雄消防直讀失敗');
  const data=incidents(path,await direct.text());
  if (data.stale) throw Error('高雄消防資料過期');
  return data;
}

function incidents(path,text) {
  const county=fireAreas.get(path);
  const plain=text.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<[^>]*>/gi,' ')
    .replace(/&nbsp;|\s/g,' ').normalize('NFKC').replace(/ +/g,' ').replaceAll('台','臺');
  const times=[...plain.matchAll(/\b(20\d\d|1\d\d)[/-](\d\d)[/-](\d\d) (\d\d:\d\d(?::\d\d)?)/g)];
  const rows=[];
  let latest=0,medical=0;
  for (const [i,m] of times.entries()) {
    const year=+m[1]+(m[1].length===3?1911:0);
    const at=Date.parse(year+'-'+m[2]+'-'+m[3]+'T'+m[4]+'+08:00');
    if (!Number.isFinite(at) || at>Date.now()+60000) continue;
    const row=plain.slice(m.index+m[0].length,times[i+1]?.index).trim();
    if (!/^(?:案類 |緊急救護|火災|災害搶救|其他|非災害救助)/.test(row)) continue;
    latest=Math.max(latest,at);
    if (/^(?:案類 )?緊急救護/.test(row)) medical=Math.max(medical,at);
    if (Date.now()-at>=1800000 || /返隊|已返|結案|任務完成|已到院|到達醫院|離院|取消/.test(row.slice(0,160))) continue;
    const match=row.match(/^(?:案類 )?緊急救護(?:-| (?:案別 )?)車禍 (?:發生地點 )?(\S{2,60}) .{0,120}?(?:已出勤|已派遣|到達現場|已到達|已出動|送往醫院|送醫中|處理中)(?: |$)/);
    if (!match) continue;
    const location=match[1].replace(new RegExp('^'+county),'');
    const place=county.endsWith('市') ? location.match(/^([\u4e00-\u9fff]{1,4}?區)(.+)$/)
      :location.match(/^([\u4e00-\u9fff]{2,4}?[市鄉鎮])(.+)$/);
    if (!place) continue;
    const road=place[2].replace(/^(\d{3})(縣道|市道)/,'$2$1').replace(/^(?:鄉道|區道)/,'')
      .match(/^(?:(?:縣道|市道)\d{3}[甲乙丙]?|[北桃竹苗中彰投雲嘉南高屏宜花東澎金連]\d{1,3}(?:-\d+)?|[\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?)(?=$|口|線|與|和|及|交|、|[0-9])/);
    if (road && !/巷|弄/.test(place[2])) {
      const cross=place[2].slice(road[0].length).match(/^(?:與|和|及|交)([\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?)(?:路口|口|$)/);
      const fields=[Math.floor(at/60000)*60000,county+place[1],road[0]];
      if (cross) fields.push(cross[1]);
      rows.push(fields);
    }
  }
  if (!latest) throw Error('案件清單格式改變');
  // 基隆與宜蘭分別列出火災及緊急救護，不能拿新火警當成車禍清單更新。
  if (path==='/fire-yilan' || path==='/fire-keelung') {
    if (!medical || Date.now()-medical>3600000) return {latest:medical,rows:[],stale:true,medicalStale:true};
    latest=medical;
  }
  if (Date.now()-latest>3600000) return {latest,rows:[],stale:true};
  return {latest,rows};
}

// 同一個官方警廣來源的網頁備援。只回傳未解除事故的鄉鎮、路名與事發分鐘。
function roadBulletins(html) {
  const stamp=html.match(/更新時間[：:]\s*(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/);
  const latest=stamp?Date.parse(stamp[1]+'T'+stamp[2]+'+08:00'):NaN;
  if (!Number.isFinite(latest) || Date.now()-latest>600000 || latest>Date.now()+60000)
    throw Error('警廣網頁逾時');
  const rows=[];
  for (const [tr] of html.matchAll(/<tr data-row-name=[^>]*>[\s\S]*?<\/tr>/g)) {
    if (!tr.includes('>事故</td>') || tr.includes('status-canceled')) continue;
    const cells=Array.from(tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g),m=>cleanPage(m[1]).replaceAll('台','臺'));
    const area=cells[2]?.match(/\[([\u4e00-\u9fff]{2}[縣市])\(([\u4e00-\u9fff]{1,4}[鄉鎮市區])\)\]/);
    const date=cells[4]?.match(/^(\d{3})-(\d\d)-(\d\d)$/);
    if (!area || !date || !/^\d\d:\d\d$/.test(cells[5]) || /解除|排除|恢復通行|演練|已開放|不影響交通|匝道|高速公路|國道/.test(cells[3])) continue;
    const at=Date.parse((1911+Number(date[1]))+'-'+date[2]+'-'+date[3]+'T'+cells[5]+':00+08:00');
    if (!(at<=Date.now() && Date.now()-at<1800000)) continue;
    const line=cells[3].replace(area[1],'').replace(area[2],'');
    const road=line.match(/^([\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?)(?:(?:與|和|及|交|\/)([\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?))?(?=口|路口|[,.。:、\d]|$)/);
    if (!road || /巷|弄|往|在|靠近|方向/.test(road[0])) continue;
    rows.push([at,area[1]+area[2],road[1],...(road[2]?[road[2]]:[])]);
  }
  return {rows,latest};
}

async function decodeTaipei(response) {
  const bytes=new Uint8Array(await response.arrayBuffer());
  return bytes[0]===31 && bytes[1]===139 ?
    new Response(new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'))).text() :
    new TextDecoder().decode(bytes);
}

// 使用市府允許跨來源的原始觀測，避免轉送快取時間與實際測速時間不一致。
export async function taipeiObservation() {
  const response=await fetch(feeds.get('/taipei-speed')[0],{
    credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(5500)
  });
  if (!response.ok) throw Error('臺北車速直讀失敗');
  return decodeTaipei(response);
}

// 僅送出縣市公開查詢頁面上的日期和案件類別，不帶使用者位置。
const twDay=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
const rocDay=s=>Number(s.replaceAll('-',''))-19110000;
const cleanPage=text=>text.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<[^>]*>/gi,' ')
  .normalize('NFKC').replace(/&nbsp;|\s/g,'');
const labelDate=s=>+s.replace('日','').replace(/[年月]/g,'/').split('/').map(v=>v.padStart(2,'0')).join('');
async function postList(url,params,signal) {
  const response=await fetch(url,{method:'POST',body:new URLSearchParams(params),redirect:'manual',signal});
  if (!response.ok) throw Error('施工清單無回應',{cause:response.status});
  const json=await response.json(),rows=typeof json==='string'?JSON.parse(json):json;
  if (!Array.isArray(rows)) throw Error('施工清單格式錯誤');
  return rows;
}
// 占用部分車道的每日管制，與正在施作的工程點分開回報。
// 基隆市政府交通處 3130-284066，2026-12-21 核對，限公告日期內失聯時提示。
// https://www.klcg.gov.tw/tw/tourism/3130-284066.html
const publishedSchedule={archived:'2026-12-21',notices:[['八德路','麥金路-涵洞',1151130,1151230,22,6]]};
async function keelungBulletins(signal) {
  const base='https://www.klcg.gov.tw/tw/';
  const page=async path=>{
    const r=await fetch(base+path,{signal,redirect:'manual'});
    if (!r.ok) throw Error('基隆市府公告無回應');
    return r.text();
  };
  const [civil,transport]=await Promise.allSettled([
    page('civil/2603.html').then(html=>{
      if (!html.includes('基隆市政府民政處')) throw Error('公告格式異常');
      return [...html.matchAll(/2603-\d+\.html" title="([^"]{1,350})"/g)].map(m=>m[1]);
    }),
    page('tourism/3130.html').then(html=>{
      if (!html.includes('基隆市政府交通處')) throw Error('公告格式異常');
      const links=[...html.matchAll(/(3130-\d+\.html)" title="([^"]{1,350})"/g)]
        .filter(m=>/工程|交管|封閉|施工|交通管制/.test(m[2]));
      return Promise.all(links.slice(0,3).map(m=>page('tourism/'+m[1]).then(cleanPage)));
    })
  ]);
  const texts=[...civil.value||[],...transport.value||[]];
  if (!texts.length) throw Error('無法核對基隆公告');
  const notices=new Map(),today=rocDay(twDay());
  for (const text of texts) {
    const line=text.normalize('NFKC').replace(/\s|\(星期[一二三四五六日]\)/g,'');
    if (/取消施工|暫停施工|提前完工|解除管制/.test(line)) continue;
    const m=line.match(/(\d{3}年\d\d?月\d\d?日)至(\d{3}年\d\d?月\d\d?日)每日(\d\d?)時至(翌日)?(?:上午)?(\d\d?)時.{0,70}?占用([\u4e00-\u9fff]{1,6}?(?:路|街|大道)(?:[一二三四五六七八九十]+段)?)(?:\(([\u4e00-\u9fff-]{1,20})\))?/);
    if (!m || +m[3]>23 || +m[5]>23 || (m[4]?+m[3]<=+m[5]:+m[3]>=+m[5])) continue;
    const first=labelDate(m[1]),last=labelDate(m[2]);
    if (today<first || today>last) continue;
    const item=[m[6],m[7]||'',first,last,+m[3],+m[5]];
    notices.set(item.join('/'),item);
  }
  return [...notices.values()];
}

// 僅重試查詢，空陣列代表查詢成功。保留整批的逾時上限。
// 基隆主機約半數連線完全沒有回應，接通時不到一秒，因此縮短等待並重新連線。
// 526 是憑證驗證失敗（2026-12-22 核對，市府未附中繼憑證），重試無效，立即結束。
async function queryWorks(url,params,signal) {
  const waits=params.Mode==='swork'?[2000,2000,2000,2000,2000]:[8000,19000];
  for (const [i,wait] of waits.entries()) {
    try { return await postList(url,params,AbortSignal.any([signal,AbortSignal.timeout(wait)])); }
    catch (error) {
      if (signal.aborted || error.cause===526 || i===waits.length-1) throw error;
    }
  }
}

// 高公局 1968 與國道事件檔同源，分項讀取以保留仍能更新的類別。
async function incidentLists(source,signal) {
  const fields='incidentid event_step effectiveTime lastupdateTime endTime expireTime freewayid web_list location_type entry_exit section_name event_type inc_type_name inc_name blocked_lanes severity regulation block_way longitude latitude'.split(' ');
  const results=await Promise.allSettled(['inc','jam','construction'].map(async action=>{
    const r=await fetch(source+'?action='+action+'&area=A',{signal,redirect:'manual',cache:'no-store'});
    if (!r.ok || (r.headers.has('date') && !(Math.abs(Date.now()-Date.parse(r.headers.get('date')))<600000)))
      throw Error('國道事件未更新');
    const data=await r.json();
    if (!data.status || data.action!==action || data.area!=='A' || !Array.isArray(data.response))
      throw Error('國道事件格式錯誤');
    return data.response.map(item=>Object.fromEntries(fields.map(k=>[k,String(item[k]??'').slice(0,120)])));
  }));
  const good=results.filter(r=>r.status==='fulfilled');
  if (!good.length) throw Error('國道事件失聯');
  return {rows:good.flatMap(r=>r.value),partial:good.length!==results.length};
}

async function publicWorks(path,source,signal) {
  const today=twDay();
  if (path==='/keelung-works') {
    const [bulletins,...parts]=await Promise.allSettled([keelungBulletins(signal),
      ...['road','main','hole'].map(CMode=>queryWorks(source,{Mode:'swork',CMode},signal))]);
    const groups=parts.filter(r=>r.status==='fulfilled');
    if (!groups.length && !bulletins.value?.length) {
      const day=rocDay(today);
      const notices=publishedSchedule.notices.filter(([, ,from,to])=>from<=day && day<=to);
      if (!bulletins.value && notices.length)
        return {rows:[],partial:true,worksAvailable:false,archived:publishedSchedule.archived,notices};
      throw Error('基隆施工資料無回應');
    }
    const rows=[];
    for (const group of groups) for (const row of group.value) {
      const p=String(row.Centroid).match(/^POINT\s*\(([\d.]+)\s+([\d.]+)\)$/);
      if (row.CaseListType==='swork' && p && /^[\u4e00-\u9fff]{2,3}區$/.test(row.DistrictName))
        rows.push([+p[1],+p[2],'基隆市'+row.DistrictName]);
    }
    return {rows,notices:bulletins.value,worksAvailable:groups.length>0,partial:groups.length!==parts.length || !bulletins.value};
  }
  const stamp=new Date(today+'T00:00:00Z');
  const day=stamp.getUTCDate();
  stamp.setUTCDate(0);
  stamp.setUTCDate(Math.min(day,stamp.getUTCDate()));
  const args={LBName:'',SDate:stamp.toISOString().slice(0,10).replaceAll('-','/'),EDate:today.replaceAll('-','/'),Road:'',TimeWork:'|',Status:'1'};
  const data=await queryWorks(source,{type:'query',args:JSON.stringify(args)},signal);
  const rows=[];
  for (const item of data) {
    const start=labelDate(String(item.AllowStart)),end=labelDate(String(item.AllowStop));
    if (!(start>0 && start<=rocDay(today) && rocDay(today)<=end) || !/^[\u4e00-\u9fff]{2,4}[鄉鎮市]$/.test(item.Town)) continue;
    const roads=Array.from(String(item.Road).normalize('NFKC').matchAll(/(?:起|訖)([\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?)(?=路|訖|$)/g),m=>m[1]);
    if (roads.length) rows.push(['宜蘭縣'+item.Town,...new Set(roads)]);
  }
  return {rows};
}

function matsuWorks(text) {
  const day=rocDay(twDay()),rows=[];
  for (const caseText of cleanPage(text).split('案件編號:').slice(1)) {
    const m=caseText.match(/核准施工時間:自(\d{3}年\d\d?月\d\d?日)至(\d{3}年\d\d?月\d\d?日)施工位置:(.{1,280}?)通報狀態:(.{0,18})/);
    if (!m || !(labelDate(m[1])<=day && day<=labelDate(m[2])) || /完工|結案|停工|取消/.test(m[4])) continue;
    const town=m[3].match(/(南竿|北竿|莒光|東引)鄉/)?.[0] || (/^(介壽|復興|仁愛|津沙|清水|馬祖|珠螺|四維|福沃)村/.test(m[3])?'南竿鄉':'');
    if (!town) continue;
    const road=m[3].match(/(?:村|鄉|\()((?:(?!村|鄉)[\u4e00-\u9fff]){1,6}?(?:大道|路|街))(?=口|至|\)|$|[\u4e00-\u9fff]{0,8}路口)/)?.[1];
    rows.push(['連江縣'+town,road||'',/施工中|施作中|開工通報/.test(m[4])]);
  }
  return {rows};
}

async function kinmenNotices(text,signal) {
  const ids=new Set(),today=rocDay(twDay());
  for (const m of text.matchAll(/href="News_Content\.aspx\?n=1BC6B0D9638A6EE2&(?:amp;)?sms=A2C62D68901B977C&(?:amp;)?s=([A-F0-9]{16})"\s+title="([^"]+)"/ig)) {
    const title=m[2],end=title.match(/至(\d{3}年\d\d?月\d\d?日)止/);
    if (/道路封閉|道路施工|工程公車改道|公車.{0,10}(?:改道行駛|行駛路線調整)/.test(title) &&
        (!end || labelDate(end[1])>=today)) ids.add(m[1]);
    if (ids.size===4) break;
  }
  const pages=await Promise.allSettled([...ids].map(async id=>{
    const r=await fetch('https://www.kinmen.gov.tw/News_Content.aspx?n=1BC6B0D9638A6EE2&sms=A2C62D68901B977C&s='+id,{signal,redirect:'manual'});
    if (!r.ok) throw Error('公告無回應');
    return cleanPage(await r.text());
  }));
  const rows=[],seen=new Set();
  const valid=pages.filter(r=>r.status==='fulfilled');
  if (pages.length && !valid.length) throw Error('公告無回應');
  for (const {value:page} of valid) {
    const site=page.match(/(金湖鎮|金城鎮|金沙鎮|金寧鄉|烈嶼鄉|烏坵鄉)([\u4e00-\u9fff]{1,7}?(?:路|街|大道))(?=道路|\()/);
    const period=page.match(/(?:道路施工封閉日期:|封閉時間:|自)(\d{3}年\d\d?月\d\d?日)起?至(\d{3}年\d\d?月\d\d?日)止/);
    if (!site || !period || !/道路封閉|道路施工封閉|封閉道路/.test(page) || /已恢復通行|解除封閉|工程已完成/.test(page)) continue;
    const end=labelDate(period[2]);
    if (!(labelDate(period[1])<=today && today<=end) || seen.has(site[0])) continue;
    const part=page.match(/\(([\u4e00-\u9fff]{2,10}路口至[\u4e00-\u9fff]{2,10}路口)\)/);
    seen.add(site[0]);
    rows.push(['金門縣'+site[1],site[2],end,part?.[1]||'']);
  }
  return {rows,partial:valid.length<pages.length};
}

async function load(path,feed) {
  const [source,ttl,marker]=feed;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),path==='/pingtung-permits'?28000:['/keelung-works','/yilan-works'].includes(path)?19000:path==='/fire-keelung'?5000:12000);
  try {
    if (path==='/ntpc-works') {
      const data=await ntpc(source,controller.signal);
      return {body:JSON.stringify(data),type:'application/json',ttl:Math.min(ttl,180),at:Date.now()};
    }
    if (path==='/keelung-works' || path==='/yilan-works') {
      const data=await publicWorks(path,source,controller.signal);
      return {body:JSON.stringify(data),type:'application/json',ttl,at:Date.now()};
    }
    if (source.startsWith(weatherData)) {
      const data=await (path==='/weather'?currentWeather(controller.signal):path==='/rain'?currentRain(controller.signal):forecast(path,controller.signal));
      return {body:JSON.stringify(data),type:'application/json',ttl,at:Date.now()};
    }
    if (path==='/events-1968') {
      const data=await incidentLists(source,controller.signal);
      return {body:JSON.stringify(data),type:'application/json',ttl,at:Date.now()};
    }
    const upstream=await fetch(source,{redirect:'manual',signal:controller.signal,...(path==='/taipei-speed'||path==='/city-flow'||path==='/nfb-flow'||fireAreas.has(path)?{cache:'no-store'}:{})});
    if (!upstream.ok) throw Error('上游無回應');
    let body=path==='/taipei-speed'?await decodeTaipei(upstream):await upstream.text();
    if (!body.includes(marker)) throw Error('資料格式不符');
    if (path==='/matsu-works' || path==='/kinmen-notices') {
      const data=path==='/matsu-works'?matsuWorks(body):await kinmenNotices(body,controller.signal);
      return {body:JSON.stringify(data),type:'application/json',ttl,at:Date.now()};
    }
    if (path==='/fuel') return {body:JSON.stringify({rows:fuelStations(JSON.parse(body))}),type:'application/json',ttl,at:Date.now()};
    if (path==='/incident-page') return {body:JSON.stringify(roadBulletins(body)),type:'application/json',ttl,at:Date.now()};
    const dispatch=fireAreas.has(path);
    if (dispatch) body=JSON.stringify(incidents(path,body));
    const local=path==='/penghu-works' || path==='/taipei-works' || path==='/taichung-works' || path==='/pingtung-permits';
    if (local) body=JSON.stringify({rows:works(path,body)});
    const type=path==='/city-flow' || dispatch || local || path==='/events'?'application/json':'application/xml';
    return {body,type,ttl,at:Date.now()};
  } finally {
    clearTimeout(timer);
  }
}

// 中油體系（含加盟）賣汽油、營業中的站：[站名, 經度, 緯度, 營業時間, 不賣哪些油, 備註]。備註（午休、公休）寫在地址後面的括號裡，照原文給
// 國道服務區從平面道路進不去；整修、籌備中、只賣柴油的不列
export function fuelStations(list) {
  const rows=list.filter(s=>s.營業中==='1' && (s.無鉛92||s.無鉛95||s.無鉛98) && s.經度>118 && s.緯度>21 && /^\d\d:\d\d-\d\d:\d\d$/.test(s.營業時間)
    && !/服務區|整修|籌備|\d\/\d+暫停營業|暫時停止發油|限加柴油/.test(s.站名+s.地址))
    .map(s=>[s.站名.trim(),+s.經度.toFixed(5),+s.緯度.toFixed(5),s.營業時間,[['95',s.無鉛95],['98',s.無鉛98],['柴油',s.超柴]].filter(([,has])=>!has).map(([k])=>k).join('、'),
      s.地址.match(/[(（]([^()（）]*(?:[(（][^()（）]*[)）])?[^()（）]*)[)）]+\s*$/)?.[1].replace(/^備?註[:：]/,'')||'']);
  if (rows.length<1500) throw Error('資料格式不符');
  return rows;
}

// 同一執行個體的同時請求共用一次擷取。本機開發伺服器也遵守公路局擷取間隔。
const pending=new Map(),memory=new Map();
export default {
  async fetch(request,env,ctx) {
    const url=new URL(request.url),path=url.pathname,feed=feeds.get(path);
    const headers={'Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'};
    if (!feed || url.search || request.method!=='GET') return new Response(null,{status:404,headers});
    const cache=globalThis.caches?.default;
    const hit=await cache?.match(url.href);
    const regional=['/yilan-works','/keelung-works','/ntpc-works'].includes(path);
    // 重新查詢失敗才沿用同日、仍在時效內的資料。宜蘭主機常間歇沒有回應，保留較久。
    const keep={'/ntpc-works':300000,'/yilan-works':7200000}[path]||600000;
    const age=hit?Date.now()-Number(hit.headers.get('X-Fetched-At')):Infinity;
    const sameDay=age>=0 && age<keep &&
      Math.floor((Date.now()+28800000)/86400000)===Math.floor((Date.now()-age+28800000)/86400000);
    if (hit && !regional) return hit;
    const prior=async failed=>{
      const data=await hit.json();
      if (failed) data.cached=true;
      const headers=new Headers(hit.headers);
      headers.set('Cache-Control','no-store');
      headers.delete('Content-Length');
      return new Response(JSON.stringify(data),{headers});
    };
    if (hit && sameDay && age<(path==='/ntpc-works'?180000:300000)) return prior(false);
    try {
      let data=memory.get(path);
      if (!data || Date.now()-data.at>=data.ttl*1000) {
        if (!pending.has(path)) pending.set(path,load(path,feed).finally(()=>pending.delete(path)));
        data=await pending.get(path);
        if (!cache) memory.set(path,data);
      }
      // 公告尚在但即時工區全數失聯時，不以空清單覆寫同日仍有效的工區。
      if (path==='/keelung-works' && hit && sameDay && age+20000<keep && !JSON.parse(data.body).worksAvailable) {
        const old=await hit.clone().json();
        if (old.worksAvailable) return prior(true);
      }
      const result=new Response(data.body,{headers:{
        ...headers,'Cache-Control':'public, max-age='+Math.max(0,data.ttl-Math.ceil((Date.now()-data.at)/1000)),
        'Content-Type':data.type+'; charset=utf-8',
        'X-Fetched-At':String(data.at),'Access-Control-Expose-Headers':'X-Fetched-At',
      }});
      if (cache) {
        const copy=result.clone();
        if (regional) copy.headers.set('Cache-Control','public, max-age='+keep/1000);
        ctx.waitUntil(cache.put(url.href,copy));
      }
      return result;
    } catch {
      if (regional && hit && sameDay && age+20000<keep) return prior(true);
      return new Response('路況來源暫不可用',{status:502,headers:{...headers,'Cache-Control':'no-store'}});
    }
  }
};
