"""Overview health reports what the Communication runtime measured, or unknown — never a seeded value."""
import io
import json
import unittest
from unittest.mock import patch
from urllib.error import URLError

from app.services import health_monitor as module
from app.services.health_monitor import HealthMonitor


def respond(payload):
    def opener(url, timeout):
        assert url == module.STATUS_URL
        return io.BytesIO(json.dumps(payload).encode())
    return opener


class HealthMonitorTests(unittest.TestCase):
    def test_reports_runtime_values_as_measured(self):
        status = {"llm_connected": True, "provider": "nvidia", "models": ["nemotron"],
                  "tts_loaded": False, "tts_model": "qwen3-tts", "tts_device": "cuda", "governance_connected": False}
        with patch.object(module, "urlopen", respond(status)):
            health = HealthMonitor().get_overall_health()
        self.assertTrue(health["runtime_reachable"])
        self.assertIsNone(health["error"])
        self.assertEqual(health["model"], {"reachable": True, "provider": "nvidia", "models": ["nemotron"]})
        self.assertEqual(health["voice"], {"tts_loaded": False, "tts_model": "qwen3-tts", "tts_device": "cuda"})
        self.assertIs(health["governance_connected"], False)
        self.assertTrue(health["measured_at"])

    def test_unreachable_runtime_is_unknown_not_healthy_or_failed(self):
        def refuse(url, timeout):
            raise URLError("connection refused")
        with patch.object(module, "urlopen", refuse):
            health = HealthMonitor().get_overall_health()
            gateway = HealthMonitor().get_gateway_report()
        self.assertFalse(health["runtime_reachable"])
        self.assertIn("unavailable", health["error"])
        for value in (health["model"]["reachable"], health["voice"]["tts_loaded"], health["governance_connected"]):
            self.assertIsNone(value)
        self.assertEqual(gateway["lanes"], [])
        self.assertIsNone(gateway["connected"])
        self.assertIn("unknown", gateway["routing_status"])

    def test_pointer_confidence_is_never_invented(self):
        with patch.object(module, "urlopen", respond({"llm_connected": True})):
            health = HealthMonitor().get_overall_health()
        self.assertIsNone(health["pointer"]["confidence"])
        self.assertTrue(health["pointer"]["reason"])
        self.assertIsNone(HealthMonitor().get_pointer_report()["verified_count"])

    def test_missing_keys_stay_unknown(self):
        with patch.object(module, "urlopen", respond({"provider": "local"})):
            gateway = HealthMonitor().get_gateway_report()
            health = HealthMonitor().get_overall_health()
        self.assertEqual(gateway["provider"], "local")
        self.assertIsNone(gateway["connected"])
        self.assertIsNone(health["voice"]["tts_loaded"])


if __name__ == "__main__":
    unittest.main()
