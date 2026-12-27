# StagePay

StagePay is a freelance milestone escrow platform built on Stellar. Clients and
freelancers agree on deliverables, payment amounts, and deadlines up front. Funds
are held in escrow and released as each milestone is approved.

Scope protection is StagePay's key differentiator. Work is tied to the agreed
deliverables. If either side wants to change the scope, both sides must approve
the change. Every approved change is recorded on-chain, so both parties have a
clear, shared record of what was agreed and when.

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
├── docs/               Project documentation (currently empty)
├── frontend/           Next.js app
├── .gitignore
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
- View agreement details and milestones (read-only).
- Pending-transaction recovery: detect an unconfirmed creation, check its
  status, and abandon local tracking after confirmation.
- Error handling for wallet, simulation, submission, RPC, and storage failures.

Contract-level (implemented in the Soroban contract; not all are wired into the
frontend UI):

- Agreement lifecycle: create, accept, fund.
- Milestones: submit, request revision, approve, auto-release, refund expired.
- Cancellation: request, approve, withdraw.
- Scope changes: propose, approve, fund, reject.
- Disputes: open, resolve, mutual resolve.
- Reads: get agreement, milestone, milestones, scope change, pending scope,
  cancel request, dispute, accounting.

The frontend does not currently support funding, milestone submission or
approval, token release, refunds, disputes, cancellation, or scope changes.
Those workflows exist at the contract level only. The frontend also does not
currently hold or display escrow balances as live on-chain state beyond what
the contract records.

## User workflow

1. Connect a Freighter wallet on Stellar Testnet.
2. Fill in the create-agreement form and submit; Freighter signs the transaction.
3. If the transaction is pending, use "Check status" to poll its outcome.
4. If tracking must be dropped, use "Abandon tracking" (this does not cancel the
   on-chain transaction).
5. Sync the agreement workspace or import an agreement ID to view details.

## Stellar Testnet contract

- Network: Stellar Testnet.
- Contract ID (currently deployed): `CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`.
- RPC URL: `https://soroban-testnet.stellar.org`.
- Network passphrase: `Test SDF Network ; September 2015`.
- XLM Stellar Asset Contract ID:
  `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.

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
- Deadlines and permissionless calls: `claim_auto_release` and
  `refund_expired_milestone` can be called by anyone, but always pay the stored
  freelancer or client. After a milestone deadline passes, anyone can refund the
  client for an unsubmitted milestone, so freelancers should submit before the
  deadline.
- Accounting: `get_accounting` returns per-agreement `escrow_balance` and
  `contract_token_balance`, where `contract_token_balance` is the token balance
  of the whole contract across all agreements, not one agreement's escrow.
  Tokens sent directly to the contract address are not credited to any agreement
  and cannot be recovered.
- No admin: the contract has no admin, pause, or upgrade function.

## Known limitations

- Testnet only. The contract constructor rejects non-Testnet network IDs and
  non-official XLM SAC addresses.
- Freighter wallet required for the create-agreement flow.
- The frontend is create + read-only; funding, approval, refunds, disputes,
  cancellation, and scope changes are contract-level only.
- Overview dashboard numbers are illustrative sample data, not live contract
  state.
- Pending-recovery state is tab-local; it can be lost on refresh/close.
- Mobile layout of pending/recovery/abandon flows was not browser-verified.
- No admin, pause, or upgrade path exists in the contract.
