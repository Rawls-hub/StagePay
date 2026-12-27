#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke};
use soroban_sdk::{
    contract, contractimpl, symbol_short, vec, Address, BytesN, Env, IntoVal, Map, MuxedAddress,
    Val, Vec,
};

fn hash(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

/// Test environment configured with the current Stellar Testnet maximum TTL
/// (3,110,400 ledgers) instead of the SDK test host default (6,312,000).
fn test_env() -> Env {
    let env = Env::default();
    env.ledger().set_max_entry_ttl(TESTNET_MAX_ENTRY_TTL);
    env
}

/// Minimal test token used only in tests. It is deployed at the official
/// Testnet XLM SAC address inside the test environment so the constructor
/// check can pass without a live network. This is not proof of on-chain
/// authenticity for a real deployment.
#[contract]
pub struct MockToken;

#[contractimpl]
impl MockToken {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let mut balances: Map<Address, i128> = env
            .storage()
            .instance()
            .get(&symbol_short!("BAL"))
            .unwrap_or(Map::new(&env));
        let current = balances.get(to.clone()).unwrap_or(0);
        balances.set(to, current.checked_add(amount).unwrap());
        env.storage()
            .instance()
            .set(&symbol_short!("BAL"), &balances);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        let balances: Map<Address, i128> = env
            .storage()
            .instance()
            .get(&symbol_short!("BAL"))
            .unwrap_or(Map::new(&env));
        balances.get(id).unwrap_or(0)
    }

    pub fn set_fail(env: Env, fail: bool) {
        env.storage().instance().set(&symbol_short!("FAIL"), &fail);
    }

    /// Fail only the selected transfer call in the next contract invocation.
    /// Transfer calls are counted from 1 inside the test token.
    pub fn set_fail_on_transfer(env: Env, transfer_number: u32) {
        env.storage().instance().set(&symbol_short!("FLON"), &true);
        env.storage()
            .instance()
            .set(&symbol_short!("FLNUM"), &transfer_number);
        env.storage().instance().set(&symbol_short!("FLN"), &0u32);
    }

    pub fn clear_fail_on_transfer(env: Env) {
        env.storage().instance().set(&symbol_short!("FLON"), &false);
        env.storage().instance().set(&symbol_short!("FLN"), &0u32);
        env.storage().instance().set(&symbol_short!("FLNUM"), &0u32);
    }

    pub fn set_callback(env: Env, target: Address, agreement_id: u64, index: u32) {
        env.storage().instance().set(&symbol_short!("CBT"), &target);
        env.storage()
            .instance()
            .set(&symbol_short!("CBA"), &agreement_id);
        env.storage().instance().set(&symbol_short!("CBI"), &index);
    }

    pub fn last_callback_result(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&symbol_short!("CBR"))
            .unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        let fail: bool = env
            .storage()
            .instance()
            .get(&symbol_short!("FAIL"))
            .unwrap_or(false);
        if fail {
            panic!("mock token transfer failure");
        }
        let fail_on_transfer: bool = env
            .storage()
            .instance()
            .get(&symbol_short!("FLON"))
            .unwrap_or(false);
        if fail_on_transfer {
            let count: u32 = env
                .storage()
                .instance()
                .get(&symbol_short!("FLN"))
                .unwrap_or(0u32)
                + 1;
            env.storage().instance().set(&symbol_short!("FLN"), &count);
            let target: u32 = env
                .storage()
                .instance()
                .get(&symbol_short!("FLNUM"))
                .unwrap_or(0u32);
            if count == target {
                panic!("mock token transfer failure");
            }
        }
        let to_addr = to.address();
        let mut balances: Map<Address, i128> = env
            .storage()
            .instance()
            .get(&symbol_short!("BAL"))
            .unwrap_or(Map::new(&env));
        let from_balance = balances.get(from.clone()).unwrap_or(0);
        if from_balance < amount {
            panic!("insufficient mock token balance");
        }
        balances.set(from, from_balance - amount);
        let to_balance = balances.get(to_addr.clone()).unwrap_or(0);
        balances.set(to_addr, to_balance + amount);
        env.storage()
            .instance()
            .set(&symbol_short!("BAL"), &balances);

        if let Some(target) = env
            .storage()
            .instance()
            .get::<_, Address>(&symbol_short!("CBT"))
        {
            let ag: u64 = env
                .storage()
                .instance()
                .get(&symbol_short!("CBA"))
                .unwrap_or(0);
            let idx: u32 = env
                .storage()
                .instance()
                .get(&symbol_short!("CBI"))
                .unwrap_or(0);
            let client = crate::StagePayClient::new(&env, &target);
            let code = match client.try_claim_auto_release(&ag, &idx) {
                Ok(Ok(())) => 1u32,
                Err(Ok(Error::Reentrancy)) => 2u32,
                Err(Err(_)) => 5u32,
                _ => 3u32,
            };
            env.storage().instance().set(&symbol_short!("CBR"), &code);
        }
    }
}

struct World {
    env: Env,
    contract_id: Address,
    token_id: Address,
    client: Address,
    freelancer: Address,
    resolver: Address,
    outsider: Address,
}

impl World {
    fn new() -> Self {
        let env = test_env();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_000_000);
        env.ledger().set_network_id(TESTNET_NETWORK_ID);
        let token_id = Address::from_str(&env, TESTNET_XLM_SAC);
        env.register_at(&token_id, MockToken, ());
        let contract_id = env.register(StagePay, (token_id.clone(),));
        let client = Address::generate(&env);
        let freelancer = Address::generate(&env);
        let resolver = Address::generate(&env);
        let outsider = Address::generate(&env);
        let token_admin = MockTokenClient::new(&env, &token_id);
        token_admin.mint(&client, &1_000_000_000i128);
        World {
            env,
            contract_id,
            token_id,
            client,
            freelancer,
            resolver,
            outsider,
        }
    }

    fn contract(&self) -> StagePayClient<'_> {
        StagePayClient::new(&self.env, &self.contract_id)
    }

    fn token(&self) -> MockTokenClient<'_> {
        MockTokenClient::new(&self.env, &self.token_id)
    }

    fn balance(&self, who: &Address) -> i128 {
        self.token().balance(who)
    }

    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn set_time(&self, t: u64) {
        self.env.ledger().set_timestamp(t);
    }

    fn ms_input(&self, seed: u8, amount: i128, offset: u64) -> MilestoneInput {
        MilestoneInput {
            amount,
            deliverable_hash: hash(&self.env, seed),
            deadline: self.now() + offset,
        }
    }

    /// Two milestones: 1000 (due +1000s) and 2000 (due +2000s). Total 3000.
    fn default_milestones(&self) -> Vec<MilestoneInput> {
        vec![
            &self.env,
            self.ms_input(1, 1000, 1000),
            self.ms_input(2, 2000, 2000),
        ]
    }

    fn create_default(&self) -> u64 {
        let ms = self.default_milestones();
        self.contract().create_agreement(
            &self.client,
            &self.freelancer,
            &self.resolver,
            &3000i128,
            &ms,
        )
    }

    fn create_active(&self) -> u64 {
        let id = self.create_default();
        let c = self.contract();
        c.accept_agreement(&id);
        c.fund(&id, &3000);
        id
    }

    fn submit(&self, id: &u64, index: u32) {
        self.contract()
            .submit_milestone(id, &index, &hash(&self.env, 9));
    }

    fn assert_invariants(&self, id: &u64) {
        self.assert_invariants_common(id, true);
    }

    /// Use when several agreements exist in the same World: the contract-wide
    /// token balance is shared, so only check it covers this agreement's escrow.
    fn assert_invariants_multi(&self, id: &u64) {
        self.assert_invariants_common(id, false);
    }

    fn assert_invariants_common(&self, id: &u64, strict_token: bool) {
        let id = *id;
        let c = self.contract();
        let ag = c.get_agreement(&id);
        let acct = c.get_accounting(&id);
        let ms = c.get_milestones(&id);
        let mut sum: i128 = 0;
        let mut outstanding: i128 = 0;
        let mut terminal_amount: i128 = 0;
        let mut terminal_count: u32 = 0;
        for i in 0..ms.len() {
            let m = ms.get(i).unwrap();
            sum += m.amount;
            match m.status {
                MilestoneStatus::Pending
                | MilestoneStatus::Submitted
                | MilestoneStatus::RevisionRequested
                | MilestoneStatus::Disputed => outstanding += m.amount,
                _ => {
                    terminal_amount += m.amount;
                    terminal_count += 1;
                }
            }
        }
        assert_eq!(sum, ag.total_amount);
        assert_eq!(ag.milestone_count, ms.len());
        assert_eq!(terminal_amount, ag.terminal_amount_total);
        assert_eq!(terminal_count, ag.terminal_count);
        assert_eq!(acct.total_amount, ag.total_amount);
        assert_eq!(acct.total_deposited, ag.total_deposited);
        assert_eq!(acct.released_total, ag.released_total);
        assert_eq!(acct.refunded_total, ag.refunded_total);
        assert_eq!(
            acct.escrow_balance,
            ag.total_deposited - ag.released_total - ag.refunded_total
        );
        if strict_token {
            assert_eq!(acct.contract_token_balance, acct.escrow_balance);
        } else {
            assert!(acct.contract_token_balance >= acct.escrow_balance);
        }
        assert_eq!(acct.outstanding_obligations, outstanding);
        assert!(acct.escrow_balance <= outstanding);
        if ag.status == AgreementStatus::Active
            || ag.status == AgreementStatus::Completed
            || ag.status == AgreementStatus::Cancelled
        {
            assert_eq!(acct.escrow_balance, outstanding);
        }
        if ag.status == AgreementStatus::Created
            || ag.status == AgreementStatus::Completed
            || ag.status == AgreementStatus::Cancelled
        {
            assert_eq!(acct.escrow_balance, 0);
        }
        assert_eq!(
            ag.total_deposited,
            ag.released_total + ag.refunded_total + acct.escrow_balance
        );
    }
}

fn mock_only(w: &World, addr: &Address, fn_name: &str, args: Vec<Val>) {
    w.env.mock_auths(&[MockAuth {
        address: addr,
        invoke: &MockAuthInvoke {
            contract: &w.contract_id,
            fn_name,
            args,
            sub_invokes: &[],
        },
    }]);
}

fn assert_rollback_unchanged(
    w: &World,
    id: u64,
    ag_before: &Agreement,
    ms_before: &Vec<Milestone>,
    acct_before: &Accounting,
    client_before: i128,
    freelancer_before: i128,
    contract_before: i128,
) {
    let c = w.contract();
    assert_eq!(&c.get_agreement(&id), ag_before);
    assert_eq!(&c.get_milestones(&id), ms_before);
    assert_eq!(&c.get_accounting(&id), acct_before);
    assert_eq!(w.balance(&w.client), client_before);
    assert_eq!(w.balance(&w.freelancer), freelancer_before);
    assert_eq!(w.balance(&w.contract_id), contract_before);
    w.assert_invariants(&id);
}

fn create_disputed_agreement(w: &World) -> u64 {
    let id = w.create_active();
    w.submit(&id, 0);
    w.contract()
        .open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    id
}

fn create_active_single_milestone(w: &World) -> u64 {
    let c = w.contract();
    let ms = vec![&w.env, w.ms_input(1, 1000, 1000)];
    let id = c.create_agreement(&w.client, &w.freelancer, &w.resolver, &1000i128, &ms);
    c.accept_agreement(&id);
    c.fund(&id, &1000);
    id
}

fn empty_edits(env: &Env) -> Vec<MilestoneEdit> {
    Vec::new(env)
}

fn empty_inputs(env: &Env) -> Vec<MilestoneInput> {
    Vec::new(env)
}

// ---------------------------------------------------------------------------
// Creation
// ---------------------------------------------------------------------------

