"""Owner-facing Learning & Development backed by CALI's canonical SKG."""
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.profiles import get_current_owner
from app.services.vault_client import vault_client

router = APIRouter(prefix="/learning", tags=["Learning & Development"])


class OwnerSetup(BaseModel):
    approve_inculcation: bool = True


class MaintenanceRequest(BaseModel):
    idle: bool = False


class OwnerCorrection(BaseModel):
    content: str = Field(min_length=1, max_length=2400)
    retracts: list[str] = Field(default_factory=list, max_length=50)
    session_id: str | None = None
    evidence_ref: str | None = Field(default=None, max_length=500)


@router.get("/status")
def status(owner=Depends(get_current_owner)):
    return vault_client.call("/skg/status")


@router.get("/events")
def events(search: str = "", kind: str = "", verification: str = "", page: int = 1,
           page_size: int = 25, owner=Depends(get_current_owner)):
    query = urlencode({"search": search, "kind": kind, "verification": verification,
                       "page": page, "page_size": page_size})
    return vault_client.call("/skg/events?" + query)


@router.get("/retrieve")
def retrieve(query: str, session_id: str | None = None, limit: int = 12,
             owner=Depends(get_current_owner)):
    query_string = urlencode({"query": query, "session_id": session_id or "", "limit": limit})
    return vault_client.call("/skg/retrieve?" + query_string)


@router.post("/maintenance")
def maintenance(req: MaintenanceRequest, owner=Depends(get_current_owner)):
    return vault_client.call("/skg/maintenance", req.model_dump())


@router.post("/recovery")
def recovery(owner=Depends(get_current_owner)):
    return vault_client.call("/skg/recover", {})


@router.post("/corrections")
def correction(req: OwnerCorrection, owner=Depends(get_current_owner)):
    return vault_client.call("/skg/owner/correction", req.model_dump())


@router.post("/owner/setup")
def owner_setup(req: OwnerSetup, owner=Depends(get_current_owner)):
    # Authorization remains in ORBOT_CALI_OWNER_PASSPHRASE; Dock never sees or
    # forwards the owner secret and does not create a second enrollment path.
    try:
        return vault_client.call("/skg/owner/setup", {"approve_inculcation": req.approve_inculcation})
    except HTTPException as error:
        raise HTTPException(error.status_code, "Owner setup was not completed") from error

