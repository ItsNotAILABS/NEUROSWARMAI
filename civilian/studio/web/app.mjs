import {makeBenchFixture, inspectFixture, makeWorld, stepWorld, toggleCell, worldMetrics,
  makeEvidence, virtualReceipt, replayVirtualReceipt, historySummary, MAX_ARTIFACT_BYTES} from "./engines.mjs";
import {ARCHIVE_LIMIT,saveExperiment,listExperiments,loadExperiment,deleteExperiment} from "./archive.mjs";
import {buildManifest,validateManifest,compareManifests} from "./manifest.mjs";
import {verifyLedgerJSON,makeSampleLedger,MAX_LEDGER_BYTES} from "./ledger.mjs";
import {parseStrictJSON} from "./strict_json.mjs";
const $=id=>document.getElementById(id);
const set=(id,value)=>{$(id).textContent=String(value)};
const number=id=>$(id).value.trim()===""?NaN:Number($(id).value);
const notice=(id,err)=>set(id,err?.message||err||"");
const label=(id,txt,type="")=>{set(id,txt);$(id).className="tag"+(type?" "+type:"")};
const css={mint:"#a0f1cf",amber:"#f5c579",grid:"#23333b",muted:"#92a5ad"};
let bench=null,world=null,initial=null,history=[],timer=null,ledger=null,artifact=null;
let page="bench",ledgerRequest=0,artifactRequest=0;
let archive=[],archiveBusy=false,manifestResult=null,manifestBusy=false;


