"""Local, tamper-evident maintenance documentation for civilian aircraft assets."""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = "neuroswarm.civilian.maintenance-ledger.v1"
KINDS = {"synthetic", "operator_documented"}
EVENTS = {
    "asset_registered": {"asset_id", "asset_model"},
    "inspection_recorded": {"asset_id", "document_ref", "outcome"},
    "maintenance_recorded": {"asset_id", "document_ref", "description"},
}
OUTCOMES = {"documented", "incomplete", "issue_recorded"}
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\Z")
HEX = re.compile(r"[0-9a-f]{64}\Z")
MAX_BYTES = 16 * 1024 * 1024
MAX_RECORDS = 10000


class LedgerError(ValueError):
    """Invalid ledger, record, or conflicting local write."""


def _digest(obj):
    raw = json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _keys(obj, expected, label):
    if not isinstance(obj, dict) or set(obj) != expected:
        raise LedgerError(f"invalid fields: {label}")


def _identifier(value, label):
    if not isinstance(value, str) or not ID.fullmatch(value):
        raise LedgerError(f"invalid identifier: {label}")


def _text(value, label, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise LedgerError(f"invalid text: {label}")
    if any(ord(c) < 32 or ord(c) == 127 or 0xD800 <= ord(c) <= 0xDFFF for c in value):
        raise LedgerError(f"invalid control character: {label}")


def _timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", value
    ):
        raise LedgerError("recorded_at must be UTC YYYY-MM-DDTHH:MM:SSZ")
    try:
        datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError as exc:
        raise LedgerError("invalid recorded_at") from exc


def utc_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _validate_event(event, assets, ids):
    _keys(event, {"record_id", "recorded_at", "event_type", "data"}, "event")
    _identifier(event["record_id"], "record_id")
    if event["record_id"] in ids:
        raise LedgerError("duplicate record_id")
    _timestamp(event["recorded_at"])
    kind = event["event_type"]
    if not isinstance(kind, str) or kind not in EVENTS:
        raise LedgerError("unknown event_type")
    data = event["data"]
    _keys(data, EVENTS[kind], kind)
    asset = data["asset_id"]
    _identifier(asset, "asset_id")
    if kind == "asset_registered":
        if asset in assets:
            raise LedgerError("asset already registered")
        _text(data["asset_model"], "asset_model", 120)
    else:
        if asset not in assets:
            raise LedgerError("asset not registered")
        _text(data["document_ref"], "document_ref", 160)
        if kind == "inspection_recorded":
            if not isinstance(data["outcome"], str) or data["outcome"] not in OUTCOMES:
                raise LedgerError("invalid inspection outcome")
        else:
            _text(data["description"], "description", 400)
    ids.add(event["record_id"])
    if kind == "asset_registered":
        assets.add(asset)


def _header(dataset_kind):
    if not isinstance(dataset_kind, str) or dataset_kind not in KINDS:
        raise LedgerError("dataset_kind must be synthetic or operator_documented")
    return {"schema": SCHEMA, "dataset_kind": dataset_kind}


def verify(ledger, *, expected_head=None):
    """Verify schema, event references, unique IDs and the hash chain."""
    _keys(ledger, {"schema", "dataset_kind", "records"}, "ledger")
    if ledger["schema"] != SCHEMA:
        raise LedgerError("unsupported schema")
    head = _digest(_header(ledger["dataset_kind"]))
    records = ledger["records"]
    if not isinstance(records, list) or len(records) > MAX_RECORDS:
        raise LedgerError("invalid records or record limit exceeded")
    assets, ids = set(), set()
    last_time = ""
    for index, record in enumerate(records, 1):
        _keys(record, {"sequence", "previous_hash", "event", "hash"}, "record")
        if type(record["sequence"]) is not int or record["sequence"] != index:
            raise LedgerError("invalid record sequence")
        if record["previous_hash"] != head:
            raise LedgerError("broken previous_hash link")
        event = record["event"]
        _validate_event(event, assets, ids)
        if event["recorded_at"] < last_time:
            raise LedgerError("recorded_at must not move backwards")
        last_time = event["recorded_at"]
        core = {k: record[k] for k in ("sequence", "previous_hash", "event")}
        head = _digest(core)
        if record["hash"] != head:
            raise LedgerError("record integrity check failed")
    if expected_head is not None:
        if not isinstance(expected_head, str) or not HEX.fullmatch(expected_head):
            raise LedgerError("expected_head must be a lowercase SHA-256 hex string")
        if head != expected_head:
            raise LedgerError("head does not match external checkpoint")
    return {"schema": SCHEMA, "dataset_kind": ledger["dataset_kind"],
            "records": len(records), "assets": len(assets), "head": head,
            "external_checkpoint_checked": expected_head is not None}


