#!/usr/bin/env python3
"""Check the Raspberry Pi Compose configuration without requiring a .env file."""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
COMPOSE_VARIABLES = {
    "GOGOMIO_IMAGE_TAG",
    "GOGOMIO_PORT",
    "GOGOMIO_BIND_ADDRESS",
    "TZ",
    "MIO_SENSOR_MODE",
    "MIO_MOCK_FRAME_DIR",
    "MIO_TRUSTED_PROXY_CIDRS",
    "MIO_CORS_ALLOWED_ORIGINS",
    "MIO_ENABLE_PPROF",
}


def _render_service(env_text: str) -> dict:
    with tempfile.TemporaryDirectory() as temp_dir:
        env_path = Path(temp_dir) / "compose.env"
        env_path.write_text(env_text, encoding="utf-8")
        clean_env = os.environ.copy()
        for key in COMPOSE_VARIABLES:
            clean_env.pop(key, None)
        result = subprocess.run(
            [
                "docker",
                "compose",
                "--env-file",
                str(env_path),
                "-f",
                "docker-compose.yml",
                "config",
                "--format",
                "json",
            ],
            cwd=ROOT,
            env=clean_env,
            check=False,
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            raise AssertionError(f"docker compose config failed:\n{result.stderr}")
        return json.loads(result.stdout)["services"]["gogomio"]


class ComposeContractTests(unittest.TestCase):
    def test_defaults_render_without_a_populated_env_file(self):
        service = _render_service("")

        self.assertEqual(service["image"], "docker.io/cyanautomation/gogomio:latest")
        self.assertEqual(service["ports"][0]["target"], 8000)
        self.assertEqual(service["ports"][0]["published"], "8000")
        self.assertEqual(service["environment"]["MIO_PORT"], "8000")
        self.assertEqual(service["environment"]["TZ"], "UTC")

    def test_deployment_overrides_stay_aligned(self):
        service = _render_service(
            "GOGOMIO_IMAGE_TAG=v1.2.3\n"
            "GOGOMIO_PORT=8123\n"
            "GOGOMIO_BIND_ADDRESS=127.0.0.1\n"
            "TZ=Europe/London\n"
        )

        self.assertEqual(service["image"], "docker.io/cyanautomation/gogomio:v1.2.3")
        self.assertEqual(service["ports"][0]["target"], 8123)
        self.assertEqual(service["ports"][0]["published"], "8123")
        self.assertEqual(service["ports"][0]["host_ip"], "127.0.0.1")
        self.assertEqual(service["environment"]["MIO_PORT"], "8123")
        self.assertEqual(service["environment"]["TZ"], "Europe/London")
        self.assertIn("127.0.0.1:8123/ready", service["healthcheck"]["test"][-1])

    def test_app_defaults_live_in_compose_and_are_not_overridden_by_env_file(self):
        service = _render_service("")
        environment = service["environment"]

        self.assertNotIn("env_file", service)
        self.assertEqual(environment["MIO_RESOLUTION"], "640x480")
        self.assertEqual(environment["MIO_FPS"], "24")
        self.assertEqual(environment["MIO_CAMERA_STARTUP_TIMEOUT_SECONDS"], "10")
        self.assertEqual(environment["MIO_JPEG_QUALITY"], "90")
        self.assertEqual(environment["MIO_MAX_STREAM_CONNECTIONS"], "2")
        self.assertEqual(environment["MIO_BIND_HOST"], "0.0.0.0")
        self.assertEqual(environment["MOCK_CAMERA"], "false")
        self.assertNotIn("MIO_TARGET_FPS", environment)
        self.assertNotIn("PUID", environment)
        self.assertNotIn("PGID", environment)

    def test_optional_app_overrides_are_explicitly_forwarded(self):
        service = _render_service(
            "MIO_SENSOR_MODE=1920x1080\n"
            "MIO_MOCK_FRAME_DIR=/app/fixtures\n"
            "MIO_TRUSTED_PROXY_CIDRS=10.0.0.0/8\n"
            "MIO_CORS_ALLOWED_ORIGINS=https://dashboard.example\n"
            "MIO_ENABLE_PPROF=true\n"
        )
        environment = service["environment"]

        self.assertEqual(environment["MIO_SENSOR_MODE"], "1920x1080")
        self.assertEqual(environment["MIO_MOCK_FRAME_DIR"], "/app/fixtures")
        self.assertEqual(environment["MIO_TRUSTED_PROXY_CIDRS"], "10.0.0.0/8")
        self.assertEqual(environment["MIO_CORS_ALLOWED_ORIGINS"], "https://dashboard.example")
        self.assertEqual(environment["MIO_ENABLE_PPROF"], "true")

    def test_example_has_no_active_default_assignments(self):
        example = (ROOT / ".env.example").read_text(encoding="utf-8")
        active_assignments = [
            line for line in example.splitlines()
            if line.strip() and not line.lstrip().startswith("#") and "=" in line
        ]

        self.assertEqual(active_assignments, [])
        self.assertNotIn("PUID", example)
        self.assertNotIn("PGID", example)

    def test_local_env_is_ignored(self):
        result = subprocess.run(
            ["git", "check-ignore", "--quiet", ".env"],
            cwd=ROOT,
            check=False,
        )

        self.assertEqual(result.returncode, 0, ".env should be a local ignored file")

    def test_privileged_camera_access_does_not_require_fixed_device_nodes(self):
        service = _render_service("")

        self.assertTrue(service["privileged"])
        self.assertNotIn("devices", service)


if __name__ == "__main__":
    unittest.main()
