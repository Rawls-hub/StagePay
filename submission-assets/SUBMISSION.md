# StagePay — Stellar Hacks: Full Orbit submission package

Status: updated locally for owner review. The latest improvements are not yet
committed or pushed. Do not submit until the owner approves.

## Hackathon facts (checked December 29, 2026)

- Event: Stellar Hacks: Full Orbit (Stellar Development Foundation, on DoraHacks).
- Page: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail
- Rules: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules
- Submission deadline: December 29, 2026 at 20:00 UTC (9:00 PM West Africa Time).
  The DoraHacks countdown is the official clock. Late submissions are rejected.
- Prize pool: $10,000 in XLM for the top ten projects ($3,000 / $2,000 / $1,250 /
  $1,000 / $750 / $400 each for 6th–10th).
- Judging: Working product 30, Innovation 25, Market fit 25, Code quality 20.
- Only work done during the submission period (December 14–29, 2026) is scored.
- Eligibility: age 18+, not in a sanctioned or restricted location, not an SDF
  or hackathon team member or judge.
- Required: public open-source repo with a clear README, something that runs on
  Stellar Testnet or Mainnet with contract IDs or transaction hashes, and clear
  run instructions. Demo video is optional. Entrants keep their project and
  choose the licence.

## Submission requirements and status

| Requirement | Status | Notes |
| --- | --- | --- |
| Public open-source repository | Present, needs latest push | https://github.com/Rawls-hub/StagePay is public. Published commit: `80520dfb973c388381b50e9dad662d698eba0e9e`. New local improvements (UI wording, docs, demo, screenshots, LICENSE) are uncommitted and need owner approval to push. MIT LICENSE added. |
| Clear README: what it does, who it is for, how to run | Complete locally | README has purpose, Start here links, architecture, "How to run", environment variables, test commands, contract ID, verified transactions, demo links, and honest limitations. |
| Something that runs on Stellar | Verified on Testnet | Contract ID and seven Agreement #3 transaction hashes are listed below, in the README, and in the video. |
| Clear run instructions / live link | Complete locally | README "How to run": copy `frontend/.env.example` to `frontend/.env.local`, `cd frontend && npm install`, `npm run dev`, open `http://localhost:3000`. Judges can import Agreement ID 3. No hosted live link exists. |
| Demo video (optional) | Present as a local file | `submission-assets/video/StagePay-demo.mp4`: 88 seconds, 1920x1080, 30 fps, H.264 + AAC. Genuine app screens with Agreement #3 live data and genuine Stellar Expert release transaction and contract pages. Read-only walkthrough; no new transactions were sent for the video. Not hosted online. |
| Honest scope statement | Complete | README, SUBMISSION.md, and docs list implemented, contract-only, and missing items. |

## Ready-to-paste BUIDL text

**Project name:** StagePay

**Tagline:** Milestone escrow for freelancers and clients on Stellar.

**Repository:** https://github.com/Rawls-hub/StagePay

**Short description:**

StagePay is a working milestone escrow app on Stellar Testnet. A client and a
freelancer agree on milestones, amounts, and deadlines. The client locks XLM in
a Soroban contract, and payment is released only through defined rules:
approval, up to three revisions, a 3-day review period with a permissionless
auto-release fallback, deadline refunds, mutual cancellation, and resolver
disputes. Agreement #3 completed a full real Testnet lifecycle with one
revision, an exact 0.5 XLM release for Milestone 1, and an exact 0.5 XLM release for Milestone 2; Agreement #3 is Completed with 0 XLM remaining in escrow.

**Full project description:**

*Problem.* Freelancers risk late or missing payment, especially on cross-border
project work. Clients risk paying for incomplete work. Traditional marketplaces
solve part of this by holding funds, but they charge fees (Upwork freelancers
pay 0–15%, Fiverr sellers 20%, Escrow.com Standard 2.6% up to $5,000 with a $50
minimum) and disputes are decided inside a private process. Surveys show the
pain: Fairwork's 2025 cloudwork report found 31.2% of respondents experienced
non-payment and 38% late payment; only 15% of freelancers in Remote's 2025
survey said they are always paid on time.

*Solution.* StagePay is an open-source Next.js app and a Soroban contract on
Stellar Testnet. It holds native XLM through the official XLM Stellar Asset
Contract. The contract enforces the full payment lifecycle:

- Client creates an agreement with 1–20 milestones; freelancer accepts; client
  funds escrow (partial funding is allowed until the total is reached).
- Freelancer submits a 32-byte work hash before the deadline. Client approves
  and releases payment, or requests a revision (up to 3, feedback hash stored,
  at least 7 days added to the deadline if needed).
- If the client does not act within 3 days, anyone can claim auto-release, which
  always pays the stored freelancer.
- If a milestone passes its deadline unsubmitted, anyone can refund it to the
  stored client.
