"""Tools & Permissions panel"""
from fastapi import APIRouter, HTTPException, Depends, Header
from typing import Any, Dict, List
from app.models import ToolEntry, ProfileUpdate
from app.services.profile_service import profile_service
from app.services.stage_governor import stage_governor
from app.services.vault_client import vault_client
from app.core.security import decode_token

router = APIRouter(prefix="/tools", tags=["Tools & Permissions"])

RUNTIME_TOOL_METADATA = {
    "research.public_json": {"name": "Public Research", "description": "Owner-authenticated read-only public JSON research.", "category": "Research"},
    "morbs.research_and_diagnostics": {"name": "Research & Diagnostics Plans", "description": "Governed research and diagnostic plans; execution remains disabled.", "category": "Research"},
    "pointer.desktop_guidance": {"name": "Desktop Pointer Guidance", "description": "Presentation guidance only; no click, typing, or execution.", "category": "Desktop"},
    "aims.vault_memory": {"name": "AIMS Vault Memory", "description": "Existing host memory writer for durable, provenance-preserving retention.", "category": "Memory"},
    "viv.relationships_and_dossiers": {"name": "VIV Relationships & Dossiers", "description": "VIV relationship and dossier integration surface.", "category": "VIV"},
}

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
    runtime_capabilities = runtime_snapshot.get("capabilities", []) if isinstance(runtime_snapshot, dict) else []
    runtime_by_id = {
        str(item.get("id")): item for item in runtime_capabilities
        if isinstance(item, dict) and item.get("id")
    }

    catalog: Dict[str, Dict[str, Any]] = {}
    for raw_item in runtime_capabilities + GOOGLE_INTEGRATIONS:
        item = {**RUNTIME_TOOL_METADATA.get(str(raw_item.get("id")), {}), **raw_item} if isinstance(raw_item, dict) else raw_item
        if not isinstance(item, dict) or not item.get("id"):
            continue
        catalog.setdefault(str(item["id"]), item)
    for item in p.tools:
        catalog.setdefault(item.id, {
            "id": item.id,
            "name": item.name,
            "description": item.description,
            "category": item.category,
            "requires_approval": item.requires_approval,
            "limitations": ["not_registered_in_live_runtime"],
        })

    inventory = []
    for tool_id, item in catalog.items():
        saved = configured.get(tool_id)
        runtime = runtime_by_id.get(tool_id)
        inventory.append({
            "id": tool_id,
            "name": saved.name if saved else item.get("name", tool_id),
            "description": saved.description if saved else item.get("description", ""),
            "category": saved.category if saved else item.get("category", "general"),
            "requires_approval": saved.requires_approval if saved else bool(item.get("requires_approval", True)),
            "enabled": saved.enabled if saved else False,
            "profile_configured": saved is not None,
            "wired": runtime is not None,
            "runtime_status": runtime.get("status") if runtime else "not_wired",
            "readiness": runtime.get("readiness", {}) if runtime else {},
            "authority": runtime.get("authority") if runtime else "none",
            "limitations": list(dict.fromkeys((runtime or {}).get("limitations", []) + item.get("limitations", []))),
            "source": "live_runtime" if runtime else "known_integration_or_profile",
        })
    inventory.sort(key=lambda item: (str(item["category"]).lower(), str(item["name"]).lower()))
    return {
        "profile_id": profile_id,
        "tools": inventory,
        "runtime_connected": not runtime_error,
        "runtime_error": runtime_error,
        "execution_authority": False,
        "note": "Profile toggles are saved settings only. Wired status comes from the live Orbot capability registry; not-wired tools cannot execute.",
    }

@router.get("/{profile_id}/stage/{stage}")
async def get_stage_tools(profile_id: str, stage: str, owner=Depends(get_current_owner)):
    p = profile_service.get_profile(profile_id)
    if not p:
        raise HTTPException(status_code=404, detail="Profile not found")
    return stage_governor.get_stage_tools(stage, p.tools)
