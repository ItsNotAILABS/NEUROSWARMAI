"""Offline artifact evidence for local release and edge-service workflows."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import stat
import sys
from datetime import datetime, timezone
from pathlib import Path

MAX_BYTES = 32 * 1024 * 1024
HEX = re.compile(r"[a-f0-9]{64}\Z")
SCHEMA = "neuroswarm.service-evidence.v1"


def evidence(path, *, expected="", now=None):
    """Hash one regular local file, without reading any external service."""
    path = Path(path)
    name = path.name
    if not name or len(name) > 255 or any(ord(c) < 32 or ord(c) == 127 or
                                         0xD800 <= ord(c) <= 0xDFFF for c in name):
        raise ValueError("Invalid artifact name")
    if not isinstance(expected, str):
        raise ValueError("Invalid expected digest")
    expected = expected.strip().lower()
    if expected and not HEX.fullmatch(expected):
        raise ValueError("Expected digest must have 64 hex characters")
    if not stat.S_ISREG(path.stat().st_mode):
        raise ValueError("Select a regular artifact file")
    digest = hashlib.sha256()
    total = 0
    with path.open("rb") as handle:
        while chunk := handle.read(65536):
            total += len(chunk)
            if total > MAX_BYTES:
                raise ValueError("Artifact exceeds 32 MiB")
            digest.update(chunk)
    checksum = digest.hexdigest()
    timestamp = now or datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    try:
        if not isinstance(timestamp, str) or not re.fullmatch(
            r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z", timestamp
        ):
            raise ValueError("Invalid receipt timestamp")
        datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except (ValueError, TypeError) as exc:
        raise ValueError("Invalid receipt timestamp") from exc
    return {"schema": SCHEMA, "source": "LOCAL_FILE", "artifact_name": name,
            "bytes": total, "sha256": checksum, "expected_sha256": expected or None,
            "comparison": ("MATCH" if expected == checksum else "MISMATCH") if expected else "NOT_COMPARED",
            "recorded_at": timestamp, "external_identity_verified": False,
            "chain_anchored": False, "chain_transaction": None}


def main(argv=None):
    p = argparse.ArgumentParser(description="Generate a portable local SHA-256 evidence receipt")
    p.add_argument("artifact", type=Path)
    p.add_argument("--expected", default="")
    args = p.parse_args(argv)
    try:
        result = evidence(args.artifact, expected=args.expected)
        print(json.dumps(result, indent=2, ensure_ascii=False))
        # A mismatch can be used as a failed local release check in automation.
        return 3 if result["comparison"] == "MISMATCH" else 0
    except (OSError, ValueError) as exc:
        print(f"evidence: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
