'use strict';
// The browser tests its current network path, not a VPN application's internal connection.
const AGENT_KEY='interfix.vpnHistory.v1';
const provider=$('vpnService'),custom=$('customProvider'),nameInput=$('providerName'),serverInput=$('serverLabel');
const agentStart=$('agentStart'),clearAgent=$('clearAgentHistory');
let agentRunning=false, unsaved=null;
function selectedProvider(){
 return provider.value==='other'?nameInput.value.trim():provider.value;
}
function agentHistory(){
 let rows=[];
 try{
  const data=JSON.parse(localStorage.getItem(AGENT_KEY)||'[]');
  if(Array.isArray(data))rows=data.filter(r=>r&&typeof r.provider==='string'&&typeof r.server==='string'&&validMetric(r.time)&&['complete','failed'].includes(r.status)&&metricKeys.every(k=>r[k]===null||validMetric(r[k])));
 }catch{}
 if(unsaved)rows.unshift(unsaved);
 return rows.sort((a,b)=>b.time-a.time).slice(0,100);
}
function filteredHistory(){
 const name=selectedProvider();
 return agentHistory().filter(r=>!name||r.provider===name);
}
function agentState(title,detail,phase,dot){
 $('agentHeadline').textContent=title;
 $('agentStatus').textContent=detail;
 $('agentPhase').textContent=phase;
 const node=$('agentDot');node.classList.remove('testing','complete','failed');if(dot)node.classList.add(dot);
}
function updateInputs(){
 custom.hidden=provider.value!=='other';
 for(const el of [provider,nameInput,serverInput])el.disabled=agentRunning;
 agentStart.disabled=agentRunning||!selectedProvider()||!serverInput.value.trim();
 clearAgent.disabled=agentRunning||agentHistory().length===0;
}
function agentMetric(key,value,failed=false){
 const node=$('agent-'+key);
 node.textContent=validMetric(value)?formattedMetric(key,value):failed?'Failed':'—';
 setRating(node,validMetric(value)?metricRating(key,value):failed?'failed':null);
}
function renderAgentHistory(){
 const rows=filteredHistory(),body=$('agentHistory');
 body.replaceChildren();
 for(const r of rows.slice(0,30)){
  const tr=body.insertRow(),label=tr.insertCell();
  const name=document.createElement('strong');name.textContent=r.server;
  const meta=document.createElement('span');meta.className='agent-row-meta';meta.textContent=r.provider+' · '+new Date(r.time).toLocaleString();
  label.append(name,meta);
  for(const k of metricKeys){const td=tr.insertCell();td.textContent=formattedMetric(k,r[k]);setRating(td,metricRating(k,r[k]))}
  const status=tr.insertCell();status.textContent=r.status==='complete'?'Complete':'Failed';if(r.status==='failed'){setRating(status,'failed');status.title=r.error||'Incomplete test'}
 }
 if(!rows.length){const td=body.insertRow().insertCell();td.colSpan=6;td.className='agent-empty';td.textContent='No server results yet.'}
 const successful=rows.filter(complete);
 for(const k of ['download','upload','latency']){
  const qualified=successful.filter(r=>validMetric(r[k]));
  const best=qualified.reduce((a,b)=>!a||(k==='latency'?b[k]<a[k]:b[k]>a[k])?b:a,null);
  const value=$('best-'+k);value.textContent=best?formattedMetric(k,best[k]):'—';setRating(value,best?metricRating(k,best[k]):null);
  $('best-'+k+'-label').textContent=best?best.server+(!selectedProvider()?' · '+best.provider:''):'';
 }
 $('agentSummaryNote').textContent=successful.length?successful.length+' completed test'+(successful.length===1?'':'s')+' · Results describe this browser connection, not independently verified VPN servers.':'Results will appear after a completed test.';
 updateInputs();
}
function providerChanged(){
 if(agentRunning)return;
 renderAgentHistory();
 const name=selectedProvider();
 agentState(name?'Ready to test':'Ready to configure',name?'Enter the label for your current connection and start a measurement.':'Select your VPN service to get started.','Not started','');
 for(const k of metricKeys)agentMetric(k,null);
}
async function testCurrentConnection(){
 if(agentRunning)return;
 const vpn=selectedProvider(),server=serverInput.value.trim();
 if(!vpn||!server){updateInputs();return}
 agentRunning=true;updateInputs();
 const r={provider:vpn,server,time:Date.now(),status:'failed',download:null,upload:null,latency:null,jitter:null,successRate:0};
 const samples=[];
 agentState('Testing connection',vpn+' · '+server,'Measuring latency…','testing');
 for(const k of metricKeys)agentMetric(k,null);
 try{
  for(let i=0;i<5;i++){
   const before=performance.now();
   try{await request('/api/down?bytes=0',{},response=>response.arrayBuffer(),false);samples.push(performance.now()-before)}
   catch(e){if(e.message===REGION_ERROR||/429/.test(e.message))throw e}
   if(samples.length){r.latency=samples.reduce((a,b)=>a+b,0)/samples.length;agentMetric('latency',r.latency)}
   if(samples.length>=2){r.jitter=samples.slice(1).reduce((a,b,i)=>a+Math.abs(b-samples[i]),0)/(samples.length-1);agentMetric('jitter',r.jitter)}
   r.successRate=samples.length/5;await sleep(200);
  }
  if(samples.length<2)throw Error('Not enough successful latency checks');
  $('agentPhase').textContent='Measuring download…';
  r.download=await measureTransfer(false,(rate,phase)=>agentMetric(phase,rate));agentMetric('download',r.download);
  $('agentPhase').textContent='Measuring upload…';
  r.upload=await measureTransfer(true,(rate,phase)=>agentMetric(phase,rate));agentMetric('upload',r.upload);
  r.status='complete';
  agentState('Test complete',vpn+' · '+server,'Complete','complete');
 }catch(e){
  r.error=String(e.message||e);
  for(const k of metricKeys)agentMetric(k,r[k],true);
  agentState('Test failed',r.error===REGION_ERROR?REGION_ERROR:/429/.test(r.error)?'Server busy (429). Retry later.':r.error,'Failed','failed');
 }finally{
  r.time=Date.now();
  try{localStorage.setItem(AGENT_KEY,JSON.stringify([r,...agentHistory()].slice(0,100)));unsaved=null}
  catch{unsaved=r;$('agentStatus').textContent+=' · History could not be saved.'}
  agentRunning=false;renderAgentHistory();
 }
}
provider.addEventListener('change',providerChanged);
nameInput.addEventListener('input',providerChanged);
serverInput.addEventListener('input',updateInputs);
agentStart.addEventListener('click',testCurrentConnection);
clearAgent.addEventListener('click',()=>{
 if(agentRunning||!confirm('Clear all saved VPN Agent results?'))return;
 try{localStorage.removeItem(AGENT_KEY);unsaved=null;renderAgentHistory()}catch{$('agentStatus').textContent='Saved results could not be cleared.'}
});
window.addEventListener('storage',()=>{if(!agentRunning)renderAgentHistory()});
window.addEventListener('pageshow',()=>{if(!agentRunning)renderAgentHistory()});
renderAgentHistory();