#[test]
fn test_create_sets_initial_state() {
    let w = World::new();
    let id = w.create_default();
    assert_eq!(id, 0);
    let c = w.contract();
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Created);
    assert_eq!(ag.client, w.client);
    assert_eq!(ag.freelancer, w.freelancer);
    assert_eq!(ag.resolver, w.resolver);
    assert_eq!(ag.total_amount, 3000);
    assert_eq!(ag.total_deposited, 0);
    assert_eq!(ag.milestone_count, 2);
    assert_eq!(c.get_milestones(&id).len(), 2);
    let m0 = c.get_milestone(&id, &0);
    assert_eq!(m0.status, MilestoneStatus::Pending);
    assert_eq!(m0.amount, 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_create_rejects_zero_and_negative_amounts() {
    let w = World::new();
    let c = w.contract();
    let zero = vec![&w.env, w.ms_input(1, 0, 1000)];
    assert_eq!(
        c.try_create_agreement(&w.client, &w.freelancer, &w.resolver, &0i128, &zero),
        Err(Ok(Error::InvalidAmount))
    );
    let neg = vec![&w.env, w.ms_input(1, -100, 1000)];
    assert_eq!(
        c.try_create_agreement(&w.client, &w.freelancer, &w.resolver, &-100i128, &neg),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn test_create_rejects_sum_mismatch() {
    let w = World::new();
    let ms = w.default_milestones();
    assert_eq!(
        w.contract()
            .try_create_agreement(&w.client, &w.freelancer, &w.resolver, &3500i128, &ms),
        Err(Ok(Error::SumMismatch))
    );
}

#[test]
fn test_create_rejects_empty_milestones() {
    let w = World::new();
    let empty = empty_inputs(&w.env);
    assert_eq!(
        w.contract()
            .try_create_agreement(&w.client, &w.freelancer, &w.resolver, &100i128, &empty),
        Err(Ok(Error::NoMilestones))
    );
}

#[test]
fn test_create_rejects_too_many_milestones() {
    let w = World::new();
    let mut ms = Vec::new(&w.env);
    for i in 0..21u32 {
        ms.push_back(w.ms_input((i % 200) as u8, 100, 1000 + i as u64));
    }
    assert_eq!(
        w.contract()
            .try_create_agreement(&w.client, &w.freelancer, &w.resolver, &2100i128, &ms),
        Err(Ok(Error::TooManyMilestones))
    );
}

#[test]
fn test_create_rejects_past_deadline() {
    let w = World::new();
    let ms = vec![&w.env, w.ms_input(1, 1000, 0)];
    assert_eq!(
        w.contract()
            .try_create_agreement(&w.client, &w.freelancer, &w.resolver, &1000i128, &ms),
        Err(Ok(Error::InvalidDeadline))
    );
}

#[test]
fn test_create_rejects_invalid_parties() {
    let w = World::new();
    let ms = w.default_milestones();
    let c = w.contract();
    assert_eq!(
        c.try_create_agreement(&w.client, &w.client, &w.resolver, &3000i128, &ms),
        Err(Ok(Error::InvalidParties))
    );
    assert_eq!(
        c.try_create_agreement(&w.client, &w.freelancer, &w.client, &3000i128, &ms),
        Err(Ok(Error::InvalidParties))
    );
    assert_eq!(
        c.try_create_agreement(&w.client, &w.freelancer, &w.freelancer, &3000i128, &ms),
        Err(Ok(Error::InvalidParties))
    );
}

#[test]
fn test_create_requires_client_auth() {
    let w = World::new();
    let ms = w.default_milestones();
    w.env.mock_auths(&[]);
    assert!(w
        .contract()
        .try_create_agreement(&w.client, &w.freelancer, &w.resolver, &3000i128, &ms)
        .is_err());
}

#[test]
fn test_constructor_sets_token() {
    let w = World::new();
    assert_eq!(w.contract().token(), w.token_id);
}

// ---------------------------------------------------------------------------
// Acceptance and funding
// ---------------------------------------------------------------------------

#[test]
fn test_accept_agreement() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    c.accept_agreement(&id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Accepted);
    assert_eq!(ag.accepted_at, w.now());
    w.assert_invariants(&id);
}

#[test]
fn test_accept_requires_freelancer_auth() {
    let w = World::new();
    let id = w.create_default();
    w.env.mock_auths(&[]);
    assert!(w.contract().try_accept_agreement(&id).is_err());
}

#[test]
fn test_accept_twice_rejected() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    c.accept_agreement(&id);
    assert_eq!(c.try_accept_agreement(&id), Err(Ok(Error::InvalidState)));
}

#[test]
fn test_fund_before_accept_rejected() {
    let w = World::new();
    let id = w.create_default();
    assert_eq!(
        w.contract().try_fund(&id, &3000),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn test_partial_funding_then_full_activates() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    c.accept_agreement(&id);
    c.fund(&id, &1000);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Accepted);
    assert_eq!(ag.total_deposited, 1000);
    assert_eq!(w.balance(&w.contract_id), 1000);
    w.assert_invariants(&id);
    c.fund(&id, &2000);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Active);
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(w.balance(&w.contract_id), 3000);
    w.assert_invariants(&id);
}

#[test]
fn test_overfunding_rejected() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    c.accept_agreement(&id);
    assert_eq!(c.try_fund(&id, &3001), Err(Ok(Error::OverFunded)));
    c.fund(&id, &1000);
    assert_eq!(c.try_fund(&id, &2001), Err(Ok(Error::OverFunded)));
    assert_eq!(c.get_agreement(&id).total_deposited, 1000);
}

#[test]
fn test_zero_funding_rejected() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    c.accept_agreement(&id);
    assert_eq!(c.try_fund(&id, &0), Err(Ok(Error::InvalidAmount)));
}

#[test]
fn test_fund_requires_client_auth() {
    let w = World::new();
    let id = w.create_default();
    w.contract().accept_agreement(&id);
    w.env.mock_auths(&[]);
    assert!(w.contract().try_fund(&id, &1000).is_err());
}

#[test]
fn test_submit_before_funding_rejected() {
    let w = World::new();
    let id = w.create_default();
    w.contract().accept_agreement(&id);
    assert_eq!(
        w.contract().try_submit_milestone(&id, &0, &hash(&w.env, 9)),
        Err(Ok(Error::InvalidState))
    );
}

// ---------------------------------------------------------------------------
// Submission
// ---------------------------------------------------------------------------

#[test]
fn test_submit_milestone() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    let m = c.get_milestone(&id, &0);
    assert_eq!(m.status, MilestoneStatus::Submitted);
    assert_eq!(m.submitted_at, w.now());
    assert!(m.submission_hash.is_some());
    w.assert_invariants(&id);
}

#[test]
fn test_submit_requires_freelancer_auth() {
    let w = World::new();
    let id = w.create_active();
    w.env.mock_auths(&[]);
    assert!(w
        .contract()
        .try_submit_milestone(&id, &0, &hash(&w.env, 9))
        .is_err());
}

#[test]
fn test_submit_explicit_wrong_party_auth_rejected() {
    let w = World::new();
    let id = w.create_active();
    let h = hash(&w.env, 9);
    let args = vec![
        &w.env,
        id.into_val(&w.env),
        0u32.into_val(&w.env),
        h.into_val(&w.env),
    ];
    mock_only(&w, &w.client, "submit_milestone", args);
    assert!(w.contract().try_submit_milestone(&id, &0, &h).is_err());
}

#[test]
fn test_submit_at_deadline_allowed_after_rejected() {
    let w = World::new();
    let id = w.create_active();
    let deadline = w.contract().get_milestone(&id, &0).deadline;
    w.set_time(deadline + 1);
    assert_eq!(
        w.contract().try_submit_milestone(&id, &0, &hash(&w.env, 9)),
        Err(Ok(Error::DeadlinePassed))
    );
    w.set_time(deadline);
    w.submit(&id, 0);
    assert_eq!(
        w.contract().get_milestone(&id, &0).status,
        MilestoneStatus::Submitted
    );
}

#[test]
fn test_submit_twice_rejected() {
    let w = World::new();
    let id = w.create_active();
    w.submit(&id, 0);
    assert_eq!(
        w.contract().try_submit_milestone(&id, &0, &hash(&w.env, 8)),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn test_submit_wrong_index_rejected() {
    let w = World::new();
    let id = w.create_active();
    assert_eq!(
        w.contract().try_submit_milestone(&id, &5, &hash(&w.env, 9)),
        Err(Ok(Error::NotFound))
    );
}

// ---------------------------------------------------------------------------
// Approval and release
// ---------------------------------------------------------------------------

#[test]
fn test_approve_milestone_pays_freelancer() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.approve_milestone(&id, &0);
    let m = c.get_milestone(&id, &0);
    assert_eq!(m.status, MilestoneStatus::Released);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 1000);
    assert_eq!(ag.status, AgreementStatus::Active);
    assert_eq!(w.balance(&w.freelancer), 1000);
    assert_eq!(w.balance(&w.contract_id), 2000);
    w.assert_invariants(&id);
}

#[test]
fn test_approve_requires_client_auth() {
    let w = World::new();
    let id = w.create_active();
    w.submit(&id, 0);
    w.env.mock_auths(&[]);
    assert!(w.contract().try_approve_milestone(&id, &0).is_err());
}

#[test]
fn test_approve_explicit_wrong_party_auth_rejected() {
    let w = World::new();
    let id = w.create_active();
    w.submit(&id, 0);
    let args = vec![&w.env, id.into_val(&w.env), 0u32.into_val(&w.env)];
    mock_only(&w, &w.freelancer, "approve_milestone", args);
    assert!(w.contract().try_approve_milestone(&id, &0).is_err());
}

#[test]
fn test_approve_non_submitted_rejected() {
    let w = World::new();
    let id = w.create_active();
    assert_eq!(
        w.contract().try_approve_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn test_duplicate_approve_rejected_no_double_pay() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.approve_milestone(&id, &0);
    assert_eq!(
        c.try_approve_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(w.balance(&w.freelancer), 1000);
    assert_eq!(c.get_agreement(&id).released_total, 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_last_release_completes_agreement() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.approve_milestone(&id, &0);
    assert_eq!(c.get_agreement(&id).status, AgreementStatus::Active);
    c.approve_milestone(&id, &1);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Completed);
    assert_eq!(ag.released_total, 3000);
    assert_eq!(ag.refunded_total, 0);
    assert_eq!(w.balance(&w.freelancer), 3000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// Auto-release
// ---------------------------------------------------------------------------

#[test]
fn test_auto_release_before_review_deadline_rejected() {
    let w = World::new();
    let id = w.create_active();
    w.submit(&id, 0);
    let submitted_at = w.contract().get_milestone(&id, &0).submitted_at;
    w.set_time(submitted_at + REVIEW_PERIOD - 1);
    assert_eq!(
        w.contract().try_claim_auto_release(&id, &0),
        Err(Ok(Error::ReviewPeriodActive))
    );
}

#[test]
fn test_auto_release_at_review_deadline_succeeds_permissionless() {
    let w = World::new();
    let id = w.create_active();
    w.submit(&id, 0);
    let submitted_at = w.contract().get_milestone(&id, &0).submitted_at;
    w.set_time(submitted_at + REVIEW_PERIOD);
    w.env.mock_auths(&[]);
    w.contract().claim_auto_release(&id, &0);
    assert_eq!(
        w.contract().get_milestone(&id, &0).status,
        MilestoneStatus::Released
    );
    assert_eq!(w.balance(&w.freelancer), 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_auto_release_blocked_on_disputed() {
    let w = World::new();
    let id = w.create_active();
    w.submit(&id, 0);
    let c = w.contract();
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    w.set_time(w.now() + REVIEW_PERIOD + 1);
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(w.balance(&w.freelancer), 0);
    assert_eq!(w.balance(&w.contract_id), 3000);
    w.assert_invariants(&id);
}

#[test]
fn test_auto_release_blocked_on_pending_and_revision_requested() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.set_time(w.now() + 10_000_000);
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    w.set_time(1_000_000);
    w.submit(&id, 0);
    c.request_revision(&id, &0, &hash(&w.env, 6));
    w.set_time(w.now() + 10_000_000);
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn test_auto_release_after_release_rejected() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.approve_milestone(&id, &0);
    w.set_time(w.now() + REVIEW_PERIOD + 1);
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(w.balance(&w.freelancer), 1000);
}

// ---------------------------------------------------------------------------
// Revisions
// ---------------------------------------------------------------------------

#[test]
fn test_revision_request_flow_and_fresh_review_period() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let before = c.get_milestone(&id, &0);
    w.submit(&id, 0);
    let t0 = w.now();
    w.set_time(t0 + 100);
    c.request_revision(&id, &0, &hash(&w.env, 6));
    let m = c.get_milestone(&id, &0);
    assert_eq!(m.status, MilestoneStatus::RevisionRequested);
    assert_eq!(m.revision_count, 1);
    assert_eq!(m.submitted_at, 0);
    assert!(m.submission_hash.is_none());
    assert_eq!(m.feedback_hash, Some(hash(&w.env, 6)));
    assert_eq!(m.amount, before.amount);
    assert_eq!(m.deliverable_hash, before.deliverable_hash);
    assert_eq!(m.deadline, t0 + 100 + REVISION_WINDOW);
    w.assert_invariants(&id);

    // Freelancer resubmits.
    let resubmit_at = t0 + 200;
    w.set_time(resubmit_at);
    w.submit(&id, 0);
    let m = c.get_milestone(&id, &0);
    assert_eq!(m.status, MilestoneStatus::Submitted);
    assert_eq!(m.submitted_at, resubmit_at);

    // Old review window: auto-release not allowed.
    w.set_time(resubmit_at + REVIEW_PERIOD - 1);
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::ReviewPeriodActive))
    );
    // Fresh review window ends: auto-release works.
    w.set_time(resubmit_at + REVIEW_PERIOD);
    c.claim_auto_release(&id, &0);
    assert_eq!(w.balance(&w.freelancer), 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_request_revision_requires_client_auth() {
    let w = World::new();
    let id = w.create_active();
    w.submit(&id, 0);
    w.env.mock_auths(&[]);
    assert!(w
        .contract()
        .try_request_revision(&id, &0, &hash(&w.env, 6))
        .is_err());
}

#[test]
fn test_request_revision_only_on_submitted() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    assert_eq!(
        c.try_request_revision(&id, &0, &hash(&w.env, 6)),
        Err(Ok(Error::InvalidState))
    );
    w.submit(&id, 0);
    c.request_revision(&id, &0, &hash(&w.env, 6));
    assert_eq!(
        c.try_request_revision(&id, &0, &hash(&w.env, 6)),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn test_request_revision_after_review_deadline_rejected() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    let submitted_at = c.get_milestone(&id, &0).submitted_at;
    w.set_time(submitted_at + REVIEW_PERIOD);
    assert_eq!(
        c.try_request_revision(&id, &0, &hash(&w.env, 6)),
        Err(Ok(Error::ReviewPeriodOver))
    );
}

#[test]
fn test_revision_limit() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    for _ in 0..MAX_REVISIONS {
        w.set_time(w.now() + 10);
        w.submit(&id, 0);
        c.request_revision(&id, &0, &hash(&w.env, 6));
    }
    assert_eq!(c.get_milestone(&id, &0).revision_count, MAX_REVISIONS);
    w.set_time(w.now() + 10);
    w.submit(&id, 0);
    assert_eq!(
        c.try_request_revision(&id, &0, &hash(&w.env, 6)),
        Err(Ok(Error::RevisionLimitReached))
    );
    // Client can still approve after the cap.
    c.approve_milestone(&id, &0);
    assert_eq!(w.balance(&w.freelancer), 1000);
}

#[test]
fn test_revision_extends_expired_deadline() {
    let w = World::new();
    let c = w.contract();

    // Case 1: the original deadline is far away and is not changed.
    let ms = vec![&w.env, w.ms_input(1, 1000, 1_000_000)];
    let id = c.create_agreement(&w.client, &w.freelancer, &w.resolver, &1000i128, &ms);
    c.accept_agreement(&id);
    c.fund(&id, &1000);
    w.submit(&id, 0);
    let t0 = w.now();
    let request_at = t0 + REVIEW_PERIOD - 1;
    w.set_time(request_at);
    c.request_revision(&id, &0, &hash(&w.env, 6));
    let m = c.get_milestone(&id, &0);
    let original_deadline = t0 + 1_000_000;
    assert!(original_deadline > request_at + REVISION_WINDOW);
    assert_eq!(m.deadline, original_deadline);

    // Case 2: a short deadline is extended to now + REVISION_WINDOW.
    let w2 = World::new();
    let c2 = w2.contract();
    let ms2 = vec![&w2.env, w2.ms_input(1, 1000, 500_000)];
    let id2 = c2.create_agreement(&w2.client, &w2.freelancer, &w2.resolver, &1000i128, &ms2);
    c2.accept_agreement(&id2);
    c2.fund(&id2, &1000);
    w2.submit(&id2, 0);
    let t1 = w2.now();
    let request_at2 = t1 + REVIEW_PERIOD - 1;
    w2.set_time(request_at2);
    c2.request_revision(&id2, &0, &hash(&w2.env, 6));
    let m2 = c2.get_milestone(&id2, &0);
    let expected = request_at2 + REVISION_WINDOW;
    assert!(expected > t1 + 500_000);
    assert_eq!(m2.deadline, expected);
}

#[test]
fn test_refund_after_revision_deadline() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    w.set_time(w.now() + 100);
    c.request_revision(&id, &0, &hash(&w.env, 6));
    let deadline = c.get_milestone(&id, &0).deadline;
    let client_before = w.balance(&w.client);
    w.set_time(deadline);
    assert_eq!(
        c.try_refund_expired_milestone(&id, &0),
        Err(Ok(Error::DeadlineNotPassed))
    );
    w.set_time(deadline + 1);
    c.refund_expired_milestone(&id, &0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(c.get_agreement(&id).refunded_total, 1000);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// Scope changes
// ---------------------------------------------------------------------------

fn edit_amount(env: &Env, index: u32, amount: i128) -> Vec<MilestoneEdit> {
    vec![
        env,
        MilestoneEdit {
            index,
            new_amount: Some(amount),
            new_deadline: None,
            new_deliverable_hash: None,
        },
    ]
}

#[test]
fn test_propose_scope_change_edit_pending() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let edits = edit_amount(&w.env, 0, 1500);
    let pid = c.propose_scope_change(&w.client, &id, &edits, &empty_inputs(&w.env));
    assert_eq!(pid, 0);
    let sc = c.get_scope_change(&id, &0);
    assert_eq!(sc.status, ScopeStatus::Pending);
    assert_eq!(sc.new_total, 3500);
    assert!(sc.approved_by_client);
    assert!(!sc.approved_by_freelancer);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.pending_scope_id, Some(0));
    assert_eq!(ag.scope_count, 1);
    // Not applied yet.
    assert_eq!(ag.total_amount, 3000);
    assert_eq!(c.get_milestone(&id, &0).amount, 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_change_increase_awaits_funding_then_applies() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let client_before = w.balance(&w.client);
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    let sc = c.get_scope_change(&id, &pid);
    assert_eq!(sc.status, ScopeStatus::ApprovedAwaitingFunding);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Active);
    assert_eq!(ag.total_amount, 3000);
    assert_eq!(ag.pending_scope_id, Some(pid));
    assert_eq!(c.get_milestone(&id, &0).amount, 1000);
    w.assert_invariants(&id);

    c.fund_scope_change(&id, &pid);
    let sc = c.get_scope_change(&id, &pid);
    assert_eq!(sc.status, ScopeStatus::Applied);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 3500);
    assert_eq!(ag.total_deposited, 3500);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(c.get_milestone(&id, &0).amount, 1500);
    assert_eq!(w.balance(&w.client), client_before - 500);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_change_proposer_cannot_approve_twice() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    assert_eq!(
        c.try_approve_scope_change(&w.client, &id, &pid),
        Err(Ok(Error::NotAuthorized))
    );
}

