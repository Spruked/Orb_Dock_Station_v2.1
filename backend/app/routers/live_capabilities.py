"""Diagnostics live test controls: the owner's experimental controls over what CALI has, and independent
observation of what she does with it.

Nothing here operates a tool. The owner switches capabilities on or off (saved to the profile CALI's runtime
enforces), sets the governance authority tier and boundaries (stored by the governance runtime), and sets the
loop limits. The event stream and telemetry are read from the runtimes as they measured them.
"""
from typing import List, Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

from app.core.security import decode_token
from app.models import ProfileUpdate, ToolEntry
from app.services.profile_service import profile_service
from app.services.vault_client import vault_client

router = APIRouter(prefix="/diagnostics/live", tags=["Diagnostics live test controls"])


def get_current_owner(authorization: str = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid authorization")
    payload = decode_token(authorization.split(" ")[1])
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid token")
    return payload


def _runtime(route: str, payload=None, method_put: bool = False):
    try:
        if method_put:
            return vault_client.put(route, payload)
        return vault_client.call(route, payload, pass_through=True)
    except HTTPException as error:
        if error.status_code in (401, 403, 404, 409, 422, 429):
            raise
        raise HTTPException(503, f"CALI's runtime is unavailable: {error.detail}") from error


@router.get("/capabilities")
def capabilities(owner=Depends(get_current_owner)):
    """Every capability with its switch, live reachability, governance declaration and last outcome."""
    return _runtime("/capabilities")


@router.get("/events")
def events(after: int = 0, owner=Depends(get_current_owner)):
    return _runtime(f"/capabilities/events?after={max(0, int(after))}")


@router.get("/telemetry")
def telemetry(owner=Depends(get_current_owner)):
    return _runtime("/capabilities/telemetry")


class SwitchUpdate(BaseModel):
    enabled: bool


@router.put("/capabilities/{capability_id}")
def set_switch(capability_id: str, update: SwitchUpdate, owner=Depends(get_current_owner)):
    """Turn one capability on or off in the profile CALI's runtime enforces."""
    inventory = _runtime("/capabilities?probe=false")
    known = {item.get("id"): item for item in inventory.get("capabilities", [])}
    item = known.get(capability_id)
    if item is None:
        raise HTTPException(404, "CALI has no capability with that id")
    if not item.get("requestable", True):
        raise HTTPException(409, "This is a status row; it is controlled by its own owner controls (voice, mic)")
    profile_id = inventory.get("profile_id")
    if not profile_id:
        desktop = [p for p in profile_service.list_profiles() if p.channel.value == "desktop"]
        if len(desktop) != 1:
            raise HTTPException(409, inventory.get("switch_reason") or "No single desktop profile is in force")
        profile_id = desktop[0].id
    profile = profile_service.get_profile(profile_id)
    if profile is None:
        raise HTTPException(404, "The profile in force was not found")
    tools: List[ToolEntry] = [t for t in profile.tools if t.id != capability_id]
    tools.append(ToolEntry(id=capability_id, name=item.get("name", capability_id),
                           description=item.get("purpose", ""), enabled=update.enabled, requires_approval=True,
                           category=item.get("class", "general")))
    profile_service.update_profile(profile_id, ProfileUpdate(tools=tools))
    return {"capability": capability_id, "enabled": update.enabled, "profile_id": profile_id}


class PolicyUpdate(BaseModel):
    authority: Literal["none", "truth", "guidance", "action", "sensitive_action"]
    forbidden_regions: List[str] = Field(default_factory=list, max_length=200)
    dangerous_capabilities: List[str] = Field(default_factory=list, max_length=200)


@router.get("/governance")
def governance(owner=Depends(get_current_owner)):
    return _runtime("/governance/policy")


@router.put("/governance")
def set_governance(update: PolicyUpdate, owner=Depends(get_current_owner)):
    return _runtime("/governance/policy", update.model_dump(), method_put=True)


class LoopSettings(BaseModel):
    step_limit: int = Field(ge=1, le=20)
    repeat_limit: int = Field(ge=1, le=5)
    turn_budget_s: int = Field(default=300, ge=30, le=1800)


@router.put("/settings")
def set_settings(settings: LoopSettings, owner=Depends(get_current_owner)):
    return _runtime("/capabilities/settings", settings.model_dump(), method_put=True)
