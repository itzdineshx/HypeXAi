from fastapi import APIRouter, Depends
from pymongo.database import Database

from app.db.session import get_db
from app.schemas.playground import PlaygroundSimulationRequest, PlaygroundSimulationResponse
from app.services.meme_dataset_scoring import score_meme_coin_dataset
from app.services.model_training import train_all_models
from app.services.playground_simulation import simulate_playground
from app.services.realtime_engine import realtime_hub

router = APIRouter()


@router.post("/train-all")
async def train_models(db: Database = Depends(get_db)) -> dict[str, dict]:
    result = train_all_models(db)
    await realtime_hub.broadcast(event="models_trained")
    return result


@router.post("/score-meme-data")
async def score_meme_data(db: Database = Depends(get_db)) -> dict[str, object]:
    result = score_meme_coin_dataset(db=db)
    await realtime_hub.broadcast(event="dataset_scored")
    return result


@router.post("/playground-simulate", response_model=PlaygroundSimulationResponse)
def playground_simulate(payload: PlaygroundSimulationRequest, _: Database = Depends(get_db)) -> PlaygroundSimulationResponse:
    return simulate_playground(payload)
