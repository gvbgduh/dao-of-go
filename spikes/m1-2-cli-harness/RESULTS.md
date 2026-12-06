# `M1-2 (CLI harnesses & context strategy)` — Uniform Isolation Probe Results

> **Measured:** 2026-12-06T12:45:35.313Z (WSL Ubuntu-24.04, sanitized — zero tokens, raw stdout/stderr previews, or private secrets)

| Harness | Probe Status | Enabled | Spawn | First Output | Total | Findings & Isolation Boundary |
| --- | --- | --- | --- | --- | --- | --- |
| `codex` | `passed` | `true` | 3 ms | 104 ms | 5672 ms | Runs via stdin (-) with --ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check -C <emptyDir> -s read-only -c features.hooks=false -c features.shell_tool=false -c mcp_servers={} --output-schema <schema> -o <outFile>. |
| `claude` | `auth_required` | `false` | 1 ms | 671 ms | 1214 ms | CLI binary present but unauthenticated |
| `kimi` | `isolation_failed` | `false` | — | — | — | Fail-closed: kimi 0.27.0 exposes --skills-dir but requires -p <prompt> on argv and lacks native --tools "" or read-only FS sandbox flags; blocked until wrapped in an external OS/container sandbox and authenticated. |
| `agy` | `not_installed` | `false` | — | — | — | Not installed in WSL; fail-closed until verified sandbox invocation flags are configured. |
| `pi` | `not_installed` | `false` | — | — | — | Not installed in WSL; fail-closed until verified sandbox invocation flags are configured. |

## Probe Verification Notes
- **Checks Performed:** Fail-closed gate unless `verifiedSandboxFlags === true`; private empty `/tmp` `cwd` (`0` created files) kept separate from sibling `TMPDIR` and control dirs; minimal child env stripping `DAO_OF_GO_CANARY_SECRET`; stdin-closed non-interactive execution (`usesStdinPrompt: true`); bounded `O_NOFOLLOW` regular-file output read; and detached process-group reaping verified to kill spawned grandchildren within deadline.
- **Honest Boundary Note:** The Codex pass verifies non-interactive stdin prompting, disabled hooks/shell_tool/MCPs, `-s read-only`, empty `cwd`, no sentinel leak, and schema-compliant `selectedCandidateId` output under the user’s `HOME`/`CODEX_HOME` auth context; `kimi` is fail-closed because `kimi 0.27.0` requires `argv` `-p` and lacks native tool/FS isolation flags.
- **Model Gate Policy:** Only harnesses returning `status: "passed"` may be marked `enabled: true` in the Tier 1 CLI orchestrator (`M2-4 (Pluggable CLI-first AI orchestrator)`).
