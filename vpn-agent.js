'use strict';
// The browser tests its current network path, not a VPN application's internal connection.
const AGENT_KEY='interfix.vpnHistory.v1';
const provider=$('vpnService'),custom=$('customProvider'),nameInput=$('providerName'),serverInput=$('serverLabel');
const agentStart=$('agentStart'),clearAgent=$('clearAgentHistory');
const importFile=$('importFile'),importText=$('importText'),importButton=$('importResults');
let fileReadId=0,fileReading=false,ocrBusy=false;
let agentRunning=false, unsaved=null;
function selectedProvider(){
 return provider.value==='other'?nameInput.value.trim():provider.value;
}
function agentHistory(){
 let rows=[];
 try{
  const data=JSON.parse(localStorage.getItem(AGENT_KEY)||'[]');
  if(Array.isArray(data))rows=data.filter(r=>r&&typeof r.provider==='string'&&typeof r.server==='string'&&validMetric(r.time)&&['complete','failed','imported'].includes(r.status)&&metricKeys.every(k=>r[k]===null||validMetric(r[k])));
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
 agentStart.disabled=agentRunning||ocrBusy||!selectedProvider()||!serverInput.value.trim();
 clearAgent.disabled=agentRunning||agentHistory().length===0;
 for(const el of [importFile,importText,$('screenshotFile')])el.disabled=agentRunning||ocrBusy;
 $('readScreenshot').disabled=agentRunning||ocrBusy||fileReading||!$('screenshotFile').files?.length;
 importButton.disabled=agentRunning||ocrBusy||fileReading||!selectedProvider()||!importText.value.trim();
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
  const meta=document.createElement('span');meta.className='agent-row-meta';meta.textContent=r.provider+' · '+(r.status==='imported'?'Imported ':'')+new Date(r.time).toLocaleString();
  label.append(name,meta);
  for(const k of metricKeys){const td=tr.insertCell();td.textContent=r.status==='imported'&&!validMetric(r[k])?'—':formattedMetric(k,r[k]);setRating(td,r.status==='imported'&&!validMetric(r[k])?null:metricRating(k,r[k]))}
  const status=tr.insertCell();status.textContent=r.status==='imported'?'Imported':r.status==='complete'?'Complete':'Failed';if(r.status==='failed'){setRating(status,'failed');status.title=r.error||'Incomplete test'}
 }
 if(!rows.length){const td=body.insertRow().insertCell();td.colSpan=6;td.className='agent-empty';td.textContent='No server results yet.'}
 const successful=rows.filter(r=>r.status==='imported'||complete(r));
 for(const k of ['download','upload','latency']){
  const qualified=successful.filter(r=>validMetric(r[k]));
  const best=qualified.reduce((a,b)=>!a||(k==='latency'?b[k]<a[k]:b[k]>a[k])?b:a,null);
  const value=$('best-'+k);value.textContent=best?formattedMetric(k,best[k]):'—';setRating(value,best?metricRating(k,best[k]):null);
  $('best-'+k+'-label').textContent=best?best.server+(!selectedProvider()?' · '+best.provider:'')+(best.status==='imported'?' · Imported':''):'';
 }
 $('agentSummaryNote').textContent=successful.length?(successful.some(r=>r.status==='complete')?'Results describe connection from this browser.'+(successful.some(r=>r.status==='imported')?' Imported results come from supplied data.':''):'Imported results come from supplied data.'):'Results will appear after a completed test.';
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
 if(agentRunning||ocrBusy)return;
 const vpn=selectedProvider(),server=serverInput.value.trim();
 if(!vpn||!server){updateInputs();return}
 agentRunning=true;updateInputs();
 try{
  const result=await measureConnectionWithRetry({
   onAttempt(attempt){
    agentState(attempt===2?'Retrying test (2/2)':'Testing connection',vpn+' · '+server,'Measuring latency…','testing');
    for(const k of metricKeys)agentMetric(k,null);
   },
   onRetry(error,delay){agentState('Retrying connection','First attempt failed. Retrying once in '+Math.ceil(delay/1000)+'s.','Retrying…','testing')},
   onPhase(phase){$('agentPhase').textContent=phase},
   onMetric:agentMetric,onProgress:(rate,phase)=>agentMetric(phase,rate)
  });
  const r={...result,provider:vpn,server};
  if(r.status==='complete')agentState('Test complete',vpn+' · '+server,'Complete','complete');
  else{
   for(const k of metricKeys)agentMetric(k,r[k],true);
   agentState('Test failed',r.error===REGION_ERROR?REGION_ERROR:/429/.test(r.error)?'Server busy (429). Retry later.':r.error,'Failed','failed');
  }
  try{localStorage.setItem(AGENT_KEY,JSON.stringify([r,...agentHistory()].slice(0,100)));unsaved=null}
  catch{unsaved=r;$('agentStatus').textContent+=' · History could not be saved.'}
 }finally{agentRunning=false;renderAgentHistory()}
}
// Local import: only user-provided table data; does not contact the VPN client.
function importMessage(message,kind=''){
 const node=$('importStatus');node.textContent=message;node.classList.remove('import-error','import-success');if(kind)node.classList.add('import-'+kind);
}
function splitTable(text,delimiter){
 const rows=[];let row=[],cell='',quoted=false;
 function pushRow(){row.push(cell.trim());if(row.some(Boolean))rows.push(row);row=[];cell=''}
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++}else if(quoted){quoted=false}else if(!cell.trim()){quoted=true}else throw Error('Unexpected quotation mark in results table.')}
  else if(!quoted&&c===delimiter){row.push(cell.trim());cell=''}
  else if(!quoted&&(c==='\n'||c==='\r')){if(c==='\r'&&text[i+1]==='\n')i++;pushRow()}
  else cell+=c;
 }
 if(quoted)throw Error('A quoted value is not closed.');
 if(cell||row.length)pushRow();
 return rows;
}
function speedFactor(unit){
 if(unit==='Mbps')return 1;
 if(unit==='kbps')return .001;
 if(unit==='KB/s')return .008;
 if(unit==='MB/s')return 8;
 return null;
}
function detectSpeedUnit(header){
 const match=header.match(/(?:[kKmM][bB]\/s|[kKmM]bps)\b/);
 if(!match)return '';
 const u=match[0];
 if(/^[kK]B\/s$/.test(u))return 'KB/s';
 if(/^[mM]B\/s$/.test(u))return 'MB/s';
 return u[0].toLowerCase()==='k'?'kbps':'Mbps';
}
function parseImport(text,vpn,fallbackUnit='Mbps'){
 if(!vpn)throw Error('Select a VPN provider first.');
 if(text.length>100000)throw Error('Results text is too large (100,000 character limit).');
 text=text.replace(/^\uFEFF/,'').trim();
 if(!text)throw Error('Paste results or choose a file first.');
 const header=text.split(/\r?\n/,1)[0];
 const delimiter=header.includes('\t')?'\t':header.includes(';')&&!header.includes(',')?';':',';
 const rows=splitTable(text,delimiter);
 if(rows.length<2)throw Error('Include a header row and at least one result.');
 if(rows.length>101)throw Error('Import up to 100 result rows at a time.');
 const columns=rows[0].map((h,i)=>{
  const low=h.toLowerCase().trim();
  let key=/^(server|server name|server label|name|location)$/.test(low)?'server':/^(download|down|download speed|speed)(?:\s|\(|$)/.test(low)?'download':/^(upload|up)(?:\s|\(|$)/.test(low)?'upload':/^(ping|latency)(?:\s|\(|$)/.test(low)?'latency':/^jitter(?:\s|\(|$)/.test(low)?'jitter':null;
  return {key,i,unit:key==='download'||key==='upload'?detectSpeedUnit(h):key==='latency'||key==='jitter'?(/\b(?:s|sec|seconds)\b/i.test(h)?'s':'ms'):''};
 });
 const recognized=columns.filter(c=>c.key),keys=recognized.map(c=>c.key);
 if(!keys.includes('server')||!keys.some(k=>metricKeys.includes(k)))throw Error('Header must contain Server and at least one measurement column.');
 if(new Set(keys).size!==keys.length)throw Error('Duplicate recognized columns. Keep one column for each metric.');
 return rows.slice(1).map((row,index)=>{
  const number=index+2;
  if(row.length!==columns.length)throw Error('Row '+number+': column count does not match the header.');
  const r={provider:vpn,server:'',status:'imported',time:Date.now(),download:null,upload:null,latency:null,jitter:null};
  for(const c of recognized){
   const raw=row[c.i];if(c.key==='server'){r.server=raw;continue}
   if(!raw||/^(?:—|-|n\/?a|not available|failed|timeout)$/i.test(raw))continue;
   const match=raw.match(/^(\d+(?:\.\d+)?|\.\d+)\s*(.*?)$/);
   if(!match)throw Error('Row '+number+': invalid '+c.key+' value.');
   let v=Number(match[1]),suffix=match[2].trim();
   if(c.key==='download'||c.key==='upload'){
    const unit=suffix?detectSpeedUnit(suffix):c.unit||fallbackUnit||'Mbps';
    const factor=speedFactor(unit);
    if(factor===null)throw Error('Row '+number+': use Mbps, kbps, KB/s or MB/s for speed.');
    v*=factor;
   }else{const unit=suffix||c.unit;if(/^(?:s|sec|seconds)$/i.test(unit))v*=1000;else if(!/^ms$/i.test(unit))throw Error('Row '+number+': unrecognized time unit for '+c.key+'.');}
   if(!validMetric(v))throw Error('Row '+number+': measurement is out of range.');
   r[c.key]=v;
  }
  if(!r.server||r.server.length>80)throw Error('Row '+number+': enter a server label of 1–80 characters.');
  if(!metricKeys.some(k=>validMetric(r[k])))throw Error('Row '+number+': no valid measurements.');
  return r;
 });
}
async function loadImportFile(){
 const id=++fileReadId,file=importFile.files?.[0];
 fileReading=false;if(!file){updateInputs();return}
 if(file.size>100000){importMessage('Choose a results file under 100 KB.','error');updateInputs();return}
 fileReading=true;updateInputs();
 try{const value=await file.text();if(id!==fileReadId)return;importText.value=value;importMessage('File loaded. Check the results and select Import results.')}
 catch{if(id===fileReadId)importMessage('Could not read this file.','error')}
 finally{if(id===fileReadId){fileReading=false;updateInputs()}}
}
function importTestResults(){
 if(agentRunning||fileReading||ocrBusy)return;
 try{
  const results=parseImport(importText.value,selectedProvider(),'Mbps'),previous=agentHistory();
  localStorage.setItem(AGENT_KEY,JSON.stringify([...results,...previous].slice(0,100)));unsaved=null;
  importText.value='';importFile.value='';renderAgentHistory();
  importMessage('Imported '+results.length+' result'+(results.length===1?'':'s')+'.'+(results.length+previous.length>100?' Latest 100 results retained.':''),'success');
 }catch(e){importMessage(e.message||'Could not import results.','error')}
}
let screenshotPreviewURL='';
$('screenshotFile').addEventListener('change',()=>{
 const file=$('screenshotFile').files?.[0];
 $('screenshotReview').hidden=true;$('ocrText').value='';$('ocrStatus').textContent='';
 if(screenshotPreviewURL){URL.revokeObjectURL(screenshotPreviewURL);screenshotPreviewURL=''}
 if(file&&file.size<=12*1024*1024&&['image/png','image/jpeg','image/webp'].includes(file.type)){
  screenshotPreviewURL=URL.createObjectURL(file);$('screenshotPreview').src=screenshotPreviewURL;
  $('screenshotReview').hidden=false;$('screenshotReview').open=true;
 }
 updateInputs();
});
$('readScreenshot').addEventListener('click',async()=>{
 if(agentRunning||ocrBusy||fileReading)return;
 const file=$('screenshotFile').files?.[0];if(!file)return;
 ocrBusy=true;updateInputs();$('ocrStatus').textContent='Preparing screenshot reader…';
 try{
  const result=await recognizeResultsImage(file,message=>{$('ocrStatus').textContent=message});
  $('screenshotReview').hidden=false;$('screenshotReview').open=true;$('ocrText').value=result.text;
  if(result.csv){
   // Validate suggested table before offering it, while still requiring user confirmation.
   try{
    parseImport(result.csv,selectedProvider()||'Preview','Mbps');
    if(!importText.value.trim()||confirm('Replace the current pasted results with the recognized table?')){
     importText.value=result.csv;importMessage('');
     $('ocrStatus').textContent='Recognized '+result.count+' row'+(result.count===1?'':'s')+'. Review server names, numbers and units in Paste results before importing.'+(result.ignored?' '+result.ignored+' unclear row(s) were skipped.':'');
    }else $('ocrStatus').textContent='Recognized text is available below. Existing pasted results were kept.';
   }catch{$('ocrStatus').textContent='Text read, but the table could not be validated. Use the extracted text to enter a correctly formatted table.'}
  }else $('ocrStatus').textContent=result.text?'Text read, but no results table was identified. Use the extracted text to enter rows in Paste results.':'No text was detected. Try a clear screenshot of the results table.';
 }catch(e){$('ocrStatus').textContent=e.message||'Screenshot recognition failed.'}
 finally{ocrBusy=false;updateInputs()}
});
window.addEventListener('pagehide',()=>{if(screenshotPreviewURL){URL.revokeObjectURL(screenshotPreviewURL);screenshotPreviewURL=''}});
importFile.addEventListener('change',loadImportFile);
importText.addEventListener('input',()=>{++fileReadId;fileReading=false;importMessage('');updateInputs()});
importButton.addEventListener('click',importTestResults);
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
