import io
import os
import socket
import subprocess
import sys
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from PIL import Image

REAL_HTTPX_CLIENT = httpx.Client

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

import main
import risk_scoring
import semantic_similarity


SAMPLE_CHAT = (
    b"14/01/2026, 09:00 - Alice: Guaranteed 40% monthly returns! Zero risk investment!\n"
    b"14/01/2026, 09:01 - Bob: Guaranteed 40% monthly returns! Zero risk investment!\n"
    b"14/01/2026, 09:02 - Carol: Limited slots available. Check https://bit.ly/demo-xyz\n"
)


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (120, 40), "white").save(buf, format="PNG")
    return buf.getvalue()


class LightweightDeploymentTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)

    def test_health_endpoint_reports_capabilities_in_lightweight_mode(self):
        with patch.dict(os.environ, {"DISABLE_SEMANTIC_SIMILARITY": "true"}):
            response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["status"], "healthy")
        caps = payload["capabilities"]
        self.assertEqual(caps["mode"], "lightweight")
        self.assertFalse(caps["semantic_similarity"]["available"])
        self.assertTrue(caps["semantic_similarity"]["reason"])
        self.assertIn("available", caps["screenshot_ocr"])

    def test_health_endpoint_reports_full_mode_when_enabled_and_installed(self):
        with patch.dict(os.environ, {"DISABLE_SEMANTIC_SIMILARITY": "false"}):
            response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["status"], "healthy")
        self.assertEqual(payload["capabilities"]["mode"], "full")
        self.assertTrue(payload["capabilities"]["semantic_similarity"]["available"])

    def test_lightweight_mode_disables_semantic_without_importing_heavy_libs(self):
        backend_dir = os.path.dirname(os.path.dirname(__file__))
        script = (
            "import os, sys, json;"
            "os.environ['DISABLE_SEMANTIC_SIMILARITY'] = 'true';"
            "from risk_scoring import run_full_assessment;"
            "msgs = ["
            "{'timestamp': None, 'sender': 'A', 'message': 'Guaranteed 40% monthly returns! Zero risk investment!'},"
            "{'timestamp': None, 'sender': 'B', 'message': 'Guaranteed 40% monthly returns! Zero risk investment!'}"
            "];"
            "r = run_full_assessment(msgs);"
            "print(json.dumps({"
            "'status': r['semantic_analysis']['status'],"
            "'available': r['semantic_analysis']['available'],"
            "'matches': r['semantic_analysis']['matches'],"
            "'reason': r['semantic_analysis'].get('reason'),"
            "'score': r['overall_score'],"
            "'similarity_score': r['categories']['similarity']['score'],"
            "'claims_score': r['categories']['claims']['score'],"
            "'ml_status': r['ml_analysis']['status'],"
            "'torch_loaded': 'torch' in sys.modules,"
            "'st_loaded': 'sentence_transformers' in sys.modules,"
            "'pandas_loaded': 'pandas' in sys.modules,"
            "'numpy_loaded': 'numpy' in sys.modules,"
            "}))"
        )
        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=backend_dir,
            capture_output=True,
            text=True,
            check=True,
        )
        import json
        data = json.loads(completed.stdout.strip())
        self.assertEqual(data["status"], "unavailable")
        self.assertFalse(data["available"])
        self.assertEqual(data["matches"], [])
        self.assertTrue(data["reason"])
        self.assertGreater(data["score"], 0)
        self.assertGreater(data["similarity_score"], 0)
        self.assertGreater(data["claims_score"], 0)
        self.assertEqual(data["ml_status"], "analyzed")
        self.assertFalse(data["torch_loaded"])
        self.assertFalse(data["st_loaded"])
        self.assertFalse(data["pandas_loaded"])
        self.assertFalse(data["numpy_loaded"])

    def test_missing_sentence_transformers_reports_unavailable_not_crash(self):
        with patch.dict(os.environ, {"DISABLE_SEMANTIC_SIMILARITY": "false"}), patch.dict(
            sys.modules, {"semantic_similarity": None}
        ):
            report = risk_scoring.run_full_assessment([
                {"timestamp": None, "sender": "A", "message": "Guaranteed 40% monthly returns!"},
                {"timestamp": None, "sender": "B", "message": "Guaranteed 40% monthly returns!"},
            ])
        sem = report["semantic_analysis"]
        self.assertEqual(sem["status"], "unavailable")
        self.assertFalse(sem["available"])
        self.assertEqual(sem["matches"], [])
        self.assertGreater(report["overall_score"], 0)

    def test_direct_load_encoder_respects_disable_flag(self):
        semantic_similarity._load_encoder.cache_clear()
        try:
            with patch.dict(os.environ, {"DISABLE_SEMANTIC_SIMILARITY": "true"}):
                with self.assertRaises(RuntimeError):
                    semantic_similarity._load_encoder(semantic_similarity.DEFAULT_MODEL_NAME)
        finally:
            semantic_similarity._load_encoder.cache_clear()

    def test_all_endpoints_work_in_lightweight_mode(self):
        with patch.dict(os.environ, {"DISABLE_SEMANTIC_SIMILARITY": "true"}):
            # 1. /analyze
            r_chat = self.client.post(
                "/analyze",
                files={"file": ("chat.txt", SAMPLE_CHAT, "text/plain")},
            )
            self.assertEqual(r_chat.status_code, 200, r_chat.text)
            chat_json = r_chat.json()
            self.assertEqual(chat_json["semantic_analysis"]["status"], "unavailable")
            self.assertFalse(chat_json["semantic_analysis"]["available"])
            self.assertEqual(chat_json["semantic_analysis"]["matches"], [])
            self.assertGreater(chat_json["overall_score"], 0)
            self.assertGreater(chat_json["categories"]["similarity"]["score"], 0)
            self.assertEqual(chat_json["ml_analysis"]["status"], "analyzed")

            # 2. /analyze-text
            r_text = self.client.post(
                "/analyze-text",
                json={"text": "Guaranteed 40% monthly returns! Limited slots available."},
            )
            self.assertEqual(r_text.status_code, 200, r_text.text)
            self.assertGreater(r_text.json()["overall_score"], 0)

            # 3. /analyze-url (mocked public HTML)
            def handler(request):
                return httpx.Response(
                    200,
                    headers={"content-type": "text/html; charset=utf-8"},
                    text="<html><head><title>Offer</title></head><body><p>Guaranteed 40% monthly returns.</p></body></html>",
                    request=request,
                )

            with patch(
                "url_analyzer.socket.getaddrinfo",
                return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))],
            ), patch(
                "url_analyzer.httpx.Client",
                side_effect=lambda *args, **kwargs: REAL_HTTPX_CLIENT(
                    transport=httpx.MockTransport(handler),
                    follow_redirects=False,
                ),
            ):
                r_url = self.client.post("/analyze-url", json={"url": "https://example.com/offer"})
            self.assertEqual(r_url.status_code, 200, r_url.text)
            self.assertGreater(r_url.json()["risk_score"], 0)

            # 4. /analyze-screenshot (missing binary returns clear 503)
            with patch(
                "main.extract_screenshot_text",
                side_effect=main.TesseractMissingError("Tesseract executable was not found."),
            ):
                r_shot = self.client.post(
                    "/analyze-screenshot",
                    files={"file": ("offer.png", _png_bytes(), "image/png")},
                )
            self.assertEqual(r_shot.status_code, 503)
            self.assertIn("Install Tesseract OCR", r_shot.json()["detail"])


if __name__ == "__main__":
    unittest.main()
