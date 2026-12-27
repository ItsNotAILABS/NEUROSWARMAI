// Browser-local verification of the civilian maintenance document ledger.
// No vehicle commands, upload, persistence, or airworthiness assessment.
import {sha256} from "./engines.mjs";
import {parseStrictJSON} from "./strict_json.mjs";
export const LEDGER_SCHEMA="neuroswarm.civilian.maintenance-ledger.v1";
export const MAX_LEDGER_BYTES=4*1024*1024;
const KINDS=new Set(["synthetic","operator_documented"]);
const OUTCOMES=new Set(["documented","incomplete","issue_recorded"]);
const eventFields={
  asset_registered:["asset_id","asset_model"],
  inspection_recorded:["asset_id","document_ref","outcome"],
  maintenance_recorded:["asset_id","document_ref","description"]
};
const encoder=new TextEncoder();
function requireKeys(value,keys,label){
  if(!value||typeof value!=="object"||Array.isArray(value)||
     Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))
    throw new Error("Invalid fields: "+label);
}
function id(value,label){
  if(typeof value!=="string"||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value)||/[\r\n]/.test(value))
    throw new Error("Invalid identifier: "+label);
}
function content(value,label,limit){
  const whitespace=/^[\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/u;
  if(typeof value!=="string"||whitespace.test(value)||[...value].length>limit)
    throw new Error("Invalid text: "+label);
  for(const character of value){
    const code=character.codePointAt(0);
    if(code<32||code===127||(code>=0xd800&&code<=0xdfff))throw new Error("Invalid control character: "+label);
  }
}
function timestamp(value){
  if(typeof value!=="string"||value.length!==20||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)||value.startsWith("0000"))
    throw new Error("recorded_at must be UTC YYYY-MM-DDTHH:MM:SSZ");
  const time=Date.parse(value);
  if(!Number.isFinite(time)||new Date(time).toISOString()!==value.slice(0,-1)+".000Z")
    throw new Error("Invalid recorded_at");
}
function canonical(obj){
  if(obj===null||typeof obj!=="object")return JSON.stringify(obj);
  if(Array.isArray(obj))return "["+obj.map(canonical).join(",")+"]";
  return "{"+Object.keys(obj).sort().map(k=>JSON.stringify(k)+":"+canonical(obj[k])).join(",")+"}";
}
const digest=obj=>sha256(encoder.encode(canonical(obj)));

export async function verifyLedgerJSON(source,expectedHead=null){
  if(typeof source!=="string"||encoder.encode(source).byteLength>MAX_LEDGER_BYTES)
    throw new Error("Ledger exceeds 4 MiB");
  const ledger=parseStrictJSON(source,{integerOnly:true});
  requireKeys(ledger,["schema","dataset_kind","records"],"ledger");
  if(ledger.schema!==LEDGER_SCHEMA||!KINDS.has(ledger.dataset_kind))throw new Error("Unsupported ledger schema or dataset kind");
  if(!Array.isArray(ledger.records)||ledger.records.length>10000)throw new Error("Invalid records or record limit exceeded");
  let head=await digest({schema:LEDGER_SCHEMA,dataset_kind:ledger.dataset_kind}),last="";
  const assets=new Map(),ids=new Set();
  for(const [index,record] of ledger.records.entries()){
    requireKeys(record,["sequence","previous_hash","event","hash"],"record");
    if(!Number.isSafeInteger(record.sequence)||record.sequence!==index+1)throw new Error("Invalid record sequence");
    if(record.previous_hash!==head)throw new Error("Broken previous_hash link");
    const event=record.event;
    requireKeys(event,["record_id","recorded_at","event_type","data"],"event");
    id(event.record_id,"record_id");if(ids.has(event.record_id))throw new Error("Duplicate record_id");
    timestamp(event.recorded_at);
    if(event.recorded_at<last)throw new Error("recorded_at must not move backwards");
    const kind=event.event_type;
    if(typeof kind!=="string"||!Object.hasOwn(eventFields,kind))throw new Error("Unknown event_type");
    const data=event.data;
    requireKeys(data,eventFields[kind],kind);id(data.asset_id,"asset_id");
    if(kind==="asset_registered"){
      if(assets.has(data.asset_id))throw new Error("Asset already registered");
      content(data.asset_model,"asset_model",120);
    }else{
      if(!assets.has(data.asset_id))throw new Error("Asset not registered");
      content(data.document_ref,"document_ref",160);
      if(kind==="inspection_recorded"){
        if(!OUTCOMES.has(data.outcome))throw new Error("Invalid inspection outcome");
      }else content(data.description,"description",400);
    }
    head=await digest({sequence:record.sequence,previous_hash:record.previous_hash,event});
    if(record.hash!==head)throw new Error("Record integrity check failed");
    ids.add(event.record_id);last=event.recorded_at;
    if(kind==="asset_registered")assets.set(data.asset_id,{asset_id:data.asset_id,asset_model:data.asset_model,
      inspection_records:0,maintenance_records:0,latest_inspection_outcome:null,latest_inspection_recorded_at:null});
    else if(kind==="inspection_recorded"){
      const asset=assets.get(data.asset_id);asset.inspection_records++;
      asset.latest_inspection_outcome=data.outcome;asset.latest_inspection_recorded_at=event.recorded_at;
    }else assets.get(data.asset_id).maintenance_records++;
  }
  if(expectedHead!==null){
    if(typeof expectedHead!=="string"||expectedHead.length!==64||!/^[a-f0-9]{64}$/.test(expectedHead))
      throw new Error("Expected head must be lowercase SHA-256 hex");
    if(head!==expectedHead)throw new Error("Head does not match external checkpoint");
  }
  return {schema:LEDGER_SCHEMA,dataset_kind:ledger.dataset_kind,records:ledger.records.length,
    assets:assets.size,head,external_checkpoint_checked:expectedHead!==null,
    airworthiness_assessed:false,evidence_verified:false,documentation_only:true,
    asset_documents:[...assets.keys()].sort().map(k=>assets.get(k))};
}

export async function makeSampleLedger(){
  const ledger={schema:LEDGER_SCHEMA,dataset_kind:"synthetic",records:[]};
  let head=await digest({schema:LEDGER_SCHEMA,dataset_kind:"synthetic"});
  const events=[
    {record_id:"sample-001",recorded_at:"2026-01-01T00:00:00Z",event_type:"asset_registered",
      data:{asset_id:"sample-asset",asset_model:"Civilian training fixture"}},
    {record_id:"sample-002",recorded_at:"2026-01-01T00:01:00Z",event_type:"inspection_recorded",
      data:{asset_id:"sample-asset",document_ref:"synthetic-document",outcome:"documented"}}
  ];
  for(const event of events){
    const core={sequence:ledger.records.length+1,previous_hash:head,event};
    head=await digest(core);ledger.records.push({...core,hash:head});
  }
  return JSON.stringify(ledger,null,2);
}
