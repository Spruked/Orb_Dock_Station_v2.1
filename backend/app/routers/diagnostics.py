"""Diagnostics panel"""
from datetime import datetime, timezone
import json
from urllib.parse import quote
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from app.services.diagnostics_snapshot import snapshot
from app.models import DiagnosticEntry, HealthStatus
from app.services.health_monitor import health_monitor
from app.core.security import decode_token
from app.services.vault_client import vault_client
from app.services.admin_diagnostic_store import admin_diagnostic_store, digest

router = APIRouter(prefix="/diagnostics", tags=["Diagnostics"])


class DiagnosticChatRequest(BaseModel):
    """Owner-authenticated, read-only reasoning request with explicit context."""
    message: str = Field(min_length=1, max_length=2000)
    session_id: Optional[str] = Field(default=None, max_length=100)
    section: str = Field(default="", max_length=120)
    captured_at: Optional[str] = Field(default=None, max_length=80)
    measurements: Dict[str, Any] = Field(default_factory=dict)


def _runtime_identity(result: dict) -> tuple[str, str]:
    """Resolve provider/model from actual runtime response, then live status."""
    context = result.get("context") if isinstance(result.get("context"), dict) else {}
    inference = result.get("inference_context") if isinstance(result.get("inference_context"), dict) else {}
    provider = inference.get("provider") or context.get("provider")
    model = context.get("model_id") or inference.get("model")
    if provider and model:
        return str(provider), str(model)
    try:
        status = vault_client.call("/status")
        provider = provider or status.get("provider")
        professional = status.get("professional_context") if isinstance(status, dict) else {}
        model = model or (professional or {}).get("model")
    except HTTPException:
        pass
    return str(provider or "unavailable"), str(model or "unavailable")


