/** Constants that mirror the deployed StagePay contract rules. */

/** Three-day review period in seconds. */
export const REVIEW_PERIOD_SECONDS = 259_200;

/** Extra time after a revision request (7 days). */
export const REVISION_WINDOW_SECONDS = 604_800;

/** Maximum revision requests per milestone. */
export const MAX_REVISIONS = 3;

/** Maximum milestones per agreement. */
export const MAX_MILESTONES = 20;

/** Maximum deadline horizon from creation (90 days). */
export const MAX_DEADLINE_HORIZON_SECONDS = 7_776_000;

/** Maximum value for a contract u32. */
export const U32_MAX = 4_294_967_295;

/** Stellar Testnet network passphrase. */
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
