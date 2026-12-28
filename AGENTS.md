# AGENTS.md

## Programmatic capability parity

- For each meaningful user-visible data read or domain action, provide a documented, typed, tested programmatic equivalent where appropriate. Share domain logic, validation, and authorization across callers. Do not weaken authorization, expose privileged operations outside existing authorization/trust boundaries, or add endpoints for presentation-only behavior. New features should demonstrate parity or document a concise rationale.
- This service already provides HTTP/OpenAPI and a CLI over its HTTP routes; keep the embedded UI, CLI, and documented server capabilities aligned.

## Fallow changed-code audit

GoGoMio's TypeScript web UI and Node scripts. See `CLAUDE.md` for project-specific architecture and validation guidance. Keep Go and existing web validation unchanged. The compiled `internal/web/generated/` assets are excluded; their TypeScript source is analyzed.

The changed-code audit is pinned to Fallow `4.0.1`; keep the v3 defaults and existing audit warning behavior explicit in `.fallowrc.json`. The audit-only workflow uses `npm ci --ignore-scripts` and verifies both the signed CLI and installed package version.

After staging JavaScript or TypeScript changes, run `npm ci --ignore-scripts` if needed and `npm run fallow:audit -- --staged` using the lockfile-installed tool. Review new findings; fix or explain them and report the verdict before committing. If the audit cannot run, say so; do not suppress findings or substitute a global tool. Continue running the existing tests, type checks, and security checks.


Before pushing or declaring the PR ready, also audit the full proposed PR delta (including previously committed changes), using the same installed tool and scope. Set `TARGET_BRANCH` to the actual PR target branch before running the commands (for example, `main`). Refresh the target branch and obtain its merge base with your branch; from the repository root run:

```sh
: "${TARGET_BRANCH:?Set TARGET_BRANCH to the actual PR target branch}" &&
  git fetch --no-tags origin "refs/heads/$TARGET_BRANCH" &&
  target=$(git rev-parse --verify 'FETCH_HEAD^{commit}') &&
  base=$(bash scripts/resolve-fallow-merge-base.sh "$target") &&
  head=$(git rev-parse --verify 'HEAD^{commit}') &&
  npm run fallow:audit -- --base "$base" --format json
```

Do not confuse a successful staged audit with a clean full-PR audit. Report the actual verdict (clean, warnings, introduced findings, or execution error), distinguishing new findings from inherited findings. Fix or explain new findings without weakening tests or adding broad suppressions; if the target or audit cannot be resolved, report that limitation instead of claiming a pass. CI reporting is advisory; its green job status alone is not proof of a clean audit.

CI runs the same advisory audit against exactly one `git merge-base --all` result and validates the exact full base and head commits. A reported finding is advisory; an execution error or incomplete/degraded v4 report is unverified and reported separately. This does not replace or change existing required checks.

Successful Fallow execution is required for a green audit job; valid findings remain advisory. Review bounded finding identities and the exact-head validated JSON artifact (seven-day retention). Report audit install, execution, base resolution, validation, and artifact failures as unverified; never treat inherited debt as a merge gate.
