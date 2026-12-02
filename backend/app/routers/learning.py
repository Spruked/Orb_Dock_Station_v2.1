"""Owner-facing Learning & Development, backed by CALI's canonical SKG in the Orbot runtime.

Every route here is a thin, authenticated pass-through to the Orbot communication runtime's
/skg routes (runtime/communication/service.py), using the same local Dock token as the rest of the
Dock (`vault_client`). The Dock never stores learning data of its own and never decides anything
about it: what CALI has learned, its status, and every owner decision are recorded by the SKG.

Errors are passed through with the runtime's own status and detail (a missing item is 404, a
refused owner decision is 409), and an unreachable runtime is reported as exactly that.
"""
import json
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.profiles import get_current_owner
from app.services.vault_client import vault_client

router = APIRouter(prefix="/learning", tags=["Learning & Development"])

RUNTIME_TIMEOUT_S = 15
SUBJECTS = {"owner", "cali"}
STATUSES = {"provisional", "established", "superseded", "rejected", "retired", "expired", "dormant"}


def _runtime(route: str, payload: dict | None = None) -> dict:
    """Call the Orbot runtime. GET without a payload, POST with one."""
    try:
        token = vault_client.token_path.read_text(encoding="utf-8").strip()
    except OSError as error:
        raise HTTPException(503, "Dock token unavailable; the Orbot runtime has not issued it yet") from error
    request = Request(vault_client.endpoint + route,
                      data=None if payload is None else json.dumps(payload).encode("utf-8"),
                      headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
                      method="GET" if payload is None else "POST")
    try:
        with urlopen(request, timeout=RUNTIME_TIMEOUT_S) as response:
            return json.load(response)
    except HTTPError as error:
        try:
            body = json.loads(error.read().decode("utf-8"))
            detail = body.get("detail") if isinstance(body, dict) else None
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            detail = None
        raise HTTPException(error.code, detail or f"Orbot runtime refused the request ({error.code})") from error
    except (URLError, TimeoutError, OSError) as error:
        raise HTTPException(503, "Orbot communication runtime is not reachable") from error


def _item_route(item_id: str, suffix: str = "") -> str:
    if not item_id or len(item_id) > 80:
        raise HTTPException(400, "A development item id is required")
    return f"/skg/development/{quote(item_id, safe='')}{suffix}"


class OwnerSetup(BaseModel):
    approve_inculcation: bool = True


class MaintenanceRequest(BaseModel):
    idle: bool = False


class OwnerCorrection(BaseModel):
    content: str = Field(min_length=1, max_length=2400)
    retracts: list[str] = Field(default_factory=list, max_length=50)
    session_id: str | None = None
    evidence_ref: str | None = Field(default=None, max_length=500)


class OwnerDecision(BaseModel):
    note: str = Field(default="", max_length=500)       # same limit the runtime enforces


@router.get("/status")
def status(owner=Depends(get_current_owner)):
    return _runtime("/skg/status")


@router.get("/events")
def events(search: str = "", kind: str = "", verification: str = "", page: int = 1,
           page_size: int = 25, owner=Depends(get_current_owner)):
    query = urlencode({"search": search, "kind": kind, "verification": verification,
                       "page": max(1, page), "page_size": max(1, min(page_size, 200))})
    return _runtime("/skg/events?" + query)


@router.get("/retrieve")
def retrieve(query: str, session_id: str | None = None, limit: int = 12,
             owner=Depends(get_current_owner)):
    query_string = urlencode({"query": query, "session_id": session_id or "", "limit": limit})
    return _runtime("/skg/retrieve?" + query_string)


@router.get("/development")
def development(subject: str = "", status: str = "", category: str = "", page: int = 1, page_size: int = 50,
                owner=Depends(get_current_owner)):
    """What CALI has learned about the owner (subject=owner) and developed in herself (subject=cali)."""
    if subject and subject not in SUBJECTS:
        raise HTTPException(400, f"subject must be one of {sorted(SUBJECTS)}")
    if status and status not in STATUSES:
        raise HTTPException(400, f"status must be one of {sorted(STATUSES)}")
    params = {"page": max(1, page), "page_size": max(1, min(page_size, 200))}
    params.update({k: v for k, v in (("subject", subject), ("status", status), ("category", category)) if v})
    return _runtime("/skg/development?" + urlencode(params))


