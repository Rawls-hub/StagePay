# StagePay Soroban contract

StagePay is a freelance milestone escrow platform built on Stellar. This
workspace contains the StagePay Soroban smart contract.

## Contract overview

The contract manages milestone-based escrow agreements. A client creates an
agreement with a freelancer, a resolver, a total amount, and 1-20 milestones.
Each milestone has an amount, a deliverable hash, and a deadline. Funds are
deposited via `fund`, and milestones move through submission, revision, and
approval. Scope changes and disputes are supported. Permissionless helpers allow
auto-release and expired-milestone refunds after deadlines.

## Architecture

- Language: Rust.
- Framework: Soroban SDK v30.
- Workspace: Cargo workspace rooted at `contracts/Cargo.toml`, with the
  contract in `contracts/contracts/stagepay`.
- Source files: `src/lib.rs` (entry points), `src/types.rs`, `src/error.rs`,
  `src/test.rs`.

## Entry points and functionality

Reads:

- `token` — configured token address.
- `get_agreement` — agreement record by ID.
- `get_milestone` — single milestone.
- `get_milestones` — all milestones for an agreement.
- `get_scope_change` — a scope proposal by ID.
- `get_pending_scope` — pending scope proposal, if any.
- `get_cancel_request` — pending cancel request, if any.
- `get_dispute` — a dispute by milestone index.
- `get_accounting` — per-agreement accounting.

Lifecycle and milestones:

- `create_agreement` — create an agreement (client auth).
- `accept_agreement` — freelancer accepts.
- `fund` — deposit funds into escrow.
- `submit_milestone` — freelancer submits a milestone.
- `request_revision` — request a revision with feedback.
- `approve_milestone` — client approves and releases funds.
- `claim_auto_release` — permissionless release after the 3-day review period.
- `refund_expired_milestone` — permissionless refund strictly after the deadline
  for a Pending or RevisionRequested milestone.

Cancellation:

- `request_cancel`, `approve_cancel`, `withdraw_cancel`, `cancel_agreement`.

Scope changes:

- `propose_scope_change`, `approve_scope_change`, `fund_scope_change`,
  `reject_scope_change`.

Disputes:

- `open_dispute` (either party before the review deadline),
  `resolve_dispute` (resolver), `resolve_dispute_mutual` (both parties sign).

Constructor:

- `__constructor(env, token)` — stores the token address. The contract is
  deployed with the official Stellar Testnet XLM Stellar Asset Contract.

## Build and test

Run from the `contracts/` directory:

```sh
stellar contract build   # build to WebAssembly
cargo test               # run contract unit tests
```

Verified: `stellar contract build` completes successfully and `cargo test`
passes (145 tests).

## Testnet deployment

- Network: Stellar Testnet.
- Contract ID (currently deployed): `CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB`.
- Verified via `stellar contract info interface` against Testnet.
- Constructor requires the official Testnet network ID and the official
  Testnet XLM Stellar Asset Contract address
  (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`).

## Notes

- No admin, pause, or upgrade function exists.
- `get_accounting.contract_token_balance` is the token balance of the whole
  contract across all agreements, not one agreement's escrow.
- Tokens sent directly to the contract address are not credited and cannot be
  recovered.
