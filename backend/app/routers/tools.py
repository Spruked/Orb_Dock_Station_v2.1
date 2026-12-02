"""Tools & Permissions panel"""
from fastapi import APIRouter, HTTPException, Depends, Header
from typing import Any, Dict, List
from app.models import ToolEntry, ProfileUpdate
from app.services.profile_service import profile_service
from app.services.stage_governor import stage_governor
from app.services.vault_client import vault_client
from app.core.security import decode_token

router = APIRouter(prefix="/tools", tags=["Tools & Permissions"])

CLASS_CATEGORY = {"observe": "Perception", "present": "Presence and pointing", "act": "Interaction and navigation",
                  "communicate": "Communication", "remember": "Memory"}

GOOGLE_INTEGRATIONS = [
    {
        "id": "google.gmail",
        "name": "Google Gmail",
        "description": "Read and manage Gmail correspondence through an authenticated Google connector.",
        "category": "Google",
        "requires_approval": True,
        "limitations": ["connector_not_registered", "no_runtime_execution"],
    },
    {
        "id": "google.calendar",
        "name": "Google Calendar",
        "description": "Read and manage calendar events through an authenticated Google connector.",
        "category": "Google",
        "requires_approval": True,
        "limitations": ["connector_not_registered", "no_runtime_execution"],
    },
    {
        "id": "google.drive",
        "name": "Google Drive",
        "description": "Search and work with Drive files through an authenticated Google connector.",
        "category": "Google",
        "requires_approval": True,
        "limitations": ["connector_not_registered", "no_runtime_execution"],
    },
    {
        "id": "google.contacts",
        "name": "Google Contacts",
        "description": "Read contact data through an authenticated Google connector.",
        "category": "Google",
        "requires_approval": True,
        "limitations": ["connector_not_registered", "no_runtime_execution"],
    },
]

def get_current_owner(authorization: str = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid authorization")
    token = authorization.split(" ")[1]
    payload = decode_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid token")
    return payload

@router.get("/{profile_id}", response_model=List[ToolEntry])
async def get_tools(profile_id: str, owner=Depends(get_current_owner)):
    p = profile_service.get_profile(profile_id)
    if not p:
        raise HTTPException(status_code=404, detail="Profile not found")
    return p.tools

@router.patch("/{profile_id}", response_model=List[ToolEntry])
async def update_tools(profile_id: str, tools: List[ToolEntry], owner=Depends(get_current_owner)):
    p = profile_service.update_profile(profile_id, ProfileUpdate(tools=tools))
    if not p:
        raise HTTPException(status_code=404, detail="Profile not found")
    return p.tools


@router.get("/{profile_id}/inventory")
async def get_tool_inventory(profile_id: str, owner=Depends(get_current_owner)) -> Dict[str, Any]:
    """Combine saved profile settings with the authenticated live capability registry."""
    p = profile_service.get_profile(profile_id)
    if not p:
        raise HTTPException(status_code=404, detail="Profile not found")

    configured = {item.id: item for item in p.tools}
    runtime_error = ""
    try:
        runtime_snapshot = vault_client.call("/capabilities")
    except HTTPException as error:
        runtime_snapshot = {"capabilities": []}
        runtime_error = str(error.detail)
    runtime_by_id = {str(item.get("id")): item for item in runtime_snapshot.get("capabilities", [])
                     if isinstance(item, dict) and item.get("id")}
    inventory = []
    for tool_id, runtime in runtime_by_id.items():
        saved = configured.get(tool_id)
        inventory.append({
            "id": tool_id, "name": runtime.get("name", tool_id), "description": runtime.get("purpose", ""),
            "category": CLASS_CATEGORY.get(runtime.get("class"), "General"),
            "requires_approval": True, "requestable": runtime.get("requestable", True),
            "enabled": bool(saved.enabled) if saved else False, "profile_configured": saved is not None,
            "wired": bool(runtime.get("wired")),
            "runtime_status": ("status only" if not runtime.get("requestable", True) else
                               "available" if runtime.get("available") else
                               "not wired" if not runtime.get("wired") else "switched off"),
            # Measured by CALI's runtime for the profile it enforces: configured, connecting, reachable, ready,
            # executing, unavailable, rejected, failed (or status_only).
            "connection": runtime.get("connection") or {}, "executing": runtime.get("executing", 0),
            "enforced": runtime_snapshot.get("profile_id") == profile_id,
            "readiness": runtime.get("live") or {}, "authority": (runtime.get("governance") or {}).get("authority"),
            "limitations": [runtime.get("boundaries")] if runtime.get("boundaries") else [],
            "source": "live_runtime",
        })
    for item in GOOGLE_INTEGRATIONS:
        saved = configured.get(item["id"])
        inventory.append({**{k: item[k] for k in ("id", "name", "description", "category", "requires_approval")},
                          "requestable": True, "enabled": bool(saved.enabled) if saved else False,
                          "profile_configured": saved is not None, "wired": False, "runtime_status": "not wired",
                          "connection": {"state": "unavailable", "reason": "no authenticated connector registered"},
                          "executing": 0, "enforced": runtime_snapshot.get("profile_id") == profile_id,
                          "readiness": {}, "authority": None, "limitations": item["limitations"],
                          "source": "known_integration"})
    inventory.sort(key=lambda item: (str(item["category"]).lower(), str(item["name"]).lower()))
    return {
        "profile_id": profile_id,
        "enforced_profile_id": runtime_snapshot.get("profile_id"),
        "tools": inventory,
        "runtime_connected": not runtime_error,
        "runtime_error": runtime_error,
        "execution_authority": False,
        "enforced": runtime_snapshot.get("profile_id") == profile_id,
        "note": "One setting source: these switches and the Diagnostics live test switches are the same saved profile "
                "setting, enforced by CALI's runtime for the profile in force. Every request she makes still passes "
                "Core-4 and Hard Admission in the governance runtime.",
    }

@router.get("/{profile_id}/stage/{stage}")
async def get_stage_tools(profile_id: str, stage: str, owner=Depends(get_current_owner)):
    p = profile_service.get_profile(profile_id)
    if not p:
        raise HTTPException(status_code=404, detail="Profile not found")
    return stage_governor.get_stage_tools(stage, p.tools)
