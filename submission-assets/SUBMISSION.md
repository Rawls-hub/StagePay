# StagePay — Stellar Hacks: Full Orbit submission package

Status: prepared, not submitted. Do not submit until the owner approves.

## Hackathon facts (checked December 29, 2026)

- Event: Stellar Hacks: Full Orbit (Stellar Development Foundation, on DoraHacks).
- Page: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail
- Rules: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules
- Submission deadline: December 29, 2026 at 20:00 UTC (9:00 PM West Africa Time).
- Prize pool: $10,000 in XLM for the top ten projects.
- Judging: Working product 30, Innovation 25, Market fit 25, Code quality 20.
- Only work done during the submission period (December 14–29, 2026) is scored.
- Eligibility: age 18+, not in a sanctioned country or on a restricted list,
  not an SDF or Hackathon team member or judge.

## Submission requirements and status

| Requirement | Status | Notes |
| --- | --- | --- |
| Public open-source repository | Present, needs update | https://github.com/Rawls-hub/StagePay is public. The latest local commit (`f9e87db`) is pushed, but all new work is uncommitted and not on GitHub. The owner must approve commit and push. |
| Clear README: what it does, who it is for, how to run | Complete locally | README has purpose, target users, "How to run", environment variables, test commands, contract ID, and verified Testnet transactions. The updated README is not yet pushed. No LICENSE file is present; the rules let the team pick a license. |
| Runs on Stellar (contract ID or transaction hashes) | Verified on Testnet | Contract ID and seven Agreement #3 transaction hashes are listed below and in README. |
| Clear run instructions / live link | Complete locally | README "How to run": copy `frontend/.env.example` to `frontend/.env.local`, `cd frontend && npm install`, `npm run dev`, open `http://localhost:3000`. No hosted live link exists. |
| Demo video (optional) | Present as a local file | `submission-assets/video/StagePay-demo.mp4` (20 s, 1920×1080, H.264 + AAC). It shows the UI with Agreement #2 read-only data; it does not show wallet signatures or transaction confirmations. It is not hosted online. |
| Honest scope statement | Complete | README lists implemented and non-implemented items. |

## Ready-to-paste BUIDL text

**Project name:** StagePay

**Tagline:** Milestone-based escrow for freelancers and clients on Stellar.

**Repository:** https://github.com/Rawls-hub/StagePay

**Description:**

StagePay is a freelance milestone escrow platform built on Stellar. A client
and a freelancer agree on deliverables, amounts, and deadlines up front. The
client funds escrow, and payment is released as each milestone is approved.
The contract handles acceptance, funding, milestone submission, revision
requests (up to 3), approval and release, auto-release after a 3-day review
period, refunds after a missed deadline, mutual cancellation, and disputes
resolved by a resolver. Every agreement shows live escrow accounting.

The frontend is a Next.js app with a Freighter wallet on Stellar Testnet. The
Soroban contract is written in Rust. Scope changes and mutual dispute
resolution exist in the contract but are not yet in the frontend UI. The
overview dashboard uses clearly labeled sample data, not live contract data.

The core lifecycle was verified on Stellar Testnet with Agreement #3
(2 milestones of 0.5 XLM each): create, accept, fund, submit Milestone 1,
request a revision, resubmit, approve, and release 0.5 XLM. The remaining
0.5 XLM stays in escrow for Milestone 2.

**Network:** Stellar Testnet only.

**Contract ID:**
`CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`

**How to run:** see the "How to run" section of the README. Short form:

```sh
cp frontend/.env.example frontend/.env.local
cd frontend && npm install
npm run dev
```

Open `http://localhost:3000`. No secrets or API keys are needed. A Freighter
wallet on Stellar Testnet is needed only to sign transactions.

**Demo video (optional):** local file
`submission-assets/video/StagePay-demo.mp4`.

**Screenshots:** `submission-assets/screenshots-final/01`–`05`.

**What is finished:** create, accept, fund, submit, request revision,
resubmit, approve and release, claim auto-release, refund expired milestone,
cancel request/withdraw/approve, open dispute, resolver resolve, live escrow
accounting, transaction status and hash per action, pending-transaction
recovery for agreement creation.

**What is not finished:** scope change UI and mutual dispute resolution UI
are contract-only; local transaction history is not stored; overview
dashboard figures are sample data; Testnet only; auto-release, refund,
cancellation, and dispute flows were not run with real Testnet transactions.

