"""Learning & Development, end to end: Dock router -> real Orbot communication runtime -> CALI's SKG.

No stand-ins. The Orbot service (runtime/communication/service.py) is served over a real local HTTP
socket with its real learning runtime and SKG, isolated in a temporary directory: the live SKG,
runtime credentials and the shared Dock token are never touched. Learning is produced by real
conversation turns through the runtime, exactly as the service produces it.

Requires the Orbot checkout. ORBOT_ROOT names it; by default it is the workspace sibling "Orbot",
the same layout vault_client already depends on. Run from backend/:
    ORBOT_ROOT=/path/to/Orbot python -m unittest tests.test_learning_integration
"""
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
ORBOT_ROOT = Path(os.getenv("ORBOT_ROOT", str(BACKEND.parents[1] / "Orbot"))).resolve()
TEMP = Path(tempfile.mkdtemp(prefix="dock-learning-integration-"))
# Isolation before either side is imported: both read these at import time.
os.environ["ORBOT_VAULT_TOKEN_FILE"] = str(TEMP / "host-memory.token")
os.environ.setdefault("ORBOT_INTELLIGENCE_PROVIDER", "local")

if not (ORBOT_ROOT / "runtime" / "CALI_SKG.py").exists():
    raise RuntimeError(f"Orbot checkout not found at {ORBOT_ROOT}; set ORBOT_ROOT")
for path in (str(ORBOT_ROOT), str(BACKEND)):
    if path not in sys.path:
        sys.path.insert(0, path)

import uvicorn  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from runtime.communication import service  # noqa: E402
from runtime.communication import memory as runtime_memory  # noqa: E402
from runtime.communication.tests.skg_isolation import isolate_skg, restore_skg  # noqa: E402
from runtime.learning_runtime import learning_runtime  # noqa: E402

from app.core.security import create_access_token  # noqa: E402
from app.main import app as dock_app  # noqa: E402
from app.routers import learning as learning_router  # noqa: E402
from app.services.vault_client import vault_client  # noqa: E402

_server = None
_thread = None
_original = {}


def _free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def setUpModule():
    global _server, _thread
    isolate_skg(approve=False)                       # the owner approves through the Dock below
    port = _free_port()
    _server = uvicorn.Server(uvicorn.Config(service.app, host="127.0.0.1", port=port, lifespan="off",
                                            log_level="warning"))
    _thread = threading.Thread(target=_server.run, daemon=True)
    _thread.start()
    deadline = time.monotonic() + 30
    while not _server.started:
        if time.monotonic() > deadline:
            raise RuntimeError("Orbot service did not start")
        time.sleep(0.05)
    _original.update(endpoint=vault_client.endpoint, token_path=vault_client.token_path)
    vault_client.endpoint = f"http://127.0.0.1:{port}"
    # The credential the runtime actually issues (fixed when its memory module was first imported).
    vault_client.token_path = Path(runtime_memory.token_path)
    service.dock_token()                             # the runtime issues the shared Dock token, as at startup


def tearDownModule():
    vault_client.endpoint = _original["endpoint"]
    vault_client.token_path = _original["token_path"]
    _server.should_exit = True
    _thread.join(timeout=10)
    restore_skg()


def turn(session, turn_id, owner_text, reply):
    """One real conversation turn through the runtime, in the order the service performs it."""
    prepared = learning_runtime.prepare_turn(session, owner_text, turn_id)
    learning_runtime.mark_delivered([prepared["standing"]["receipt_id"], prepared["topic"]["receipt_id"]],
                                    session_id=session, recall_ids=prepared["standing"].get("recall_ids") or [])
    return learning_runtime.process_turn(session, turn_id, owner_text, reply, prepared=prepared)


class LearningDevelopmentIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(dock_app)
        token = create_access_token({"sub": "owner@orb.system", "role": "owner"})
        cls.headers = {"Authorization": f"Bearer {token}"}

    def get(self, path, **kw):
        return self.client.get(path, headers=self.headers, **kw)

    def post(self, path, body=None):
        return self.client.post(path, headers=self.headers, json=body if body is not None else {})

    def test_1_owner_approves_identity_without_a_passphrase(self):
        before = self.get("/learning/status").json()
        self.assertFalse(before["identity_approved"])
        approved = self.post("/learning/owner/setup", {"approve_inculcation": True})
        self.assertEqual(approved.status_code, 200, approved.text)
        body = approved.json()
        self.assertEqual(len(body["approved"]["sha256"]), 64)
        self.assertTrue(body["learning"]["configured"])
        after = self.get("/learning/status").json()
        self.assertTrue(after["identity_approved"])
        self.assertTrue(after["runtime_authority_established"])
        self.assertTrue(all(after["principals_ready"].values()))

    def test_2_learned_items_trace_and_owner_decisions(self):
        turn("dock-s1", "t1", "I prefer concise answers.", "Understood.")
        turn("dock-s1", "t2", "Where are the logs?", "In /var/log.")
        listing = self.get("/learning/development", params={"subject": "owner"})
        self.assertEqual(listing.status_code, 200, listing.text)
        items = [i for i in listing.json()["items"] if i["value"] == "concise answers"]
        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual((item["status"], item["basis"], item["durability"]), ("established", "owner stated", "enduring"))
        self.assertEqual(item["applications"]["consistent"], 1)

        trace = self.get(f"/learning/development/{item['item_id']}/trace")
        self.assertEqual(trace.status_code, 200, trace.text)
        reached = [s["reached"] for s in trace.json()["stages"]]
        self.assertEqual(reached[:5], [True, True, True, True, True])       # applied by a deterministic check
        self.assertFalse(reached[5])                                        # no observed outcome yet

        rejected = self.post(f"/learning/development/{item['item_id']}/reject", {"note": "changed my mind"})
        self.assertEqual(rejected.status_code, 200, rejected.text)
        self.assertEqual(rejected.json()["status"], "rejected")
        self.assertEqual([i["status"] for i in self.get("/learning/development", params={"subject": "owner"}).json()["items"]
                          if i["item_id"] == item["item_id"]], ["rejected"])
        confirmed = self.post(f"/learning/development/{item['item_id']}/confirm", {"note": "actually yes"})
        self.assertEqual(confirmed.json()["status"], "established")
        filtered = self.get("/learning/development", params={"subject": "owner", "status": "established"}).json()
        self.assertIn(item["item_id"], [i["item_id"] for i in filtered["items"]])

    def test_3_cali_development_and_reflections_are_visible(self):
        cali = self.get("/learning/development", params={"subject": "cali"})
        self.assertEqual(cali.status_code, 200, cali.text)
        self.assertIn("items", cali.json())
        token = learning_runtime.token()
        for _ in range(3):
            learning_runtime.skg.record_retrieval("dock-s1", "tauri updater signing", 0, False, token)
        learning_runtime.skg.full_review()
        agenda = self.get("/learning/reflections", params={"limit": 10})
        self.assertEqual(agenda.status_code, 200, agenda.text)
        body = agenda.json()
        self.assertFalse(body["execution_authority"])
        self.assertIn("knowledge_gap", [r["kind"] for r in body["agenda"]])

    def test_4_events_feed_recent_and_paged(self):
        recent = self.get("/learning/events", params={"page": 1, "page_size": 10})
        self.assertEqual(recent.status_code, 200, recent.text)
        self.assertGreater(recent.json()["total"], 0)
        self.assertLessEqual(len(recent.json()["events"]), 10)

    def test_5_runtime_errors_pass_through_unchanged(self):
        missing = self.get("/learning/development/dev:000000000000000000000000/trace")
        self.assertEqual(missing.status_code, 404)
        refused = self.post("/learning/development/dev:000000000000000000000000/confirm", {"note": ""})
        self.assertEqual(refused.status_code, 409)
        bad = self.get("/learning/development", params={"subject": "someone_else"})
        self.assertEqual(bad.status_code, 400)
        too_long = self.post("/learning/development/dev:x/confirm", {"note": "x" * 501})
        self.assertEqual(too_long.status_code, 422)

    def test_6_owner_sign_in_is_required_on_every_learning_route(self):
        # Enumerated from the OpenAPI schema, which lists included routers in every FastAPI version.
        paths = {p: ops for p, ops in dock_app.openapi()["paths"].items() if p.startswith("/learning")}
        # 12 learning routes plus the 5 seed-file routes (stage, list, read, authorize, reject).
        self.assertEqual(sum(len(ops) for ops in paths.values()), 17)
        for template, operations in paths.items():
            path = template.replace("{item_id}", "dev:000000000000000000000000").replace("{import_id}", "seed-0000")
            for method in sorted(m.upper() for m in operations):
                with self.subTest(method=method, path=template):
                    response = self.client.request(method, path, params={"query": "x"},
                                                   json={} if method == "POST" else None)
                    self.assertEqual(response.status_code, 401)

    def test_7_unreachable_runtime_is_reported_as_unreachable(self):
        endpoint = vault_client.endpoint
        vault_client.endpoint = f"http://127.0.0.1:{_free_port()}"
        try:
            response = self.get("/learning/status")
        finally:
            vault_client.endpoint = endpoint
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"], "Orbot communication runtime is not reachable")

    def test_8_every_path_in_use_is_isolated_from_the_live_system(self):
        # The live SKG and A.I.M.S. memory may well exist on the owner's machine (and a running Orbot may be
        # writing to them), so this checks what the code under test actually uses, not whether files exist.
        from runtime.cali_identity import loader
        from runtime.communication import memory as memory_module
        temp = Path(tempfile.gettempdir()).resolve()
        live_skg = (ORBOT_ROOT / "runtime" / "CALI_SKG.sqlite").resolve()
        live_vault = (ORBOT_ROOT / "Orbot_Vault-Logic-System" / ".local").resolve()
        in_use = {
            "SKG database": Path(learning_runtime.skg.db_path).resolve(),
            "identity SKG database": Path(loader.skg.db_path).resolve(),
            "A.I.M.S. host memory": Path(memory_module.root).resolve(),
            "Dock token (Orbot side)": Path(memory_module.token_path).resolve(),
            "Dock token (Dock side)": Path(vault_client.token_path).resolve(),
        }
        for name, path in in_use.items():
            with self.subTest(name):
                self.assertTrue(path.is_relative_to(temp), f"{name} at {path}")
                self.assertNotEqual(path, live_skg)
                self.assertFalse(path.is_relative_to(live_vault), f"{name} at {path}")
        self.assertTrue(learning_router.RUNTIME_TIMEOUT_S > 0)


    def test_9_a_seed_file_is_staged_reviewed_and_learned_only_when_authorized(self):
        import base64
        text = "# Facts\nThe Dock Station is the Desktop ORBS dock.\n\n# Goals\nFinish live validation."
        staged = self.post("/learning/seed", {"filename": "seed-notes.md", "source": "integration test",
                                              "content_base64": base64.b64encode(text.encode()).decode()})
        self.assertEqual(staged.status_code, 200, staged.text)
        record = staged.json()
        self.assertEqual((record["status"], record["surface"]), ("staged", "desktop"))
        self.assertTrue(record["aims_entry_id"])
        refused = self.post(f"/learning/seed/{record['import_id']}/authorize", {"decisions": [], "confirm": False})
        self.assertEqual(refused.status_code, 422)
        done = self.post(f"/learning/seed/{record['import_id']}/authorize",
                         {"decisions": [{"index": 1, "include": False}], "confirm": True})
        self.assertEqual(done.status_code, 200, done.text)
        learned = [item for item in done.json()["items"] if item["evidence_id"]]
        self.assertEqual(len(learned), 1)
        listed = self.get("/learning/seed").json()
        self.assertIn(record["import_id"], [item["import_id"] for item in listed["imports"]])


if __name__ == "__main__":
    unittest.main()
