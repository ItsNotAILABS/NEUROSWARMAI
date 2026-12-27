"""Create and compare release manifests from explicitly selected local files."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from civilian.maintenance_ledger.ledger import _reject_duplicate_keys, _invalid_constant
from .evidence import evidence, MAX_BYTES

SCHEMA = "neuroswarm.release-manifest.v1"
MAX_ENTRIES = 32
MAX_TOTAL = 128 * 1024 * 1024
MAX_MANIFEST = 64 * 1024
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._ -]{0,127}\Z")
HEX = re.compile(r"[a-f0-9]{64}\Z")


def _name(value):
    if not isinstance(value, str) or not NAME.fullmatch(value) or value.endswith(" "):
        raise ValueError("Use 1–128 character ASCII artifact basenames; no paths or trailing spaces")
    return value


def validate_manifest(value):
    if (not isinstance(value, dict) or set(value) != {"schema", "entries"} or
            value["schema"] != SCHEMA or not isinstance(value["entries"], list) or
            not 1 <= len(value["entries"]) <= MAX_ENTRIES):
        raise ValueError("Invalid release manifest schema or size")
    seen, entries, total = set(), [], 0
    for e in value["entries"]:
        if not isinstance(e, dict) or set(e) != {"name", "bytes", "sha256"}:
            raise ValueError("Invalid manifest entry")
        name = _name(e["name"])
        if type(e["bytes"]) is not int or not 0 <= e["bytes"] <= MAX_BYTES:
            raise ValueError("Invalid artifact size")
        if not isinstance(e["sha256"], str) or not HEX.fullmatch(e["sha256"]):
            raise ValueError("Invalid manifest SHA-256")
        if name in seen:
            raise ValueError("Duplicate artifact name: " + name)
        seen.add(name)
        total += e["bytes"]
        entries.append(dict(e))
    if total > MAX_TOTAL:
        raise ValueError("Manifest exceeds 128 MiB total")
    return {"schema": SCHEMA, "entries": sorted(entries, key=lambda e: e["name"])}


def build_manifest(paths):
    paths = [Path(p) for p in paths]
    if not 1 <= len(paths) <= MAX_ENTRIES:
        raise ValueError("Select 1–32 artifacts")
    if len({_name(p.name) for p in paths}) != len(paths):
        raise ValueError("Duplicate artifact name")
    total, entries = 0, []
    for path in paths:
        receipt = evidence(path)
        total += receipt["bytes"]
        if total > MAX_TOTAL:
            raise ValueError("Selected files exceed 128 MiB total")
        entries.append({"name": receipt["artifact_name"], "bytes": receipt["bytes"],
                        "sha256": receipt["sha256"]})
    return validate_manifest({"schema": SCHEMA, "entries": entries})


def compare_manifests(expected, observed):
    a = {e["name"]: e for e in validate_manifest(expected)["entries"]}
    b = {e["name"]: e for e in validate_manifest(observed)["entries"]}
    entries = []
    for name in sorted(a.keys() | b.keys()):
        x, y = a.get(name), b.get(name)
        status = ("UNEXPECTED" if x is None else "MISSING" if y is None else
                  "MATCH" if x == y else "MISMATCH")
        entries.append({"name": name, "status": status, "expected": x, "observed": y})
    status = "MATCH" if all(e["status"] == "MATCH" for e in entries) else "MISMATCH"
    return {"schema": "neuroswarm.release-verification.v1", "status": status,
            "entries": entries, "external_identity_verified": False, "chain_anchored": False}


def read_manifest(path):
    with Path(path).open("rb") as f:
        raw = f.read(MAX_MANIFEST + 1)
    if len(raw) > MAX_MANIFEST:
        raise ValueError("Manifest exceeds 64 KiB")
    return validate_manifest(json.loads(raw.decode("utf-8"),
                                       object_pairs_hook=_reject_duplicate_keys,
                                       parse_constant=_invalid_constant))


def main(argv=None):
    parser = argparse.ArgumentParser(description="Local release manifest utility")
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("build")
    build.add_argument("artifacts", nargs="+", type=Path)
    verify = sub.add_parser("verify")
    verify.add_argument("--manifest", required=True, type=Path)
    verify.add_argument("artifacts", nargs="+", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "build":
            result = build_manifest(args.artifacts)
            code = 0
        else:
            expected = read_manifest(args.manifest)
            result = compare_manifests(expected, build_manifest(args.artifacts))
            code = 0 if result["status"] == "MATCH" else 3
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return code
    except (OSError, ValueError, RecursionError) as exc:
        print(f"manifest: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
