// 固定公開資料來源，不接收目的地、座標、查詢字串或任意轉送網址。
const freeway = 'https://tisvcloud.freeway.gov.tw/history/motc20/';
const feeds = new Map([
  ['/speed', [freeway + 'LiveTraffic.xml', 55]],
  ['/sections', [freeway + 'SectionShape.xml', 43200]],
  ['/freeway-events', [freeway + 'LiveEvents.xml', 60]],
  ['/events', ['https://rtr.pbs.gov.tw/NMP103_PbsWS/resources/roadData/opendata', 60]],
]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const feed = feeds.get(url.pathname);
    const headers = {'Access-Control-Allow-Origin':'*', 'X-Content-Type-Options':'nosniff'};
    if (!feed || url.search || request.method !== 'GET') return new Response(null,{status:404,headers});
    const cache = globalThis.caches?.default;
    const hit = await cache?.match(url.href);
    if (hit) return hit;
    const [source, ttl] = feed;
    let failure = 'fetch';
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),12000);
    try {
      const upstream = await fetch(source,{redirect:'manual',signal:controller.signal});
      failure = 'http-' + upstream.status;
      if (!upstream.ok) throw Error();
      failure = 'content';
      const body = await upstream.text();
      const events = url.pathname === '/events';
      const marker = events ? '"result"' : url.pathname === '/freeway-events' ? '<LiveEventList' : '<SectionID>';
      if (!body.includes(marker)) throw Error();
      const result = new Response(body,{headers:{
        ...headers,'Cache-Control':'public, max-age=' + ttl,
        'Content-Type':events ? 'application/json; charset=utf-8' : 'application/xml; charset=utf-8',
      }});
      if (cache) ctx.waitUntil(cache.put(url.href,result.clone()));
      return result;
    } catch (error) {
      const kind = controller.signal.aborted ? 'timeout' : failure==='fetch' ? 'fetch-'+error.name : failure;
      return new Response(kind,{status:502,headers:{...headers,'Cache-Control':'no-store'}});
    } finally {
      clearTimeout(timer);
    }
  }
};
