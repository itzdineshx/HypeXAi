from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
import re
import sqlite3
import threading
from typing import Any

from pymongo import ASCENDING, ReturnDocument, UpdateOne

_DATETIME_FIELDS = {"ts", "created_at", "occurred_at", "updated_at"}

_TABLE_SCHEMAS: dict[str, str] = {
    "coins": """
        CREATE TABLE IF NOT EXISTS coins (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            price REAL NOT NULL,
            market_cap REAL NOT NULL,
            volume_24h REAL NOT NULL,
            change_24h REAL NOT NULL,
            hype_score INTEGER NOT NULL,
            trust_score INTEGER NOT NULL,
            sentiment_score INTEGER NOT NULL,
            prediction TEXT NOT NULL,
            prediction_confidence INTEGER NOT NULL,
            risk_level TEXT NOT NULL
        )
    """,
    "trend_points": """
        CREATE TABLE IF NOT EXISTS trend_points (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            coin_symbol TEXT NOT NULL,
            ts TEXT NOT NULL,
            mentions INTEGER NOT NULL,
            sentiment INTEGER NOT NULL,
            price REAL NOT NULL
        )
    """,
    "alerts": """
        CREATE TABLE IF NOT EXISTS alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL,
            title TEXT NOT NULL,
            coin_symbol TEXT NOT NULL,
            message TEXT NOT NULL,
            severity TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """,
    "influencers": """
        CREATE TABLE IF NOT EXISTS influencers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            handle TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            followers INTEGER NOT NULL,
            trust_score INTEGER NOT NULL,
            impact_score INTEGER NOT NULL,
            posts_24h INTEGER NOT NULL,
            category TEXT NOT NULL
        )
    """,
    "influence_metrics": """
        CREATE TABLE IF NOT EXISTS influence_metrics (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            influencer_handle TEXT NOT NULL,
            metric TEXT NOT NULL,
            value INTEGER NOT NULL
        )
    """,
    "replay_events": """
        CREATE TABLE IF NOT EXISTS replay_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            coin_symbol TEXT NOT NULL,
            event_type TEXT NOT NULL,
            description TEXT NOT NULL,
            impact_score INTEGER NOT NULL,
            occurred_at TEXT NOT NULL
        )
    """,
    "social_posts": """
        CREATE TABLE IF NOT EXISTS social_posts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL,
            post_id TEXT NOT NULL,
            author TEXT NOT NULL,
            context TEXT DEFAULT '',
            text TEXT NOT NULL,
            coin_symbol TEXT DEFAULT '',
            influencer_handle TEXT DEFAULT '',
            engagement_score INTEGER DEFAULT 0,
            sentiment_compound REAL DEFAULT 0.0,
            created_at TEXT NOT NULL,
            UNIQUE(source, post_id)
        )
    """,
    "counters": """
        CREATE TABLE IF NOT EXISTS counters (
            _id TEXT PRIMARY KEY,
            seq INTEGER NOT NULL
        )
    """,
    "users": """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT UNIQUE NOT NULL,
            email TEXT,
            password_hash TEXT,
            wallet_address TEXT,
            auth_type TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """,
    "auth_nonces": """
        CREATE TABLE IF NOT EXISTS auth_nonces (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            wallet_address TEXT UNIQUE NOT NULL,
            nonce TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """,
    "watchlist": """
        CREATE TABLE IF NOT EXISTS watchlist (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            coin_symbol TEXT NOT NULL,
            min_hype_alert INTEGER DEFAULT 80,
            min_trust_alert INTEGER DEFAULT 40,
            target_price REAL DEFAULT 0.0,
            created_at TEXT NOT NULL,
            UNIQUE(user_id, coin_symbol)
        )
    """,
    "user_preferences": """
        CREATE TABLE IF NOT EXISTS user_preferences (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT UNIQUE NOT NULL,
            email_alerts_enabled INTEGER DEFAULT 1,
            alert_email TEXT DEFAULT '',
            min_severity TEXT DEFAULT 'high',
            updated_at TEXT NOT NULL
        )
    """,
}


def _parse_dt(value: Any) -> Any:
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str):
        return value
    raw = value.strip()
    if not raw:
        return value
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
            try:
                return datetime.strptime(raw, fmt)
            except ValueError:
                continue
    return value


