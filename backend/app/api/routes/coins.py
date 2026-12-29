from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
import httpx
from pymongo import DESCENDING
from pymongo.database import Database

from app.db.session import get_db
from app.schemas import AlertOut, CoinDetailOut, CoinOut, CoinRealtimeOut, DexPairOut, DexTokenProfileOut, InfluencerOut
from app.services.dexscreener import (
    compute_onchain_whale_metrics,
    fetch_realtime_coin_snapshot_async,
    fetch_top_pairs_for_symbol_async,
    market_mood_emoji,
)
from app.services.realtime_engine import compute_coin_scores, realtime_hub

router = APIRouter()


@router.get("", response_model=list[CoinOut])
def list_coins(
    search: str | None = Query(default=None),
    min_hype_score: int | None = Query(default=None, ge=0, le=100),
    limit: int = Query(default=50, ge=1, le=200),
    db: Database = Depends(get_db),
) -> list[CoinOut]:
    query: dict[str, object] = {}
    if search:
        escaped = search.strip()
        query["$or"] = [{"symbol": {"$regex": escaped, "$options": "i"}}, {"name": {"$regex": escaped, "$options": "i"}}]
    if min_hype_score is not None:
        query["hype_score"] = {"$gte": min_hype_score}
    docs = list(db["coins"].find(query, {"_id": 0}).sort("hype_score", DESCENDING).limit(limit))
    return [CoinOut(**doc) for doc in docs]


@router.get("/{symbol}", response_model=CoinDetailOut)
async def get_coin(symbol: str, db: Database = Depends(get_db)) -> CoinDetailOut:
    coin = db["coins"].find_one({"symbol": symbol.upper()}, {"_id": 0})
    if not coin:
        raise HTTPException(status_code=404, detail=f"Coin '{symbol}' not found")

    async with httpx.AsyncClient(timeout=8.0) as client:
        snapshot = await fetch_realtime_coin_snapshot_async(symbol=str(coin["symbol"]), client=client)

    pair_payload = snapshot.get("dex_pair")
    profile_payload = snapshot.get("dex_profile")
    dex_pair = DexPairOut(**pair_payload) if pair_payload else None
    dex_profile = DexTokenProfileOut(**profile_payload) if profile_payload else None

    price_change = (
        dex_pair.price_change_h24 if dex_pair and dex_pair.price_change_h24 is not None else float(coin["change_24h"])
    )
    mood_emoji = market_mood_emoji(price_change, int(coin["trust_score"]), int(coin["hype_score"]))

    return CoinDetailOut(
        symbol=str(coin["symbol"]),
        name=str(coin["name"]),
        price=dex_pair.price_usd if dex_pair and dex_pair.price_usd is not None else float(coin["price"]),
        market_cap=dex_pair.market_cap if dex_pair and dex_pair.market_cap is not None else float(coin["market_cap"]),
        volume_24h=dex_pair.volume_h24 if dex_pair and dex_pair.volume_h24 is not None else float(coin["volume_24h"]),
        change_24h=price_change,
        hype_score=int(coin["hype_score"]),
        trust_score=int(coin["trust_score"]),
        sentiment_score=int(coin["sentiment_score"]),
        prediction=str(coin["prediction"]),
        prediction_confidence=int(coin["prediction_confidence"]),
        risk_level=str(coin["risk_level"]),
        dex_pair=dex_pair,
        dex_profile=dex_profile,
        emoji=snapshot.get("emoji") or "\U0001FA99",
        market_emoji=mood_emoji,
        price_source="dexscreener" if dex_pair else "local_db",
        last_updated=datetime.utcnow(),
    )


