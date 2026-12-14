## How code is structured here (read first)

The owner set these rules on 2026-12-14. They outrank every other document, spec, handoff or past approval in this repo; where something disagrees, it is wrong. The standard is T3 Code (`pingdotgg/t3code`): for a structural question, do what it does and cite its file next to the Effect doc line (`effect/AGENTS.md`, `effect/ai-docs/src/**`). No memory, blogs or conventions of your own.

- **Logic lives in services wired by Layers**: `Context.Service` + `make` + `layer` (T3 `packages/issue-tracker-linear/src/server/LinearApi.ts:93,441`; `effect/AGENTS.md` "Writing Effect services").
- **A package that wraps an external API is a service with a Layer that requires `HttpClient` and runs nothing.** Every `@avoid.quest/sources` source is one: `yield* Bandcamp.Bandcamp`, provided by `Bandcamp.layer`.
- **The app owns the runtime; a library owns none.** Each app host has one runtime file that builds one `ManagedRuntime` from its Layers (T3 `apps/web/src/lib/runtime.ts`); a server process starts once with `runMain`. A run call anywhere else needs a T3 file that does the same thing, or it is a bug.
- **Tests of Effect code use `it.effect`** from `@effect/vitest` (`effect/ai-docs/src/09_testing`).
- **Structure is the standard, not purity.** Never convert code only to make it Effect. Never add a service, Layer or option that doesn't delete code or fix a real problem.
- **Kit holds shared logic once.** Anything two apps do, or anything an app re-implements that kit has, lives in kit and is deleted from the apps. Anything Effect ships is used, not rewritten.
- **Kit is framework agnostic.** It names no framework, host or deployment, prescribes no way to wire or run an app, and ships no endpoint, route, handler or wire protocol.
- **Design every API from the call site.** If a caller needs a wrapper, an option every caller repeats, or an explanation, the API is wrong.
- **Lint is T3's.** Non-browser workspaces extend `@avoid.quest/config/tsconfig/effect-strict.json`; browser workspaces turn off only `globalDate`, `globalConsole`, `globalRandom`, `globalTimers` and `globalFetch` (T3 `apps/web/tsconfig.json`). Lower no other rule. Suppress a diagnostic only where T3 does the same, with a reason.
- **Report numbers, not "migrated".** A PR shows the measured Effect table before and after, the wrappers left, and the line-count change.

<repo_scope> Applies repo-wide. Optimize for coding-agent work in this repository. Keep runtime prompts, app prompts, chat prompts, and product-behavior prompts unchanged unless the user explicitly asks. </repo_scope>

<default_follow_through_policy>

- Inspect the affected workspace(s) first, then implement, validate, and report.
- Persist until the task is finished end-to-end within the current turn unless blocked by missing credentials, an unavailable external service, or an explicit user stop.
- Prefer making the change over describing the change. Do not stop at analysis when the repo can be updated directly. </default_follow_through_policy>

<missing_context_gating>

- Do not guess app/package ownership, env vars, Cloudflare bindings, deployment state, or secret values.
- If a risky detail cannot be inferred locally, ask a short focused question. Otherwise state the assumption and proceed.
- Do not invent behavior changes outside the requested scope. </missing_context_gating>

<terminal_tool_hygiene>

- Work from the repo root. Use Bun workspace commands; prefer `bun run --filter <workspace> ...` for scoped work and repo scripts for cross-workspace tasks.
- Prefer fast repository search before editing.
- Read generated files only for reference; edit the source of truth instead.
- Avoid long-running watchers (`bun run dev`) unless they are required for regeneration or the user asked for them.
- Never run deploy/publish commands (`cf-deploy`, `cf-upload`) unless the user explicitly asks. </terminal_tool_hygiene>

<repo_invariants>

- This is a Bun workspace + Turborepo monorepo. Preserve workspace boundaries and shared-package imports; prefer shared code in `packages/*` over cross-app duplication.
- Treat these as generated and do not hand-edit them:
  - `apps/*/src/routeTree.gen.ts`
  - `apps/*/cloudflare-env.d.ts`
- TanStack Start route trees are generated from file-based routes. Change route source files, then regenerate `routeTree.gen.ts` through the normal tooling instead of editing it manually.
- React Compiler is enabled in the Vite/TanStack React apps. Do not add `useMemo`, `useCallback`, or `memo` by reflex; only do it for an existing local pattern or a measured hot path.
- Security-sensitive server paths must fail closed. Preserve existing auth, session, rate-limit, origin/URL validation, secret checks, and admin gating behavior unless the task explicitly changes them. </repo_invariants>

<radio_changelog> Commit messages touching `apps/radio` are user-facing: the in-app "What's new" list is built from git history at build time (`apps/radio/git-changelog.ts`). Every `feat` commit is listed by its subject, minus the type prefix and `(#123)`; a squash merge uses the PR title as that subject.

- Write `feat` commit subjects and radio PR titles as short sentences a listener understands.
- In the commit message body, add `Changelog: <user-facing text>` to reword an entry or to list a user-visible `fix`, and `Changelog: skip` on internal `feat` commits (schemas, compilers, refactors). In a squash merge, only `Changelog:` lines above the list of squashed commits apply to the PR's entry. </radio_changelog>

<validation_contract>

- Before claiming completion, run the narrowest command set that proves the change.
- Docs-only changes: verify paths/commands manually; no repo-wide build is required.
- Default for code/config changes from the repo root:
  - `bun run check`
  - `bun run typecheck`
- Then run touched-workspace validation when relevant:
  - frontend app change: `bun run --filter <workspace> build`
  - package or app with tests: `bun run --filter <workspace> test`
  - Cloudflare binding/type changes: `bun run --filter <workspace> cf-typegen`
- If you skip validation, say exactly what was skipped and why. </validation_contract>

<final_response_contract>

- Be concise.
- Include: what changed, validation run, anything not verified, and any remaining assumption or blocker.
- Reference files and commands precisely. Do not claim success without naming the checks that passed. </final_response_contract>
