use soroban_sdk::{contracttype, Address, BytesN, Vec};

/// Three-day review period in seconds.
pub const REVIEW_PERIOD: u64 = 259_200;
/// Extra time given to the freelancer after a revision request (7 days).
pub const REVISION_WINDOW: u64 = 604_800;
/// Maximum number of milestones per agreement (including added milestones).
pub const MAX_MILESTONES: u32 = 20;
/// Maximum number of scope-change proposals per agreement.
pub const MAX_SCOPE_CHANGES: u32 = 50;
/// Maximum number of revision requests per milestone.
pub const MAX_REVISIONS: u32 = 3;

/// Maximum time between creation and a milestone deadline (90 days).
/// Any milestone deadline must be later than now and at most now + this value.
/// At the Testnet target close time of 5 seconds per ledger, 90 days is
/// 1,555,200 ledgers. This leaves 1,444,800 ledgers of margin inside the
/// 3,000,000-ledger persistent TTL extension target.
pub const MAX_DEADLINE_HORIZON: u64 = 7_776_000;

/// Current Stellar Testnet maximum TTL for any entry, in ledgers
/// (`max_entry_ttl`; about 180 days at the 5-second target close time).
pub const TESTNET_MAX_ENTRY_TTL: u32 = 3_110_400;

/// Persistent storage TTL settings, in ledgers (about 5 seconds per ledger).
/// Threshold is about 58 days (1,000,000 ledgers).
/// Extend target is 3,000,000 ledgers (about 174 days), below the Testnet
/// maximum of 3,110,400 ledgers. This covers the 90-day deadline horizon with
/// margin, the 7-day revision window, and the 3-day review period.
pub const TTL_THRESHOLD: u32 = 1_000_000;
pub const TTL_EXTEND_TO: u32 = 3_000_000;

/// Instance storage TTL settings, in ledgers. Renewed on every public call.
pub const INSTANCE_TTL_THRESHOLD: u32 = 1_000_000;
pub const INSTANCE_TTL_EXTEND_TO: u32 = 3_000_000;

/// SHA-256 of the Stellar Testnet passphrase: "Test SDF Network ; September 2015".
pub const TESTNET_NETWORK_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44,
    0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];

/// Official native XLM Stellar Asset Contract (SAC) address on Stellar Testnet.
/// Source: Stellar docs, Stellar Expert, and `stellar contract id asset
/// --network testnet --asset native`.
pub const TESTNET_XLM_SAC: &str = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AgreementStatus {
    Created,
    Accepted,
    Active,
    Completed,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MilestoneStatus {
    Pending,
    Submitted,
    RevisionRequested,
    Disputed,
    Released,
    Refunded,
    Split,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ScopeStatus {
    Pending,
    ApprovedAwaitingFunding,
    Applied,
    Rejected,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DisputeOutcome {
    Release,
    Refund,
    Split(i128, i128),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneInput {
    pub amount: i128,
    pub deliverable_hash: BytesN<32>,
    pub deadline: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Milestone {
    pub amount: i128,
    /// Hash of the agreed deliverable. Changes only through a scope change.
    pub deliverable_hash: BytesN<32>,
    pub deadline: u64,
    pub status: MilestoneStatus,
    /// Hash of the freelancer's submitted work.
    pub submission_hash: Option<BytesN<32>>,
    pub submitted_at: u64,
    pub revision_count: u32,
    pub feedback_hash: Option<BytesN<32>>,
    pub revision_requested_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Agreement {
    pub id: u64,
    pub client: Address,
    pub freelancer: Address,
    pub resolver: Address,
    /// Sum of all milestone amounts (current obligations).
    pub total_amount: i128,
    /// Cumulative client deposits. Never decreases.
    pub total_deposited: i128,
    /// Cumulative payments to the freelancer.
    pub released_total: i128,
    /// Cumulative refunds to the client.
    pub refunded_total: i128,
    /// Sum of amounts of terminal milestones.
    pub terminal_amount_total: i128,
    pub status: AgreementStatus,
    pub milestone_count: u32,
    pub terminal_count: u32,
    pub open_disputes: u32,
    pub scope_count: u32,
    pub pending_scope_id: Option<u32>,
    pub cancel_requester: Option<Address>,
    pub created_at: u64,
    pub accepted_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneEdit {
    pub index: u32,
    pub new_amount: Option<i128>,
    pub new_deadline: Option<u64>,
    pub new_deliverable_hash: Option<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScopeChange {
    pub id: u32,
    pub proposer: Address,
    pub edits: Vec<MilestoneEdit>,
    pub new_milestones: Vec<MilestoneInput>,
    pub new_total: i128,
    pub status: ScopeStatus,
    pub approved_by_client: bool,
    pub approved_by_freelancer: bool,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Dispute {
    pub opener: Address,
    pub reason_hash: BytesN<32>,
    pub opened_at: u64,
    pub resolved: bool,
    pub client_amount: i128,
    pub freelancer_amount: i128,
    pub resolved_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Accounting {
    pub total_amount: i128,
    pub total_deposited: i128,
    pub released_total: i128,
    pub refunded_total: i128,
    /// Per-agreement escrow: total_deposited - released_total - refunded_total.
    pub escrow_balance: i128,
    /// Actual token balance held by the entire contract, across all agreements.
    /// This is NOT an individual agreement's escrow. Tokens sent directly to
    /// the contract address are included here but are not credited to any
    /// agreement and cannot be recovered.
    pub contract_token_balance: i128,
    /// Sum of amounts of non-terminal milestones.
    pub outstanding_obligations: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Token,
    NextAgreementId,
    ReentrancyLock,
    Agreement(u64),
    Milestones(u64),
    ScopeChange(u64, u32),
    Dispute(u64, u32),
}