function download(name,data){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+"\n"],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function canvasContext(id){
  const canvas=$(id),rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return null;
  const ratio=Math.min(window.devicePixelRatio||1,2);
  canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio);
  const ctx=canvas.getContext("2d");ctx.setTransform(ratio,0,0,ratio,0,0);
  return {ctx,w:rect.width,h:rect.height};
}
function graph(id,points,{minimum=0,maximum=1,xMax=1,axisLabel=true,missing=[]}={}){
  const c=canvasContext(id);if(!c)return;
  const {ctx,w,h}=c;
  const pad=axisLabel?34:12,right=12,top=13,bottom=axisLabel?26:12;
  const W=w-pad-right,H=h-top-bottom, plotX=i=>pad+i/Math.max(1,xMax)*W,
    plotY=v=>top+(maximum-v)/(maximum-minimum)*H;
  ctx.strokeStyle=css.grid;ctx.fillStyle=css.muted;ctx.font="10px sans-serif";ctx.lineWidth=1;
  for(let i=0;i<=4;i++){
    const y=top+i*H/4;ctx.beginPath();ctx.moveTo(pad,y);ctx.lineTo(w-right,y);ctx.stroke();
    if(axisLabel){ctx.fillText((maximum-(maximum-minimum)*i/4).toFixed(2),3,y+3)}
  }
  if(axisLabel){ctx.fillText("0",pad,h-6);ctx.textAlign="right";ctx.fillText(String(xMax),w-right,h-6);ctx.textAlign="left"}
  for(const x of missing){
    ctx.strokeStyle=css.amber;ctx.setLineDash([3,5]);ctx.beginPath();ctx.moveTo(plotX(x),top);
    ctx.lineTo(plotX(x),h-bottom);ctx.stroke();ctx.setLineDash([]);
  }
  ctx.strokeStyle=css.mint;ctx.lineWidth=2;ctx.beginPath();let prev=null;
  for(const point of points){
    if(!Number.isFinite(point.y)){prev=null;continue}
    if(prev===null||point.x!==prev+1)ctx.moveTo(plotX(point.x),plotY(point.y));
    else ctx.lineTo(plotX(point.x),plotY(point.y));
    prev=point.x;
  }
  ctx.stroke();ctx.fillStyle=css.mint;
  for(const point of points){
    if(!Number.isFinite(point.y))continue;
    ctx.fillRect(plotX(point.x)-1.5,plotY(point.y)-1.5,3,3);
  }
}
function plotBench(){
  if(!bench)return;
  const {fixture,result}=bench;
  const samples=fixture.samples.map(s=>({x:s.sample,y:s.reading}));
  graph("benchCanvas",samples,{xMax:fixture.expected_samples-1,
    missing:[...result.missing,...result.invalid.map(i=>fixture.samples[i]?.sample).filter(Number.isFinite)]});
}
function runBench(){
  notice("benchError","");
  try {
    const fixture=makeBenchFixture({seed:number("benchSeed"),count:number("count"),scenario:$("scenario").value});
    const result=inspectFixture(fixture);
    bench={fixture,result};
    set("bExpected",result.expected);set("bReceived",result.received);
    set("bMissing",result.missing.length+" / "+result.duplicates.length);set("bInvalid",result.invalid.length);
    const ok=result.status==="FORMAT_COMPLETE";
    label("bStatus",ok?"FORMAT COMPLETE":"DOCUMENT ISSUES",ok?"mint":"amber");
    set("benchDescription",ok?
      "All expected record indices are present, unique and correctly formatted.":
      `Found ${result.missing.length} missing, ${result.duplicates.length} duplicate and ${result.invalid.length} invalid record entries.`);
    $("exportBench").disabled=false;plotBench();
  } catch(err){
    bench=null;["bExpected","bReceived","bMissing","bInvalid"].forEach(i=>set(i,"—"));
    label("bStatus","NOT RUN");set("benchDescription","Enter valid fixture settings.");
    $("exportBench").disabled=true;const c=canvasContext("benchCanvas");if(c)c.ctx.clearRect(0,0,c.w,c.h);
    notice("benchError",err);
  }
}
function stopWorld(){
  if(timer!==null)clearInterval(timer);timer=null;
  set("playWorld","Run");label("worldState","PAUSED");
}
function drawWorld(){
  const c=canvasContext("worldCanvas");if(!c||!world)return;
  const {ctx,w,h}=c;const a=w/world.width,b=h/world.height;
  ctx.fillStyle="#0a1317";ctx.fillRect(0,0,w,h);
  for(let i=0;i<world.cells.length;i++){
    const x=i%world.width,y=Math.floor(i/world.width);
    ctx.fillStyle=world.cells[i]?css.mint:"#16222a";
    ctx.fillRect(x*a+.65,y*b+.65,Math.max(0,a-1.3),Math.max(0,b-1.3));
  }
}
function drawHistory(){
  graph("historyCanvas",history.map((v,i)=>({x:i,y:v})),{
    minimum:0,maximum:world.width*world.height,xMax:Math.max(1,history.length-1),axisLabel:false});
}
function renderWorld(){
  const m=worldMetrics(world);
  set("wTick",m.tick);set("wPop",m.population);
  set("wEntropy",m.entropy.toFixed(3));set("wChanges",m.births+" / "+m.deaths);
  set("worldHint",m.tick===0?"Click a cell before the first generation to edit the initial state.":
    "Reset to edit or replay the original initial state. Export saves the initial and final state.");
  const stats=historySummary(history);set("wRange",stats.minimum+" – "+stats.maximum);set("wAverage",stats.mean.toFixed(1));
  drawWorld();drawHistory();
}
function copyWorld(w){return {...w,cells:w.cells.slice()}}
function newWorld(){
  stopWorld();notice("worldError","");
  try{
    const next=makeWorld({seed:number("worldSeed"),density:number("density")/100});
    world=next;initial=copyWorld(next);history=[worldMetrics(next).population];renderWorld();
  }catch(err){notice("worldError",err)}
}
function advance(){
  if(world.tick>=2000){stopWorld();notice("worldError","2,000-generation session limit. Reset or export.");return}
  world=stepWorld(world);history.push(worldMetrics(world).population);
  renderWorld();
}
function startWorld(){
  if(timer!==null){stopWorld();return}
  if(world.tick>=2000){notice("worldError","Reset or export the current experiment.");return}
  notice("worldError","");timer=setInterval(advance,number("speed"));
  set("playWorld","Pause");label("worldState","RUNNING","mint");
}
async function exportWorld(){
  $("exportWorld").disabled=true;notice("worldError","");
  try{const snapshot=copyWorld(world),origin=copyWorld(initial);
    download("neuroswarm-virtual-experiment.json",await virtualReceipt(origin,snapshot))}
  catch(err){notice("worldError",err)}
  finally{$("exportWorld").disabled=false}
}
function clearLedger(){
  ledgerRequest++;ledger=null;$("ledgerFile").value="";$("ledgerHead").value="";
  $("ledgerResult").hidden=true;$("inspectLedger").disabled=false;$("sampleLedger").disabled=false;notice("ledgerError","");
}
function renderLedger(data){
    ledger=data;
    set("lAssets",data.assets);set("lRecords",data.records);
    set("lKind",data.dataset_kind==="synthetic"?"SYNTHETIC":"OPERATOR DOCUMENTED");
    set("lChecked",data.external_checkpoint_checked?"MATCHED":"NOT CHECKED");
    set("ledgerDigest","Head: "+data.head);
    const rows=$("ledgerRows");rows.replaceChildren();
    for(const asset of data.asset_documents){
      const tr=document.createElement("tr");
      for(const v of [asset.asset_id,asset.asset_model,asset.inspection_records,asset.maintenance_records,
        asset.latest_inspection_outcome?.replaceAll("_"," ")??"No inspection record"]){
        const td=document.createElement("td");td.textContent=String(v);tr.appendChild(td)
      }
      rows.appendChild(tr);
    }
    if(!data.asset_documents.length){const tr=document.createElement("tr"),td=document.createElement("td");
      td.colSpan=5;td.textContent="No assets registered in this ledger.";tr.appendChild(td);rows.appendChild(tr)}
    $("ledgerResult").hidden=false;
}
async function inspectLedger(sample=false){
  const request=++ledgerRequest;ledger=null;$("ledgerResult").hidden=true;
  $("inspectLedger").disabled=true;$("sampleLedger").disabled=true;notice("ledgerError","");
  try{
    let source,expected=null;
    if(sample){$("ledgerFile").value="";$("ledgerHead").value="";source=await makeSampleLedger()}
    else{
      const file=$("ledgerFile").files[0];if(!file)throw new Error("Select a maintenance ledger.");
      if(file.size>MAX_LEDGER_BYTES)throw new Error("Studio supports ledger imports only up to 4 MiB.");
      expected=$("ledgerHead").value.trim()||null;
      if(expected&&(!/^[a-f0-9]{64}$/.test(expected)||expected.length!==64))throw new Error("Expected head must be lowercase SHA-256 hex.");
      source=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
    }
    const result=await verifyLedgerJSON(source,expected);
    if(request!==ledgerRequest)return;
    renderLedger(result);
  }catch(err){if(request===ledgerRequest)notice("ledgerError",err)}
  finally{if(request===ledgerRequest){$("inspectLedger").disabled=false;$("sampleLedger").disabled=false}}
}
function clearArtifact(){
  artifactRequest++;artifact=null;$("artifact").value="";$("artifactExpected").value="";
  $("artifactEmpty").hidden=false;$("artifactResult").hidden=true;$("hashArtifact").disabled=false;
  notice("artifactError","");
}
async function hashArtifact(){
  const request=++artifactRequest;artifact=null;$("artifactEmpty").hidden=false;$("artifactResult").hidden=true;
  $("hashArtifact").disabled=true;notice("artifactError","");
  try{
    const file=$("artifact").files[0];if(!file)throw new Error("Select an artifact.");
    if(file.size>MAX_ARTIFACT_BYTES)throw new Error("Artifact exceeds 32 MiB.");
    const expected=$("artifactExpected").value;
    const result=await makeEvidence({name:file.name, bytes:new Uint8Array(await file.arrayBuffer()),expected});
    if(request!==artifactRequest)return;
    artifact=result;
    label("aStatus",result.comparison.replaceAll("_"," "),result.comparison==="MATCH"?"mint":
      result.comparison==="MISMATCH"?"amber":"");
    set("aName",result.artifact_name+" · "+result.bytes.toLocaleString()+" bytes");
    set("aDigest",result.sha256);$("artifactEmpty").hidden=true;$("artifactResult").hidden=false;
  }catch(err){if(request===artifactRequest)notice("artifactError",err)}
  finally{if(request===artifactRequest)$("hashArtifact").disabled=false}
}
function applyReplay(result){
  stopWorld();initial=copyWorld(result.initial);world=copyWorld(result.current);history=result.history;
  $("worldSeed").value=initial.seed;$("density").value=initial.density*100;
  set("densityLabel",Math.round(initial.density*100)+"%");
  renderWorld();
}
function appendCell(row,value){
  const td=document.createElement("td");td.textContent=String(value);row.appendChild(td);return td;
}
function actionButton(text,handler){
  const b=document.createElement("button");b.className="secondary row-action";b.textContent=text;
  b.addEventListener("click",handler);return b;
}
function renderArchive(){
  set("archiveCount",archive.length+" / "+ARCHIVE_LIMIT);
  const rows=$("archiveRows");rows.replaceChildren();
  const previousA=$("compareA").value,previousB=$("compareB").value;
  for(const selector of ["compareA","compareB"]){
    const select=$(selector);select.replaceChildren(new Option("Choose experiment",""));
    for(const a of archive)select.append(new Option(a.title,a.id));
  }
  for(const [id,previous] of [["compareA",previousA],["compareB",previousB]]){
    if(archive.some(a=>a.id===previous))$(id).value=previous;
  }
  $("compareRuns").disabled=archive.length<2;
  if(!archive.length){const row=document.createElement("tr"),td=appendCell(row,"No saved experiments.");td.colSpan=4;rows.append(row)}
  for(const item of archive){
    const row=document.createElement("tr");
    const name=appendCell(row,item.title),time=document.createElement("small");
    time.textContent=item.saved_at;time.className="saved-at";name.append(time);
    appendCell(row,item.receipt.ticks);appendCell(row,item.receipt.metrics.population);
    const actions=appendCell(row,"");actions.className="archive-actions";
    actions.append(
      actionButton("Open",()=>withArchive(async()=>{
        const {replay}=await loadExperiment(item.id);
        applyReplay(replay);window.scrollTo(0,0);
        set("archiveStatus","Verified and reopened "+item.title+".");
      })),
      actionButton("Export",()=>withArchive(async()=>{
        const {item:checked}=await loadExperiment(item.id);
        download("neuroswarm-virtual-experiment.json",checked.receipt);
        set("archiveStatus","Verified experiment exported.");
      })),
      actionButton("Delete",()=>{if(window.confirm("Delete this saved experiment from this browser?"))withArchive(async()=>{
        await deleteExperiment(item.id);$("comparePanel").hidden=true;
        await refreshArchive();set("archiveStatus","Saved experiment deleted.");
      })})
    );
    rows.append(row);
  }
}
async function refreshArchive(){
  archive=await listExperiments();renderArchive();
}
async function withArchive(fn){
  if(archiveBusy)return;
  archiveBusy=true;notice("archiveError","");$("saveExperiment").disabled=true;
  $("refreshArchive").disabled=true;
  try{await fn()}catch(err){notice("archiveError",err)}
  finally{
    archiveBusy=false;$("saveExperiment").disabled=false;$("refreshArchive").disabled=false;
  }
}
async function saveCurrentExperiment(){
  await withArchive(async()=>{
    stopWorld();
    const title=$("experimentName").value;
    const receipt=await virtualReceipt(copyWorld(initial),copyWorld(world));
    const saved=await saveExperiment(title,receipt);
    $("experimentName").value="";await refreshArchive();
    set("archiveStatus","Saved and verified "+saved.title+".");
  });
}
async function compareExperiments(){
  $("comparePanel").hidden=true;
  await withArchive(async()=>{
    const a=$("compareA").value,b=$("compareB").value;
    if(!a||!b||a===b)throw new Error("Choose two different saved experiments.");
    const [x,y]=await Promise.all([loadExperiment(a),loadExperiment(b)]);
    const ra=x.item.receipt,rb=y.item.receipt,ma=ra.metrics,mb=rb.metrics;
    set("compareTitleA",x.item.title);set("compareTitleB",y.item.title);
    const rows=$("compareRows");rows.replaceChildren();
    const metrics=[
      ["Seed",ra.seed,rb.seed],["Generations",ra.ticks,rb.ticks],
      ["Initial population",x.replay.history[0],y.replay.history[0]],
      ["Final population",ma.population,mb.population],
      ["Final entropy",ma.entropy.toFixed(3),mb.entropy.toFixed(3)],
      ["Final births / deaths",ma.births+" / "+ma.deaths,mb.births+" / "+mb.deaths],
      ["Replay check","MATCH","MATCH"]
    ];
    for(const metric of metrics){const row=document.createElement("tr");metric.forEach(v=>appendCell(row,v));rows.append(row)}
    set("compareNotice","Final cell hashes "+(ra.final_sha256===rb.final_sha256?"match.":"differ.")+
      " Both runs were independently replayed from their initial state.");
    $("comparePanel").hidden=false;
  });
}
function renderManifest(data){
  manifestResult=data;$("exportManifest").disabled=false;$("manifestTable").hidden=false;
  const rows=$("manifestRows");rows.replaceChildren();
  if(data.schema==="neuroswarm.release-manifest.v1"){
    label("manifestStatus","BUILT","mint");
    set("manifestSummary",data.entries.length+" artifacts hashed locally. No expected manifest was compared.");
    for(const e of data.entries){
      const row=document.createElement("tr");appendCell(row,e.name);
      appendCell(row,e.bytes.toLocaleString());appendCell(row,e.sha256).className="digest-cell";rows.append(row);
    }
  }else{
    const match=data.status==="MATCH";label("manifestStatus",data.status,match?"mint":"amber");
    const tally={MATCH:0,MISMATCH:0,MISSING:0,UNEXPECTED:0};
    for(const e of data.entries){
      tally[e.status]++;const row=document.createElement("tr");
      appendCell(row,e.name);appendCell(row,e.observed?e.observed.bytes.toLocaleString():"—");
      appendCell(row,e.status).className=e.status==="MATCH"?"ok-text":"warning-text";rows.append(row);
    }
    set("manifestSummary",tally.MATCH+" match · "+tally.MISMATCH+" mismatch · "+
      tally.MISSING+" missing · "+tally.UNEXPECTED+" unexpected");
  }
}
function clearManifestResult(){
  manifestResult=null;$("exportManifest").disabled=true;$("manifestTable").hidden=true;
  label("manifestStatus","NOT RUN");notice("manifestError","");set("manifestSummary","");
}
async function runManifest(compare){
  if(manifestBusy)return;manifestBusy=true;manifestResult=null;
  $("buildManifest").disabled=true;$("verifyManifest").disabled=true;$("exportManifest").disabled=true;
  $("manifestArtifacts").disabled=true;$("expectedManifest").disabled=true;
  $("manifestTable").hidden=true;notice("manifestError","");set("manifestSummary","");
  label("manifestStatus","HASHING");
  try{
    let expected=null;
    if(compare){
      const file=$("expectedManifest").files[0];
      if(!file)throw new Error("Select a previously trusted manifest JSON file.");
      if(file.size>64*1024)throw new Error("Manifest exceeds 64 KiB.");
      expected=validateManifest(parseStrictJSON(await file.text(),{integerOnly:true,maxChars:64*1024}));
    }
    const observed=await buildManifest($("manifestArtifacts").files);
    renderManifest(compare?compareManifests(expected,observed):observed);
  }catch(err){label("manifestStatus","NOT RUN");notice("manifestError",err)}
  finally{manifestBusy=false;$("buildManifest").disabled=false;$("verifyManifest").disabled=false;
    $("manifestArtifacts").disabled=false;$("expectedManifest").disabled=false}
}
async function importWorld(){
  stopWorld();$("importWorld").disabled=true;notice("worldError","");set("replayResult","");
  try{
    const file=$("worldReceipt").files[0];if(!file)throw new Error("Select an exported experiment.");
    if(file.size>256*1024)throw new Error("Experiment receipt exceeds 256 KiB.");
    const decoded=parseStrictJSON(await file.text(),{maxChars:256*1024});
    const result=await replayVirtualReceipt(decoded);
    applyReplay(result);set("replayResult","Replay matched all recorded final cells, checksums and metrics.");
  }catch(err){notice("worldError",err)}
  finally{$("importWorld").disabled=false}
}
function go(to){
  if(page==="lab"&&to!=="lab")stopWorld();
  page=to;
  window.scrollTo(0,0);
  for(const s of document.querySelectorAll(".page"))s.hidden=s.id!==page;
  for(const nav of document.querySelectorAll("[data-page]")){
    nav.classList.toggle("active",nav.dataset.page===page);
    if(nav.dataset.page===page)nav.setAttribute("aria-current","page");
    else nav.removeAttribute("aria-current");
  }
  requestAnimationFrame(()=>{if(page==="bench")plotBench();if(page==="lab")renderWorld()});
}
document.querySelectorAll("[data-page]").forEach(n=>n.addEventListener("click",()=>go(n.dataset.page)));
$("runBench").addEventListener("click",runBench);
$("exportBench").addEventListener("click",()=>{if(bench)download("neuroswarm-bench-fixture.json",bench)});
$("density").addEventListener("input",()=>set("densityLabel",$("density").value+"%"));
$("newWorld").addEventListener("click",newWorld);
$("playWorld").addEventListener("click",startWorld);
$("stepWorld").addEventListener("click",()=>{stopWorld();advance()});
$("resetWorld").addEventListener("click",()=>{stopWorld();notice("worldError","");world=copyWorld(initial);
  history=[worldMetrics(world).population];renderWorld()});