#[test]
fn test_scope_change_requires_party() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    assert_eq!(
        c.try_propose_scope_change(
            &w.outsider,
            &id,
            &edit_amount(&w.env, 0, 1500),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::NotAuthorized))
    );
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    assert_eq!(
        c.try_approve_scope_change(&w.outsider, &id, &pid),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        c.try_reject_scope_change(&w.outsider, &id, &pid),
        Err(Ok(Error::NotAuthorized))
    );
}

#[test]
fn test_scope_change_by_freelancer_and_client_approval() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.freelancer,
        &id,
        &edit_amount(&w.env, 0, 2000),
        &empty_inputs(&w.env),
    );
    let sc = c.get_scope_change(&id, &pid);
    assert!(sc.approved_by_freelancer);
    assert!(!sc.approved_by_client);
    c.approve_scope_change(&w.client, &id, &pid);
    assert_eq!(
        c.get_scope_change(&id, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    c.fund_scope_change(&id, &pid);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 4000);
    assert_eq!(ag.total_deposited, 4000);
    assert_eq!(c.get_milestone(&id, &0).amount, 2000);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_change_decrease_refunds_client() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let client_before = w.balance(&w.client);
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    let sc = c.get_scope_change(&id, &pid);
    assert_eq!(sc.status, ScopeStatus::Applied);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 2500);
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(ag.refunded_total, 500);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(c.get_milestone(&id, &1).amount, 1500);
    assert_eq!(w.balance(&w.client), client_before + 500);
    w.assert_invariants(&id);

    // Any refund means the agreement ends Cancelled even if all work is released.
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.approve_milestone(&id, &0);
    c.approve_milestone(&id, &1);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.released_total, 2500);
    assert_eq!(ag.refunded_total, 500);
    assert_eq!(w.balance(&w.freelancer), 2500);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_change_add_milestones() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let new_ms = vec![&w.env, w.ms_input(3, 500, 5000)];
    let pid = c.propose_scope_change(&w.client, &id, &empty_edits(&w.env), &new_ms);
    c.approve_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(
        c.get_scope_change(&id, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    // New milestone does not exist until funded.
    assert_eq!(c.get_milestones(&id).len(), 2);
    c.fund_scope_change(&id, &pid);
    let ms = c.get_milestones(&id);
    assert_eq!(ms.len(), 3);
    let m2 = c.get_milestone(&id, &2);
    assert_eq!(m2.amount, 500);
    assert_eq!(m2.status, MilestoneStatus::Pending);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 3500);
    assert_eq!(ag.total_deposited, 3500);
    assert_eq!(ag.milestone_count, 3);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_change_cannot_edit_non_pending() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    // Submitted.
    w.submit(&id, 0);
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 0, 1500),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::ProposalStale))
    );
    // Released and disputed.
    c.approve_milestone(&id, &0);
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 0, 1500),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::ProposalStale))
    );
    w.submit(&id, 1);
    c.open_dispute(&w.client, &id, &1, &hash(&w.env, 5));
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 1, 1500),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::ProposalStale))
    );
}

#[test]
fn test_scope_change_allowed_on_unrelated_pending_during_dispute() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.freelancer, &id, &0, &hash(&w.env, 5));
    let client_before = w.balance(&w.client);
    // Disputed milestone 0 cannot change, but pending milestone 1 can.
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1800),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Applied);
    assert_eq!(c.get_milestone(&id, &1).amount, 1800);
    assert_eq!(w.balance(&w.client), client_before + 200);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_change_stale_proposal_rejected() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    // Freelancer submits the targeted milestone before the second approval.
    w.submit(&id, 0);
    assert_eq!(
        c.try_approve_scope_change(&w.freelancer, &id, &pid),
        Err(Ok(Error::ProposalStale))
    );
    // Either party can reject the stale proposal.
    c.reject_scope_change(&w.client, &id, &pid);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(c.get_agreement(&id).pending_scope_id, None);
}

#[test]
fn test_only_one_pending_scope_proposal() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let _ = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 1, 1500),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::ProposalPending))
    );
}

#[test]
fn test_scope_change_reject_and_withdraw() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    c.reject_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    let pid2 = c.propose_scope_change(
        &w.freelancer,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    assert_eq!(pid2, 1);
    c.reject_scope_change(&w.freelancer, &id, &pid2);
    assert_eq!(c.get_scope_change(&id, &pid2).status, ScopeStatus::Rejected);
    assert_eq!(c.get_agreement(&id).pending_scope_id, None);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_change_max_milestones() {
    let w = World::new();
    let c = w.contract();
    let mut ms = Vec::new(&w.env);
    for i in 0..20u32 {
        ms.push_back(w.ms_input((i % 200) as u8, 100, 1000 + i as u64));
    }
    let id = c.create_agreement(&w.client, &w.freelancer, &w.resolver, &2000i128, &ms);
    c.accept_agreement(&id);
    c.fund(&id, &2000);
    let extra = vec![&w.env, w.ms_input(3, 50, 5000)];
    assert_eq!(
        c.try_propose_scope_change(&w.client, &id, &empty_edits(&w.env), &extra),
        Err(Ok(Error::TooManyMilestones))
    );
}

#[test]
fn test_scope_change_max_proposals() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    for i in 0..MAX_SCOPE_CHANGES {
        let pid = c.propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 0, 1000),
            &empty_inputs(&w.env),
        );
        assert_eq!(pid, i);
        c.reject_scope_change(&w.freelancer, &id, &pid);
    }
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 0, 1000),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::TooManyScopeChanges))
    );
}

#[test]
fn test_scope_change_with_released_milestone_accounting() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.approve_milestone(&id, &0);
    let client_before = w.balance(&w.client);
    // Escrow is 2000 for milestone 1. Reduce milestone 1 to 1500.
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 2500);
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(ag.released_total, 1000);
    assert_eq!(ag.refunded_total, 500);
    assert_eq!(w.balance(&w.client), client_before + 500);
    assert_eq!(w.balance(&w.contract_id), 1500);
    w.assert_invariants(&id);

    w.submit(&id, 1);
    c.approve_milestone(&id, &1);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(w.balance(&w.freelancer), 2500);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_change_fund_wrong_state_rejected() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    // Still pending (needs second approval).
    assert_eq!(
        c.try_fund_scope_change(&id, &pid),
        Err(Ok(Error::InvalidState))
    );
    c.reject_scope_change(&w.freelancer, &id, &pid);
    // Decrease: applied immediately, nothing to fund.
    let pid2 = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid2);
    assert_eq!(
        c.try_fund_scope_change(&id, &pid2),
        Err(Ok(Error::NotFound))
    );
    assert_eq!(c.try_fund_scope_change(&id, &99), Err(Ok(Error::NotFound)));
}

#[test]
fn test_scope_change_validates_edits() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    // Nothing to change.
    assert_eq!(
        c.try_propose_scope_change(&w.client, &id, &empty_edits(&w.env), &empty_inputs(&w.env)),
        Err(Ok(Error::NothingToChange))
    );
    // Invalid index.
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 9, 1500),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::InvalidEdit))
    );
    // Non-positive amount.
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 0, 0),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::InvalidAmount))
    );
    // Past deadline for a new milestone.
    let bad = vec![&w.env, w.ms_input(3, 100, 0)];
    assert_eq!(
        c.try_propose_scope_change(&w.client, &id, &empty_edits(&w.env), &bad),
        Err(Ok(Error::InvalidDeadline))
    );
}

// ---------------------------------------------------------------------------
// Disputes
// ---------------------------------------------------------------------------

#[test]
fn test_dispute_freezes_only_affected_milestone() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Active);
    assert_eq!(ag.open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Submitted);

    // Frozen milestone cannot be approved, auto-released, revised, or refunded.
    assert_eq!(
        c.try_approve_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_request_revision(&id, &0, &hash(&w.env, 6)),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_refund_expired_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    w.set_time(w.now() + REVIEW_PERIOD + 1);
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::InvalidState))
    );

    // Unrelated milestone keeps working.
    c.approve_milestone(&id, &1);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Released);
    assert_eq!(w.balance(&w.freelancer), 2000);
    assert_eq!(w.balance(&w.contract_id), 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_open_dispute_by_freelancer_and_auth() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    // Outsider and non-party not allowed.
    assert_eq!(
        c.try_open_dispute(&w.outsider, &id, &0, &hash(&w.env, 5)),
        Err(Ok(Error::NotAuthorized))
    );
    w.env.mock_auths(&[]);
    assert!(c
        .try_open_dispute(&w.freelancer, &id, &0, &hash(&w.env, 5))
        .is_err());
    w.env.mock_all_auths();
    c.open_dispute(&w.freelancer, &id, &0, &hash(&w.env, 5));
    let d = c.get_dispute(&id, &0);
    assert_eq!(d.opener, w.freelancer);
    assert!(!d.resolved);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
}

#[test]
fn test_open_dispute_only_on_submitted_before_review_deadline() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    // Pending rejected.
    assert_eq!(
        c.try_open_dispute(&w.client, &id, &0, &hash(&w.env, 5)),
        Err(Ok(Error::InvalidState))
    );
    w.submit(&id, 0);
    let submitted_at = c.get_milestone(&id, &0).submitted_at;
    w.set_time(submitted_at + REVIEW_PERIOD);
    assert_eq!(
        c.try_open_dispute(&w.client, &id, &0, &hash(&w.env, 5)),
        Err(Ok(Error::ReviewPeriodOver))
    );
}

#[test]
fn test_resolve_dispute_release() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    w.set_time(w.now() + REVIEW_PERIOD + 100);
    c.resolve_dispute(&id, &0, &DisputeOutcome::Release);
    let m = c.get_milestone(&id, &0);
    assert_eq!(m.status, MilestoneStatus::Released);
    let d = c.get_dispute(&id, &0);
    assert!(d.resolved);
    assert_eq!(d.client_amount, 0);
    assert_eq!(d.freelancer_amount, 1000);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.open_disputes, 0);
    assert_eq!(ag.released_total, 1000);
    assert_eq!(ag.refunded_total, 0);
    assert_eq!(w.balance(&w.freelancer), 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_resolve_dispute_refund() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let client_before = w.balance(&w.client);
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    c.resolve_dispute(&id, &0, &DisputeOutcome::Refund);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 0);
    assert_eq!(ag.refunded_total, 1000);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(w.balance(&w.freelancer), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_resolve_dispute_split() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    c.resolve_dispute(&id, &0, &DisputeOutcome::Split(400, 600));
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Split);
    let d = c.get_dispute(&id, &0);
    assert_eq!(d.client_amount, 400);
    assert_eq!(d.freelancer_amount, 600);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 600);
    assert_eq!(ag.refunded_total, 400);
    assert_eq!(w.balance(&w.freelancer), 600);
    w.assert_invariants(&id);
}