- Either party can open a dispute before the review deadline. The agreed
  resolver chooses Release, Refund, or Split with exact amounts. A mutual
  two-party fallback exists in the contract.
- Cancellation works before funding, and mutually in Active when all milestones
  are Pending and no dispute is open.
- Scope changes (editing amounts, deadlines, deliverable hashes, or adding
  milestones) require both parties and exact gap funding or refund. This exists
  in the contract with tests; the frontend UI is not built yet.

*Innovation.* Escrow is a known idea; StagePay's twist is a non-custodial,
admin-free contract with explicit revision caps, a bounded review window with a
permissionless fallback, deadline refunds, and an on-chain scope-change approval
process, all on Stellar's low-fee settlement rail. The fund flow and rules are
public and independently verifiable.

*Stellar integration.* Rust Soroban contract (SDK v30) compiled to WebAssembly,
deployed on Stellar Testnet. Transfers use the official native XLM SAC
(`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`). The constructor
rejects any other network ID or token. Frontend signing uses the Freighter
wallet; keys never leave Freighter.

*Verified run.* Agreement #3 (two milestones of 0.5 XLM, total 1 XLM): create,
accept, fund 1 XLM, submit Milestone 1, request one revision, resubmit with a
new hash, approve and release 0.5 XLM. All seven transactions are `SUCCESS` on
Stellar Testnet. Final state: agreement Completed; Milestone 1 Released with 1 revision;
Milestone 2 Released; 1.0 XLM released in total; 0 XLM remains in escrow;
contract balance 0 XLM (confirmed on Stellar Expert).

*Market (hypothesis, not yet validated).* Primary users: independent
freelancers and small agencies doing milestone-based digital work across
borders, where platform fees matter and payment terms can be written in code.
Secondary: small clients, Stellar ecosystem projects paying contributors, and
resolvers. Initial focus hypothesis: English-speaking freelancers and small
agencies in West Africa and similar emerging markets serving US/UK/EU clients.
Revenue could come from a small optional fee, an agency plan, or a resolver
market fee; none is implemented or tested. See
`docs/innovation-and-market.md` for the full comparison, barriers, interview
questions, and source list. No user interviews or traction exist yet.

*What is finished in the frontend:* wallet connection and network check;
agreement creation; discovery by sync and ID import; live agreement details and
accounting; accept; fund (including partial); submit/resubmit; request
revision; approve and release; claim auto-release; refund expired milestone;
cancel (direct, request, withdraw, approve); open dispute; resolver resolve;
transaction pending/failed/confirmed states with hash; pending-creation
recovery; refresh button.

*What is not finished:* scope-change UI and mutual dispute resolution UI
(contract only); local transaction history; sample overview cards are labelled
sample data; Testnet only; XLM only (no stablecoin); no hosted live link; no
mobile app; auto-release, refund, cancellation, and dispute were tested with
unit tests but not with real Testnet transactions; no independent security
audit.

**Network:** Stellar Testnet only.

**Contract ID:**
`CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`

**How to run:**

```sh
git clone https://github.com/Rawls-hub/StagePay.git
cd StagePay
cp frontend/.env.example frontend/.env.local
cd frontend && npm install
npm run dev
```

Open `http://localhost:3000`. No secrets or API keys are needed. To see the
verified run, open the Agreement workspace, import ID `3`, and select it.
Freighter on Stellar Testnet is needed only to sign transactions.

**Demo video (optional):** local file
`submission-assets/video/StagePay-demo.mp4` (88 seconds). It shows the real app
and real Stellar Expert evidence for Agreement #3. Add a hosted link here if
the owner uploads it before submission.

**Screenshots:** `submission-assets/screenshots-final/01`–`07` (app and
Stellar Expert, 1920x1080).

**Judge guide:** `docs/judge-walkthrough.md`.

**Tests:** frontend 736 tests passed (`npx vitest run`), TypeScript passed,
production build passed; contract 145 tests passed (`cargo test`).

**Security:** internal review only, no independent audit. See
`docs/security-review.md`.

**Licence:** MIT (`LICENSE`).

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
| Submit Milestone 2 | Freelancer | `c91de1e9998f4d587d9c599d79ecb962f658bef69008049fc756124e1228d587` | SUCCESS | 6504999 | 2026-12-29 12:50:56 |
| Approve Milestone 2 (release 0.5 XLM) | Client | `337d70505a2887120637ccefb4b7401d8d20b3a96c2cc09ce953acab8b0e6897` | SUCCESS | 6505033 | 2026-12-29 12:56:33 |

Final contract state read after both releases:

- Agreement #3 status: `Completed`.
- Milestone 1 status: `Released`, revision count `1`, feedback hash
  `5527a851159ddf11ad2eee819c932be5883586235e1899c0436e6b02c218a781`,
  submission hash `a8f3c91d7e624b50f1a9d836c2e75b41d09f6a83e4b2175c9d3f6081a2b5e7c4`.