$("speed").addEventListener("change",()=>{if(timer!==null){stopWorld();startWorld()}});
$("exportWorld").addEventListener("click",exportWorld);
$("importWorld").addEventListener("click",importWorld);
$("saveExperiment").addEventListener("click",saveCurrentExperiment);
$("refreshArchive").addEventListener("click",()=>withArchive(refreshArchive));
$("compareRuns").addEventListener("click",compareExperiments);
$("buildManifest").addEventListener("click",()=>runManifest(false));
$("verifyManifest").addEventListener("click",()=>runManifest(true));
$("manifestArtifacts").addEventListener("change",clearManifestResult);
$("expectedManifest").addEventListener("change",clearManifestResult);
$("exportManifest").addEventListener("click",()=>{if(manifestResult)download(manifestResult.schema==="neuroswarm.release-manifest.v1"?"neuroswarm-release-manifest.json":"neuroswarm-release-verification.json",manifestResult)});
$("worldCanvas").addEventListener("click",ev=>{
  if(world.tick!==0||timer!==null)return;
  const rect=ev.currentTarget.getBoundingClientRect(),x=Math.floor((ev.clientX-rect.left)/rect.width*world.width),
    y=Math.floor((ev.clientY-rect.top)/rect.height*world.height);
  if(x<0||x>=world.width||y<0||y>=world.height)return;
  world=toggleCell(world,x,y);initial=copyWorld(world);history=[worldMetrics(world).population];renderWorld();
});
$("inspectLedger").addEventListener("click",()=>inspectLedger(false));$("sampleLedger").addEventListener("click",()=>inspectLedger(true));$("clearLedger").addEventListener("click",clearLedger);
$("exportLedger").addEventListener("click",()=>{if(ledger)download("neuroswarm-maintenance-report.json",ledger)});
$("hashArtifact").addEventListener("click",hashArtifact);$("clearArtifact").addEventListener("click",clearArtifact);
$("exportArtifact").addEventListener("click",()=>{if(artifact)download("neuroswarm-service-evidence.json",artifact)});
window.addEventListener("resize",()=>{if(page==="bench")plotBench();if(page==="lab")renderWorld()});
window.addEventListener("pagehide",stopWorld);
runBench();newWorld();withArchive(refreshArchive);