#[test]
fn test_split_with_zero_client_amount_counts_as_full_release() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    c.resolve_dispute(&id, &0, &DisputeOutcome::Split(0, 1000));
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    assert_eq!(c.get_agreement(&id).refunded_total, 0);
    w.submit(&id, 1);
    c.approve_milestone(&id, &1);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Completed);
    assert_eq!(ag.released_total, 3000);
    assert_eq!(ag.refunded_total, 0);
    w.assert_invariants(&id);
}

#[test]
fn test_resolve_dispute_invalid_split_rejected() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    assert_eq!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Split(400, 500)),
        Err(Ok(Error::InvalidSplit))
    );
    assert_eq!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Split(-1, 1001)),
        Err(Ok(Error::InvalidSplit))
    );
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
}

#[test]
fn test_resolve_requires_resolver_auth() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    // No auth at all.
    w.env.mock_auths(&[]);
    assert!(c
        .try_resolve_dispute(&id, &0, &DisputeOutcome::Release)
        .is_err());
    // Wrong party (client) auth only.
    let outcome = DisputeOutcome::Release;
    let args = vec![
        &w.env,
        id.into_val(&w.env),
        0u32.into_val(&w.env),
        outcome.into_val(&w.env),
    ];
    mock_only(&w, &w.client, "resolve_dispute", args);
    assert!(c
        .try_resolve_dispute(&id, &0, &DisputeOutcome::Release)
        .is_err());
    // Resolver still can resolve afterwards.
    w.env.mock_all_auths();
    c.resolve_dispute(&id, &0, &DisputeOutcome::Release);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
}

#[test]
fn test_resolve_dispute_twice_rejected() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    c.resolve_dispute(&id, &0, &DisputeOutcome::Release);
    assert_eq!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Refund),
        Err(Ok(Error::NoDispute))
    );
    assert_eq!(w.balance(&w.freelancer), 1000);
    assert_eq!(c.get_agreement(&id).released_total, 1000);
}

#[test]
fn test_resolve_mutual_requires_both_parties() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    // No auth.
    w.env.mock_auths(&[]);
    assert!(c
        .try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release)
        .is_err());
    // Only client auth: freelancer auth is still missing.
    let outcome = DisputeOutcome::Release;
    let args = vec![
        &w.env,
        id.into_val(&w.env),
        0u32.into_val(&w.env),
        outcome.into_val(&w.env),
    ];
    mock_only(&w, &w.client, "resolve_dispute_mutual", args);
    assert!(c
        .try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release)
        .is_err());
    // Both mocked: works.
    w.env.mock_all_auths();
    c.resolve_dispute_mutual(&id, &0, &DisputeOutcome::Split(300, 700));
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Split);
    assert_eq!(w.balance(&w.freelancer), 700);
    w.assert_invariants(&id);
}

#[test]
fn test_cancel_blocked_while_dispute_open() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    assert_eq!(
        c.try_request_cancel(&w.client, &id),
        Err(Ok(Error::DisputeOpen))
    );
    // Expired unrelated milestone can still be refunded while milestone 0 is disputed.
    let deadline1 = c.get_milestone(&id, &1).deadline;
    w.set_time(deadline1 + 1);
    c.refund_expired_milestone(&id, &1);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Refunded);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_agreement(&id).status, AgreementStatus::Active);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// Refund and cancellation
// ---------------------------------------------------------------------------

#[test]
fn test_cancel_in_created_by_either_party() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    c.cancel_agreement(&w.freelancer, &id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.refunded_total, 0);
    assert_eq!(ag.total_deposited, 0);
    w.assert_invariants(&id);
}

#[test]
fn test_cancel_in_accepted_refunds_partial_funding() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    let client_before = w.balance(&w.client);
    c.accept_agreement(&id);
    c.fund(&id, &1000);
    c.cancel_agreement(&w.client, &id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.total_deposited, 1000);
    assert_eq!(ag.refunded_total, 1000);
    assert_eq!(w.balance(&w.client), client_before);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_cancel_requires_party_and_auth() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    assert_eq!(
        c.try_cancel_agreement(&w.outsider, &id),
        Err(Ok(Error::NotAuthorized))
    );
    w.env.mock_auths(&[]);
    assert!(c.try_cancel_agreement(&w.client, &id).is_err());
}

#[test]
fn test_mutual_cancel_in_active() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let client_before = w.balance(&w.client);
    c.request_cancel(&w.client, &id);
    assert_eq!(c.get_cancel_request(&id), Some(w.client.clone()));
    c.approve_cancel(&w.freelancer, &id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.refunded_total, 3000);
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(ag.cancel_requester, None);
    assert_eq!(w.balance(&w.client), client_before + 3000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_cancel_same_party_cannot_approve() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    c.request_cancel(&w.client, &id);
    assert_eq!(
        c.try_approve_cancel(&w.client, &id),
        Err(Ok(Error::NotAuthorized))
    );
    // Double request rejected.
    assert_eq!(
        c.try_request_cancel(&w.freelancer, &id),
        Err(Ok(Error::InvalidState))
    );
    // Approve without request rejected on another agreement.
    let id2 = w.create_active();
    assert_eq!(
        c.try_approve_cancel(&w.freelancer, &id2),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn test_cancel_blocked_with_submitted_or_revised_milestone() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    assert_eq!(
        c.try_request_cancel(&w.client, &id),
        Err(Ok(Error::InvalidState))
    );
    c.request_revision(&id, &0, &hash(&w.env, 6));
    assert_eq!(
        c.try_request_cancel(&w.client, &id),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn test_refund_expired_milestone() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let client_before = w.balance(&w.client);
    let deadline = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline);
    assert_eq!(
        c.try_refund_expired_milestone(&id, &0),
        Err(Ok(Error::DeadlineNotPassed))
    );
    w.set_time(deadline + 1);
    c.refund_expired_milestone(&id, &0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.refunded_total, 1000);
    assert_eq!(ag.status, AgreementStatus::Active);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_refund_submitted_or_released_rejected() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    let deadline = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline + 100);
    assert_eq!(
        c.try_refund_expired_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    c.approve_milestone(&id, &0);
    assert_eq!(
        c.try_refund_expired_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn test_terminal_agreement_rejects_all_actions() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.approve_milestone(&id, &0);
    c.approve_milestone(&id, &1);
    assert_eq!(c.get_agreement(&id).status, AgreementStatus::Completed);

    assert_eq!(
        c.try_submit_milestone(&id, &0, &hash(&w.env, 9)),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_request_revision(&id, &0, &hash(&w.env, 6)),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_approve_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_refund_expired_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_open_dispute(&w.client, &id, &0, &hash(&w.env, 5)),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_request_cancel(&w.client, &id),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_cancel_agreement(&w.client, &id),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 0, 500),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::InvalidState))
    );
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// Authorization matrix
// ---------------------------------------------------------------------------

#[test]
fn test_all_guarded_functions_require_auth() {
    let w = World::new();
    let c = w.contract();

    // create_agreement
    let ms = w.default_milestones();
    w.env.mock_auths(&[]);
    assert!(c
        .try_create_agreement(&w.client, &w.freelancer, &w.resolver, &3000i128, &ms)
        .is_err());
    w.env.mock_all_auths();

    // accept_agreement
    let id_created = w.create_default();
    w.env.mock_auths(&[]);
    assert!(c.try_accept_agreement(&id_created).is_err());
    w.env.mock_all_auths();

    // fund
    let id_accepted = w.create_default();
    c.accept_agreement(&id_accepted);
    w.env.mock_auths(&[]);
    assert!(c.try_fund(&id_accepted, &1000).is_err());
    w.env.mock_all_auths();
    c.fund(&id_accepted, &1000);
    // cancel_agreement
    w.env.mock_auths(&[]);
    assert!(c.try_cancel_agreement(&w.client, &id_accepted).is_err());
    w.env.mock_all_auths();
    // Close the accepted test agreement so its escrow does not mix with the active one.
    c.cancel_agreement(&w.client, &id_accepted);
    assert_eq!(w.balance(&w.contract_id), 0);

    // Active agreement with submitted milestone.
    let id = w.create_active();
    w.submit(&id, 0);
    let pid = {
        let edits = edit_amount(&w.env, 1, 1800);
        c.propose_scope_change(&w.client, &id, &edits, &empty_inputs(&w.env))
    };
    w.env.mock_auths(&[]);
    assert!(c.try_submit_milestone(&id, &1, &hash(&w.env, 9)).is_err());
    assert!(c.try_approve_milestone(&id, &0).is_err());
    assert!(c.try_request_revision(&id, &0, &hash(&w.env, 6)).is_err());
    assert!(c
        .try_open_dispute(&w.client, &id, &0, &hash(&w.env, 5))
        .is_err());
    assert!(c
        .try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release)
        .is_err());
    assert!(c
        .try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 1, 1800),
            &empty_inputs(&w.env)
        )
        .is_err());
    assert!(c
        .try_approve_scope_change(&w.freelancer, &id, &pid)
        .is_err());
    assert!(c.try_reject_scope_change(&w.freelancer, &id, &pid).is_err());
    assert!(c.try_fund_scope_change(&id, &pid).is_err());
    assert!(c.try_request_cancel(&w.client, &id).is_err());
    assert!(c.try_approve_cancel(&w.freelancer, &id).is_err());
    w.env.mock_all_auths();

    // Resolver path.
    c.approve_milestone(&id, &0);
    w.submit(&id, 1);
    c.open_dispute(&w.client, &id, &1, &hash(&w.env, 5));
    w.env.mock_auths(&[]);
    assert!(c
        .try_resolve_dispute(&id, &1, &DisputeOutcome::Release)
        .is_err());
    w.env.mock_all_auths();
    w.assert_invariants(&id);
}

#[test]
fn test_permissionless_auto_release_without_auth() {
    let w = World::new();
    let id = w.create_active();
    w.submit(&id, 0);
    w.env.mock_auths(&[]);
    w.set_time(w.now() + REVIEW_PERIOD + 1);
    w.contract().claim_auto_release(&id, &0);
    assert_eq!(
        w.contract().get_milestone(&id, &0).status,
        MilestoneStatus::Released
    );
    assert_eq!(w.balance(&w.freelancer), 1000);
    w.env.mock_all_auths();
    w.assert_invariants(&id);
}

#[test]
fn test_permissionless_refund_without_auth() {
    let w = World::new();
    let id = w.create_active();
    let deadline = w.contract().get_milestone(&id, &0).deadline;
    w.set_time(deadline + 1);
    w.env.mock_auths(&[]);
    w.contract().refund_expired_milestone(&id, &0);
    assert_eq!(
        w.contract().get_milestone(&id, &0).status,
        MilestoneStatus::Refunded
    );
}

// ---------------------------------------------------------------------------
// Accounting
// ---------------------------------------------------------------------------

#[test]
fn test_accounting_mixed_flow_scope_dispute_release() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let client_start = w.balance(&w.client);

    // Release milestone 0.
    w.submit(&id, 0);
    c.approve_milestone(&id, &0);

    // Scope change raises milestone 1 from 2000 to 2500 (+500, funded by client).
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 2500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    c.fund_scope_change(&id, &pid);
    assert_eq!(w.balance(&w.client), client_start - 500);

    // Submit milestone 1 and dispute it, then split.
    w.submit(&id, 1);
    c.open_dispute(&w.freelancer, &id, &1, &hash(&w.env, 5));
    c.resolve_dispute(&id, &1, &DisputeOutcome::Split(500, 2000));

    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.total_amount, 3500);
    assert_eq!(ag.total_deposited, 3500);
    assert_eq!(ag.released_total, 3000);
    assert_eq!(ag.refunded_total, 500);
    assert_eq!(w.balance(&w.contract_id), 0);
    assert_eq!(w.balance(&w.freelancer), 3000);
    assert_eq!(w.balance(&w.client), client_start);
    assert_eq!(w.balance(&w.client) + 3000, 1_000_000_000);
    w.assert_invariants(&id);
}

#[test]
fn test_accounting_scope_decrease_then_increase_no_insolvency() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();

    // Decrease total to 2500: 500 refunded. Deposited stays 3000.
    let p1 = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &p1);
    assert_eq!(c.get_agreement(&id).total_deposited, 3000);
    assert_eq!(c.get_agreement(&id).refunded_total, 500);
    assert_eq!(c.get_agreement(&id).total_amount, 2500);
    assert_eq!(w.balance(&w.contract_id), 2500);
    w.assert_invariants(&id);

    // Increase total to 2800: needs 300 more from the client.
    let p2 = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1800),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &p2);
    assert_eq!(
        c.get_scope_change(&id, &p2).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    c.fund_scope_change(&id, &p2);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 2800);
    assert_eq!(ag.total_deposited, 3300);
    assert_eq!(ag.refunded_total, 500);
    assert_eq!(w.balance(&w.contract_id), 2800);
    w.assert_invariants(&id);

    // Release all work: 2800 paid out, agreement Cancelled due to prior refund.
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.approve_milestone(&id, &0);
    c.approve_milestone(&id, &1);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(w.balance(&w.freelancer), 2800);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_accounting_milestones_never_paid_twice() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    // Dispute and resolve with refund.
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    c.resolve_dispute(&id, &0, &DisputeOutcome::Refund);
    // No path pays this milestone again.
    assert_eq!(
        c.try_approve_milestone(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Release),
        Err(Ok(Error::NoDispute))
    );
    assert_eq!(
        c.try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release),
        Err(Ok(Error::NoDispute))
    );
    assert_eq!(w.balance(&w.freelancer), 0);
    assert_eq!(w.balance(&w.contract_id), 2000);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

