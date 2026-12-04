#!/usr/bin/env python3
"""Sync my GHIN handicap and score history into a local SQLite database,
then export a public JSON file for the golf ledger page.

Usage:
  python3 scripts/sync_ghin.py              # last 90 days
  python3 scripts/sync_ghin.py --backfill   # full history
  python3 scripts/sync_ghin.py --dry-run    # fetch + show field mapping, write nothing

Credentials come from GHIN_NUMBER / GHIN_PASSWORD (environment or ./.env).
If GHIN fails or returns unexpected data, nothing is written and the exit code is non-zero.
"""

import argparse
import datetime as dt
import json
import os
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ghin_client import GhinClient, GhinError  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env"
DB_PATH = ROOT / "data" / "ghin.db"
EXPORT_PATH = ROOT / "golf-ledger" / "data" / "ghin.json"
COURSES_PATH = ROOT / "golf-ledger" / "data" / "courses.json"
BACKFILL_START = "1990-01-01"
RECENT_DAYS = 90

SCHEMA = """
CREATE TABLE IF NOT EXISTS ghin_profile (
  ghin_number     TEXT PRIMARY KEY,
  player_name     TEXT,
  handicap_index  TEXT,
  home_club       TEXT,
  last_synced_at  TEXT
);

CREATE TABLE IF NOT EXISTS ghin_rounds (
  ghin_score_id         TEXT PRIMARY KEY,
  date_played           TEXT,
  course_name           TEXT,
  tee_name              TEXT,
  adjusted_gross_score  INTEGER,
  differential          REAL,
  course_rating         REAL,
  slope_rating          INTEGER,
  pcc                   INTEGER,
  holes_played          INTEGER,
  score_type            TEXT,
  raw_json              TEXT
);

DROP VIEW IF EXISTS courses_played;
CREATE VIEW courses_played AS
SELECT
  course_name,
  COUNT(*)                                   AS times_played,
  -- best score and avg differential use full 18-hole rounds only
  MIN(CASE WHEN holes_played >= 18 THEN adjusted_gross_score END) AS best_score,
  ROUND(AVG(CASE WHEN holes_played >= 18 THEN differential END), 1) AS avg_differential,
  MAX(date_played)                           AS last_played
FROM ghin_rounds
GROUP BY course_name;
"""


# ---------- helpers ----------

def load_env():
    """Fill os.environ from ./.env without overriding real env vars."""
    if not ENV_FILE.exists():
        return
    for line in ENV_FILE.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key.strip(), value)


def first(d, *keys):
    """First non-empty value among keys (field names are undocumented)."""
    for k in keys:
        v = d.get(k)
        if v not in (None, ""):
            return v
    return None


def to_int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def to_float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def to_date(v):
    return str(v)[:10] if v else None


# ---------- mapping ----------

def map_profile(g, ghin_number, synced_at):
    name = first(g, "player_name") or " ".join(
        p for p in (g.get("first_name"), g.get("last_name")) if p
    ) or None
    hi = first(g, "handicap_index", "hi_display", "display")
    return {
        "ghin_number": str(ghin_number),
        "player_name": name,
        "handicap_index": str(hi) if hi is not None else None,
        "home_club": first(g, "club_name", "home_club", "association_name"),
        "low_hi": first(g, "low_hi_display", "low_hi"),
        "low_hi_date": to_date(first(g, "low_hi_date")),
        "last_synced_at": synced_at,
    }


def map_round(s):
    score_id = first(s, "id", "score_id")
    if score_id is None:
        raise GhinError("scores_search", "unexpected", "a score has no id")
    return {
        "ghin_score_id": str(score_id),
        "date_played": to_date(first(s, "played_at", "date_played")),
        "course_name": first(s, "course_display_value", "facility_name", "course_name"),
        "tee_name": first(s, "tee_name"),
        "adjusted_gross_score": to_int(first(s, "adjusted_gross_score", "total")),
        "differential": to_float(first(s, "differential")),
        "course_rating": to_float(first(s, "course_rating")),
        "slope_rating": to_int(first(s, "slope_rating")),
        "pcc": to_int(first(s, "PCC", "pcc")),
        "holes_played": to_int(first(s, "number_of_played_holes", "number_of_holes", "holes_played")),
        "score_type": first(s, "score_type_display_full", "score_type"),
        "raw_json": json.dumps(s, sort_keys=True),
    }


