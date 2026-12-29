# StagePay demo video plan (brag-slim manual workflow)

Status: produced. Final video is in this folder.

## Video metadata

- Product: StagePay
- Purpose: milestone-based escrow for freelancers and clients
- Network shown: Stellar Testnet
- Format: landscape, 1920×1080, 30fps, 20.0 seconds
- Container/codec: MP4, H.264 (High), yuv420p
- Audio: professional voiceover + subtle instrumental background music
- Tone: modern, polished, confident, professional
- Narration voice: Bella (professional American woman)
- Audio mix: voiceover at full level; music at 32% with sidechain ducking under the voice, plus a short fade-in and fade-out
- Output: `StagePay-demo.mp4`
- Poster: `StagePay-demo-poster.jpg` (frame 0 of the video)

## Narration script

"Freelance work deserves payment you can trust. Meet StagePay, a milestone-based escrow platform built on Stellar. Create agreements, define milestones. Track your agreements on-chain. Review real milestone details and status. StagePay. Building trust into freelance payments."

Timing:
- 0.00–2.80s: Freelance work deserves payment you can trust.
- 3.04–7.84s: Meet StagePay, a milestone-based escrow platform built on Stellar.
- 8.08–10.60s: Create agreements, define milestones.
- 10.80–12.68s: Track your agreements on-chain.
- 12.88–15.88s: Review real milestone details and status.
- 16.16–19.68s: StagePay. Building trust into freelance payments.

## Source material

- Genuine StagePay UI captured at 1920×1080 from the running local frontend:
  - `work/ui-overview.png`
  - `work/ui-create.png`
  - `work/ui-agreements.png`
  - `work/ui-milestone-zoom.png`
- Existing approved screenshots in `submission-assets/screenshots/` were used as references only. They were not modified.
- StagePay design tokens and components from the app (canvas #f4f1e8, ink #172033, sidebar #111a2b, emerald #1f6b52, display serif, sans UI font).

## Accuracy rules (held in the final video)

- Creating an agreement does not deposit or lock XLM. The caption states: "No XLM deposit or lock at creation."
- The updated frontend includes acceptance, funding, milestone submission and revision requests, client approval, auto-release, expired refunds, cancellation, dispute opening, resolver resolution, and always-visible accounting. The video shows the updated read-only workspace and accounting, but it does not show or invent transaction confirmations, wallet connection, or signatures.
- Dashboard figures are clearly labeled as illustrative sample data in both the app UI and the caption ("Illustrative sample data / Sample overview figures — not on-chain data").
- Agreement #2 is real read-only contract data on Stellar Testnet: Created, client GCDF77...I33R, freelancer GCHEIM...BSH2, resolver GA6PHN...MFIJ, total 1 XLM, deposited 0 XLM, released 0 XLM.
- Milestone 1 is real data: Pending, 1 XLM, deadline 30 Dec 2026, revisions 0, deliverable hash 9f86d08188...b0f00a08.
- No transaction confirmations, wallet connection, or signature are shown or invented.

## Storyboard and timing

Total: 20.0 seconds. Scene boundaries match the voiceover.

| # | Scene | Start | End | Duration | Visual |
|---|---|---|---|---|---|
| 1 | Opening | 0.0s | 3.0s | 3.0s | StagePay wordmark, tagline, Stellar Testnet |
| 2 | Dashboard overview | 3.0s | 7.4s | 4.4s | Real Overview UI with sample-data disclaimer |
| 3 | Create agreement | 7.4s | 10.8s | 3.4s | Real Create Agreement UI with wallet requirement |
| 4 | Agreement workspace | 10.8s | 13.0s | 2.2s | Real Agreement #2 workspace data and accounting card |
| 5 | Milestone details | 13.0s | 16.2s | 3.2s | Real Milestone 1 detail card with revision and hash fields |
| 6 | Closing | 16.2s | 20.0s | 3.8s | Wordmark, tagline, GitHub repository URL |

### Scene 1 — Opening (0.0–3.0s)

- StagePay wordmark, tagline "Milestone-based escrow for freelancers and clients.", and "Stellar Testnet".
- Slow, soft push-in. Frame 0 is fully settled and used as the poster.

### Scene 2 — Dashboard overview (3.0–7.4s)

- Genuine Overview UI with the "Illustrative sample data" badge and "Preview only" card visible.
- Caption: "Dashboard / Illustrative sample data / Sample overview figures — not on-chain data."
- Soft zoom-in and crossfade.

### Scene 3 — Create agreement (7.4–10.8s)

- Genuine Create Agreement form with fields and the "Wallet required" notice.
- Caption: "Create agreement / Freighter wallet required / No XLM deposit or lock at creation."
- The disabled Create agreement button is not clicked. No submission or signature.

### Scene 4 — Agreement workspace (10.8–13.0s)

- Updated genuine workspace showing the imported Agreement #2 with parties, 1 XLM total, 0 deposited/released, and the live escrow accounting card.
- Caption: "Agreement workspace / Agreement #2 / Live read-only data and escrow accounting on Stellar Testnet."

### Scene 5 — Milestone details (13.0–16.2s)

- Updated genuine Milestone 1 detail card: Pending, 1 XLM, deadline 30 Dec 2026, revisions 0, submission and feedback hash fields, deliverable hash.
- Caption: "Milestone details / Milestone 1 — Pending / 1 XLM · deadline 30 Dec 2026 · revisions and hashes on-chain."

### Scene 6 — Closing (16.2–20.0s)

- StagePay wordmark, "Building trust into freelance payments.", GitHub pill "github.com/Rawls-hub/StagePay", and "Milestone-based escrow on Stellar Testnet".
- Gentle entrance and fade out.

## Production notes

- Built manually with the brag-slim single-file instructions.
- Frames rendered in headless Chrome from a deterministic HTML/CSS timeline, using the real UI captures.
- Encoded with FFmpeg at 30fps, 1920×1080, H.264, yuv420p, AAC 48kHz mono.
- Voiceover: generated with the Freebuff sound tool (Bella).
- Music: generated with the Freebuff sound tool (subtle modern instrumental).
- No additional software was installed.
- Existing screenshots were not modified.
- No StagePay source files were changed.
- No wallet was connected. No transaction was signed or submitted.

## Verification

- Duration: 20.000s.
- Resolution: 1920×1080.
- Frame rate: 30fps.
- Frame count: 600.
- Video codec: H.264 High, yuv420p.
- Audio: AAC, 48kHz, mono, 20.0s; mean -20.5 dB, max -1.7 dB.
- Music is audible in the narration gaps (pause at 10.6s: about -37 dB mean) and ducks under the voice.
- Decode check: passed.
- Poster: valid JPEG, 1920×1080.

## Output files

- `StagePay/submission-assets/video/StagePay-demo.mp4`
- `StagePay/submission-assets/video/StagePay-demo-poster.jpg`
- `StagePay/submission-assets/video/brag-plan.md`
- `StagePay/submission-assets/video/share-copy.txt`
- Intermediates and scripts: `StagePay/submission-assets/video/work/`
