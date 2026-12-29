from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
import json
import logging
import math
from pathlib import Path
from typing import Any

from fastapi import WebSocket
import httpx
import joblib
import numpy as np
from pymongo import DESCENDING, UpdateOne
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer

from app.core.config import get_settings
from app.db.session import SessionLocal, get_next_sequence, get_storage_backend
from app.services.dexscreener import fetch_top_pairs_for_symbol_async

logger = logging.getLogger(__name__)

ARTIFACT_DIR = Path(__file__).resolve().parents[2] / "ml_artifacts"
ANOMALY_MODEL_PATH = ARTIFACT_DIR / "pump_dump_anomaly_detector.joblib"
PRIORITY_SYMBOLS = ("DOGE", "PEPE", "SHIB", "WIF", "BONK", "FLOKI", "ELON", "AKITA")

_anomaly_model: Any | None = None
_anomaly_model_loaded = False


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _load_anomaly_model() -> Any | None:
    global _anomaly_model, _anomaly_model_loaded
    if _anomaly_model_loaded:
        return _anomaly_model
    _anomaly_model_loaded = True
    if ANOMALY_MODEL_PATH.exists():
        try:
            _anomaly_model = joblib.load(ANOMALY_MODEL_PATH)
        except Exception as exc:
            logger.warning("Could not load anomaly model: %s", exc)
            _anomaly_model = None
    return _anomaly_model


def compute_coin_scores(
    live_change: float,
    live_volume: float,
    live_mcap: float,
    liquidity: float,
    social_docs: list[dict[str, Any]],
) -> dict[str, Any]:
    """Compute live hype, sentiment, trust, prediction, and risk from DEX + social signals."""
    avg_compound = (
        sum(float(p.get("sentiment_compound") or 0.0) for p in social_docs) / len(social_docs)
        if social_docs
        else math.tanh(live_change / 18.0)
    )
    momentum_component = math.tanh(live_change / 15.0)
    blended_sentiment = (avg_compound * 0.45) + (momentum_component * 0.55)
    sentiment_score = int(round(_clamp((blended_sentiment + 1.0) * 50.0, 5, 98)))

    vol_ratio = math.log10(max(live_volume, 1000.0))
    mentions_now = int(round(_clamp(80 + len(social_docs) * 14 + vol_ratio * 22 + abs(live_change) * 4.5, 40, 2500)))
    hype_score = int(
        round(
            _clamp(
                sentiment_score * 0.45
                + min(100.0, vol_ratio * 10.2) * 0.35
                + min(100.0, abs(live_change) * 2.5) * 0.20,
                12,
                99,
            )
        )
    )

    liq_bonus = min(22.0, math.log10(max(liquidity, 10.0)) * 3.1)
    cap_bonus = min(18.0, math.log10(max(live_mcap, 10.0)) * 1.6)
    vol_penalty = max(0.0, abs(live_change) - 18.0) * 0.9
    trust_score = int(round(_clamp(48.0 + liq_bonus + cap_bonus - vol_penalty, 15, 96)))

    if trust_score >= 75 and abs(live_change) < 12:
        risk_level = "Low"
    elif trust_score >= 55 and abs(live_change) < 25:
        risk_level = "Medium"
    elif trust_score >= 35:
        risk_level = "High"
    else:
        risk_level = "Critical"

    if blended_sentiment > 0.08:
        prediction = "Up"
    elif blended_sentiment < -0.08:
        prediction = "Down"
    else:
        prediction = "Sideways"
    prediction_confidence = int(
        round(_clamp(52 + abs(blended_sentiment) * 38 + min(10.0, abs(live_change) * 0.4), 50, 96))
    )

    return {
        "mentions_now": mentions_now,
        "hype_score": hype_score,
        "trust_score": trust_score,
        "sentiment_score": sentiment_score,
        "prediction": prediction,
        "prediction_confidence": prediction_confidence,
        "risk_level": risk_level,
    }


