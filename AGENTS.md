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

<radio_sound> Radio has two sound engines for now. The new one is `createPlayer` of `@avoid.quest/media` (`apps/radio/src/lib/on-player/`), the old one is Radio's own (`src/lib/audio/manager/`, `src/lib/dj-deck.ts`).

- `isOnPlayer()` in `src/lib/on-player/switch.ts` decides alone. Safari and every browser on an iPhone or iPad have the new one since 24 December 2026, others the old one. `?engine=kit` and `?engine=radio` choose for a tab.
- Both read and save the same data. Add nothing to the old one: it goes once every browser has the new one. What another app would want, too, belongs in `@avoid.quest/media`.
- Playwright's WebKit is not Apple's Safari. Before you call something fixed there, run it in Apple's engine: a Mac, or an iPhone simulator on a GitHub `macos-26` runner. Headless Chrome needs an ordinary user agent, or it is taken for Safari.
- Before a push, build with `CI=true` and run `wrangler deploy --dry-run` in `apps/radio`: Cloudflare refuses some builds that pass here. The build's log has to say that it took the files of earlier releases along, or tabs that are open break. </radio_sound>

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