@router.get("/{symbol}/realtime", response_model=CoinRealtimeOut)
async def get_coin_realtime(symbol: str, db: Database = Depends(get_db)) -> CoinRealtimeOut:
    coin = db["coins"].find_one({"symbol": symbol.upper()}, {"_id": 0})
    if not coin:
        raise HTTPException(status_code=404, detail=f"Coin '{symbol}' not found")

    async with httpx.AsyncClient(timeout=8.0) as client:
        snapshot = await fetch_realtime_coin_snapshot_async(symbol=str(coin["symbol"]), client=client)

    pair_payload = snapshot.get("dex_pair")
    profile_payload = snapshot.get("dex_profile")
    top_pairs_payload = snapshot.get("top_pairs") or []

    dex_pair = DexPairOut(**pair_payload) if pair_payload else None
    dex_profile = DexTokenProfileOut(**profile_payload) if profile_payload else None
    top_pairs = [DexPairOut(**pair) for pair in top_pairs_payload]

    price_change = (
        dex_pair.price_change_h24 if dex_pair and dex_pair.price_change_h24 is not None else float(coin["change_24h"])
    )
    mood_emoji = market_mood_emoji(price_change, int(coin["trust_score"]), int(coin["hype_score"]))

    return CoinRealtimeOut(
        symbol=str(coin["symbol"]),
        name=str(coin["name"]),
        price=dex_pair.price_usd if dex_pair and dex_pair.price_usd is not None else float(coin["price"]),
        market_cap=dex_pair.market_cap if dex_pair and dex_pair.market_cap is not None else float(coin["market_cap"]),
        volume_24h=dex_pair.volume_h24 if dex_pair and dex_pair.volume_h24 is not None else float(coin["volume_24h"]),
        change_24h=price_change,
        hype_score=int(coin["hype_score"]),
        trust_score=int(coin["trust_score"]),
        sentiment_score=int(coin["sentiment_score"]),
        prediction=str(coin["prediction"]),
        prediction_confidence=int(coin["prediction_confidence"]),
        risk_level=str(coin["risk_level"]),
        dex_pair=dex_pair,
        dex_profile=dex_profile,
        top_pairs=top_pairs,
        emoji=snapshot.get("emoji") or "\U0001FA99",
        market_emoji=mood_emoji,
        price_source="dexscreener" if dex_pair else "local_db",
        last_updated=datetime.utcnow(),
    )


