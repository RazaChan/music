# AGENTS.md — R3PLAYX (music)

> All coding agents (Codex, Antigravity, Claude Code) working in this repository MUST follow these rules.

## Required Reading Before Planning or Non-Trivial Edits
- `docs/ai/backlog.md` — known tech debt and do-not-touch areas
- `docs/ai/conventions.md` — repo implicit contracts and gotchas
- `CLAUDE.md` — architecture overview, ports, and scripts

## Hard Red Lines
1. **IPC 3-place sync**: Any new Electron IPC channel must update `IpcChannels` enum, `IpcChannelsParams`, and `IpcChannelsReturns` in `packages/shared/IpcChannels.ts`.
2. **No exports in `packages/shared/interface.d.ts`**: It is an ambient global declarations file; never add `export` statements to it.
3. **Desktop vs Server route parity**: When modifying `netease` or `apple-music` endpoints, keep `packages/desktop/main/appServer/routes/` and `packages/server/src/routes/` in sync.
4. **Security guards**: Keep DOMPurify HTML sanitization (`sanitizeHtml`), path containment checks, and loopback host checks (`loopbackHostCheck`) intact and passing.
5. **Tailwind v4 `@theme` tokens**: Before using dark/neutral Tailwind classes in `packages/web`, verify the color token exists in `packages/web/styles/global.css` `@theme` (e.g., `neutral-900` is unset).
6. **Non-interactive verification & clean commands**:
   - Never run watch-mode Vitest; use `pnpm --filter <pkg> exec vitest run`.
   - Run `pnpm --filter <pkg> test:types` for type checks (`packages/server` has no `test` script).
   - Default `PATH` already provides Node `>=22` and `pnpm`; do not wrap commands in `eval "$(fnm env)"` or redundant `cd <worktree> &&`. Prefer clean single commands (using `--filter` / `-C` when targeting subpackages) so permission allowlists match without extra approval prompts.
   - Check `pnpm-workspace.yaml` constraints (`nodeLinker: hoisted`, `neverBuiltDependencies: better-sqlite3`) before touching dependencies; only update `pnpm-lock.yaml`.
