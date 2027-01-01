#!/usr/bin/env python3
"""Check that Docker, Compose, and Cloud Build share the intended contract."""

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = (ROOT / "Dockerfile.demo").read_text(encoding="utf-8")
CLOUDBUILD = (ROOT / "cloudbuild.yaml").read_text(encoding="utf-8")
COMPOSE = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
CONFIG_CONSTANTS = (ROOT / "internal/config/constants.go").read_text(encoding="utf-8")


class DeploymentContractTests(unittest.TestCase):
    def test_default_port_matches_app_docker_and_cloud_build(self):
        app_port = re.search(r"(?m)^\s*DefaultPort\s*=\s*(\d+)$", CONFIG_CONSTANTS)
        image_port = re.search(r"(?m)^EXPOSE\s+(\d+)$", DOCKERFILE)
        cloud_run_port = re.search(r"(?m)^\s*_SERVICE_PORT:\s*\"?(\d+)\"?\s*$", CLOUDBUILD)

        self.assertIsNotNone(app_port)
        self.assertIsNotNone(image_port)
        self.assertIsNotNone(cloud_run_port)
        self.assertEqual(app_port.group(1), image_port.group(1))
        self.assertEqual(app_port.group(1), cloud_run_port.group(1))
        self.assertIn("MIO_PORT: ${GOGOMIO_PORT:-8000}", COMPOSE)

    def test_cloud_run_service_port_is_forwarded_to_the_application(self):
        self.assertIn("- --port\n      - ${_SERVICE_PORT}\n", CLOUDBUILD)
        self.assertIn("MOCK_CAMERA=true,MIO_PORT=${_SERVICE_PORT}", CLOUDBUILD)
        self.assertNotIn("--build-arg PORT=", CLOUDBUILD)
        self.assertNotRegex(DOCKERFILE, r"(?m)^ENV\s+PORT=")

    def test_demo_image_embeds_the_cloud_build_version(self):
        self.assertRegex(DOCKERFILE, r"(?m)^ARG VERSION(?:=|$)")
        self.assertIn("-X main.Version=${VERSION}", DOCKERFILE)
        self.assertIn("--build-arg VERSION=${_IMAGE_TAG}", CLOUDBUILD)

    def test_mock_camera_is_the_only_intentional_runtime_difference(self):
        self.assertIn('MOCK_CAMERA: "false"', COMPOSE)
        self.assertIn("MOCK_CAMERA=true,MIO_PORT=${_SERVICE_PORT}", CLOUDBUILD)


if __name__ == "__main__":
    unittest.main()
