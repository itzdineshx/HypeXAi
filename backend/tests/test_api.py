from __future__ import annotations

import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from app.db.init_db import seed_database  # noqa: E402
from app.db.sqlite_compat import LocalSQLiteDatabase  # noqa: E402


class BackendApiTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmpdir = tempfile.TemporaryDirectory()
        cls._db_path = Path(cls._tmpdir.name) / "test_hype.db"
        cls.test_db = LocalSQLiteDatabase(cls._db_path)
        seed_database(cls.test_db)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.test_db.close()
        cls._tmpdir.cleanup()

    def test_sqlite_compat_crud_and_aggregate(self) -> None:
        count = self.test_db["coins"].count_documents({})
        self.assertGreaterEqual(count, 5)
        doge = self.test_db["coins"].find_one({"symbol": "DOGE"}, {"_id": 0})
        self.assertIsNotNone(doge)
        self.assertEqual(doge["symbol"], "DOGE")

        agg = list(
            self.test_db["coins"].aggregate(
                [{"$group": {"_id": None, "avg_hype": {"$avg": "$hype_score"}}}]
            )
        )
        self.assertEqual(len(agg), 1)
        self.assertGreater(agg[0]["avg_hype"], 0)

    def test_rest_and_websocket_realtime_flow(self) -> None:
        from app.main import app
        from app.services import dexscreener

        fake_pairs = [
            {
                "chain_id": "solana",
                "dex_id": "raydium",
                "pair_address": "0xtestpair",
                "url": "https://dexscreener.com/solana/0xtestpair",
                "price_usd": 0.42,
                "price_change_h24": 15.5,
                "liquidity_usd": 2_500_000.0,
                "fdv": 42_000_000.0,
                "market_cap": 42_000_000.0,
                "volume_h24": 8_500_000.0,
                "base_symbol": "POPCAT",
                "base_name": "Popcat",
                "quote_symbol": "SOL",
                "labels": ["v2"],
            }
        ]

        async def mock_fetch_pairs(symbol: str, client, timeout_seconds: float = 8.0, limit: int = 5, bypass_cache: bool = False):
            if symbol.upper() in {"DOGE", "POPCAT"}:
                return fake_pairs
            return []

        async def mock_fetch_profiles(client, timeout_seconds: float = 8.0):
            return []

        with (
            patch("app.db.session.resolve_active_db", return_value=self.test_db),
            patch("app.db.session.SessionLocal", return_value=self.test_db),
            patch("app.services.realtime_engine.SessionLocal", return_value=self.test_db),
            patch("app.services.dexscreener.fetch_top_pairs_for_symbol_async", side_effect=mock_fetch_pairs),
            patch("app.services.realtime_engine.fetch_top_pairs_for_symbol_async", side_effect=mock_fetch_pairs),
            patch("app.services.dexscreener._fetch_latest_token_profiles_async", side_effect=mock_fetch_profiles),
        ):
            from app.db import session as db_session

            db_session._active_backend = "sqlite"
            os.environ.setdefault("ENVIRONMENT", "test")
            app.dependency_overrides = {}

            from app.db.session import get_db

            def override_get_db():
                yield self.test_db

            app.dependency_overrides[get_db] = override_get_db

            try:
                with TestClient(app) as client:
                    health = client.get("/api/v1/health")
                    self.assertEqual(health.status_code, 200)
                    self.assertEqual(health.json()["status"], "ok")

                    tracked = client.post("/api/v1/coins/track/POPCAT")
                    self.assertEqual(tracked.status_code, 201)
                    self.assertEqual(tracked.json()["symbol"], "POPCAT")
                    self.assertEqual(tracked.json()["price"], 0.42)

                    created_alert = client.post(
                        "/api/v1/alerts",
                        json={
                            "type": "warning",
                            "title": "Unit Test Spike",
                            "coin_symbol": "POPCAT",
                            "message": "Simulated test volume spike",
                            "severity": "high",
                            "status": "active",
                        },
                    )
                    self.assertEqual(created_alert.status_code, 201)
                    alert_id = created_alert.json()["id"]

                    patched = client.patch(
                        f"/api/v1/alerts/{alert_id}/status",
                        json={"status": "resolved"},
                    )
                    self.assertEqual(patched.status_code, 200)
                    self.assertEqual(patched.json()["status"], "resolved")

                    activity = client.get("/api/v1/influence/activity")
                    self.assertEqual(activity.status_code, 200)
                    self.assertEqual(len(activity.json()), 6)

                    with client.websocket_connect("/api/v1/ws/live") as ws:
                        msg = ws.receive_json()
                        self.assertEqual(msg["event"], "connected")
                        self.assertIn("summary", msg)
                        self.assertIn("trending", msg)
            finally:
                app.dependency_overrides.clear()


if __name__ == "__main__":
    unittest.main()
