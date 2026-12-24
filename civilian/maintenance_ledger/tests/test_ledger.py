import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from civilian.maintenance_ledger.ledger import (
    LedgerError, append, initialize, load_json, report, verify,
)


class LedgerTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "ledger.json"
        self.initial = initialize(self.path, "synthetic")
        self.head = self.initial["head"]

    def event(self, n, kind="asset_registered", data=None, time="2026-12-24T06:00:00Z"):
        return {"record_id": f"r{n}", "recorded_at": time, "event_type": kind,
                "data": data if data is not None else {"asset_id": f"a{n}", "asset_model": "Training fixture"}}

    def add(self, event):
        receipt = append(self.path, event, expected_head=self.head)
        self.head = receipt["head"]
        return receipt

    def test_registration_inspection_and_maintenance_report(self):
        self.add(self.event(1))
        self.add(self.event(2, "inspection_recorded",
                            {"asset_id": "a1", "document_ref": "I-001", "outcome": "issue_recorded"}))
        self.add(self.event(3, "maintenance_recorded",
                            {"asset_id": "a1", "document_ref": "M-001", "description": "Documented work"}))
        result = report(load_json(self.path), expected_head=self.head)
        self.assertEqual(result["records"], 3)
        self.assertEqual(result["dataset_kind"], "synthetic")
        self.assertFalse(result["airworthiness_assessed"])
        self.assertFalse(result["evidence_verified"])
        self.assertEqual(result["asset_documents"][0]["latest_inspection_outcome"], "issue_recorded")
        self.assertEqual(result["asset_documents"][0]["maintenance_records"], 1)

    def test_reject_duplicate_record_and_asset(self):
        self.add(self.event(1))
        with self.assertRaisesRegex(LedgerError, "duplicate record"):
            self.add(self.event(1))
        with self.assertRaisesRegex(LedgerError, "already registered"):
            self.add(self.event(2, data={"asset_id": "a1", "asset_model": "Other"}))

    def test_unknown_asset_rejected_without_write(self):
        before = self.path.read_bytes()
        with self.assertRaisesRegex(LedgerError, "not registered"):
            self.add(self.event(1, "inspection_recorded",
                                {"asset_id": "unknown", "document_ref": "I", "outcome": "documented"}))
        self.assertEqual(self.path.read_bytes(), before)

    def test_reject_unknown_fields_and_events(self):
        bad = self.event(1)
        bad["data"]["unexpected"] = 1
        with self.assertRaises(LedgerError):
            self.add(bad)
        with self.assertRaises(LedgerError):
            self.add(self.event(1, "unknown"))

    def test_invalid_timestamp_and_backdated_record(self):
        with self.assertRaisesRegex(LedgerError, "recorded_at"):
            self.add(self.event(1, time="2026-02-30T06:00:00Z"))
        self.add(self.event(1))
        with self.assertRaisesRegex(LedgerError, "backwards"):
            self.add(self.event(2, time="2026-12-23T06:00:00Z"))
        self.assertEqual(verify(load_json(self.path))["records"], 1)

    def test_stale_head_and_missing_head(self):
        self.add(self.event(1))
        with self.assertRaisesRegex(LedgerError, "checkpoint"):
            append(self.path, self.event(2), expected_head=self.initial["head"])
        with self.assertRaisesRegex(LedgerError, "required"):
            append(self.path, self.event(2), expected_head=None)

    def test_content_edit_hash_fails(self):
        self.add(self.event(1))
        bad = load_json(self.path)
        bad["records"][0]["event"]["data"]["asset_model"] = "Modified"
        with self.assertRaisesRegex(LedgerError, "integrity"):
            verify(bad)

    def test_truncated_chain_requires_external_head(self):
        self.add(self.event(1))
        self.add(self.event(2))
        truncated = load_json(self.path)
        truncated["records"].pop()
        self.assertEqual(verify(truncated)["records"], 1)
        with self.assertRaisesRegex(LedgerError, "checkpoint"):
            verify(truncated, expected_head=self.head)

    def test_provenance_change_detected(self):
        self.add(self.event(1))
        bad = copy.deepcopy(load_json(self.path))
        bad["dataset_kind"] = "operator_documented"
        with self.assertRaisesRegex(LedgerError, "previous_hash"):
            verify(bad)

    def test_invalid_outcome_and_control_characters(self):
        self.add(self.event(1))
        with self.assertRaisesRegex(LedgerError, "outcome"):
            self.add(self.event(2, "inspection_recorded",
                                {"asset_id": "a1", "document_ref": "I", "outcome": "airworthy"}))
        with self.assertRaises(LedgerError):
            self.add(self.event(3, data={"asset_id": "a3", "asset_model": "invalid\ntext"}))

    def test_existing_ledger_and_busy_writer(self):
        with self.assertRaisesRegex(LedgerError, "already exists"):
            initialize(self.path, "operator_documented")
        self.path.with_name("ledger.json.lock").touch()
        with self.assertRaisesRegex(LedgerError, "another writer"):
            self.add(self.event(1))
        self.assertEqual(verify(load_json(self.path))["records"], 0)

    def test_duplicate_json_keys_rejected(self):
        bad = Path(self.dir.name) / "bad.json"
        bad.write_text('{"kind":"one","kind":"two"}')
        with self.assertRaisesRegex(LedgerError, "duplicate JSON key"):
            load_json(bad)

    def test_cli_round_trip_and_error(self):
        event_file = Path(self.dir.name) / "event.json"
        event_file.write_text(json.dumps(self.event(1)))
        base = [sys.executable, "-m", "civilian.maintenance_ledger"]
        result = subprocess.run(base + ["append", str(self.path), str(event_file),
                                      "--expected-head", self.head], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        head = json.loads(result.stdout)["head"]
        result = subprocess.run(base + ["report", str(self.path), "--expected-head", head],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["records"], 1)
        result = subprocess.run(base + ["verify", str(self.path), "--expected-head", "0" * 64],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("checkpoint", result.stderr)


if __name__ == "__main__":
    unittest.main()
