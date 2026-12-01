import copy
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.services.admin_diagnostic_store import AdminDiagnosticStore


class AdminDiagnosticStoreTests(unittest.TestCase):
    def test_append_message_reloads_and_preserves_concurrent_message_after_conflict(self):
        base = {
            "sessions": {
                "session-1": {
                    "session_id": "session-1",
                    "owner_id": "owner-1",
                    "runtime_session_id": None,
                    "created_at": "now",
                    "updated_at": "now",
                    "messages": [],
                    "development_event_ids": [],
                }
            },
            "development_log": [],
            "glyph_trace": [],
        }
        concurrent = copy.deepcopy(base)
        concurrent["sessions"]["session-1"]["messages"].append({
            "message_id": "other-writer",
            "sequence": 1,
            "created_at": "later",
            "actor": "owner",
            "text": "Concurrent diagnostic message",
        })
        store = AdminDiagnosticStore()
        with patch.object(store, "_load", side_effect=[copy.deepcopy(base), concurrent]), \
             patch.object(store, "_save", side_effect=[HTTPException(409, "Collection changed; reload before saving"), None]):
            record = store.append_message("session-1", "owner-1", {
                "actor": "cali", "text": "Retried response", "status": "completed",
            })

        self.assertEqual(record["sequence"], 2)
        self.assertEqual(record["text"], "Retried response")


if __name__ == "__main__":
    unittest.main()