@router.get("/development/{item_id}/trace")
def trace(item_id: str, owner=Depends(get_current_owner)):
    """The seven stages for one item, each established only from its own records."""
    return _runtime(_item_route(item_id, "/trace"))


@router.post("/development/{item_id}/confirm")
def confirm(item_id: str, req: OwnerDecision, owner=Depends(get_current_owner)):
    """Owner confirms a learned item. Recorded by the SKG as verified owner evidence."""
    return _runtime(_item_route(item_id, "/confirm"), {"note": req.note})


@router.post("/development/{item_id}/reject")
def reject(item_id: str, req: OwnerDecision, owner=Depends(get_current_owner)):
    """Owner rejects a learned item. Recorded by the SKG as verified owner evidence."""
    return _runtime(_item_route(item_id, "/reject"), {"note": req.note})


@router.get("/reflections")
def reflections(limit: int = 20, owner=Depends(get_current_owner)):
    """CALI's open reflections. They prompt thought; they carry no execution authority."""
    return _runtime("/skg/reflections?" + urlencode({"limit": max(1, min(limit, 100))}))


@router.post("/maintenance")
def maintenance(req: MaintenanceRequest, owner=Depends(get_current_owner)):
    return _runtime("/skg/maintenance", req.model_dump())


@router.post("/recovery")
def recovery(owner=Depends(get_current_owner)):
    return _runtime("/skg/recover", {})


@router.post("/corrections")
def correction(req: OwnerCorrection, owner=Depends(get_current_owner)):
    return _runtime("/skg/owner/correction", req.model_dump())


@router.post("/owner/setup")
def owner_setup(req: OwnerSetup, owner=Depends(get_current_owner)):
    """Approve CALI's inculcation file as it stands and make learning ready.

    There is no passphrase. The Orbot runtime approves with its own runtime authority key, which the
    Dock never sees; this route only carries the owner's signed-in decision to the runtime.
    """
    return _runtime("/skg/owner/setup", {"approve_inculcation": req.approve_inculcation})


# -- Seed files: untrusted content the owner offers CALI to learn from -------------------------------------
class SeedUpload(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_base64: str = Field(min_length=1, max_length=7_000_000)
    format: str | None = Field(default=None, max_length=12)
    source: str | None = Field(default=None, max_length=300)


class SeedDecision(BaseModel):
    index: int = Field(ge=0, le=10000)
    include: bool | None = None
    kind: str | None = Field(default=None, max_length=20)


class SeedAuthorization(BaseModel):
    decisions: list[SeedDecision] = Field(default_factory=list, max_length=1000)
    confirm: bool


def _seed_route(import_id: str, suffix: str = "") -> str:
    if not import_id or len(import_id) > 80:
        raise HTTPException(400, "A seed import id is required")
    return f"/seed/imports/{quote(import_id, safe='')}{suffix}"


@router.post("/seed")
def stage_seed(req: SeedUpload, owner=Depends(get_current_owner)):
    """Stage a seed file for review. The runtime validates it, preserves the original in A.I.M.S. and proposes
    a classification; nothing is learned until the owner authorizes it. Desktop imports only."""
    return _runtime("/seed/imports", {**req.model_dump(exclude_none=True), "surface": "desktop"})


@router.get("/seed")
def list_seeds(owner=Depends(get_current_owner)):
    return _runtime("/seed/imports")


@router.get("/seed/{import_id}")
def get_seed(import_id: str, owner=Depends(get_current_owner)):
    return _runtime(_seed_route(import_id))


@router.post("/seed/{import_id}/authorize")
def authorize_seed(import_id: str, req: SeedAuthorization, owner=Depends(get_current_owner)):
    if req.confirm is not True:
        raise HTTPException(422, "Authorization must be confirmed explicitly")
    who = str(owner.get("sub") or "owner")
    return _runtime(_seed_route(import_id, "/authorize"),
                    {"decisions": [d.model_dump(exclude_none=True) for d in req.decisions], "authorized_by": who,
                     "confirm": True})


@router.post("/seed/{import_id}/reject")
def reject_seed(import_id: str, owner=Depends(get_current_owner)):
    return _runtime(_seed_route(import_id, "/reject"), {"rejected_by": str(owner.get("sub") or "owner")})
