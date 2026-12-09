'use strict';
const TEST_BASE='https://interfix-speed-test.braxonshull.workers.dev';
const KEY='interfix.speedHistory.v1';
const $=id=>document.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function getHistory(){try{return JSON.parse(localStorage.getItem(KEY)||'[]').filter(r=>r&&['download','upload','latency','jitter','time'].every(k=>Number.isFinite(r[k])&&r[k]>=0)).sort((a,b)=>b.time-a.time).slice(0,100)}catch{return []}}
function fresh(r){return r&&Date.now()-r.time<900000&&Date.now()>=r.time}
function summary(r){return r?`${r.download.toFixed(1)} Mbps down · ${r.upload.toFixed(1)} Mbps up · ${Math.round(r.latency)} ms HTTP latency · ${Math.round(r.jitter)} ms jitter · ${new Date(r.time).toLocaleString()}${fresh(r)?'':' (older result)'} — network may have changed.`:'No saved tests yet.'}
function showSaved(){const r=getHistory()[0];if($('savedSummary'))$('savedSummary').textContent=summary(r);for(const [id,k,u] of [['homeDown','download',' Mbps'],['homeUp','upload',' Mbps'],['homePing','latency',' ms']])if($(id))$(id).textContent=r?r[k].toFixed(k==='latency'?0:1)+u:'—'}
window.addEventListener('storage',showSaved);window.addEventListener('pageshow',showSaved);showSaved();
function url(path){return TEST_BASE+path+(path.includes('?')?'&':'?')+'cacheBust='+Date.now()+'-'+Math.random()}
async function request(path,options={},consume=r=>r.arrayBuffer(),retry=true){for(let i=0;i<2;i++){const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);let delay=0;try{const r=await fetch(url(path),{cache:'no-store',...options,signal:c.signal});if(r.status===429&&retry&&i===0){const h=r.headers.get('Retry-After');delay=h?(Number.isFinite(Number(h))?Number(h)*1000:Date.parse(h)-Date.now()):2000;if(!Number.isFinite(delay)||delay>10000)throw Error('Server busy (429). Retry later.');await r.body?.cancel()}else{if(!r.ok)throw Error('Test server HTTP '+r.status);return await consume(r)}}catch(e){throw Error(e.name==='AbortError'?'Request timed out':e.message)}finally{clearTimeout(t)}await sleep(Math.max(1000,delay))}throw Error('Server busy')}
async function probe(target){const c=new AbortController(),t=setTimeout(()=>c.abort(),6000),s=performance.now();try{const r=await fetch(target,{cache:'no-store',signal:c.signal});await r.arrayBuffer();return {ok:r.ok,status:r.status,ms:performance.now()-s}}catch{return {ok:false}}finally{clearTimeout(t)}}
function quality(r){const clamp=x=>Math.max(0,Math.min(1,x));const score=Math.round(35*clamp(r.download/100)+20*clamp(r.upload/20)+25*clamp(1-r.latency/200)+10*clamp(1-r.jitter/50)+10*clamp(r.successRate??0));return Math.min(score,r.download<1||r.upload<.2?35:100)}
if('serviceWorker' in navigator && location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
