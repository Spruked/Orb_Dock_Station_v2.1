"""Dock data goes to AIMS via Orbot's local gateway; never a private data store."""
import json
import os
import threading
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from fastapi import HTTPException


class VaultClient:
    def __init__(self):
        workspace = Path(__file__).resolve().parents[4]
        default = workspace / "Orbot/Orbot_Vault-Logic-System/.local/host-memory.token"
        self.token_path = Path(os.getenv("ORBOT_VAULT_TOKEN_FILE", str(default)))
        self.endpoint = "http://127.0.0.1:16521"
        self.revisions = threading.local()

    def call(self, route, payload=None, *, timeout=None, pass_through=False):
        """Call the Communication runtime.

        timeout: seconds; a conversation that is spoken in full can take minutes.
        pass_through: report the runtime's own status and detail (e.g. 429 busy) instead of the generic
        Vault message, for conversation routes where that detail is what the operator needs.
        """
        try:
            token = self.token_path.read_text(encoding="utf-8").strip()
            request = Request(self.endpoint + route,
                data=None if payload is None else json.dumps(payload, default=str).encode(),
                headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
            limit = timeout if timeout is not None else (300 if route == "/voice/synthesize" else 15)
            with urlopen(request, timeout=limit) as response:
                return json.load(response)
        except HTTPError as error:
            if pass_through:
                try:
                    body = json.loads(error.read().decode("utf-8"))
                    detail = body.get("detail", body) if isinstance(body, dict) else body
                except (OSError, UnicodeDecodeError, json.JSONDecodeError):
                    detail = f"Communication runtime returned HTTP {error.code}"
                raise HTTPException(error.code, detail) from error
            if error.code == 409:
                try:
                    body = json.loads(error.read().decode("utf-8"))
                    detail = body.get("detail", "AIMS write conflict") if isinstance(body, dict) else "AIMS write conflict"
                except (OSError, UnicodeDecodeError, json.JSONDecodeError):
                    detail = "AIMS write conflict"
                raise HTTPException(409, detail) from error
            raise HTTPException(503, "Qwen3-TTS synthesis failed or timed out; check voice diagnostics" if route.startswith("/voice/") else "AIMS Vault unavailable or write conflicted; no local fallback was used") from error
        except Exception as error:
            if pass_through:
                raise HTTPException(503, f"Communication runtime unreachable ({type(error).__name__})") from error
            raise HTTPException(503, "Qwen3-TTS synthesis failed or timed out; check voice diagnostics" if route.startswith("/voice/") else "AIMS Vault unavailable or write conflicted; no local fallback was used")

    def put(self, route, payload, *, timeout=15):
        """PUT to the Communication runtime, reporting its own status and detail."""
        try:
            token = self.token_path.read_text(encoding="utf-8").strip()
            request = Request(self.endpoint + route, data=json.dumps(payload, default=str).encode(), method="PUT",
                              headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
            with urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except HTTPError as error:
            try:
                body = json.loads(error.read().decode("utf-8"))
                detail = body.get("detail", body) if isinstance(body, dict) else body
            except (OSError, UnicodeDecodeError, json.JSONDecodeError):
                detail = f"Communication runtime returned HTTP {error.code}"
            raise HTTPException(error.code, detail) from error
        except Exception as error:
            raise HTTPException(503, f"Communication runtime unreachable ({type(error).__name__})") from error

    def read(self, name, default=None):
        result = self.call("/memory/collections/" + name)
        if not hasattr(self.revisions, "values"):
            self.revisions.values = {}
        self.revisions.values[name] = result.get("entry_id")
        return result["value"] if result["value"] is not None else default

    def write(self, name, value, reason):
        if not hasattr(self.revisions, "values"):
            self.revisions.values = {}
        revisions = getattr(self.revisions, "values", {})
        result = self.call("/memory/collections/" + name,
                          {"payload": value, "reason": reason, "expected_entry_id": revisions.get(name)})
        self.revisions.values[name] = result["entry_id"]
        return result


vault_client = VaultClient()