#[test]
fn test_events_are_emitted() {
    let w = World::new();
    let id = w.create_default();
    let count_after_create = w.env.events().all().events().len();
    assert!(count_after_create > 0);
    w.contract().accept_agreement(&id);
    let count_after_accept = w.env.events().all().events().len();
    assert!(count_after_accept > 0);
}

// ---------------------------------------------------------------------------
// F1: constructor network and token validation
// ---------------------------------------------------------------------------

#[test]
#[should_panic]
fn test_constructor_rejects_wrong_token() {
    let env = test_env();
    env.ledger().set_network_id(TESTNET_NETWORK_ID);
    let other = Address::generate(&env);
    env.register_at(&other, MockToken, ());
    env.register(StagePay, (other,));
}

#[test]
#[should_panic]
fn test_constructor_rejects_wrong_network() {
    let env = test_env();
    // Default test network id is all zeros, not Testnet.
    let token_id = Address::from_str(&env, TESTNET_XLM_SAC);
    env.register_at(&token_id, MockToken, ());
    env.register(StagePay, (token_id,));
}

#[test]
#[should_panic]
fn test_constructor_rejects_mainnet_network() {
    let env = test_env();
    let mainnet: [u8; 32] = [
        0x7a, 0xc3, 0x39, 0x97, 0x54, 0x4e, 0x31, 0x75, 0xd2, 0x66, 0xbd, 0x02, 0x24, 0x39, 0xb2,
        0x2c, 0xdb, 0x16, 0x50, 0x8c, 0x01, 0x16, 0x3f, 0x26, 0xe5, 0xcb, 0x2a, 0x3e, 0x10, 0x45,
        0xa9, 0x79,
    ];
    env.ledger().set_network_id(mainnet);
    let token_id = Address::from_str(&env, TESTNET_XLM_SAC);
    env.register_at(&token_id, MockToken, ());
    env.register(StagePay, (token_id,));
}

// ---------------------------------------------------------------------------
// F2: TTL renewal, archival boundary, deadline horizon
// ---------------------------------------------------------------------------

#[test]
fn test_ttl_extended_on_create_and_renewed_on_access() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
    let w = World::new();
    let id = w.create_active();
    let cid = w.contract_id.clone();

    let inst_ttl = w
        .env
        .as_contract(&cid, || w.env.storage().instance().get_ttl());
    assert!(inst_ttl >= INSTANCE_TTL_EXTEND_TO - 10);
    assert!(inst_ttl <= TESTNET_MAX_ENTRY_TTL);
    let ag_ttl = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Agreement(id))
    });
    let ms_ttl = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Milestones(id))
    });
    assert!(ag_ttl >= TTL_EXTEND_TO - 10);
    assert!(ms_ttl >= TTL_EXTEND_TO - 10);
    assert!(ag_ttl <= TESTNET_MAX_ENTRY_TTL);
    assert!(ms_ttl <= TESTNET_MAX_ENTRY_TTL);

    // Advance ledgers so remaining TTL falls below the renewal threshold.
    w.env
        .ledger()
        .set_sequence_number(TTL_EXTEND_TO - TTL_THRESHOLD / 2);
    let inst_before = w
        .env
        .as_contract(&cid, || w.env.storage().instance().get_ttl());
    let ag_before = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Agreement(id))
    });
    let ms_before = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Milestones(id))
    });
    assert!(inst_before < INSTANCE_TTL_THRESHOLD);
    assert!(ag_before < TTL_THRESHOLD);
    assert!(ms_before < TTL_THRESHOLD);

    // View calls renew instance and agreement/milestone TTLs.
    let _ = w.contract().get_agreement(&id);
    let _ = w.contract().get_milestones(&id);

    let inst_after = w
        .env
        .as_contract(&cid, || w.env.storage().instance().get_ttl());
    let ag_after = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Agreement(id))
    });
    let ms_after = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Milestones(id))
    });
    assert!(inst_after >= INSTANCE_TTL_EXTEND_TO - 10);
    assert!(ag_after >= TTL_EXTEND_TO - 10);
    assert!(ms_after >= TTL_EXTEND_TO - 10);
}

#[test]
fn test_scope_and_dispute_storage_ttl_renewed() {
    use soroban_sdk::testutils::storage::Persistent as _;
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let cid = w.contract_id.clone();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1800),
        &empty_inputs(&w.env),
    );
    let scope_ttl = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::ScopeChange(id, pid))
    });
    assert!(scope_ttl >= TTL_EXTEND_TO - 10);
    assert!(scope_ttl <= TESTNET_MAX_ENTRY_TTL);
    c.reject_scope_change(&w.client, &id, &pid);
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    let dispute_ttl = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Dispute(id, 0))
    });
    assert!(dispute_ttl >= TTL_EXTEND_TO - 10);
    assert!(dispute_ttl <= TESTNET_MAX_ENTRY_TTL);
    w.env
        .ledger()
        .set_sequence_number(TTL_EXTEND_TO - TTL_THRESHOLD / 2);
    let before = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::ScopeChange(id, pid))
    });
    assert!(before < TTL_THRESHOLD);
    let _ = c.get_scope_change(&id, &pid);
    let after = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::ScopeChange(id, pid))
    });
    assert!(after >= TTL_EXTEND_TO - 10);
}

#[test]
fn test_ttl_renewal_at_archival_boundary() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
    let w = World::new();
    let id = w.create_default();
    let cid = w.contract_id.clone();
    // One ledger before the original live_until boundary: remaining TTL is 1.
    w.env.ledger().set_sequence_number(TTL_EXTEND_TO - 1);
    let ag_ttl = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Agreement(id))
    });
    let inst_ttl = w
        .env
        .as_contract(&cid, || w.env.storage().instance().get_ttl());
    assert_eq!(ag_ttl, 1);
    assert_eq!(inst_ttl, 1);
    // A call at the boundary renews the TTLs before they expire.
    let ag = w.contract().get_agreement(&id);
    assert_eq!(ag.id, id);
    let ag_after = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Agreement(id))
    });
    let inst_after = w
        .env
        .as_contract(&cid, || w.env.storage().instance().get_ttl());
    assert!(ag_after >= TTL_EXTEND_TO - 10);
    assert!(inst_after >= INSTANCE_TTL_EXTEND_TO - 10);
    // Advance past the original boundary: without renewal these entries
    // would have been archived. The renewed entries are still live.
    w.env
        .ledger()
        .set_sequence_number(TTL_EXTEND_TO + 1_000_000);
    let ag_remaining = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Agreement(id))
    });
    let inst_remaining = w
        .env
        .as_contract(&cid, || w.env.storage().instance().get_ttl());
    assert!(ag_remaining > TTL_THRESHOLD);
    assert!(inst_remaining > INSTANCE_TTL_THRESHOLD);
    assert_eq!(w.contract().get_agreement(&id).id, id);
}

#[test]
fn test_ttl_targets_stay_within_testnet_max() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
    // Requested targets must stay below the Testnet maximum of 3,110,400.
    assert_eq!(TESTNET_MAX_ENTRY_TTL, 3_110_400);
    assert_eq!(TTL_EXTEND_TO, 3_000_000);
    assert_eq!(INSTANCE_TTL_EXTEND_TO, 3_000_000);
    assert!(TTL_EXTEND_TO < TESTNET_MAX_ENTRY_TTL);
    assert!(INSTANCE_TTL_EXTEND_TO < TESTNET_MAX_ENTRY_TTL);
    assert!(TTL_THRESHOLD <= TTL_EXTEND_TO);
    assert!(INSTANCE_TTL_THRESHOLD <= INSTANCE_TTL_EXTEND_TO);

    let w = World::new();
    let id = w.create_default();
    let cid = w.contract_id.clone();
    let inst_ttl = w
        .env
        .as_contract(&cid, || w.env.storage().instance().get_ttl());
    let ag_ttl = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Agreement(id))
    });
    let ms_ttl = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Milestones(id))
    });
    // The exact requested TTLs are applied, not clamped by the Testnet limit.
    assert_eq!(inst_ttl, INSTANCE_TTL_EXTEND_TO);
    assert_eq!(ag_ttl, TTL_EXTEND_TO);
    assert_eq!(ms_ttl, TTL_EXTEND_TO);
    assert!(inst_ttl <= TESTNET_MAX_ENTRY_TTL);
    assert!(ag_ttl <= TESTNET_MAX_ENTRY_TTL);
    assert!(ms_ttl <= TESTNET_MAX_ENTRY_TTL);
}

#[test]
fn test_max_deadline_leaves_ttl_margin() {
    use soroban_sdk::testutils::storage::Persistent as _;
    const LEDGER_CLOSE_SECONDS: u64 = 5;
    assert_eq!(MAX_DEADLINE_HORIZON, 90 * 86_400);
    let horizon_ledgers = MAX_DEADLINE_HORIZON / LEDGER_CLOSE_SECONDS;
    assert_eq!(horizon_ledgers, 1_555_200);
    let margin_ledgers = (TTL_EXTEND_TO as u64) - horizon_ledgers;
    assert_eq!(margin_ledgers, 1_444_800);
    // The margin is more than 57 days at the 5-second target close time.
    assert!(margin_ledgers >= 1_000_000);
    assert!(margin_ledgers * LEDGER_CLOSE_SECONDS >= 30 * 86_400);

    // A deadline at the full 90-day horizon is accepted.
    let w = World::new();
    let c = w.contract();
    let edge = vec![&w.env, w.ms_input(1, 1000, MAX_DEADLINE_HORIZON)];
    let id = c.create_agreement(&w.client, &w.freelancer, &w.resolver, &1000i128, &edge);
    let cid = w.contract_id.clone();
    let ms_ttl = w.env.as_contract(&cid, || {
        w.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Milestones(id))
    });
    assert_eq!(ms_ttl, TTL_EXTEND_TO);
    assert!((ms_ttl as u64) >= horizon_ledgers + 1_000_000);
    assert_eq!(
        c.get_milestone(&id, &0).deadline,
        w.now() + MAX_DEADLINE_HORIZON
    );
}

#[test]
fn test_deadline_horizon_enforced() {
    let w = World::new();
    let c = w.contract();
    let ninety_days = 90 * 86_400;
    assert_eq!(MAX_DEADLINE_HORIZON, ninety_days);
    let far = vec![&w.env, w.ms_input(1, 1000, ninety_days + 1)];
    assert_eq!(
        c.try_create_agreement(&w.client, &w.freelancer, &w.resolver, &1000i128, &far),
        Err(Ok(Error::InvalidDeadline))
    );
    let edge = vec![&w.env, w.ms_input(1, 1000, ninety_days)];
    let id = c.create_agreement(&w.client, &w.freelancer, &w.resolver, &1000i128, &edge);
    c.accept_agreement(&id);
    c.fund(&id, &1000);
    let far_edit = vec![
        &w.env,
        MilestoneEdit {
            index: 0,
            new_amount: None,
            new_deadline: Some(w.now() + ninety_days + 1),
            new_deliverable_hash: None,
        },
    ];
    assert_eq!(
        c.try_propose_scope_change(&w.client, &id, &far_edit, &empty_inputs(&w.env)),
        Err(Ok(Error::InvalidDeadline))
    );
    let far_new = vec![&w.env, w.ms_input(2, 500, ninety_days + 1)];
    assert_eq!(
        c.try_propose_scope_change(&w.client, &id, &empty_edits(&w.env), &far_new),
        Err(Ok(Error::InvalidDeadline))
    );
    w.assert_invariants(&id);
}

#[test]
fn test_review_and_revision_periods_fit_ttl() {
    assert_eq!(REVIEW_PERIOD, 3 * 86_400);
    assert_eq!(REVISION_WINDOW, 7 * 86_400);
    let review_ledgers = REVIEW_PERIOD / 5;
    let revision_ledgers = REVISION_WINDOW / 5;
    assert_eq!(review_ledgers, 51_840);
    assert_eq!(revision_ledgers, 120_960);
    assert!(review_ledgers < TTL_THRESHOLD as u64);
    assert!(revision_ledgers < TTL_THRESHOLD as u64);
    let horizon_ledgers = MAX_DEADLINE_HORIZON / 5;
    let margin_ledgers = (TTL_EXTEND_TO as u64) - horizon_ledgers;
    assert!(revision_ledgers < margin_ledgers);
    assert!(review_ledgers < margin_ledgers);

    // Revision request near the end of the review period extends the
    // deadline by REVISION_WINDOW, and the milestone remains usable.
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    let submitted_at = c.get_milestone(&id, &0).submitted_at;
    let request_at = submitted_at + REVIEW_PERIOD - 1;
    w.set_time(request_at);
    c.request_revision(&id, &0, &hash(&w.env, 7));
    let m = c.get_milestone(&id, &0);
    assert_eq!(m.status, MilestoneStatus::RevisionRequested);
    assert_eq!(m.deadline, request_at + REVISION_WINDOW);
    w.submit(&id, 0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Submitted);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// F3: reentrancy lock and rollback
// ---------------------------------------------------------------------------

#[test]
fn test_reentrancy_callback_blocked() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    w.submit(&id, 1);
    let submitted_at = c.get_milestone(&id, &1).submitted_at;
    w.set_time(submitted_at + REVIEW_PERIOD);
    let mt = MockTokenClient::new(&w.env, &w.token_id);
    mt.set_callback(&w.contract_id, &id, &1);
    // Approve milestone 0 -> token transfer -> token calls claim_auto_release.
    c.approve_milestone(&id, &0);
    // The callback tried to re-enter StagePay. The Soroban host rejects
    // contract re-entry outright (code 5); if the host allowed it, the
    // contract lock would return Error::Reentrancy (code 2). Either way the
    // callback must be rejected and state must stay consistent.
    let cb = mt.last_callback_result();
    assert!(
        cb == 2 || cb == 5,
        "callback re-entry must be rejected, got {}",
        cb
    );
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Submitted);
    assert_eq!(w.balance(&w.freelancer), 1000);
    assert_eq!(w.balance(&w.contract_id), 2000);
    w.assert_invariants(&id);
}

