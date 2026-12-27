# NeuroSwarm Studio 0.3 — Civilian browser alpha

A working, self-contained browser application for civilian robotics document
fixtures, virtual collective behavior research, maintenance record inspection,
and defensive release-integrity evidence. It deliberately has no connection to
aircraft, live flight systems, remote cyber tools, blockchain networks, or
external edge nodes.

## Start Studio

From the repository root, using Python 3.10 or newer:

```sh
python -m civilian.studio
```

Open **http://127.0.0.1:8765** in a modern browser on the same computer. To use a
different local port, pass `--port 8766`. No dependencies, API credentials,
external model providers, hosting account, or network setup are required.
Stop the local server with Ctrl+C. Studio is not exposed on your LAN or the
public Internet.

## Static HTTPS preview
The `web/` folder is a standalone, dependency-free website. The same browser
engines run in the loopback workspace and an HTTPS static preview; no server
functions or external API credentials are needed. The Vercel configuration
restricts outgoing connections and disables indexing. Browser Web Crypto
requires HTTPS or a trusted loopback origin. Preview archives are scoped to that
browser origin; export experiments before moving between preview URLs.
Only the `web/` folder is deployed, not the rest of the repository.

## Workspaces

| Workspace | Actual implementation | Evidence boundary |
|---|---|---|
| Robotics bench | Deterministic synthetic normalized records; complete, missing, duplicate and malformed document-test fixtures; interactive chart, JSON export | **SYNTHETIC** — document-validation tests, not physical flight simulation or a hardware acceptance test |
| Intelligence lab | Abstract, finite Game of Life cellular world; configurable seed/density/heartbeat; edit initial symbols, run/pause/step/reset; population, entropy and changes; exported initial and final cells; import and independently replay up to 2,000 generations; explicit browser-local experiment archive and replay-verified comparison | **SYNTHETIC** — emergent virtual patterns, not aircraft positions, trajectories, mission planning or a trained model |
| Fleet records | Imports up to 4 MiB of the existing maintenance ledger and uses a browser-local strict JSON/schema/hash-chain verifier compatible with Python; optional independent checkpoint; synthetic sample and report download | **LOCAL, READ-ONLY** — operator documentation is not independent evidence or airworthiness certification |
| Service evidence | Browser-local SHA-256 artifact hashes, optional known checksum comparison, portable JSON; independent headless Python CLI; multi-file local release manifest verification | **LOCAL** — no active security scanning, external identity verification, chain submission, edge dispatch or provider connection |

The virtual lab has 44 × 26 = 1,144 abstract cells. The default 873 ms
heartbeat is a configurable visualization cadence, not a real-time guarantee.
The standard B3/S23 rule gives a reproducible educational model of emergent
patterns. The receipt captures both state hashes and metrics; re-import
recomputes every generation and rejects mismatched final cells or metrics.
The experiment does not claim consciousness or aircraft coordination.

## Local research archive
Save up to 25 explicitly named virtual experiments in IndexedDB within the
current browser profile. A receipt must replay successfully before it is
saved. Saved experiments can be reopened, exported, deleted, or compared in
pairs, with both runs independently replayed before comparison. A page reload
on the same origin retains the archive if the browser supports IndexedDB.
There is no sync, account, encryption, backup guarantee, or cross-origin
migration. Export important runs separately. Browser data clearing, private
sessions, changing host/port, or storage eviction may remove or hide the archive.
Only abstract virtual-world data is saved; fleet and service inputs are not.

## Edge and blockchain service evidence

The browser and Python CLI share `neuroswarm.service-evidence.v1`:

```sh
python -m civilian.studio.evidence path/to/artifact.bin --expected EXPECTED_SHA256
```

The CLI streams a regular local file (maximum 32 MiB) and outputs JSON. Exit
codes: 0 on successful hashing with matching or absent expected digest, 2 on
invalid input or I/O failure, and 3 on checksum mismatch. A report may be
redirected into a local JSON file by the operator.

Portable receipt fields include artifact name, byte count, SHA-256, optional
expected SHA-256, comparison, and local timestamp. The receipt explicitly has
`external_identity_verified: false`, `chain_anchored: false` and
`chain_transaction: null`. It is suitable as an **offline evidence format**
for independently developed local release workflows; it is not a chain
transaction, signature, publisher identity, or proof of authenticity. Obtain
the expected checksum from a separately trusted source.

## Local release manifests

Studio can also build a versioned checksum manifest from 1–32 explicitly
selected local files. Each ASCII basename must be unique; files are limited to
32 MiB each and 128 MiB in total. Comparison with a separately trusted baseline
manifest distinguishes matching, changed, missing and unexpected filenames.
The manifest schema and comparison output work in the browser and Python CLI.

```sh
python -m civilian.studio.manifest build app.bin config.json > release.json
python -m civilian.studio.manifest verify --manifest release.json app.bin config.json
```

These commands take local file paths explicitly supplied by the operator; they
do not find, scan, upload, or dispatch files on remote systems. Exit 0 indicates
a matching set, exit 3 a mismatch, and exit 2 invalid input or I/O error.
The manifest is unsigned; protect baseline files independently. Verification
does not establish publisher identity, code safety, or blockchain inclusion.

## Data handling

Files selected in Service evidence remain in browser memory and are never
uploaded. The fleet ledger is verified entirely in the browser and is neither uploaded nor persisted. The optional local Python endpoint remains available to local clients. Data and experiments are in-memory by default; operators must explicitly save a virtual experiment to the local archive or download reports to retain them. No authentication,
encryption at rest, multi-tenant deployment, external API, or hardware safety
certification is provided. The server uses an exact static-file allowlist,
origin/host checks, a restrictive CSP, request limits, and no CORS permissions.
Keep this service bound to loopback. A malicious local process is outside this
alpha's security model.

## Verification

```sh
python -m unittest discover -s civilian/maintenance_ledger/tests -v
python -m unittest discover -s civilian/studio/tests -p 'test_*.py' -v
node --test civilian/studio/tests/*.test.mjs
```

Browser smoke (development dependency only; requires installed Playwright and
Chromium, optionally specify its executable via `CHROMIUM_PATH`):

```sh
python -m civilian.studio.tests.browser_smoke
```

The browser suite executes desktop and 390px mobile navigation, bench
fixture fault injection and export, virtual stepping/timed run/reset/export/
verified replay, explicit archive save/reload/compare/open/delete, ledger import/checkpoint failure, artifact SHA-256 comparison and receipt download, and multi-file manifest build/match/mismatch. Tests use synthetic records only.

## Architecture

- `server.py`: local HTTP app, static assets and read-only ledger report endpoint.
- `web/engines.mjs`: pure, deterministic fixture and virtual-world engines,
  Web Crypto SHA-256 receipts, descriptive population history and replay verification.
- `web/ledger.mjs`, `web/strict_json.mjs`: browser-only document verification, duplicate-key rejection and Python-compatible canonical digests.
- `web/vercel.json`: static preview security headers.
- `web/app.mjs`: responsive Studio controls, canvas visualization, local import
  and export.
- `web/archive.mjs`: browser-local IndexedDB archive with replay validation.
- `web/manifest.mjs`, `manifest.py`: portable offline release manifests and exact set comparison.
- `evidence.py`: headless offline artifact receipt CLI, uses Python stdlib.
- `../maintenance_ledger/`: previously implemented independent document ledger.

No existing CHIMERIA or drone-control subsystem is modified by this module.

