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
function transfer(up){return measureTransfer(up,gauge,rememberTestServer)}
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
 if(running||detailsBusy)return;
 running=true;start.disabled=true;$('detailsBtn').disabled=true;
 $('speedtestCard').classList.add('running');
 $('detailsStatus').textContent='Connection details will be checked after the test.';
 for(const id of ['ispValue','ipValue','locationValue','serverValue','connectionValue'])$(id).textContent='Pending test';
 let r;
 try{
  r=await measureConnectionWithRetry({
   onAttempt(attempt){
    testColos.clear();$('gaugeProgress').style.strokeDashoffset=534;$('gaugeValue').textContent='—';
    setRating($('gaugeValue'),null);$('gaugeUnit').textContent='Mbps';$('gaugeScale').textContent='';
    $('qualityValue').textContent='Testing';setRating($('qualityValue'),null);
    $('qualityBadge').hidden=false;$('qualityBadge').textContent=attempt===2?'Retrying test (2/2)':'Test in progress';
    for(const id of ['qualityBadge','gaugeStatus','gaugeUnit'])setRating($(id),null);
    for(const k of metricKeys)metric(k,null);
   },
   onRetry(error,delay){
    $('gaugeStatus').textContent='Retrying connection…';
    $('qualityBadge').textContent='First attempt failed. Retrying once in '+Math.ceil(delay/1000)+'s.';
   },
   onPhase(phase){$('gaugeStatus').textContent=phase==='Measuring latency…'?'Measuring HTTP latency…':phase},
   onMetric:metric,onProgress:gauge,onResponse:rememberTestServer
  });
  r.vpn='unknown';
  if(r.status==='complete'){
   const score=quality(r),rating=score>=80?'excellent':score>=60?'good':score>=40?'fair':'poor';
   gauge(r.download,'download');$('gaugeStatus').textContent='Complete';
   $('qualityValue').textContent=rating[0].toUpperCase()+rating.slice(1)+' · '+score+'/100';setRating($('qualityValue'),rating);
   $('qualityBadge').textContent='';$('qualityBadge').hidden=true;
  }else{
   const error=r.error||'Test failed';
   $('gaugeStatus').textContent=error===REGION_ERROR?REGION_ERROR:/429/.test(error)?'Server busy (429). Retry later.':'Test failed';
   $('gaugeValue').textContent='Failed';for(const id of ['gaugeValue','gaugeStatus','gaugeUnit','qualityValue','qualityBadge'])setRating($(id),'failed');
   $('gaugeUnit').textContent='Incomplete test';$('gaugeProgress').style.strokeDashoffset=534;$('gaugeScale').textContent='';
   $('qualityValue').textContent='Not rated';$('qualityBadge').textContent=error===REGION_ERROR?REGION_ERROR:'Incomplete test · '+error;
   for(const k of metricKeys)metric(k,r[k],true);
  }
  try{localStorage.setItem(KEY,JSON.stringify([r,...getHistory()].slice(0,100)))}catch{$('gaugeStatus').textContent+=' · History not saved'}
  history();await details();
 }finally{running=false;start.disabled=false;$('detailsBtn').disabled=false;start.textContent='Test again';$('speedtestCard').classList.remove('running')}
}
start.onclick=run;$('clearHistory').onclick=()=>{if(confirm('Clear all saved speed tests?')){try{localStorage.removeItem(KEY);history()}catch{alert('History could not be cleared')}}};window.addEventListener('storage',history);history();$('detailsBtn').onclick=details;