#[test]
fn test_lock_blocks_every_state_changing_function() {
    let w = World::new();
    let c = w.contract();
    w.env.as_contract(&w.contract_id, || {
        w.env
            .storage()
            .instance()
            .set(&DataKey::ReentrancyLock, &true);
    });
    let id = 0u64;
    let h = hash(&w.env, 3);
    let ms = w.default_milestones();
    let empty_e = empty_edits(&w.env);
    let empty_i = empty_inputs(&w.env);
    assert_eq!(
        c.try_create_agreement(&w.client, &w.freelancer, &w.resolver, &3000i128, &ms),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(c.try_accept_agreement(&id), Err(Ok(Error::Reentrancy)));
    assert_eq!(c.try_fund(&id, &1000), Err(Ok(Error::Reentrancy)));
    assert_eq!(
        c.try_cancel_agreement(&w.client, &id),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_request_cancel(&w.client, &id),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_withdraw_cancel(&w.client, &id),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_approve_cancel(&w.client, &id),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_submit_milestone(&id, &0, &h),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_request_revision(&id, &0, &h),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(c.try_approve_milestone(&id, &0), Err(Ok(Error::Reentrancy)));
    assert_eq!(
        c.try_claim_auto_release(&id, &0),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_refund_expired_milestone(&id, &0),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_propose_scope_change(&w.client, &id, &empty_e, &empty_i),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_approve_scope_change(&w.client, &id, &0),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(c.try_fund_scope_change(&id, &0), Err(Ok(Error::Reentrancy)));
    assert_eq!(
        c.try_reject_scope_change(&w.client, &id, &0),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_open_dispute(&w.client, &id, &0, &h),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Release),
        Err(Ok(Error::Reentrancy))
    );
    assert_eq!(
        c.try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release),
        Err(Ok(Error::Reentrancy))
    );
    // Reset the lock and confirm normal use resumes.
    w.env.as_contract(&w.contract_id, || {
        w.env
            .storage()
            .instance()
            .set(&DataKey::ReentrancyLock, &false);
    });
    let created = c.create_agreement(&w.client, &w.freelancer, &w.resolver, &3000i128, &ms);
    assert_eq!(created, 0);
}

#[test]
fn test_lock_released_after_error() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    // index 1 is Pending: the call takes the lock and then fails.
    assert_eq!(
        c.try_approve_milestone(&id, &1),
        Err(Ok(Error::InvalidState))
    );
    // A later state-changing call must not see a stuck lock.
    c.approve_milestone(&id, &0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_fund_transfer_rolls_back() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    c.accept_agreement(&id);
    let mt = MockTokenClient::new(&w.env, &w.token_id);
    let client_before = w.balance(&w.client);
    mt.set_fail(&true);
    assert!(c.try_fund(&id, &1000).is_err());
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Accepted);
    assert_eq!(ag.total_deposited, 0);
    assert_eq!(w.balance(&w.client), client_before);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
    mt.set_fail(&false);
    c.fund(&id, &1000);
    assert_eq!(c.get_agreement(&id).total_deposited, 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_release_transfer_rolls_back() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    let mt = MockTokenClient::new(&w.env, &w.token_id);
    let freelancer_before = w.balance(&w.freelancer);
    mt.set_fail(&true);
    assert!(c.try_approve_milestone(&id, &0).is_err());
    mt.set_fail(&false);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Submitted);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 0);
    assert_eq!(ag.terminal_count, 0);
    assert_eq!(ag.terminal_amount_total, 0);
    assert_eq!(ag.status, AgreementStatus::Active);
    assert_eq!(w.balance(&w.freelancer), freelancer_before);
    assert_eq!(w.balance(&w.contract_id), 3000);
    w.assert_invariants(&id);
    // The milestone can still be approved after the failed attempt.
    c.approve_milestone(&id, &0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_scope_funding_rolls_back() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 2500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    let mt = MockTokenClient::new(&w.env, &w.token_id);
    let client_before = w.balance(&w.client);
    mt.set_fail(&true);
    assert!(c.try_fund_scope_change(&id, &pid).is_err());
    mt.set_fail(&false);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(ag.total_amount, 3000);
    assert_eq!(ag.pending_scope_id, Some(pid));
    assert_eq!(
        c.get_scope_change(&id, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    assert_eq!(c.get_milestone(&id, &1).amount, 2000);
    assert_eq!(w.balance(&w.client), client_before);
    w.assert_invariants(&id);
    c.fund_scope_change(&id, &pid);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Applied);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_auto_release_transfer_rolls_back() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    let submitted_at = c.get_milestone(&id, &0).submitted_at;
    w.set_time(submitted_at + REVIEW_PERIOD);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(c.try_claim_auto_release(&id, &0), Err(Err(_))));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    mt.set_fail(&false);

    c.claim_auto_release(&id, &0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 1000);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_expired_refund_transfer_rolls_back() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let deadline = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline + 1);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_refund_expired_milestone(&id, &0),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    mt.set_fail(&false);

    c.refund_expired_milestone(&id, &0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_cancel_agreement_refund_rolls_back() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    c.accept_agreement(&id);
    c.fund(&id, &1000);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_cancel_agreement(&w.freelancer, &id),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    mt.set_fail(&false);

    c.cancel_agreement(&w.freelancer, &id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.refunded_total, 1000);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_approve_cancel_refund_rolls_back() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 2500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    c.request_cancel(&w.client, &id);
    let sc_before = c.get_scope_change(&id, &pid);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_approve_cancel(&w.freelancer, &id),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_scope_change(&id, &pid), &sc_before);
    assert_eq!(&c.get_pending_scope(&id), &Some(sc_before.clone()));
    assert_eq!(c.get_cancel_request(&id), Some(w.client.clone()));
    assert_eq!(c.get_agreement(&id).pending_scope_id, Some(pid));
    assert_eq!(
        c.get_agreement(&id).cancel_requester,
        Some(w.client.clone())
    );
    mt.set_fail(&false);

    c.approve_cancel(&w.freelancer, &id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(ag.cancel_requester, None);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Refunded);
    assert_eq!(w.balance(&w.client), client_before + 3000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_scope_decrease_refund_rolls_back() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1500),
        &empty_inputs(&w.env),
    );
    let sc_before = c.get_scope_change(&id, &pid);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_approve_scope_change(&w.freelancer, &id, &pid),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_scope_change(&id, &pid), &sc_before);
    assert_eq!(c.get_agreement(&id).pending_scope_id, Some(pid));
    assert_eq!(c.get_milestone(&id, &1).amount, 2000);
    mt.set_fail(&false);

    c.approve_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Applied);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 2500);
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(ag.refunded_total, 500);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(c.get_milestone(&id, &1).amount, 1500);
    assert_eq!(w.balance(&w.client), client_before + 500);
    assert_eq!(w.balance(&w.contract_id), contract_before - 500);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_resolve_dispute_release_transfer_rolls_back() {
    let w = World::new();
    let id = create_disputed_agreement(&w);
    let c = w.contract();
    let dispute_before = c.get_dispute(&id, &0);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Release),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_dispute(&id, &0), &dispute_before);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    mt.set_fail(&false);

    c.resolve_dispute(&id, &0, &DisputeOutcome::Release);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    assert!(c.get_dispute(&id, &0).resolved);
    assert_eq!(c.get_agreement(&id).released_total, 1000);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 1000);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_resolve_dispute_refund_transfer_rolls_back() {
    let w = World::new();
    let id = create_disputed_agreement(&w);
    let c = w.contract();
    let dispute_before = c.get_dispute(&id, &0);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Refund),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_dispute(&id, &0), &dispute_before);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    mt.set_fail(&false);

    c.resolve_dispute(&id, &0, &DisputeOutcome::Refund);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert!(c.get_dispute(&id, &0).resolved);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 0);
    assert_eq!(ag.refunded_total, 1000);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(w.balance(&w.freelancer), freelancer_before);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_resolve_dispute_split_first_transfer_rolls_back() {
    let w = World::new();
    let id = create_disputed_agreement(&w);
    let c = w.contract();
    let dispute_before = c.get_dispute(&id, &0);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Split(400, 600)),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_dispute(&id, &0), &dispute_before);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    mt.set_fail(&false);

    c.resolve_dispute(&id, &0, &DisputeOutcome::Split(400, 600));
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Split);
    let d = c.get_dispute(&id, &0);
    assert!(d.resolved);
    assert_eq!(d.client_amount, 400);
    assert_eq!(d.freelancer_amount, 600);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 600);
    assert_eq!(ag.refunded_total, 400);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 600);
    assert_eq!(w.balance(&w.client), client_before + 400);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_resolve_dispute_split_second_transfer_rolls_back() {
    let w = World::new();
    let id = create_disputed_agreement(&w);
    let c = w.contract();
    let dispute_before = c.get_dispute(&id, &0);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    // The first transfer to the freelancer succeeds; the second to the client fails.
    mt.set_fail_on_transfer(&2u32);
    assert!(matches!(
        c.try_resolve_dispute(&id, &0, &DisputeOutcome::Split(400, 600)),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_dispute(&id, &0), &dispute_before);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    mt.clear_fail_on_transfer();

    c.resolve_dispute(&id, &0, &DisputeOutcome::Split(400, 600));
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Split);
    let d = c.get_dispute(&id, &0);
    assert!(d.resolved);
    assert_eq!(d.client_amount, 400);
    assert_eq!(d.freelancer_amount, 600);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 600);
    assert_eq!(ag.refunded_total, 400);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 600);
    assert_eq!(w.balance(&w.client), client_before + 400);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_resolve_dispute_mutual_release_transfer_rolls_back() {
    let w = World::new();
    let id = create_disputed_agreement(&w);
    let c = w.contract();
    let dispute_before = c.get_dispute(&id, &0);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_dispute(&id, &0), &dispute_before);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    mt.set_fail(&false);

    c.resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    assert!(c.get_dispute(&id, &0).resolved);
    assert_eq!(c.get_agreement(&id).released_total, 1000);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 1000);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_resolve_dispute_mutual_refund_transfer_rolls_back() {
    let w = World::new();
    let id = create_disputed_agreement(&w);
    let c = w.contract();
    let dispute_before = c.get_dispute(&id, &0);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Refund),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_dispute(&id, &0), &dispute_before);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    mt.set_fail(&false);

    c.resolve_dispute_mutual(&id, &0, &DisputeOutcome::Refund);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert!(c.get_dispute(&id, &0).resolved);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 0);
    assert_eq!(ag.refunded_total, 1000);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(w.balance(&w.freelancer), freelancer_before);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_resolve_dispute_mutual_split_first_transfer_rolls_back() {
    let w = World::new();
    let id = create_disputed_agreement(&w);
    let c = w.contract();
    let dispute_before = c.get_dispute(&id, &0);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    mt.set_fail(&true);
    assert!(matches!(
        c.try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Split(400, 600)),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_dispute(&id, &0), &dispute_before);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    mt.set_fail(&false);

    c.resolve_dispute_mutual(&id, &0, &DisputeOutcome::Split(400, 600));
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Split);
    let d = c.get_dispute(&id, &0);
    assert!(d.resolved);
    assert_eq!(d.client_amount, 400);
    assert_eq!(d.freelancer_amount, 600);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 600);
    assert_eq!(ag.refunded_total, 400);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 600);
    assert_eq!(w.balance(&w.client), client_before + 400);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_failed_resolve_dispute_mutual_split_second_transfer_rolls_back() {
    let w = World::new();
    let id = create_disputed_agreement(&w);
    let c = w.contract();
    let dispute_before = c.get_dispute(&id, &0);
    let mt = w.token();
    let ag_before = c.get_agreement(&id);
    let ms_before = c.get_milestones(&id);
    let acct_before = c.get_accounting(&id);
    let client_before = w.balance(&w.client);
    let freelancer_before = w.balance(&w.freelancer);
    let contract_before = w.balance(&w.contract_id);

    // The first transfer to the freelancer succeeds; the second to the client fails.
    mt.set_fail_on_transfer(&2u32);
    assert!(matches!(
        c.try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Split(400, 600)),
        Err(Err(_))
    ));
    assert_rollback_unchanged(
        &w,
        id,
        &ag_before,
        &ms_before,
        &acct_before,
        client_before,
        freelancer_before,
        contract_before,
    );
    assert_eq!(&c.get_dispute(&id, &0), &dispute_before);
    assert_eq!(c.get_agreement(&id).open_disputes, 1);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    mt.clear_fail_on_transfer();

    c.resolve_dispute_mutual(&id, &0, &DisputeOutcome::Split(400, 600));
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Split);
    let d = c.get_dispute(&id, &0);
    assert!(d.resolved);
    assert_eq!(d.client_amount, 400);
    assert_eq!(d.freelancer_amount, 600);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.released_total, 600);
    assert_eq!(ag.refunded_total, 400);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 600);
    assert_eq!(w.balance(&w.client), client_before + 400);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// Multiple disputes and cross-agreement isolation
// ---------------------------------------------------------------------------

