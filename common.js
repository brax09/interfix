'use strict';
const TEST_BASE='https://interfix-speed-test.braxonshull.workers.dev';
const KEY='interfix.speedHistory.v1';
const $=id=>document.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const metricKeys=['download','upload','latency','jitter'];
const validMetric=v=>Number.isFinite(v)&&v>=0;
function complete(r){return !!r&&r.status!=='failed'&&metricKeys.every(k=>validMetric(r[k]))}
function getHistory(){try{const data=JSON.parse(localStorage.getItem(KEY)||'[]');if(!Array.isArray(data))return [];return data.filter(r=>r&&validMetric(r.time)&&(complete(r)||(r.status==='failed'&&metricKeys.every(k=>r[k]==null||validMetric(r[k]))))).sort((a,b)=>b.time-a.time).slice(0,100)}catch{return []}}
function fresh(r){return r&&Date.now()-r.time<900000&&Date.now()>=r.time}
function formattedMetric(k,v,units=true){if(!validMetric(v))return 'Failed';return (k==='download'||k==='upload'?v.toFixed(1)+(units?' Mbps':''):Math.round(v)+' ms')}
function metricRating(k,v){if(!validMetric(v))return 'failed';if(k==='download')return v>=100?'excellent':v>=50?'good':v>=25?'fair':'poor';if(k==='upload')return v>=20?'excellent':v>=10?'good':v>=5?'fair':'poor';if(k==='latency')return v<=30?'excellent':v<=60?'good':v<=120?'fair':'poor';return v<=5?'excellent':v<=15?'good':v<=30?'fair':'poor'}
function setRating(el,rating){el.classList.remove('rating-excellent','rating-good','rating-fair','rating-poor','rating-failed');if(rating)el.classList.add('rating-'+rating)}
function summary(r){return r?`${r.status==='failed'?'Incomplete test · ':''}${formattedMetric('download',r.download)} down · ${formattedMetric('upload',r.upload)} up · ${formattedMetric('latency',r.latency)} HTTP latency · ${formattedMetric('jitter',r.jitter)} jitter · ${new Date(r.time).toLocaleString()}${fresh(r)?'':' (older result)'} — network may have changed.`:'No saved tests yet.'}
function showSaved(){const r=getHistory()[0];if($('savedSummary'))$('savedSummary').textContent=summary(r);for(const [id,k] of [['homeDown','download'],['homeUp','upload'],['homePing','latency']])if($(id)){$(id).textContent=r?formattedMetric(k,r[k]):'—';setRating($(id),r?metricRating(k,r[k]):null)}}
window.addEventListener('storage',showSaved);window.addEventListener('pageshow',showSaved);showSaved();
function url(path){return TEST_BASE+path+(path.includes('?')?'&':'?')+'cacheBust='+Date.now()+'-'+Math.random()}
const REGION_ERROR='Test region not supported';
async function isRegionBlocked(response){
 if(response.status===451)return true;
 // Only classify an explicit regional denial, not a generic 403, timeout or outage.
 if(response.status!==403&&response.status!==400)return false;
 try{
  const body=(await response.text()).trim();
  if(/^(test region not supported|region not supported|unsupported region|region_not_supported|unsupported_region)$/i.test(body))return true;
  const data=JSON.parse(body);
  return [data.code,data.error,data.message].some(value=>typeof value==='string'&&/^(test region not supported|region not supported|unsupported region|region_not_supported|unsupported_region)$/i.test(value.trim()));
 }catch{return false}
}
async function request(path,options={},consume=r=>r.arrayBuffer(),retry=true){for(let i=0;i<2;i++){const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);let delay=0;try{const r=await fetch(url(path),{cache:'no-store',...options,signal:c.signal});if(r.status===429&&retry&&i===0){const h=r.headers.get('Retry-After');delay=h?(Number.isFinite(Number(h))?Number(h)*1000:Date.parse(h)-Date.now()):2000;if(!Number.isFinite(delay)||delay>10000)throw Error('Server busy (429). Retry later.');await r.body?.cancel()}else{if(!r.ok){if(await isRegionBlocked(r))throw Error(REGION_ERROR);const error=Error('Test server HTTP '+r.status);error.status=r.status;if(r.status===429){const h=r.headers.get('Retry-After');if(h){const seconds=Number(h),ms=Number.isFinite(seconds)?seconds*1000:Date.parse(h)-Date.now();if(Number.isFinite(ms)&&ms>0)error.retryAfterMs=Math.min(ms,2147483647)}}throw error;}return await consume(r)}}catch(e){if(e.name==='AbortError')throw Error('Request timed out');throw e}finally{clearTimeout(t)}await sleep(Math.max(1000,delay))}throw Error('Server busy')}
const TRANSFER_TARGET_MS=7500,TRANSFER_MAX_BYTES=60000000,TRANSFER_MAX_REQUESTS=12;
async function measureTransfer(up,onProgress=()=>{},onResponse=()=>{}){let size=1000000,bytes=0,elapsed=0;const begin=performance.now();for(let i=0;i<TRANSFER_MAX_REQUESTS&&bytes<TRANSFER_MAX_BYTES;i++){size=Math.min(size,TRANSFER_MAX_BYTES-bytes,up?5000000:10000000);let payload;if(up){payload=new Uint8Array(size);for(let j=0;j<size;j+=65536)crypto.getRandomValues(payload.subarray(j,Math.min(size,j+65536)))}let duration=0,n=0;const sent=performance.now();await request(up?'/api/up':'/api/down?bytes='+size,up?{method:'POST',body:payload}:{},async r=>{onResponse(r);const t=performance.now();if(up){await r.arrayBuffer();n=size;duration=performance.now()-sent}else{const reader=r.body.getReader();let last=t;while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;const now=performance.now();if(now-last>150){onProgress((bytes+n)*8/Math.max(1,elapsed+now-t)/1000,'download');last=now}}duration=performance.now()-t;if(n!==size)throw Error('Unexpected download size')}} ,false);bytes+=n;elapsed+=Math.max(1,duration);const rate=bytes*8/elapsed/1000;onProgress(rate,up?'upload':'download');if(performance.now()-begin>=TRANSFER_TARGET_MS||bytes>=TRANSFER_MAX_BYTES)break;size=Math.max(1000000,Math.min(10000000,Math.round(rate*125000*1.5)));await sleep(250)}return bytes*8/elapsed/1000}
// A retry starts a new measurement with fresh requests over the existing network.
// Browsers cannot reset the operating-system network adapter or VPN connection.
async function measureConnectionWithRetry({onAttempt=()=>{},onRetry=()=>{},onPhase=()=>{},onMetric=()=>{},onProgress=()=>{},onResponse=()=>{}}={}){
 for(let attempt=1;attempt<=2;attempt++){
  const r={download:null,upload:null,latency:null,jitter:null,successRate:0,time:Date.now(),status:'failed'};
  const samples=[];
  onAttempt(attempt);
  try{
   onPhase('Measuring latency…');
   for(let i=0;i<5;i++){
    const before=performance.now();
    try{await request('/api/down?bytes=0',{},response=>{onResponse(response);return response.arrayBuffer()},false);samples.push(performance.now()-before)}
    catch(e){if(e.message===REGION_ERROR||e.status===429||/429/.test(e.message))throw e}
    if(samples.length){r.latency=samples.reduce((a,b)=>a+b,0)/samples.length;onMetric('latency',r.latency)}
    if(samples.length>=2){r.jitter=samples.slice(1).reduce((a,b,i)=>a+Math.abs(b-samples[i]),0)/(samples.length-1);onMetric('jitter',r.jitter)}
    r.successRate=samples.length/5;
    await sleep(200);
   }
   if(samples.length<2)throw Error('Not enough successful latency checks');
   onPhase('Measuring download…');
   r.download=await measureTransfer(false,onProgress,onResponse);onMetric('download',r.download);
   onPhase('Measuring upload…');
   r.upload=await measureTransfer(true,onProgress,onResponse);onMetric('upload',r.upload);
   r.status='complete';r.time=Date.now();return r;
  }catch(e){
   r.error=String(e.message||e);r.time=Date.now();
   if(attempt===2)return r;
   const delay=e.status===429||/429/.test(r.error)?Math.max(5000,e.retryAfterMs||0):1500;
   onRetry(r.error,delay);
   await sleep(delay);
  }
 }
}
async function probe(target){const c=new AbortController(),t=setTimeout(()=>c.abort(),6000),s=performance.now();try{const r=await fetch(target,{cache:'no-store',signal:c.signal});const regional=!r.ok&&await isRegionBlocked(r);if(!regional&&!r.bodyUsed)await r.arrayBuffer();return {ok:r.ok,status:r.status,regional,ms:performance.now()-s}}catch{return {ok:false}}finally{clearTimeout(t)}}
function quality(r){const clamp=x=>Math.max(0,Math.min(1,x));const score=Math.round(35*clamp(r.download/100)+20*clamp(r.upload/20)+25*clamp(1-r.latency/200)+10*clamp(1-r.jitter/50)+10*clamp(r.successRate??0));return Math.min(score,r.download<1||r.upload<.2?35:100)}
if('serviceWorker' in navigator && location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
