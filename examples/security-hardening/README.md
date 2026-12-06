# Security hardening

1. Append `SECURITY-POLICY.md` to your workspace `AGENTS.md`.
2. `cp pre-commit-no-env.sh .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit`
3. `bash setup-checks.sh` (set `REPO=` to the repo to watch).
4. Run `openclaw security audit` once now to see current drift.

The policy is instructions, not enforcement. Hard enforcement lives in OpenClaw's
tool policy, exec approvals and sandboxing; see docs/gateway/security/.
