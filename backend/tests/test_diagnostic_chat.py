import asyncio
import unittest
from unittest.mock import patch

from app.routers import diagnostics
from app.routers.diagnostics import DiagnosticChatRequest


class FakeDiagnosticStore:
    def __init__(self):
        self.session = {
            "session_id": "admin-session",
            "owner_id": "owner@example.com",
            "runtime_session_id": None,
            "created_at": "now",
            "updated_at": "now",
            "messages": [],
            "development_event_ids": [],
        }

    def get_session(self, session_id, owner_id):
        return self.session if session_id == self.session["session_id"] and owner_id == self.session["owner_id"] else None

    def create_session(self, owner_id):
        self.session["owner_id"] = owner_id
        return dict(self.session)

    def set_runtime_session(self, session_id, owner_id, runtime_session_id):
        self.session["runtime_session_id"] = runtime_session_id
        return dict(self.session)

    def append_trace(self, *args, **kwargs):
        return {"trace_id": "trace"}

    def append_development_event(self, *args, **kwargs):
        return {"event_id": "event"}

    def append_message(self, session_id, owner_id, message):
        record = {"message_id": "message", **message}
        self.session["messages"].append(record)
        return record


class DiagnosticChatTests(unittest.TestCase):
    def test_new_session_endpoint_creates_active_session(self):
        store = FakeDiagnosticStore()
        with patch.object(diagnostics, "admin_diagnostic_store", store), patch.object(
            diagnostics.vault_client, "call", return_value={"session_id": "runtime-session"}
        ):
            result = diagnostics.diagnostic_chat_create_session(owner={"sub": "owner@example.com"})
        self.assertEqual(result["session_id"], "admin-session")

    def test_chat_speaks_and_sends_owner_words_with_evidence_beside_them(self):
        """No Orb running: her own diagnostic session, and the Dock plays the same reply itself."""
        store = FakeDiagnosticStore()
        calls = []

        def gateway(route, payload=None, **options):
            calls.append((route, payload, options))
            if route == "/sessions/embodiment":
                return {"session_id": None}
            if route == "/sessions":
                return {"session_id": "runtime-session"}
            return {"text": "The attached evidence is measured, but no live recovery test is recorded.",
                    "audio_wav": "UklGRg==", "presentation": {"seq": 4, "playback": "by_requester"},
                    "context": {"model_id": "nvidia/test-model"},
                    "inference_context": {"provider": "nvidia"}}

        with patch.object(diagnostics, "admin_diagnostic_store", store), patch.object(diagnostics.vault_client, "call", side_effect=gateway):
            result = asyncio.run(diagnostics.diagnostic_chat(
                DiagnosticChatRequest(message="Analyze the microphone evidence.", section="Speech and hearing",
                                      captured_at="2026-11-22T23:00:00Z", measurements={"microphone": {"value": True}}),
                owner={"sub": "owner@example.com"},
            ))

        self.assertEqual(result["session_id"], "admin-session")
        self.assertEqual(result["provider"], "nvidia")
        route, conversation, options = next(call for call in calls if call[0] == "/conversation")
        self.assertTrue(conversation["speak"])
        self.assertEqual(conversation["text"], "Analyze the microphone evidence.")
        self.assertEqual(conversation["attached_evidence"]["section"], "Speech and hearing")
        self.assertEqual(conversation["attached_evidence"]["measurements"], {"microphone": {"value": True}})
        self.assertEqual(conversation["session_id"], "runtime-session")
        self.assertEqual(conversation["playback"], "requester")
        self.assertEqual(conversation["surface"], "dock_diagnostics")
        self.assertTrue(options["pass_through"])
        self.assertGreaterEqual(options["timeout"], 300)
        self.assertEqual(result["spoken_by"], "dock")
        self.assertEqual(result["audio_wav"], "UklGRg==")
        reply = store.session["messages"][-1]
        self.assertEqual((reply["actor"], reply["spoken_by"], reply["runtime_turn_seq"]), ("cali", "dock", 4))

    def test_with_the_orb_running_the_chat_shares_her_session_and_the_orb_speaks(self):
        store = FakeDiagnosticStore()
        calls = []

        def gateway(route, payload=None, **options):
            calls.append((route, payload))
            if route == "/sessions/embodiment":
                return {"session_id": "embodiment-session"}
            return {"text": "Docked, and answering.", "audio_wav": "UklGRg==",
                    "presentation": {"seq": 9, "playback": "pending"}, "context": {}, "inference_context": {}}

        with patch.object(diagnostics, "admin_diagnostic_store", store), patch.object(diagnostics.vault_client, "call", side_effect=gateway):
            result = asyncio.run(diagnostics.diagnostic_chat(
                DiagnosticChatRequest(message="Can you hear me while docked?"), owner={"sub": "owner@example.com"}))
        conversation = next(payload for route, payload in calls if route == "/conversation")
        self.assertEqual(conversation["session_id"], "embodiment-session")
        self.assertEqual(conversation["playback"], "embodiment")
        self.assertEqual(result["spoken_by"], "orb")
        self.assertIsNone(result["audio_wav"])  # the Orb plays it; the Dock must not play it twice
        self.assertNotIn("/sessions", [route for route, _ in calls])

    def test_busy_runtime_is_reported_plainly_and_shared_session_is_not_closed(self):
        store = FakeDiagnosticStore()
        closed = []
        store.close_session = lambda *args: closed.append(args)

        def gateway(route, payload=None, **options):
            if route == "/sessions/embodiment":
                return {"session_id": "embodiment-session"}
            raise diagnostics.HTTPException(429, "Communication is busy")

        with patch.object(diagnostics, "admin_diagnostic_store", store), patch.object(diagnostics.vault_client, "call", side_effect=gateway):
            with self.assertRaises(diagnostics.HTTPException) as raised:
                asyncio.run(diagnostics.diagnostic_chat(DiagnosticChatRequest(message="hello"),
                                                        owner={"sub": "owner@example.com"}))
        self.assertEqual(raised.exception.status_code, 429)
        self.assertIn("another turn", store.session["messages"][-1]["text"])
        self.assertEqual(closed, [])

    def test_oversized_snapshot_keeps_whole_measurements_and_lists_omissions(self):
        measurements = {f"metric_{i}": {"value": "x" * 900} for i in range(30)}
        evidence, truncated = diagnostics._bounded_evidence("Runtime health", "now", measurements)
        self.assertTrue(truncated)
        self.assertLessEqual(len(diagnostics.json.dumps(evidence)), diagnostics.MAX_EVIDENCE_CHARS)
        self.assertTrue(evidence["measurements"])
        self.assertTrue(all(value == measurements[key] for key, value in evidence["measurements"].items()))
        self.assertTrue(evidence["omitted_measurements"])

    def test_live_feed_records_spoken_turns_once_and_skips_this_chats_own_turns(self):
        store = FakeDiagnosticStore()
        store.session["created_at"] = "2026-12-02T07:00:00+00:00"
        events = [
            {"seq": 1, "turn_id": "old", "origin": "voice", "surface": "orb", "owner_text": "before",
             "reply_text": "earlier", "playback": "by_requester", "created_at": "2026-12-02T06:00:00+00:00"},
            {"seq": 2, "turn_id": "v1", "origin": "voice", "surface": "orb", "owner_text": "CALI move left",
             "reply_text": "Moving left.", "playback": "by_requester", "created_at": "2026-12-02T07:05:00+00:00"},
            {"seq": 3, "turn_id": "t1", "origin": "typed", "surface": "dock_diagnostics", "owner_text": "typed here",
             "reply_text": "answer", "playback": "played", "created_at": "2026-12-02T07:06:00+00:00"},
        ]

        def gateway(route, payload=None, **options):
            if route == "/sessions/embodiment":
                return {"session_id": "embodiment-session"}
            self.assertIn("session_id=embodiment-session", route)
            return {"events": events, "latest_seq": 3}

        with patch.object(diagnostics, "admin_diagnostic_store", store), patch.object(diagnostics.vault_client, "call", side_effect=gateway):
            first = diagnostics.diagnostic_chat_live("admin-session", after=0, owner={"sub": "owner@example.com"})
            second = diagnostics.diagnostic_chat_live("admin-session", after=0, owner={"sub": "owner@example.com"})
        self.assertEqual([(m["actor"], m["text"], m["origin"]) for m in first["messages"]],
                         [("owner", "CALI move left", "voice"), ("cali", "Moving left.", "voice")])
        self.assertEqual(second["messages"], [])
        self.assertEqual([p["playback"] for p in first["playback"]], ["by_requester", "by_requester", "played"])
        self.assertTrue(first["shared"])

    def test_provider_model_falls_back_to_live_runtime_status(self):
        store = FakeDiagnosticStore()

        def gateway(route, payload=None, **options):
            if route == "/sessions":
                return {"session_id": "runtime-session"}
            if route == "/status":
                return {"provider": "nvidia", "professional_context": {"model": "nemotron-live"}}
            return {"text": "Measured evidence reviewed.", "context": {}, "inference_context": {}}

        with patch.object(diagnostics, "admin_diagnostic_store", store), patch.object(diagnostics.vault_client, "call", side_effect=gateway):
            result = asyncio.run(diagnostics.diagnostic_chat(
                DiagnosticChatRequest(message="Review this."), owner={"sub": "owner@example.com"},
            ))
        self.assertEqual(result["provider"], "nvidia")
        self.assertEqual(result["model"], "nemotron-live")


if __name__ == "__main__":
    unittest.main()
