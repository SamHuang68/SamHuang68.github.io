// 僅轉送指定的公開資料。不接收行程、座標、查詢字串或任意網址。
const freeway = 'https://tisvcloud.freeway.gov.tw/history/motc20/';
const provincial = 'https://thbapp.thb.gov.tw/opendata/section/';
const fireAreas=new Map([
  ['/changhua','彰化縣'],['/nantou','南投縣'],['/fire-taoyuan','桃園市'],
  ['/fire-taichung','臺中市'],['/fire-kaohsiung','高雄市'],['/fire-yunlin','雲林縣'],
  ['/fire-chiayi','嘉義縣'],['/fire-keelung','基隆市'],['/fire-yilan','宜蘭縣']
]);
const feeds = new Map([
  ['/speed', [freeway + 'LiveTraffic.xml', 55, '<SectionID>']],
  ['/sections', [freeway + 'SectionShape.xml', 43200, '<SectionID>']],
  ['/freeway-events', [freeway + 'LiveEvents.xml', 60, '<LiveEventList']],
  ['/events', ['https://rtr.pbs.gov.tw/NMP103_PbsWS/resources/roadData/opendata', 60, '"result"']],
  ['/provincial-sections', [provincial + 'sectionshapeinfo/SectionShapeList.xml', 43200, '<SectionShapeList']],
  ['/provincial-roads', [provincial + 'sectioninfo/SectionList.xml', 43200, '<SectionList']],
  ['/provincial-speed', [provincial + 'livetrafficdata/LiveTrafficList.xml', 90, '<LiveTrafficList']],
  ['/controls', ['https://bobe168.tw/api/motcthb/opendata/getControlEvent', 120, '<kml']],
  ['/road-news', ['https://thbapp.thb.gov.tw/opendata/new/info/VCMSList.xml', 90, '<VCMSList']],
  ['/thb-sites', ['https://thbapp.thb.gov.tw/opendata/vd/info/VDList.xml', 43200, '<VDList']],
  ['/thb-speed', ['https://thbapp.thb.gov.tw/opendata/vd/one/VDLiveList.xml', 90, '<VDLiveList']],
  ['/penghu-works', ['https://pipegis.penghu.gov.tw/PHPub/Home/Get_AppNoXY?type=3', 300, '[']],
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
]);

// 新北 CSV 的工區座標含逗點，逐欄解碼引號及跳脫字元。僅輸出當日已報到的道路與時段。
function newTaipeiWorks(text) {
  const rows=[],today=new Date(Date.now()+28800000).toISOString().slice(0,10).replaceAll('-','')-19110000;
  const [header,...lines]=text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
  const parse=line=>Array.from((','+line).matchAll(/,(?:"((?:[^"]|"")*)"|([^,]*))/g),m=>m[1]?.replaceAll('""','"')??m[2]);
  const keys=parse(header);
  if (!keys.includes('twd97x') || !keys.includes('workperiod')) throw Error('新北欄位變更');
  for (const line of lines) {
    const values=parse(line);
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
  if (path==='/ntpc-works') return newTaipeiWorks(text);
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
  let latest=0;
  for (const [i,m] of times.entries()) {
    const year=+m[1]+(m[1].length===3?1911:0);
    const at=Date.parse(year+'-'+m[2]+'-'+m[3]+'T'+m[4]+'+08:00');
    if (!Number.isFinite(at) || at>Date.now()+60000) continue;
    const row=plain.slice(m.index+m[0].length,times[i+1]?.index).trim();
    if (!/^(?:案類 |緊急救護|火災|災害搶救|其他|非災害救助)/.test(row)) continue;
    latest=Math.max(latest,at);
    if (Date.now()-at>=1800000 || /返隊|已返|結案|任務完成|已到院|到達醫院|離院|取消/.test(row.slice(0,160))) continue;
    const match=row.match(/^(?:案類 )?緊急救護(?:-| (?:案別 )?)車禍 (?:發生地點 )?(\S{2,60}) .{0,120}?(?:已出勤|已派遣|到達現場|已到達|已出動|送往醫院|送醫中|處理中)(?: |$)/);
    if (!match) continue;
    const location=match[1].replace(new RegExp('^'+county),'');
    const place=county.endsWith('市') ? location.match(/^([\u4e00-\u9fff]{1,4}?區)(.+)$/)
      :location.match(/^([\u4e00-\u9fff]{2,4}?[市鄉鎮])(.+)$/);
    if (!place) continue;
    const road=place[2].replace(/^(\d{3})(縣道|市道)/,'$2$1').replace(/^(?:鄉道|區道)/,'')
      .match(/^(?:(?:縣道|市道)\d{3}[甲乙丙]?|[北桃竹苗中彰投雲嘉南高屏宜花東澎金連]\d{1,3}(?:-\d+)?|[\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?)(?=$|口|線|與|和|及|交|、|[0-9])/);
    if (road && !/巷|弄/.test(place[2])) rows.push([Math.floor(at/60000)*60000,county+place[1],road[0]]);
  }
  if (!latest) throw Error('案件清單格式改變');
  if (Date.now()-latest>3600000) return {latest,rows:[],stale:true};
  return {latest,rows};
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

async function load(path,feed) {
  const [source,ttl,marker]=feed;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),path==='/pingtung-permits'?28000:12000);
  try {
    const upstream=await fetch(source,{redirect:'manual',signal:controller.signal,...(path==='/taipei-speed'?{cache:'no-store'}:{})});
    if (!upstream.ok) throw Error('上游無回應');
    let body=path==='/taipei-speed'?await decodeTaipei(upstream):await upstream.text();
    if (!body.includes(marker)) throw Error('資料格式不符');
    const dispatch=fireAreas.has(path);
    if (dispatch) body=JSON.stringify(incidents(path,body));
    const local=path==='/penghu-works' || path==='/ntpc-works' || path==='/taipei-works' || path==='/taichung-works' || path==='/pingtung-permits';
    if (local) body=JSON.stringify({rows:works(path,body)});
    const type=dispatch || local || path==='/events'?'application/json':'application/xml';
    return {body,type,ttl,at:Date.now()};
  } finally {
    clearTimeout(timer);
  }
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
    if (hit) return hit;
    try {
      let data=memory.get(path);
      if (!data || Date.now()-data.at>=data.ttl*1000) {
        if (!pending.has(path)) pending.set(path,load(path,feed).finally(()=>pending.delete(path)));
        data=await pending.get(path);
        if (!cache) memory.set(path,data);
      }
      const result=new Response(data.body,{headers:{
        ...headers,'Cache-Control':'public, max-age='+Math.max(0,data.ttl-Math.ceil((Date.now()-data.at)/1000)),
        'Content-Type':data.type+'; charset=utf-8',
        'X-Fetched-At':String(data.at),'Access-Control-Expose-Headers':'X-Fetched-At',
      }});
      if (cache) ctx.waitUntil(cache.put(url.href,result.clone()));
      return result;
    } catch {
      return new Response('路況來源暫不可用',{status:502,headers:{...headers,'Cache-Control':'no-store'}});
    }
  }
};