def _serialize_dt(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def _serialize_doc(doc: dict[str, Any]) -> dict[str, Any]:
    return {k: _serialize_dt(v) for k, v in doc.items() if k != "_id"}


class RealtimeHub:
    """Manages live WebSocket connections, SSE queues, and background market/social sync."""

    def __init__(self) -> None:
        self._websockets: set[WebSocket] = set()
        self._sse_queues: set[asyncio.Queue[str]] = set()
        self._task: asyncio.Task[None] | None = None
        self._tick_lock = asyncio.Lock()
        self.running = False
        self.tick_count = 0
        self.last_tick_at: datetime | None = None
        self.last_updated_symbols: list[str] = []
        self.last_social_sync_at: datetime | None = None
        self.last_error: str | None = None

    async def connect_ws(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self._websockets.add(websocket)

    def disconnect_ws(self, websocket: WebSocket) -> None:
        self._websockets.discard(websocket)

    def subscribe_sse(self) -> asyncio.Queue[str]:
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=20)
        self._sse_queues.add(queue)
        return queue

    def unsubscribe_sse(self, queue: asyncio.Queue[str]) -> None:
        self._sse_queues.discard(queue)

    def status_summary(self) -> dict[str, Any]:
        return {
            "running": self.running,
            "tick_count": self.tick_count,
            "last_tick_at": self.last_tick_at.isoformat() if self.last_tick_at else None,
            "last_updated_symbols": list(self.last_updated_symbols),
            "last_social_sync_at": self.last_social_sync_at.isoformat() if self.last_social_sync_at else None,
            "active_ws_clients": len(self._websockets),
            "active_sse_clients": len(self._sse_queues),
            "storage_backend": get_storage_backend(),
            "last_error": self.last_error,
        }

    def build_live_snapshot(self, event: str = "snapshot", symbol: str = "DOGE") -> dict[str, Any]:
        db = SessionLocal()
        tracked_coins = db["coins"].count_documents({})
        agg = list(
            db["coins"].aggregate(
                [
                    {
                        "$group": {
                            "_id": None,
                            "average_hype_score": {"$avg": "$hype_score"},
                            "average_trust_score": {"$avg": "$trust_score"},
                            "market_sentiment": {"$avg": "$sentiment_score"},
                        }
                    }
                ]
            )
        )
        stats = agg[0] if agg else {}
        active_alerts = db["alerts"].count_documents({"status": {"$in": ["active", "investigating"]}})

        summary = {
            "tracked_coins": tracked_coins,
            "average_hype_score": round(float(stats.get("average_hype_score", 0.0) or 0.0), 2),
            "average_trust_score": round(float(stats.get("average_trust_score", 0.0) or 0.0), 2),
            "active_alerts": active_alerts,
            "market_sentiment": round(float(stats.get("market_sentiment", 0.0) or 0.0), 2),
        }

        trending = [
            _serialize_doc(doc)
            for doc in db["coins"].find({}, {"_id": 0}).sort([("hype_score", DESCENDING), ("change_24h", DESCENDING)]).limit(12)
        ]
        alerts = [
            _serialize_doc(doc)
            for doc in db["alerts"].find({}, {"_id": 0}).sort("created_at", DESCENDING).limit(20)
        ]
        trend_points = [
            _serialize_doc(doc)
            for doc in db["trend_points"].find({"coin_symbol": symbol.upper()}, {"_id": 0}).sort("ts", DESCENDING).limit(24)
        ]

        return {
            "event": event,
            "timestamp": datetime.utcnow().isoformat(),
            "storage_backend": get_storage_backend(),
            "provider": "dexscreener",
            "tick_count": self.tick_count,
            "last_tick_at": self.last_tick_at.isoformat() if self.last_tick_at else None,
            "live_updated_symbols": list(self.last_updated_symbols),
            "summary": summary,
            "trending": trending,
            "alerts": alerts,
            "trend_points": trend_points,
        }

    async def broadcast(self, event: str = "market_tick") -> None:
        if not self._websockets and not self._sse_queues:
            return

        payload = self.build_live_snapshot(event=event)
        serialized = json.dumps(payload, default=str)

        stale_ws: list[WebSocket] = []
        for ws in list(self._websockets):
            try:
                await ws.send_text(serialized)
            except Exception:
                stale_ws.append(ws)
        for ws in stale_ws:
            self._websockets.discard(ws)

        for queue in list(self._sse_queues):
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(serialized)
            except asyncio.QueueFull:
                pass

    async def _fetch_public_reddit_pulse(self, client: httpx.AsyncClient) -> int:
        """Fetch recent posts from public Reddit JSON endpoints (no API key needed)."""
        db = SessionLocal()
        tracked_symbols = {str(item["symbol"]).upper() for item in db["coins"].find({}, {"symbol": 1, "_id": 0})}
        analyzer = SentimentIntensityAnalyzer()
        subreddits = ["CryptoCurrency", "memecoins"]
        headers = {"User-Agent": "HypeXAI-RealtimeMonitor/1.0"}
        posts: list[dict[str, Any]] = []

        for sub in subreddits:
            try:
                resp = await client.get(
                    f"https://www.reddit.com/r/{sub}/new.json",
                    params={"limit": 12},
                    headers=headers,
                    timeout=6.0,
                )
                if resp.status_code != 200:
                    continue
                children = ((resp.json().get("data") or {}).get("children")) or []
                for child in children:
                    data = child.get("data") or {}
                    post_id = str(data.get("id") or "").strip()
                    title = str(data.get("title") or "").strip()
                    selftext = str(data.get("selftext") or "").strip()
                    text = f"{title} {selftext}".strip()
                    if not post_id or not text:
                        continue
                    upper = text.upper()
                    matched_symbol = ""
                    for sym in tracked_symbols:
                        if f" {sym} " in f" {upper} " or f"${sym}" in upper:
                            matched_symbol = sym
                            break
                    engagement = int((data.get("score") or 0) + (data.get("num_comments") or 0))
                    compound = float(analyzer.polarity_scores(text).get("compound", 0.0))
                    created_utc = data.get("created_utc")
                    created_at = datetime.utcfromtimestamp(float(created_utc)) if created_utc else datetime.utcnow()
                    posts.append(
                        {
                            "source": "reddit",
                            "post_id": post_id,
                            "author": str(data.get("author") or "redditor"),
                            "context": sub,
                            "text": text[:600],
                            "coin_symbol": matched_symbol,
                            "influencer_handle": str(data.get("author") or ""),
                            "engagement_score": engagement,
                            "sentiment_compound": compound,
                            "created_at": created_at,
                        }
                    )
            except Exception:
                continue

        if not posts:
            return 0

        ops = [
            UpdateOne(
                {"source": item["source"], "post_id": item["post_id"]},
                {"$set": item},
                upsert=True,
            )
            for item in posts
        ]
        result = db["social_posts"].bulk_write(ops, ordered=False)
        self.last_social_sync_at = datetime.utcnow()
        return int(result.upserted_count)

    def _maybe_create_live_alert(
        self,
        db: Any,
        symbol: str,
        prev_price: float,
        new_price: float,
        change_24h: float,
        mentions: int,
        mention_delta: float,
        sentiment: int,
    ) -> None:
        now = datetime.utcnow()
        price_jump_pct = ((new_price - prev_price) / max(prev_price, 1e-12)) * 100.0 if prev_price > 0 else 0.0

        anomaly_flag = False
        model = _load_anomaly_model()
        if model is not None:
            try:
                features = np.array([[float(mentions), mention_delta, price_jump_pct / 100.0, float(sentiment)]], dtype=float)
                anomaly_flag = int(model.predict(features)[0]) == -1
            except Exception:
                anomaly_flag = False

        alert_spec: tuple[str, str, str, str] | None = None
        if abs(price_jump_pct) >= 2.0:
            direction = "surge" if price_jump_pct > 0 else "drop"
            alert_spec = (
                "warning" if price_jump_pct > 0 else "danger",
                f"Live Price {direction.title()}",
                f"{symbol} moved {price_jump_pct:+.2f}% on live DEX feed (24h: {change_24h:+.2f}%)",
                "high" if abs(price_jump_pct) < 5 else "critical",
            )
        elif change_24h >= 25.0 and anomaly_flag:
            alert_spec = (
                "warning",
                "High Momentum Anomaly",
                f"{symbol} up {change_24h:+.2f}% in 24h with elevated anomaly score",
                "high",
            )
        elif change_24h <= -20.0:
            alert_spec = (
                "danger",
                "Sharp Drawdown Warning",
                f"{symbol} down {change_24h:.2f}% in 24h — elevated volatility detected",
                "critical",
            )

        if not alert_spec:
            return

        alert_type, title, message, severity = alert_spec
        recent_cutoff = now - timedelta(minutes=15)
        existing = list(
            db["alerts"]
            .find({"coin_symbol": symbol, "title": title}, {"_id": 0})
            .sort("created_at", DESCENDING)
            .limit(1)
        )
        if existing:
            created_at = existing[0].get("created_at")
            if isinstance(created_at, datetime) and created_at > recent_cutoff:
                return

        db["alerts"].insert_one(
            {
                "id": get_next_sequence("alerts"),
                "type": alert_type,
                "title": title,
                "coin_symbol": symbol,
                "message": message,
                "severity": severity,
                "status": "active",
                "created_at": now,
            }
        )

    def _check_watchlist_thresholds(
        self,
        db: Any,
        symbol: str,
        price: float,
        hype_score: int,
        trust_score: int,
    ) -> None:
        now = datetime.utcnow()
        recent_cutoff = now - timedelta(minutes=30)
        watchers = list(db["watchlist"].find({"coin_symbol": symbol}, {"_id": 0}))
        for watch in watchers:
            triggers: list[tuple[str, str, str]] = []
            min_hype = int(watch.get("min_hype_alert", 80))
            min_trust = int(watch.get("min_trust_alert", 40))
            target_price = float(watch.get("target_price", 0.0))

            if min_hype > 0 and hype_score >= min_hype:
                triggers.append(("Watchlist Hype Alert", f"{symbol} hype reached {hype_score}/100 (threshold ≥ {min_hype})", "high"))
            if min_trust > 0 and trust_score <= min_trust:
                triggers.append(("Watchlist Trust Warning", f"{symbol} trust dropped to {trust_score}% (threshold ≤ {min_trust}%)", "critical"))
            if target_price > 0 and price >= target_price:
                triggers.append(("Watchlist Price Target", f"{symbol} hit ${price:.6f} (target ≥ ${target_price:.6f})", "medium"))

            for title, message, severity in triggers:
                existing = list(
                    db["alerts"]
                    .find({"coin_symbol": symbol, "title": title}, {"_id": 0})
                    .sort("created_at", DESCENDING)
                    .limit(1)
                )
                if existing and isinstance(existing[0].get("created_at"), datetime) and existing[0]["created_at"] > recent_cutoff:
                    continue
                db["alerts"].insert_one(
                    {
                        "id": get_next_sequence("alerts"),
                        "type": "danger" if severity == "critical" else "warning",
                        "title": title,
                        "coin_symbol": symbol,
                        "message": message,
                        "severity": severity,
                        "status": "active",
                        "created_at": now,
                    }
                )

    async def run_realtime_tick(self, bypass_cache: bool = False, include_social: bool = False) -> dict[str, Any]:
        async with self._tick_lock:
            db = SessionLocal()
            all_coins = list(db["coins"].find({}, {"_id": 0}).sort("hype_score", DESCENDING))
            by_symbol = {str(c["symbol"]).upper(): c for c in all_coins}

            target_coins: list[dict[str, Any]] = []
            seen: set[str] = set()
            for sym in PRIORITY_SYMBOLS:
                if sym in by_symbol:
                    target_coins.append(by_symbol[sym])
                    seen.add(sym)
            for coin in all_coins:
                sym = str(coin["symbol"]).upper()
                if sym not in seen and len(target_coins) < 10:
                    target_coins.append(coin)
                    seen.add(sym)

            updated_symbols: list[str] = []
            now = datetime.utcnow()

            async with httpx.AsyncClient(timeout=8.0) as client:
                pair_results = await asyncio.gather(
                    *[
                        fetch_top_pairs_for_symbol_async(
                            symbol=str(coin["symbol"]),
                            client=client,
                            timeout_seconds=7.0,
                            limit=1,
                            bypass_cache=bypass_cache,
                        )
                        for coin in target_coins
                    ],
                    return_exceptions=True,
                )

                for coin, pairs in zip(target_coins, pair_results):
                    if isinstance(pairs, Exception) or not pairs:
                        continue
                    pair = pairs[0]
                    symbol = str(coin["symbol"]).upper()
                    live_price = pair.get("price_usd")
                    if live_price is None or live_price <= 0:
                        continue

                    prev_price = float(coin.get("price") or live_price)
                    live_change = float(pair.get("price_change_h24") if pair.get("price_change_h24") is not None else coin.get("change_24h", 0.0))
                    live_volume = float(pair.get("volume_h24") if pair.get("volume_h24") is not None else coin.get("volume_24h", 0.0))
                    live_mcap = float(pair.get("market_cap") if pair.get("market_cap") is not None else coin.get("market_cap", 0.0))
                    liquidity = float(pair.get("liquidity_usd") or 0.0)

                    # Recompute live hype, sentiment, trust & prediction scores from DEX + social signals.
                    social_docs = list(db["social_posts"].find({"coin_symbol": symbol}, {"_id": 0}).sort("created_at", DESCENDING).limit(25))
                    scored = compute_coin_scores(
                        live_change=live_change,
                        live_volume=live_volume,
                        live_mcap=live_mcap,
                        liquidity=liquidity,
                        social_docs=social_docs,
                    )
                    mentions_now = int(scored["mentions_now"])
                    hype_score = int(scored["hype_score"])
                    trust_score = int(scored["trust_score"])
                    sentiment_score = int(scored["sentiment_score"])
                    prediction = str(scored["prediction"])
                    prediction_confidence = int(scored["prediction_confidence"])
                    risk_level = str(scored["risk_level"])

                    db["coins"].update_one(
                        {"symbol": symbol},
                        {
                            "$set": {
                                "price": float(live_price),
                                "market_cap": live_mcap,
                                "volume_24h": live_volume,
                                "change_24h": round(live_change, 3),
                                "hype_score": hype_score,
                                "trust_score": trust_score,
                                "sentiment_score": sentiment_score,
                                "prediction": prediction,
                                "prediction_confidence": prediction_confidence,
                                "risk_level": risk_level,
                            }
                        },
                    )

                    latest_points = list(
                        db["trend_points"]
                        .find({"coin_symbol": symbol}, {"_id": 0})
                        .sort("ts", DESCENDING)
                        .limit(1)
                    )
                    prev_mentions = int(latest_points[0]["mentions"]) if latest_points else mentions_now
                    last_ts = latest_points[0].get("ts") if latest_points else None
                    should_append_point = (
                        last_ts is None
                        or not isinstance(last_ts, datetime)
                        or (now - last_ts).total_seconds() >= 10
                    )
                    if should_append_point:
                        db["trend_points"].insert_one(
                            {
                                "coin_symbol": symbol,
                                "ts": now,
                                "mentions": mentions_now,
                                "sentiment": sentiment_score,
                                "price": float(live_price),
                            }
                        )

                    mention_delta = (mentions_now - prev_mentions) / max(prev_mentions, 1)
                    self._maybe_create_live_alert(
                        db=db,
                        symbol=symbol,
                        prev_price=prev_price,
                        new_price=float(live_price),
                        change_24h=live_change,
                        mentions=mentions_now,
                        mention_delta=mention_delta,
                        sentiment=sentiment_score,
                    )
                    self._check_watchlist_thresholds(
                        db=db,
                        symbol=symbol,
                        price=float(live_price),
                        hype_score=hype_score,
                        trust_score=trust_score,
                    )
                    updated_symbols.append(symbol)

                if include_social:
                    await self._fetch_public_reddit_pulse(client)

            self.tick_count += 1
            self.last_tick_at = now
            self.last_updated_symbols = updated_symbols
            self.last_error = None

            await self.broadcast(event="market_tick")
            return self.status_summary()

    async def _loop(self) -> None:
        settings = get_settings()
        interval = max(5, int(settings.realtime_interval_seconds))
        self.running = True
        try:
            # Run initial sync immediately so dashboard starts fresh.
            try:
                await self.run_realtime_tick(bypass_cache=False, include_social=True)
            except Exception as exc:
                self.last_error = str(exc)
                logger.warning("Initial realtime tick failed: %s", exc)

            while self.running:
                await asyncio.sleep(interval)
                if not self.running:
                    break
                try:
                    include_social = (self.tick_count % 4) == 0
                    await self.run_realtime_tick(bypass_cache=True, include_social=include_social)
                except Exception as exc:
                    self.last_error = str(exc)
                    logger.warning("Realtime tick failed: %s", exc)
        except asyncio.CancelledError:
            pass
        finally:
            self.running = False

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop(), name="hypex-realtime-loop")

    async def stop(self) -> None:
        self.running = False
        if self._task is not None and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None


realtime_hub = RealtimeHub()
