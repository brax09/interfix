'use strict';
// OCR is performed on-device. All code, model and WebAssembly files are same-site assets.
let ocrLibraryPromise=null;
const OCR_ASSET_BASE=new URL('vendor/ocr/',document.baseURI).href;
function loadOCRLibrary(){
 if(globalThis.Tesseract)return Promise.resolve(globalThis.Tesseract);
 if(ocrLibraryPromise)return ocrLibraryPromise;
 ocrLibraryPromise=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src=OCR_ASSET_BASE+'tesseract.min.js';script.async=true;
  const timer=setTimeout(()=>{script.remove();reject(Error('OCR files could not be loaded.'))},20000);
  script.onload=()=>{clearTimeout(timer);globalThis.Tesseract?resolve(globalThis.Tesseract):reject(Error('OCR engine unavailable.'))};
  script.onerror=()=>{clearTimeout(timer);script.remove();reject(Error('OCR files could not be loaded.'))};document.head.append(script);
 }).catch(e=>{ocrLibraryPromise=null;throw e});
 return ocrLibraryPromise;
}
function groupedOCRWords(tsv){
 const words=[];
 for(const line of String(tsv||'').split(/\r?\n/).slice(1)){
  const cells=line.split('\t');
  if(cells.length<12||cells[0]!=='5')continue;
  const [x,y,w,h]=cells.slice(6,10).map(Number),text=cells.slice(11).join('\t').trim();
  if(text&&[x,y,w,h].every(Number.isFinite)&&w>0&&h>0)words.push({x,y,w,h,text,center:y+h/2});
 }
 if(!words.length)return [];
 const heights=words.map(w=>w.h).sort((a,b)=>a-b),tolerance=Math.max(4,heights[Math.floor(heights.length/2)]*.6);
 words.sort((a,b)=>a.center-b.center||a.x-b.x);
 const rows=[];
 for(const w of words){
  const last=rows[rows.length-1];
  if(last&&Math.abs(last.center-w.center)<=tolerance){last.words.push(w);last.center=last.words.reduce((a,b)=>a+b.center,0)/last.words.length}
  else rows.push({center:w.center,words:[w]});
 }
 return rows.map(row=>row.words.sort((a,b)=>a.x-b.x));
}
function ocrHeading(word){
 const w=word.toLowerCase().replace(/^[^a-z]+/,'').split(/[^a-z]/,1)[0];
 if(w==='server'||w==='name')return 'Server';
 if(w==='download'||w==='down'||w==='speed')return 'Download';
 if(w==='upload'||w==='up')return 'Upload';
 if(w==='latency'||w==='ping')return 'Latency';
 if(w==='jitter')return 'Jitter';
 return null;
}
function quoteOCRCSV(value){return '"'+String(value).replace(/"/g,'""')+'"'}
function suggestScreenshotTable(data){
 // Look for a recognizable tabular header. Never assign units/fields based on numeric order alone.
 const rows=groupedOCRWords(data.tsv);
 for(let i=0;i<rows.length;i++){
  const words=rows[i],columns=[];
  for(let j=0;j<words.length;j++){
   const key=ocrHeading(words[j].text);
   if(!key||columns.some(c=>c.key===key))continue;
   columns.push({key,index:j,x:words[j].x,center:words[j].x+words[j].w/2});
  }
  if(columns[0]?.key!=='Server'||columns.length<2)continue;
  for(let j=0;j<columns.length;j++){
   const c=columns[j],end=columns[j+1]?.index??words.length;
   const heading=words.slice(c.index,end).map(w=>w.text).join(' ');
   if(c.key==='Download'||c.key==='Upload')c.heading=c.key+'('+(detectSpeedUnit(heading)||'Mbps')+')';
   else if(c.key==='Latency'||c.key==='Jitter')c.heading=c.key+(/\b(?:s|sec|seconds)\b/i.test(heading)?'(s)':'(ms)');
   else c.heading='Server';
  }
  const boundaries=columns.slice(1).map((c,index)=>index===0?c.x-Math.max(12,words[c.index].h):((columns[index].center+c.center)/2));
  const results=[];let ignored=0;
  for(const row of rows.slice(i+1)){
   if(results.length>=100)break;
   const cells=columns.map(()=>[]);
   for(const w of row){
    const x=w.x+w.w/2;let n=0;while(n<boundaries.length&&x>=boundaries[n])n++;cells[n].push(w.text);
   }
   const values=cells.map(cell=>cell.join(' ').trim());
   if(!values[0]||values[0].length>80)continue;
   let found=false,valid=true;
   for(let j=1;j<values.length;j++){
    const raw=values[j];
    if(!raw||/^(?:—|-|n\/?a|failed|timeout)$/i.test(raw))continue;
    if(!/^(?:\d+(?:\.\d+)?|\.\d+)(?:\s*(?:ms|s|sec|seconds|[kKmM][bB]\/s|[kKmM]bps))?$/i.test(raw)){valid=false;break}
    found=true;
   }
   if(valid&&found)results.push(values.map(quoteOCRCSV).join(','));
   else if(values.some((v,j)=>j>0&&/\d/.test(v)))ignored++;
  }
  if(results.length)return {csv:[columns.map(c=>c.heading).join(','),...results].join('\n'),count:results.length,ignored};
 }
 // Some OCR outputs provide a clean delimited table even without word boxes.
 const text=String(data.text||'').trim();
 if(text){
  const lines=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  for(let i=0;i<lines.length;i++){
   const parts=lines[i].split(/\t| {2,}/);
   if(parts.length<2||ocrHeading(parts[0].split(' ')[0])!=='Server')continue;
   const csv=[parts.map(quoteOCRCSV).join(',')];
   for(const line of lines.slice(i+1)){
    const values=line.split(/\t| {2,}/);
    if(values.length===parts.length)csv.push(values.map(quoteOCRCSV).join(','));
   }
   if(csv.length>1)return {csv:csv.join('\n'),count:csv.length-1,ignored:0};
  }
 }
 return {csv:'',count:0,ignored:0};
}
async function recognizeResultsImage(file,report=()=>{}){
 if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Choose a PNG, JPEG or WebP screenshot.');
 if(file.size>12*1024*1024)throw Error('Choose a screenshot under 12 MB.');
 let worker=null,expired=false,timer;
 // Validate decoded dimensions so extremely large images cannot overload OCR.
 const bitmap=await createImageBitmap(file);
 try{if(bitmap.width*bitmap.height>16000000||bitmap.width<30||bitmap.height<30)throw Error('Choose an image up to 16 megapixels.')}finally{bitmap.close()}
 const library=await loadOCRLibrary();
 try{
  const work=(async()=>{
   worker=await library.createWorker('eng',1,{
    workerPath:OCR_ASSET_BASE+'worker.min.js',
    corePath:OCR_ASSET_BASE+'tesseract-core-lstm.js',
    langPath:OCR_ASSET_BASE,
    workerBlobURL:false,gzip:true,
    logger:m=>report(m.status==='recognizing text'?'Reading screenshot… '+Math.round(m.progress*100)+'%':'Preparing screenshot reader…')
   });
   if(expired){await worker.terminate();throw Error('Screenshot reader timed out.')}
   await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});
   const {data}=await worker.recognize(file,{}, {text:true,tsv:true});
   return {text:String(data.text||'').trim(),...suggestScreenshotTable(data)};
  })();
  return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error('Screenshot recognition timed out. Try a smaller crop.'))},90000)})]);
 }finally{clearTimeout(timer);if(worker)try{await worker.terminate()}catch{}}
}
