from __future__ import annotations

from datetime import datetime
import secrets

from fastapi import APIRouter, Depends, HTTPException, status
from pymongo.database import Database

from app.db.session import get_db
from app.schemas.auth import (
    AuthTokenResponse,
    EmailLoginRequest,
    EmailRegisterRequest,
    UserOut,
    UserPreferencesOut,
    UserPreferencesUpdate,
    WalletNonceRequest,
    WalletNonceResponse,
    WalletVerifyRequest,
)
from app.services.auth_service import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
    verify_wallet_signature,
)

router = APIRouter()


@router.post("/register", response_model=AuthTokenResponse, status_code=201)
def register_email(payload: EmailRegisterRequest, db: Database = Depends(get_db)) -> AuthTokenResponse:
    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Please provide a valid email address.")

    existing = db["users"].find_one({"email": email}, {"_id": 0})
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    now = datetime.utcnow()
    user_doc = {
        "user_id": f"email:{email}",
        "email": email,
        "password_hash": hash_password(payload.password),
        "wallet_address": None,
        "auth_type": "email",
        "created_at": now,
    }
    db["users"].insert_one(user_doc)
    db["user_preferences"].update_one(
        {"user_id": user_doc["user_id"]},
        {
            "$set": {
                "user_id": user_doc["user_id"],
                "email_alerts_enabled": 1,
                "alert_email": email,
                "min_severity": "high",
                "updated_at": now,
            }
        },
        upsert=True,
    )

    token = create_access_token(user_doc)
    return AuthTokenResponse(
        access_token=token,
        user=UserOut(
            user_id=user_doc["user_id"],
            email=user_doc["email"],
            wallet_address=None,
            auth_type="email",
            created_at=now,
        ),
    )


@router.post("/login", response_model=AuthTokenResponse)
def login_email(payload: EmailLoginRequest, db: Database = Depends(get_db)) -> AuthTokenResponse:
    email = payload.email.strip().lower()
    user = db["users"].find_one({"email": email}, {"_id": 0})
    if not user or not user.get("password_hash") or not verify_password(payload.password, str(user["password_hash"])):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

    token = create_access_token(user)
    return AuthTokenResponse(
        access_token=token,
        user=UserOut(
            user_id=str(user["user_id"]),
            email=user.get("email"),
            wallet_address=user.get("wallet_address"),
            auth_type=str(user.get("auth_type", "email")),
            created_at=user.get("created_at"),
        ),
    )


@router.post("/wallet/nonce", response_model=WalletNonceResponse)
def issue_wallet_nonce(payload: WalletNonceRequest, db: Database = Depends(get_db)) -> WalletNonceResponse:
    address = payload.address.strip().lower()
    nonce = secrets.token_hex(16)
    now = datetime.utcnow()
    message = (
        f"Sign in to HypeX AI\n"
        f"Wallet: {address}\n"
        f"Nonce: {nonce}\n"
        f"Issued At: {now.isoformat()}Z"
    )
    db["auth_nonces"].update_one(
        {"wallet_address": address},
        {"$set": {"wallet_address": address, "nonce": nonce, "created_at": now}},
        upsert=True,
    )
    return WalletNonceResponse(address=address, nonce=nonce, message=message)


@router.post("/wallet/verify", response_model=AuthTokenResponse)
def verify_wallet(payload: WalletVerifyRequest, db: Database = Depends(get_db)) -> AuthTokenResponse:
    address = payload.address.strip().lower()
    nonce_doc = db["auth_nonces"].find_one({"wallet_address": address}, {"_id": 0})
    if not nonce_doc or nonce_doc["nonce"] not in payload.message:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired wallet sign-in nonce.")

    if not verify_wallet_signature(address, payload.message, payload.signature):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Wallet signature verification failed.")

    db["auth_nonces"].delete_many({"wallet_address": address})

    now = datetime.utcnow()
    user_id = f"wallet:{address}"
    existing = db["users"].find_one({"user_id": user_id}, {"_id": 0})
    if not existing:
        existing = {
            "user_id": user_id,
            "email": None,
            "password_hash": None,
            "wallet_address": address,
            "auth_type": "wallet",
            "created_at": now,
        }
        db["users"].insert_one(existing)

    token = create_access_token(existing)
    return AuthTokenResponse(
        access_token=token,
        user=UserOut(
            user_id=user_id,
            email=existing.get("email"),
            wallet_address=address,
            auth_type="wallet",
            created_at=existing.get("created_at"),
        ),
    )


@router.get("/me", response_model=UserOut)
def get_me(current_user: dict = Depends(get_current_user)) -> UserOut:
    return UserOut(
        user_id=str(current_user["user_id"]),
        email=current_user.get("email"),
        wallet_address=current_user.get("wallet_address"),
        auth_type=str(current_user.get("auth_type", "email")),
        created_at=current_user.get("created_at"),
    )


@router.get("/preferences", response_model=UserPreferencesOut)
def get_preferences(
    current_user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
) -> UserPreferencesOut:
    prefs = db["user_preferences"].find_one({"user_id": current_user["user_id"]}, {"_id": 0})
    if not prefs:
        return UserPreferencesOut(
            user_id=str(current_user["user_id"]),
            email_alerts_enabled=True,
            alert_email=str(current_user.get("email") or ""),
            min_severity="high",
        )
    return UserPreferencesOut(
        user_id=str(prefs["user_id"]),
        email_alerts_enabled=bool(prefs.get("email_alerts_enabled", True)),
        alert_email=str(prefs.get("alert_email") or ""),
        min_severity=str(prefs.get("min_severity") or "high"),
    )


@router.put("/preferences", response_model=UserPreferencesOut)
def update_preferences(
    payload: UserPreferencesUpdate,
    current_user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
) -> UserPreferencesOut:
    now = datetime.utcnow()
    db["user_preferences"].update_one(
        {"user_id": current_user["user_id"]},
        {
            "$set": {
                "user_id": current_user["user_id"],
                "email_alerts_enabled": int(payload.email_alerts_enabled),
                "alert_email": payload.alert_email.strip(),
                "min_severity": payload.min_severity,
                "updated_at": now,
            }
        },
        upsert=True,
    )
    return UserPreferencesOut(
        user_id=str(current_user["user_id"]),
        email_alerts_enabled=payload.email_alerts_enabled,
        alert_email=payload.alert_email.strip(),
        min_severity=payload.min_severity,
    )
