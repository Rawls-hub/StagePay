# StagePay demo video plan (v2 — Agreement #3 verified lifecycle)

Status: produced. Final video is in this folder.

## Video metadata

- Product: StagePay
- Purpose: milestone escrow for freelancers and clients on Stellar Testnet
- Network shown: Stellar Testnet
- Format: landscape, 1920x1080, 30 fps, 88.2 seconds
- Container/codec: MP4, H.264 (High), yuv420p
- Audio: voiceover (Bella) + subtle instrumental music, ducked under the voice
- Output: `StagePay-demo.mp4`
- Poster: `StagePay-demo-poster.jpg` (frame at 0.5 s, opening title card)
- Previous 20-second Agreement #2 video is replaced by this version.

## What is real in this video

- All app screens were captured from the running StagePay frontend
  (`http://127.0.0.1:63731`) on December 29, 2026. Agreement #3 was imported by
  ID through the real Import form before capture.
- Agreement #3 data shown is read live from the deployed Testnet contract:
  Completed; Client `GCDF77...I33R`; Freelancer `GCHEIM...BSH2`; Resolver
  `GA6PHN...MFIJ`; total 1 XLM; deposited 1 XLM; released 1.0 XLM; Milestone 1
  Released with 1 revision; Milestone 2 Released; escrow accounting 0 XLM escrow
  balance, 1.0 XLM released total, 0 XLM outstanding obligations.
- Stellar Expert screens are genuine captures of:
  - release transaction `281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f`
    (Successful, ledger 6502479, `approve_milestone(3, 0)`), and
  - release transaction `337d70505a2887120637ccefb4b7401d8d20b3a96c2cc09ce953acab8b0e6897`
    (Successful, ledger 6505033, `approve_milestone(3, 1)`), and
  - contract `CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`
    (0.5 XLM balance and full Agreement #3 call history).
- The evidence table lists the seven Agreement #3 transaction hashes verified
  earlier via Soroban RPC and Horizon. All statuses are `SUCCESS`.
- The four overview cards in the opening app screen are clearly labelled sample
  data by the app itself.
- No wallet was connected. No transaction was signed or sent for this video.
  The video states: "Read-only walkthrough of real Stellar Testnet data. No new
  transactions were sent for this video."

## Voiceover script

"Freelance work often starts with trust, and ends with a payment dispute.
StagePay puts the money in escrow on Stellar, and releases it milestone by
milestone.

This is the working app. The agreement workspace reads live data from a
Soroban contract on Stellar Testnet. This is Agreement number three, created by
the client and accepted by the freelancer.

The client funded one XLM: two milestones of half an XLM each. Milestone one
went through a revision loop. The freelancer submitted a work hash, the client
requested one revision, and the freelancer resubmitted with a new hash.

When the client approved, the contract released exactly zero point five XLM to
the freelancer. On Stellar Expert, the release transaction is successful, in
ledger six five zero two four seven nine, calling approve milestone on the
contract.

After release, Milestone one is Released with one revision. Milestone two is
still Pending. Accounting shows zero point five XLM released, and zero point
five XLM still in escrow. The contract page confirms the same balance.

You can check it yourself. Clone the repository, follow the README, and import
agreement ID three. Reading needs no wallet. Freighter on Testnet signs each
action. All seven transaction hashes are in the README.

StagePay. Milestone escrow with clear revision, refund, and dispute rules,
enforced on Stellar."

Audio notes: generated voiceover was 94.2 s; speed adjusted to 1.07x with
FFmpeg `atempo` for an 88.0 s narration. Music was generated at 92 s and mixed
at low level with sidechain ducking under the voice and fade in/out.

## Storyboard and timing

| # | Time | Scene | Visual | Caption |
| --- | --- | --- | --- | --- |
| 1 | 0.0–9.8 | Opening | Title card | StagePay, tagline, Stellar Testnet, Agreement #3 summary line |
| 2 | 9.8–21.6 | Working app | Genuine Agreement #3 workspace | Read live from Soroban contract; parties, 1 XLM deposited, 1.0 XLM released, 0 XLM in escrow, Completed |
| 3a | 21.6–29.0 | Milestone 1 revision | Genuine Milestone 1 and 2 cards | Submitted → revision requested → resubmitted; hashes; Milestone 2 Pending |
| 3b | 29.0–36.3 | Contract history | Stellar Expert contract page | Every lifecycle step is a real Testnet transaction |
| 4 | 36.3–52.0 | Release proof | Stellar Expert release transaction | `approve_milestone(3, 0)` Successful, ledger 6502479, 0.5 XLM released |
| 5a | 52.0–59.0 | Contract balance | Stellar Expert contract page | Contract balance 0 XLM remaining |
| 5b | 59.0–67.5 | Accounting | Genuine accounting and milestone cards | 1.0 XLM released, 0 XLM still in escrow |
| 6a | 67.5–72.5 | Run locally | Genuine Create agreement screen | Clone repo, follow README; env copy, install, run commands |
| 6b | 72.5–77.0 | Import ID 3 | Genuine workspace with Import hint | Import agreement ID 3; no wallet to read; Freighter signs |
| 6c | 77.0–81.3 | Evidence table | Seven verified transaction hashes | Read-only walkthrough; no new transactions sent |
| 7 | 81.3–88.2 | Closing | Title card | Rules enforced on Stellar; GitHub repo; contract ID |

## Production notes

- Built with a deterministic HTML/CSS timeline (`work/video-v2.html`), rendered
  frame by frame in headless Chrome (`work/render-v2.mjs`), encoded with FFmpeg.
- App and explorer capture scripts: `work/capture-v2.mjs` and
  `work/capture-explorer.mjs`.
- Source images are in `work/`: `v2-overview.png`, `v2-create.png`,
  `v2-workspace.png`, `v2-accounting.png`, `v2-milestones.png`,
  `ui-stellar-expert-tx.png`, `ui-stellar-expert-contract.png`.
- Audio: `work/voiceover-v2.mp3` and `work/music-v2.mp3`.
- Final screenshots are in `submission-assets/screenshots-final/`.
- No StagePay source file was modified to make the video. No wallet was
  connected. No transaction was signed or submitted.

## Verification

- Duration, resolution, frame rate, codecs, audio levels and poster were
  checked with FFprobe and frame inspection after encoding.
- Decode check: `ffmpeg -v error -i StagePay-demo.mp4 -f null -`.
- Stills were inspected before the full render for text readability and
  accuracy.

## Output files

- `StagePay/submission-assets/video/StagePay-demo.mp4`
- `StagePay/submission-assets/video/StagePay-demo-poster.jpg`
- `StagePay/submission-assets/video/brag-plan.md`
- `StagePay/submission-assets/video/share-copy.txt`
- Sources and scripts: `StagePay/submission-assets/video/work/`
