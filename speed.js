'use strict';
let running=false,detailsBusy=false;const testColos=new Set();const start=$('startTestBtn');
function metric(k,v,failed=false){const el=$(k+'Metric');el.textContent=validMetric(v)?formattedMetric(k,v):failed?'Failed':'— '+(k==='download'||k==='upload'?'Mbps':'ms');setRating(el,validMetric(v)?metricRating(k,v):failed?'failed':null);el.title=validMetric(v)?metricRating(k,v):failed?'Measurement unavailable':''}
function history(){const body=$('historyBody');body.replaceChildren();for(const r of getHistory().slice(0,5)){const row=body.insertRow();row.insertCell().textContent=new Date(r.time).toLocaleString();for(const k of metricKeys){const c=row.insertCell();c.textContent=formattedMetric(k,r[k],false);setRating(c,metricRating(k,r[k]));c.title=validMetric(r[k])?metricRating(k,r[k]):'Measurement unavailable';}if(r.status==='failed'){row.cells[0].title=r.error||'Incomplete test';row.setAttribute('aria-label','Incomplete test on '+new Date(r.time).toLocaleString())}}if(!body.rows.length){const c=body.insertRow().insertCell();c.colSpan=5;c.textContent='No saved tests yet.'}}
function rememberTestServer(response){
 const code=response.headers.get('X-Interfix-Colo');
 if(code&&/^[A-Z]{3}$/.test(code))testColos.add(code);
 return response;
}
function displayTestServer(lookupCode){
 const valid=typeof lookupCode==='string'&&/^[A-Z]{3}$/.test(lookupCode);
 $('serverValue').textContent=testColos.size?'Cloudflare · '+[...testColos].join(', '):valid?'Cloudflare · '+lookupCode+' (lookup)':'Unavailable';
 $('serverValue').title=testColos.size?'Cloudflare Worker data center(s) handling speed-test requests':valid?'Cloudflare data center handling the connection-details lookup; test edge not confirmed':'';
}
function gauge(v,phase){$('gaugeValue').textContent=v.toFixed(1);setRating($('gaugeValue'),metricRating(phase,v));$('gaugeUnit').textContent='Mbps '+phase;const max=Math.max(200,Math.ceil(v/200)*200);$('gaugeProgress').style.strokeDashoffset=534*(1-Math.min(v/max,1));$('gaugeScale').textContent='Scale: '+max+' Mbps'}
const TRANSFER_TARGET_MS=7500,TRANSFER_MAX_BYTES=60000000,TRANSFER_MAX_REQUESTS=12;
async function transfer(up){let size=1000000,bytes=0,elapsed=0;const begin=performance.now();for(let i=0;i<TRANSFER_MAX_REQUESTS&&bytes<TRANSFER_MAX_BYTES;i++){size=Math.min(size,TRANSFER_MAX_BYTES-bytes,up?5000000:10000000);let payload;if(up){payload=new Uint8Array(size);for(let j=0;j<size;j+=65536)crypto.getRandomValues(payload.subarray(j,Math.min(size,j+65536)))}let duration=0,n=0;const sent=performance.now();await request(up?'/api/up':'/api/down?bytes='+size,up?{method:'POST',body:payload}:{},async r=>{rememberTestServer(r);const t=performance.now();if(up){await r.arrayBuffer();n=size;duration=performance.now()-sent}else{const reader=r.body.getReader();let last=t;while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;const now=performance.now();if(now-last>150){gauge((bytes+n)*8/Math.max(1,elapsed+now-t)/1000,'download');last=now}}duration=performance.now()-t;if(n!==size)throw Error('Unexpected download size')}} ,false);bytes+=n;elapsed+=Math.max(1,duration);const rate=bytes*8/elapsed/1000;gauge(rate,up?'upload':'download');if(performance.now()-begin>=TRANSFER_TARGET_MS||bytes>=TRANSFER_MAX_BYTES)break;size=Math.max(1000000,Math.min(10000000,Math.round(rate*125000*1.5)));await sleep(250)}return bytes*8/elapsed/1000}
function clearDetails(){for(const id of ['ispValue','ipValue','locationValue','serverValue','connectionValue'])$(id).textContent='Checking…'}
async function details(){
 if(detailsBusy)return;
 detailsBusy=true;$('detailsBtn').disabled=true;start.disabled=true;clearDetails();
 $('detailsStatus').textContent='Checking connection details…';
 const c=navigator.connection;
 $('connectionValue').textContent=c?`${c.effectiveType||'Unknown'} · ${c.downlink??'—'} Mbps estimated`:'Not exposed by browser';
 try{
  const d=await request('/api/info',{},r=>r.json(),false);
  if(!d||typeof d!=='object'||Array.isArray(d)||d.error)throw Error('Invalid connection details');
  const ip=typeof d.ip==='string'&&d.ip.trim()?d.ip.trim():null;
  const isp=typeof d.isp==='string'&&d.isp.trim()?d.isp.trim():null;
  const asn=Number.isSafeInteger(d.asn)&&d.asn>0?'AS'+d.asn:null;
  $('ispValue').textContent=isp?(asn?isp+' · '+asn:isp):asn||'Unavailable';
  $('ipValue').textContent=ip||'Unavailable';
  const country=typeof d.country==='string'&&/^[A-Z]{2}$/.test(d.country)&&d.country!=='XX'?d.country:null;
  $('locationValue').textContent=country||'Unavailable';
  displayTestServer(d.colo);
  $('detailsStatus').textContent=ip&&isp&&$('serverValue').textContent!=='Unavailable'?'':'Some connection details were not provided by the server.';
 }catch(e){
  for(const id of ['ispValue','ipValue','locationValue'])$(id).textContent='Unavailable';
  displayTestServer(null);
  $('detailsStatus').textContent=e.message===REGION_ERROR?REGION_ERROR:/HTTP 404/.test(e.message)?'Connection details endpoint unavailable. Deploy the updated Cloudflare Worker.':'Could not retrieve connection details. Refresh to try again.';
 }finally{detailsBusy=false;$('detailsBtn').disabled=running;start.disabled=running}
}
async function run(){
 if(running||detailsBusy)return;running=true;testColos.clear();$('detailsStatus').textContent='Connection details will be checked after the test.';start.disabled=true;$('detailsBtn').disabled=true;$('vpnTest').disabled=true;$('speedtestCard').classList.add('running');
 const r={download:null,upload:null,latency:null,jitter:null,successRate:0,time:Date.now(),vpn:$('vpnTest').value,status:'failed'};
 const samples=[];
 function updateLatency(){if(samples.length)r.latency=samples.reduce((a,b)=>a+b,0)/samples.length;if(samples.length>=2)r.jitter=samples.slice(1).reduce((a,b,i)=>a+Math.abs(b-samples[i]),0)/(samples.length-1);r.successRate=samples.length/5;metric('latency',r.latency);metric('jitter',r.jitter)}
 $('gaugeProgress').style.strokeDashoffset=534;$('gaugeValue').textContent='—';setRating($('gaugeValue'),null);$('gaugeUnit').textContent='Mbps';$('gaugeScale').textContent='';$('qualityValue').textContent='Testing';setRating($('qualityValue'),null);$('qualityBadge').textContent='Test in progress';setRating($('qualityBadge'),null);setRating($('gaugeStatus'),null);setRating($('gaugeUnit'),null);for(const id of ['ispValue','ipValue','locationValue','serverValue','connectionValue'])$(id).textContent='Pending test';for(const k of metricKeys)metric(k,null);
 try{
  $('gaugeStatus').textContent='Measuring HTTP latency…';
  for(let i=0;i<5;i++){const t=performance.now();try{await request('/api/down?bytes=0',{},response=>rememberTestServer(response).arrayBuffer(),false);samples.push(performance.now()-t);updateLatency()}catch(e){if(e.message===REGION_ERROR||/429/.test(e.message))throw e}await sleep(200)}
  if(samples.length<2)throw Error('Not enough successful latency checks');
  $('gaugeStatus').textContent='Measuring download…';r.download=await transfer(false);metric('download',r.download);
  $('gaugeStatus').textContent='Measuring upload…';r.upload=await transfer(true);metric('upload',r.upload);
  r.status='complete';const score=quality(r),rating=score>=80?'excellent':score>=60?'good':score>=40?'fair':'poor';gauge(r.download,'download');$('gaugeStatus').textContent='Complete';$('qualityValue').textContent=rating[0].toUpperCase()+rating.slice(1)+' · '+score+'/100';setRating($('qualityValue'),rating);$('qualityBadge').textContent='Estimated quality; HTTP request success '+Math.round(r.successRate*100)+'%';
 }catch(e){r.error=e.message;$('gaugeStatus').textContent=e.message===REGION_ERROR?REGION_ERROR:e.message.includes('429')?'Server busy (429). Retry later.':'Test failed';$('gaugeValue').textContent='Failed';setRating($('gaugeValue'),'failed');setRating($('gaugeStatus'),'failed');setRating($('gaugeUnit'),'failed');$('gaugeUnit').textContent='Incomplete test';$('gaugeProgress').style.strokeDashoffset=534;$('gaugeScale').textContent='';$('qualityValue').textContent='Not rated';setRating($('qualityValue'),'failed');setRating($('qualityBadge'),'failed');$('qualityBadge').textContent=e.message===REGION_ERROR?REGION_ERROR:'Incomplete test · '+e.message;for(const k of metricKeys)metric(k,r[k],true)}
 finally{r.time=Date.now();try{localStorage.setItem(KEY,JSON.stringify([r,...getHistory()].slice(0,100)))}catch{$('gaugeStatus').textContent+=' · History not saved'}history();await details();running=false;start.disabled=false;$('detailsBtn').disabled=false;$('vpnTest').disabled=false;start.textContent='Test again';$('speedtestCard').classList.remove('running')}
}
start.onclick=run;$('clearHistory').onclick=()=>{if(confirm('Clear all saved speed tests?')){try{localStorage.removeItem(KEY);history()}catch{alert('History could not be cleared')}}};window.addEventListener('storage',history);history();$('detailsBtn').onclick=details;
