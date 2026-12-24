import test from "node:test";
import assert from "node:assert/strict";
import {makeWorld,stepWorld,virtualReceipt} from "../web/engines.mjs";
import {prepareArchiveRecord,sortArchiveRecords,ARCHIVE_LIMIT} from "../web/archive.mjs";

test("archive validates replay and copies the receipt before storage",async()=>{
 const initial=makeWorld(),receipt=await virtualReceipt(initial,stepWorld(initial));
 const record=await prepareArchiveRecord("  Study A  ",receipt);
 assert.equal(record.title,"Study A");assert.equal(record.receipt.ticks,1);
 assert.notEqual(record.receipt,receipt);
 receipt.final_cells[0]=1-receipt.final_cells[0];
 assert.notDeepEqual(record.receipt.final_cells,receipt.final_cells);
 await assert.rejects(prepareArchiveRecord("Study B",receipt),/checksum mismatch/);
});
test("archive rejects malformed or missing titles",async()=>{
 const w=makeWorld(),receipt=await virtualReceipt(w,w);
 for(const title of ["", " ", "x".repeat(81),"line\nbreak",null])
   await assert.rejects(prepareArchiveRecord(title,receipt));
});
test("archive order is stable and malformed metadata is rejected",async()=>{
 const w=makeWorld(),receipt=await virtualReceipt(w,w);
 const a=await prepareArchiveRecord("A",receipt),b=await prepareArchiveRecord("B",receipt);
 a.saved_at="2026-12-24T00:00:00.000Z";b.saved_at="2026-12-25T00:00:00.000Z";
 assert.deepEqual(sortArchiveRecords([a,b]).map(r=>r.title),["B","A"]);
 assert.throws(()=>sortArchiveRecords([{}]),/metadata/);
 assert.throws(()=>sortArchiveRecords(Array(ARCHIVE_LIMIT+1).fill(a)),/Invalid local archive/);
});