def _serialize_value(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    return value


def _normalize_row(row: sqlite3.Row, projection: dict[str, int] | None = None) -> dict[str, Any]:
    doc = dict(row)
    for field in _DATETIME_FIELDS:
        if field in doc and doc[field] is not None:
            doc[field] = _parse_dt(doc[field])

    if not projection:
        return doc

    include_fields = {k for k, v in projection.items() if v}
    exclude_fields = {k for k, v in projection.items() if not v}

    if include_fields:
        return {k: v for k, v in doc.items() if k in include_fields}
    if exclude_fields:
        return {k: v for k, v in doc.items() if k not in exclude_fields}
    return doc


def _match_condition(actual: Any, expected: Any) -> bool:
    if isinstance(expected, dict):
        for op, target in expected.items():
            if op == "$in":
                if actual not in target:
                    return False
            elif op == "$nin":
                if actual in target:
                    return False
            elif op == "$gte":
                if actual is None or actual < target:
                    return False
            elif op == "$gt":
                if actual is None or actual <= target:
                    return False
            elif op == "$lte":
                if actual is None or actual > target:
                    return False
            elif op == "$lt":
                if actual is None or actual >= target:
                    return False
            elif op == "$ne":
                if actual == target:
                    return False
            elif op == "$regex":
                flags = re.IGNORECASE if "i" in str(expected.get("$options", "")).lower() else 0
                if not re.search(str(target), str(actual or ""), flags):
                    return False
            elif op == "$options":
                continue
        return True
    return actual == expected


def _matches_filter(doc: dict[str, Any], filter_doc: dict[str, Any] | None) -> bool:
    if not filter_doc:
        return True
    for key, expected in filter_doc.items():
        if key == "$or":
            if not any(_matches_filter(doc, sub) for sub in expected):
                return False
        elif key == "$and":
            if not all(_matches_filter(doc, sub) for sub in expected):
                return False
        else:
            if not _match_condition(doc.get(key), expected):
                return False
    return True


@dataclass
class _UpdateResult:
    upserted_id: int | None
    matched_count: int
    modified_count: int


@dataclass
class _BulkWriteResult:
    upserted_count: int
    matched_count: int


@dataclass
class _DeleteResult:
    deleted_count: int


class SQLiteCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = docs

    def sort(self, key_or_list: str | list[tuple[str, int]], direction: int | None = None) -> SQLiteCursor:
        if isinstance(key_or_list, str):
            specs = [(key_or_list, direction if direction is not None else ASCENDING)]
        else:
            specs = list(key_or_list)

        for field, order in reversed(specs):
            reverse = order < 0
            self._docs.sort(
                key=lambda item: (item.get(field) is None, item.get(field) if item.get(field) is not None else ""),
                reverse=reverse,
            )
        return self

    def limit(self, count: int) -> SQLiteCursor:
        if count >= 0:
            self._docs = self._docs[:count]
        return self

    def __iter__(self):
        return iter(self._docs)

    def __len__(self) -> int:
        return len(self._docs)


class SQLiteCollection:
    def __init__(self, conn: sqlite3.Connection, lock: threading.RLock, name: str) -> None:
        self._conn = conn
        self._lock = lock
        self._name = name

    def _table_columns(self) -> set[str]:
        with self._lock:
            rows = self._conn.execute(f'PRAGMA table_info("{self._name}")').fetchall()
            return {row[1] for row in rows}

    def _load_all(self, projection: dict[str, int] | None = None) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(f'SELECT * FROM "{self._name}"').fetchall()
        return [_normalize_row(row, projection) for row in rows]

    def create_index(self, *args: Any, **kwargs: Any) -> str:
        return f"idx_{self._name}"

    def count_documents(self, filter_doc: dict[str, Any] | None = None) -> int:
        if not filter_doc:
            with self._lock:
                row = self._conn.execute(f'SELECT COUNT(*) FROM "{self._name}"').fetchone()
                return int(row[0]) if row else 0
        return sum(1 for doc in self._load_all() if _matches_filter(doc, filter_doc))

    def find(
        self,
        filter_doc: dict[str, Any] | None = None,
        projection: dict[str, int] | None = None,
    ) -> SQLiteCursor:
        all_docs = self._load_all()
        matched = [doc for doc in all_docs if _matches_filter(doc, filter_doc)]
        if projection:
            include_fields = {k for k, v in projection.items() if v}
            exclude_fields = {k for k, v in projection.items() if not v}
            projected: list[dict[str, Any]] = []
            for doc in matched:
                if include_fields:
                    projected.append({k: v for k, v in doc.items() if k in include_fields})
                elif exclude_fields:
                    projected.append({k: v for k, v in doc.items() if k not in exclude_fields})
                else:
                    projected.append(doc)
            matched = projected
        return SQLiteCursor(matched)

    def find_one(
        self,
        filter_doc: dict[str, Any] | None = None,
        projection: dict[str, int] | None = None,
    ) -> dict[str, Any] | None:
        docs = list(self.find(filter_doc, projection).limit(1))
        return docs[0] if docs else None

    def insert_one(self, document: dict[str, Any]) -> dict[str, Any]:
        cols = self._table_columns()
        payload = {k: _serialize_value(v) for k, v in document.items() if k in cols}
        if not payload:
            return document
        columns_sql = ", ".join(f'"{k}"' for k in payload.keys())
        placeholders = ", ".join("?" for _ in payload)
        with self._lock:
            self._conn.execute(
                f'INSERT INTO "{self._name}" ({columns_sql}) VALUES ({placeholders})',
                list(payload.values()),
            )
            self._conn.commit()
        return document

    def insert_many(self, documents: list[dict[str, Any]]) -> None:
        for doc in documents:
            self.insert_one(doc)

    def update_one(
        self,
        filter_doc: dict[str, Any],
        update_doc: dict[str, Any],
        upsert: bool = False,
    ) -> _UpdateResult:
        existing = self.find_one(filter_doc)
        set_fields = dict(update_doc.get("$set", {}))
        inc_fields = dict(update_doc.get("$inc", {}))
        cols = self._table_columns()

        if existing is None:
            if not upsert:
                return _UpdateResult(upserted_id=None, matched_count=0, modified_count=0)
            new_doc: dict[str, Any] = {}
            for k, v in filter_doc.items():
                if not str(k).startswith("$") and not isinstance(v, dict):
                    new_doc[k] = v
            new_doc.update(set_fields)
            for k, delta in inc_fields.items():
                new_doc[k] = delta
            payload = {k: _serialize_value(v) for k, v in new_doc.items() if k in cols}
            columns_sql = ", ".join(f'"{k}"' for k in payload.keys())
            placeholders = ", ".join("?" for _ in payload)
            with self._lock:
                cur = self._conn.execute(
                    f'INSERT INTO "{self._name}" ({columns_sql}) VALUES ({placeholders})',
                    list(payload.values()),
                )
                self._conn.commit()
                return _UpdateResult(upserted_id=cur.lastrowid or 1, matched_count=0, modified_count=1)

        updated_fields: dict[str, Any] = {}
        for k, v in set_fields.items():
            if k in cols:
                updated_fields[k] = _serialize_value(v)
        for k, delta in inc_fields.items():
            if k in cols:
                updated_fields[k] = (existing.get(k) or 0) + delta

        if not updated_fields:
            return _UpdateResult(upserted_id=None, matched_count=1, modified_count=0)

        pk_field = "_id" if "_id" in existing else "id"
        set_clause = ", ".join(f'"{k}" = ?' for k in updated_fields.keys())
        params = list(updated_fields.values()) + [existing[pk_field]]
        with self._lock:
            self._conn.execute(
                f'UPDATE "{self._name}" SET {set_clause} WHERE "{pk_field}" = ?',
                params,
            )
            self._conn.commit()
        return _UpdateResult(upserted_id=None, matched_count=1, modified_count=1)

    def delete_many(self, filter_doc: dict[str, Any] | None = None) -> _DeleteResult:
        if not filter_doc:
            with self._lock:
                cur = self._conn.execute(f'DELETE FROM "{self._name}"')
                self._conn.commit()
                return _DeleteResult(deleted_count=cur.rowcount)

        matches = list(self.find(filter_doc))
        if not matches:
            return _DeleteResult(deleted_count=0)

        pk_field = "_id" if "_id" in matches[0] else "id"
        ids = [item[pk_field] for item in matches if pk_field in item]
        if not ids:
            return _DeleteResult(deleted_count=0)
        placeholders = ", ".join("?" for _ in ids)
        with self._lock:
            cur = self._conn.execute(
                f'DELETE FROM "{self._name}" WHERE "{pk_field}" IN ({placeholders})',
                ids,
            )
            self._conn.commit()
            return _DeleteResult(deleted_count=cur.rowcount)

    def find_one_and_update(
        self,
        filter_doc: dict[str, Any],
        update_doc: dict[str, Any],
        upsert: bool = False,
        return_document: Any = ReturnDocument.AFTER,
    ) -> dict[str, Any] | None:
        before = self.find_one(filter_doc)
        self.update_one(filter_doc, update_doc, upsert=upsert)
        if return_document == ReturnDocument.BEFORE:
            return before
        return self.find_one(filter_doc)

    def bulk_write(self, operations: list[UpdateOne], ordered: bool = False) -> _BulkWriteResult:
        upserted = 0
        matched = 0
        for op in operations:
            res = self.update_one(op._filter, op._doc, upsert=op._upsert)
            if res.upserted_id is not None:
                upserted += 1
            matched += res.matched_count
        return _BulkWriteResult(upserted_count=upserted, matched_count=matched)

    def aggregate(self, pipeline: list[dict[str, Any]]) -> list[dict[str, Any]]:
        docs = self._load_all()
        for stage in pipeline:
            if "$match" in stage:
                docs = [doc for doc in docs if _matches_filter(doc, stage["$match"])]
            elif "$group" in stage:
                spec = stage["$group"]
                group_key_expr = spec.get("_id")
                groups: dict[Any, list[dict[str, Any]]] = {}
                for doc in docs:
                    if isinstance(group_key_expr, str) and group_key_expr.startswith("$"):
                        key = doc.get(group_key_expr[1:])
                    else:
                        key = group_key_expr
                    groups.setdefault(key, []).append(doc)

                aggregated: list[dict[str, Any]] = []
                for key, members in groups.items():
                    out: dict[str, Any] = {"_id": key}
                    for field, expr in spec.items():
                        if field == "_id" or not isinstance(expr, dict):
                            continue
                        if "$avg" in expr:
                            target = str(expr["$avg"]).lstrip("$")
                            vals = [float(m[target]) for m in members if m.get(target) is not None]
                            out[field] = (sum(vals) / len(vals)) if vals else 0.0
                        elif "$sum" in expr:
                            target_expr = expr["$sum"]
                            if isinstance(target_expr, (int, float)):
                                out[field] = len(members) * target_expr
                            else:
                                target = str(target_expr).lstrip("$")
                                out[field] = sum(float(m[target]) for m in members if m.get(target) is not None)
                        elif "$max" in expr:
                            target = str(expr["$max"]).lstrip("$")
                            vals = [m[target] for m in members if m.get(target) is not None]
                            out[field] = max(vals) if vals else None
                        elif "$min" in expr:
                            target = str(expr["$min"]).lstrip("$")
                            vals = [m[target] for m in members if m.get(target) is not None]
                            out[field] = min(vals) if vals else None
                    aggregated.append(out)
                docs = aggregated
            elif "$sort" in stage:
                for field, order in reversed(list(stage["$sort"].items())):
                    docs.sort(key=lambda item: item.get(field), reverse=order < 0)
            elif "$limit" in stage:
                docs = docs[: int(stage["$limit"])]
        return docs


class LocalSQLiteDatabase:
    """Drop-in PyMongo Database adapter backed by local SQLite."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            for ddl in _TABLE_SCHEMAS.values():
                self._conn.execute(ddl)
            # Ensure alerts counter stays ahead of seeded/existing alert IDs.
            row = self._conn.execute("SELECT COALESCE(MAX(id), 0) FROM alerts").fetchone()
            max_alert_id = int(row[0]) if row else 0
            existing_counter = self._conn.execute(
                "SELECT seq FROM counters WHERE _id = 'alerts'"
            ).fetchone()
            if existing_counter is None:
                self._conn.execute(
                    "INSERT INTO counters (_id, seq) VALUES ('alerts', ?)",
                    (max_alert_id,),
                )
            elif int(existing_counter[0]) < max_alert_id:
                self._conn.execute(
                    "UPDATE counters SET seq = ? WHERE _id = 'alerts'",
                    (max_alert_id,),
                )
            self._conn.commit()

    def __getitem__(self, name: str) -> SQLiteCollection:
        return SQLiteCollection(self._conn, self._lock, name)

    def close(self) -> None:
        with self._lock:
            self._conn.close()
