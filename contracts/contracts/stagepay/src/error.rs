use soroban_sdk::contracterror;

/// Contract error codes. Values are stable and part of the public interface.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotAuthorized = 1,
    InvalidState = 2,
    InvalidAmount = 3,
    InvalidDeadline = 4,
    InvalidParties = 5,
    DeadlinePassed = 6,
    DeadlineNotPassed = 7,
    ReviewPeriodActive = 8,
    ReviewPeriodOver = 9,
    DisputeOpen = 10,
    NoDispute = 11,
    SumMismatch = 12,
    TooManyMilestones = 13,
    TooManyScopeChanges = 14,
    ProposalPending = 15,
    ProposalStale = 16,
    RevisionLimitReached = 17,
    OverFunded = 18,
    WrongFundingAmount = 19,
    Reentrancy = 20,
    NotFound = 21,
    NothingToChange = 22,
    InvalidSplit = 23,
    NoMilestones = 24,
    InvalidEdit = 25,
    Overflow = 26,
    UnsupportedNetwork = 27,
    InvalidToken = 28,
    InvalidAccounting = 29,
}
