from datetime import datetime

from fastapi import APIRouter

from app.core.config import get_settings
from app.db.session import get_storage_backend
from app.schemas import HealthResponse
from app.services.realtime_engine import realtime_hub

router = APIRouter()


@router.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    settings = get_settings()
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        environment=settings.environment,
        timestamp=datetime.utcnow(),
        storage_backend=get_storage_backend(),
        realtime_running=realtime_hub.running,
        realtime_ticks=realtime_hub.tick_count,
    )
