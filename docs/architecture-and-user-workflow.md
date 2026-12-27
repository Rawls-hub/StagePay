# StagePay — Architecture and User Workflow

## Purpose and target users

StagePay is a freelance milestone escrow platform built on Stellar. A client
and a freelancer agree on deliverables, payment amounts, and deadlines up
front. Funds are held in escrow and released as each milestone is approved.
Scope changes require approval from both parties and are recorded on-chain.

Target users:

- Clients who commission freelance work.
- Freelancers who deliver milestone-based work.
- Resolvers who approve milestones and disputes (contract-level role).

## Architecture overview

| Layer | Technology |
| --- | --- |
| Smart contract | Rust with Soroban (Stellar smart contracts) |
| Network | Stellar Testnet |
| Frontend | Next.js (React) |
| Wallet | Freighter |
| Local storage | Browser `localStorage` (discovery records) |

Project structure:

```text
StagePay/
├── contracts/          Soroban contract workspace (Cargo workspace)
│   └── contracts/
│       └── stagepay/   StagePay Soroban contract
├── docs/               Project documentation
├── frontend/           Next.js app
├── .gitignore
└── README.md
```

## Frontend architecture

The frontend is a Next.js app using the app router. All interactive screens are
client components. Key modules:

- `src/app/page.tsx`: home page. It creates one shared agreement workspace
  instance and passes it to both the agreement workspace and the create
  agreement components.
- `src/components/agreements/`: agreement list, detail view, workspace, and
  create-agreement form.
- `src/components/layout/`: app shell, navigation, wallet placeholder.
- `src/hooks/`: wallet state, agreement workspace state, agreement details,
  create-agreement flow.
- `src/services/`: Soroban RPC calls, agreement discovery, storage, sync,
  pending-transaction recovery, wallet, transactions.
- `src/types/`: contract and discovery types.

State is managed with React hooks and a React context for the wallet. Agreement
discovery records are stored in `localStorage`, scoped to the configured
contract ID and network passphrase.

## Smart contract architecture

The contract is a single Soroban contract named `stagepay`, written in Rust
with Soroban SDK v30. Source files live in
`contracts/contracts/stagepay/src/`:

- `lib.rs`: entry points.
- `types.rs`: data structures.
- `error.rs`: error codes.
- `test.rs`: unit tests.

The constructor stores the token address. The contract has no admin, pause, or
upgrade function. Storage uses instance storage for configuration and
persistent storage for agreement, milestone, scope, and dispute records.
Instance storage TTL is renewed on every public function. Persistent records
renew their TTL on reads and writes.

## Stellar Testnet

- Network: Stellar Testnet.
- Contract ID (currently deployed):
  `CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`.
