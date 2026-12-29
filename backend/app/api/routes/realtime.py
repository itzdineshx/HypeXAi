from __future__ import annotations

import asyncio

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse

from app.services.realtime_engine import realtime_hub

router = APIRouter()


@router.get("/realtime/status")
def get_realtime_status() -> dict[str, object]:
    return realtime_hub.status_summary()


@router.get("/realtime/snapshot")
def get_realtime_snapshot(symbol: str = Query(default="DOGE")) -> dict[str, object]:
    return realtime_hub.build_live_snapshot(event="snapshot", symbol=symbol)


@router.post("/realtime/refresh")
async def trigger_realtime_refresh(include_social: bool = Query(default=False)) -> dict[str, object]:
    status = await realtime_hub.run_realtime_tick(bypass_cache=True, include_social=include_social)
    snapshot = realtime_hub.build_live_snapshot(event="manual_refresh")
    return {"status": status, "snapshot": snapshot}


@router.get("/realtime/stream")
async def stream_realtime_sse(symbol: str = Query(default="DOGE")) -> StreamingResponse:
    queue = realtime_hub.subscribe_sse()

    async def event_generator():
        try:
            initial = realtime_hub.build_live_snapshot(event="connected", symbol=symbol)
            import json

            yield f"data: {json.dumps(initial, default=str)}\n\n"
            while True:
                try:
                    data = await asyncio.wait_for(queue.get(), timeout=25.0)
                    yield f"data: {data}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            realtime_hub.unsubscribe_sse(queue)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@router.websocket("/ws/live")
async def websocket_live_stream(websocket: WebSocket) -> None:
    await realtime_hub.connect_ws(websocket)
    try:
        initial = realtime_hub.build_live_snapshot(event="connected")
        await websocket.send_json(initial)
        while True:
            message = await websocket.receive_text()
            if message.strip().lower() == "refresh":
                await realtime_hub.run_realtime_tick(bypass_cache=True, include_social=False)
            elif message.strip().lower() == "ping":
                await websocket.send_json({"event": "pong"})
    except WebSocketDisconnect:
        realtime_hub.disconnect_ws(websocket)
    except Exception:
        realtime_hub.disconnect_ws(websocket)
