# StagePay — Internal Security Review

Date: December 29, 2026

## Important scope statement

This is an **internal review** by the StagePay developer using the source code,
unit tests, and the verified Stellar Testnet run. It is **not** an independent
professional security audit. No external security firm has reviewed StagePay.
Do not treat this document as a guarantee of safety. The contract is Testnet
only and holds no real funds.

## Scope and method

Reviewed files:

- `contracts/contracts/stagepay/src/lib.rs` (entry points, accounting, transfers)
- `contracts/contracts/stagepay/src/types.rs` (constants and data structures)
- `contracts/contracts/stagepay/src/error.rs` (error codes)
- `contracts/contracts/stagepay/src/test.rs` (145 unit tests)
- `frontend/src/services/wallet.ts`, `frontend/src/services/transactions.ts`
- `frontend/src/hooks/use-wallet.tsx`, `frontend/src/lib/stellar-config.ts`
- Frontend action services and UI components for signing, network checks, and
  transaction status handling
- Repository files for secrets and environment configuration

Method: manual code reading, permission and state-transition checks, accounting
checks, test review, repository secret scan, and one real Testnet lifecycle
(Agreement #3). No fuzzing, formal verification, or third-party audit was done.

## Summary

No critical or high-severity issue was identified in this internal review.
Several low-severity and informational observations are listed below. No
contract code was changed.

## Contract checks performed

| Area | What was checked | Result |
| --- | --- | --- |
| Network and token | Constructor rejects any network ID other than the Testnet ID and any token other than the official Testnet XLM SAC. Constructor cannot be called twice. | Pass |
| Authorization | `create_agreement` requires client auth; `accept_agreement`, `submit_milestone` require freelancer auth; `fund`, `request_revision`, `approve_milestone` require client auth; `resolve_dispute` requires resolver auth; `open_dispute`, cancellation actions, and scope actions check that the caller is client or freelancer; `resolve_dispute_mutual` requires both party auths. | Pass |
| Party separation | Client, freelancer, and resolver must be three different addresses. | Pass |
| Milestone state machine | Pending -> Submitted -> RevisionRequested -> Submitted -> Released; Submitted -> Disputed -> Released/Refunded/Split; Pending or RevisionRequested -> Refunded after deadline. Invalid transitions return `InvalidState` or `NoDispute`. | Pass |
| Revision limits | Maximum 3 revisions per milestone. Revision request is only allowed while the 3-day review period is open. | Pass |
| Deadline handling | Deadlines must be in the future and at most 90 days ahead. Submission is allowed up to and including the deadline. Refund is allowed only strictly after the deadline and only for Pending or RevisionRequested milestones. | Pass |
| Auto-release | Allowed only after `submitted_at + 3 days` on a Submitted milestone. Any caller can trigger it, but funds always go to the stored freelancer. | Pass |
| Dispute resolution | Only the stored resolver can resolve. Split amounts must be non-negative and sum exactly to the milestone amount. Dispute count decrements and cannot underflow. | Pass |
| Cancellation | Direct cancel only in Created or Accepted; mutual request/approve only in Active when all milestones are Pending and no dispute is open. Escrow is refunded using the agreement's computed balance. | Pass |
| Scope changes | Requires both client and freelancer approval; stale proposals are rejected and do not block new ones; client pays the exact gap for increases; decreases refund the difference; totals cannot go below already-terminal amounts. | Pass by tests |
| Accounting | Every release, refund, split, and cancellation updates cumulative totals with checked arithmetic. Escrow = deposited - released - refunded, and a negative result returns an error. State is saved before token transfers. | Pass |
| Reentrancy | Every state-changing function takes a contract-wide lock first. Failed calls revert, releasing the lock. | Pass |
| TTL and storage | Instance TTL is renewed on every public function. Persistent records are renewed on reads and writes. Threshold 1,000,000 ledgers, extend to 3,000,000 ledgers (below Testnet maximum 3,110,400). | Pass |
| Overflow | Amount arithmetic uses checked operations and returns `Overflow`. | Pass |
| Admin and upgrade | No admin, pause, or upgrade entry point exists. | Pass |

### Verified on Stellar Testnet (Agreement #3)

All seven transactions succeeded. The release transaction
`281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f` called
`approve_milestone(3, 0)` and moved 5,000,000 stroops (0.5 XLM) to the
freelancer. The on-chain state after release showed Agreement #3 Active,
Milestone 1 Released with 1 revision, Milestone 2 Pending at 0.5 XLM, and
0.5 XLM still in escrow. A simulated duplicate resubmission after release
returned contract error #2 (`InvalidState`).

## Frontend and secret checks performed

| Area | What was checked | Result |
| --- | --- | --- |
| Key handling | The frontend never asks for or stores a private key or recovery phrase. All signing is requested from Freighter through `@stellar/varial-sdk`. | Pass |
| Network enforcement | Configuration accepts only the Stellar Testnet passphrase. The wallet hook marks any other network as not Testnet and blocks action eligibility. | Pass |
| Configuration | Only `NEXT_PUBLIC_*` values are used (contract ID, RPC URL, passphrase, XLM SAC ID). `.env.local` is git-ignored; `.env.example` contains only public Testnet values. | Pass |
| Secret scan | A repository scan found no private keys, seed phrases, or API secrets. No secrets are committed. | Pass |
| Transaction flow | Each action simulates first, requests one Freighter signature, submits, and polls the result. Pending, failed, rejected, and confirmed states show the hash where available. | Pass |
| Input validation | Address format, 64-hex hashes, XLM amounts (up to 7 decimals), milestone sums, deadline range, and party differences are checked before signing. | Pass |
| Local storage | Discovery records, pending creation recovery, and the sync cursor are scoped by contract ID and network passphrase. No sensitive data is stored. | Pass |

## Observations (low and informational)

| ID | Severity | Observation | Impact | Recommendation |
| --- | --- | --- | --- | --- |
| L-1 | Low | `refund_expired_milestone` is permissionless and has no grace period. A third party can refund a Pending or RevisionRequested milestone immediately after the deadline passes. | Freelancer loses the milestone if they submit at the last moment. This is documented in the README and contract comments. | Keep the documented rule, or consider a short grace period before refunds open. Requires user approval to change contract logic. |
| L-2 | Low | A revision request clears the previous `submission_hash` (the milestone keeps `revision_count`, `feedback_hash`, and timestamps). | The first submission hash is not kept in contract state; it is still visible in historical events/transactions. No fund risk. | Keep off-chain records or emit the old hash in the revision event in a future version. |
| I-1 | Informational | Hashes are 32-byte commitments. The contract does not check that a hash is non-zero or that it follows a specific document format. | A party can commit to any 32-byte value. The frontend validates 64 hexadecimal characters. No fund risk. | Define a hash standard (for example SHA-256 of a canonical JSON manifest) in the UI and docs. |
| I-2 | Informational | The resolver is a single address agreed at creation with no stake or availability rule. | If the resolver is unavailable, the dispute stays open until the mutual path is used. The mutual path is in the contract but not in the frontend UI. | Build the mutual-resolution UI and publish resolver expectations. |
| I-3 | Informational | Tokens sent directly to the contract address are not credited to any agreement and cannot be recovered. | Accidental direct transfers can be lost. This is documented. | Add a warning to docs; no contract change proposed. |
| I-4 | Informational | Scope-change functions exist in the contract and are tested, but there is no frontend UI. | Users cannot use scope changes from the app yet. | Build UI in a future version after user feedback. |
| I-5 | Informational | Pending-creation recovery is stored only for the current browser tab. | Recovery can be lost on reload or tab close. The hash may still be checked with the explorer. | Persist recovery in session/local storage with expiry in a future version. |
| I-6 | Informational | No admin or upgrade function exists. | A future bug cannot be patched in the deployed contract; a new deployment would be needed. | This is an intentional trust choice. Keep it and document new deployments clearly. |
| I-7 | Informational | No independent audit, fuzzing, or formal verification was performed. Production use with real funds would need an external audit. | Unknown issues could remain. | Commission an audit before Mainnet or real-funds use. |
| I-8 | Informational | Dependency vulnerability scan was not performed in this review. | A dependency issue could exist. | Run `npm audit`, `cargo audit`, and review upgrades before production. |
| I-9 | Informational | Escrow is in XLM only, which has a floating fiat value. | Contract value can change between agreement creation and release. | Add stablecoin support in a future version. |

## What was not reviewed

- Independent penetration testing of the web app or browser extension.
- Key management and security of the Freighter wallet itself.
- Stellar Core, Soroban host, or XLM SAC implementation.
- Legal or regulatory compliance in any jurisdiction.
- Mainnet deployment parameters or costs.
- The external websites shown in the demo (Stellar Expert).

## Recommended next steps before real-funds use

1. Commission an independent audit of the contract and frontend.
2. Run dependency audits and resolve findings.
3. Add the mutual dispute resolution UI and scope-change UI, or remove them
   from user-facing claims until built.
4. Decide on stablecoin support and a grace period for expired refunds.
5. Test all remaining flows with real Testnet transactions (auto-release,
   refund, cancellation, dispute) using a dedicated test agreement.
