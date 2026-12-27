import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {parseStrictJSON} from "../web/strict_json.mjs";
import {verifyLedgerJSON,makeSampleLedger} from "../web/ledger.mjs";
import {historySummary} from "../web/engines.mjs";

test("strict parser rejects duplicate, maliciously ambiguous and invalid JSON",()=>{
 assert.throws(()=>parseStrictJSON('{"a":1,"a":2}'),/Duplicate/);
 assert.throws(()=>parseStrictJSON('{"nested":{"x":1,"\\u0078":2}}'),/Duplicate/);
 assert.throws(()=>parseStrictJSON('{"a":1.0}',{integerOnly:true}),/number/);
 assert.throws(()=>parseStrictJSON('[1,]'));
 assert.throws(()=>parseStrictJSON('{"a":1} trailing'));
 assert.throws(()=>parseStrictJSON('['.repeat(40)+']'.repeat(40)),/nesting/);
 const safe=parseStrictJSON('{"__proto__":{"x":1}}');
 assert.equal(Object.getPrototypeOf(safe),null);
 assert.equal(safe.__proto__.x,1);
 assert.equal({}.x,undefined);
});
test("synthetic browser ledger is verified and checkpoint rejects alteration",async()=>{
 const raw=await makeSampleLedger(),report=await verifyLedgerJSON(raw);
 assert.equal(report.assets,1);assert.equal(report.records,2);
 assert.equal(report.asset_documents[0].inspection_records,1);
 assert.equal(report.evidence_verified,false);assert.equal(report.airworthiness_assessed,false);
 assert.equal((await verifyLedgerJSON(raw,report.head)).external_checkpoint_checked,true);
 await assert.rejects(verifyLedgerJSON(raw,"0".repeat(64)),/checkpoint/);
 const edited=JSON.parse(raw);edited.records[0].event.data.asset_model="altered";
 await assert.rejects(verifyLedgerJSON(JSON.stringify(edited)),/integrity/);
 await assert.rejects(verifyLedgerJSON(raw.replace('"sequence": 1','"sequence": 1.0')),/number/);
});
test("browser ledger report exactly matches Python implementation for Unicode fixture",async()=>{
 const script=`
import json,tempfile
from pathlib import Path
from civilian.maintenance_ledger import initialize,append,report
from civilian.maintenance_ledger.ledger import load_json
with tempfile.TemporaryDirectory() as folder:
 path=Path(folder)/"ledger.json"
 r=initialize(path,"synthetic")
 for i,kind,data in [
 (1,"asset_registered",{"asset_id":"test","asset_model":"Prueba naïve 🚁"}),
 (2,"inspection_recorded",{"asset_id":"test","document_ref":"inspection-1","outcome":"documented"}),
 (3,"maintenance_recorded",{"asset_id":"test","document_ref":"record-2","description":"Texto Unicode ñ"})]:
  r=append(path,{"record_id":f"r{i}","recorded_at":f"2026-01-01T00:00:0{i}Z","event_type":kind,"data":data},expected_head=r["head"])
 ledger=load_json(path)
 print(json.dumps({"ledger":path.read_text(),"report":report(ledger,expected_head=r["head"])},ensure_ascii=False))
 `;
 const fixture=JSON.parse(execFileSync("python3",["-c",script],{encoding:"utf8"}));
 assert.deepEqual(await verifyLedgerJSON(fixture.ledger,fixture.report.head),fixture.report);
});
test("historical virtual population statistics are descriptive and exact",()=>{
 assert.deepEqual(historySummary([2,8,2]),{minimum:2,maximum:8,mean:4,observations:3});
 assert.throws(()=>historySummary([]));
});
