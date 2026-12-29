# StagePay

StagePay is a freelance milestone escrow platform built on Stellar. Clients and
freelancers agree on deliverables, payment amounts, and deadlines up front. Funds
are held in escrow and released as each milestone is approved.

Scope protection is StagePay's key differentiator. Work is tied to the agreed
deliverables. If either side wants to change the scope, both sides must approve
the change. Every approved change is recorded on-chain, so both parties have a
clear, shared record of what was agreed and when.

## Start here

- **Judges:** [Judge walkthrough](docs/judge-walkthrough.md) — a 5-minute guide
  to check Agreement #3 and the release transaction without developer help.
- **Demo video:** `submission-assets/video/StagePay-demo.mp4` (88 seconds,
  genuine app and explorer screens for Agreement #3).
- **Submission package:** [submission-assets/SUBMISSION.md](submission-assets/SUBMISSION.md).
- **Innovation and market analysis:** [docs/innovation-and-market.md](docs/innovation-and-market.md).
- **Internal security review:** [docs/security-review.md](docs/security-review.md).
- **Testing report:** [docs/testing-report.md](docs/testing-report.md).
- **Architecture and workflows:** [docs/architecture-and-user-workflow.md](docs/architecture-and-user-workflow.md).

## Architecture and technology stack

| Layer | Technology |
| --- | --- |
| Smart contract | Rust with Soroban (Stellar smart contracts) |
| Network | Stellar Testnet |
| Frontend | Next.js (React) |
| Wallet | Freighter |

Project structure:

```text
StagePay/
├── contracts/          Soroban contract workspace (Cargo workspace)
│   └── contracts/
│       └── stagepay/   StagePay Soroban contract
├── docs/               Architecture, judge guide, innovation/market, security, testing
├── frontend/           Next.js app
├── submission-assets/  Submission package, screenshots, demo video
├── .gitignore
├── LICENSE
└── README.md
```

## Prerequisites

- Node.js and npm (verified with Node v26.13.1 and npm 11.20.0).
- Rust and Cargo, plus the Stellar CLI, to build and test the contract.
- Freighter wallet browser extension, configured for Stellar Testnet, to use
  the frontend's create-agreement flow.
- A modern browser.

## Environment configuration

The frontend reads its configuration from environment variables. Copy the
example file and fill in values (do not commit real secrets):

```sh
cp frontend/.env.example frontend/.env.local
```

Required variables (names only; see `frontend/.env.example` for safe
placeholders):

- `NEXT_PUBLIC_STAGEPAY_CONTRACT_ID` — the deployed StagePay contract ID.
- `NEXT_PUBLIC_STELLAR_RPC_URL` — Soroban RPC endpoint (Testnet).
- `NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE` — Stellar network passphrase.
- `NEXT_PUBLIC_XLM_SAC_ID` — XLM Stellar Asset Contract ID used by the contract.

## How to run

1. From the repository root, copy the example environment file. It contains
   only public Stellar Testnet values; no secrets are needed:
   ```sh
   cp frontend/.env.example frontend/.env.local
   ```
2. Install the frontend dependencies:
   ```sh
   cd frontend && npm install
   ```
3. Start the demo from the `frontend` folder. The app opens at
   `http://localhost:3000`:
   ```sh
   npm run dev
   ```
4. Open the app in a browser. Read-only views work without a wallet. Connect
   Freighter on Stellar Testnet to sign transactions.
5. To see the verified Testnet agreement, open the Agreement workspace, type
   `3` in "Import agreement ID", click "Import", and select agreement `3`.

To build and test the contract, see [Smart contract](#smart-contract).

## Frontend

Install dependencies and start the development server:

```sh
cd frontend
npm install
npm run dev
```

The app is served at `http://localhost:3000` by default.

Production build:

```sh
cd frontend
npm run build
npm run start
```

Type checking and linting:

```sh
cd frontend
npx tsc --noEmit
npm run lint
```

Tests:

```sh
cd frontend
npm run test          # or: npx vitest run
```

## Smart contract

Build and test the contract from the `contracts/` directory:

```sh
cd contracts
stellar contract build   # build the contract to WebAssembly
cargo test               # run the contract unit tests
```

## Available functionality

Frontend (implemented):

- Connect a Freighter wallet on Stellar Testnet.
- Create a milestone-based agreement on-chain (client, freelancer, resolver,
  total amount, and 1-20 milestones with amounts, deliverable hashes, and
  deadlines).
- Discover and list agreements from on-chain events, or import an agreement by
  its ID.
- View agreement details, milestones, and always-visible escrow accounting.
- Accept an agreement as the freelancer.
- Fund escrow as the client, including partial funding.
- Submit a milestone or resubmit after a revision request with a 64-hex hash.
- Request a revision as the client before the 3-day review deadline.
- Approve a Submitted milestone as the client and release its payment.
- Claim auto-release after the 3-day review period (any Testnet wallet).
- Refund an expired Pending or RevisionRequested milestone to the client (any
  Testnet wallet).
- Cancel in Created or Accepted, and request, withdraw, or approve cancellation
  in Active when all milestones are Pending and no dispute is open.
- Open a dispute before the review deadline as either party, and resolve a
  Disputed milestone as the resolver (Release, Refund, or Split).
- Show transaction status and hash for pending, failed, rejected, and confirmed
  actions.
- Pending-transaction recovery for agreement creation.

Contract-level (implemented in the Soroban contract; not yet wired into the
frontend UI):

- Scope changes: propose, approve, fund, reject.
- Mutual dispute resolution (`resolve_dispute_mutual`) needs both party
  signatures.
- Reads for scope changes and pending scope.

## User workflow

1. Connect a Freighter wallet on Stellar Testnet.
2. Create an agreement, or sync/import an existing agreement ID.
3. The freelancer accepts the agreement.
4. The client funds the escrow. Partial funding is allowed; the agreement
   becomes Active when fully funded.
5. The freelancer submits each milestone before its deadline. The client can
   request a revision before the 3-day review deadline (up to 3 revisions).
6. The client approves a Submitted milestone to release payment. After the
   3-day review period, anyone can claim auto-release. After a passed deadline,
   anyone can refund an unsubmitted milestone to the client.
7. Before funding starts, either party can cancel. In Active, either party can
   request cancellation while all milestones are Pending and no dispute is
   open; the other party must approve it.
8. Either party can open a dispute on a Submitted milestone before the review
   deadline. The resolver resolves it with Release, Refund, or Split.
9. Refresh the detail view to read the latest agreement, milestone, and
   accounting state.

## Stellar Testnet contract

- Network: Stellar Testnet.
- Contract ID (currently deployed): `CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`.
- RPC URL: `https://soroban-testnet.stellar.org`.
- Network passphrase: `Test SDF Network ; September 2015`.
- XLM Stellar Asset Contract ID:
  `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.

## Stellar Testnet verification

The core escrow lifecycle was run with real Stellar Testnet transactions on
Agreement #3 (2 milestones of 0.5 XLM each, total 1 XLM). The Client,
Freelancer, and Resolver roles used separate Testnet accounts. All seven
transactions succeeded. You can check each hash on a Stellar Testnet explorer
or with Soroban RPC `getTransaction`.

| Step | Caller | Transaction hash | Ledger |
| --- | --- | --- | --- |
| Create agreement | Client | `e4d0abac3b23689022feda27720cd42e25c37df09fb6e078aad5f1f3544ea7ea` | 6502197 |
| Accept agreement | Freelancer | `e6e54ca2841ed10318fb6d8594157738c336ae316ba36bce0458880b45a8e2b5` | 6502278 |
| Fund 1 XLM | Client | `aca5611f04da545caf7a1a502f3ef7c3be0e063302fd17ec86672162e1373a32` | 6502331 |
| Submit Milestone 1 (first hash) | Freelancer | `38efd47e437838717d34b0703f835a1cb6d3983bbf41503de4258b3a5e300703` | 6502377 |
| Request revision on Milestone 1 | Client | `3f212599f724d86605b65a4bb11d352002db85e7fa404100f7269435f1c61874` | 6502414 |
| Resubmit Milestone 1 (new hash) | Freelancer | `9a225a2acd5002ba87b05b8dc1be23847d2f9f2eea731ed5e695147b6802c432` | 6502465 |
| Approve Milestone 1 and release 0.5 XLM | Client | `281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f` | 6502479 |
| Submit Milestone 2 | Freelancer | `c91de1e9998f4d587d9c599d79ecb962f658bef69008049fc756124e1228d587` | 6504999 |
| Approve Milestone 2 and release 0.5 XLM | Client | `337d70505a2887120637ccefb4b7401d8d20b3a96c2cc09ce953acab8b0e6897` | 6505033 |

State read from the contract after both releases:

- Agreement #3: `Completed`.
- Milestone 1 (index 0): `Released`, amount `0.5 XLM`, revision count `1`.
- Milestone 2 (index 1): `Released`, amount `0.5 XLM`, revision count `0`.
- Released total: `1.0 XLM`. Escrow balance: `0 XLM`.
- Milestone 1 release transaction: `281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f`
  moved exactly `5000000` stroops (0.5 XLM) from the contract to the Freelancer
  account.
- Milestone 2 release transaction: `337d70505a2887120637ccefb4b7401d8d20b3a96c2cc09ce953acab8b0e6897`
  moved exactly `5000000` stroops (0.5 XLM) from the contract to the Freelancer
  account.

Other flows (auto-release, expired refund, cancellation, and disputes) have
automated tests but were not run with real Testnet transactions.

## Demo video and screenshots

- Video: `submission-assets/video/StagePay-demo.mp4` — 88 seconds, 1920x1080,
  30 fps, H.264 + AAC. It shows the real app with Agreement #3 and real
  Stellar Expert pages for the release transaction and contract balance. It is
  a read-only walkthrough; no new transactions were sent for the video. The
  plan and script are in `submission-assets/video/brag-plan.md`.
- Screenshots: `submission-assets/screenshots-final/` — seven genuine
  1920x1080 PNGs from the running app and Stellar Expert:
  `01-overview.png`, `02-create-agreement.png`,
  `03-workspace-agreement-3.png`, `04-agreement-3-accounting.png`,
  `05-agreement-3-milestones.png`, `06-stellar-expert-release-tx.png`, and
  `07-stellar-expert-contract.png`.

## Tests and checks

Run on December 29, 2026 with Node v26.13.1 and Cargo 1.100.1:

| Check | Command | Result |
| --- | --- | --- |
| Frontend tests | `cd frontend && npx vitest run` | 41 files, 736 tests passed |
| TypeScript | `cd frontend && npx tsc --noEmit` | exit 0 |
| Production build | `cd frontend && npm run build` | exit 0 |
| Contract tests | `cd contracts && cargo test` | 145 tests passed |

See [docs/testing-report.md](docs/testing-report.md) for details.

## Documentation

- [Judge walkthrough](docs/judge-walkthrough.md)
- [Architecture and user workflow](docs/architecture-and-user-workflow.md)
- [Innovation narrative and market analysis](docs/innovation-and-market.md)
- [Internal security review](docs/security-review.md)
- [Testing report](docs/testing-report.md)
- [Submission package](submission-assets/SUBMISSION.md)

## Contract behavior and security notes

- Token and network validation: the constructor accepts only the official
  Stellar Testnet network ID and the official Testnet native XLM Stellar Asset
  Contract address
  (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`). Deployment on
  another network, or with another token address, fails.
- Storage TTL: instance storage TTL is renewed on every public function.
  Agreement, milestone, scope-proposal, and dispute records renew their
  persistent TTL on reads and writes. Thresholds are 1,000,000 ledgers and
  extend targets are 3,000,000 ledgers (about 174 days at the 5-second target
  close time), below the Testnet maximum of 3,110,400 ledgers. Milestone
  deadlines must be later than the current ledger time and at most 90 days
  ahead (`MAX_DEADLINE_HORIZON`).
- Reentrancy: every state-changing exported function takes a contract-wide
  lock first, and updated state is saved before any token transfer. Failed calls
  revert all state changes (Soroban transaction atomicity).
- Cancellation: mutual cancellation in `Active` needs a request and an
  approval from the other party. The requester can withdraw the request with
  `withdraw_cancel`. Submitting a milestone clears a pending cancel request.
  Cancelling rejects and clears any pending scope proposal.
- Scope proposals: a proposal that becomes stale (for example because one of
  its target milestones was submitted or refunded while awaiting funding) does
  not block new proposals. Proposing a new change automatically rejects a stale
  pending proposal.
- Deadlines and permissionless calls: `claim_auto_release` can be called by
  anyone after the 3-day review period and pays the stored freelancer.
  `refund_expired_milestone` can be called by anyone strictly after the
  milestone deadline for a Pending or RevisionRequested milestone and pays the
  stored client. Freelancers should submit before the deadline.
- Approval: the client approves Submitted milestones. The resolver resolves
  disputes and does not approve milestones.
- Accounting: `get_accounting` returns per-agreement `escrow_balance` and
  `contract_token_balance`, where `contract_token_balance` is the token balance
  of the whole contract across all agreements, not one agreement's escrow.
  Tokens sent directly to the contract address are not credited to any agreement
  and cannot be recovered.
- No admin: the contract has no admin, pause, or upgrade function.

## Known limitations

- Testnet only. The contract constructor rejects non-Testnet network IDs and
  non-official XLM SAC addresses. Escrow is in XLM only; its fiat value can
  change while funds are held.
- Freighter wallet required for all state-changing flows.
- Scope change UI and mutual dispute resolution UI are not implemented; those
  functions exist in the contract and pass unit tests.
- Local transaction history is not implemented. Transaction status and hash are
  shown only for the current action.
- The four overview summary cards are clearly labelled sample data, not live
  contract state. The agreement workspace and accounting read live contract
  data.
- Pending-recovery state is tab-local; it can be lost on refresh/close.
- The Agreement #3 lifecycle (create, accept, fund, submit, revision request,
  resubmit, approve and release) was verified on Stellar Testnet (see
  [Stellar Testnet verification](#stellar-testnet-verification)). Auto-release,
  expired refund, cancellation, and dispute flows have automated test coverage
  but were not run with real Testnet transactions.
- No independent security audit has been performed. See
  [docs/security-review.md](docs/security-review.md).
- No hosted live link; the app runs locally. No admin, pause, or upgrade path
  exists in the contract.
