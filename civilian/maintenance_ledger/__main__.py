"""Offline CLI. All inputs and outputs stay in local files or stdout."""

import argparse
import json
import sys

from .ledger import LedgerError, append, initialize, load_json, report, verify


def main(argv=None):
    parser = argparse.ArgumentParser(description="Civilian maintenance document ledger (no flight authorization)")
    commands = parser.add_subparsers(dest="command", required=True)
    init = commands.add_parser("init")
    init.add_argument("ledger")
    init.add_argument("--kind", choices=["synthetic", "operator_documented"], required=True)
    add = commands.add_parser("append")
    add.add_argument("ledger")
    add.add_argument("event", help="JSON file containing a document event")
    add.add_argument("--expected-head", required=True)
    for name in ("verify", "report"):
        query = commands.add_parser(name)
        query.add_argument("ledger")
        query.add_argument("--expected-head")
    args = parser.parse_args(argv)
    try:
        if args.command == "init":
            result = initialize(args.ledger, args.kind)
        elif args.command == "append":
            result = append(args.ledger, load_json(args.event), expected_head=args.expected_head)
        elif args.command == "verify":
            result = verify(load_json(args.ledger), expected_head=args.expected_head)
        else:
            result = report(load_json(args.ledger), expected_head=args.expected_head)
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return 0
    except (LedgerError, OSError) as exc:
        print(f"maintenance-ledger: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