def get_current_owner(authorization: str = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid authorization")
    token = authorization.split(" ")[1]
    payload = decode_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid token")
    return payload


def _create_diagnostic_session(owner_id: str) -> dict:
    """Create the durable Dock record of a diagnostic conversation.

    CALI's runtime session is chosen per turn: her live embodiment session whenever the Orb is running
    (one transcript with her spoken turns), otherwise a session of this chat's own, created on first use.
    """
    return admin_diagnostic_store.create_session(owner_id)


@router.get("/inculcation")
def professional_foundation(owner=Depends(get_current_owner)):
    """Read through the existing authenticated client. No source/update writer."""
    return vault_client.call("/inculcation/status")

@router.get("/snapshot")
def diagnostics_snapshot(owner=Depends(get_current_owner)):
    return snapshot()


CONVERSATION_TIMEOUT_S = 600
MAX_EVIDENCE_CHARS = 11000  # the runtime accepts 12,000; leave room for the envelope


def _bounded_evidence(section: str, captured_at: str, measurements: dict) -> tuple[dict, bool]:
    """The attached snapshot, whole measurements only, within the runtime's limit."""
    evidence = {"surface": "Admin Diagnostic Chat", "section": section, "captured_at": captured_at,
                "note": "Point-in-time Dock snapshot attached by the owner; not live state.", "measurements": {}}
    truncated = False
    for key, value in (measurements or {}).items():
        trial = dict(evidence["measurements"], **{key: value})
        if len(json.dumps({**evidence, "measurements": trial}, default=str)) > MAX_EVIDENCE_CHARS:
            truncated = True
            continue
        evidence["measurements"] = trial
    if truncated:
        evidence["omitted_measurements"] = [key for key in measurements if key not in evidence["measurements"]][:50]
    return evidence, truncated


def _embodiment_session() -> str | None:
    """CALI's live session when the Orb is running (docked or floating), else None."""
    try:
        value = vault_client.call("/sessions/embodiment").get("session_id")
    except HTTPException:
        return None
    return str(value) if value else None


def _conversation_session(session: dict, session_id: str, owner_id: str) -> tuple[str, bool]:
    """(runtime session, shared). Shared means one transcript with her spoken turns."""
    live = _embodiment_session()
    if live:
        return live, True
    runtime_session_id = session.get("runtime_session_id")
    if not runtime_session_id:
        created = vault_client.call("/sessions", {})
        runtime_session_id = str(created.get("session_id") or "")
        if runtime_session_id:
            admin_diagnostic_store.set_runtime_session(session_id, owner_id, runtime_session_id)
    if not runtime_session_id:
        raise HTTPException(503, "Communication returned no diagnostic session identifier")
    return runtime_session_id, False


@router.post("/chat")
async def diagnostic_chat(req: DiagnosticChatRequest, owner=Depends(get_current_owner)):
    """Analyze explicit diagnostic evidence through the existing CALI pathway."""
    owner_id = str(owner.get("sub") or owner.get("email") or "owner")
    if req.session_id:
        session = admin_diagnostic_store.get_session(req.session_id, owner_id)
        if not session:
            raise HTTPException(404, "Diagnostic session not found")
        if session.get("status", "active") != "active":
            raise HTTPException(409, "Diagnostic session expired or closed; historical review remains available")
    else:
        session = _create_diagnostic_session(owner_id)
        req.session_id = session["session_id"]
    session_id = session["session_id"]
    turn_id = str(__import__("uuid").uuid4())
    admin_diagnostic_store.append_trace(session_id, owner_id, {
        "event_type": "owner_authorization_checked", "turn_id": turn_id,
        "actor": "owner", "status": "success", "authority": "admin_diagnostic_read_only",
    })
    section = req.section.strip() or "Unselected diagnostics"
    captured_at = req.captured_at or "not supplied"
    # The owner's words go to CALI as the owner's words. The snapshot travels beside them as quoted
    # evidence, so memory and learning record what the owner actually said.
    evidence, evidence_truncated = _bounded_evidence(section, captured_at, req.measurements)
    user_message = admin_diagnostic_store.append_message(session_id, owner_id, {
        "actor": "owner", "text": req.message, "turn_id": turn_id,
        "status": "submitted", "parent_message_id": None, "origin": "typed",
        "context": {"section": section, "captured_at": captured_at,
                     "context_digest": digest(req.measurements),
                     "context_truncated": evidence_truncated},
        "input_artifact_digest": digest(req.message),
    })
    admin_diagnostic_store.append_trace(session_id, owner_id, {
        "event_type": "diagnostic_context_requested", "turn_id": turn_id,
        "actor": "dock_station", "status": "success", "evidence_reference": digest(req.measurements),
    })
    admin_diagnostic_store.append_trace(session_id, owner_id, {
        "event_type": "context_package_assembled", "turn_id": turn_id,
        "actor": "dock_station", "status": "success", "input_artifact_digest": digest(evidence),
        "evidence_reference": digest(req.measurements),
    })
    shared = False
    try:
        runtime_session_id, shared = _conversation_session(session, session_id, owner_id)
        admin_diagnostic_store.append_trace(session_id, owner_id, {
            "event_type": "model_request_dispatched", "turn_id": turn_id,
            "actor": "dock_station", "status": "success", "provider": "communication_runtime",
            "runtime_session": "embodiment" if shared else "diagnostic",
        })
        # She always answers in voice as well as text. With the Orb running (docked or floating) the Orb
        # speaks and shows the reply in its bubble; with no Orb, the Dock plays the same audio itself.
        result = vault_client.call("/conversation", {
            "text": req.message.strip(),
            "speak": True,
            "playback": "embodiment" if shared else "requester",
            "surface": "dock_diagnostics",
            "attached_evidence": evidence,
            "session_id": runtime_session_id,
            "priority": "low",
        }, timeout=CONVERSATION_TIMEOUT_S, pass_through=True)
    except HTTPException as error:
        error_text = (str(error.detail) if not isinstance(error.detail, dict) else
                      str(error.detail.get("reason") or error.detail))[:500]
        if error.status_code == 429:
            error_text = "CALI is answering another turn (spoken or typed). Send again when she finishes."
        admin_diagnostic_store.append_message(session_id, owner_id, {
            "actor": "system", "text": error_text, "turn_id": turn_id,
            "status": "failed", "parent_message_id": user_message["message_id"],
            "error": error_text,
        })
        # Only this chat's own runtime session can expire; the shared embodiment session belongs to the Orb.
        closes = error.status_code == 409 and not shared
        if closes:
            admin_diagnostic_store.close_session(session_id, owner_id, error_text)
        admin_diagnostic_store.append_trace(session_id, owner_id, {
            "event_type": "turn_failed", "turn_id": turn_id,
            "actor": "communication_runtime", "status": "failure", "error": error_text,
        })
        if closes:
            raise HTTPException(409, "Diagnostic session expired or closed; historical review remains available") from error
        if error.status_code == 429:
            raise HTTPException(429, error_text) from error
        raise HTTPException(503, f"CALI diagnostic reasoning unavailable: {error_text}") from error
    response_text = result.get("text", "")
    provider, model_id = _runtime_identity(result)
    admin_diagnostic_store.append_trace(session_id, owner_id, {
        "event_type": "model_response_received", "turn_id": turn_id,
        "actor": "communication_runtime", "status": "success", "provider": provider,
        "model": model_id, "output_artifact_digest": digest(response_text),
    })
    presentation = result.get("presentation") if isinstance(result.get("presentation"), dict) else {}
    spoken_by = ("orb" if shared else "dock") if result.get("audio_wav") else None
    response_message = admin_diagnostic_store.append_message(session_id, owner_id, {
        "actor": "cali", "text": response_text, "turn_id": turn_id,
        "status": "completed", "parent_message_id": user_message["message_id"],
        "provider": provider, "model": model_id, "origin": "typed",
        "runtime_turn_seq": presentation.get("seq"), "spoken_by": spoken_by,
        "speech_error": result.get("speech_error"),
        "completion_status": "completed", "output_artifact_digest": digest(response_text),
    })
    admin_diagnostic_store.append_development_event(session_id, owner_id, {
        "event_type": "evidence_collected", "actor": "dock_station",
        "component": "diagnostics", "description": f"Diagnostic context attached for {section}",
        "supporting_evidence": [digest(req.measurements)], "message_id": user_message["message_id"],
        "status": "observed",
    })
    admin_diagnostic_store.append_trace(session_id, owner_id, {
        "event_type": "final_response_recorded", "turn_id": turn_id,
        "actor": "dock_station", "status": "success", "output_artifact_digest": response_message["output_artifact_digest"],
    })
    admin_diagnostic_store.append_trace(session_id, owner_id, {
        "event_type": "turn_completed", "turn_id": turn_id,
        "actor": "dock_station", "status": "success",
    })
    return {
        "session_id": session_id,
        "text": response_text,
        "context_attached": {"section": section, "captured_at": captured_at},
        "context": result.get("context"),
        "provider": provider,
        "model": model_id,
        "spoken_by": spoken_by,
        "speech_error": result.get("speech_error"),
        "presentation": presentation,
        # Only when no Orb is running: the Dock plays the reply itself so she is still heard.
        "audio_wav": result.get("audio_wav") if spoken_by == "dock" else None,
        "execution_authority": False,
        "captured_at": datetime.now(timezone.utc).isoformat(),
    }


@router.post("/chat/sessions")
def diagnostic_chat_create_session(owner=Depends(get_current_owner)):
    """Create and select an immediately usable durable diagnostic session."""
    owner_id = str(owner.get("sub") or owner.get("email") or "owner")
    return _create_diagnostic_session(owner_id)


@router.get("/chat/sessions")
def diagnostic_chat_sessions(owner=Depends(get_current_owner)):
    owner_id = str(owner.get("sub") or owner.get("email") or "owner")
    return {"sessions": admin_diagnostic_store.list_sessions(owner_id)}


@router.get("/chat/{session_id}")
def diagnostic_chat_session(session_id: str, owner=Depends(get_current_owner)):
    owner_id = str(owner.get("sub") or owner.get("email") or "owner")
    session = admin_diagnostic_store.get_session(session_id, owner_id)
    if not session:
        raise HTTPException(404, "Diagnostic session not found")
    return session


@router.get("/chat/{session_id}/live")
def diagnostic_chat_live(session_id: str, after: int = 0, owner=Depends(get_current_owner)):
    """Turns CALI had outside this chat since the cursor (spoken to the Orb, Research), plus playback status.

    Spoken turns are recorded into this diagnostic session so the chat and its export hold the whole
    conversation. Turns are matched by the runtime turn id, so polling never records one twice.
    """
    owner_id = str(owner.get("sub") or owner.get("email") or "owner")
    session = admin_diagnostic_store.get_session(session_id, owner_id)
    if not session:
        raise HTTPException(404, "Diagnostic session not found")
    live = _embodiment_session()
    runtime_session_id = live or session.get("runtime_session_id")
    if not runtime_session_id:
        return {"messages": [], "playback": [], "latest_seq": after, "shared": False}
    try:
        feed = vault_client.call(f"/transcript?session_id={quote(runtime_session_id)}&after={max(0, int(after))}&limit=100",
                                 pass_through=True)
    except HTTPException as error:
        raise HTTPException(503, f"Shared transcript unavailable: {error.detail}") from error
    recorded = {message.get("runtime_turn_id") for message in session.get("messages", [])} | \
               {message.get("turn_id") for message in session.get("messages", [])}
    started = session.get("created_at") or ""
    added, playback = [], []
    for event in feed.get("events", []):
        playback.append({key: event.get(key) for key in ("seq", "turn_id", "playback", "speech_error", "surface")})
        if event.get("surface") == "dock_diagnostics":
            continue  # typed here; already in this chat
        if not event.get("turn_id") or event["turn_id"] in recorded or (event.get("created_at") or "") < started:
            continue
        if session.get("status", "active") != "active":
            continue
        origin = "voice" if event.get("origin") == "voice" else (event.get("surface") or event.get("origin") or "typed")
        owner_message = admin_diagnostic_store.append_message(session_id, owner_id, {
            "actor": "owner", "text": event.get("owner_text", ""), "turn_id": event["turn_id"],
            "runtime_turn_id": event["turn_id"], "status": "submitted", "origin": origin,
            "parent_message_id": None})
        reply = admin_diagnostic_store.append_message(session_id, owner_id, {
            "actor": "cali", "text": event.get("reply_text", ""), "turn_id": event["turn_id"],
            "runtime_turn_id": event["turn_id"], "runtime_turn_seq": event.get("seq"), "status": "completed",
            "origin": origin, "spoken_by": "orb" if event.get("playback") in {"by_requester", "played", "pending"} else None,
            "speech_error": event.get("speech_error"), "parent_message_id": owner_message["message_id"]})
        recorded.add(event["turn_id"])
        added.extend([owner_message, reply])
    return {"messages": added, "playback": playback, "latest_seq": feed.get("latest_seq", after), "shared": bool(live)}


@router.get("/chat/{session_id}/development-log")
def diagnostic_development_log(session_id: str, owner=Depends(get_current_owner)):
    owner_id = str(owner.get("sub") or owner.get("email") or "owner")
    try:
        return {"events": admin_diagnostic_store.development_log(session_id, owner_id)}
    except KeyError:
        raise HTTPException(404, "Diagnostic session not found") from None


@router.get("/chat/{session_id}/glyph-trace")
def diagnostic_glyph_trace(session_id: str, owner=Depends(get_current_owner)):
    owner_id = str(owner.get("sub") or owner.get("email") or "owner")
    try:
        return {"events": admin_diagnostic_store.glyph_trace(session_id, owner_id)}
    except KeyError:
        raise HTTPException(404, "Diagnostic session not found") from None


@router.get("/chat/{session_id}/export")
def diagnostic_export(session_id: str, owner=Depends(get_current_owner)):
    owner_id = str(owner.get("sub") or owner.get("email") or "owner")
    session = admin_diagnostic_store.get_session(session_id, owner_id)
    if not session:
        raise HTTPException(404, "Diagnostic session not found")
    return {"session": session,
            "development_log": admin_diagnostic_store.development_log(session_id, owner_id),
            "glyph_trace": admin_diagnostic_store.glyph_trace(session_id, owner_id)}


@router.get("/health")
async def overall_health(owner=Depends(get_current_owner)):
    return health_monitor.get_overall_health()

@router.get("/pointer")
async def pointer_report(owner=Depends(get_current_owner)):
    return health_monitor.get_pointer_report()

@router.post("/pointer/recovery")
async def run_pointer_recovery(owner=Depends(get_current_owner)):
    return health_monitor.run_pointer_recovery()

@router.get("/gateway")
async def gateway_report(owner=Depends(get_current_owner)):
    return health_monitor.get_gateway_report()

@router.get("/issues", response_model=List[DiagnosticEntry])
async def list_issues(owner=Depends(get_current_owner)):
    issues = health_monitor.get_diagnostics()
    return [DiagnosticEntry(**i, detected_at=__import__('datetime').datetime.utcnow()) for i in issues]
