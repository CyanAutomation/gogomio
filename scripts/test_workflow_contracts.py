import json
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DOCKER_WORKFLOW = "build-docker.yml"


def workflow(name):
    return (ROOT / ".github" / "workflows" / name).read_text()


def workflow_step(text, name):
    match = re.search(
        rf"(?ms)^      - name: {re.escape(name)}\n(?P<body>.*?)(?=^      - name: |\Z)",
        text,
    )
    if match is None:
        raise AssertionError(f"workflow step {name!r} was not found")
    return match.group("body")


def workflow_job(text, name):
    match = re.search(
        rf"(?ms)^  {re.escape(name)}:\n(?P<body>.*?)(?=^  [A-Za-z0-9_-]+:\n|\Z)",
        text,
    )
    if match is None:
        raise AssertionError(f"workflow job {name!r} was not found")
    return match.group("body")


class WorkflowContractTests(unittest.TestCase):
    def test_web_toolchain_targets_node_26(self):
        package = json.loads((ROOT / "package.json").read_text())
        lock = json.loads((ROOT / "package-lock.json").read_text())
        expected_engine = ">=26 <27"

        self.assertEqual((ROOT / ".nvmrc").read_text().strip(), "26")
        self.assertIn("engine-strict=true", (ROOT / ".npmrc").read_text())
        self.assertEqual(package["engines"]["node"], expected_engine)
        self.assertEqual(lock["packages"][""]["engines"]["node"], expected_engine)
        self.assertTrue(package["devDependencies"]["@types/node"].startswith("^26."))
        self.assertEqual(
            lock["packages"][""]["devDependencies"]["@types/node"],
            package["devDependencies"]["@types/node"],
        )
        self.assertTrue(
            lock["packages"]["node_modules/@types/node"]["version"].startswith("26.")
        )

        for name in ("code-coverage-test.yml", DOCKER_WORKFLOW):
            with self.subTest(workflow=name):
                text = workflow(name)
                expected_pins = 2
                self.assertEqual(text.count("node-version-file: .nvmrc"), expected_pins)
                self.assertNotRegex(text, r"(?m)^\s+node-version:")

    def test_kaseki_wrappers_share_a_main_only_soyuz_submission_workflow(self):
        reusable = workflow("kaseki-sweep.yml")
        expected_callers = ["kaseki-docs.yaml", "kaseki-dry.yaml"]
        actual_callers = sorted(
            path.name
            for path in (ROOT / ".github" / "workflows").glob("*.y*ml")
            if "uses: ./.github/workflows/kaseki-sweep.yml" in path.read_text()
        )
        self.assertEqual(actual_callers, expected_callers)
        self.assertIn(
            "only kaseki-docs.yaml and kaseki-dry.yaml should call", reusable
        )
        self.assertIn("this reusable workflow. Treat its task_prompt", reusable)
        for name in expected_callers:
            with self.subTest(workflow=name):
                caller = workflow(name)
                self.assertIn("uses: ./.github/workflows/kaseki-sweep.yml", caller)
                self.assertIn("if: github.ref == 'refs/heads/main'", caller)
                self.assertIn("github.sha", caller)
                self.assertNotIn("SOYUZ_SUBMISSION_API_TOKEN:", caller)
        self.assertIn("if: github.ref == 'refs/heads/main'", reusable)
        self.assertIn("REF: main", reusable)
        self.assertIn('publishMode: "pr"', reusable)
        self.assertIn("environment: soyuz", reusable)
        self.assertIn("SOYUZ_BASE_URL: ${{ vars.SOYUZ_BASE_URL }}", reusable)
        self.assertNotIn("KASEKI_API_TOKEN", reusable)
        self.assertNotIn("KASEKI_ALLOWED_HOSTS", reusable)
        submit = workflow_step(reusable, "Submit Kaseki sweep to Soyuz")
        self.assertIn("SOYUZ_SUBMISSION_API_TOKEN: ${{ secrets.SOYUZ_SUBMISSION_API_TOKEN }}", submit)
        self.assertIn("SOYUZ_BASE_URL/v1/runs", submit)
        self.assertIn('"Idempotency-Key: $idempotency_key"', submit)
        self.assertNotIn("draft", reusable.lower())
        for name, group in (
            ("kaseki-docs.yaml", "soyuz-docs-sweep"),
            ("kaseki-dry.yaml", "soyuz-dry-sweep"),
        ):
            with self.subTest(workflow=name):
                self.assertIn(
                    f"group: {group}-${{{{ github.repository }}}}-${{{{ github.ref == 'refs/heads/main' && 'main' || github.run_id }}}}",
                    workflow(name),
                )

    def test_soyuz_base_url_is_validated_before_submission(self):
        reusable = workflow("kaseki-sweep.yml")
        node = workflow_step(reusable, "Set up Node.js")
        validation = workflow_step(reusable, "Validate Soyuz URL")

        self.assertIn("node-version-file: .nvmrc", node)
        self.assertIn("node --experimental-strip-types scripts/validate-soyuz-url.ts", validation)
        self.assertNotIn("Verify controller health", reusable)
        self.assertNotIn("gateway-test", reusable)

    def test_docker_publisher_validates_scans_verifies_and_attests_before_promotion(self):
        text = workflow(DOCKER_WORKFLOW)
        events = text.split("\npermissions:", 1)[0]
        self.assertIn("workflow_dispatch:", events)
        self.assertNotRegex(events, r"(?m)^  (?:push|schedule):")
        self.assertIn("image_version_tag:", events)
        self.assertIn("concurrency:", text)
        self.assertIn("sbom: true", text)
        self.assertIn("provenance: true", text)
        self.assertIn("needs: [validate, build, verify, scan]", text)
        self.assertIn("docker buildx imagetools create", text)
        self.assertIn("IMAGE_DIGEST", text)
        self.assertIn("validate_release_source.py", text)
        self.assertNotIn("validate_release_tag_event.py", text)
        self.assertNotIn("goreleaser/goreleaser-action", text)
        self.assertNotRegex(text, r"(?m)^  release:\n")
        self.assertRegex(text, r"(?m)^\s+timeout-minutes:")

    def test_docker_images_use_patched_go_and_upgrade_debian_base_packages(self):
        dockerfile = (ROOT / "Dockerfile").read_text()
        demo_dockerfile = (ROOT / "Dockerfile.demo").read_text()
        cloudbuild = (ROOT / "cloudbuild.yaml").read_text()
        go_mod = (ROOT / "go.mod").read_text()

        module_go_version = "1.27.5"
        docker_builder_go_version = "1.27.5"
        self.assertIn(
            f"FROM golang:{docker_builder_go_version}-alpine3.24 AS builder",
            dockerfile,
        )
        self.assertIn(
            f"FROM golang:{docker_builder_go_version}-alpine3.24 AS build",
            demo_dockerfile,
        )
        self.assertNotIn("GO_IMAGE=golang:", cloudbuild)
        self.assertNotIn("BUILDER_BASE_IMAGE=golang:", cloudbuild)
        self.assertIn(f"go {module_go_version}", go_mod)
        self.assertIn("apt-get upgrade -y --quiet --no-install-recommends", dockerfile)

    def test_docker_builds_cache_go_dependencies_and_build_outputs(self):
        dockerfile = (ROOT / "Dockerfile").read_text()
        demo_dockerfile = (ROOT / "Dockerfile.demo").read_text()

        for name, text in (("production", dockerfile), ("demo", demo_dockerfile)):
            with self.subTest(image=name):
                self.assertIn("COPY go.mod ./", text)
                self.assertIn("RUN go mod download", text)
                self.assertIn("target=/root/.cache/go-build", text)

        self.assertIn("FROM node:26-alpine AS web", demo_dockerfile)
        self.assertIn("COPY package.json package-lock.json .npmrc ./", demo_dockerfile)
        self.assertIn("RUN npm ci", demo_dockerfile)
        self.assertIn("npm run build:web && npm run check:web", demo_dockerfile)
        self.assertIn("COPY --from=web /src/internal/web/index.html", demo_dockerfile)

        cloudbuild = (ROOT / "cloudbuild.yaml").read_text()
        self.assertIn("buildx build", cloudbuild)
        self.assertIn("type=registry,ref=", cloudbuild)
        self.assertIn("mode=max", cloudbuild)
        self.assertIn("--push", cloudbuild)

    def test_demo_docker_context_includes_web_build_scripts(self):
        dockerignore = (ROOT / ".dockerignore").read_text().splitlines()
        allowed_scripts = {
            line[1:]
            for line in dockerignore
            if line.startswith("!scripts/")
        }

        self.assertIn("scripts/*", dockerignore)
        self.assertTrue(
            {
                "scripts/generate_mio_assets.ts",
                "scripts/version_web_assets.ts",
                "scripts/check_web_assets.ts",
            }.issubset(allowed_scripts)
        )

    def test_docker_images_are_pulled_and_scanned_per_architecture(self):
        text = workflow(DOCKER_WORKFLOW)
        build = workflow_step(text, "Build candidate and generate attestations")
        resolve = workflow_step(text, "Resolve candidate platform digests")
        scan = workflow_job(text, "scan")

        events = text.split("\npermissions:", 1)[0]
        self.assertNotIn("schedule:", events)
        self.assertIn("pull: true", build)
        self.assertNotIn("no-cache:", build)
        self.assertIn("verify_docker_manifest.py --github-output", resolve)
        self.assertIn("steps.platform-digests.outputs.amd64_digest", workflow_job(text, "build"))
        self.assertIn("steps.platform-digests.outputs.arm64_digest", workflow_job(text, "build"))
        self.assertIn("architecture: [amd64, arm64]", scan)
        self.assertIn("matrix.architecture == 'amd64'", scan)
        self.assertIn("version: v0.75.0", scan)

    def test_docker_image_version_tag_commit_is_on_main(self):
        text = workflow(DOCKER_WORKFLOW)
        validate = workflow_job(text, "validate")
        self.assertIn("if: inputs.image_version_tag != ''", validate)
        self.assertIn("validate_release_source.py", validate)
        self.assertIn("git fetch origin main", validate)
        self.assertIn(
            "steps.validate-source.outputs.source_sha || steps.manual-source.outputs.source_sha",
            validate,
        )
        self.assertIn(
            "ref: ${{ steps.validate-source.outputs.source_sha || steps.manual-source.outputs.source_sha }}",
            validate,
        )
        self.assertLess(validate.index("Checkout validated source"), validate.index("Run shared CI helper tests"))
        self.assertIn("ref: ${{ needs.validate.outputs.source_sha }}", workflow_job(text, "build"))
        self.assertNotRegex(text, r"(?m)^  release:\n")

    def test_pr_workflows_do_not_persist_checkout_credentials(self):
        self.assertGreaterEqual(
            workflow("code-coverage-test.yml").count("persist-credentials: false"),
            1,
        )

    def test_pr_ci_cancels_obsolete_runs_without_cancelling_other_events(self):
        text = workflow("code-coverage-test.yml")
        self.assertIn(
            "group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}-${{ github.event_name }}",
            text,
        )

    def test_pr_container_builds_each_arch_once_on_native_runners_and_caches(self):
        text = workflow("code-coverage-test.yml")
        container = workflow_job(text, "container")

        self.assertIn("name: Container build and smoke test (${{ matrix.architecture }})", container)
        self.assertIn("runs-on: ${{ matrix.runner }}", container)
        self.assertIn("- architecture: amd64\n            runner: ubuntu-latest", container)
        self.assertIn("- architecture: arm64\n            runner: ubuntu-24.04-arm", container)
        self.assertNotIn("Set up QEMU", container)
        self.assertEqual(container.count("docker/build-push-action@"), 1)
        self.assertIn("platforms: linux/${{ matrix.architecture }}", container)
        self.assertIn("load: true", container)
        self.assertIn("cache-from: |", container)
        self.assertIn("type=gha,scope=gogomio-pr-${{ matrix.architecture }}", container)
        self.assertIn("cache-to:", container)
        self.assertIn("mode=max", container)
        self.assertIn(
            "github.event.pull_request.head.repo.full_name == github.repository",
            container,
        )
        self.assertIn(
            "format('type=gha,scope=gogomio-pr-{0},mode=max', matrix.architecture)",
            container,
        )
        self.assertIn("IMAGE_TAG: gogomio:pull-request-${{ matrix.architecture }}", container)
        self.assertIn("$IMAGE_TAG", container)
        dockerfile = (ROOT / "Dockerfile").read_text()
        self.assertIn("ARG RUN_DOCKER_GO_TESTS=true", dockerfile)
        self.assertIn('if [ "$RUN_DOCKER_GO_TESTS" = "true" ]', dockerfile)
        self.assertIn(
            "build-args: RUN_DOCKER_GO_TESTS=${{ matrix.architecture == 'arm64' }}",
            container,
        )
        aggregate = workflow_job(text, "container-check")
        self.assertIn("name: Container build and smoke test", aggregate)
        self.assertIn("needs: container", aggregate)
        self.assertIn(
            "if: always() && github.event_name == 'pull_request'",
            aggregate,
        )
        self.assertIn(
            "CONTAINER_BUILD_RESULT: ${{ needs.container.result }}",
            aggregate,
        )
        self.assertIn('test "$CONTAINER_BUILD_RESULT" = "success"', aggregate)
        self.assertIn(
            "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
            text,
        )

    def test_manual_docker_publishes_serialize_and_combine_image_version_tags(self):
        text = workflow(DOCKER_WORKFLOW)
        self.assertIn(
            "group: docker-publish-${{ github.repository }}-manual",
            text,
        )
        self.assertIn('requested_tags="${IMAGE_VERSION_TAG},${requested_tags}"', text)
        self.assertNotIn('requested_tags="${GITHUB_REF_NAME},latest"', text)

    def test_pull_only_docker_jobs_use_read_only_credentials_and_scan_has_no_github_permissions(self):
        text = workflow(DOCKER_WORKFLOW)
        for name in ("verify", "scan"):
            with self.subTest(job=name):
                job = workflow_job(text, name)
                self.assertIn("DOCKERHUB_READONLY_USERNAME", job)
                self.assertIn("DOCKERHUB_READONLY_TOKEN", job)
                self.assertNotIn("secrets.DOCKER_USERNAME", job)
                self.assertNotIn("secrets.DOCKER_PASSWORD", job)
        scan = workflow_job(text, "scan")
        self.assertIn("permissions: {}", scan)

    def test_soyuz_submission_is_bounded_and_does_not_wait_for_remote_completion(self):
        reusable = workflow("kaseki-sweep.yml")
        submit = workflow_step(reusable, "Submit Kaseki sweep to Soyuz")
        summary = workflow_step(reusable, "Publish Soyuz submission details")

        self.assertIn("timeoutSeconds: 10800", reusable)
        self.assertIn("maxDiffBytes: 102400", reusable)
        self.assertIn("timeout-minutes: 15", reusable)
        self.assertIn("changedFilesAllowlist:", submit)
        self.assertIn("validationCommands:", submit)
        self.assertIn(".data.id | strings", submit)
        self.assertIn("scripts/validate-soyuz-run-id.ts", submit)
        self.assertIn("data.displayId", submit)
        self.assertIn("data.status", submit)
        self.assertIn('Accepted means Soyuz admitted the task', summary)
        self.assertNotIn("Wait for Kaseki completion", reusable)
        self.assertNotIn("/api/v1/runs/", reusable)
        self.assertNotIn("validate_kaseki_changed_files.py", reusable)

    def test_ci_workflows_invoke_shared_test_runners(self):
        for name in ("code-coverage-test.yml", DOCKER_WORKFLOW):
            with self.subTest(workflow=name):
                self.assertIn("bash scripts/test-ci-helpers.sh", workflow(name))

        for name in (DOCKER_WORKFLOW,):
            with self.subTest(workflow=name):
                self.assertIn("bash scripts/test-go-ci.sh", workflow(name))

        for name in ("code-coverage-test.yml", DOCKER_WORKFLOW):
            with self.subTest(node_workflow=name):
                self.assertIn("actions/setup-node@", workflow(name))
                expected_pins = 2
                self.assertEqual(
                    workflow(name).count("node-version-file: .nvmrc"), expected_pins
                )

        docker_build = workflow_job(workflow(DOCKER_WORKFLOW), "build")
        self.assertIn("npm run build:web", docker_build)
        self.assertLess(docker_build.index("npm run build:web"), docker_build.index("docker/build-push-action"))
        go_releaser = (ROOT / ".goreleaser.yml").read_text()
        self.assertIn("- cmd: npm run build:web", go_releaser)

        demo_dockerfile = (ROOT / "Dockerfile.demo").read_text()
        self.assertIn("npm run build:web", demo_dockerfile)
        self.assertIn("npm run check:web", demo_dockerfile)

        lint = workflow_step(
            workflow("code-coverage-test.yml"), "Lint GitHub Actions workflows"
        )
        self.assertIn("actionlint", lint)

    def test_pull_requests_build_each_docker_platform_natively_and_smoke_test_it(self):
        text = workflow("code-coverage-test.yml")
        container = workflow_job(text, "container")

        self.assertIn("if: github.event_name == 'pull_request'", container)
        self.assertIn("runner: ubuntu-latest", container)
        self.assertIn("runner: ubuntu-24.04-arm", container)
        self.assertNotIn("docker/setup-qemu-action", container)
        self.assertIn("platforms: linux/${{ matrix.architecture }}", container)
        self.assertEqual(container.count("docker/build-push-action@"), 1)
        self.assertIn("load: true", container)
        self.assertIn("docker run", container)
        self.assertIn("/ready", container)

        publish_build = workflow_job(workflow(DOCKER_WORKFLOW), "build")
        self.assertRegex(publish_build, r"uses: docker/setup-qemu-action@[0-9a-f]{40}")
        self.assertLess(
            publish_build.index("docker/setup-qemu-action"),
            publish_build.index("docker/setup-buildx-action"),
        )

    def test_pr_container_builds_and_verifies_web_assets_before_docker_build(self):
        container = workflow_job(workflow("code-coverage-test.yml"), "container")
        node = workflow_step(container, "Set up Node.js")
        web_build = workflow_step(container, "Build and verify embedded web UI")

        self.assertIn("node-version-file: .nvmrc", node)
        self.assertIn("npm ci", web_build)
        self.assertIn("npm run build:web", web_build)
        self.assertIn("npm run check:web", web_build)
        self.assertLess(
            container.index("Build and verify embedded web UI"),
            container.index("Build and load production image for smoke test"),
        )

    def test_dependency_and_go_vulnerability_checks_run_in_pull_request_ci(self):
        text = workflow("code-coverage-test.yml")
        dependency_review = workflow_job(text, "dependency-review")

        self.assertIn("if: github.event_name == 'pull_request'", dependency_review)
        self.assertRegex(
            dependency_review,
            r"uses: actions/dependency-review-action@[0-9a-f]{40}",
        )
        self.assertIn("fail-on-severity: high", dependency_review)
        self.assertIn("pull-requests: read", dependency_review)

        govulncheck = workflow_step(text, "Check Go vulnerabilities")
        self.assertIn("golang.org/x/vuln/cmd/govulncheck@v1.9.0 ./...", govulncheck)
        staticcheck = workflow_step(text, "Run Staticcheck")
        self.assertIn("honnef.co/go/tools/cmd/staticcheck@v0.8.2 ./...", staticcheck)

    def test_coverage_workflow_uses_executable_threshold_checker(self):
        step = workflow_step(workflow("code-coverage-test.yml"), "Enforce coverage threshold (≥75%)")
        self.assertIn("set -euo pipefail", step)
        self.assertIn(
            "go tool cover -func=coverage.out | python3 scripts/enforce_coverage.py --minimum 75",
            step,
        )

    def test_coverage_artifact_is_attempted_after_failures(self):
        # Contract: TC-CI-01 (docs/testing/test-contracts.md).
        step = workflow_step(workflow("code-coverage-test.yml"), "Store coverage artifact")
        self.assertIn("if: always()", step)
        self.assertIn("uses: actions/upload-artifact", step)
        self.assertIn("path: coverage.out", step)

    def test_soyuz_receives_the_sweep_allowlist_for_server_side_enforcement(self):
        reusable = workflow("kaseki-sweep.yml")
        submit = workflow_step(reusable, "Submit Kaseki sweep to Soyuz")
        self.assertIn("changedFilesAllowlist:", submit)
        self.assertIn('map(select(length > 0))', submit)
        self.assertIn("ALLOWLIST: ${{ inputs.allowlist }}", reusable)
        self.assertIn("taskPrompt: $taskPrompt", submit)

    def test_documentation_link_check_does_not_accept_http_errors_globally(self):
        text = workflow("documentation.yml")
        args = workflow_step(text, "Check canonical documentation links")
        self.assertIn("--accept 200..=299", args)
        self.assertNotIn("403", args)
        self.assertNotIn("429", args)
        self.assertIn(
            r"--exclude '^https://www\.raspberrypi\.com/documentation/computers/camera_software\.html'",
            args,
        )

if __name__ == "__main__":
    unittest.main()