#[test]
fn test_multiple_simultaneous_disputes_resolution_order() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    c.open_dispute(&w.freelancer, &id, &1, &hash(&w.env, 6));
    assert_eq!(c.get_agreement(&id).open_disputes, 2);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Disputed);
    // Resolve the later milestone first.
    c.resolve_dispute(&id, &1, &DisputeOutcome::Refund);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.open_disputes, 1);
    assert_eq!(ag.status, AgreementStatus::Active);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Disputed);
    c.resolve_dispute(&id, &0, &DisputeOutcome::Release);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.open_disputes, 0);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.released_total, 1000);
    assert_eq!(ag.refunded_total, 2000);
    assert_eq!(ag.terminal_count, 2);
    assert_eq!(w.balance(&w.freelancer), 1000);
    assert_eq!(w.balance(&w.client), 1_000_000_000 - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_multiple_disputes_all_released_completes() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    c.open_dispute(&w.freelancer, &id, &1, &hash(&w.env, 6));
    c.resolve_dispute(&id, &0, &DisputeOutcome::Release);
    assert_eq!(c.get_agreement(&id).status, AgreementStatus::Active);
    c.resolve_dispute(&id, &1, &DisputeOutcome::Release);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Completed);
    assert_eq!(ag.open_disputes, 0);
    assert_eq!(w.balance(&w.freelancer), 3000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_multiple_agreements_token_balance_and_isolation() {
    let w = World::new();
    let c = w.contract();
    let id0 = w.create_active();
    let id1 = w.create_active();
    let a0 = c.get_accounting(&id0);
    let a1 = c.get_accounting(&id1);
    assert_eq!(a0.escrow_balance, 3000);
    assert_eq!(a1.escrow_balance, 3000);
    assert_eq!(a0.contract_token_balance, 6000);
    assert_eq!(a1.contract_token_balance, 6000);
    assert_eq!(
        a0.contract_token_balance,
        a0.escrow_balance + a1.escrow_balance
    );
    assert_eq!(w.balance(&w.contract_id), 6000);
    // Complete agreement 0 while agreement 1 stays untouched.
    w.submit(&id0, 0);
    w.submit(&id0, 1);
    c.approve_milestone(&id0, &0);
    assert_eq!(c.get_accounting(&id1).escrow_balance, 3000);
    c.approve_milestone(&id0, &1);
    assert_eq!(c.get_agreement(&id0).status, AgreementStatus::Completed);
    let a0_end = c.get_accounting(&id0);
    let a1_end = c.get_accounting(&id1);
    assert_eq!(a0_end.escrow_balance, 0);
    assert_eq!(a0_end.outstanding_obligations, 0);
    assert_eq!(a0_end.released_total, 3000);
    assert_eq!(a1_end.escrow_balance, 3000);
    assert_eq!(a1_end.outstanding_obligations, 3000);
    assert_eq!(a1_end.total_deposited, 3000);
    assert_eq!(a1_end.released_total, 0);
    assert_eq!(a1_end.contract_token_balance, 3000);
    let ag1 = c.get_agreement(&id1);
    assert_eq!(ag1.status, AgreementStatus::Active);
    assert_eq!(ag1.total_deposited, 3000);
    assert_eq!(w.balance(&w.freelancer), 3000);
    assert_eq!(w.balance(&w.contract_id), 3000);
    w.assert_invariants_multi(&id0);
    w.assert_invariants_multi(&id1);
}

// ---------------------------------------------------------------------------
// F4: cancellation consistency
// ---------------------------------------------------------------------------

#[test]
fn test_cancel_rejects_pending_scope_proposal_pending() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Pending);
    c.request_cancel(&w.client, &id);
    assert_eq!(c.get_cancel_request(&id), Some(w.client.clone()));
    c.approve_cancel(&w.freelancer, &id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(ag.cancel_requester, None);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Refunded);
    assert_eq!(w.balance(&w.contract_id), 0);
    assert_eq!(w.balance(&w.client), 1_000_000_000);
    w.assert_invariants(&id);
}

#[test]
fn test_cancel_rejects_pending_scope_proposal_awaiting_funding() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 2500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(
        c.get_scope_change(&id, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    c.request_cancel(&w.client, &id);
    c.approve_cancel(&w.freelancer, &id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(ag.total_amount, 3000);
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(ag.refunded_total, 3000);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(
        c.try_fund_scope_change(&id, &pid),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(w.balance(&w.contract_id), 0);
    assert_eq!(w.balance(&w.client), 1_000_000_000);
    w.assert_invariants(&id);
}

#[test]
fn test_withdraw_cancel() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    c.request_cancel(&w.client, &id);
    // Only the requester may withdraw.
    assert_eq!(
        c.try_withdraw_cancel(&w.freelancer, &id),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        c.try_withdraw_cancel(&w.outsider, &id),
        Err(Ok(Error::NotAuthorized))
    );
    c.withdraw_cancel(&w.client, &id);
    assert_eq!(c.get_cancel_request(&id), None);
    assert_eq!(c.get_agreement(&id).cancel_requester, None);
    // Approval after withdrawal must fail.
    assert_eq!(
        c.try_approve_cancel(&w.freelancer, &id),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_withdraw_cancel(&w.client, &id),
        Err(Ok(Error::NotAuthorized))
    );
    // A new request can be made and withdrawn by the new requester.
    c.request_cancel(&w.freelancer, &id);
    assert_eq!(c.get_cancel_request(&id), Some(w.freelancer.clone()));
    assert_eq!(
        c.try_withdraw_cancel(&w.client, &id),
        Err(Ok(Error::NotAuthorized))
    );
    c.withdraw_cancel(&w.freelancer, &id);
    assert_eq!(c.get_cancel_request(&id), None);
    w.assert_invariants(&id);
}

#[test]
fn test_submit_clears_cancel_request() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    c.request_cancel(&w.client, &id);
    assert_eq!(c.get_cancel_request(&id), Some(w.client.clone()));
    // Submitting a milestone clears the pending cancel request.
    w.submit(&id, 0);
    assert_eq!(c.get_cancel_request(&id), None);
    assert_eq!(c.get_agreement(&id).cancel_requester, None);
    // Cancellation cannot get stuck: it is simply no longer pending.
    assert_eq!(
        c.try_approve_cancel(&w.freelancer, &id),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.try_withdraw_cancel(&w.client, &id),
        Err(Ok(Error::NotAuthorized))
    );
    w.assert_invariants(&id);
}

#[test]
fn test_cancel_refunds_actual_escrow() {
    let w = World::new();
    let id = w.create_default();
    let c = w.contract();
    let client_before = w.balance(&w.client);
    c.accept_agreement(&id);
    // Partial funding leaves the agreement in Accepted with 1000 in escrow.
    c.fund(&id, &1000);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Accepted);
    assert_eq!(ag.total_deposited, 1000);
    assert_eq!(c.get_accounting(&id).escrow_balance, 1000);
    c.cancel_agreement(&w.freelancer, &id);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.refunded_total, 1000);
    let acct = c.get_accounting(&id);
    assert_eq!(acct.escrow_balance, 0);
    assert_eq!(acct.contract_token_balance, 0);
    assert_eq!(w.balance(&w.client), client_before);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// F5: stale scope proposals
// ---------------------------------------------------------------------------

#[test]
fn test_stale_scope_pending_does_not_block_new_proposal() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid0 = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    // Submitting the targeted milestone makes pid0 stale.
    w.submit(&id, 0);
    assert_eq!(
        c.try_approve_scope_change(&w.freelancer, &id, &pid0),
        Err(Ok(Error::ProposalStale))
    );
    // A new proposal auto-rejects the stale one and succeeds.
    let pid1 = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1800),
        &empty_inputs(&w.env),
    );
    assert_eq!(pid1, pid0 + 1);
    assert_eq!(c.get_scope_change(&id, &pid0).status, ScopeStatus::Rejected);
    assert_eq!(c.get_scope_change(&id, &pid1).status, ScopeStatus::Pending);
    assert_eq!(
        c.get_pending_scope(&id),
        Some(c.get_scope_change(&id, &pid1))
    );
    c.approve_scope_change(&w.freelancer, &id, &pid1);
    assert_eq!(c.get_scope_change(&id, &pid1).status, ScopeStatus::Applied);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 2800);
    assert_eq!(ag.refunded_total, 200);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(c.get_milestone(&id, &1).amount, 1800);
    assert_eq!(w.balance(&w.client), 1_000_000_000 - 2800);
    w.assert_invariants(&id);
}

#[test]
fn test_stale_scope_awaiting_funding_after_submit() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid0 = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid0);
    assert_eq!(
        c.get_scope_change(&id, &pid0).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    // Submit between approval and funding: proposal becomes stale.
    w.submit(&id, 0);
    assert_eq!(
        c.try_fund_scope_change(&id, &pid0),
        Err(Ok(Error::ProposalStale))
    );
    assert_eq!(
        c.get_scope_change(&id, &pid0).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    assert_eq!(c.get_agreement(&id).pending_scope_id, Some(pid0));
    assert_eq!(c.get_agreement(&id).total_deposited, 3000);
    // Stale proposal does not block a new one.
    let pid1 = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1800),
        &empty_inputs(&w.env),
    );
    assert_eq!(pid1, pid0 + 1);
    assert_eq!(c.get_scope_change(&id, &pid0).status, ScopeStatus::Rejected);
    assert_eq!(c.get_pending_scope(&id).unwrap().id, pid1);
    c.approve_scope_change(&w.freelancer, &id, &pid1);
    assert_eq!(c.get_scope_change(&id, &pid1).status, ScopeStatus::Applied);
    assert_eq!(c.get_agreement(&id).total_amount, 2800);
    assert_eq!(c.get_agreement(&id).refunded_total, 200);
    assert_eq!(w.balance(&w.client), 1_000_000_000 - 2800);
    w.assert_invariants(&id);
}

#[test]
fn test_stale_scope_awaiting_funding_after_refund() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid0 = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 2500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid0);
    assert_eq!(
        c.get_scope_change(&id, &pid0).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    // Refund milestone 0 after its deadline, between approval and funding.
    let deadline0 = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline0 + 1);
    c.refund_expired_milestone(&id, &0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(
        c.try_fund_scope_change(&id, &pid0),
        Err(Ok(Error::ProposalStale))
    );
    assert_eq!(
        c.get_scope_change(&id, &pid0).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    assert_eq!(c.get_agreement(&id).total_deposited, 3000);
    // New proposal adding a milestone auto-rejects the stale one.
    let new_ms = vec![&w.env, w.ms_input(5, 1000, 3000)];
    let pid1 = c.propose_scope_change(&w.client, &id, &empty_edits(&w.env), &new_ms);
    assert_eq!(pid1, pid0 + 1);
    assert_eq!(c.get_scope_change(&id, &pid0).status, ScopeStatus::Rejected);
    assert_eq!(c.get_pending_scope(&id).unwrap().id, pid1);
    c.approve_scope_change(&w.freelancer, &id, &pid1);
    assert_eq!(
        c.get_scope_change(&id, &pid1).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    c.fund_scope_change(&id, &pid1);
    assert_eq!(c.get_scope_change(&id, &pid1).status, ScopeStatus::Applied);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 4000);
    assert_eq!(ag.total_deposited, 4000);
    assert_eq!(ag.milestone_count, 3);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(c.get_accounting(&id).escrow_balance, 3000);
    assert_eq!(w.balance(&w.contract_id), 3000);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// Wrong-actor authorization
// ---------------------------------------------------------------------------

#[test]
fn test_wrong_actor_matrix() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    w.submit(&id, 0);
    assert_eq!(
        c.try_cancel_agreement(&w.outsider, &id),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        c.try_request_cancel(&w.outsider, &id),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        c.try_approve_cancel(&w.outsider, &id),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        c.try_withdraw_cancel(&w.outsider, &id),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        c.try_propose_scope_change(
            &w.outsider,
            &id,
            &edit_amount(&w.env, 1, 1800),
            &empty_inputs(&w.env)
        ),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        c.try_open_dispute(&w.outsider, &id, &0, &hash(&w.env, 5)),
        Err(Ok(Error::NotAuthorized))
    );
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 1, 1800),
        &empty_inputs(&w.env),
    );
    assert_eq!(
        c.try_approve_scope_change(&w.outsider, &id, &pid),
        Err(Ok(Error::NotAuthorized))
    );
    // The proposer cannot approve their own proposal.
    assert_eq!(
        c.try_approve_scope_change(&w.client, &id, &pid),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        c.try_reject_scope_change(&w.outsider, &id, &pid),
        Err(Ok(Error::NotAuthorized))
    );
    c.reject_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(c.get_pending_scope(&id), None);
    w.assert_invariants(&id);
}

