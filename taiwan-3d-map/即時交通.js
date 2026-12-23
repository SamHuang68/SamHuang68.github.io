// 以公尺比較方向與道路位置。網格只用來縮小搜尋範圍。
const xy = ([lon,lat]) => [lon*101700,lat*111200];
const cell = (x,y) => Math.floor(x/250)*100000 + Math.floor(y/250);
function insert(grid, item, radius) {
  const {x,y,dx,dy} = item;
  for (let a=Math.min(x,x+dx)-radius; a<=Math.max(x,x+dx)+radius+250; a+=250) {
    for (let b=Math.min(y,y+dy)-radius; b<=Math.max(y,y+dy)+radius+250; b+=250) {
      const key=cell(a,b);
      if (!grid.has(key)) grid.set(key,[]);
      grid.get(key).push(item);
    }
  }
}
function gap(a,x,y) {
  const u=x-a.x,v=y-a.y;
  const t=Math.max(0,Math.min(1,(u*a.dx+v*a.dy)/(a.len*a.len)));
  return Math.hypot(u-t*a.dx,v-t*a.dy);
}
function segments(points,visit) {
  let [x,y]=xy(points[0]);
  for (let i=1;i<points.length;i++) {
    const [a,b]=xy(points[i]),dx=a-x,dy=b-y,len=Math.hypot(dx,dy);
    if (len>0.1) visit({x,y,dx,dy,len});
    x=a; y=b;
  }
}
const field = (node,key) => node.querySelector(key)?.textContent || '';
const xml = text => new DOMParser().parseFromString(text,'application/xml');
const fresh = (time,now,minutes) => time<=now+60000 && now-time<minutes*60000;

export function roadGrid(text) {
  const doc=xml(text),grid=new Map();
  for (const node of doc.querySelectorAll('SectionShape')) {
    const id=field(node,'SectionID');
    const line=field(node,'Geometry').match(/^LINESTRING\s*\((.+)\)$/);
    if (!line) continue;
    const points=line[1].split(',').map(p=>p.trim().split(/\s+/).map(Number));
    segments(points,part=>{ if (part.len<5000) insert(grid,{...part,id},40); });
  }
  if (!grid.size) throw Error('無路段位置');
  return {grid,version:field(doc,'LinkVersion')};
}

export function readSpeeds(text,roads,now=Date.now()) {
  const doc=xml(text),time=Date.parse(field(doc,'UpdateTime')),speeds=new Map();
  if (!fresh(time,now,10) || field(doc,'LinkVersion')!==roads.version) throw Error('車速逾時或路網版本不符');
  for (const node of doc.querySelectorAll('LiveTraffic')) {
    const speed=Number(field(node,'TravelSpeed'));
    if (field(node,'TravelSpeed').trim() && speed>=0 && speed<=160 && fresh(Date.parse(field(node,'DataCollectTime')),now,10))
      speeds.set(field(node,'SectionID'),speed);
  }
  if (!speeds.size) throw Error('車速資料不足');
  return {time,speeds};
}