@router.post("/track/{symbol}", response_model=CoinRealtimeOut, status_code=201)
async def track_coin(symbol: str, db: Database = Depends(get_db)) -> CoinRealtimeOut:
    """Discover any meme token via DexScreener, score it, persist it, and broadcast live."""
    clean_symbol = symbol.strip().upper().lstrip("$")
    if not clean_symbol:
        raise HTTPException(status_code=400, detail="Invalid coin symbol")

    async with httpx.AsyncClient(timeout=8.0) as client:
        snapshot = await fetch_realtime_coin_snapshot_async(symbol=clean_symbol, client=client)

    pair_payload = snapshot.get("dex_pair")
    profile_payload = snapshot.get("dex_profile")
    top_pairs_payload = snapshot.get("top_pairs") or []

    existing = db["coins"].find_one({"symbol": clean_symbol}, {"_id": 0})
    if not pair_payload and not existing:
        raise HTTPException(status_code=404, detail=f"Token '{clean_symbol}' not found on DexScreener")

    dex_pair = DexPairOut(**pair_payload) if pair_payload else None
    dex_profile = DexTokenProfileOut(**profile_payload) if profile_payload else None
    top_pairs = [DexPairOut(**pair) for pair in top_pairs_payload]

    price = float(dex_pair.price_usd) if dex_pair and dex_pair.price_usd else float(existing["price"])
    market_cap = float(dex_pair.market_cap or 0.0) if dex_pair and dex_pair.market_cap is not None else float((existing or {}).get("market_cap", 0.0))
    volume_24h = float(dex_pair.volume_h24 or 0.0) if dex_pair and dex_pair.volume_h24 is not None else float((existing or {}).get("volume_24h", 0.0))
    change_24h = float(dex_pair.price_change_h24 or 0.0) if dex_pair and dex_pair.price_change_h24 is not None else float((existing or {}).get("change_24h", 0.0))
    liquidity = float(dex_pair.liquidity_usd or 0.0) if dex_pair else 0.0
    name = str((dex_pair.base_name if dex_pair and dex_pair.base_name else None) or (existing or {}).get("name") or clean_symbol)

    social_docs = list(db["social_posts"].find({"coin_symbol": clean_symbol}, {"_id": 0}).sort("created_at", DESCENDING).limit(25))
    scored = compute_coin_scores(
        live_change=change_24h,
        live_volume=volume_24h,
        live_mcap=market_cap,
        liquidity=liquidity,
        social_docs=social_docs,
    )

    coin_doc = {
        "symbol": clean_symbol,
        "name": name,
        "price": price,
        "market_cap": market_cap,
        "volume_24h": volume_24h,
        "change_24h": round(change_24h, 3),
        "hype_score": int(scored["hype_score"]),
        "trust_score": int(scored["trust_score"]),
        "sentiment_score": int(scored["sentiment_score"]),
        "prediction": str(scored["prediction"]),
        "prediction_confidence": int(scored["prediction_confidence"]),
        "risk_level": str(scored["risk_level"]),
    }
    db["coins"].update_one({"symbol": clean_symbol}, {"$set": coin_doc}, upsert=True)
    db["trend_points"].insert_one(
        {
            "coin_symbol": clean_symbol,
            "ts": datetime.utcnow(),
            "mentions": int(scored["mentions_now"]),
            "sentiment": int(scored["sentiment_score"]),
            "price": price,
        }
    )
    await realtime_hub.broadcast(event="coin_tracked")

    mood_emoji = market_mood_emoji(change_24h, coin_doc["trust_score"], coin_doc["hype_score"])
    return CoinRealtimeOut(
        **coin_doc,
        dex_pair=dex_pair,
        dex_profile=dex_profile,
        top_pairs=top_pairs,
        emoji=snapshot.get("emoji") or "\U0001FA99",
        market_emoji=mood_emoji,
        price_source="dexscreener" if dex_pair else "local_db",
        last_updated=datetime.utcnow(),
    )


@router.get("/{symbol}/onchain")
async def get_coin_onchain(symbol: str, db: Database = Depends(get_db)) -> dict[str, object]:
    clean_symbol = symbol.upper()
    coin = db["coins"].find_one({"symbol": clean_symbol}, {"_id": 0})
    if not coin:
        raise HTTPException(status_code=404, detail=f"Coin '{symbol}' not found")

    async with httpx.AsyncClient(timeout=8.0) as client:
        top_pairs = await fetch_top_pairs_for_symbol_async(symbol=clean_symbol, client=client, limit=5)

    return compute_onchain_whale_metrics(
        symbol=clean_symbol,
        top_pairs=top_pairs,
        fallback_mcap=float(coin.get("market_cap") or 0.0),
        fallback_volume=float(coin.get("volume_24h") or 0.0),
    )


@router.get("/{symbol}/alerts", response_model=list[AlertOut])
def get_coin_alerts(
    symbol: str,
    limit: int = Query(default=20, ge=1, le=100),
    db: Database = Depends(get_db),
) -> list[AlertOut]:
    docs = list(
        db["alerts"]
        .find({"coin_symbol": symbol.upper()}, {"_id": 0})
        .sort("created_at", DESCENDING)
        .limit(limit)
    )
    return [AlertOut(**doc) for doc in docs]


@router.get("/{symbol}/influencers", response_model=list[InfluencerOut])
def get_coin_influencers(symbol: str, db: Database = Depends(get_db)) -> list[InfluencerOut]:
    coin_exists = db["coins"].find_one({"symbol": symbol.upper()}, {"symbol": 1})
    if not coin_exists:
        raise HTTPException(status_code=404, detail=f"Coin '{symbol}' not found")
    docs = list(db["influencers"].find({}, {"_id": 0}).sort("impact_score", DESCENDING).limit(10))
    return [InfluencerOut(**doc) for doc in docs]
