from datetime import datetime

from pydantic import BaseModel, Field


class APIMessage(BaseModel):
    message: str


class HealthResponse(BaseModel):
    status: str = Field(default="ok")
    service: str
    environment: str
    timestamp: datetime
    storage_backend: str = Field(default="sqlite")
    realtime_running: bool = Field(default=False)
    realtime_ticks: int = Field(default=0)
