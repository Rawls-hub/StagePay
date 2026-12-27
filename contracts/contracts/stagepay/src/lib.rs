#![no_std]
//! StagePay: milestone escrow with scope protection on Stellar (Soroban).
//!
//! Funds are held in the official XLM Stellar Asset Contract (SAC) on Stellar
//! Testnet. The token address and the network are both checked at contract
//! construction. All amounts are in stroops (i128).
//!
//! Behaviour notes:
//! - Every milestone deadline must be later than the current ledger time and
//!   at most `MAX_DEADLINE_HORIZON` seconds ahead (90 days). This keeps every
//!   deadline inside the persistent storage TTL window with margin. The TTL
//!   extension targets are 3,000,000 ledgers, below the Testnet maximum of
//!   3,110,400 ledgers.
//! - Every public function renews the contract instance TTL and the TTL of the
//!   records it reads or writes.
//! - `claim_auto_release` and `refund_expired_milestone` are permissionless.
//!   Anyone can call them, but they only pay the stored freelancer or client.
//!   A third party can call `refund_expired_milestone` at any time after a
//!   milestone deadline passes. Freelancers should submit well before the
//!   deadline. A deadline extension needs a scope change before the deadline.
//! - Tokens sent directly to the contract address (not through `fund` or
//!   `fund_scope_change`) are not credited to any agreement and cannot be
//!   recovered.

use soroban_sdk::{
    contract, contractevent, contractimpl, token, Address, BytesN, Env, MuxedAddress, Vec,
};

mod error;
mod test;
mod types;

