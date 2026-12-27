import test from "node:test";
import assert from "node:assert/strict";
import {buildManifest,validateManifest,compareManifests,MANIFEST_SCHEMA} from "../web/manifest.mjs";
const file=(name,data)=>new File([data],name);
test("manifest checks known vector and deterministic name ordering",async()=>{
 const actual=await buildManifest([file("b.txt","abc"),file("a.txt","")]);
 assert.equal(actual.schema,MANIFEST_SCHEMA);
 assert.deepEqual(actual.entries.map(e=>e.name),["a.txt","b.txt"]);
 assert.equal(actual.entries[1].sha256,"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
 assert.equal(actual.entries[1].bytes,3);
});
test("exact set comparison detects changed, missing and unexpected files",async()=>{
 const a=await buildManifest([file("a.txt","abc"),file("b.txt","b"),file("c.txt","c")]);
 const b=await buildManifest([file("a.txt","abc"),file("b.txt","B"),file("d.txt","d")]);
 const r=compareManifests(a,b);
 assert.equal(r.status,"MISMATCH");
 assert.deepEqual(r.entries.map(e=>e.status),["MATCH","MISMATCH","MISSING","UNEXPECTED"]);
 assert.equal(r.chain_anchored,false);assert.equal(r.external_identity_verified,false);
 assert.equal(compareManifests(a,a).status,"MATCH");
});
test("reject duplicate basenames, paths, oversized or malformed entries",async()=>{
 await assert.rejects(buildManifest([file("a","x"),file("a","y")]),/Duplicate/);
 await assert.rejects(buildManifest([]),/1–32/);
 const good={schema:MANIFEST_SCHEMA,entries:[{name:"a",bytes:0,sha256:"0".repeat(64)}]};
 for(const entry of [{name:"../a"},{name:"a "},{bytes:-1},{bytes:2**26},{sha256:"BAD"}]){
   assert.throws(()=>validateManifest({...good,entries:[{...good.entries[0],...entry}]}));
 }
 assert.throws(()=>validateManifest({...good,entries:Array(33).fill(good.entries[0])}));
 assert.throws(()=>validateManifest({...good,extra:true}));
});
