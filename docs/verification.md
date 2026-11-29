# Standalone export verification — 0.1.0

Verified on 2026-11-30 (UTC+08) for DeepSeek Harness **0.2.2-rc.5 Web on Windows**, Node **24.18.0**, pnpm **12.18.0**.

## Source and build

- Host/client implementation is exported without product-code changes from the independently tested session-scoped Inbox candidate. The new repository starts with a fresh root commit; no predecessor repository history is imported.
- Public packaging adds MIT, usage/compatibility documentation and the privacy hook; package identity stays `@vellens/decision-inbox`. Dependency specifications and the original package-resolution lock document are unchanged; pnpm adds a separate document recording the pinned package-manager bootstrap metadata. Public locale descriptions replace obsolete spike labels.
- Host test fixtures use synthetic workspace paths, the reserved localhost hostname and generated invalid Windows path classes. Runtime behavior is unchanged.
- Fresh staged checkout, fresh local node_modules, frozen lockfile installation with lifecycle scripts disabled, client build, TypeScript check and A2UI host compile check passed. No existing project dependency directory was reused as a symlink.
- Rebuilt client SHA-256: `f218cfccfc8f1461693449c2c6f542ed5f93da4849b13a5eb71195ac79d87a71`. It is byte-identical to the accepted client bundle. Generated client.js is intentionally excluded from Git; build it before local installation.
- All **31 host tests passed**, including workspace/session filtering, owner route validation, structured tools and repository-relative path rejection.

## Actual DSH Web smoke test

The installed runtime's normal profile and bundle loader started an independent empty temporary profile with loopback-only binding, isolated storage/session persistence, no accounts or credentials and a model adapter that rejects calls. Playwright drove the actual native Web frontend; network access outside the test loopback origin was blocked.

- Both recorded synthetic sessions appeared as real sidebar rows in one synthetic workspace.
- A showed only its 13 cards, B only its 2; A → B → A and full reload preserved session membership.
- Explicit sibling navigation displayed the other session label, selected result, separate delivery/execution states, own recorded evidence and a separately labeled parent reference.
- Read-only sibling detail had no decision mutation controls. Browser navigation made no non-GET Decision Inbox requests.
- Back restored expanded evidence, relationship focus and scroll position **887 → 887 px**.
- Exact rebuilt client was observed in the host's served plugin response before testing and after reload. Zero model calls and zero page errors.
- Real screenshots were retained privately with synthetic data only. No screenshot or session payload is committed here.
- The test process exited; its loopback port no longer listened. The active user Web plugin/profile and Desktop setup were not replaced or restarted.

An initial synthetic fixture accidentally left its navigation source card pending, which currently exposes relation text rather than the decided-card link control. The fixture was corrected through its normal local DecisionService and the complete smoke flow then passed; this was not a product source modification. The earlier incomplete observation is not counted as a pass.

## Privacy and limits

Full indexed snapshot and the actual pre-commit hook passed. All six existing privacy-gate regression groups passed, including real-commit/alternate-index checks. The scanner's slash-path boundary was narrowed to avoid mistaking base64 integrity bytes for a machine path; genuine machine-path rejection remains covered. Filenames, text/SVG content, ignores, generated/binary exclusions and root commit metadata receive separate release review.

This is a bounded local Web integration check, not a claim that every state was exercised in a real user's profile. Real model delivery/execution, irreversible user decisions, other host versions/platforms and Marketplace distribution were not tested or published. The plugin does not grant execution, push, merge or release authority.