pub use error::Error;
pub use types::*;

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgreementCreated {
    #[topic]
    pub agreement_id: u64,
    pub client: Address,
    pub freelancer: Address,
    pub total_amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgreementAccepted {
    #[topic]
    pub agreement_id: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Funded {
    #[topic]
    pub agreement_id: u64,
    pub amount: i128,
    pub total_deposited: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgreementCancelled {
    #[topic]
    pub agreement_id: u64,
    pub refunded: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CancelRequested {
    #[topic]
    pub agreement_id: u64,
    pub requester: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CancelWithdrawn {
    #[topic]
    pub agreement_id: u64,
    pub requester: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneSubmitted {
    #[topic]
    pub agreement_id: u64,
    pub index: u32,
    pub submitted_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RevisionRequested {
    #[topic]
    pub agreement_id: u64,
    pub index: u32,
    pub revision_count: u32,
    pub deadline: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneReleased {
    #[topic]
    pub agreement_id: u64,
    pub index: u32,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneAutoReleased {
    #[topic]
    pub agreement_id: u64,
    pub index: u32,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneRefunded {
    #[topic]
    pub agreement_id: u64,
    pub index: u32,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScopeProposed {
    #[topic]
    pub agreement_id: u64,
    pub proposal_id: u32,
    pub proposer: Address,
    pub new_total: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScopeApproved {
    #[topic]
    pub agreement_id: u64,
    pub proposal_id: u32,
    pub approver: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScopeAwaitingFunding {
    #[topic]
    pub agreement_id: u64,
    pub proposal_id: u32,
    pub gap: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScopeApplied {
    #[topic]
    pub agreement_id: u64,
    pub proposal_id: u32,
    pub new_total: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScopeRejected {
    #[topic]
    pub agreement_id: u64,
    pub proposal_id: u32,
    pub rejecter: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScopeStaleRejected {
    #[topic]
    pub agreement_id: u64,
    pub proposal_id: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DisputeOpened {
    #[topic]
    pub agreement_id: u64,
    pub index: u32,
    pub opener: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DisputeResolved {
    #[topic]
    pub agreement_id: u64,
    pub index: u32,
    pub client_amount: i128,
    pub freelancer_amount: i128,
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

/// Renew the contract instance TTL. Call at the start of every public function.
fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn get_token(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Token)
        .ok_or(Error::NotFound)
}

fn load_agreement(env: &Env, id: u64) -> Result<Agreement, Error> {
    let key = DataKey::Agreement(id);
    let ag: Agreement = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    Ok(ag)
}

fn save_agreement(env: &Env, ag: &Agreement) {
    let key = DataKey::Agreement(ag.id);
    env.storage().persistent().set(&key, ag);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn load_milestones(env: &Env, id: u64) -> Result<Vec<Milestone>, Error> {
    let key = DataKey::Milestones(id);
    let ms: Vec<Milestone> = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    Ok(ms)
}

fn save_milestones(env: &Env, id: u64, ms: &Vec<Milestone>) {
    let key = DataKey::Milestones(id);
    env.storage().persistent().set(&key, ms);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn load_scope(env: &Env, id: u64, proposal_id: u32) -> Result<ScopeChange, Error> {
    let key = DataKey::ScopeChange(id, proposal_id);
    let sc: ScopeChange = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    Ok(sc)
}

fn save_scope(env: &Env, id: u64, sc: &ScopeChange) {
    let key = DataKey::ScopeChange(id, sc.id);
    env.storage().persistent().set(&key, sc);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn load_dispute(env: &Env, id: u64, index: u32) -> Result<Dispute, Error> {
    let key = DataKey::Dispute(id, index);
    let d: Dispute = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    Ok(d)
}

fn save_dispute(env: &Env, id: u64, index: u32, d: &Dispute) {
    let key = DataKey::Dispute(id, index);
    env.storage().persistent().set(&key, d);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

// ---------------------------------------------------------------------------
// Reentrancy lock and token transfers
// ---------------------------------------------------------------------------

/// Take the contract-wide reentrancy lock. Every state-changing exported
/// function takes it first. Soroban rolls back storage changes when a call
/// returns an error, so the lock is released if the call fails.
fn lock(env: &Env) -> Result<(), Error> {
    let key = DataKey::ReentrancyLock;
    let locked: bool = env.storage().instance().get(&key).unwrap_or(false);
    if locked {
        return Err(Error::Reentrancy);
    }
    env.storage().instance().set(&key, &true);
    Ok(())
}

/// Release the reentrancy lock on a successful return path.
fn unlock(env: &Env) {
    env.storage()
        .instance()
        .set(&DataKey::ReentrancyLock, &false);
}

/// Pull tokens from `from` into the contract. Only called while the lock is
/// held and after the updated accounting state is saved.
fn transfer_in(env: &Env, from: &Address, amount: i128) -> Result<(), Error> {
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    let token_addr = get_token(env)?;
    let client = token::TokenClient::new(env, &token_addr);
    let to = MuxedAddress::from(env.current_contract_address());
    client.transfer(from, &to, &amount);
    Ok(())
}

/// Send tokens from the contract to `to`. Only called while the lock is held
/// and after the updated accounting state is saved.
fn transfer_out(env: &Env, to: &Address, amount: i128) -> Result<(), Error> {
    if amount <= 0 {
        return Ok(());
    }
    let token_addr = get_token(env)?;
    let client = token::TokenClient::new(env, &token_addr);
    let from = env.current_contract_address();
    let to_muxed = MuxedAddress::from(to.clone());
    client.transfer(&from, &to_muxed, &amount);
    Ok(())
}

// ---------------------------------------------------------------------------
// Accounting helpers
// ---------------------------------------------------------------------------

/// Per-agreement escrow: total_deposited - released_total - refunded_total.
/// Returns an error if the result would be negative.
fn escrow_of(ag: &Agreement) -> Result<i128, Error> {
    let value = ag
        .total_deposited
        .checked_sub(ag.released_total)
        .ok_or(Error::Overflow)?
        .checked_sub(ag.refunded_total)
        .ok_or(Error::Overflow)?;
    if value < 0 {
        return Err(Error::InvalidAccounting);
    }
    Ok(value)
}

fn close_if_done(ag: &mut Agreement) {
    if ag.terminal_count == ag.milestone_count {
        ag.status = if ag.refunded_total == 0 {
            AgreementStatus::Completed
        } else {
            AgreementStatus::Cancelled
        };
        ag.cancel_requester = None;
    }
}

/// Update counters for a full release. Does not transfer tokens.
fn account_release(ag: &mut Agreement, amount: i128) -> Result<(), Error> {
    ag.released_total = ag
        .released_total
        .checked_add(amount)
        .ok_or(Error::Overflow)?;
    ag.terminal_amount_total = ag
        .terminal_amount_total
        .checked_add(amount)
        .ok_or(Error::Overflow)?;
    ag.terminal_count = ag.terminal_count.checked_add(1).ok_or(Error::Overflow)?;
    close_if_done(ag);
    Ok(())
}

/// Update counters for a refund. Does not transfer tokens.
fn account_refund(ag: &mut Agreement, amount: i128) -> Result<(), Error> {
    ag.refunded_total = ag
        .refunded_total
        .checked_add(amount)
        .ok_or(Error::Overflow)?;
    ag.terminal_amount_total = ag
        .terminal_amount_total
        .checked_add(amount)
        .ok_or(Error::Overflow)?;
    ag.terminal_count = ag.terminal_count.checked_add(1).ok_or(Error::Overflow)?;
    close_if_done(ag);
    Ok(())
}

/// Reject an open scope proposal when an agreement is cancelled or closed.
fn reject_pending_scope(
    env: &Env,
    ag: &mut Agreement,
    rejecter: Option<&Address>,
) -> Result<(), Error> {
    if let Some(pid) = ag.pending_scope_id {
        if let Ok(mut sc) = load_scope(env, ag.id, pid) {
            if sc.status == ScopeStatus::Pending
                || sc.status == ScopeStatus::ApprovedAwaitingFunding
            {
                sc.status = ScopeStatus::Rejected;
                save_scope(env, ag.id, &sc);
                if let Some(rejecter) = rejecter {
                    ScopeRejected {
                        agreement_id: ag.id,
                        proposal_id: pid,
                        rejecter: rejecter.clone(),
                    }
                    .publish(env);
                }
            }
        }
        ag.pending_scope_id = None;
    }
    Ok(())
}

fn reject_pending_scope_if_terminal(env: &Env, ag: &mut Agreement) -> Result<(), Error> {
    if ag.status == AgreementStatus::Completed || ag.status == AgreementStatus::Cancelled {
        reject_pending_scope(env, ag, None)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Deadline and scope-change helpers
// ---------------------------------------------------------------------------

/// A deadline must be later than now and at most now + MAX_DEADLINE_HORIZON.
fn check_deadline(now: u64, deadline: u64) -> Result<(), Error> {
    if deadline <= now {
        return Err(Error::InvalidDeadline);
    }
    let latest = now
        .checked_add(MAX_DEADLINE_HORIZON)
        .ok_or(Error::Overflow)?;
    if deadline > latest {
        return Err(Error::InvalidDeadline);
    }
    Ok(())
}

fn validate_scope_targets(
    ag: &Agreement,
    ms: &Vec<Milestone>,
    edits: &Vec<MilestoneEdit>,
    new_milestones: &Vec<MilestoneInput>,
    now: u64,
) -> Result<i128, Error> {
    let count = ms.len();
    let total_after = count
        .checked_add(new_milestones.len())
        .ok_or(Error::Overflow)?;
    if total_after > MAX_MILESTONES {
        return Err(Error::TooManyMilestones);
    }
    if edits.len() == 0 && new_milestones.len() == 0 {
        return Err(Error::NothingToChange);
    }

    for i in 0..edits.len() {
        let e = edits.get(i).ok_or(Error::NotFound)?;
        if e.index >= count {
            return Err(Error::InvalidEdit);
        }
        if e.new_amount.is_none() && e.new_deadline.is_none() && e.new_deliverable_hash.is_none() {
            return Err(Error::NothingToChange);
        }
        if let Some(a) = e.new_amount {
            if a <= 0 {
                return Err(Error::InvalidAmount);
            }
        }
        if let Some(d) = e.new_deadline {
            check_deadline(now, d)?;
        }
        for j in 0..i {
            let prev = edits.get(j).ok_or(Error::NotFound)?;
            if prev.index == e.index {
                return Err(Error::InvalidEdit);
            }
        }
        let m = ms.get(e.index).ok_or(Error::NotFound)?;
        if m.status != MilestoneStatus::Pending {
            return Err(Error::ProposalStale);
        }
        if m.deadline <= now && e.new_deadline.is_none() {
            return Err(Error::InvalidDeadline);
        }
    }

    for i in 0..new_milestones.len() {
        let n = new_milestones.get(i).ok_or(Error::NotFound)?;
        if n.amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        check_deadline(now, n.deadline)?;
    }

    let mut new_total: i128 = 0;
    for i in 0..count {
        let m = ms.get(i).ok_or(Error::NotFound)?;
        let mut amount = m.amount;
        for j in 0..edits.len() {
            let e = edits.get(j).ok_or(Error::NotFound)?;
            if e.index == i {
                if let Some(a) = e.new_amount {
                    amount = a;
                }
            }
        }
        new_total = new_total.checked_add(amount).ok_or(Error::Overflow)?;
    }
    for i in 0..new_milestones.len() {
        let n = new_milestones.get(i).ok_or(Error::NotFound)?;
        new_total = new_total.checked_add(n.amount).ok_or(Error::Overflow)?;
    }
    if new_total <= 0 {
        return Err(Error::InvalidAmount);
    }
    if new_total < ag.terminal_amount_total {
        return Err(Error::InvalidAmount);
    }
    Ok(new_total)
}

fn apply_scope(
    env: &Env,
    ag: &mut Agreement,
    ms: &mut Vec<Milestone>,
    sc: &ScopeChange,
) -> Result<(), Error> {
    let now = env.ledger().timestamp();
    let new_total = validate_scope_targets(ag, ms, &sc.edits, &sc.new_milestones, now)?;
    if new_total != sc.new_total {
        return Err(Error::ProposalStale);
    }
    for i in 0..sc.edits.len() {
        let e = sc.edits.get(i).ok_or(Error::NotFound)?;
        let mut m = ms.get(e.index).ok_or(Error::NotFound)?;
        if let Some(a) = e.new_amount {
            m.amount = a;
        }
        if let Some(d) = e.new_deadline {
            m.deadline = d;
        }
        if let Some(h) = e.new_deliverable_hash {
            m.deliverable_hash = h;
        }
        ms.set(e.index, m);
    }
    for i in 0..sc.new_milestones.len() {
        let n = sc.new_milestones.get(i).ok_or(Error::NotFound)?;
        ms.push_back(Milestone {
            amount: n.amount,
            deliverable_hash: n.deliverable_hash,
            deadline: n.deadline,
            status: MilestoneStatus::Pending,
            submission_hash: None,
            submitted_at: 0,
            revision_count: 0,
            feedback_hash: None,
            revision_requested_at: 0,
        });
    }
    ag.milestone_count = ms.len();
    ag.total_amount = new_total;
    Ok(())
}

/// Required escrow for a proposed total: new_total minus amounts of terminal milestones.
fn required_escrow(ag: &Agreement, new_total: i128) -> Result<i128, Error> {
    new_total
        .checked_sub(ag.terminal_amount_total)
        .ok_or(Error::Overflow)
}

/// A proposal is stale when it is no longer pending, or when re-validating its
/// targets or total fails. Stale proposals do not block new proposals.
fn is_proposal_stale(ag: &Agreement, ms: &Vec<Milestone>, sc: &ScopeChange, now: u64) -> bool {
    if sc.status != ScopeStatus::Pending && sc.status != ScopeStatus::ApprovedAwaitingFunding {
        return true;
    }
    match validate_scope_targets(ag, ms, &sc.edits, &sc.new_milestones, now) {
        Ok(total) => total != sc.new_total,
        Err(_) => true,
    }
}

fn settle_dispute(
    env: &Env,
    ag: &mut Agreement,
    id: u64,
    index: u32,
    outcome: DisputeOutcome,
) -> Result<(), Error> {
    let mut ms = load_milestones(env, id)?;
    let mut m = ms.get(index).ok_or(Error::NotFound)?;
    if m.status != MilestoneStatus::Disputed {
        return Err(Error::NoDispute);
    }
    let mut d = load_dispute(env, id, index)?;
    let amount = m.amount;
    let (client_amount, freelancer_amount) = match outcome {
        DisputeOutcome::Release => (0i128, amount),
        DisputeOutcome::Refund => (amount, 0i128),
        DisputeOutcome::Split(c, f) => {
            if c < 0 || f < 0 {
                return Err(Error::InvalidSplit);
            }
            let sum = c.checked_add(f).ok_or(Error::Overflow)?;
            if sum != amount {
                return Err(Error::InvalidSplit);
            }
            (c, f)
        }
    };
    let now = env.ledger().timestamp();
    d.resolved = true;
    d.client_amount = client_amount;
    d.freelancer_amount = freelancer_amount;
    d.resolved_at = now;
    m.status = if client_amount == 0 {
        MilestoneStatus::Released
    } else if freelancer_amount == 0 {
        MilestoneStatus::Refunded
    } else {
        MilestoneStatus::Split
    };
    ms.set(index, m);

    ag.open_disputes = ag.open_disputes.checked_sub(1).ok_or(Error::Overflow)?;
    ag.released_total = ag
        .released_total
        .checked_add(freelancer_amount)
        .ok_or(Error::Overflow)?;
    ag.refunded_total = ag
        .refunded_total
        .checked_add(client_amount)
        .ok_or(Error::Overflow)?;
    ag.terminal_amount_total = ag
        .terminal_amount_total
        .checked_add(amount)
        .ok_or(Error::Overflow)?;
    ag.terminal_count = ag.terminal_count.checked_add(1).ok_or(Error::Overflow)?;
    close_if_done(ag);
    reject_pending_scope_if_terminal(env, ag)?;

    // Persist updated state before any external token call.
    save_dispute(env, id, index, &d);
    save_milestones(env, id, &ms);
    save_agreement(env, ag);

    if freelancer_amount > 0 {
        transfer_out(env, &ag.freelancer, freelancer_amount)?;
    }
    if client_amount > 0 {
        transfer_out(env, &ag.client, client_amount)?;
    }
    DisputeResolved {
        agreement_id: id,
        index,
        client_amount,
        freelancer_amount,
    }
    .publish(env);
    Ok(())
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct StagePay;

#[contractimpl]
impl StagePay {
    /// Runs once at deploy. Enforces the Stellar Testnet network and the
    /// official Testnet XLM SAC address. No other token is accepted.
    pub fn __constructor(env: Env, token: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Token) {
            return Err(Error::InvalidState);
        }
        let expected_network = BytesN::from_array(&env, &TESTNET_NETWORK_ID);
        if env.ledger().network_id() != expected_network {
            return Err(Error::UnsupportedNetwork);
        }
        let expected_token = Address::from_str(&env, TESTNET_XLM_SAC);
        if token != expected_token {
            return Err(Error::InvalidToken);
        }
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage()
            .instance()
            .set(&DataKey::NextAgreementId, &0u64);
        env.storage()
            .instance()
            .set(&DataKey::ReentrancyLock, &false);
        extend_instance(&env);
        Ok(())
    }

    // ----- Views -----

    pub fn token(env: Env) -> Result<Address, Error> {
        extend_instance(&env);
        get_token(&env)
    }

    pub fn get_agreement(env: Env, id: u64) -> Result<Agreement, Error> {
        extend_instance(&env);
        load_agreement(&env, id)
    }

    pub fn get_milestone(env: Env, id: u64, index: u32) -> Result<Milestone, Error> {
        extend_instance(&env);
        let ms = load_milestones(&env, id)?;
        ms.get(index).ok_or(Error::NotFound)
    }

    pub fn get_milestones(env: Env, id: u64) -> Result<Vec<Milestone>, Error> {
        extend_instance(&env);
        load_milestones(&env, id)
    }

    pub fn get_scope_change(env: Env, id: u64, proposal_id: u32) -> Result<ScopeChange, Error> {
        extend_instance(&env);
        load_scope(&env, id, proposal_id)
    }

    pub fn get_pending_scope(env: Env, id: u64) -> Result<Option<ScopeChange>, Error> {
        extend_instance(&env);
        let ag = load_agreement(&env, id)?;
        match ag.pending_scope_id {
            Some(pid) => Ok(Some(load_scope(&env, id, pid)?)),
            None => Ok(None),
        }
    }

    pub fn get_cancel_request(env: Env, id: u64) -> Result<Option<Address>, Error> {
        extend_instance(&env);
        let ag = load_agreement(&env, id)?;
        Ok(ag.cancel_requester)
    }

    pub fn get_dispute(env: Env, id: u64, index: u32) -> Result<Dispute, Error> {
        extend_instance(&env);
        load_dispute(&env, id, index)
    }

    /// Per-agreement accounting. `contract_token_balance` is the whole
    /// contract's token balance across all agreements, not this agreement's
    /// escrow. `escrow_balance` is this agreement's own balance.
    pub fn get_accounting(env: Env, id: u64) -> Result<Accounting, Error> {
        extend_instance(&env);
        let ag = load_agreement(&env, id)?;
        let escrow_balance = escrow_of(&ag)?;
        let token_addr = get_token(&env)?;
        let contract_token_balance =
            token::TokenClient::new(&env, &token_addr).balance(&env.current_contract_address());
        let outstanding_obligations = ag
            .total_amount
            .checked_sub(ag.terminal_amount_total)
            .ok_or(Error::Overflow)?;
        Ok(Accounting {
            total_amount: ag.total_amount,
            total_deposited: ag.total_deposited,
            released_total: ag.released_total,
            refunded_total: ag.refunded_total,
            escrow_balance,
            contract_token_balance,
            outstanding_obligations,
        })
    }

    // ----- Agreement lifecycle -----

    pub fn create_agreement(
        env: Env,
        client: Address,
        freelancer: Address,
        resolver: Address,
        total_amount: i128,
        milestones: Vec<MilestoneInput>,
    ) -> Result<u64, Error> {
        extend_instance(&env);
        lock(&env)?;
        client.require_auth();
        let now = env.ledger().timestamp();
        if client == freelancer || resolver == client || resolver == freelancer {
            return Err(Error::InvalidParties);
        }
        if total_amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let count = milestones.len();
        if count == 0 {
            return Err(Error::NoMilestones);
        }
        if count > MAX_MILESTONES {
            return Err(Error::TooManyMilestones);
        }
        let mut sum: i128 = 0;
        let mut stored: Vec<Milestone> = Vec::new(&env);
        for i in 0..count {
            let m = milestones.get(i).ok_or(Error::NotFound)?;
            if m.amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            check_deadline(now, m.deadline)?;
            sum = sum.checked_add(m.amount).ok_or(Error::Overflow)?;
            stored.push_back(Milestone {
                amount: m.amount,
                deliverable_hash: m.deliverable_hash,
                deadline: m.deadline,
                status: MilestoneStatus::Pending,
                submission_hash: None,
                submitted_at: 0,
                revision_count: 0,
                feedback_hash: None,
                revision_requested_at: 0,
            });
        }
        if sum != total_amount {
            return Err(Error::SumMismatch);
        }
        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextAgreementId)
            .unwrap_or(0);
        let next_id = id.checked_add(1).ok_or(Error::Overflow)?;
        env.storage()
            .instance()
            .set(&DataKey::NextAgreementId, &next_id);
        let ag = Agreement {
            id,
            client: client.clone(),
            freelancer: freelancer.clone(),
            resolver,
            total_amount,
            total_deposited: 0,
            released_total: 0,
            refunded_total: 0,
            terminal_amount_total: 0,
            status: AgreementStatus::Created,
            milestone_count: count,
            terminal_count: 0,
            open_disputes: 0,
            scope_count: 0,
            pending_scope_id: None,
            cancel_requester: None,
            created_at: now,
            accepted_at: 0,
        };
        save_agreement(&env, &ag);
        save_milestones(&env, id, &stored);
        unlock(&env);
        AgreementCreated {
            agreement_id: id,
            client,
            freelancer,
            total_amount,
        }
        .publish(&env);
        Ok(id)
    }

    pub fn accept_agreement(env: Env, id: u64) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Created {
            return Err(Error::InvalidState);
        }
        ag.freelancer.require_auth();
        ag.status = AgreementStatus::Accepted;
        ag.accepted_at = env.ledger().timestamp();
        save_agreement(&env, &ag);
        unlock(&env);
        AgreementAccepted { agreement_id: id }.publish(&env);
        Ok(())
    }

    pub fn fund(env: Env, id: u64, amount: i128) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Accepted {
            return Err(Error::InvalidState);
        }
        ag.client.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let new_dep = ag
            .total_deposited
            .checked_add(amount)
            .ok_or(Error::Overflow)?;
        if new_dep > ag.total_amount {
            return Err(Error::OverFunded);
        }
        ag.total_deposited = new_dep;
        if ag.total_deposited == ag.total_amount {
            ag.status = AgreementStatus::Active;
        }
        // Persist updated accounting before the token transfer.
        save_agreement(&env, &ag);
        transfer_in(&env, &ag.client, amount)?;
        unlock(&env);
        Funded {
            agreement_id: id,
            amount,
            total_deposited: new_dep,
        }
        .publish(&env);
        Ok(())
    }

    /// Cancel before funding starts. Either party may call this in Created or
    /// Accepted. Refunds the agreement's actual escrow balance to the client.
    pub fn cancel_agreement(env: Env, actor: Address, id: u64) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        actor.require_auth();
        if actor != ag.client && actor != ag.freelancer {
            return Err(Error::NotAuthorized);
        }
        if ag.status != AgreementStatus::Created && ag.status != AgreementStatus::Accepted {
            return Err(Error::InvalidState);
        }
        let refund = escrow_of(&ag)?;
        if refund > 0 {
            ag.refunded_total = ag
                .refunded_total
                .checked_add(refund)
                .ok_or(Error::Overflow)?;
        }
        let mut ms = load_milestones(&env, id)?;
        for i in 0..ms.len() {
            let mut m = ms.get(i).ok_or(Error::NotFound)?;
            m.status = MilestoneStatus::Refunded;
            ms.set(i, m);
        }
        ag.terminal_count = ag.milestone_count;
        ag.terminal_amount_total = ag.total_amount;
        ag.cancel_requester = None;
        ag.status = AgreementStatus::Cancelled;
        reject_pending_scope(&env, &mut ag, Some(&actor))?;
        save_milestones(&env, id, &ms);
        save_agreement(&env, &ag);
        transfer_out(&env, &ag.client, refund)?;
        unlock(&env);
        AgreementCancelled {
            agreement_id: id,
            refunded: refund,
        }
        .publish(&env);
        Ok(())
    }

    /// First step of mutual cancellation in Active. Either party may request.
    /// A request can be withdrawn with `withdraw_cancel`. Submitting a
    /// milestone clears a pending cancel request automatically.
    pub fn request_cancel(env: Env, actor: Address, id: u64) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        actor.require_auth();
        if actor != ag.client && actor != ag.freelancer {
            return Err(Error::NotAuthorized);
        }
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        if ag.cancel_requester.is_some() {
            return Err(Error::InvalidState);
        }
        if ag.open_disputes > 0 {
            return Err(Error::DisputeOpen);
        }
        let ms = load_milestones(&env, id)?;
        for i in 0..ms.len() {
            let m = ms.get(i).ok_or(Error::NotFound)?;
            if m.status != MilestoneStatus::Pending {
                return Err(Error::InvalidState);
            }
        }
        ag.cancel_requester = Some(actor.clone());
        save_agreement(&env, &ag);
        unlock(&env);
        CancelRequested {
            agreement_id: id,
            requester: actor,
        }
        .publish(&env);
        Ok(())
    }

    /// Withdraw a pending cancellation request. Only the requester may call.
    pub fn withdraw_cancel(env: Env, actor: Address, id: u64) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        actor.require_auth();
        if actor != ag.client && actor != ag.freelancer {
            return Err(Error::NotAuthorized);
        }
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        match ag.cancel_requester.clone() {
            Some(requester) if requester == actor => {}
            _ => return Err(Error::NotAuthorized),
        }
        ag.cancel_requester = None;
        save_agreement(&env, &ag);
        unlock(&env);
        CancelWithdrawn {
            agreement_id: id,
            requester: actor,
        }
        .publish(&env);
        Ok(())
    }

    /// Second step of mutual cancellation in Active. The other party must call.
    /// Any open scope proposal is rejected and cleared.
    pub fn approve_cancel(env: Env, actor: Address, id: u64) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        actor.require_auth();
        if actor != ag.client && actor != ag.freelancer {
            return Err(Error::NotAuthorized);
        }
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        let requester = ag.cancel_requester.clone().ok_or(Error::InvalidState)?;
        if requester == actor {
            return Err(Error::NotAuthorized);
        }
        if ag.open_disputes > 0 {
            return Err(Error::DisputeOpen);
        }
        let mut ms = load_milestones(&env, id)?;
        for i in 0..ms.len() {
            let m = ms.get(i).ok_or(Error::NotFound)?;
            if m.status != MilestoneStatus::Pending {
                return Err(Error::InvalidState);
            }
        }
        let escrow = escrow_of(&ag)?;
        if escrow > 0 {
            ag.refunded_total = ag
                .refunded_total
                .checked_add(escrow)
                .ok_or(Error::Overflow)?;
        }
        for i in 0..ms.len() {
            let mut m = ms.get(i).ok_or(Error::NotFound)?;
            m.status = MilestoneStatus::Refunded;
            ms.set(i, m);
        }
        ag.terminal_count = ag.milestone_count;
        ag.terminal_amount_total = ag.total_amount;
        ag.cancel_requester = None;
        ag.status = AgreementStatus::Cancelled;
        reject_pending_scope(&env, &mut ag, Some(&actor))?;
        save_milestones(&env, id, &ms);
        save_agreement(&env, &ag);
        transfer_out(&env, &ag.client, escrow)?;
        unlock(&env);
        AgreementCancelled {
            agreement_id: id,
            refunded: escrow,
        }
        .publish(&env);
        Ok(())
    }

    // ----- Milestones -----

    /// Submit work for a milestone. The freelancer must submit before the
    /// deadline. Any pending cancel request is cleared automatically.
    pub fn submit_milestone(
        env: Env,
        id: u64,
        index: u32,
        submission_hash: BytesN<32>,
    ) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        ag.freelancer.require_auth();
        let mut ms = load_milestones(&env, id)?;
        let mut m = ms.get(index).ok_or(Error::NotFound)?;
        if m.status != MilestoneStatus::Pending && m.status != MilestoneStatus::RevisionRequested {
            return Err(Error::InvalidState);
        }
        let now = env.ledger().timestamp();
        if now > m.deadline {
            return Err(Error::DeadlinePassed);
        }
        m.submission_hash = Some(submission_hash);
        m.submitted_at = now;
        m.status = MilestoneStatus::Submitted;
        ms.set(index, m);
        if ag.cancel_requester.is_some() {
            ag.cancel_requester = None;
            save_agreement(&env, &ag);
        }
        save_milestones(&env, id, &ms);
        unlock(&env);
        MilestoneSubmitted {
            agreement_id: id,
            index,
            submitted_at: now,
        }
        .publish(&env);
        Ok(())
    }

    pub fn request_revision(
        env: Env,
        id: u64,
        index: u32,
        feedback_hash: BytesN<32>,
    ) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        ag.client.require_auth();
        let mut ms = load_milestones(&env, id)?;
        let mut m = ms.get(index).ok_or(Error::NotFound)?;
        if m.status != MilestoneStatus::Submitted {
            return Err(Error::InvalidState);
        }
        let now = env.ledger().timestamp();
        let review_deadline = m
            .submitted_at
            .checked_add(REVIEW_PERIOD)
            .ok_or(Error::Overflow)?;
        if now >= review_deadline {
            return Err(Error::ReviewPeriodOver);
        }
        if m.revision_count >= MAX_REVISIONS {
            return Err(Error::RevisionLimitReached);
        }
        m.revision_count = m.revision_count.checked_add(1).ok_or(Error::Overflow)?;
        m.feedback_hash = Some(feedback_hash);
        m.revision_requested_at = now;
        m.submitted_at = 0;
        m.submission_hash = None;
        m.status = MilestoneStatus::RevisionRequested;
        let min_deadline = now.checked_add(REVISION_WINDOW).ok_or(Error::Overflow)?;
        if m.deadline < min_deadline {
            m.deadline = min_deadline;
        }
        let revision_count = m.revision_count;
        let deadline = m.deadline;
        ms.set(index, m);
        save_milestones(&env, id, &ms);
        unlock(&env);
        RevisionRequested {
            agreement_id: id,
            index,
            revision_count,
            deadline,
        }
        .publish(&env);
        Ok(())
    }

    pub fn approve_milestone(env: Env, id: u64, index: u32) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        ag.client.require_auth();
        let mut ms = load_milestones(&env, id)?;
        let mut m = ms.get(index).ok_or(Error::NotFound)?;
        if m.status != MilestoneStatus::Submitted {
            return Err(Error::InvalidState);
        }
        let amount = m.amount;
        m.status = MilestoneStatus::Released;
        ms.set(index, m);
        account_release(&mut ag, amount)?;
        reject_pending_scope_if_terminal(&env, &mut ag)?;
        // Persist updated state before the token transfer.
        save_milestones(&env, id, &ms);
        save_agreement(&env, &ag);
        transfer_out(&env, &ag.freelancer, amount)?;
        unlock(&env);
        MilestoneReleased {
            agreement_id: id,
            index,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Permissionless. Pays the freelancer only after the review period ends.
    /// The caller can be any address; funds always go to the stored freelancer.
    pub fn claim_auto_release(env: Env, id: u64, index: u32) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        let mut ms = load_milestones(&env, id)?;
        let mut m = ms.get(index).ok_or(Error::NotFound)?;
        if m.status != MilestoneStatus::Submitted {
            return Err(Error::InvalidState);
        }
        let now = env.ledger().timestamp();
        let review_deadline = m
            .submitted_at
            .checked_add(REVIEW_PERIOD)
            .ok_or(Error::Overflow)?;
        if now < review_deadline {
            return Err(Error::ReviewPeriodActive);
        }
        let amount = m.amount;
        m.status = MilestoneStatus::Released;
        ms.set(index, m);
        account_release(&mut ag, amount)?;
        reject_pending_scope_if_terminal(&env, &mut ag)?;
        save_milestones(&env, id, &ms);
        save_agreement(&env, &ag);
        transfer_out(&env, &ag.freelancer, amount)?;
        unlock(&env);
        MilestoneAutoReleased {
            agreement_id: id,
            index,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Permissionless. Refunds the client for a milestone that passed its
    /// deadline without a submission. Anyone can call this after the deadline
    /// (strictly after: now > deadline), so a freelancer should submit early.
    /// Never allowed on Submitted or Disputed milestones.
    pub fn refund_expired_milestone(env: Env, id: u64, index: u32) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        let mut ms = load_milestones(&env, id)?;
        let mut m = ms.get(index).ok_or(Error::NotFound)?;
        if m.status != MilestoneStatus::Pending && m.status != MilestoneStatus::RevisionRequested {
            return Err(Error::InvalidState);
        }
        let now = env.ledger().timestamp();
        if now <= m.deadline {
            return Err(Error::DeadlineNotPassed);
        }
        let amount = m.amount;
        m.status = MilestoneStatus::Refunded;
        ms.set(index, m);
        account_refund(&mut ag, amount)?;
        ag.cancel_requester = None;
        reject_pending_scope_if_terminal(&env, &mut ag)?;
        save_milestones(&env, id, &ms);
        save_agreement(&env, &ag);
        transfer_out(&env, &ag.client, amount)?;
        unlock(&env);
        MilestoneRefunded {
            agreement_id: id,
            index,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    // ----- Scope changes -----

    /// Propose a scope change. If the current pending proposal is stale (its
    /// targets changed), it is rejected automatically so it cannot block this
    /// new proposal.
    pub fn propose_scope_change(
        env: Env,
        actor: Address,
        id: u64,
        edits: Vec<MilestoneEdit>,
        new_milestones: Vec<MilestoneInput>,
    ) -> Result<u32, Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        actor.require_auth();
        if actor != ag.client && actor != ag.freelancer {
            return Err(Error::NotAuthorized);
        }
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        if ag.scope_count >= MAX_SCOPE_CHANGES {
            return Err(Error::TooManyScopeChanges);
        }
        let ms = load_milestones(&env, id)?;
        let now = env.ledger().timestamp();
        if let Some(existing_pid) = ag.pending_scope_id {
            let existing = load_scope(&env, id, existing_pid)?;
            if is_proposal_stale(&ag, &ms, &existing, now) {
                let mut stale = existing;
                stale.status = ScopeStatus::Rejected;
                save_scope(&env, id, &stale);
                ag.pending_scope_id = None;
                ScopeStaleRejected {
                    agreement_id: id,
                    proposal_id: existing_pid,
                }
                .publish(&env);
            } else {
                return Err(Error::ProposalPending);
            }
        }
        let new_total = validate_scope_targets(&ag, &ms, &edits, &new_milestones, now)?;
        let pid = ag.scope_count;
        let is_client = actor == ag.client;
        let sc = ScopeChange {
            id: pid,
            proposer: actor.clone(),
            edits,
            new_milestones,
            new_total,
            status: ScopeStatus::Pending,
            approved_by_client: is_client,
            approved_by_freelancer: !is_client,
            created_at: now,
        };
        save_scope(&env, id, &sc);
        ag.scope_count = ag.scope_count.checked_add(1).ok_or(Error::Overflow)?;
        ag.pending_scope_id = Some(pid);
        save_agreement(&env, &ag);
        unlock(&env);
        ScopeProposed {
            agreement_id: id,
            proposal_id: pid,
            proposer: actor,
            new_total,
        }
        .publish(&env);
        Ok(pid)
    }

    pub fn approve_scope_change(
        env: Env,
        actor: Address,
        id: u64,
        proposal_id: u32,
    ) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        actor.require_auth();
        if actor != ag.client && actor != ag.freelancer {
            return Err(Error::NotAuthorized);
        }
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        if ag.pending_scope_id != Some(proposal_id) {
            return Err(Error::NotFound);
        }
        let mut sc = load_scope(&env, id, proposal_id)?;
        if sc.status != ScopeStatus::Pending {
            return Err(Error::InvalidState);
        }
        if actor == ag.client {
            if sc.approved_by_client {
                return Err(Error::NotAuthorized);
            }
            sc.approved_by_client = true;
        } else {
            if sc.approved_by_freelancer {
                return Err(Error::NotAuthorized);
            }
            sc.approved_by_freelancer = true;
        }
        if !(sc.approved_by_client && sc.approved_by_freelancer) {
            save_scope(&env, id, &sc);
            unlock(&env);
            ScopeApproved {
                agreement_id: id,
                proposal_id,
                approver: actor,
            }
            .publish(&env);
            return Ok(());
        }

        let mut ms = load_milestones(&env, id)?;
        let now = env.ledger().timestamp();
        let new_total = validate_scope_targets(&ag, &ms, &sc.edits, &sc.new_milestones, now)?;
        if new_total != sc.new_total {
            return Err(Error::ProposalStale);
        }
        let required = required_escrow(&ag, new_total)?;
        let current = escrow_of(&ag)?;
        if required > current {
            let gap = required.checked_sub(current).ok_or(Error::Overflow)?;
            sc.status = ScopeStatus::ApprovedAwaitingFunding;
            save_scope(&env, id, &sc);
            unlock(&env);
            ScopeAwaitingFunding {
                agreement_id: id,
                proposal_id,
                gap,
            }
            .publish(&env);
            return Ok(());
        }
        let refund = current.checked_sub(required).ok_or(Error::Overflow)?;
        apply_scope(&env, &mut ag, &mut ms, &sc)?;
        if refund > 0 {
            ag.refunded_total = ag
                .refunded_total
                .checked_add(refund)
                .ok_or(Error::Overflow)?;
        }
        sc.status = ScopeStatus::Applied;
        ag.pending_scope_id = None;
        // Persist updated state before the refund transfer.
        save_milestones(&env, id, &ms);
        save_scope(&env, id, &sc);
        save_agreement(&env, &ag);
        if refund > 0 {
            transfer_out(&env, &ag.client, refund)?;
        }
        unlock(&env);
        ScopeApplied {
            agreement_id: id,
            proposal_id,
            new_total,
        }
        .publish(&env);
        Ok(())
    }

    /// Client pays the exact gap for a scope change that raises the total.
    /// If the proposal became stale, this returns `ProposalStale` and no funds
    /// move. The client can then reject it or propose a new change; a new
    /// proposal automatically rejects a stale one.
    pub fn fund_scope_change(env: Env, id: u64, proposal_id: u32) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        ag.client.require_auth();
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        if ag.pending_scope_id != Some(proposal_id) {
            return Err(Error::NotFound);
        }
        let mut sc = load_scope(&env, id, proposal_id)?;
        if sc.status != ScopeStatus::ApprovedAwaitingFunding {
            return Err(Error::InvalidState);
        }
        let mut ms = load_milestones(&env, id)?;
        let now = env.ledger().timestamp();
        let new_total = validate_scope_targets(&ag, &ms, &sc.edits, &sc.new_milestones, now)?;
        if new_total != sc.new_total {
            return Err(Error::ProposalStale);
        }
        let required = required_escrow(&ag, new_total)?;
        let current = escrow_of(&ag)?;
        let gap = required.checked_sub(current).ok_or(Error::Overflow)?;
        if gap <= 0 {
            return Err(Error::WrongFundingAmount);
        }
        ag.total_deposited = ag.total_deposited.checked_add(gap).ok_or(Error::Overflow)?;
        apply_scope(&env, &mut ag, &mut ms, &sc)?;
        sc.status = ScopeStatus::Applied;
        ag.pending_scope_id = None;
        // Persist updated state before the token transfer in.
        save_milestones(&env, id, &ms);
        save_scope(&env, id, &sc);
        save_agreement(&env, &ag);
        transfer_in(&env, &ag.client, gap)?;
        unlock(&env);
        ScopeApplied {
            agreement_id: id,
            proposal_id,
            new_total,
        }
        .publish(&env);
        Ok(())
    }

    pub fn reject_scope_change(
        env: Env,
        actor: Address,
        id: u64,
        proposal_id: u32,
    ) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        actor.require_auth();
        if actor != ag.client && actor != ag.freelancer {
            return Err(Error::NotAuthorized);
        }
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        if ag.pending_scope_id != Some(proposal_id) {
            return Err(Error::NotFound);
        }
        let mut sc = load_scope(&env, id, proposal_id)?;
        if sc.status != ScopeStatus::Pending && sc.status != ScopeStatus::ApprovedAwaitingFunding {
            return Err(Error::InvalidState);
        }
        sc.status = ScopeStatus::Rejected;
        ag.pending_scope_id = None;
        save_scope(&env, id, &sc);
        save_agreement(&env, &ag);
        unlock(&env);
        ScopeRejected {
            agreement_id: id,
            proposal_id,
            rejecter: actor,
        }
        .publish(&env);
        Ok(())
    }

    // ----- Disputes -----

    pub fn open_dispute(
        env: Env,
        actor: Address,
        id: u64,
        index: u32,
        reason_hash: BytesN<32>,
    ) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        actor.require_auth();
        if actor != ag.client && actor != ag.freelancer {
            return Err(Error::NotAuthorized);
        }
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        let mut ms = load_milestones(&env, id)?;
        let mut m = ms.get(index).ok_or(Error::NotFound)?;
        if m.status != MilestoneStatus::Submitted {
            return Err(Error::InvalidState);
        }
        let now = env.ledger().timestamp();
        let review_deadline = m
            .submitted_at
            .checked_add(REVIEW_PERIOD)
            .ok_or(Error::Overflow)?;
        if now >= review_deadline {
            return Err(Error::ReviewPeriodOver);
        }
        m.status = MilestoneStatus::Disputed;
        ms.set(index, m);
        ag.open_disputes = ag.open_disputes.checked_add(1).ok_or(Error::Overflow)?;
        let d = Dispute {
            opener: actor.clone(),
            reason_hash,
            opened_at: now,
            resolved: false,
            client_amount: 0,
            freelancer_amount: 0,
            resolved_at: 0,
        };
        save_dispute(&env, id, index, &d);
        save_milestones(&env, id, &ms);
        save_agreement(&env, &ag);
        unlock(&env);
        DisputeOpened {
            agreement_id: id,
            index,
            opener: actor,
        }
        .publish(&env);
        Ok(())
    }

    pub fn resolve_dispute(
        env: Env,
        id: u64,
        index: u32,
        outcome: DisputeOutcome,
    ) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        ag.resolver.require_auth();
        settle_dispute(&env, &mut ag, id, index, outcome)?;
        unlock(&env);
        Ok(())
    }

    /// Fallback if the resolver is unavailable. Both parties must sign.
    pub fn resolve_dispute_mutual(
        env: Env,
        id: u64,
        index: u32,
        outcome: DisputeOutcome,
    ) -> Result<(), Error> {
        extend_instance(&env);
        lock(&env)?;
        let mut ag = load_agreement(&env, id)?;
        if ag.status != AgreementStatus::Active {
            return Err(Error::InvalidState);
        }
        ag.client.require_auth();
        ag.freelancer.require_auth();
        settle_dispute(&env, &mut ag, id, index, outcome)?;
        unlock(&env);
        Ok(())
    }
}
