import hashlib
import http.client
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

from civilian.maintenance_ledger import initialize, append
from civilian.studio.evidence import evidence
from civilian.studio.server import StudioHandler, StudioServer


class StudioTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = StudioServer(("127.0.0.1", 0), StudioHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "ledger.json"
        first = initialize(self.path, "synthetic")
        self.receipt = append(self.path, {
            "record_id":"r1", "recorded_at":"2026-12-24T06:00:00Z",
            "event_type":"asset_registered",
            "data":{"asset_id":"a1","asset_model":"Training fixture"},
        }, expected_head=first["head"])

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        headers = dict(headers or {})
        if body is not None:
            headers.setdefault("Content-Type", "application/json")
        try:
            conn.request(method,path,body,headers)
            response=conn.getresponse()
            return response.status,response.read(),dict(response.getheaders())
        finally:
            conn.close()

    def test_index_assets_and_status(self):
        for path in ("/", "/styles.css", "/app.mjs", "/engines.mjs", "/archive.mjs", "/manifest.mjs", "/ledger.mjs", "/strict_json.mjs"):
            status, body, headers = self.request("GET",path)
            self.assertEqual(status,200)
            self.assertTrue(body)
            self.assertIn("default-src 'none'",headers["Content-Security-Policy"])
            self.assertEqual(headers["Cache-Control"],"no-store")
        status,body,_=self.request("GET","/api/status")
        self.assertEqual(status,200)
        self.assertFalse(json.loads(body)["aircraft_connected"])
        self.assertEqual(self.request("GET","/../server.py")[0],404)

    def test_ledger_import_and_checkpoint(self):
        payload=json.dumps({"ledger_text":self.path.read_text(),"expected_head":self.receipt["head"]})
        status,body,_=self.request("POST","/api/ledger/report",payload)
        self.assertEqual(status,200)
        data=json.loads(body)
        self.assertEqual(data["assets"],1)
        self.assertTrue(data["external_checkpoint_checked"])
        self.assertFalse(data["airworthiness_assessed"])
        self.assertFalse(data["evidence_verified"])

    def test_reject_wrong_checkpoint_and_duplicate_json(self):
        wrong=json.dumps({"ledger_text":self.path.read_text(),"expected_head":"0"*64})
        self.assertEqual(self.request("POST","/api/ledger/report",wrong)[0],422)
        bad=json.dumps({"ledger_text":'{"schema":"a","schema":"b"}',"expected_head":None})
        self.assertEqual(self.request("POST","/api/ledger/report",bad)[0],422)

    def test_reject_nonlocal_site_hosts_and_origin(self):
        self.assertEqual(self.request("GET","/",headers={"Host":"external.example"})[0],403)
        self.assertEqual(self.request("GET","/",headers={"Origin":"https://external.example"})[0],403)
        body=json.dumps({"ledger_text":self.path.read_text(),"expected_head":None})
        self.assertEqual(self.request("POST","/api/ledger/report",body,
                                      {"Origin":"https://external.example"})[0],403)

    def test_reject_wrong_content_type_and_shape(self):
        self.assertEqual(self.request("POST","/api/ledger/report","hello",{"Content-Type":"text/plain"})[0],415)
        self.assertEqual(self.request("POST","/api/ledger/report","[]")[0],422)
        self.assertEqual(self.request("POST","/api/ledger/report",'{"ledger_text":10,"expected_head":null}')[0],422)
        self.assertEqual(self.request("POST","/api/ledger/report","{}")[0],422)

    def test_no_artifact_or_ledger_writes_from_server(self):
        before=self.path.read_bytes()
        payload=json.dumps({"ledger_text":self.path.read_text(),"expected_head":None})
        self.assertEqual(self.request("POST","/api/ledger/report",payload)[0],200)
        self.assertEqual(self.path.read_bytes(),before)
        self.assertEqual(self.request("POST","/api/actuate","{}")[0],404)

    def test_service_evidence_known_vector_and_mismatch_exit(self):
        artifact=Path(self.tmp.name)/"artifact.txt"
        artifact.write_bytes(b"abc")
        sha=hashlib.sha256(b"abc").hexdigest()
        r=evidence(artifact,expected=sha)
        self.assertEqual(r["comparison"],"MATCH")
        self.assertFalse(r["chain_anchored"])
        self.assertEqual(r["sha256"],sha)
        run=subprocess.run([sys.executable,"-m","civilian.studio.evidence",str(artifact),
                            "--expected","0"*64],capture_output=True,text=True)
        self.assertEqual(run.returncode,3)
        self.assertEqual(json.loads(run.stdout)["comparison"],"MISMATCH")