## Verified on Stellar Testnet (Agreement #3)

Contract: `CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`
RPC: `https://soroban-testnet.stellar.org`
Network passphrase: `Test SDF Network ; September 2015`

Agreement #3: 2 milestones of 0.5 XLM each, total 1 XLM. Client account
`GCDF77IVVCLJYOABKHYA7OXQVSGSB46MV2QX4AGNV2LQZIB6L3Z6I33R`, Freelancer account
`GCHEIMGWHEE5F47F6NWTVBIYT5R5LU35KTRDRLEAHAKGHXV62S6MBSH2`, Resolver account
`GA6PHNBPUR677A3CDBZJ6PJ6X5Z5RNPY544AKRGGPOX4NRLGJQBQMFIJ`.

| Step | Caller | Transaction hash | Status | Ledger | Time (UTC) |
| --- | --- | --- | --- | --- | --- |
| Create agreement | Client | `e4d0abac3b23689022feda27720cd42e25c37df09fb6e078aad5f1f3544ea7ea` | SUCCESS | 6502197 | 2026-12-29 08:57:26 |
| Accept agreement | Freelancer | `e6e54ca2841ed10318fb6d8594157738c336ae316ba36bce0458880b45a8e2b5` | SUCCESS | 6502278 | 2026-12-29 09:04:11 |
| Fund 1 XLM | Client | `aca5611f04da545caf7a1a502f3ef7c3be0e063302fd17ec86672162e1373a32` | SUCCESS | 6502331 | 2026-12-29 09:08:36 |
| Submit Milestone 1 | Freelancer | `38efd47e437838717d34b0703f835a1cb6d3983bbf41503de4258b3a5e300703` | SUCCESS | 6502377 | 2026-12-29 09:12:26 |
| Request revision | Client | `3f212599f724d86605b65a4bb11d352002db85e7fa404100f7269435f1c61874` | SUCCESS | 6502414 | 2026-12-29 09:15:31 |
| Resubmit Milestone 1 | Freelancer | `9a225a2acd5002ba87b05b8dc1be23847d2f9f2eea731ed5e695147b6802c432` | SUCCESS | 6502465 | 2026-12-29 09:19:46 |
| Approve Milestone 1 (release 0.5 XLM) | Client | `281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f` | SUCCESS | 6502479 | 2026-12-29 09:20:56 |

Final contract state read after the release:

- Agreement #3 status: `Active`.
- Milestone 1 status: `Released`, revision count `1`.
- Milestone 2 status: `Pending`, amount `0.5 XLM`.
- `total_deposited = 10000000` stroops (1 XLM).
- `released_total = 5000000` stroops (0.5 XLM).
- Escrow balance `5000000` stroops (0.5 XLM); outstanding obligations
  `5000000` stroops; refunded `0`.
- Release transfer event: contract → Freelancer, amount `5000000` stroops,
  in transaction `281c8db0…3fd2f`.

## Check results (December 29, 2026)

- Frontend tests: 41 files, 736 tests passed (`npx vitest run`).
- TypeScript: `npx tsc --noEmit` exited 0.
- Production build: `npm run build` exited 0.
- Contract source files were not modified. Contract unit tests were not rerun.
- Video: 20.0 s, 1920×1080, 30 fps, H.264 + AAC; poster is a valid 1920×1080
  JPEG. Frames match the plan in `video/brag-plan.md`.
- Screenshots: 5 final PNG files at 1920×1080, genuine UI captures with
  Agreement #2 (read-only) data.
- No secrets were found in the repository. `frontend/.env.local` is ignored by
  Git; `.env.example` contains only public Testnet values.

## Remaining owner actions

1. Approve commit and push of all local changes to
   https://github.com/Rawls-hub/StagePay (branch `main`). The public repo
   currently lacks the new features, README updates, and submission assets.
2. Optional: add a LICENSE file.
3. Optional: host the demo video online and add the link to the submission.
4. Register or log in on DoraHacks, open the Stellar Hacks: Full Orbit page,
   click "Submit Build", and fill the BUIDL form with the text above and the
   GitHub repository link before December 29, 2026 at 20:00 UTC.
5. Confirm eligibility and, if asked later, complete winner verification.
