from __future__ import annotations

from datetime import datetime
from pydantic import BaseModel, Field


class EmailRegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=160)
    password: str = Field(min_length=6, max_length=128)


class EmailLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=160)
    password: str = Field(min_length=1, max_length=128)


class WalletNonceRequest(BaseModel):
    address: str = Field(min_length=10, max_length=64)


class WalletNonceResponse(BaseModel):
    address: str
    nonce: str
    message: str


class WalletVerifyRequest(BaseModel):
    address: str = Field(min_length=10, max_length=64)
    signature: str = Field(min_length=10, max_length=256)
    message: str = Field(min_length=10, max_length=512)


class UserOut(BaseModel):
    user_id: str
    email: str | None = None
    wallet_address: str | None = None
    auth_type: str
    created_at: datetime | None = None


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class UserPreferencesOut(BaseModel):
    user_id: str
    email_alerts_enabled: bool = True
    alert_email: str = ""
    min_severity: str = "high"


class UserPreferencesUpdate(BaseModel):
    email_alerts_enabled: bool = True
    alert_email: str = ""
    min_severity: str = "high"
