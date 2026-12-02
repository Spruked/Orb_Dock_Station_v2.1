"""Statistics panel: measured values only.

Every number comes from what CALI's runtimes observed (latencies, turns, playback outcomes, capability
outcomes, governance decisions, the evidence journal). A statistic with no measurement is reported as
unknown, never as zero. Nothing here is seeded or simulated.
"""
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException

from app.core.security import decode_token
from app.services.vault_client import vault_client

router = APIRouter(prefix="/statistics", tags=["Statistics"])


def get_current_owner(authorization: str = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid authorization")
    token = authorization.split(" ")[1]
    payload = decode_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid token")
    return payload


@router.get("")
def measured_statistics(days: Optional[int] = None, owner=Depends(get_current_owner)):
    if days is not None and not 1 <= days <= 3650:
        raise HTTPException(422, "days must be 1 to 3650")
    try:
        return vault_client.call(f"/statistics{f'?days={days}' if days else ''}")
    except HTTPException as error:
        raise HTTPException(503, f"CALI's runtime is unavailable, so no statistics can be measured: {error.detail}") from error