# ---------- db ----------

PROFILE_EXTRA_COLUMNS = {"low_hi": "TEXT", "low_hi_date": "TEXT"}


def migrate(conn):
    """Add columns introduced after the first sync to an existing database."""
    have = {row[1] for row in conn.execute("PRAGMA table_info(ghin_profile)")}
    for col, typ in PROFILE_EXTRA_COLUMNS.items():
        if col not in have:
            conn.execute(f"ALTER TABLE ghin_profile ADD COLUMN {col} {typ}")


def write_db(conn, profile, rounds):
    with conn:  # single transaction: all or nothing
        pcols = list(profile)
        pupdates = ", ".join(f"{c}=excluded.{c}" for c in pcols if c != "ghin_number")
        conn.execute(
            f"""INSERT INTO ghin_profile ({', '.join(pcols)})
                VALUES ({', '.join(':' + c for c in pcols)})
                ON CONFLICT(ghin_number) DO UPDATE SET {pupdates}""",
            profile,
        )
        cols = [c for c in rounds[0]] if rounds else []
        if cols:
            updates = ", ".join(f"{c}=excluded.{c}" for c in cols if c != "ghin_score_id")
            conn.executemany(
                f"""INSERT INTO ghin_rounds ({', '.join(cols)})
                    VALUES ({', '.join(':' + c for c in cols)})
                    ON CONFLICT(ghin_score_id) DO UPDATE SET {updates}""",
                rounds,
            )


def export_json(conn):
    conn.row_factory = sqlite3.Row
    profile = conn.execute(
        "SELECT player_name, handicap_index, low_hi, low_hi_date, home_club, last_synced_at FROM ghin_profile LIMIT 1"
    ).fetchone()
    # Handicap fields come straight from GHIN's score records (kept in raw_json):
    #   used             - counts toward the current index (GHIN's own best-8-of-20 pick)
    #   hi_at_play       - the golfer's index on the day the round was played
    #   hcp_differential - the 18-hole differential GHIN uses (9-hole/partial rounds scaled up)
    rounds = conn.execute(
        """SELECT date_played, course_name, tee_name, adjusted_gross_score, differential,
                  course_rating, slope_rating, pcc, holes_played, score_type,
                  CAST(json_extract(raw_json, '$.used') AS INTEGER) AS used,
                  CASE WHEN json_extract(raw_json, '$.handicap_index_display') = 'NH'
                         OR CAST(json_extract(raw_json, '$.handicap_index') AS REAL) >= 99
                       THEN NULL  -- GHIN sends 999 / "NH" when there was no index that day
                       ELSE CAST(json_extract(raw_json, '$.handicap_index') AS REAL) END AS hi_at_play,
                  COALESCE(CAST(json_extract(raw_json, '$.adjusted_scaled_up_differential') AS REAL), differential)
                    AS hcp_differential,
                  CAST(json_extract(raw_json, '$.exceptional') AS INTEGER) AS exceptional,
                  json_extract(raw_json, '$.status') AS status
           FROM ghin_rounds ORDER BY date_played DESC, ghin_score_id DESC"""
    ).fetchall()
    courses = conn.execute(
        "SELECT * FROM courses_played ORDER BY times_played DESC, last_played DESC"
    ).fetchall()
    out = {
        "profile": dict(profile) if profile else None,
        "rounds": [dict(r) for r in rounds],
        "courses": [dict(c) for c in courses],
    }
    EXPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    EXPORT_PATH.write_text(json.dumps(out, indent=2) + "\n")
    return len(out["rounds"]), len(out["courses"])


