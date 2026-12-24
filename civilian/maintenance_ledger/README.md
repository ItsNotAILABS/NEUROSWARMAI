# NeuroSwarm AI — Civilian Maintenance Ledger

An independent, local documentation tool for civilian aircraft maintenance
teams, including environmental surveying, agriculture and infrastructure
inspection businesses. This is a **ground-side administrative subsystem**.
It does not connect to a flight controller, operate a vehicle, generate flight
paths, assess airworthiness, or authorize a mission.

## Status

- **IMPLEMENTED:** versioned JSON ledger, registration and documentation events,
  validation, duplicate prevention, required optimistic write checks,
  tamper-evident hash links, offline reports and CLI.
- **SYNTHETIC:** example records in this guide and automated test fixtures.
- **UNVERIFIED:** operator-provided document references, real aircraft condition,
  regulatory compliance and hardware testing. No live deployment.

Other current repository branches and drone simulation artifacts are independent
of this tool. In particular, the existing script
`scripts/emit_drone_swarm_governance_event.js` constructs eight agent IDs and a
fixed coherence input. Its generated state report is a synthetic harness output,
not proof of operating aircraft.

## Run locally

Requires Python 3.10+ and no external packages. From the repository root:

```sh
python -m civilian.maintenance_ledger init ./maintenance.json --kind synthetic
python -m civilian.maintenance_ledger verify ./maintenance.json
```

Copy the returned head digest and create an event file named `event.json`:

```json
{
  "record_id": "example-001",
  "recorded_at": "2026-12-24T06:00:00Z",
  "event_type": "asset_registered",
  "data": {"asset_id": "sample-asset-01", "asset_model": "Training example"}
}
```

```sh
python -m civilian.maintenance_ledger append ./maintenance.json ./event.json --expected-head YOUR_HEAD_DIGEST
python -m civilian.maintenance_ledger report ./maintenance.json
python -m civilian.maintenance_ledger verify ./maintenance.json --expected-head YOUR_NEW_HEAD_DIGEST
python -m unittest discover -s civilian/maintenance_ledger/tests -v
```

Use a fresh record ID, nondecreasing UTC timestamp and returned head for each
append. The other event schemas are:

| Event | Required data |
|---|---|
| inspection_recorded | asset_id, document_ref, outcome |
| maintenance_recorded | asset_id, document_ref, description |

Allowed inspection outcomes: `documented`, `incomplete`, `issue_recorded`.
These are paperwork classifications, not pass/fail determinations about flight.
Document references are opaque local references; the tool never opens them.
Do not store personal data, location data, restricted material or credentials.

For actual operator documentation, initialize a **separate** ledger with
`--kind operator_documented`. This label describes the operator's declaration
of provenance, not verified evidence. The report never claims independent
verification or aircraft airworthiness.

## Integrity and operational limits

Each record's SHA-256 digest commits to its sequence, predecessor and exact
event. The first predecessor commits to the schema and dataset kind. Save the
latest digest in an independently controlled record if tampering or truncation
must be detectable. A hash chain alone is not a signature, timestamp authority,
authentication or proof of the contents. A party with write access can rewrite
a complete chain and produce a different head.

Writes use an exclusive sibling lock, validated optimistic concurrency and a
same-directory temporary file flushed before replacement. This is a local,
single-ledger utility, not a distributed database. After a crash, inspect the
file and lock before removing an abandoned lock. File durability after sudden
power loss is filesystem-dependent. Keep backups and protect the ledger with
OS access permissions. There is no encryption or user authentication.

The report intentionally presents documentation counts and recorded inspection
outcomes only; it cannot certify, approve, dispatch or control aircraft.

## Studio viewer

The independent [NeuroSwarm Studio](../studio/README.md) provides a local
read-only browser viewer for this ledger, including optional checkpoint
verification and report export.
