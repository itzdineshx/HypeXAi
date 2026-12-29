from collections.abc import Generator
import logging

from pymongo import ASCENDING, MongoClient, ReturnDocument
from pymongo.database import Database
from pymongo.errors import PyMongoError

from app.core.config import get_settings
from app.db.sqlite_compat import LocalSQLiteDatabase

settings = get_settings()
logger = logging.getLogger(__name__)

mongo_client = MongoClient(
    settings.mongodb_uri,
    serverSelectionTimeoutMS=2500,
    connectTimeoutMS=2500,
    socketTimeoutMS=5000,
)
mongo_db = mongo_client[settings.mongodb_db_name]
_sqlite_db: LocalSQLiteDatabase | None = None
_active_backend: str = "uninitialized"


def _get_sqlite_db() -> LocalSQLiteDatabase:
    global _sqlite_db
    if _sqlite_db is None:
        _sqlite_db = LocalSQLiteDatabase(settings.sqlite_db_path)
    return _sqlite_db


def resolve_active_db() -> Database | LocalSQLiteDatabase:
    global _active_backend
    if _active_backend == "mongo":
        return mongo_db
    if _active_backend == "sqlite":
        return _get_sqlite_db()

    if ping_db(raise_on_error=False):
        _active_backend = "mongo"
        logger.info("Connected to MongoDB database '%s'", settings.mongodb_db_name)
        return mongo_db

    _active_backend = "sqlite"
    logger.warning(
        "MongoDB unavailable at '%s'; using local SQLite database '%s'",
        settings.mongodb_uri,
        settings.sqlite_db_path,
    )
    return _get_sqlite_db()


def get_storage_backend() -> str:
    resolve_active_db()
    return _active_backend


def SessionLocal() -> Database | LocalSQLiteDatabase:
    return resolve_active_db()


def get_db() -> Generator[Database | LocalSQLiteDatabase, None, None]:
    yield resolve_active_db()


def ping_db(*, raise_on_error: bool = True) -> bool:
    try:
        mongo_client.admin.command("ping")
        return True
    except PyMongoError as exc:
        logger.warning("MongoDB ping failed: %s", exc)
        if raise_on_error:
            raise
        return False


def close_mongo_client() -> None:
    mongo_client.close()
    if _sqlite_db is not None:
        _sqlite_db.close()


def get_next_sequence(name: str) -> int:
    db = resolve_active_db()
    counter = db["counters"].find_one_and_update(
        {"_id": name},
        {"$inc": {"seq": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return int(counter["seq"])


def ensure_indexes(db: Database | LocalSQLiteDatabase) -> None:
    db["coins"].create_index([("symbol", ASCENDING)], unique=True)
    db["alerts"].create_index([("id", ASCENDING)], unique=True)
    db["alerts"].create_index([("coin_symbol", ASCENDING), ("created_at", ASCENDING)])
    db["trend_points"].create_index([("coin_symbol", ASCENDING), ("ts", ASCENDING)])
    db["influencers"].create_index([("id", ASCENDING)], unique=True)
    db["influencers"].create_index([("handle", ASCENDING)], unique=True)
    db["influence_metrics"].create_index([("influencer_handle", ASCENDING), ("metric", ASCENDING)])
    db["replay_events"].create_index([("id", ASCENDING)], unique=True)
    db["social_posts"].create_index([("source", ASCENDING), ("post_id", ASCENDING)], unique=True)
    db["users"].create_index([("user_id", ASCENDING)], unique=True)
    db["auth_nonces"].create_index([("wallet_address", ASCENDING)], unique=True)
    db["watchlist"].create_index([("user_id", ASCENDING), ("coin_symbol", ASCENDING)], unique=True)
    db["user_preferences"].create_index([("user_id", ASCENDING)], unique=True)
