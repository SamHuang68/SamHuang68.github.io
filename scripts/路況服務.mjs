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
  ['/taipei-speed', ['https://tcgbusfs.blob.core.windows.net/blobtisv/GetVD.xml.gz', 65, '<vd:ExchangeData']],
  ['/taoyuan-sites', ['https://opendata.tycg.gov.tw/api/dataset/eee1cc30-aa46-4420-b099-5cd51fc0f1a4/resource/4cdc358d-dd7b-4087-83c5-46e4f3323036/download', 43200, '<VDList']],
  ['/taoyuan-speed', ['https://opendata.tycg.gov.tw/api/dataset/6449c1a9-f99b-4c66-8498-062e159641d6/resource/c7ea1c3a-05ab-4ddd-b601-07d74f10f5b7/download', 90, '<VDLiveList']],
  ['/taichung-works', ['https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=d5adb71a-00bb-4573-b67e-ffdccfc7cd27', 600, '是否開工']],
  ['/pingtung-permits', ['https://e-road.pthg.gov.tw/openDataService.aspx', 900, '屏東縣道路挖掘施工資訊']],
]);

// 地方施工原檔含聯絡人與電話。僅傳回日期及座標，不快取原始名冊。
function works(path, text) {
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
    const local=path==='/taichung-works' || path==='/pingtung-permits';
    if (local) body=JSON.stringify({rows:works(path,body)});
    const type=local || path==='/events'?'application/json':'application/xml';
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
