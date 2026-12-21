// 僅轉送指定的公開資料。不接收行程、座標、查詢字串或任意網址。
const freeway = 'https://tisvcloud.freeway.gov.tw/history/motc20/';
const provincial = 'https://thbapp.thb.gov.tw/opendata/section/';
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
  ['/changhua', ['https://www.chfd.gov.tw/RealInfo/index.aspx?Parser=99', 120, '執行狀況']],
  ['/nantou', ['https://www.ntfd.gov.tw/index.php?act=caselist', 120, '執行狀況']],
  ['/taipei-works', ['https://tpnco.blob.core.windows.net/blobfs/Todaywork.json', 600, 'IsBlock']],
  ['/taipei-speed', ['https://tcgbusfs.blob.core.windows.net/blobtisv/GetVD.xml.gz', 65, '<vd:ExchangeData']],
  ['/taoyuan-sites', ['https://opendata.tycg.gov.tw/api/dataset/eee1cc30-aa46-4420-b099-5cd51fc0f1a4/resource/4cdc358d-dd7b-4087-83c5-46e4f3323036/download', 43200, '<VDList']],
  ['/taoyuan-speed', ['https://opendata.tycg.gov.tw/api/dataset/6449c1a9-f99b-4c66-8498-062e159641d6/resource/c7ea1c3a-05ab-4ddd-b601-07d74f10f5b7/download', 90, '<VDLiveList']],
  ['/taichung-works', ['https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=d5adb71a-00bb-4573-b67e-ffdccfc7cd27', 600, '是否開工']],
  ['/pingtung-permits', ['https://e-road.pthg.gov.tw/openDataService.aspx', 900, '屏東縣道路挖掘施工資訊']],
]);

// 地方施工原檔含聯絡人與電話。僅傳回日期及座標，不快取原始名冊。
function works(path, text) {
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
function incidents(path,text) {
  const west=path==='/changhua',county=west?'彰化縣':'南投縣';
  const plain=text.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').normalize('NFKC');
  const times=[...plain.matchAll(/20\d\d[/-]\d\d[/-]\d\d \d\d:\d\d(?::\d\d)?/g)];
  const rows=[];
  let latest=0;
  for (const [i,m] of times.entries()) {
    const at=Date.parse(m[0].replaceAll('/','-').replace(' ','T')+'+08:00');
    if (!Number.isFinite(at) || at>Date.now()+60000) continue;
    const row=plain.slice(m.index+m[0].length,times[i+1]?.index).trim();
    if (west?!row.startsWith('案類 '):!row.includes('分隊')) continue;
    latest=Math.max(latest,at);
    if (Date.now()-at>=1800000) continue;
    const match=west ? row.match(/案別 車禍 發生地點 (\S+) 派遣分隊 .{1,100}?執行狀況 (?:已出勤|到達現場|已到達|送往醫院)(?: |$)/)
      :row.match(/^緊急救護 車禍 (\S+) [^ ]{1,100} (?:已出動|已到達|到達現場|送往醫院)(?: |$)/);
    if (!match) continue;
    const place=match[1].replace(new RegExp('^'+county),'').match(/^([\u4e00-\u9fff]{2,3}?[市鄉鎮])(.+)$/);
    if (!place) continue;
    const road=place[2].match(/^(?:縣道\d{3}[甲乙丙]?|[彰投]\d{1,3}(?:-\d+)?|[\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?)(?=$|口|線|與|和|及|交|、|[0-9])/);
    if (road) rows.push([Math.floor(at/60000)*60000,county+place[1],road[0]]);
  }
  if (!latest || Date.now()-latest>3600000) throw Error('案件清單過期或格式改變');
  return {latest,rows};
}

async function load(path,feed) {
  const [source,ttl,marker]=feed;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),path==='/pingtung-permits'?28000:12000);
  try {
    const upstream=await fetch(source,{redirect:'manual',signal:controller.signal});
    if (!upstream.ok) throw Error('上游無回應');
    let body;
    if (path==='/taipei-speed') {
      const bytes=new Uint8Array(await upstream.arrayBuffer());
      body=bytes[0]===31 && bytes[1]===139 ?
        await new Response(new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'))).text() :
        new TextDecoder().decode(bytes);
    } else body=await upstream.text();
    if (!body.includes(marker)) throw Error('資料格式不符');
    const dispatch=path==='/changhua' || path==='/nantou';
    if (dispatch) body=JSON.stringify(incidents(path,body));
    const local=path==='/taipei-works' || path==='/taichung-works' || path==='/pingtung-permits';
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
