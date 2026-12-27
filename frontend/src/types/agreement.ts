/**
 * Canonical application types for StagePay contract data.
 *
 * Value conventions:
 * - `u64` and `i128` contract values are decimal strings, never JavaScript
 *   numbers, so large IDs and stroop amounts keep full precision.
 * - `BytesN<32>` values are lowercase 64-character hex strings.
 * - Timestamps are decimal strings of Unix seconds from the contract ledger.
 * - Status unions use the exact Rust enum variant names.
 */

export type ContractId = string;
export type StellarAddress = string;

/** Decimal string of an unsigned 64-bit agreement ID. */
export type AgreementId = string;

/** Decimal string of a signed 128-bit amount in stroops. */
export type Amount = string;

/** Decimal string of an unsigned 64-bit Unix timestamp in seconds. */
export type Timestamp = string;

/** Lowercase 64-character hex string of a 32-byte hash. */
export type Bytes32 = string;

// ---------------------------------------------------------------------------
// Contract enums
// ---------------------------------------------------------------------------

export type AgreementStatus =
  | "Created"
  | "Accepted"
  | "Active"
  | "Completed"
  | "Cancelled";

export type MilestoneStatus =
  | "Pending"
  | "Submitted"
  | "RevisionRequested"
  | "Disputed"
  | "Released"
  | "Refunded"
  | "Split";

export type ScopeStatus =
  | "Pending"
  | "ApprovedAwaitingFunding"
  | "Applied"
  | "Rejected";

/**
 * Application form of `DisputeOutcome`.
 * `Split` carries the client amount and the freelancer amount in stroops.
 */
export type DisputeOutcome =
  | { kind: "Release" }
  | { kind: "Refund" }
  | { kind: "Split"; clientAmount: Amount; freelancerAmount: Amount };

// ---------------------------------------------------------------------------
// Contract data records
// ---------------------------------------------------------------------------

export type MilestoneInput = {
  amount: Amount;
  deliverableHash: Bytes32;
  deadline: Timestamp;
};

export type Milestone = {
  amount: Amount;
  deliverableHash: Bytes32;
  deadline: Timestamp;
  status: MilestoneStatus;
  submissionHash: Bytes32 | null;
  submittedAt: Timestamp;
  revisionCount: number;
  feedbackHash: Bytes32 | null;
  revisionRequestedAt: Timestamp;
};

export type Agreement = {
  id: AgreementId;
  client: StellarAddress;
  freelancer: StellarAddress;
  resolver: StellarAddress;
  totalAmount: Amount;
  totalDeposited: Amount;
  releasedTotal: Amount;
  refundedTotal: Amount;
  terminalAmountTotal: Amount;
  status: AgreementStatus;
  milestoneCount: number;
  terminalCount: number;
  openDisputes: number;
  scopeCount: number;
  pendingScopeId: number | null;
  cancelRequester: StellarAddress | null;
  createdAt: Timestamp;
  acceptedAt: Timestamp;
};

export type MilestoneEdit = {
  index: number;
  newAmount: Amount | null;
  newDeadline: Timestamp | null;
  newDeliverableHash: Bytes32 | null;
};

export type ScopeChange = {
  id: number;
  proposer: StellarAddress;
  edits: MilestoneEdit[];
  newMilestones: MilestoneInput[];
  newTotal: Amount;
  status: ScopeStatus;
  approvedByClient: boolean;
  approvedByFreelancer: boolean;
  createdAt: Timestamp;
};

export type Dispute = {
  opener: StellarAddress;
  reasonHash: Bytes32;
  openedAt: Timestamp;
  resolved: boolean;
  clientAmount: Amount;
  freelancerAmount: Amount;
  resolvedAt: Timestamp;
};

export type Accounting = {
  totalAmount: Amount;
  totalDeposited: Amount;
  releasedTotal: Amount;
  refundedTotal: Amount;
  /** Per-agreement escrow: deposited minus released minus refunded. */
  escrowBalance: Amount;
  /** Token balance of the whole contract, not one agreement's escrow. */
  contractTokenBalance: Amount;
  /** Sum of amounts of non-terminal milestones. */
  outstandingObligations: Amount;
};

// ---------------------------------------------------------------------------
// Contract errors (stable error codes from the contract)
// ---------------------------------------------------------------------------

export type ContractErrorCode =
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17
  | 18
  | 19
  | 20
  | 21
  | 22
  | 23
  | 24
  | 25
  | 26
  | 27
  | 28
  | 29;

export type ContractErrorName =
  | "NotAuthorized"
  | "InvalidState"
  | "InvalidAmount"
  | "InvalidDeadline"
  | "InvalidParties"
  | "DeadlinePassed"
  | "DeadlineNotPassed"
  | "ReviewPeriodActive"
  | "ReviewPeriodOver"
  | "DisputeOpen"
  | "NoDispute"
  | "SumMismatch"
  | "TooManyMilestones"
  | "TooManyScopeChanges"
  | "ProposalPending"
  | "ProposalStale"
  | "RevisionLimitReached"
  | "OverFunded"
  | "WrongFundingAmount"
  | "Reentrancy"
  | "NotFound"
  | "NothingToChange"
  | "InvalidSplit"
  | "NoMilestones"
  | "InvalidEdit"
  | "Overflow"
  | "UnsupportedNetwork"
  | "InvalidToken"
  | "InvalidAccounting";

// ---------------------------------------------------------------------------
// Agreement discovery
// ---------------------------------------------------------------------------

export type AgreementDiscoverySource = "event" | "manual" | "event+manual";

/** Snapshot carried by the `agreement_created` event. Hints only. */
export type AgreementCreatedSummary = {
  client: StellarAddress;
  freelancer: StellarAddress;
  totalAmount: Amount;
};

/** Decoded `agreement_created` contract event. */
export type AgreementCreatedEvent = AgreementCreatedSummary & {
  eventId: string;
  contractId: ContractId;
  ledger: number;
  agreementId: AgreementId;
};

/** One locally discovered agreement ID. */
export type AgreementDiscoveryRecord = {
  id: AgreementId;
  source: AgreementDiscoverySource;
  discoveredAt: string;
  ledger?: number;
  eventId?: string;
  summary?: AgreementCreatedSummary;
};

/** Versioned local-storage record. Scoped to one contract and network. */
export type AgreementDiscoveryStorage = {
  version: 1;
  contractId: ContractId;
  networkPassphrase: string;
  agreements: AgreementDiscoveryRecord[];
  lastScannedLedger: number | null;
  updatedAt: string;
};
