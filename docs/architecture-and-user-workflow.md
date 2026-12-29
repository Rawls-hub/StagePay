# StagePay — Architecture and User Workflow

## Purpose and target users

StagePay is a freelance milestone escrow platform built on Stellar. A client
and a freelancer agree on deliverables, payment amounts, and deadlines up
front. Funds are held in escrow and released as each milestone is approved.
Scope changes require approval from both parties and are recorded on-chain.

Target users:

- Clients who commission freelance work, approve milestones, and fund escrow.
- Freelancers who deliver milestone-based work and submit milestones.
- Resolvers who settle disputes when either party opens one.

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
  agreement components. It also shows a "How it works" guide and the milestone
  status reference.
- `src/components/agreements/`: agreement list, detail view (with a Refresh
  control), workspace, create-agreement form, milestone actions,
  cancel actions, and dispute resolution.
- `src/components/layout/`: app shell, navigation, wallet placeholder.
- `src/hooks/`: wallet state, agreement workspace state, agreement details,
  accounting, create-agreement flow, and one hook per lifecycle action
  (accept, fund, submit, request revision, approve, auto-release, refund,
  cancel, dispute).
- `src/services/`: Soroban RPC calls, agreement discovery, storage, sync,
  pending-transaction recovery, wallet, transaction submission, and one
  service per lifecycle action.
- `src/lib/`: XLM/stroop conversion, byte32 hex checks, contract rule constants,
  formatting, and Stellar configuration validation.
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

## User workflow: detail view and escrow lifecycle

1. Select an agreement from the list.
2. The frontend reads the agreement, its milestones, and accounting from the
   deployed contract using read-only simulations.
3. The detail view shows agreement fields, milestone statuses, the always-visible
   escrow accounting card, and the available actions for the connected wallet.

Available actions:

- Freelancer acceptance in Created.
- Client funding in Accepted, including partial funding. The agreement becomes
  Active when fully funded.
- Freelancer submit or resubmit in Active for Pending and RevisionRequested
  milestones before the deadline. The hash is 64 hexadecimal characters.
- Client revision requests on Submitted milestones before the 3-day review
  deadline, up to 3 revisions.
- Client approval of a Submitted milestone to release its payment.
- Permissionless auto-release after the 3-day review period on a Submitted
  milestone.
- Permissionless refund strictly after the deadline for Pending or
  RevisionRequested milestones.
- Cancellation in Created or Accepted by either party. In Active, either party
  can request cancellation while all milestones are Pending and no dispute is
  open. The requester can withdraw; the other party can approve.
- Either party can open a dispute on a Submitted milestone before the review
  deadline with a 64-hex reason hash. The resolver can resolve a Disputed
  milestone as Release, Refund, or Split.

Each action shows pending, failed, rejected, and confirmed status with the
relevant transaction hash where available. After a confirmed action, the
frontend reloads the agreement details and accounting.

## Implemented frontend functionality

- Connect a Freighter wallet on Stellar Testnet.
- Create a milestone-based agreement on-chain.
- Discover and list agreements from on-chain events.
- Import an agreement by its ID.
- View agreement details, milestones, and always-visible accounting.
- Accept, fund, submit, request revision, approve, claim auto-release, refund,
  cancel, request/withdraw/approve cancellation, open disputes, and resolve
  disputes as the resolver.
- Pending-transaction recovery for agreement creation.
- Error handling for wallet, simulation, submission, RPC, and storage
  failures.

## Contract-only functionality (not in the frontend UI)

The following exist in the Soroban contract but are not wired into the
frontend:

- Scope changes: propose, approve, fund, reject.
- Mutual dispute resolution (`resolve_dispute_mutual`) needs both party
  signatures.
- Reads for scope change and pending scope.
- Local transaction history is not implemented. Transaction status and hash are
  shown for the current action only.

Funding is not automatic. The client must use the funding form, and partial
funding is allowed until the total is deposited.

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
- Deadlines and permissionless calls: `claim_auto_release` can be called by
  anyone after the 3-day review period and pays the stored freelancer.
  `refund_expired_milestone` can be called by anyone strictly after the
  deadline for a Pending or RevisionRequested milestone and pays the stored
  client. The client approves milestones; the resolver resolves disputes.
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
- Freighter wallet is required for all state-changing flows.
- Scope change UI and mutual dispute resolution UI are not implemented.
- Local transaction history is not implemented.
- The overview dashboard numbers are illustrative sample data, not live
  contract state.
- Pending-recovery state is tab-local and can be lost on refresh or close.
- The core Agreement #3 lifecycle (create, accept, fund, submit, revision
  request, resubmit, approve and release) was verified with real Testnet
  transactions. Auto-release, expired refund, cancellation, and dispute flows
  have automated tests but were not run with real Testnet transactions.
- RPC retention limits the ledger window available for event scanning.
- No real funds are involved; Testnet XLM has no value.