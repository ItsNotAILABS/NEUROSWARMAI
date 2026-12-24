import test from "node:test";
import assert from "node:assert/strict";
import {makeBenchFixture, inspectFixture, makeWorld, stepWorld, toggleCell, worldMetrics,
  makeEvidence, virtualReceipt, replayVirtualReceipt, sha256} from "../web/engines.mjs";

test("bench fixtures reproducible and well formed",()=>{
  const fixture=makeBenchFixture({seed:12,count:40});
  assert.deepEqual(fixture,makeBenchFixture({seed:12,count:40}));
  assert.equal(inspectFixture(fixture).status,"FORMAT_COMPLETE");
  assert.equal(inspectFixture(fixture).airworthiness_assessed,false);
});
test("missing fixture identifies exactly three records",()=>{
 const r=inspectFixture(makeBenchFixture({scenario:"missing"}));
 assert.equal(r.missing.length,3);assert.equal(r.status,"DOCUMENT_ISSUES");
});
test("duplicate fixture identifies duplicate index",()=>{
 const r=inspectFixture(makeBenchFixture({scenario:"duplicate"}));
 assert.deepEqual(r.duplicates,[7]);assert.equal(r.status,"DOCUMENT_ISSUES");
});
test("malformed fixture rejects null reading",()=>{
 const r=inspectFixture(makeBenchFixture({scenario:"malformed"}));
 assert.deepEqual(r.invalid,[4]);assert.equal(r.status,"DOCUMENT_ISSUES");
});
test("reject invalid fixture parameters and non-synthetic input",()=>{
 assert.throws(()=>makeBenchFixture({count:10}));
 assert.throws(()=>makeBenchFixture({seed:-1}));
 assert.throws(()=>inspectFixture({...makeBenchFixture(),provenance:"LIVE"}));
});
test("virtual world seed and evolution reproducible",()=>{
 let a=makeWorld({seed:987}),b=makeWorld({seed:987});
 assert.deepEqual(a,b);
 for(let i=0;i<20;i++){a=stepWorld(a);b=stepWorld(b)}
 assert.deepEqual(a,b);assert.equal(a.tick,20);
});
test("empty and full density boundary values",()=>{
 const empty=makeWorld({density:0}), full=makeWorld({density:1});
 assert.equal(worldMetrics(empty).population,0);assert.equal(worldMetrics(full).population,1144);
 assert.equal(worldMetrics(empty).entropy,0);
 assert.equal(worldMetrics(full).entropy,0);
});
test("classic three-cell oscillator is a repeatable rule fixture",()=>{
 let world=makeWorld({width:5,height:5,density:0});
 world=toggleCell(world,1,2);world=toggleCell(world,2,2);world=toggleCell(world,3,2);
 const next=stepWorld(world);
 assert.deepEqual(next.cells.flatMap((v,i)=>v?[i]:[]),[7,12,17]);
 assert.deepEqual(stepWorld(next).cells,world.cells);
 assert.equal(next.births,2);assert.equal(next.deaths,2);
 assert.throws(()=>toggleCell(next,1,1));
});
test("virtual experiment records states and checksums",async()=>{
 const initial=makeWorld({seed:27}),current=stepWorld(initial);
 const r=await virtualReceipt(initial,current);
 assert.equal(r.ticks,1);assert.equal(r.provenance,"SYNTHETIC");
 assert.equal(r.initial_sha256,await sha256(new Uint8Array(initial.cells)));
 assert.equal(r.final_sha256,await sha256(new Uint8Array(current.cells)));
});
test("standard SHA-256 test vector and explicit no chain anchor",async()=>{
 const bytes=new TextEncoder().encode("abc");
 const sha="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
 const result=await makeEvidence({name:"artifact.txt",bytes,expected:sha});
 assert.equal(result.sha256,sha);assert.equal(result.comparison,"MATCH");
 assert.equal(result.chain_anchored,false);assert.equal(result.external_identity_verified,false);
 assert.equal((await makeEvidence({name:"a",bytes,expected:"0".repeat(64)})).comparison,"MISMATCH");
 assert.equal((await makeEvidence({name:"a",bytes})).comparison,"NOT_COMPARED");
 await assert.rejects(makeEvidence({name:"a",bytes,expected:"bad"}));
});

test("replay recomputes the final virtual state and rejects tampering",async()=>{
 const initial=makeWorld({seed:23});let current=initial;
 for(let i=0;i<25;i++)current=stepWorld(current);
 const receipt=await virtualReceipt(initial,current);
 const replay=await replayVirtualReceipt(receipt);
 assert.deepEqual(replay.current,current);assert.equal(replay.history.length,26);
 const fake={...receipt,metrics:{...receipt.metrics,population:0}};
 await assert.rejects(replayVirtualReceipt(fake),/metrics mismatch/);
 const cells=receipt.final_cells.slice(); cells[0]=1-cells[0];
 await assert.rejects(replayVirtualReceipt({...receipt,final_cells:cells}),/checksum mismatch/);
 // Even re-hashing modified final bytes cannot make the replay match.
 await assert.rejects(replayVirtualReceipt({...receipt,final_cells:cells,
   final_sha256:await sha256(new Uint8Array(cells))}),/final state mismatch/);
});