- Milestone 2 status: `Released`, amount `0.5 XLM`, revision count `0`,
  submission hash `89c2cafe8977787386bab683496ac93d8f3777729d3044765a48722c6ba1c5e5`.
- `total_amount = 10000000` stroops; `total_deposited = 10000000`;
  `released_total = 10000000`; `refunded_total = 0`.
- Escrow balance `0` stroops; outstanding obligations `0`;
  terminal amount total `10000000`; terminal count `2`.
- Stellar Expert contract page balance after both releases: `0 XLM`.
- Release transfer events: contract to Freelancer for `5000000` stroops in
  transaction `281c8db0…3fd2f` (Milestone 1, ledger 6502479) and
  `337d7050…e6897` (Milestone 2, ledger 6505033). Both Stellar Expert pages
  show the transactions as Successful, calling `approve_milestone(3, 0)` and
  `approve_milestone(3, 1)`.
- Simulated duplicate resubmission after release returned contract error #2
  (`InvalidState`).

Explorer links:

- Milestone 1 release transaction:
  https://stellar.expert/explorer/testnet/tx/281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f
- Milestone 2 release transaction:
  https://stellar.expert/explorer/testnet/tx/337d70505a2887120637ccefb4b7401d8d20b3a96c2cc09ce953acab8b0e6897
- Contract:
  https://stellar.expert/explorer/testnet/contract/CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB

## Honest assessment against judging criteria

This is a self-assessment, not a predicted score. Judges decide.

| Criterion | Strengths | Gaps that could cost points |
| --- | --- | --- |
| Working product (30) | App runs and reads live Agreement #3 state; full lifecycle wired for all main actions; real 9-transaction Testnet run with one revision and two exact 0.5 XLM releases; clear judge walkthrough; 88-second genuine demo video with explorer evidence; error, pending, and confirmed states; 736 frontend tests, TypeScript, build, and 145 contract tests pass. | No hosted live demo; judges must run locally. Agreement #3 proof is read-only; other flows (dispute, auto-release, refund, cancel) were not run with real Testnet transactions. Scope-change and mutual dispute UIs are missing. Wallet setup is required for signing. |
| Innovation (25) | Non-custodial admin-free Soroban escrow; revision cap and review-window fallback; permissionless refund after deadline; resolver splits with mutual fallback; two-sided scope-change approval in contract; official XLM SAC only; testnet network enforced at construction. | Escrow itself is not new. Scope-change innovation is not visible in the app. No stablecoin or Stellar-specific wallet/agent feature that a judge cannot get from a generic EVM escrow. |
| Market fit (25) | Clear target segment and problem; documented platform fees and late-payment evidence; honest competitor comparison; adoption barriers, revenue hypotheses, interview questionnaire, and expansion path documented. | No user interviews, pilot, waitlist, or usage data. No hosted sign-up. XLM volatility and wallet onboarding are unsolved for real users. Testnet only. |
| Code quality (20) | Clean Rust contract with 145 tests, checked arithmetic, lock-before-transfer pattern, no admin; typed Next.js/TypeScript code; 736 tests; secret-free repo; documented internal security review with known limits; MIT licence; docs separate facts, hypotheses, and assumptions. | Single 1,674-line contract file; no independent audit; no fuzzing; dependency audits not run; scope/mutual-dispute contract code has no UI; contract-only test counts are not shown in a coverage report. |

### What could still prevent a top-three finish

1. **No hosted live link.** Judges are asked to clone and run the app. A working
   public demo link would remove the biggest friction and is not included here.
2. **No real Testnet run of dispute, refund, auto-release, or cancellation.**
   Those flows rely on unit tests only.
3. **Unfinished contract features visible in the README.** Scope-change UI is
   described as the key differentiator but is not usable in the app.
4. **No market validation.** There are no interviews, pilots, or traction; the
   market score rests on documented hypotheses and external data.
5. **Crowded category.** Many hackathon entries are escrow or payment apps.
   Generic escrow may not stand out on innovation without a sharper Stellar
   twist or visible scope-change experience.

## Remaining owner actions (in order)

1. **Review and approve commit and push** of the latest local changes to
   https://github.com/Rawls-hub/StagePay (branch `main`). The public repo still
   shows commit `80520dfb…` without these improvements.
2. Optional but valuable: **host the demo video** (for example as an unlisted
   video or a GitHub release asset) and add the link to the submission. The
   video file is about 25 MB, below GitHub's 100 MB file limit.
3. Optional: deploy a public frontend preview and add the live link. This
   requires no secrets, only the public Testnet env values.
4. **Submit the DoraHacks BUIDL**: log in to DoraHacks, open
   https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail, click
   "Submit Build", paste the text above, add the GitHub repository link, and
   submit before December 29, 2026 at 20:00 UTC.
5. Confirm eligibility (18+, not in a sanctioned/restricted location, not an SDF
   or hackathon team member/judge) and complete winner verification if asked.
