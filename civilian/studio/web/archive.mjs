// Local browser storage for explicitly saved abstract virtual experiments.
import {replayVirtualReceipt} from "./engines.mjs";

export const ARCHIVE_LIMIT = 25;
const DB = "neuroswarm-virtual-research";
const STORE = "experiments";

function openDatabase(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE,{keyPath:"id"});
    req.onerror=()=>reject(req.error||new Error("Local archive unavailable"));
    let blocked=false;
    req.onblocked=()=>{blocked=true;reject(new Error("Close other Studio tabs and retry"))};
    req.onsuccess=()=>{
      const db=req.result;
      if(blocked){db.close();return}
      db.onversionchange=()=>db.close();
      resolve(db);
    };
  });
}

async function transaction(mode,action){
  const db=await openDatabase();
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,mode);
      let output, failure;
      const fail=err=>{failure=err;try{tx.abort()}catch{}};
      const success=value=>{output=value};
      tx.oncomplete=()=>resolve(output);
      tx.onerror=()=>reject(failure||tx.error||new Error("Archive operation failed"));
      tx.onabort=()=>reject(failure||tx.error||new Error("Archive operation aborted"));
      try{action(tx.objectStore(STORE),success,fail)}catch(err){fail(err)}
    });
  } finally{db.close()}
}

function cleanTitle(title){
  if(typeof title!=="string") throw new Error("Enter an experiment name");
  title=title.trim();
  if(!title||title.length>80||/[\x00-\x1f\x7f]/.test(title))
    throw new Error("Experiment name must be 1–80 printable characters");
  return title;
}

export async function prepareArchiveRecord(title,receipt){
  title=cleanTitle(title);
  // Never archive a receipt whose final state does not replay.
  const snapshot=structuredClone(receipt);
  await replayVirtualReceipt(snapshot);
  return {id:crypto.randomUUID(),title,saved_at:new Date().toISOString(),receipt:snapshot};
}
export async function saveExperiment(title,receipt){
  const item=await prepareArchiveRecord(title,receipt);
  return transaction("readwrite",(store,done,fail)=>{
    const count=store.count();
    count.onsuccess=()=>{
      if(count.result>=ARCHIVE_LIMIT){fail(new Error("Archive is full (25 experiments). Export and delete one before saving."));return}
      const add=store.add(item);add.onsuccess=()=>done(item);
    };
  });
}

export function sortArchiveRecords(records){
  if(!Array.isArray(records)||records.length>ARCHIVE_LIMIT)throw new Error("Invalid local archive");
  for(const record of records){
    if(!record||typeof record.id!=="string"||typeof record.saved_at!=="string"||
       !Number.isFinite(Date.parse(record.saved_at))||!Number.isInteger(record.receipt?.ticks)||
       !Number.isInteger(record.receipt?.metrics?.population)){
      throw new Error("Invalid saved experiment metadata");
    }
    cleanTitle(record.title);
  }
  return records.slice().sort((a,b)=>b.saved_at.localeCompare(a.saved_at)||b.id.localeCompare(a.id));
}
export function listExperiments(){
  return transaction("readonly",(store,done,fail)=>{
    const get=store.getAll();
    get.onsuccess=()=>{try{done(sortArchiveRecords(get.result))}catch(err){fail(err)}};
  });
}

export async function loadExperiment(id){
  const item=await transaction("readonly",(store,done)=>{
    const get=store.get(id);get.onsuccess=()=>done(get.result);
  });
  if(!item)throw new Error("Saved experiment no longer exists");
  cleanTitle(item.title);
  const replay=await replayVirtualReceipt(item.receipt);
  return {item,replay};
}

export function deleteExperiment(id){
  return transaction("readwrite",(store,done)=>{
    const req=store.delete(id);req.onsuccess=()=>done(true);
  });
}
