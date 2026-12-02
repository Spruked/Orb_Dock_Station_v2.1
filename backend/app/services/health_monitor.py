"""Measured health only.

Every value here is read from the Communication runtime's /status at the moment of the request, or is
None (shown as unknown) with the reason. Nothing is seeded, defaulted to healthy, or derived from a
saved profile: a profile says what is configured, not what is running.
"""
import json
from datetime import datetime, timezone
from urllib.error import URLError
from urllib.request import urlopen

from fastapi import HTTPException

STATUS_URL = "http://127.0.0.1:16521/status"
STATUS_TIMEOUT_S = 5
NO_POINTER_PRODUCER = "No pointer measurement producer is connected to the Dock"


class HealthMonitor:
    def _status(self):
        """(state, error, measured_at). state is {} when the runtime could not be read."""
        measured_at = datetime.now(timezone.utc).isoformat()
        try:
            with urlopen(STATUS_URL, timeout=STATUS_TIMEOUT_S) as response:
                state = json.load(response)
            if not isinstance(state, dict):
                return {}, "Communication runtime returned an unexpected status", measured_at
            return state, None, measured_at
        except (URLError, OSError, ValueError) as error:
            return {}, f"Communication runtime status unavailable ({type(error).__name__})", measured_at

    def get_overall_health(self):
        state, error, measured_at = self._status()
        reached = bool(state)

        def read(key):
            return state.get(key) if reached else None

        return {
            "measured_at": measured_at,
            "source": "communication runtime /status",
            "runtime_reachable": reached,
            "error": error,
            "model": {
                "reachable": read("llm_connected"),
                "provider": read("provider"),
                "models": read("models"),
            },
            "voice": {
                "tts_loaded": read("tts_loaded"),
                "tts_model": read("tts_model"),
                "tts_device": read("tts_device"),
            },
            "governance_connected": read("governance_connected"),
            "pointer": {"confidence": None, "reason": NO_POINTER_PRODUCER},
        }

    def get_pointer_report(self):
        return {"connected": False, "reason": NO_POINTER_PRODUCER, "targets": [], "verified_count": None,
                "needs_recovery": [], "deprecated_count": None}

    def get_gateway_report(self):
        """What the runtime is actually using for reasoning, as measured now."""
        state, error, measured_at = self._status()
        reached = bool(state)
        provider = state.get("provider") if reached else None
        connected = state.get("llm_connected") if reached else None
        models = state.get("models") if reached else None
        return {
            "measured_at": measured_at,
            "source": "communication runtime /status",
            "runtime_reachable": reached,
            "error": error,
            "provider": provider,
            "models": models,
            "connected": connected,
            "routing_status": f"runtime provider: {provider}" if reached else "unknown (runtime unreachable)",
            "lanes": [{"name": provider, "provider": provider, "healthy": bool(connected)}] if reached else [],
        }

    def run_pointer_recovery(self):
        raise HTTPException(501, "Pointer runtime is not connected")

    def get_diagnostics(self):
        return []


health_monitor = HealthMonitor()
