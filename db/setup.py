"""Initialize shared PostgreSQL and import old Docker state once, if present."""
from decimal import Decimal, InvalidOperation
import base64
import hashlib
import re
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile


def psql(sql):
    subprocess.run(["psql", "-X", "-v", "ON_ERROR_STOP=1"], input=sql, text=True, check=True)


def json_literal(value):
    encoded = base64.b64encode(json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()).decode("ascii")
    return f"convert_from(decode('{encoded}','base64'),'UTF8')::jsonb"


def bounded(name, default, limit):
    try:
        return min(limit, max(0, int(os.environ.get(name, default))))
    except ValueError:
        raise SystemExit(f"{name} must be an integer")


def legacy_state(root):
    original = root / "trail.sqlite"
    if original.is_file():
        with tempfile.TemporaryDirectory() as work:
            local = Path(work) / original.name
            # The old Node service must be stopped before migration. Copy
            # the WAL with the database to include its committed tail.
            shutil.copyfile(original, local)
            wal = root / "trail.sqlite-wal"
            if wal.is_file():
                shutil.copyfile(wal, Path(work) / wal.name)
            fields = {"session": "sessions", "scans": "visited", "gifts": "gifts", "stall-visits": "stallVisits"}
            state = {key: {} for key in fields.values()}
            with sqlite3.connect(local) as db:
                for kind, key, value in db.execute("SELECT kind, key, value FROM trail_data"):
                    if kind == "meta" and key == "state":
                        state["meta"] = json.loads(value)
                    elif kind in fields:
                        state[fields[kind]][key] = json.loads(value)
            if "meta" in state:
                return state
    old_json = root / "trail.json"
    if old_json.is_file():
        old = json.loads(old_json.read_text())
        gifts = old.get("gifts", {})
        return {key: old.get(key, {}) for key in ("sessions", "visited", "gifts", "stallVisits")} | {
            "meta": {"day": old.get("day"), "carry": old.get("carry", 0), "giftCount": old.get("giftCount",
                sum(len(value) if isinstance(value, list) else int(bool(value)) for value in gifts.values()))}}
    return None


root = Path(__file__).parent
schema = "\n".join((root / file).read_text() for file in ("01-schema.sql", "02-game.sql", "03-import.sql", "04-redemption.sql"))
market = json_literal(json.loads(Path("/app/data/market.json").read_text()))
cap = bounded("GIFT_DAILY_CAP", 10, 100)
try:
    odds_percent = Decimal(os.environ.get("GIFT_ODDS", "0.05"))
    if not odds_percent.is_finite() or not 0 <= odds_percent <= 100:
        raise ValueError()
    odds = str(odds_percent * 400)  # Internal draw scale; the setting is a percentage.
except (InvalidOperation, ValueError):
    raise SystemExit("GIFT_ODDS must be a percentage from 0 to 100 (without %).")
staff = os.environ.get("GIFT_STAFF_TOKEN", "")
if staff and not re.fullmatch(r"[a-f0-9]{32,128}", staff):
    raise SystemExit("GIFT_STAFF_TOKEN must contain 32–128 lowercase hex characters, or be empty.")
staff_hash = f"decode('{hashlib.sha256(staff.encode('ascii')).hexdigest()}', 'hex')" if staff else "NULL"
old = legacy_state(Path("/legacy"))
import_sql = f"SELECT trail_import_legacy({json_literal(old)});" if old is not None else ""
psql(f"BEGIN;\n{schema}\nSELECT trail_configure({market}, {cap}, {odds});\nUPDATE trail_config SET staff_key_hash={staff_hash} WHERE singleton;\n{import_sql}\nCOMMIT;")
