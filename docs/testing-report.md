# StagePay — Testing Report

Date: December 29, 2026
Environment: Windows, Git Bash, Node v26.13.1, npm 11.20.0, Cargo 1.100.1,
Chrome (headless) for captures, FFmpeg 6.1.1 for video.

## Summary

| Check | Command | Result |
| --- | --- | --- |
| Frontend unit/component tests | `cd frontend && npx vitest run` | 41 test files, 736 tests passed; exit 0 |
| TypeScript | `cd frontend && npx tsc --noEmit` | exit 0 |
| Production build | `cd frontend && npm run build` | exit 0 |
| Contract unit tests | `cd contracts && cargo test` | 145 tests passed, 0 failed; exit 0 |
| Contract build | not rerun (contract source unchanged) | previous `stellar contract build` verified |
| Video decode check | `ffmpeg -v error -i submission-assets/video/StagePay-demo.mp4 -f null -` | clean; exit 0 |

No test was skipped, weakened, or removed to make a check pass.

## Frontend tests

- Runner: Vitest 3.2.7 with jsdom and Testing Library.
- Files cover: agreement detail and workspace, create agreement, milestone
  actions, cancel actions, dispute resolution, all lifecycle hooks and
  services, wallet connection and network checks, transaction submission and
  error mapping, agreement discovery and sync, storage, pending recovery,
  formatting, XLM/stroop conversion, and shared workspace regressions.
- Baseline before the Phase 2 UI change: 41 files, 736 tests passed.
- After the Phase 2 UI change (honest copy, product sections, judge hint,
  Refresh button): same suite, 41 files, 736 tests passed. Affected component
  tests (agreement-detail, agreement-workspace, shared-workspace regression)
  were also run directly: 3 files, 40 tests passed.

### What tests do not cover

- No end-to-end browser test suite (Playwright/Cypress) is included.
- No test signs real Testnet transactions; signing is mocked in unit tests
  except for the manual Agreement #3 run.
- Visual layout is checked by screenshot review, not automated visual tests.

## Contract tests

- Command: `cd contracts && cargo test`.
- Result: 145 passed; 0 failed; 0 ignored.
- Coverage areas (by test name and code review): creation validation, party
  separation, authorization for every guarded function, wrong-actor matrix,
  acceptance, funding (partial, over-funding, zero), milestone submission and
  deadline boundaries, revision limit and window, approval and release,
  auto-release timing, expired refunds, cancellation paths, scope-change
  propose/approve/fund/reject including stale proposals and insolvency checks,
  dispute open/resolve/mutual resolution and split validation, accounting
  invariants, TTL renewal, constructor network and token checks, and terminal
  state locks.
- Contract source files were not modified during this work. The deployed
  contract remains `CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`.

## Verified Stellar Testnet run (Agreement #3)

Verified earlier on December 29, 2026 with Soroban RPC `getTransaction`, RPC
events, and Horizon operations/events. All nine transactions are `SUCCESS`:

| Step | Transaction hash | Ledger |
| --- | --- | --- |
| Create | `e4d0abac3b23689022feda27720cd42e25c37df09fb6e078aad5f1f3544ea7ea` | 6502197 |
| Accept | `e6e54ca2841ed10318fb6d8594157738c336ae316ba36bce0458880b45a8e2b5` | 6502278 |
| Fund 1 XLM | `aca5611f04da545caf7a1a502f3ef7c3be0e063302fd17ec86672162e1373a32` | 6502331 |
| Submit Milestone 1 | `38efd47e437838717d34b0703f835a1cb6d3983bbf41503de4258b3a5e300703` | 6502377 |
| Request revision | `3f212599f724d86605b65a4bb11d352002db85e7fa404100f7269435f1c61874` | 6502414 |
| Resubmit Milestone 1 | `9a225a2acd5002ba87b05b8dc1be23847d2f9f2eea731ed5e695147b6802c432` | 6502465 |
| Approve and release 0.5 XLM (Milestone 1) | `281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f` | 6502479 |
| Submit Milestone 2 | `c91de1e9998f4d587d9c599d79ecb962f658bef69008049fc756124e1228d587` | 6504999 |
| Approve and release 0.5 XLM (Milestone 2) | `337d70505a2887120637ccefb4b7401d8d20b3a96c2cc09ce953acab8b0e6897` | 6505033 |

Final state (read after both releases): Agreement #3 Completed; Milestone 1
Released with revision_count 1; Milestone 2 Released with revision_count 0;
total_amount 10,000,000 stroops; total_deposited 10,000,000;
released_total 10,000,000; refunded_total 0; escrow_balance 0;
outstanding_obligations 0; contract XLM balance 0. Duplicate resubmission
simulation after release returned contract error #2 (`InvalidState`).

Not run with real Testnet transactions: auto-release, refund expired
milestone, cancellation, dispute open/resolve, scope changes.

## UI and judge-experience checks (Phase 2)

Changes made:

- Removed misleading "design system preview" and "Sample workspace. No wallet
  or contract data is connected" wording from the shell and overview.
- Kept the four sample overview cards, now clearly labelled as sample data,
  and stated that the workspace and create sections use live contract data.
- Renamed leftover design-preview sections: "Empty state" became "How it
  works" (four lifecycle steps), and "Settings / Status styles" became
  "Reference / Milestone status styles". Navigation labels updated to match.
- Added a judge hint in the Agreement workspace: import ID 3 to view the
  verified Agreement #3. Placeholder changed from `e.g. 7` to `e.g. 3`.
- Added a Refresh button to the agreement detail header.

Verification: TypeScript, tests, and production build pass. The running app
was opened in headless Chrome and Agreement #3 was imported through the real
Import form. Screenshots in `submission-assets/screenshots-final/` confirm the
new copy and live Agreement #3 data.

## Demo video verification

- File: `submission-assets/video/StagePay-demo.mp4`.
- Duration 88.2 s, 1920x1080, 30 fps, 2,646 frames, H.264 High yuv420p,
  AAC 48 kHz mono, faststart enabled, about 25 MB.
- Decode check: clean.
- Audio level: mean about -19.2 dB, max about -0.5 dB after +7 dB gain and
  limiter. Voiceover clear; music ducked with sidechain compression.
- Poster: `StagePay-demo-poster.jpg`, JPEG 1920x1080, frame at 0.5 s.
- Frames inspected at 0.5, 19, 24, 31, 47, 62, 79, 83 s and extracted again
  from the final MP4 at 47, 62, and 79 s. Captions are readable and match the
  shown screens.
- Content is genuine app data for Agreement #3 and genuine Stellar Expert
  pages. No transaction was signed or sent for the video; the video says so.

## Repository and secret checks

- `frontend/.env.local` is git-ignored and not committed. `.env.example`
  contains only public Testnet values.
- Secret scan of the repository found no private keys, seed phrases, or API
  secrets.
- Git status before commit: see the final status report from the assistant.
  Nothing has been committed or pushed without owner approval.

## Known gaps

- No independent security audit (see `docs/security-review.md`).
- No dependency audit (`npm audit`, `cargo audit`) was run.
- No hosted live link; no real-user or pilot testing.
- Contract-only scope changes and mutual dispute resolution have no UI.