#[test]
fn test_wrong_party_signed_auth_rejected() {
    let w = World::new();
    let c = w.contract();
    let id = w.create_default();
    // accept_agreement requires the freelancer, not the client.
    mock_only(
        &w,
        &w.client,
        "accept_agreement",
        vec![&w.env, id.into_val(&w.env)],
    );
    assert!(c.try_accept_agreement(&id).is_err());
    w.env.mock_all_auths();
    c.accept_agreement(&id);
    // fund requires the client, not the freelancer.
    mock_only(
        &w,
        &w.freelancer,
        "fund",
        vec![&w.env, id.into_val(&w.env), 3000i128.into_val(&w.env)],
    );
    assert!(c.try_fund(&id, &3000).is_err());
    w.env.mock_all_auths();
    c.fund(&id, &3000);
    // submit_milestone requires the freelancer, not the client.
    mock_only(
        &w,
        &w.client,
        "submit_milestone",
        vec![
            &w.env,
            id.into_val(&w.env),
            0u32.into_val(&w.env),
            hash(&w.env, 9).into_val(&w.env),
        ],
    );
    assert!(c.try_submit_milestone(&id, &0, &hash(&w.env, 9)).is_err());
    w.env.mock_all_auths();
    w.submit(&id, 0);
    // request_revision requires the client, not the freelancer.
    mock_only(
        &w,
        &w.freelancer,
        "request_revision",
        vec![
            &w.env,
            id.into_val(&w.env),
            0u32.into_val(&w.env),
            hash(&w.env, 7).into_val(&w.env),
        ],
    );
    assert!(c.try_request_revision(&id, &0, &hash(&w.env, 7)).is_err());
    w.env.mock_all_auths();
    c.request_revision(&id, &0, &hash(&w.env, 7));
    w.submit(&id, 0);
    // resolve_dispute_mutual requires both client and freelancer.
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    mock_only(
        &w,
        &w.freelancer,
        "resolve_dispute_mutual",
        vec![
            &w.env,
            id.into_val(&w.env),
            0u32.into_val(&w.env),
            DisputeOutcome::Release.into_val(&w.env),
        ],
    );
    assert!(c
        .try_resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release)
        .is_err());
    w.env.mock_all_auths();
    c.resolve_dispute_mutual(&id, &0, &DisputeOutcome::Release);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    w.assert_invariants(&id);

    // fund_scope_change requires the client.
    let w2 = World::new();
    let id2 = w2.create_active();
    let c2 = w2.contract();
    let pid = c2.propose_scope_change(
        &w2.client,
        &id2,
        &edit_amount(&w2.env, 1, 2500),
        &empty_inputs(&w2.env),
    );
    c2.approve_scope_change(&w2.freelancer, &id2, &pid);
    assert_eq!(
        c2.get_scope_change(&id2, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    mock_only(
        &w2,
        &w2.freelancer,
        "fund_scope_change",
        vec![&w2.env, id2.into_val(&w2.env), pid.into_val(&w2.env)],
    );
    assert!(c2.try_fund_scope_change(&id2, &pid).is_err());
    w2.env.mock_all_auths();
    c2.fund_scope_change(&id2, &pid);
    assert_eq!(c2.get_scope_change(&id2, &pid).status, ScopeStatus::Applied);
    w2.assert_invariants(&id2);
}

// ---------------------------------------------------------------------------
// F7/F8/F9: escrow checks, accounting view
// ---------------------------------------------------------------------------

fn forged_agreement(env: &Env, deposited: i128, released: i128, refunded: i128) -> Agreement {
    let a = Address::generate(env);
    Agreement {
        id: 0,
        client: a.clone(),
        freelancer: a.clone(),
        resolver: a,
        total_amount: 100,
        total_deposited: deposited,
        released_total: released,
        refunded_total: refunded,
        terminal_amount_total: 0,
        status: AgreementStatus::Active,
        milestone_count: 1,
        terminal_count: 0,
        open_disputes: 0,
        scope_count: 0,
        pending_scope_id: None,
        cancel_requester: None,
        created_at: 0,
        accepted_at: 0,
    }
}

#[test]
fn test_escrow_of_rejects_negative_balance() {
    let env = test_env();
    assert_eq!(
        escrow_of(&forged_agreement(&env, 100, 150, 0)),
        Err(Error::InvalidAccounting)
    );
    assert_eq!(
        escrow_of(&forged_agreement(&env, 100, 50, 60)),
        Err(Error::InvalidAccounting)
    );
    assert_eq!(escrow_of(&forged_agreement(&env, 100, 40, 60)), Ok(0));
    assert_eq!(escrow_of(&forged_agreement(&env, 100, 0, 0)), Ok(100));
}

// ---------------------------------------------------------------------------
// F1: terminal stale metadata cleanup
// ---------------------------------------------------------------------------

#[test]
fn test_approve_milestone_close_clears_pending_scope() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let freelancer_before = w.balance(&w.freelancer);
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.approve_milestone(&id, &0);
    assert_eq!(c.get_agreement(&id).status, AgreementStatus::Active);
    assert_eq!(c.get_agreement(&id).pending_scope_id, Some(pid));
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Pending);
    c.approve_milestone(&id, &1);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Completed);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 3000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_auto_release_close_clears_pending_scope() {
    let w = World::new();
    let id = create_active_single_milestone(&w);
    let c = w.contract();
    let freelancer_before = w.balance(&w.freelancer);
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    w.submit(&id, 0);
    let submitted_at = c.get_milestone(&id, &0).submitted_at;
    w.set_time(submitted_at + REVIEW_PERIOD);
    c.claim_auto_release(&id, &0);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Completed);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 1000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_expired_refund_close_clears_pending_scope() {
    let w = World::new();
    let id = create_active_single_milestone(&w);
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(
        c.get_scope_change(&id, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    let deadline = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline + 1);
    let client_before = w.balance(&w.client);
    c.refund_expired_milestone(&id, &0);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(ag.cancel_requester, None);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_resolve_dispute_close_clears_pending_scope() {
    let w = World::new();
    let id = create_active_single_milestone(&w);
    let c = w.contract();
    let freelancer_before = w.balance(&w.freelancer);
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    c.resolve_dispute(&id, &0, &DisputeOutcome::Release);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Completed);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(ag.open_disputes, 0);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Released);
    let dispute = c.get_dispute(&id, &0);
    assert!(dispute.resolved);
    assert_eq!(dispute.client_amount, 0);
    assert_eq!(dispute.freelancer_amount, 1000);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 1000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_mutual_dispute_resolution_close_clears_pending_scope() {
    let w = World::new();
    let id = create_active_single_milestone(&w);
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    w.submit(&id, 0);
    c.open_dispute(&w.client, &id, &0, &hash(&w.env, 5));
    let client_before = w.balance(&w.client);
    c.resolve_dispute_mutual(&id, &0, &DisputeOutcome::Refund);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(ag.cancel_requester, None);
    assert_eq!(ag.open_disputes, 0);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    let dispute = c.get_dispute(&id, &0);
    assert!(dispute.resolved);
    assert_eq!(dispute.client_amount, 1000);
    assert_eq!(dispute.freelancer_amount, 0);
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_terminal_close_rejects_pending_scope_that_adds_milestones() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let freelancer_before = w.balance(&w.freelancer);
    let new_ms = vec![&w.env, w.ms_input(3, 500, 5000)];
    let pid = c.propose_scope_change(&w.client, &id, &empty_edits(&w.env), &new_ms);
    w.submit(&id, 0);
    w.submit(&id, 1);
    c.approve_milestone(&id, &0);
    c.approve_milestone(&id, &1);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Completed);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(ag.milestone_count, 2);
    assert_eq!(c.get_pending_scope(&id), None);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(w.balance(&w.freelancer), freelancer_before + 3000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

#[test]
fn test_refund_during_pending_cancel_clears_cancel_requester() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let deadline0 = c.get_milestone(&id, &0).deadline;
    c.request_cancel(&w.client, &id);
    assert_eq!(c.get_cancel_request(&id), Some(w.client.clone()));
    w.set_time(deadline0 + 1);
    let client_before = w.balance(&w.client);
    let contract_before = w.balance(&w.contract_id);
    c.refund_expired_milestone(&id, &0);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Active);
    assert_eq!(ag.cancel_requester, None);
    assert_eq!(c.get_cancel_request(&id), None);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Pending);
    assert_eq!(
        c.try_approve_cancel(&w.freelancer, &id),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(w.balance(&w.client), client_before + 1000);
    assert_eq!(w.balance(&w.contract_id), contract_before - 1000);
    w.assert_invariants(&id);
}

#[test]
fn test_terminal_refund_with_pending_cancel_request_clears_cancel_requester() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let deadline1 = c.get_milestone(&id, &1).deadline;
    c.request_cancel(&w.client, &id);
    w.set_time(deadline1 + 1);
    let client_before = w.balance(&w.client);
    c.refund_expired_milestone(&id, &0);
    c.refund_expired_milestone(&id, &1);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.status, AgreementStatus::Cancelled);
    assert_eq!(ag.cancel_requester, None);
    assert_eq!(c.get_cancel_request(&id), None);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Refunded);
    assert_eq!(c.get_milestone(&id, &1).status, MilestoneStatus::Refunded);
    assert_eq!(w.balance(&w.client), client_before + 3000);
    assert_eq!(w.balance(&w.contract_id), 0);
    w.assert_invariants(&id);
}

// ---------------------------------------------------------------------------
// F3: expired pending milestone scope edits
// ---------------------------------------------------------------------------

#[test]
fn test_expired_milestone_amount_edit_requires_deadline() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let deadline0 = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline0 + 1);
    assert_eq!(
        c.try_propose_scope_change(
            &w.client,
            &id,
            &edit_amount(&w.env, 0, 1500),
            &empty_inputs(&w.env),
        ),
        Err(Ok(Error::InvalidDeadline))
    );
    let ag = c.get_agreement(&id);
    assert_eq!(ag.scope_count, 0);
    assert_eq!(ag.pending_scope_id, None);
    w.assert_invariants(&id);
}

#[test]
fn test_expired_milestone_hash_edit_requires_deadline() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let deadline0 = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline0);
    let edits = vec![
        &w.env,
        MilestoneEdit {
            index: 0,
            new_amount: None,
            new_deadline: None,
            new_deliverable_hash: Some(hash(&w.env, 7)),
        },
    ];
    assert_eq!(
        c.try_propose_scope_change(&w.client, &id, &edits, &empty_inputs(&w.env)),
        Err(Ok(Error::InvalidDeadline))
    );
    let ag = c.get_agreement(&id);
    assert_eq!(ag.scope_count, 0);
    assert_eq!(ag.pending_scope_id, None);
    w.assert_invariants(&id);
}

#[test]
fn test_expired_milestone_edit_with_valid_deadline_extension_succeeds() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let deadline0 = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline0 + 1);
    let new_deadline = w.now() + 500;
    let edits = vec![
        &w.env,
        MilestoneEdit {
            index: 0,
            new_amount: Some(1500),
            new_deadline: Some(new_deadline),
            new_deliverable_hash: Some(hash(&w.env, 7)),
        },
    ];
    let pid = c.propose_scope_change(&w.client, &id, &edits, &empty_inputs(&w.env));
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Pending);
    c.approve_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(
        c.get_scope_change(&id, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    let client_before_fund = w.balance(&w.client);
    let contract_before_fund = w.balance(&w.contract_id);
    c.fund_scope_change(&id, &pid);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Applied);
    let m = c.get_milestone(&id, &0);
    assert_eq!(m.amount, 1500);
    assert_eq!(m.deadline, new_deadline);
    assert_eq!(m.deliverable_hash, hash(&w.env, 7));
    assert_eq!(c.get_milestone(&id, &1).amount, 2000);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 3500);
    assert_eq!(ag.total_deposited, 3500);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(w.balance(&w.client), client_before_fund - 500);
    assert_eq!(w.balance(&w.contract_id), contract_before_fund + 500);
    w.submit(&id, 0);
    assert_eq!(c.get_milestone(&id, &0).status, MilestoneStatus::Submitted);
    w.assert_invariants(&id);
}

#[test]
fn test_expired_milestone_edit_rejects_deadline_beyond_horizon() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let deadline0 = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline0 + 1);
    let far_deadline = w.now() + MAX_DEADLINE_HORIZON + 1;
    let edits = vec![
        &w.env,
        MilestoneEdit {
            index: 0,
            new_amount: None,
            new_deadline: Some(far_deadline),
            new_deliverable_hash: None,
        },
    ];
    assert_eq!(
        c.try_propose_scope_change(&w.client, &id, &edits, &empty_inputs(&w.env)),
        Err(Ok(Error::InvalidDeadline))
    );
    assert_eq!(c.get_agreement(&id).scope_count, 0);
    w.assert_invariants(&id);
}

#[test]
fn test_scope_proposal_after_target_expiry_rejected_on_approval() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    let deadline0 = c.get_milestone(&id, &0).deadline;
    w.set_time(deadline0 + 1);
    assert_eq!(
        c.try_approve_scope_change(&w.freelancer, &id, &pid),
        Err(Ok(Error::InvalidDeadline))
    );
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Pending);
    assert_eq!(c.get_agreement(&id).pending_scope_id, Some(pid));
    let pid1 = c.propose_scope_change(
        &w.freelancer,
        &id,
        &edit_amount(&w.env, 1, 1800),
        &empty_inputs(&w.env),
    );
    assert_eq!(pid1, pid + 1);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Rejected);
    assert_eq!(c.get_scope_change(&id, &pid1).status, ScopeStatus::Pending);
    assert_eq!(c.get_agreement(&id).pending_scope_id, Some(pid1));
    w.assert_invariants(&id);
}

#[test]
fn test_scope_funding_after_target_expiry_rejected() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let pid = c.propose_scope_change(
        &w.client,
        &id,
        &edit_amount(&w.env, 0, 1500),
        &empty_inputs(&w.env),
    );
    c.approve_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(
        c.get_scope_change(&id, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    let deadline0 = c.get_milestone(&id, &0).deadline;
    let client_before = w.balance(&w.client);
    let contract_before = w.balance(&w.contract_id);
    let accounting_before = c.get_accounting(&id);
    w.set_time(deadline0 + 1);
    assert_eq!(
        c.try_fund_scope_change(&id, &pid),
        Err(Ok(Error::InvalidDeadline))
    );
    assert_eq!(
        c.get_scope_change(&id, &pid).status,
        ScopeStatus::ApprovedAwaitingFunding
    );
    let ag = c.get_agreement(&id);
    assert_eq!(ag.pending_scope_id, Some(pid));
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(w.balance(&w.client), client_before);
    assert_eq!(w.balance(&w.contract_id), contract_before);
    assert_eq!(c.get_accounting(&id), accounting_before);
    w.assert_invariants(&id);
}

#[test]
fn test_future_milestone_hash_edit_without_deadline_still_succeeds() {
    let w = World::new();
    let id = w.create_active();
    let c = w.contract();
    let before = c.get_milestone(&id, &0);
    let client_before = w.balance(&w.client);
    let contract_before = w.balance(&w.contract_id);
    let edits = vec![
        &w.env,
        MilestoneEdit {
            index: 0,
            new_amount: None,
            new_deadline: None,
            new_deliverable_hash: Some(hash(&w.env, 7)),
        },
    ];
    let pid = c.propose_scope_change(&w.client, &id, &edits, &empty_inputs(&w.env));
    c.approve_scope_change(&w.freelancer, &id, &pid);
    assert_eq!(c.get_scope_change(&id, &pid).status, ScopeStatus::Applied);
    let after = c.get_milestone(&id, &0);
    assert_eq!(after.deliverable_hash, hash(&w.env, 7));
    assert_eq!(after.deadline, before.deadline);
    assert_eq!(after.amount, before.amount);
    let ag = c.get_agreement(&id);
    assert_eq!(ag.total_amount, 3000);
    assert_eq!(ag.total_deposited, 3000);
    assert_eq!(ag.refunded_total, 0);
    assert_eq!(ag.pending_scope_id, None);
    assert_eq!(w.balance(&w.client), client_before);
    assert_eq!(w.balance(&w.contract_id), contract_before);
    w.assert_invariants(&id);
}