export function readEvents(rows,now=Date.now()) {
  const events=[],seen=new Set();
  let latest=0;
  for (const row of rows) {
    if (!row || typeof row.happentime!=='string') continue;
    const time=Date.parse(row.happendate+'T'+row.happentime.slice(0,8)+'+08:00');
    if (!Number.isFinite(time) || time>now+60000) continue;
    // 更新時間只判斷來源是否持續更新，不延長舊事故或封路的採計期限。
    const updated=Date.parse(String(row.modDttm).slice(0,19).replace(' ','T')+'+08:00');
    if (fresh(updated,now,30)) latest=Math.max(latest,updated);
    if (!fresh(time,now,90)) continue;
    latest=Math.max(latest,time);
    const text=(row.comment||'').replace(/\s/g,'');
    if (/排除|解除|恢復通行|已開放|已撤|已清除|預計施工|將於|預告|演練/.test(text)) continue;
    const closed=/全線封閉|全線雙向封閉|全面封閉|全車道封閉|雙向封閉|道路封閉|禁止通行|道路中斷|雙向不通|封閉全線|封閉所有車道/.test(text)
      && !/單線雙向|開放通行|間歇|機動放行|匝道|入口封閉|出口封閉|時段|每日|夜間/.test(text);
    const kind=closed?'封路':row.roadtype==='事故'?'事故':row.roadtype==='阻塞'?'壅塞':row.roadtype==='道路施工' && !/預計|預告|明日|每日|時段|完工|暫停施工/.test(text)?'施工':null;
    if (!kind || (!closed && !fresh(time,now,45))) continue;
    const [lon,lat]=[+row.x1,+row.y1];
    if (!(lon>118 && lon<123 && lat>21 && lat<27)) continue;
    const direction=row.direction||'';
    const key=[kind,lon.toFixed(5),lat.toFixed(5),direction].join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    const [x,y]=xy([lon,lat]);
    const road=(row.areaNm||'').normalize('NFKC').match(/國道(\d+)號/);
    const town=clean(row.areaNm).replace(/[-－]/g,'');
    const junction=kind==='事故' && /^(臺北市|彰化縣)/.test(town) ?
      clean(text).replace(town,'').replace(town.slice(3),'').match(/^([\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?)(?:與|和|及|交|\/)([\u4e00-\u9fff]{1,7}?(?:大道|路|街)(?:[一二三四五六七八九十\d]+段)?)(?:路口|口|,|。|$)/) : null;
    events.push({x,y,kind,direction,source:kind==='事故'?'警廣通報點':null,junction:junction?.slice(1),district:road?null:town,ref:road?.[1],number:road?null:routeNumber(row.areaNm)||routeNumber(row.road),time});
  }
  if (!fresh(latest,now,30)) throw Error('警廣資料逾時');
  return {events,latest};
}

// 高公局發布的是現行事件清單。EventStep 是續報序號，不能當作解除旗標。
export function readFreeway(text,now=Date.now()) {
  const doc=xml(text),time=Date.parse(field(doc,'UpdateTime'));
  const list=doc.querySelector('LiveEventList > LiveEvents');
  if (!list || field(doc,'AuthorityCode')!=='NFB' || !fresh(time,now,10))
    throw Error('國道事件資料逾時或格式不符');
  const reports=new Map();
  for (const node of list.querySelectorAll('LiveEvent')) {
    const id=field(node,'EventID'),step=Number(field(node,'EventStep'));
    if (id && !(reports.get(id)?.step>=step)) reports.set(id,{node,step});
  }
  const events=[];
  for (const [eventId,{node,step}] of reports) {
    const start=Date.parse(field(node,'EffectiveTime'));
    const end=field(node,'EndTime') || field(node,'ExpireTime');
    if (!(start<=now) || (end && !(Date.parse(end)>now))) continue;
    const description=field(node,'Description');
    if (/已解除|已排除|恢復通行|已開放|演練|預告/.test(description)) continue;
    const road=field(node,'FreeExpressHighway Road').normalize('NFKC').match(/^國道([一二三四五六七八九十]|\d+)號$/);
    const point=field(node,'Positions').match(/^POINT\s*\(([\d.]+)\s+([\d.]+)\)$/i);
    if (!road || !point || !(point[1]>118 && point[1]<123 && point[2]>21 && point[2]<27)) continue;
    const ref=String(Number(road[1]) || '〇一二三四五六七八九十'.indexOf(road[1]));
    const regulation=field(node,'Impact Regulation');
    const both=['3','7'].includes(regulation) || field(node,'Impact BlockWay')==='2';
    const direction=both?'雙向':field(node,'FreeExpressHighway Direction');
    if (!/北|南|東|西|雙向/.test(direction)) continue;
    const ramp=field(node,'Ramp EntryExit') || (field(node,'LocationType')==='2' || /匝道|交流道入口|交流道出口/.test(description)?'匝道':'');
    const closed=(field(node,'Impact Severity')==='2' || ['1','3','7'].includes(regulation))
      && !/單線放行/.test(description) && (ramp || !/出入口/.test(description));
    const type=field(node,'EventType');
    const kind=closed?'封路':type==='1'?'事故':type==='3'?'壅塞':type==='2' && field(node,'Impact Severity')==='1'?'施工':null;
    if (!kind) continue;
    const [x,y]=xy([point[1],point[2]]);
    events.push({x,y,kind,direction,ref,time:start,freeway:true,eventId,step,ramp,source:kind==='事故'?'高公局通報點':null});
  }
  return {freewayTime:time,events};
}

// 地方來源保留各自的代碼與觀測時間，只有沿途實際匹配的路段才算涵蓋。
const twTime=s=>Date.parse(String(s).trim().replaceAll('/','-').replace(' ','T')
  .replace(/\.(\d{3})\d+/ ,'.$1').replace(/(\dT\d\d:\d\d:\d\d(?:\.\d+)?)$/,'$1+08:00'));
const validPoint=(lon,lat)=>lon>118 && lon<123 && lat>21 && lat<27;
const routeNumber=value=>String(value||'').normalize('NFKC').match(/(?:^|[台臺]|縣道|市道)(\d{1,3}(?:[甲乙丙丁戊己庚辛]|臨\d+)?)(?!\d)/)?.[1];
const namesMatch=(a,b)=>a && b && (a===b || a.replace(/[一二三四五六七八九十\d]+段$/,'')===b.replace(/[一二三四五六七八九十\d]+段$/,''));
export function read1968(data,now=Date.now()) {
  const events=[],ramps=new Set();
  for (const row of data.rows) {
    const eventId=row.incidentid,step=Number(row.event_step),time=twTime(row.effectiveTime);
    const ref=row.freewayid,lon=+row.longitude,lat=+row.latitude;
    if (!eventId || !(step>=0) || !(time<=now) || !validPoint(lon,lat) || !/^\d{1,2}$/.test(ref)) continue;
    const end=row.endTime || row.expireTime;
    if (end && !(twTime(end)>now)) continue;
    const note=[row.inc_name,row.event_type,row.inc_type_name,row.blocked_lanes].join(' ');
    if (/解除|已排除|預告|演練|恢復通行|開放路肩|已開放/.test(note)) continue;
    const ramp=/匝道/.test(row.location_type)?row.entry_exit||'匝道':'';
    if (!ramp && row.location_type!=='道路主線') continue;
    const direction=['3','7'].includes(row.regulation)||row.block_way==='2'?'雙向':row.web_list?.match(/[東西南北]向|雙向/)?.[0];
    if (!direction) continue;
    const closed=(row.severity==='2'||['1','3','7'].includes(row.regulation)) && !/單線放行/.test(note);
    const kind=closed?'封路':/事故|追撞|翻覆|車禍/.test(note)?'事故':/壅塞|回堵|塞車/.test(note)?'壅塞':
      /施工/.test(note) && row.severity==='1'?'施工':null;
    if (!kind) continue;
    const [x,y]=xy([lon,lat]);
    events.push({x,y,kind,direction,ref,time,freeway:true,eventId,step,ramp,source:'高速公路1968'});
    if (ramp && closed) ramps.add(row.web_list+' '+(row.section_name||'').split(' - ')[0]+ramp+'封閉');
  }
  const unique=mergeFreeway(events);
  return {events:unique,count:unique.length,partial:data.partial,
    info:['與高公局事件檔按編號合併，匝道管制不排除主線',...ramps].join('、')};
}

export function mergeFreeway(events) {
  const found=new Map();
  for (const e of events) {
    const old=found.get(e.eventId);
    if (!old || e.step>old.step || (e.step===old.step && e.ramp && !old.ramp))
      found.set(e.eventId,e);
  }
  return [...found.values()];
}

function sourceTime(time,now=Date.now()) {
  if (!fresh(time,now,10)) throw Error('無近期觀測');
  return time;
}

// 公路局的路網版本可能先於車速檔更新。以同版線形與路名建立索引，
// 僅採用唯一代碼、獨立實測資料及旅行時間與路長相符的路段。
export function provincialGrid(shapeText,infoText) {
  const info=xml(infoText),shape=xml(shapeText),numbers=new Map(),lengths=new Map(),grid=new Map();
  const version=field(shape,'LinkVersion');
  if (!version || version!==field(info,'LinkVersion') || field(shape,'AuthorityCode')!=='THB' || field(info,'AuthorityCode')!=='THB')
    throw Error('省道路網版本不一致');
  for (const node of info.querySelectorAll('Section')) {
    const id=field(node,'SectionID');
    numbers.set(id,numbers.has(id)?null:routeNumber(field(node,'RoadName')));
  }
  for (const node of shape.querySelectorAll('SectionShape')) {
    const id=field(node,'SectionID'),number=numbers.get(id);
    const line=field(node,'Geometry').match(/^LINESTRING\s*\((.+)\)$/);
    if (!line || !number) continue;
    if (lengths.has(id)) { lengths.set(id,0); continue; }
    let length=0;
    const points=line[1].split(',').map(p=>p.trim().split(/\s+/).map(Number));
    if (!points.every(([x,y])=>validPoint(x,y))) continue;
    segments(points,p=>{
      if (p.len>5000) return;
      length+=p.len;
      insert(grid,{...p,id:'省'+id,number},30);
    });
    lengths.set(id,length);
  }
  if (!grid.size) throw Error('省道路網無效');
  return {grid,lengths,version};
}

export function provincialFlow(text,roads,now=Date.now()) {
  const doc=xml(text),speeds=new Map();
  const time=sourceTime(twTime(field(doc,'UpdateTime')),now);
  if (field(doc,'AuthorityCode')!=='THB') throw Error('省道來源不符');
  const sameVersion=field(doc,'LinkVersion')===roads.version;
  for (const node of doc.querySelectorAll('LiveTraffic')) {
    const id=field(node,'SectionID'),len=roads.lengths.get(id);
    const v=field(node,'TravelSpeed').trim(),seconds=Number(field(node,'TravelTime'));
    if (!len || !v || !(+v>=0 && +v<=160) || !fresh(twTime(field(node,'DataCollectTime')),now,10)) continue;
    if (!['HasVD','HasAVI','HasETAG','HasGVP','HasCVP'].some(k=>field(node,k)==='1')) continue;
    if (!sameVersion && (!(seconds>0 && +v>0) || Math.abs(len-seconds*v/3.6)>Math.max(25,len*0.2))) continue;
    speeds.set('省'+id,+v);
  }
  if (!speeds.size) throw Error('省道無相符車速');
  return {time,speeds,grid:roads.grid};
}

export function taipeiFlow(text,now=Date.now()) {
  const doc=xml(text),speeds=new Map(),grid=new Map();
  const get=(node,key)=>node.getElementsByTagNameNS('*',key)[0]?.textContent.trim() || '';
  const time=sourceTime(twTime(get(doc,'ExchangeTime')),now);
  for (const row of doc.getElementsByTagNameNS('*','SectionData')) {
    const id='北'+get(row,'SectionId'),name=get(row,'SectionName').split(/\s/)[0];
    const speed=get(row,'AvgSpd');
    const points=['Start','End'].map(end=>['X','Y'].map(axis=>+get(row,end+'Wgs'+axis)));
    if (!name || !speed || !(+speed>=0 && +speed<=130 && +get(row,'TotalVol')>0) ||
        !points.every(([x,y])=>validPoint(x,y))) continue;
    segments(points,p=>{
      if (p.len>2500) return;
      insert(grid,{...p,id,name},25);
      speeds.set(id,+speed);
    });
  }
  if (!speeds.size) throw Error('臺北無近期車速');
  return {time,grid,speeds};
}

// 公路局測站和路段速率分開發布。以裝置、基礎路段及實際車向配對，只補路段缺測的部分。
export function thbSites(text,freeway=false) {
  const doc=xml(text),sites=new Map();
  if (field(doc,'AuthorityCode')!==(freeway?'NFB':'THB')) throw Error('測站來源不符');
  for (const row of doc.querySelectorAll('VD')) {
    const lon=+field(row,'PositionLon'),lat=+field(row,'PositionLat');
    const road=field(row,'RoadName');
    const number=freeway?road.match(/^國道(\d+)號$/)?.[1]:routeNumber(road);
    if (!validPoint(lon,lat) || !number) continue;
    if (freeway ? !/^VD-N\d+-[NSEW]-[\d.]+-M-/.test(field(row,'VDID')) :
        !['1','3'].includes(field(row,'RoadClass'))) continue;
    const [x,y]=xy([lon,lat]);
    for (const link of row.querySelectorAll('DetectionLink')) {
      const bearing=['N','NE','E','SE','S','SW','W','NW'].indexOf(field(link,'Bearing'));
      const id=field(row,'VDID')+'/'+field(link,'LinkID');
      if (bearing<0 || id.startsWith('/') || id.endsWith('/')) continue;
      const dx=80*Math.sin(bearing*Math.PI/4),dy=80*Math.cos(bearing*Math.PI/4);
      sites.set(id,sites.has(id)?null:{number,bearing,x:x-dx/2,y:y-dy/2,dx,dy,len:80,id:(freeway?'高':'測')+id});
    }
  }
  if (!sites.size) throw Error('公路局測站無位置');
  return sites;
}

export function thbFlow(text,sites,now=Date.now(),freeway=false) {
  const doc=xml(text),grid=new Map(),speeds=new Map(),locations=new Set();
  if (field(doc,'AuthorityCode')!==(freeway?'NFB':'THB')) throw Error('測速來源不符');
  const time=sourceTime(twTime(field(doc,'UpdateTime')),now);
  for (const row of doc.querySelectorAll('VDLive')) {
    if (field(row,'Status')!=='0' || !fresh(twTime(field(row,'DataCollectTime')),now,6)) continue;
    const device=field(row,'VDID');
    for (const link of row.querySelectorAll('LinkFlow')) {
      const site=sites.get(device+'/'+field(link,'LinkID'));
      if (!site) continue;
      let total=0,count=0;
      for (const lane of link.querySelectorAll('Lane')) {
        const speed=field(lane,'Speed').trim();
        if (!speed || !(+speed>=0 && +speed<=150)) continue;
        for (const v of lane.querySelectorAll('Vehicle Volume')) {
          const volume=Number(v.textContent);
          if (volume>0 && volume<500) {total+=volume*speed; count+=volume;}
        }
      }
      if (!count) continue;
      locations.add(site);
      insert(grid,site,25);
      speeds.set(site.id,Math.round(total/count*10)/10);
    }
  }
  if (!speeds.size) throw Error('沒有相符的近期測速');
  return {grid,speeds,time,backup:true,locations,freeway};
}

function detectorSites(text) {
  const sites=new Map();
  for (const row of xml(text).querySelectorAll('VD')) {
    const lon=+field(row,'PositionLon'),lat=+field(row,'PositionLat');
    const type=field(row,'RoadClass'),name=field(row,'RoadName');
    if (!validPoint(lon,lat) || !['4','6'].includes(type) || !name) continue;
    sites.set(field(row,'VDID'),{lon,lat,type,name});
  }
  if (!sites.size) throw Error('桃園測站位置不足');
  return sites;
}

export function taoyuanFlow(text,sites,now=Date.now()) {
  const grid=new Map(),speeds=new Map(),groups=new Map();
  let time=0,county=0;
  for (const row of xml(text).querySelectorAll('VDLive')) {
    const device=field(row,'VDID'),link=field(row,'LinkID'),site=sites.get(device);
    if (!site || link.length!==14 || link[0]!==site.type || field(row,'Status')!=='0') continue;
    const t=twTime(field(row,'DataCollectTime')),v=field(row,'LaneSpeed').trim(),volume=Number(field(row,'Volume'));
    if (!fresh(t,now,10) || !v || !(+v>=0 && +v<=130 && volume>0)) continue;
    // 第八碼為方向。市區道路使用八方位。公路順逆樁須核對路線，不能直接當北向。
    const id='桃'+device+'-'+link;
    let dir=Number(link[7]);
    if (site.type==='4') {
      if (site.name!=='105' || ![0,1].includes(dir)) continue;
      dir=dir===0?4:0; // 105 線由八里往龜山，龜山測站逆樁往北。
    }
    if (!(dir>=0 && dir<=7)) continue;
    const group=groups.get(id);
    if (!group || group.t<t) groups.set(id,{t,site,dir,total:0,count:0});
    const g=groups.get(id);
    if (g.t!==t) continue;
    g.total+=volume*v;
    g.count+=volume;
    time=Math.max(t,time);
  }
  for (const [id,{site,dir,total,count}] of groups) {
    const [x,y]=xy([site.lon,site.lat]),angle=dir*Math.PI/4;
    const dx=80*Math.sin(angle),dy=80*Math.cos(angle);
    const road=site.type==='4'?{number:site.name}:{name:site.name};
    if (site.type==='4') county++;
    insert(grid,{id,...road,x:x-dx/2,y:y-dy/2,dx,dy,len:80},25);
    speeds.set(id,Math.round(total/count*10)/10);
  }
  if (!speeds.size) throw Error('桃園無近期車速');
  return {time,grid,speeds,county};
}

// 省道管制表包含長期、分時及例外通行。只在可辨識的封閉時段排除道路。
function controlKind(text,now) {
  const rule=text.normalize('NFKC').replace(/\s/g,'');
  if (/已解除管制|已恢復正常通行|解除封閉管制/.test(rule)) return null;
  const date=new Date(now+28800000),minutes=date.getUTCHours()*60+date.getUTCMinutes();
  if (/每週二、(?:週)?三、(?:週)?四[^。]*不開放/.test(rule) && [2,3,4].includes(date.getUTCDay())) return '封路';
  const period=rule.match(/(?:每日|夜間|下午)(\d{1,2})時(?:(\d{1,2})分)?至(?:隔日|翌日|次日)?(?:上午)?(\d{1,2})時(?:(\d{1,2})分)?[^。]{0,40}(?:封閉|封路)/);
  if (period) {
    const start=Number(period[1])*60+Number(period[2]||0),end=Number(period[3])*60+Number(period[4]||0);
    if (start>1440 || end>1440 || start===end) return '分時管制';
    return (start>end ? minutes>=start || minutes<end : minutes>=start && minutes<end) ? '封路':'分時管制';
  }
  if (/全線封閉|雙向阻斷|禁止通行|雙向封閉/.test(rule) && !/開放|放行|時段|時至|預計|如遇|每日|每週/.test(rule)) return '封路';
  return '分時管制';
}

export function readControls(text,now=Date.now()) {
  const doc=xml(text),grid=new Map();
  if (!doc.querySelector('kml Document') || doc.querySelector('parsererror')) throw Error('管制清單無效');
  let count=0;
  for (const row of doc.querySelectorAll('Placemark')) {
    const get=key=>field(row,'SimpleData[name="'+key+'"]');
    const number=routeNumber(get('ROUTE')),start=twTime(get('CONTROL_TIME')),end=twTime(get('RELEASE_TIME'));
    if (!number || !(start<=now && now<end)) continue;
    const kind=controlKind(get('IMPLEMENT') || get('STATUS'),now);
    if (!kind) continue;
    const event={kind,number,source:'公路局'};
    for (const line of row.querySelectorAll('LineString coordinates')) {
      const points=[];
      for (const value of line.textContent.trim().split(/\s+/)) {
        const [x,y]=value.split(',').map(Number);
        if (!validPoint(x,y)) continue;
        const last=points.at(-1);
        if (!last || Math.hypot((x-last[0])*101700,(y-last[1])*111200)>12) points.push([x,y]);
      }
      if (points.length>1) count++;
      segments(points,p=>{if (p.len<1000) insert(grid,{...p,event},28);});
    }
  }
  return {grid,count};
}

// 屏東施工許可使用 TWD97 二度分帶（中央經線 121 度）。僅做鄰近提示。
function permitPosition(x,y) {
  const a=6378137,e=0.0066943800229,k=0.9999;
  const mu=y/k/(a*(1-e/4-3*e**2/64-5*e**3/256));
  const n=(1-Math.sqrt(1-e))/(1+Math.sqrt(1-e));
  const f=mu+(1.5*n-27*n**3/32)*Math.sin(2*mu)+21*n**2/16*Math.sin(4*mu)+151*n**3/96*Math.sin(6*mu);
  const t=Math.tan(f)**2,c=e/(1-e)*Math.cos(f)**2,d=(x-250000)*Math.sqrt(1-e*Math.sin(f)**2)/(k*a);
  const lon=(d-(1+2*t+c)*d**3/6)/Math.cos(f);
  const lat=f-Math.tan(f)*(1+c)*(d**2/2-(5+3*t+10*c-4*c*c-9*e/(1-e))*d**4/24);
  return [121+lon*180/Math.PI,lat*180/Math.PI];
}

export function readWorks(data,permit,now=Date.now()) {
  const day=Number(new Date(now+28800000).toISOString().slice(0,10).replaceAll('-',''))-19110000;
  const events=[];
  for (const [start,end,x,y] of data.rows) {
    if (!(Number(start)>0 && Number(start)<=day && day<=Number(end))) continue;
    const [lon,lat]=permit?permitPosition(x,y):[x,y];
    if (!validPoint(lon,lat)) continue;
    const [east,north]=xy([lon,lat]);
    events.push({x:east,y:north,kind:permit?'附近施工許可':'施工',source:permit?'屏東縣':'臺中市',work:true});
  }
  return {events,count:events.length};
}

// 公路局虛擬資訊板可能發布預告或宣導，檔案更新也不代表個別訊息仍新鮮。
function workWindow(note,now) {
  const m=note.match(/自(\d{3})年(\d{1,2})月(\d{1,2})日(?:當日)?(\d{1,2})時(?:(\d\d?)分)?起至(?:(?:(?:(\d{3})年)?(\d\d?)月)?(\d\d?)日)?(\d\d?)時(?:(\d\d?)分)?止/);
  if (!m || /每[日週周]|例假|間歇|夜間|暫停|視天候|另行公告|已完工|(?:起至.*?止).*?起至/.test(note)) return false;
  const date=(y,mo,d,h,min=0)=>{
    const t=Date.UTC(1911+Number(y),mo-1,+d,+h,+min);
    const day=new Date(t);
    if (day.getUTCMonth()!==mo-1 || day.getUTCDate()!==+d || +h>23 || +min>59) return NaN;
    return t-28800000;
  };
  const start=date(...m.slice(1,6)),end=date(m[6]||m[1],m[7]||m[2],m[8]||m[3],m[9],m[10]);
  return start<=now && now<end;
}

export function readNews(text,now=Date.now()) {
  const doc=xml(text),events=[];
  if (doc.documentElement.localName!=='VCMSList' || field(doc,'AuthorityCode')!=='THB') throw Error('公路訊息格式不符');
  const fetched=sourceTime(twTime(field(doc,'UpdateTime')),now);
  for (const node of doc.querySelectorAll('VCMS')) {
    if (!['1','5'].includes(field(node,'VCMSCategory'))) continue;
    const time=twTime(field(node,'PublishTime'));
    if (!Number.isFinite(time) || time>now) continue;
    const title=field(node,'Title').normalize('NFKC').replace(/\s/g,'');
    const note=title+'。'+field(node,'Description').normalize('NFKC').replace(/\s/g,'');
    const road=title.match(/^[台臺](\d{1,3}[甲乙丙丁戊己庚辛]?)(?!\d)/);
    if (!road || /警廣|警察廣播|預計|預告|將於|預防|演練|明日|恢復|解除|已開放|排除|易壅塞|避免|可能|宣導|每日|每週|時段|夜間|放行|匝道|出口|入口|改道演習/.test(note)) continue;
    const direction=title.match(/雙向|[東西南北][向上下行]/)?.[0];
    const scheduled=/月\d+日|\d時|\d:\d/.test(note);
    const active=scheduled && /施工|工程/.test(note) && workWindow(note,now);
    if (!direction || (scheduled && !active)) continue;
    const closed=/全線封閉|全車道封閉|封閉全車道|雙向封閉|雙向中斷|雙向阻斷|全面封閉/.test(active?note:title)
      && !/單線|交管|管制通行|機動|開放|間歇|部分|除外|慢車道|側車道|視情況/.test(note);
    const kind=closed?'封路':active?'施工':/事故|車禍|追撞|翻覆/.test(title)?'事故':
      /壅塞|回堵|車多|塞車|車流擁擠/.test(title)?'壅塞':/施工中|正在施工|進行.{1,30}工程/.test(title)?'施工':null;
    if (!kind || (!active && !fresh(time,now,closed?90:45))) continue;
    const lon=+field(node,'PositionLon'),lat=+field(node,'PositionLat');
    if (!validPoint(lon,lat)) continue;
    const [x,y]=xy([lon,lat]);
    events.push({x,y,number:road[1],direction,kind,time,source:'公路局通報',notice:scheduled?note:null,strict:true,work:kind==='施工'});
  }
  return {fetched,events,count:new Set(events.map(e=>e.notice||e)).size};
}

// 鄉鎮界含多個區塊。路名或完整編號及行政區都吻合才提示，不推測事故座標。
function inTown(rings,x,y) {
  let inside=false;
  for (const ring of rings) {
    for (let i=1;i<ring.length;i++) {
      const [a,b]=ring[i-1],[c,d]=ring[i];
      if ((b>y)!==(d>y) && x<a+(c-a)*(y-b)/(d-b)) inside=!inside;
    }
  }
  return inside;
}

export function dispatchEvents(data,towns,now=Date.now(),source='') {
  if (!fresh(data.latest,now,60)) throw Error('消防清單過期');
  const events=[];
  for (const [time,town,road,cross] of data.rows) {
    if (!fresh(time,now,30) || !towns[town] || !road) continue;
    events.push({kind:'同區同路事故',time,town,road,junction:cross?[road,cross]:null,rings:towns[town],source:source||town.slice(0,3)+'消防局'});
  }
  return {events,count:events.length};
}

const boundaries=()=>import('./全臺鄉鎮界.js?v=2.38.0').then(m=>m.default);
const clean=value=>String(value||'').normalize('NFKC').replace(/\s/g,'').replaceAll('台','臺').replace(/[－–—]/g,'-');
const roadCode=value=>clean(value).replace(/^(?:縣道|鄉道|區道|市道)/,'').replace(/(?:縣道|市道|線)$/,'');
function streetMatch(road,name) {
  const normalize=value=>clean(value).replace(/([1-9])段$/,(_,n)=>'一二三四五六七八九'[n-1]+'段');
  const a=normalize(road),b=normalize(name);
  return a===b || (/[路街道]$/.test(a) && b.replace(/[一二三四五六七八九十]+段$/,'')===a);
}

// 兩條道路及行政區均須吻合。路口推定位置不得覆蓋相距甚遠的原始通報點。
export function resolveJunctions(events,crossings) {
  for (const e of events) {
    const town=e.town||e.district,rings=e.rings||e.area;
    if (!e.junction || !rings) continue;
    const point=crossings[[town,...e.junction.map(clean).sort()].join('/')];
    if (!point || !inTown(rings,...point)) continue;
    const [x,y]=xy(point);
    if (e.town) {
      e.locationTown=e.town;
      e.town=null;
      e.kind='路口事故通報';
    } else {
      // 保留警廣原始通報座標。路口若吻合，額外限制比對道路，避免鄰路誤判。
      if (Math.hypot(e.x-x,e.y-y)<=25) e.located=true;
      continue;
    }
    Object.assign(e,{x,y,located:true,source:e.source+'（路口推定）'});
  }
}

function sameRoad(e,p) {
  if (p.highway) return false;
  const number=roadCode(e.road);
  if (!streetMatch(e.road,p.name) && !p.code?.split(';').includes(number) && roadCode(p.name)!==number) return false;
  return inTown(e.rings,(p.x+p.dx/2)/101700,(p.y+p.dy/2)/111200);
}

export function taipeiWorks(data,now=Date.now(),ntpc=false) {
  const d=new Date(now+28800000),minutes=d.getUTCHours()*60+d.getUTCMinutes();
  const day=Number(d.toISOString().slice(0,10).replaceAll('-',''))-19110000;
  const events=[];
  for (const [start,end,a,b,street,from,to] of data.rows) {
    if (!(+start>0 && +start<=day && day<=+end && street && from>=0 && from<=minutes && minutes<to && to<=1440)) continue;
    const [lon,lat]=permitPosition(a,b);
    if (ntpc ? !(lon>121.25 && lon<122.02 && lat>24.65 && lat<25.32) : !(lon>121.4 && lon<121.7 && lat>24.9 && lat<25.25)) continue;
    const [x,y]=xy([lon,lat]);
    events.push({x,y,kind:'施工',work:true,street,exact:ntpc,source:ntpc?'新北報到施工':'臺北施工時段'});
  }
  return {events,count:events.length};
}

const cityRoads=()=>import('./市區路網.js?v=2.38.0');
export function cityFlow(rows,streets,now=Date.now()) {
  const speeds=new Map(),grid=new Map();
  let time=0;
  for (const row of rows) {
    const key=String(row.routeid).match(/^66000([a-zA-Z0-9_-]+)$/)?.[1];
    const way=key && streets[key],at=twTime(row.datacollecttime),speed=String(row.value??'').trim();
    if (!Array.isArray(way) || !fresh(at,now,10) || !speed || !(+speed>0 && +speed<=130)) continue;
    const [name,lon,lat,toLon,toLat]=way,id='中'+key;
    segments([[lon,lat],[toLon,toLat]],p=>{
      if (p.len>1200 || p.len<5) return;
      insert(grid,{...p,id,name,city:true},20);
      speeds.set(id,+speed);
      time=Math.max(time,at);
    });
  }
  if (!speeds.size) throw Error('臺中暫無匹配的近期市區車速');
  return {grid,speeds,time};
}

export function regionalWorks(key,data,towns,now=Date.now()) {
  const events=[],details=new Set();
  for (const row of data.rows) {
    if (key==='keelung-works') {
      const [a,b,town]=row,[lon,lat]=permitPosition(a,b);
      if (!towns[town] || !validPoint(lon,lat) || !inTown(towns[town],lon,lat)) continue;
      const [x,y]=xy([lon,lat]);
      events.push({x,y,work:true,kind:'施工',source:'基隆施作中'});
      details.add(town.slice(3));
      continue;
    }
    const [town,road]=row,rings=towns[town];
    if (!rings) continue;
    const source=town.slice(0,3),common={source,town,rings,road,regional:true};
    if (key==='yilan-works') {
      const roads=row.slice(1);
      for (const name of roads) events.push({...common,road:name,kind:'同路施工',notice:town+roads.join('至'),risk:120});
      details.add(town.slice(3)+' '+roads.join('至'));
    } else if (key==='kinmen-notices') {
      // 公告只封部分路段。未取得封閉區間的道路幾何時不阻斷整條路。
      details.add(town.slice(3)+road+' '+row[3]+' 局部封閉至 '+String(row[2]).replace(/^(\d{3})(\d\d)(\d\d)$/,'$1/$2/$3'));
      events.push({...common,kind:'局部封路公告',risk:180});
    } else {
      details.add(town.slice(3)+(road||'')+(row[2]?' 施工通報':' 施工許可'));
      if (road) events.push({...common,kind:row[2]?'同路施工':'同路施工許可',risk:row[2]?120:0});
    }
  }
  let count=data.rows.length;
  if (key==='keelung-works') {
    count=events.length;
    if (data.archived) details.add('即時查詢失聯，請確認現場管制');
    else if (data.worksAvailable===false) details.add('施作清單失聯，僅有公告');
    const date=new Date(now+28800000),hour=date.getUTCHours();
    const day=+date.toISOString().slice(0,10).replaceAll('-','')-19110000;
    for (const [road,part,first,last,start,end] of data.notices||[]) {
      if (day<first || day>last) continue;
      const active=start<end?hour>=start && hour<end:hour>=start && day<last || hour<end && day>first;
      count++;
      details.add(road+(part?'（'+part+'）':'')+' 每日'+start+'時至'+(start>end?'翌日':'')+end+'時'+(active?' 占用車道':' 時段外'));
      if (!active || data.archived) continue;
      for (const [town,rings] of Object.entries(towns)) if (town.startsWith('基隆市')) {
        events.push({source:'基隆市府',town,rings,road,regional:true,kind:'部分車道管制',
          notice:'基隆市'+road,risk:120});
      }
    }
  }
  return {events,count,
    info:[...details].slice(0,5).join('、'),partial:data.partial};
}

function localSample(local,number,name,p,x,y) {
  let nearest=25,id,restriction;
  const key=cell(x,y);
  for (const flow of local.flows) {
    if (flow.freeway || (flow.backup && id)) continue;
    for (const q of flow.grid.get(key)||[]) {
      if (!flow.speeds.has(q.id) || (q.number ? q.number!==number : q.city ? !streetMatch(q.name,name) : !namesMatch(q.name,name))) continue;
      if (p.dx*q.dx+p.dy*q.dy<0.8*p.len*q.len) continue;
      const distance=gap(q,x,y);
      if (distance<nearest && (!q.city || distance<20)) { nearest=distance; id=q.id; }
    }
  }
  if (number) for (const q of local.controls?.get(key)||[]) {
    if (q.event.number!==number || Math.abs(p.dx*q.dx+p.dy*q.dy)<0.72*p.len*q.len || gap(q,x,y)>28) continue;
    restriction=q.event;
    if (restriction.kind==='封路') break;
  }
  return {id,restriction};
}


function aligns(dir,dx,dy) {
  if (/雙向|雙線|雙邊/.test(dir)) return true;
  if (/北/.test(dir)) return dy>0;
  if (/南/.test(dir)) return dy<0;
  if (/東/.test(dir)) return dx>0;
  if (/西/.test(dir)) return dx<0;
  return true;
}

// 路線幾何只比對一次。更新車速時重用分段長度與基準秒數。
export function prepare(route,grid,local) {
  const restrictions=new Set();
  const sections=new Map(),parts=[],bands=[],names=new Map();
  for (const step of route.legs[0].steps) {
    const ramp=({'on ramp':'入口','off ramp':'出口'})[step.maneuver?.type] || (/匝道/.test(step.name)?'匝道':'');
    const highway=/高速公路|國道|五股楊梅高架|汐止五股高架/.test(step.name);
    const ref=highway ? step.ref?.match(/\d+/)?.[0] : null;
    const number=highway?null:routeNumber(step.ref)||routeNumber(step.name);
    const name=step.name || step.ref || '未命名路段';
    if (step.name || step.ref) names.set(name,(names.get(name)||0)+step.distance);
    const code=clean(step.ref).split(';').map(roadCode).join(';');
    segments(step.geometry.coordinates,p=>{
      parts.push({...p,ref,highway,number,name,code,ramp});
      const at=t=>[(p.x+p.dx*t)/101700,(p.y+p.dy*t)/111200];
      if ((!highway && !local) || !step.distance) {
        bands.push({name,len:p.len,a:at(0),b:at(1)});
        return;
      }
      const count=Math.ceil(p.len/60);
      for (let j=0;j<count;j++) {
        const x=p.x+p.dx*(j+0.5)/count,y=p.y+p.dy*(j+0.5)/count;
        let nearest=40,id;
        if (!highway) {
          const sample=localSample(local,number,name,p,x,y);
          if (sample.restriction) restrictions.add(sample.restriction);
          id=sample.id;
        } else for (const q of grid.get(cell(x,y)) || []) {
          if (p.dx*q.dx+p.dy*q.dy<0.80*p.len*q.len) continue;
          const d=gap(q,x,y);
          if (d<nearest) { nearest=d; id=q.id; }
        }
        if (highway && !id && ref && local?.motorway) {
          for (const q of local.motorway.grid.get(cell(x,y))||[]) {
            if (ref!==q.number || p.dx*q.dx+p.dy*q.dy<0.85*p.len*q.len) continue;
            const d=gap(q,x,y);
            if (d<Math.min(20,nearest)) {nearest=d;id=q.id;}
          }
        }
        if (!id && !highway && local?.device) {
          const q=local.device;
          if (p.dx*q.dx+p.dy*q.dy>0.94*p.len*q.len && gap(q,x,y)<10) id=q.id;
        }
        bands.push({name,id,len:p.len/count,a:at(j/count),b:at((j+1)/count)});
        if (!id) continue;
        const s=sections.get(id)||{length:0,seconds:0};
        const length=p.len/count;
        s.length+=length;
        s.seconds+=step.duration*length/step.distance;
        sections.set(id,s);
      }
    });
  }
  const name=[...names].sort((a,b)=>b[1]-a[1])[0]?.[0] || '未命名路段';
  return {sections,parts,bands,name,restrictions,base:route.duration,distance:route.distance,geometry:route.geometry};
}

export function score(route,speeds,events) {
  let delay=0,covered=0;
  for (const [id,s] of route.sections) {
    const speed=speeds.get(id);
    if (speed==null) continue;
    covered+=s.length;
    delay+=Math.max(0,3.6*s.length/Math.max(1,speed)-s.seconds);
  }
  const matches=events.filter(e=>route.parts.some(p=>{
    if (e.ramp && (!p.ramp || e.ramp!=='匝道' && e.ramp!==p.ramp)) return false;
    if (e.freeway && !e.ramp && p.ramp) return false;
    if (e.town) return sameRoad(e,p);
    if (e.located && !e.junction.some(street=>streetMatch(street,p.name))) return false;
    if (e.strict && (e.number!==p.number || /^(?:彰|投|縣道|鄉道|市道)/.test(p.code))) return false;
    if (e.street && !(e.exact?streetMatch(e.street,p.name):namesMatch(e.street,p.name))) return false;
    if (Math.abs(e.x-p.x)>p.len+50 || Math.abs(e.y-p.y)>p.len+50) return false;
    if (e.area && !inTown(e.area,(p.x+p.dx/2)/101700,(p.y+p.dy/2)/111200) &&
        !inTown(e.area,e.x/101700,e.y/111200)) return false;
    if (e.ref ? e.ref!==p.ref : p.highway) return false;
    if (e.number && p.number && e.number!==p.number) return false;
    return aligns(e.direction,p.dx,p.dy) && gap(p,e.x,e.y)<(e.ref?48:e.work?16:25);
  }));
  const hits=[...route.restrictions||[]];
  for (const e of matches) {
    if (e.located && e.locationTown && hits.some(h=>h.kind==='事故' && Math.hypot(e.x-h.x,e.y-h.y)<70)) continue;
    if (e.notice && hits.some(h=>h.notice===e.notice)) continue;
    if (e.regional && hits.some(h=>h.regional && h.town===e.town && h.road===e.road && h.kind===e.kind)) continue;
    if (e.town && !e.regional && hits.some(h=>!h.regional && h.town===e.town && h.road===e.road ||
        h.kind==='事故' && route.parts.some(p=>gap(p,h.x,h.y)<25 && sameRoad(e,p)))) continue;
    if (hits.some(other=>other.kind===e.kind && other.ref===e.ref &&
      Math.hypot(e.x-other.x,e.y-other.y)<(e.ref?150:e.work||other.work?90:25))) continue;
    hits.push(e);
  }
  const blocked=hits.some(e=>e.kind==='封路');
  const risk=hits.reduce((s,e)=>s+(e.kind==='事故'?600:e.locationTown?120:e.kind==='壅塞'?300:e.kind==='施工'?180:e.regional?e.risk:e.town?120:0),0);
  // 同一車流可能同時有低速及通報，採較大的延誤值避免直接重複相加。
  return {duration:blocked?Infinity:route.base+Math.max(delay,risk),covered,hits,blocked,
    delay:Math.max(delay,risk),distance:route.distance,geometry:route.geometry};
}

// 只在使用者主動開啟時查詢，每兩分鐘重算已取得的候選道路。
const feedBase = ['localhost','127.0.0.1','[::1]'].includes(location.hostname)
  ? '/traffic' : 'https://taiwan-3d-traffic.samhuang68.workers.dev';
let geometry, snapshot;
const pairs = new Map();

async function feed(path) {
  const r=await fetch(feedBase+path,{signal:AbortSignal.timeout(path==='/pingtung-permits'?31000:['/keelung-works','/yilan-works'].includes(path)?22000:16000)});
  if (!r.ok) throw Error('交通來源未回應');
  return r;
}

// 依行程範圍選用地方資料。僅向固定資料端點要求整份公開檔，不送出行程座標。
function areas(points) {
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const near=(w,s,e,n)=>Math.min(...xs)<=e && Math.max(...xs)>=w && Math.min(...ys)<=n && Math.max(...ys)>=s;
  return [
    ['省道車速','province',true],['省道管制','controls',true],
    ['公路局即時通報','news',true],['高速公路1968','events-1968',near(120,21.8,122.1,25.4)],
    ['彰化消防車禍','changhua',near(120.18,23.7,120.75,24.28)],
    ['南投消防車禍','nantou',near(120.58,23.35,121.39,24.3)],
    ['臺北施工時段','taipeiWorks',near(121.4,24.9,121.7,25.25)],
    ['臺北車速','taipei',near(121.25,24.75,121.85,25.35)],
    ['桃園市區及縣市道測站','taoyuan',near(120.9,24.55,121.65,25.25)],
    ['臺中市區車速','city-flow',near(120.3,23.85,121.55,24.65)],
    ['基隆施工與管制','keelung-works',near(121.62,25.04,121.84,25.22)],
    ['宜蘭今日施工','yilan-works',near(121.29,24.29,122.02,24.99)],
    ['金門局部封路公告','kinmen-notices',near(118,24.3,118.6,24.6)],
    ['連江核准施工','matsu-works',near(119.8,25.9,120.6,26.5)],
    ['臺中開工','taichung',near(120.3,23.85,121.55,24.65)],
    ['公路局測站','detectors',true],
    ['澎湖今日施工','penghu-works',near(119.25,23.1,119.8,23.85)],
    ['新北報到施工','ntpc-works',near(121.25,24.65,122.02,25.32)],
    ['桃園消防車禍','fire-taoyuan',near(120.95,24.57,121.48,25.13)],
    ['臺中消防車禍','fire-taichung',near(120.44,23.98,121.46,24.46)],
    ['雲林消防車禍','fire-yunlin',near(120.11,23.49,120.76,23.83)],
    ['嘉義縣消防車禍','fire-chiayi',near(120.1,23.19,120.97,23.65)],
    ['高雄消防車禍','fire-kaohsiung',near(120.17,22.46,121.05,23.51)],
    ['基隆消防車禍','fire-keelung',near(121.62,25.04,121.84,25.22)],
    ['宜蘭消防車禍','fire-yilan',near(121.29,24.29,122.02,24.99)],
    ['屏東許可','pingtung',near(120.15,21.75,121.05,23.05)]
  ].filter(a=>a[2]);
}

const networks=new Map();
function network(key,load) {
  const last=networks.get(key);
  if (last && Date.now()-last.at<43200000) return last.value;
  const value=load().catch(e=>{networks.delete(key);throw e;});
  networks.set(key,{at:Date.now(),value});
  return value;
}
const content=path=>feed(path).then(r=>r.text());
// 依本次真的有車流的偵測點統計各縣市，不把行政界本身計入資料涵蓋。
let boxes;
const siteCounty=new WeakMap();
function detectorCoverage(locations,towns) {
  if (!boxes) boxes=Object.entries(towns).map(([name,rings])=>{
    let w=180,e=-180,s=90,n=-90;
    for (const ring of rings) for (const [x,y] of ring) {
      w=Math.min(w,x);e=Math.max(e,x);s=Math.min(s,y);n=Math.max(n,y);
    }
    return {county:name.slice(0,3),rings,w,e,s,n};
  });
  const counts=new Map();
  for (const site of locations) {
    if (!siteCounty.has(site)) {
      const x=(site.x+site.dx/2)/101700,y=(site.y+site.dy/2)/111200;
      const box=boxes.find(b=>x>=b.w && x<=b.e && y>=b.s && y<=b.n && inTown(b.rings,x,y));
      siteCounty.set(site,box?.county);
    }
    const county=siteCounty.get(site);
    if (county) counts.set(county,(counts.get(county)||0)+1);
  }
  return [...counts].sort((a,b)=>b[1]-a[1]);
}

// 邊緣節點不同或更新失敗時，分頁只保留同日的原始工區清單：基隆十分鐘、宜蘭兩小時，與路況服務一致。
// 每次使用都重新判斷公告時段，不延長清單時效。
const recentWorks=new Map();
export async function workList(key) {
  const regional=['keelung-works','yilan-works'].includes(key);
  const valid=at=>fresh(at,Date.now(),key==='yilan-works'?120:regional?10:25) &&
    Math.floor((at+28800000)/86400000)===Math.floor((Date.now()+28800000)/86400000);
  const old=recentWorks.get(key);
  const prior=()=>old && valid(old.fetched)?{fetched:old.fetched,data:{...old.data,cached:true}}:null;
  const start=Date.now();
  try {
    const r=await feed('/'+key).catch(error=>{
      if (!regional || prior()) throw error;
      // 首次開啟沒有可沿用的清單，僅在原本 22 秒的預算內另查一次。
      const left=22000-(Date.now()-start);
      if (left<1200) throw error;
      return fetch(feedBase+'/'+key,{cache:'no-store',signal:AbortSignal.timeout(Math.min(left,5000))});
    });
    if (!r.ok) throw Error('地方施工查詢失敗');
    const fetched=Number(r.headers.get('X-Fetched-At')),data=await r.json();
    if (!valid(fetched) || !Array.isArray(data.rows)) throw Error('地方施工清單已過期或格式錯誤');
    if (regional) {
      if (data.worksAvailable===false || data.archived) return prior()||{fetched,data};
      recentWorks.set(key,{fetched,data});
    }
    return {fetched,data};
  } catch (error) {
    const cached=prior();
    if (cached) return cached;
    throw error;
  }
}

async function localSource(key) {
  if (key==='events-1968') {
    const r=await feed('/events-1968'),fetched=Number(r.headers.get('X-Fetched-At'));
    if (!fresh(fetched,Date.now(),5)) throw Error('國道事件清單逾時');
    return {fetched,...read1968(await r.json())};
  }
  if (key==='city-flow') {
    const [{streets},r]=await Promise.all([cityRoads(),feed('/city-flow')]);
    return cityFlow(await r.json(),streets);
  }
  if (['keelung-works','yilan-works','kinmen-notices','matsu-works'].includes(key)) {
    const [towns,{fetched,data}]=await Promise.all([boundaries(),workList(key)]);
    return {fetched:data.archived?null:fetched,cached:data.cached,archived:data.archived,...regionalWorks(key,data,towns)};
  }
  if (key==='detectors') {
    const [sites,text]=await Promise.all([network(key,()=>content('/thb-sites').then(thbSites)),content('/thb-speed')]);
    const flow=thbFlow(text,sites);
    const towns=await boundaries().catch(()=>null);
    if (towns) flow.coverage=detectorCoverage(flow.locations,towns);
    return flow;
  }
  if (key==='news') return readNews(await content('/road-news'));
  if (key==='penghu-works') {
    const r=await feed('/penghu-works'),fetched=Number(r.headers.get('X-Fetched-At'));
    const day=t=>Math.floor((t+28800000)/86400000);
    if (!fresh(fetched,Date.now(),10) || day(fetched)!==day(Date.now())) throw Error('澎湖清單逾時');
    const events=[];
    for (const [lon,lat] of (await r.json()).rows) {
      if (!(lon>119.25 && lon<119.8 && lat>23.1 && lat<23.85)) continue;
      const [x,y]=xy([lon,lat]);
      events.push({x,y,kind:'施工',source:'澎湖今日施工',work:true});
    }
    return {fetched,events,count:events.length};
  }
  if (key==='fire-kaohsiung') {
    // 高雄允許跨來源讀取。與轉送端共用同一解析器，不儲存完整清單。
    try {
      const {kaohsiungCases}=await import('../scripts/路況服務.mjs?v=2.38.0');
      const data=await kaohsiungCases();
      return {fetched:Date.now(),direct:true,...dispatchEvents(data,data.rows.length?await boundaries():{})};
    } catch { /* 由原有消防清單轉送端點接手 */ }
  }
  if (key==='changhua' || key==='nantou' || key.startsWith('fire-') || key==='ntpc-works' || key==='taipeiWorks') {
    const r=await feed(key==='taipeiWorks'?'/taipei-works':'/'+key);
    const fetched=Number(r.headers.get('X-Fetched-At')),data=await r.json();
    if (!fresh(fetched,Date.now(),key==='taipeiWorks'?20:5)) throw Error('地方資料逾時');
    if (data.stale) return {stale:true,medicalStale:data.medicalStale,events:[]};
    if (key==='taipeiWorks') return {fetched,...taipeiWorks(data)};
    if (key==='ntpc-works') return {fetched,cached:data.cached,partial:data.partial,info:data.channel,...taipeiWorks(data,Date.now(),true)};
    const towns=data.rows.length?await boundaries():{};
    return {fetched,...dispatchEvents(data,towns)};
  }
  if (key==='province') {
    const [roads,text]=await Promise.all([
      network(key,()=>Promise.all([content('/provincial-sections'),content('/provincial-roads')]).then(a=>provincialGrid(...a))),
      content('/provincial-speed')
    ]);
    return provincialFlow(text,roads);
  }
  if (key==='taoyuan') {
    const [sites,text]=await Promise.all([
      network(key,()=>content('/taoyuan-sites').then(detectorSites)),content('/taoyuan-speed')
    ]);
    return taoyuanFlow(text,sites);
  }
  if (key==='taipei') {
    try {
      const {taipeiObservation}=await import('../scripts/路況服務.mjs?v=2.38.0');
      return {...taipeiFlow(await taipeiObservation()),direct:true};
    } catch { return taipeiFlow(await content('/taipei-speed')); }
  }
  // 公路局允許跨來源讀取。直接取最新清單，無法讀取時再用原有轉送。
  if (key==='controls') {
    try {
      const direct=await fetch('https://bobe168.tw/api/motcthb/opendata/getControlEvent',{
        credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(6500)
      });
      if (direct.ok) return {fetched:Date.now(),...readControls(await direct.text())};
    } catch { /* 轉由固定的 Worker 端點讀取 */ }
  }
  const r=await feed({controls:'/controls',taichung:'/taichung-works',pingtung:'/pingtung-permits'}[key]);
  const fetched=Number(r.headers.get('X-Fetched-At'));
  if (!fresh(fetched,Date.now(),key==='controls'?10:30)) throw Error('地方清單逾時');
  return {fetched,...(key==='controls'?readControls(await r.text()):readWorks(await r.json(),key==='pingtung'))};
}

export async function traffic(force,points=[]) {
  const requested=areas(points),scope=requested.map(a=>a[1]).join(',');
  if (!force && snapshot && snapshot.scope===scope && fresh(snapshot.loaded,Date.now(),2) &&
      (!snapshot.local.motorway || fresh(snapshot.local.motorway.time,Date.now(),6)) &&
      (!snapshot.latest || fresh(snapshot.latest,Date.now(),30)) &&
      (!snapshot.freewayTime || fresh(snapshot.freewayTime,Date.now(),10)) &&
      snapshot.local.flows.every(f=>fresh(f.time,Date.now(),10)) &&
      (!snapshot.time || fresh(snapshot.time,Date.now(),10))) return snapshot;
  if (!geometry) geometry=content('/sections').then(roadGrid).catch(e=>{geometry=null;throw e;});
  const [roads,speed,events,backup,...extra]=await Promise.allSettled([
    geometry,content('/speed'),feed('/events').then(r=>r.json()).then(data=>readEvents(data.result)).catch(async()=>{
      const data=await feed('/incident-page').then(r=>r.json());
      if (!fresh(data.latest,Date.now(),10)) throw Error('警廣網頁過期');
      const backup=dispatchEvents(data,data.rows.length?await boundaries():{},Date.now(),'警廣網頁');
      return {...backup,pageTime:data.latest};
    }),
    content('/freeway-events').then(text=>readFreeway(text)),...requested.map(a=>localSource(a[1]))
  ]);
  let flow;
  if (roads.value && speed.value) {
    try { flow=readSpeeds(speed.value,roads.value); }
    catch { geometry=null; }
  }
  snapshot=null;
  const local={epoch:Symbol(),flows:[],reports:[]},speeds=flow?.speeds || new Map();
  // 國道路段動態檔缺漏時才下載原始主線測站，離島行程不要求這批資料。
  if (!flow && points.some(([lon,lat])=>lon>=120 && lat<25.4)) {
    let motorway;
    try {
      const [sites,text]=await Promise.all([network('nfb-sites',()=>content('/nfb-sites').then(s=>thbSites(s,true))),content('/nfb-flow')]);
      motorway=thbFlow(text,sites,Date.now(),true);
      local.motorway=motorway;
      for (const [id,speed] of motorway.speeds) speeds.set(id,speed);
    } catch { /* 保留其他事件與車速。 */ }
    local.reports.push({key:'nfb-flow',label:'國道主線測站備援',time:motorway?.time,count:motorway?.speeds.size});
  }
  if (events.value?.pageTime) local.reports.push({key:'incident-page',label:'警廣網頁事故備援',fetched:events.value.pageTime,count:events.value.count,info:'同一來源，限可辨識道路的未解除事故'});
  const freeway=mergeFreeway([...(backup.value?.events||[]),...(extra[requested.findIndex(a=>a[1]==='events-1968')]?.value?.events||[])]);
  const allEvents=[...events.value?.events||[],...freeway];
  // 有明確行政區的地方通報，避免錯置座標跨區封路。圖資暫缺時沿用既有位置比對。
  if (allEvents.some(e=>e.district)) {
    const towns=await boundaries().catch(()=>({}));
    for (const e of allEvents) if (e.district && towns[e.district]) e.area=towns[e.district];
  }
  for (const [i,result] of extra.entries()) {
    const [label,key]=requested[i],data=result.value;
    local.reports.push({label,key,cached:data?.cached,medicalStale:data?.medicalStale,archived:data?.archived,info:data?.info,partial:data?.partial,direct:data?.direct,coverage:data?.coverage,stale:data?.stale,time:data?.time,fetched:data?.fetched,count:data?.speeds?.size??data?.count,county:data?.county,kinds:key==='news'?[...new Set(data?.events.map(e=>e.kind))]:[]});
    if (!data) continue;
    if (data.speeds) {
      local.flows.push(data);
      for (const [id,v] of data.speeds) speeds.set(id,v);
    } else if (data.grid) local.controls=data.grid;
    else if (key!=='events-1968') allEvents.push(...data.events);
  }
  // 依實際通報座標核對消防缺口，不能用全國筆數代表當地涵蓋率。
  const gaps=local.reports.filter(r=>r.key.startsWith('fire-') && !r.fetched);
  if (gaps.length && (backup.value || local.reports.some(r=>['news','events-1968'].includes(r.key) && r.fetched))) {
    const towns=await boundaries().catch(()=>null);
    if (towns) {
      const points=allEvents.filter(e=>e.freeway || e.source==='公路局通報').map(e=>({...e,dx:0,dy:0}));
      detectorCoverage(points,towns);
      for (const gap of gaps) {
        const nearby=points.filter(p=>siteCounty.get(p)?.slice(0,2)===gap.label.slice(0,2));
        gap.regional=nearby.length?['事故','封路','壅塞','施工'].map(k=>k+' '+nearby.filter(e=>e.kind===k).length).join('、'):'未取得當地通報點，仍可能有事件';
      }
    }
  }
  if (allEvents.some(e=>e.junction)) {
    const map=await cityRoads().catch(()=>null);
    if (map) resolveJunctions(allEvents,map.crossings);
  }
  if (!flow && !local.motorway && !events.value && !backup.value && !local.flows.length && !local.controls && !allEvents.some(e=>!e.kind.endsWith('許可')))
    throw Error('即時來源失效或逾時，已停止估算。請重試或關閉即時重算。');
  snapshot={loaded:Date.now(),scope,local,roads:flow?roads.value:null,speeds,time:flow?.time,
    latest:events.value?.latest,freewayTime:backup.value?.freewayTime,events:allEvents};
  return snapshot;
}

// 行程頁主動取樣後才套用。定位點只留在本機，僅補同方向、缺乏公開測速的一小段道路。
export function withDeviceSpeed(live,a,b,now=Date.now()) {
  if (!a || !b || ![a,b].every(p=>Number.isFinite(p.accuracy) && p.accuracy>0 && p.accuracy<=12 &&
      validPoint(p.lon,p.lat) && p.time<=now && now-p.time<90000)) return live;
  const seconds=(b.time-a.time)/1000;
  const [x,y]=xy([a.lon,a.lat]),[u,v]=xy([b.lon,b.lat]);
  const dx=u-x,dy=v-y,len=Math.hypot(dx,dy);
  if (seconds<4 || seconds>20 || len<Math.max(25,2*(a.accuracy+b.accuracy)) || len>180) return live;
  const speed=Math.round(len*36/seconds)/10;
  if (speed<6 || speed>110 || !Number.isFinite(b.speed) || b.speed<=0 ||
      Math.abs(speed-b.speed*3.6)>Math.max(4,speed*.3)) return live;
  const device={id:'機定位',x,y,dx,dy,len},speeds=new Map(live.speeds);
  speeds.set(device.id,speed);
  const reports=[...live.local.reports,{label:'本機短程測速',key:'device',time:b.time,count:1,info:speed+' 公里／時，僅比對同向附近道路'}];
  return {...live,speeds,local:{...live.local,epoch:Symbol(),device,reports}};
}

// 固定執法設備只提醒，不是車速觀測。限制在選定道路近旁，排除逆向及不同國道。
let cameras;
async function cameraGrid() {
  if (cameras) return cameras;
  const {default:rows}=await import('./固定測速.js?v=2.38.0');
  cameras=new Map();
  for (const [area,address,lon,lat,direction,limit] of rows) {
    const [x,y]=xy([lon,lat]);
    const road=area.match(/^國道([一二三四五六七八九十]|\d+)/);
    const ref=road?String(+road[1] || '〇一二三四五六七八九十'.indexOf(road[1])):null;
    const heading=/雙向/.test(direction)?null:direction.match(/([東西南北]{1,2})向?$/)?.[1];
    insert(cameras,{x,y,dx:0,dy:0,ref,heading,area,address,lon,lat,direction,limit},26);
  }
  return cameras;
}

export async function nearbyCameras(parts) {
  const grid=await cameraGrid(),found=new Set();
  for (const p of parts) {
    const count=Math.ceil(p.len/100);
    for (let i=0;i<count;i++) {
      const u=(i+0.5)/count;
      for (const c of grid.get(cell(p.x+p.dx*u,p.y+p.dy*u))||[]) {
        if (found.has(c) || !!c.ref!==p.highway || c.ref && c.ref!==p.ref || gap(p,c.x,c.y)>25) continue;
        if (c.heading && ![...c.heading].every(dir=>aligns(dir,p.dx,p.dy))) continue;
        found.add(c);
      }
    }
  }
  return [...found];
}

export async function compare(ids,points,live,sort,getRoutes,active,progress) {
  const wanted=[],last=ids.length-1,round=ids[last]===ids[0]; // 最後回到出發地時，只問各站到出發地
  for (let i=0;i<ids.length;i++) for (let j=1;j<ids.length;j++) {
    if (i!==j && (sort ? !round || i!==last && (i || j!==last) : j===i+1)) wanted.push([i,j]);
  }
  const costs=ids.map((_,i)=>ids.map((_,j)=>i===j?0:Infinity));
  const legs=[],warnings=new Set();
  let excluded=0,changed=0;
  for (const [k,[i,j]] of wanted.entries()) {
    if (!active()) return;
    const key=ids[i]+'>'+ids[j];
    let pair=pairs.get(key);
    if (!pair || Date.now()-pair.created>1800000) {
      progress(k+1,wanted.length);
      const data=await getRoutes([points[i],points[j]],i,j);
      if (!active()) return;
      if (data.code==='NoRoute') continue;
      if (data.code!=='Ok' || !data.routes?.length || data.waypoints.length!==2)
        throw Error('無法取得完整道路，請稍後重試。');
      data.waypoints.forEach((w,index)=>{
        if (!Number.isFinite(w.distance) || w.distance>1000) throw Error('有景點離道路超過一公里，請另選入口。');
      });
      pair={created:Date.now(),snaps:data.waypoints,raw:data.routes};
      if (pairs.size>=48) pairs.delete(pairs.keys().next().value);
      pairs.set(key,pair);
    }
    if (!pair.routes || pair.grid!==live.roads || pair.epoch!==live.local?.epoch) {
      pair.routes=pair.raw.map(route=>prepare(route,live.roads?.grid || new Map(),live.local));
      pair.grid=live.roads;
      pair.epoch=live.local?.epoch;
    }
    pair.snaps.forEach((p,index)=>{const k=index?j:i;if (p.distance>=100 && ids[k][0]!=='@') warnings.add(k+Number(ids[0][0]!=='@'));});
    const candidates=pair.routes.map(route=>score(route,live.speeds,live.events));
    excluded+=candidates.filter(r=>r.blocked).length;
    const best=candidates.reduce((a,b)=>a.duration<=b.duration?a:b);
    costs[i][j]=best.duration;
    if (j===i+1) {
      if (best!==candidates[0] && !best.blocked) changed++;
      const chosen=pair.routes[candidates.indexOf(best)];
      const choices=candidates.map((item,k)=>({
        selected:item===best,name:pair.routes[k].name,duration:item.duration,distance:item.distance,
        reports:item.hits.filter(e=>e.source).map(e=>e.source+' '+e.kind),
        covered:item.covered,delay:item.delay,blocked:item.blocked,events:[...new Set(item.hits.map(e=>e.kind))].join('、')
      }));
      const bands=chosen.bands.map(b=>({...b,speed:live.speeds.get(b.id)}));
      const cameras=best.blocked?[]:await nearbyCameras(chosen.parts).catch(()=>null);
      legs.push({...best,bands,choices,cameras,steps:pair.raw[candidates.indexOf(best)].legs[0].steps});
    }
  }
  if (live.time && !fresh(live.time,Date.now(),10)) throw Error('路況已過期，請重新查詢。');
  const clock=time=>new Date(time).toLocaleTimeString('zh-TW',{hour12:false,timeZone:'Asia/Taipei'});
  const messages=[live.time?'國道車速 '+clock(live.time):live.local?.motorway?'國道車速採主線測站備援':'國道車速缺漏'];
  const reports=live.local?.reports||[];
  const available=reports.filter(r=>r.time || r.fetched);
  const sources=reports.map(r=>{
    if (r.archived) return r.label+' · 公告存檔 '+r.archived+'（僅供參考，未加時） · '+r.info;
    if (r.medicalStale) return r.label+' · 救護清單逾時，未採用';
    if (r.stale) return r.label+' · 清單逾時，未採用';
    if (!r.time && !r.fetched) return r.label+' · 暫不可用';
    const count=r.time?r.count+' 筆車速':r.count+(r.key==='controls'?' 段管制':' 筆');
    return r.label+' · '+(r.time?'觀測 ':r.direct?'直讀 ':'讀取 ')+clock(r.time||r.fetched)+' · '+count+
      (r.kinds?.length?'（'+r.kinds.join('、')+'）':'')+
      (r.cached?'（更新失敗，沿用有效快取）':'')+(r.partial?'（部分清單缺漏）':'')+(r.info?' · '+r.info:'')+
      (r.county!=null?'（縣市道 '+r.county+' 筆）':'');
  });
  // 消防只有同路資訊時，已核對的官方事故座標優先。來源失聯不等同當地沒有事故。
  const missing=reports.filter(r=>r.key?.startsWith('fire-') && !r.fetched);
  if (missing.length) sources.push('消防缺口 · '+missing.map(r=>r.label.slice(0,2)).join('、')+
    '，'+(live.latest||live.freewayTime||available.some(r=>r.key==='news'||r.key==='events-1968'||r.key==='incident-page')?'另比對可用的警廣、高公局或公路局通報點，地方道路仍可能缺漏':'目前沒有可核對的事故備援'));
  for (const r of missing) if (r.regional) sources.push(r.label.slice(0,2)+' · 高公局與公路局可用通報點（含匝道） · '+r.regional);
  const coverage=reports.find(r=>r.key==='detectors')?.coverage;
  if (coverage?.length) sources.push('公路局有效測速方向分布（'+coverage.length+' 縣市）\n'+
    coverage.map(([name,n])=>name+' '+n).join('、'));
  for (const [county,west,east,south,north] of [['金門',118,118.6,24.3,24.6],['連江',119.8,120.6,25.9,26.5]]) {
    if (points.some(([x,y])=>x>=west && x<=east && y>=south && y<=north))
      sources.push(county+' · '+(available.some(r=>r.key===(county==='金門'?'kinmen-notices':'matsu-works'))?
        '僅有施工或管制公告，事故及車速仍可能缺漏':'缺少可核對的地方即時資料，請確認當地道路公告'));
  }
  // 顯示所在縣市的低速測點，以道路和方向分組。只有貼合候選道路的測點才參與估時。
  const detectors=live.local?.flows.find(flow=>flow.locations);
  if (detectors && boxes) {
    const counties=new Set(points.map(([x,y])=>boxes.find(b=>x>=b.w && x<=b.e && y>=b.s && y<=b.n && inTown(b.rings,x,y))?.county));
    for (const county of counties) {
      if (!county) continue;
      const samples=new Map();
      for (const site of detectors.locations) {
        if (siteCounty.get(site)!==county) continue;
        const name='台'+site.number+'線往'+['北','東北','東','東南','南','西南','西','西北'][site.bearing];
        const speed=detectors.speeds.get(site.id);
        if (Number.isFinite(speed) && speed<(samples.get(name)??Infinity)) samples.set(name,speed);
      }
      const lowest=[...samples].sort((a,b)=>a[1]-b[1]).slice(0,3);
      if (lowest.length) sources.push(county+'測站 · 觀測 '+clock(detectors.time)+' · 各方向最低測值（公里／時） '+lowest.map(([name,speed])=>name+' '+speed).join('、'));
    }
  }
  if (legs.some(l=>l.cameras===null)) sources.push('固定測速清單暫不可用');
  else if (legs.length && !legs.some(l=>l.blocked)) {
    const nearby=[...new Set(legs.flatMap(l=>l.cameras))];
    sources.push('沿途附近固定測速 · '+nearby.length+' 筆（警政署、金門縣政府 2026/12/21）\n'+
      '道路預覽放大可看點位。僅供提醒，非即時車速，請依現場標誌。'+
      nearby.map(c=>'\n'+c.limit+' 公里／時 · '+c.address+' '+c.direction).join(''));
    if (points.some(([x,y])=>x>=119.8 && x<=120.6 && y>=25.9 && y<=26.5))
      sources.push('連江 · 南竿中隴、福澳郵局前、北竿坂里遊客中心前、塘岐中山路入村前為公告測試地點，尚未核實座標與啟用狀態。');
  }
  const locations=new Set(legs.flatMap(leg=>leg.hits).filter(e=>e.kind==='事故' && e.source && !e.town)
    .map(e=>e.source+' '+(e.y/111200).toFixed(5)+'、'+(e.x/101700).toFixed(5)));
  if (locations.size) sources.push('所選道路事故通報座標（緯度、經度） · '+[...locations].join('／'));
  const usedEvents=new Set(legs.flatMap(leg=>leg.choices.flatMap(choice=>choice.reports)));
  if (usedEvents.size) sources.push('候選道路比對到 '+[...usedEvents].join('、'));
  if (live.latest) messages.push('警廣更新 '+clock(live.latest));
  if (live.freewayTime) messages.push('高公局事件 '+clock(live.freewayTime));
  else if (available.some(r=>r.key==='events-1968')) messages.push('國道事件檔失聯，採高速公路1968備援');
  else messages.push('高公局事件暫不可用');
  if (!live.latest) {
    if (available.some(r=>r.key==='incident-page')) messages.push('警廣介面失聯，採可用備援及警廣網頁，同路事故資訊有限');
    else if (available.length) messages.push('警廣未更新或無回應，採可用備援，一般道路事件可能缺漏');
    else if (live.freewayTime) messages.push('警廣未更新或無回應，僅國道事件備援');
    else messages.push('事件來源均無法使用，僅依車速與路網估時');
  }
  if (reports.length) messages.push('地方來源 '+available.length+'/'+reports.length);
  if (excluded) messages.push('疑似封路，排除 '+excluded+' 條候選');
  if (changed) messages.push(changed+' 段改採替代道路');
  if (warnings.size) messages.push('第 '+[...warnings].join('、')+' 站離道路超過百公尺');
  const blocked=legs.length!==ids.length-1 || legs.some(l=>!Number.isFinite(l.duration));
  const total=key=>legs.reduce((sum,l)=>sum+l[key],0);
  if (!blocked) {
    messages.push('車速涵蓋約 '+(total('covered')/1000).toFixed(1)+' 公里');
    messages.push('估計延誤 '+Math.ceil(total('delay')/60)+' 分');
  }
  if (!blocked) {
    const used=new Set();
    for (const leg of legs) for (const b of leg.bands) if (b.speed!=null) {
      const source=({'省':'省道','北':'臺北','桃':'桃園','測':'公路局測站','中':'臺中市區','高':'國道測站','機':'本機定位'})[b.id[0]];
      if (source) used.add(source);
    }
    if (used.size) messages.push('沿途採用 '+[...used].join('、')+'車速');
  }
  return {costs,blocked,sources,messages:messages.join(' · '),route:blocked?null:{
    duration:total('duration'),distance:total('distance'),legs,
    geometry:{coordinates:legs.flatMap(l=>l.geometry.coordinates)}
  }};
}
