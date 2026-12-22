# AGENTS.md

## Fallow changed-code audit

GoGoMio's TypeScript web UI and Node scripts. See `CLAUDE.md` for project-specific architecture and validation guidance. Keep Go and existing web validation unchanged. The compiled `internal/web/generated/` assets are excluded; their TypeScript source is analyzed.

After staging JavaScript or TypeScript changes, run `npm ci` if needed and `npm run fallow:audit -- --staged` using the lockfile-installed tool. Review new findings; fix or explain them and report the verdict before committing. If the audit cannot run, say so; do not suppress findings or substitute a global tool. Continue running the existing tests, type checks, and security checks.

CI runs the same advisory audit against the actual pull request merge base. A reported finding is advisory; an execution error is reported separately. This does not replace or change existing required checks.