- RPC URL: `https://soroban-testnet.stellar.org`.
- Network passphrase: `Test SDF Network ; September 2015`.
- XLM Stellar Asset Contract ID:
  `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.

## User workflow: agreement creation

1. Connect a Freighter wallet on Stellar Testnet.
2. The client address is taken from the connected wallet.
3. Enter the freelancer address, resolver address, and total amount.
4. Add 1 to 20 milestones. Each milestone needs an amount, a 64-character
   hexadecimal deliverable hash, and a deadline.
5. Milestone amounts must sum to the total amount.
6. Deadlines must be in the future and no more than 90 days from now.
7. Submit the form. Freighter signs the transaction.
8. The transaction is submitted to Stellar Testnet.

Possible outcomes:

- Confirmed: the agreement ID and transaction hash are shown. The frontend
  tries to import the agreement ID into the workspace.
- Pending: the transaction hash is shown. Use "Check status" to poll the
  outcome. Use "Abandon tracking" to stop local follow-up. Abandoning does not
  cancel the on-chain transaction.
- Failed: the transaction was submitted but failed on-chain. The hash and
  result code are shown.

Pending recovery is kept only in the current browser tab. It may be lost if
you refresh or close the tab.

## User workflow: import agreement

1. Enter an agreement ID in the workspace import field.
2. The frontend validates the ID format (decimal unsigned 64-bit integer).
3. The frontend checks existence with a read-only `get_agreement` simulation.
4. If the agreement exists, it is stored as a manual discovery record.
5. If the ID already exists in storage, the records are merged rather than
   duplicated.

Errors can occur for an invalid ID, a missing agreement, an RPC failure, or a
storage failure.

## User workflow: synchronization

1. Click "Sync" in the agreement workspace.
2. The frontend reads the last scanned ledger from local storage, or starts
   from the oldest ledger still retained by the RPC.
3. It scans contract events for `agreement_created` up to the latest ledger.
4. Decoded events are converted into discovery records and upserted into
   local storage.
5. The scan cursor advances only when no events were rejected and all writes
   succeeded.

If some events cannot be decoded, the scan is partial. Rejected events are
reported and the cursor is not advanced.

Storage is scoped to the configured contract ID and network passphrase.
Stored data from a different contract or network is treated as mismatched and
is not loaded.

## User workflow: detail view

1. Select an agreement from the list.
2. The frontend reads the agreement and its milestones from the deployed
   contract using read-only simulations.
3. The detail view shows agreement fields (status, parties, amounts,
   milestones, disputes, timestamps, scope, cancel request) and the milestone
   list with statuses.

The detail view is read-only. It does not perform any state-changing action.

## Implemented frontend functionality

- Connect a Freighter wallet on Stellar Testnet.
- Create a milestone-based agreement on-chain.
- Discover and list agreements from on-chain events.
- Import an agreement by its ID.
- View agreement details and milestones (read-only).
- Pending-transaction recovery: detect an unconfirmed creation, check its
  status, and abandon local tracking after confirmation.
- Error handling for wallet, simulation, submission, RPC, and storage
  failures.

## Contract-only functionality (not in the frontend UI)

The following exist in the Soroban contract but are not wired into the
frontend:

- Agreement lifecycle: accept, fund.
- Milestones: submit, request revision, approve, auto-release, refund expired.
- Cancellation: request, approve, withdraw.
- Scope changes: propose, approve, fund, reject.
- Disputes: open, resolve, mutual resolve.
- Reads: get agreement, milestone, milestones, scope change, pending scope,
  cancel request, dispute, accounting.

The frontend does not currently support funding, milestone submission or
approval, token release, refunds, disputes, cancellation, or scope changes.
Those workflows exist at the contract level only.

Funding is not automatic. A client must call the contract `fund` function to
deposit funds into escrow. The frontend does not perform this step.

## Security considerations

- Token and network validation: the constructor accepts only the official
  Stellar Testnet network ID and the official Testnet native XLM Stellar Asset
  Contract address. Deployment on another network, or with another token
  address, fails.
- Reentrancy: every state-changing exported function takes a contract-wide
  lock first. Updated state is saved before any token transfer. Failed calls
  revert all state changes (Soroban transaction atomicity).
- Storage TTL: instance storage TTL is renewed on every public function.
  Agreement, milestone, scope, and dispute records renew their persistent TTL
  on reads and writes.
- Cancellation: mutual cancellation in `Active` needs a request and an
  approval from the other party. The requester can withdraw the request.
  Submitting a milestone clears a pending cancel request. Cancelling rejects
  and clears any pending scope proposal.
- Scope proposals: a stale proposal does not block new proposals. Proposing
  a new change automatically rejects a stale pending proposal.
- Deadlines and permissionless calls: `claim_auto_release` and
  `refund_expired_milestone` can be called by anyone, but always pay the
  stored freelancer or client. After a milestone deadline passes, anyone can
  refund the client for an unsubmitted milestone.
- Accounting: `get_accounting` returns per-agreement `escrow_balance` and
  `contract_token_balance`. The latter is the token balance of the whole
  contract across all agreements, not one agreement's escrow. Tokens sent
  directly to the contract address are not credited to any agreement and
  cannot be recovered.
- No admin: the contract has no admin, pause, or upgrade function.
- Frontend: private keys never leave Freighter. The frontend only requests
  signatures. Pending recovery is tab-local and may be lost.

## Testnet limitations

- Testnet only. The contract constructor rejects non-Testnet network IDs and
  non-official XLM SAC addresses.
- Freighter wallet is required for the create-agreement flow.
- The frontend is create + read-only. Funding, approval, refunds, disputes,
  cancellation, and scope changes are contract-level only.
- The overview dashboard numbers are illustrative sample data, not live
  contract state.
- Pending-recovery state is tab-local and can be lost on refresh or close.
- Mobile layout of pending, recovery, and abandon flows was not
  browser-verified.
- RPC retention limits the ledger window available for event scanning.
- No real funds are involved; Testnet XLM has no value.