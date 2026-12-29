from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from pymongo.database import Database

from app.db.session import get_db
from app.services.auth_service import get_optional_user

router = APIRouter()


class WatchlistUpsertRequest(BaseModel):
    coin_symbol: str = Field(min_length=1, max_length=16)
    min_hype_alert: int = Field(default=80, ge=0, le=100)
    min_trust_alert: int = Field(default=40, ge=0, le=100)
    target_price: float = Field(default=0.0, ge=0.0)


def _effective_user_id(user: dict[str, Any] | None) -> str:
    return str(user["user_id"]) if user else "default"


@router.get("")
def list_watchlist(
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: Database = Depends(get_db),
) -> list[dict[str, Any]]:
    user_id = _effective_user_id(user)
    items = list(db["watchlist"].find({"user_id": user_id}, {"_id": 0}))
    coins_map = {str(c["symbol"]).upper(): c for c in db["coins"].find({}, {"_id": 0})}

    enriched: list[dict[str, Any]] = []
    for item in items:
        sym = str(item["coin_symbol"]).upper()
        coin = coins_map.get(sym, {})
        enriched.append(
            {
                "coin_symbol": sym,
                "name": coin.get("name", sym),
                "price": float(coin.get("price", 0.0)),
                "change_24h": float(coin.get("change_24h", 0.0)),
                "hype_score": int(coin.get("hype_score", 0)),
                "trust_score": int(coin.get("trust_score", 0)),
                "risk_level": str(coin.get("risk_level", "Medium")),
                "min_hype_alert": int(item.get("min_hype_alert", 80)),
                "min_trust_alert": int(item.get("min_trust_alert", 40)),
                "target_price": float(item.get("target_price", 0.0)),
                "created_at": item.get("created_at"),
            }
        )
    return enriched


@router.post("", status_code=201)
def upsert_watchlist_item(
    payload: WatchlistUpsertRequest,
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: Database = Depends(get_db),
) -> dict[str, Any]:
    user_id = _effective_user_id(user)
    symbol = payload.coin_symbol.strip().upper().lstrip("$")
    if not symbol:
        raise HTTPException(status_code=400, detail="Invalid coin symbol")

    now = datetime.utcnow()
    doc = {
        "user_id": user_id,
        "coin_symbol": symbol,
        "min_hype_alert": payload.min_hype_alert,
        "min_trust_alert": payload.min_trust_alert,
        "target_price": payload.target_price,
        "created_at": now,
    }
    db["watchlist"].update_one(
        {"user_id": user_id, "coin_symbol": symbol},
        {"$set": doc},
        upsert=True,
    )
    return doc


@router.delete("/{symbol}")
def remove_watchlist_item(
    symbol: str,
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: Database = Depends(get_db),
) -> dict[str, object]:
    user_id = _effective_user_id(user)
    clean_symbol = symbol.strip().upper().lstrip("$")
    result = db["watchlist"].delete_many({"user_id": user_id, "coin_symbol": clean_symbol})
    return {"removed": int(result.deleted_count), "coin_symbol": clean_symbol}
