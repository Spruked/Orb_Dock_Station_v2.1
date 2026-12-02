"""Diagnostics live test controls, end to end over real sockets:
Dock router -> Orbot Communication runtime -> Orbot Cognition/Governance runtime (Core-4 + Hard Admission).

Everything runs for real and isolated in a temporary directory (SKG, A.I.M.S., credentials, governance
policy). Only the language model's choices are scripted, because no model runs in tests.

    ORBOT_ROOT=/path/to/Orbot python -m unittest tests.test_live_capabilities_integration
"""
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND = Path(__file__).resolve().parents[1]
ORBOT_ROOT = Path(os.getenv("ORBOT_ROOT", str(BACKEND.parents[1] / "Orbot"))).resolve()
TEMP = Path(tempfile.mkdtemp(prefix="dock-live-capabilities-"))
os.environ["ORBOT_VAULT_TOKEN_FILE"] = str(TEMP / "host-memory.token")
os.environ["ORBOT_GOVERNANCE_POLICY_FILE"] = str(TEMP / "governance" / "policy.json")
os.environ.setdefault("ORBOT_INTELLIGENCE_PROVIDER", "local")
for path in (str(ORBOT_ROOT), str(BACKEND)):
    if path not in sys.path:
        sys.path.insert(0, path)

import uvicorn  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from runtime.cognition_governance import service as governance  # noqa: E402
from runtime.communication import service  # noqa: E402
from runtime.communication import memory as runtime_memory  # noqa: E402
from runtime.communication.tests.skg_isolation import isolate_skg, restore_skg  # noqa: E402

from app.core.security import create_access_token  # noqa: E402
from app.main import app as dock_app  # noqa: E402
from app.services.vault_client import vault_client  # noqa: E402

_servers = []
_original = {}


def _free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _serve(app):
    port = _free_port()
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, lifespan="off", log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 30
    while not server.started:
        if time.monotonic() > deadline:
            raise RuntimeError("runtime did not start")
        time.sleep(0.05)
    _servers.append((server, thread))
    return f"http://127.0.0.1:{port}"


def setUpModule():
    isolate_skg()
    communication = _serve(service.app)
    _original.update(endpoint=vault_client.endpoint, token_path=vault_client.token_path,
                     governance=service.governance_client.base)
    service.governance_client.base = _serve(governance.app)
    vault_client.endpoint = communication
    # The credential the runtime actually issues (fixed when its memory module was first imported).
    vault_client.token_path = Path(runtime_memory.token_path)
    _original["token_env"] = os.environ.get("ORBOT_VAULT_TOKEN_FILE")
    os.environ["ORBOT_VAULT_TOKEN_FILE"] = str(runtime_memory.token_path)  # governance reads it per request
    service.dock_token()


def tearDownModule():
    vault_client.endpoint = _original["endpoint"]
    vault_client.token_path = _original["token_path"]
    service.governance_client.base = _original["governance"]
    if _original.get("token_env") is not None:
        os.environ["ORBOT_VAULT_TOKEN_FILE"] = _original["token_env"]
    for server, thread in _servers:
        server.should_exit = True
        thread.join(timeout=10)
    restore_skg()


class LiveCapabilityControlsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(dock_app)
        token = create_access_token({"sub": "owner@orb.system", "role": "owner", "name": "Owner"})
        cls.auth = {"Authorization": "Bearer " + token}
        cls.client.get("/profiles", headers=cls.auth)  # the Dock seeds its desktop profile into A.I.M.S.

    def get(self, path):
        return self.client.get(path, headers=self.auth)

    def put(self, path, body):
        return self.client.put(path, json=body, headers=self.auth)

    def test_1_every_route_requires_the_owner(self):
        for path in ("/diagnostics/live/capabilities", "/diagnostics/live/events", "/diagnostics/live/telemetry",
                     "/diagnostics/live/governance"):
            self.assertEqual(self.client.get(path).status_code, 401, path)
        self.assertEqual(self.client.put("/diagnostics/live/governance", json={"authority": "action"}).status_code, 401)

    def test_2_inventory_is_the_runtime_registry_with_governance_ready(self):
        result = self.get("/diagnostics/live/capabilities")
        self.assertEqual(result.status_code, 200, result.text)
        body = result.json()
        ids = {c["id"]: c for c in body["capabilities"]}
        for expected in ("perception.read_view", "navigation.go_to", "pointing.indicate", "interaction.activate",
                         "interaction.scroll", "interaction.enter_text", "presence.move", "memory.recall",
                         "communication.voice"):
            self.assertIn(expected, ids)
        self.assertFalse(ids["navigation.site_world_point"]["wired"])   # served by the Website ORBS runtime
        self.assertTrue(ids["perception.read_screen"]["wired"])
        # On a machine without Windows UI Automation the desktop adapter says so instead of pretending.
        if sys.platform != "win32":
            self.assertFalse(ids["perception.read_screen"]["live"]["reachable"])
        self.assertTrue(body["governance"]["permit_authority_ready"])
        self.assertEqual(body["governance"]["policy"]["authority"], "guidance")

    def test_3_switches_are_saved_to_the_enforced_profile_and_read_back_by_the_runtime(self):
        result = self.put("/diagnostics/live/capabilities/memory.recall", {"enabled": True})
        self.assertEqual(result.status_code, 200, result.text)
        service.capability_switches.invalidate()
        ids = {c["id"]: c for c in self.get("/diagnostics/live/capabilities").json()["capabilities"]}
        self.assertTrue(ids["memory.recall"]["switched_on"])
        self.assertEqual(self.put("/diagnostics/live/capabilities/communication.voice", {"enabled": False}).status_code, 409)
        self.assertEqual(self.put("/diagnostics/live/capabilities/no.such", {"enabled": True}).status_code, 404)

    def test_3b_tools_and_permissions_share_the_one_setting_and_show_measured_connection(self):
        profile_id = self.get("/diagnostics/live/capabilities").json()["profile_id"]
        self.assertEqual(self.put("/diagnostics/live/capabilities/memory.recall", {"enabled": True}).status_code, 200)
        self.assertEqual(self.put("/diagnostics/live/capabilities/relationships.viv_search", {"enabled": False}).status_code, 200)
        deadline = time.monotonic() + 5
        while True:
            body = self.get(f"/tools/{profile_id}/inventory").json()
            rows = {t["id"]: t for t in body["tools"]}
            if rows["memory.recall"]["connection"].get("state") != "connecting" or time.monotonic() > deadline:
                break
            time.sleep(0.05)
        self.assertTrue(body["enforced"])
        self.assertTrue(rows["memory.recall"]["enabled"], "the Diagnostics switch is the Tools & Permissions setting")
        self.assertEqual(rows["memory.recall"]["connection"]["state"], "ready")
        self.assertFalse(rows["relationships.viv_search"]["enabled"])
        self.assertEqual(rows["relationships.viv_search"]["connection"]["state"], "configured")
        self.assertEqual(rows["communication.voice"]["connection"]["state"], "status_only")
        self.assertEqual(rows["google.gmail"]["connection"]["state"], "unavailable")
        for expected in ("research.run_source", "morbs.dispatch_research", "tools.nvidia_mcp", "perception.read_image",
                         "perception.monitors", "communication.viv_offsite", "correspondence.mail_search"):
            self.assertIn(expected, rows)

    def test_4_owner_sets_the_authority_tier_and_limits(self):
        result = self.put("/diagnostics/live/governance", {"authority": "action", "forbidden_regions": ["site:bank.example"]})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(self.get("/diagnostics/live/governance").json()["policy"]["authority"], "action")
        settings = self.put("/diagnostics/live/settings", {"step_limit": 6, "repeat_limit": 2, "turn_budget_s": 120})
        self.assertEqual(settings.status_code, 200, settings.text)
        self.assertEqual(settings.json()["settings"], {"step_limit": 6, "repeat_limit": 2, "turn_budget_s": 120})
        self.assertEqual(self.put("/diagnostics/live/settings", {"step_limit": 99, "repeat_limit": 2}).status_code, 422)
        self.assertEqual(self.put("/diagnostics/live/settings", {"step_limit": 6, "repeat_limit": 2,
                                                                 "turn_budget_s": 5}).status_code, 422)

    def test_5_an_instruction_in_the_diagnostics_chat_runs_through_real_governance(self):
        self.put("/diagnostics/live/capabilities/memory.recall", {"enabled": True})
        service.capability_switches.invalidate()
        after = self.get("/diagnostics/live/events").json()["latest_seq"]
        script = iter([{"text": "Let me check.", "requested_tool": {"capability": "memory.recall",
                                                                     "arguments": {"query": "pricing"}, "why": "asked"}},
                       {"text": "Nothing about pricing is retained yet.", "requested_tool": None}])
        with patch.object(service.language, "reply", side_effect=lambda *a, **k: next(script)), \
             patch.object(service.speech, "synthesize", side_effect=RuntimeError("no voice in tests")):
            chat = self.client.post("/diagnostics/chat", json={"message": "CALI, what do you remember about pricing?"},
                                    headers=self.auth)
        self.assertEqual(chat.status_code, 200, chat.text)
        self.assertEqual(chat.json()["text"], "Nothing about pricing is retained yet.")
        events = self.get(f"/diagnostics/live/events?after={after}").json()["events"]
        stages = [e["stage"] for e in events if e["capability"] == "memory.recall"]
        # Directive §12 stage stream: evaluation and the verification result are their own stages.
        self.assertEqual(stages, ["requested", "evaluated", "admitted", "executing", "completed", "verified"])
        final = next(e for e in events if e["stage"] == "verified")
        self.assertEqual(final["category"], "verified_success")
        self.assertTrue(final["recorded"], "the outcome is preserved in A.I.M.S.")
        admitted = next(e for e in events if e["stage"] == "admitted")
        self.assertTrue(admitted["governance"]["permit_id"].startswith("permit-"))
        self.assertEqual(admitted["governance"]["disposition"], "ADMISSIBLE")
        self.assertEqual(events[0]["instruction"], "CALI, what do you remember about pricing?")

    def test_6_telemetry_reports_measured_state_or_says_it_is_unavailable(self):
        body = self.get("/diagnostics/live/telemetry").json()
        self.assertIn("pointer", body)
        self.assertIn("chromium_test", body["environments"])
        self.assertIn("speech", body)


if __name__ == "__main__":
    unittest.main()
