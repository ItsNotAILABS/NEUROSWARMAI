// Offline release manifest. Only user-selected local files are ever read.
import {sha256,MAX_ARTIFACT_BYTES} from "./engines.mjs";
export const MANIFEST_SCHEMA="neuroswarm.release-manifest.v1";
export const MAX_ENTRIES=32,MAX_TOTAL_BYTES=128*1024*1024;
const HEX=/^[0-9a-f]{64}$/;
const NAME=/^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/;
function name(value){
  if(typeof value!=="string"||!NAME.test(value)||value.endsWith(" "))
    throw new Error("Use 1–128 character ASCII artifact basenames; no paths or trailing spaces");
  return value;
}
function validSize(n){
  if(!Number.isSafeInteger(n)||n<0||n>MAX_ARTIFACT_BYTES)throw new Error("Invalid artifact size");
  return n;
}
export function validateManifest(manifest){
  if(!manifest||Object.keys(manifest).sort().join(",")!=="entries,schema"||
     manifest.schema!==MANIFEST_SCHEMA||!Array.isArray(manifest.entries)||
     manifest.entries.length<1||manifest.entries.length>MAX_ENTRIES)
    throw new Error("Invalid release manifest schema or size");
  const seen=new Set();let total=0;
  const entries=manifest.entries.map(e=>{
    if(!e||Object.keys(e).sort().join(",")!=="bytes,name,sha256")throw new Error("Invalid manifest entry");
    const n=name(e.name),bytes=validSize(e.bytes);
    if(typeof e.sha256!=="string"||!HEX.test(e.sha256))throw new Error("Invalid manifest SHA-256");
    if(seen.has(n))throw new Error("Duplicate artifact name: "+n);
    seen.add(n);total+=bytes;
    return {name:n,bytes,sha256:e.sha256};
  }).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  if(total>MAX_TOTAL_BYTES)throw new Error("Manifest exceeds 128 MiB total");
  return {schema:MANIFEST_SCHEMA,entries};
}

export async function buildManifest(files){
  files=Array.from(files);
  if(files.length<1||files.length>MAX_ENTRIES)throw new Error("Select 1–32 artifacts");
  const seen=new Set();let total=0;
  for(const f of files){
    const n=name(f.name);if(seen.has(n))throw new Error("Duplicate artifact name: "+n);
    seen.add(n);total+=validSize(f.size);
  }
  if(total>MAX_TOTAL_BYTES)throw new Error("Selected files exceed 128 MiB total");
  const entries=[];
  for(const f of files){
    const bytes=new Uint8Array(await f.arrayBuffer());
    if(bytes.byteLength!==f.size)throw new Error("Artifact changed while reading");
    entries.push({name:f.name,bytes:bytes.byteLength,sha256:await sha256(bytes)});
  }
  return validateManifest({schema:MANIFEST_SCHEMA,entries});
}

export function compareManifests(expected,observed){
  expected=validateManifest(expected);observed=validateManifest(observed);
  const exp=new Map(expected.entries.map(e=>[e.name,e]));
  const obs=new Map(observed.entries.map(e=>[e.name,e]));
  const names=[...new Set([...exp.keys(),...obs.keys()])].sort();
  const entries=names.map(name=>{
    const a=exp.get(name),b=obs.get(name);
    const status=!a?"UNEXPECTED":!b?"MISSING":
      a.bytes===b.bytes&&a.sha256===b.sha256?"MATCH":"MISMATCH";
    return {name,status,expected:a||null,observed:b||null};
  });
  const status=entries.every(e=>e.status==="MATCH")?"MATCH":"MISMATCH";
  return {schema:"neuroswarm.release-verification.v1",status,entries,
    external_identity_verified:false,chain_anchored:false};
}
