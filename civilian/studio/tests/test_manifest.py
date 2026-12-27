import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from civilian.studio.manifest import build_manifest, compare_manifests, read_manifest, validate_manifest


class ManifestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.a = self.root / "a.txt"
        self.b = self.root / "b.txt"
        self.a.write_bytes(b"abc")
        self.b.write_bytes(b"b")

    def test_known_vector_and_deterministic_order(self):
        manifest = build_manifest([self.b, self.a])
        self.assertEqual([e["name"] for e in manifest["entries"]], ["a.txt", "b.txt"])
        self.assertEqual(manifest["entries"][0]["sha256"],
                         "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        self.assertEqual(compare_manifests(manifest, manifest)["status"], "MATCH")

    def test_changed_missing_unexpected(self):
        c = self.root / "c.txt"
        c.write_bytes(b"c")
        expected = build_manifest([self.a, self.b, c])
        self.b.write_bytes(b"B")
        d = self.root / "d.txt"
        d.write_bytes(b"d")
        observed = build_manifest([self.a, self.b, d])
        result = compare_manifests(expected, observed)
        self.assertEqual([row["status"] for row in result["entries"]],
                         ["MATCH", "MISMATCH", "MISSING", "UNEXPECTED"])
        self.assertFalse(result["chain_anchored"])

    def test_reject_duplicate_basename_path_and_invalid_entry(self):
        other = self.root / "other"
        other.mkdir()
        duplicate = other / self.a.name
        duplicate.write_bytes(b"duplicate")
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            build_manifest([self.a, duplicate])
        base = build_manifest([self.a])
        for override in ({"name":"../a"}, {"name":"a "}, {"bytes":True}, {"bytes":-1}, {"sha256":"BAD"}):
            with self.assertRaises(ValueError):
                validate_manifest({**base,"entries":[{**base["entries"][0],**override}]})

    def test_manifest_file_and_cli_exit_codes(self):
        file = self.root / "manifest.json"
        command = [sys.executable,"-m","civilian.studio.manifest"]
        r = subprocess.run(command+["build",str(self.a),str(self.b)],capture_output=True,text=True)
        self.assertEqual(r.returncode,0,r.stderr)
        file.write_text(r.stdout)
        self.assertEqual(read_manifest(file),json.loads(r.stdout))
        r = subprocess.run(command+["verify","--manifest",str(file),str(self.a),str(self.b)],
                           capture_output=True,text=True)
        self.assertEqual(r.returncode,0,r.stderr)
        self.b.write_bytes(b"changed")
        r = subprocess.run(command+["verify","--manifest",str(file),str(self.a),str(self.b)],
                           capture_output=True,text=True)
        self.assertEqual(r.returncode,3)
        self.assertEqual(json.loads(r.stdout)["status"],"MISMATCH")
        file.write_text('{"schema":"duplicate","schema":"duplicate","entries":[]}')
        r = subprocess.run(command+["verify","--manifest",str(file),str(self.a)],
                           capture_output=True,text=True)
        self.assertEqual(r.returncode,2)
