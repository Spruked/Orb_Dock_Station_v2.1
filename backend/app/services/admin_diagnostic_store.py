"""Durable owner-only records for the Admin Diagnostic Console.

The store uses the existing AIMS/Vault collection boundary. It is not a
second memory authority and never promotes diagnostic conversation into CALI
personal memory or governance data.
"""
from __future__ import annotations

import hashlib
import json
import threading
import uuid
from datetime import datetime, timezone
from collections.abc import Callable
from typing import Any
from fastapi import HTTPException

from app.services.vault_client import vault_client


COLLECTION = "admin_diagnostic_console"
CONFLICT_RETRIES = 3


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def digest(value: Any) -> str:
    raw = json.dumps(value, ensure_ascii=False, default=str, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class AdminDiagnosticStore:
    def __init__(self):
        self._lock = threading.RLock()

    def _load(self) -> dict:
        value = vault_client.read(COLLECTION, None)
        if not isinstance(value, dict):
            value = {}
        value.setdefault("sessions", {})
        value.setdefault("development_log", [])
        value.setdefault("glyph_trace", [])
        return value

    def _save(self, value: dict) -> None:
        vault_client.write(COLLECTION, value, "Admin diagnostic console record appended")

    def _mutate(self, operation: Callable[[dict], Any]) -> Any:
        """Apply one mutation to the latest collection, retrying only conflicts.

        AIMS uses optimistic concurrency. On a conflict we must reload and
        reapply the operation, rather than retrying a stale payload that could
        overwrite another diagnostic writer's message or trace.
        """
        for attempt in range(CONFLICT_RETRIES):
            data = self._load()
            result = operation(data)
            try:
                self._save(data)
                return result
            except HTTPException as error:
                if error.status_code != 409 or attempt == CONFLICT_RETRIES - 1:
                    raise
        raise RuntimeError("Diagnostic collection conflict retry exhausted")

    def create_session(self, owner_id: str) -> dict:
        with self._lock:
            def operation(data):
                now = utc_now()
                session = {
                    "session_id": str(uuid.uuid4()),
                    "owner_id": owner_id,
                    "runtime_session_id": None,
                    "status": "active",
                    "closed_at": None,
                    "close_reason": None,
                    "created_at": now,
                    "updated_at": now,
                    "messages": [],
                    "development_event_ids": [],
                }
                data["sessions"][session["session_id"]] = session
                self._trace(data, session, "message_session_created", "success", "dock_station")
                return dict(session)
            return self._mutate(operation)

    def list_sessions(self, owner_id: str) -> list[dict]:
        with self._lock:
            data = self._load()
            sessions = [s for s in data["sessions"].values() if s.get("owner_id") == owner_id]
            return sorted((self._summary(s) for s in sessions), key=lambda item: item["updated_at"], reverse=True)

    def get_session(self, session_id: str, owner_id: str) -> dict | None:
        with self._lock:
            session = self._load()["sessions"].get(session_id)
            if not session or session.get("owner_id") != owner_id:
                return None
            return json.loads(json.dumps(session))

    def set_runtime_session(self, session_id: str, owner_id: str, runtime_session_id: str) -> dict:
        with self._lock:
            def operation(data):
                session = self._owned(data, session_id, owner_id)
                session["runtime_session_id"] = runtime_session_id
                session["updated_at"] = utc_now()
                return dict(session)
            return self._mutate(operation)

    def close_session(self, session_id: str, owner_id: str, reason: str) -> dict:
        with self._lock:
            def operation(data):
                session = self._owned(data, session_id, owner_id)
                if session.get("status") != "closed":
                    session["status"] = "closed"
                    session["closed_at"] = utc_now()
                    session["close_reason"] = str(reason)[:500]
                    session["updated_at"] = session["closed_at"]
                return dict(session)
            return self._mutate(operation)

    def append_message(self, session_id: str, owner_id: str, message: dict) -> dict:
        with self._lock:
            def operation(data):
                session = self._owned(data, session_id, owner_id)
                if session.get("status", "active") != "active":
                    raise ValueError("Diagnostic session is closed; historical review remains available")
                record = {"message_id": str(uuid.uuid4()), "sequence": len(session["messages"]) + 1,
                          "created_at": utc_now(), **message}
                session["messages"].append(record)
                session["updated_at"] = record["created_at"]
                return record
            return self._mutate(operation)

    def append_development_event(self, session_id: str, owner_id: str, event: dict) -> dict:
        with self._lock:
            def operation(data):
                session = self._owned(data, session_id, owner_id)
                record = {"event_id": str(uuid.uuid4()), "created_at": utc_now(),
                          "session_id": session_id, "verification_status": "observed", **event}
                data["development_log"].append(record)
                session["development_event_ids"].append(record["event_id"])
                session["updated_at"] = record["created_at"]
                return record
            return self._mutate(operation)

    def append_trace(self, session_id: str, owner_id: str, event: dict) -> dict:
        with self._lock:
            def operation(data):
                session = self._owned(data, session_id, owner_id)
                record = {"trace_id": str(uuid.uuid4()), "event_id": str(uuid.uuid4()),
                          "session_id": session_id, "timestamp": utc_now(),
                          "producer": "dock_station.admin_diagnostic_console", **event}
                data["glyph_trace"].append(record)
                session["updated_at"] = record["timestamp"]
                return record
            return self._mutate(operation)

    def development_log(self, session_id: str, owner_id: str) -> list[dict]:
        with self._lock:
            data = self._load()
            session = self._owned(data, session_id, owner_id)
            ids = set(session.get("development_event_ids", []))
            return [item for item in data["development_log"] if item.get("event_id") in ids]

    def glyph_trace(self, session_id: str, owner_id: str) -> list[dict]:
        with self._lock:
            data = self._load()
            self._owned(data, session_id, owner_id)
            return [item for item in data["glyph_trace"] if item.get("session_id") == session_id]

    def _owned(self, data: dict, session_id: str, owner_id: str) -> dict:
        session = data["sessions"].get(session_id)
        if not session or session.get("owner_id") != owner_id:
            raise KeyError(session_id)
        return session

    @staticmethod
    def _summary(session: dict) -> dict:
        return {key: session.get(key) for key in (
            "session_id", "created_at", "updated_at", "runtime_session_id",
            "status", "closed_at", "close_reason",
        )} | {"message_count": len(session.get("messages", []))}

    @staticmethod
    def _trace(data: dict, session: dict, event_type: str, status: str, actor: str, **extra) -> None:
        data["glyph_trace"].append({
            "trace_id": str(uuid.uuid4()), "event_id": str(uuid.uuid4()),
            "session_id": session["session_id"], "timestamp": utc_now(),
            "event_type": event_type, "producer": "dock_station.admin_diagnostic_console",
            "actor": actor, "status": status, **extra,
        })


admin_diagnostic_store = AdminDiagnosticStore()