def _reject_duplicate_keys(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise LedgerError(f"duplicate JSON key: {key}")
        obj[key] = value
    return obj


def load_json(path):
    with Path(path).open("rb") as f:
        raw = f.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise LedgerError("file exceeds size limit")
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=_reject_duplicate_keys,
                          parse_constant=lambda v: _invalid_constant(v))
    except (UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise LedgerError("invalid UTF-8 JSON") from exc


def _invalid_constant(value):
    raise LedgerError(f"invalid JSON constant: {value}")


@contextmanager
def _exclusive_writer(path):
    lock = path.with_name(path.name + ".lock")
    try:
        fd = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError as exc:
        raise LedgerError("another writer or abandoned lock exists; inspect before removal") from exc
    try:
        os.close(fd)
        yield
    finally:
        lock.unlink(missing_ok=True)


def _atomic_write(path, ledger):
    raw = (json.dumps(ledger, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")
    if len(raw) > MAX_BYTES:
        raise LedgerError("ledger exceeds size limit")
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def initialize(path, dataset_kind):
    """Create an empty ledger, without overwriting an existing file."""
    path = Path(path)
    ledger = {**_header(dataset_kind), "records": []}
    with _exclusive_writer(path):
        if path.exists() or path.is_symlink():
            raise LedgerError("ledger already exists")
        _atomic_write(path, ledger)
    return verify(ledger)


def append(path, event, *, expected_head):
    """Append exactly one validated event using a required optimistic head check."""
    path = Path(path)
    if expected_head is None:
        raise LedgerError("expected_head is required for writes")
    with _exclusive_writer(path):
        ledger = load_json(path)
        before = verify(ledger, expected_head=expected_head)
        if before["records"] >= MAX_RECORDS:
            raise LedgerError("record limit exceeded")
        # A deep copy prevents caller-owned nested objects from entering the chain.
        try:
            event = json.loads(json.dumps(event, allow_nan=False))
        except (ValueError, TypeError, RecursionError) as exc:
            raise LedgerError("event must be valid JSON") from exc
        # Validate before hashing (including text/Unicode and JSON types).
        assets = {r["event"]["data"]["asset_id"] for r in ledger["records"]
                  if r["event"]["event_type"] == "asset_registered"}
        ids = {r["event"]["record_id"] for r in ledger["records"]}
        _validate_event(event, assets, ids)
        core = {"sequence": before["records"] + 1,
                "previous_hash": before["head"], "event": event}
        ledger["records"].append({**core, "hash": _digest(core)})
        receipt = verify(ledger)
        _atomic_write(path, ledger)
    return receipt


def report(ledger, *, expected_head=None):
    """Summarize paperwork only; never determine aircraft airworthiness."""
    receipt = verify(ledger, expected_head=expected_head)
    assets = {}
    for row in ledger["records"]:
        event = row["event"]
        d = event["data"]
        kind = event["event_type"]
        if kind == "asset_registered":
            assets[d["asset_id"]] = {"asset_id": d["asset_id"], "asset_model": d["asset_model"],
                                    "inspection_records": 0, "maintenance_records": 0,
                                    "latest_inspection_outcome": None,
                                    "latest_inspection_recorded_at": None}
        elif kind == "inspection_recorded":
            asset = assets[d["asset_id"]]
            asset["inspection_records"] += 1
            asset["latest_inspection_outcome"] = d["outcome"]
            asset["latest_inspection_recorded_at"] = event["recorded_at"]
        else:
            assets[d["asset_id"]]["maintenance_records"] += 1
    return {**receipt, "airworthiness_assessed": False,
            "evidence_verified": False,
            "documentation_only": True,
            "asset_documents": [assets[k] for k in sorted(assets)]}