# ---------- main ----------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--backfill", action="store_true", help=f"fetch full history since {BACKFILL_START}")
    ap.add_argument("--dry-run", action="store_true", help="fetch and print mapping; write nothing")
    args = ap.parse_args()

    load_env()
    ghin_number = os.environ.get("GHIN_NUMBER", "").strip()
    password = os.environ.get("GHIN_PASSWORD", "")
    if not ghin_number or not password:
        print("GHIN_NUMBER and GHIN_PASSWORD must be set (see .env.example).", file=sys.stderr)
        return 2

    today = dt.date.today()
    from_date = BACKFILL_START if args.backfill else recent_from_date(today)
    to_date = today.isoformat()
    synced_at = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")

    # 1) Fetch + map everything first. Any failure exits before the DB is touched.
    try:
        client = GhinClient(ghin_number, password)
        client.login()
        golfer = client.golfer_profile()
        raw_scores = client.scores(from_date, to_date)
        profile = map_profile(golfer, ghin_number, synced_at)
        rounds = [map_round(s) for s in raw_scores]
    except GhinError as e:
        print(f"Sync aborted, database unchanged: {e}", file=sys.stderr)
        return 1

    if profile["handicap_index"] is None:
        print("Sync aborted, database unchanged: no handicap_index in golfer profile.", file=sys.stderr)
        print(f"Golfer fields seen: {sorted(golfer.keys())}", file=sys.stderr)
        return 1

    print(f"Fetched profile + {len(rounds)} rounds ({from_date} to {to_date}).")

    if args.dry_run:
        print("\n[dry run] golfer fields:", sorted(golfer.keys()))
        print("[dry run] mapped profile:", json.dumps(profile, indent=2))
        if raw_scores:
            print("\n[dry run] score fields:", sorted(raw_scores[0].keys()))
            sample = {k: v for k, v in rounds[0].items() if k != "raw_json"}
            print("[dry run] first mapped round:", json.dumps(sample, indent=2))
        print("\n[dry run] nothing written.")
        return 0

    # 2) Write in one transaction, then export.
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    try:
        conn.executescript(SCHEMA)
        migrate(conn)
        write_db(conn, profile, rounds)
        n_rounds, n_courses = export_json(conn)
    finally:
        conn.close()

    print(f"Handicap index: {profile['handicap_index']}")
    print(f"Database: {n_rounds} rounds, {n_courses} courses -> {EXPORT_PATH.relative_to(ROOT)}")
    report_unlinked_courses()
    return 0


def recent_from_date(today):
    """Last RECENT_DAYS, widened to cover the newest 20 stored rounds.

    GHIN's per-round 'used' flag (counts toward the index) changes as rounds age out
    of the 20-round window, so those rounds must be re-fetched on every sync.
    """
    start = (today - dt.timedelta(days=RECENT_DAYS)).isoformat()
    if DB_PATH.exists():
        conn = sqlite3.connect(DB_PATH)
        try:
            row = conn.execute(
                "SELECT date_played FROM ghin_rounds ORDER BY date_played DESC LIMIT 1 OFFSET 20"
            ).fetchone()
        except sqlite3.Error:
            row = None
        finally:
            conn.close()
        if row and row[0] and row[0] < start:
            start = row[0]
    return start


def report_unlinked_courses():
    """List GHIN course names that no ledger course claims via ghin_course_names."""
    try:
        ledger = json.loads(COURSES_PATH.read_text())
        exported = json.loads(EXPORT_PATH.read_text())
    except (OSError, ValueError):
        return
    linked = {n for c in ledger.get("courses", []) for n in c.get("ghin_course_names", [])}
    unlinked = sorted({c["course_name"] for c in exported["courses"]} - linked)
    if unlinked:
        print("\nGHIN courses not linked to the ledger (add to a course's ghin_course_names in courses.json):")
        for name in unlinked:
            print(f"  - {name}")


if __name__ == "__main__":
    sys.exit(main())
