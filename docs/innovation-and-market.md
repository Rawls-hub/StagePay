# StagePay — Innovation Narrative and Market Analysis

This document explains why StagePay exists, what is genuinely different about it,
how it compares with alternatives, and what market evidence is still missing.
It separates proven facts from hypotheses and assumptions.

All web sources were checked on December 29, 2026.

## 1. Innovation narrative

### Why StagePay exists

Freelance work often starts before money is secured. The client wants the work;
the freelancer wants a guarantee of payment. On large platforms, the platform
holds the funds and charges a fee. Outside platforms, freelancers often rely on
trust, upfront deposits, or invoices that are paid late.

StagePay makes the payment rule explicit in code. A client and a freelancer agree
on milestones, amounts, and deadlines. The client locks XLM in a Soroban smart
contract on Stellar. The contract holds the funds and releases each milestone
only through a defined lifecycle. Both sides can see the same on-chain record.

### What is different

Escrow is not a new idea. Upwork, Fiverr, Escrow.com, and banks have offered
escrow or payment protection for years. StagePay does not claim to invent escrow.
Its difference is the combination of rules enforced by a public smart contract:

1. **Revision handling is a first-class, bounded rule.** A client can request up
   to three revisions on a submitted milestone before the 3-day review period
   ends. Each request stores a feedback hash. A revision also extends the
   freelancer deadline by at least 7 days if needed. The client cannot loop
   revisions forever, and the freelancer is not left with a frozen milestone.
2. **Bounded review period with a fallback.** If the client does not approve or
   request a revision within 3 days, anyone can call `claim_auto_release`, which
   pays the stored freelancer. The caller never chooses the recipient.
3. **Deadline refund rule.** If a Pending or RevisionRequested milestone passes
   its deadline without a submission, anyone can call
   `refund_expired_milestone`, which pays the stored client. Submitted and
   Disputed milestones cannot be refunded this way.
4. **Dispute path with a named resolver and a mutual fallback.** Either party
   can open one dispute on a Submitted milestone before the review deadline.
   The resolver can choose Release, Refund, or Split with exact stroop amounts.
   If the resolver is unavailable, the contract also has
   `resolve_dispute_mutual`, which requires signatures from both client and
   freelancer. The resolver UI is in the frontend; the mutual-resolution UI is
   not yet built.
5. **Scope change requires both parties.** A party can propose changes to
   milestone amounts, deadlines, deliverable hashes, or new milestones. Both
   client and freelancer must approve. If the change raises the total, only the
   client can pay the exact funding gap. If it lowers the total, the contract
   refunds the difference to the client. This flow exists in the contract and
   its tests; the frontend UI for it is not built yet.
6. **No admin and no custody by a company.** The contract has no admin, pause,
   or upgrade function. It accepts only the official Stellar Testnet network
   and the official Testnet native XLM Stellar Asset Contract (SAC) address at
   construction. No third party can move escrowed funds.
7. **Open, verifiable state.** Agreement state, milestone hashes, revision
   counts, accounting, and every lifecycle event are public on Stellar Testnet.
   Anyone can verify them with the app, Soroban RPC, or an explorer.

### How Soroban and Stellar support the product

- **Soroban** is Stellar's smart contract platform. Contracts are written in
  Rust and compiled to WebAssembly. StagePay uses Soroban SDK v30.
- **Stellar Asset Contract (SAC)** is the protocol-level contract for Stellar
  assets. StagePay holds and transfers native XLM through the official Testnet
  XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`). The SAC
  implements the SEP-41 token interface, so the same escrow logic can support
  other Stellar assets later.
- **Settlement** happens on Stellar Testnet ledgers. The verified release
  transaction called `approve_milestone(3, 0)` and moved exactly 5,000,000
  stroops (0.5 XLM) from the contract to the freelancer account in ledger
  6502479. That transaction paid a fee of 0.0011918 XLM (shown on Stellar
  Expert).
- **Safety model in the contract:** every state-changing function takes a
  contract-wide reentrancy lock, saves state before any token transfer, checks
  authorization with `require_auth`, uses checked arithmetic for every amount,
  and extends storage time-to-live (TTL) on access. A failed call reverts all
  state changes.
- **Independent verification:** each step emits a contract event and a
  transaction hash. The README and `submission-assets/SUBMISSION.md` list all
  seven Agreement #3 hashes. The demo video shows the real app and Stellar
  Expert pages for the release transaction and contract balance.

### Honest comparison with alternatives

| Model | Who holds funds | Cost example | How revisions and disputes work | What StagePay changes |
| --- | --- | --- | --- | --- |
| Traditional freelance marketplaces (Upwork, Fiverr) | Platform escrow account | Upwork freelancer service fee 0–15%; Fiverr seller commission 20%, buyer service fee 5.5% (plus $3.50 on orders under $200 as of Sep 2025) | Platform rules and support team decide | Lower or optional fee hypothesis; public contract rules; users keep their own keys |
| Conventional escrow (e.g. Escrow.com) | Licensed escrow company | Escrow.com Standard 2.6% up to $5,000 ($50 minimum), 2.4% for $5,000–$50,000; card/PayPal adds 3.05%; wire disbursement fees apply | Escrow instructions, support, and third-party arbitration at the parties' cost | Milestone-level smart-contract rules; immediate on-chain settlement; no company custody |
| Direct payments (bank transfer, Wise, Payoneer, PayPal) | Payer until payment | Transfer and currency fees vary | None or chargeback process | Payment is locked before work is submitted; release cannot be reversed unilaterally |
| Generic on-chain escrow or multisig | Smart contract or multisig | Network fee only, plus integration work | Custom, often manual release or simple majority | A ready milestone lifecycle: revision cap, review window fallback, deadline refund, cancellation, resolver disputes, accounting views |

These are category comparisons, not claims that competing products lack
features. Platform fees and rules can change. Sources are listed in section 6.

### What StagePay is not (today)

- Testnet only. No real funds are at risk.
- No stablecoin option yet. Escrow is in XLM, so fiat value can change.
- No hosted live link and no mobile app.
- Scope-change and mutual dispute resolution exist in the contract but not in
  the frontend UI.
- No local transaction history beyond the current action.
- No independent security audit. See `docs/security-review.md`.

## 2. Market analysis

### Target users

**Primary (hypothesis):** independent freelancers and small agencies (2–20
people) who deliver milestone-based digital work (design, software, content,
marketing) to clients in other countries or regions, especially on projects
where a 10–20% platform fee is a large cost and where the payment terms are
simple enough to put in a contract.

**Secondary (hypothesis):** small and medium clients who commission project
work and want funds released only when milestones are approved; Stellar
ecosystem projects and DAOs paying contributors in XLM or Stellar assets;
professional resolvers or arbitrators who can stake reputation on settling
disputes.

**Initial focus (hypothesis):** English-speaking digital freelancers and small
agencies in West Africa (including Nigeria) and similar emerging markets who
serve clients in North America, the UK, and Europe. Reasons: the project owner
is in Nigeria (WAT timezone), cross-border payment friction is high for these
workers, and Stellar has existing payment corridors and anchors in the region.
This focus has not yet been validated by user interviews.

### Alternatives users have today

- Freelance marketplaces with built-in payment protection (Upwork, Fiverr).
- Business escrow services (Escrow.com, banks, law firms).
- Direct invoices with bank transfer, Wise, Payoneer, PayPal, or Deel.
- Simple on-chain transfers or manually managed multisig wallets.
- Doing nothing: trust, deposits, or staged invoices.

### User pain points (supported by external data)

- **Late and missing payment is common.** Fairwork's Cloudwork Ratings 2025
  reports that 31.2% of survey respondents experienced non-payment and 38%
  experienced late payment. The State of Freelance Work 2025 (Remote) reports
  that only 15% of freelancers say they are always paid on time. These surveys
  are not a global census, but they show a recurring problem.
- **Platform fees are a real cost for small projects.** Fiverr's 20% seller
  commission and Upwork's 0–15% freelancer service fee reduce take-home pay,
  and Escrow.com has a $50 minimum fee for transactions up to $5,000.
- **Cross-border payouts are a concern.** A 2026 Stripe survey of more than
  2,300 independent workers in 20 countries found that 57% would accept
  stablecoin payouts if platforms offered them, citing fees and slow
  settlement. StagePay currently uses XLM, not a stablecoin, so this is an
  expansion path rather than a solved problem.

### Adoption barriers

1. **Wallet onboarding.** Freighter and Stellar key management add steps that
   most freelancers do not know. The app explains wallet and network status, but
   the user still needs a browser extension and Testnet XLM.
2. **Volatility.** XLM escrow does not protect the USD value of a contract.
   Stablecoin support (USDC or other Stellar assets) is a logical next step.
3. **No fiat on-ramp or off-ramp inside StagePay.** Users must move funds to
   and from Stellar through an exchange or anchor.
4. **Dispute resolver trust.** A named resolver can be neutral, but the model
   depends on choosing someone fair and available. The mutual fallback exists
   in the contract but is not yet in the UI.
5. **Legal and tax treatment.** Hash commitments do not replace a legal
   contract. Real adoption needs clear terms, invoices, and local compliance.
6. **No traction or hosted service yet.** The project is open source and
   self-hosted. There is no company, support team, or pilot.

### Potential revenue model (hypotheses only; none is implemented)

- A small interface or protocol fee per released milestone (for example 1–2%),
  shown before the user signs. This is a hypothesis; willingness to pay is not
  tested.
- A paid plan for agencies: multiple team members, exports, and priority
  support.
- A resolver marketplace fee for dispute resolution.
- White-label deployment for platforms or anchors that want milestone escrow.

The contract itself has no fee logic, and the current app charges nothing.

### Customer acquisition strategy (planned, not executed)

1. Direct interviews and pilot projects with 10–20 freelancers and small
   agencies; offer hands-on onboarding.
2. Publish the open-source repository and judge-ready demo; share in Stellar
   developer and freelance communities.
3. Partner with Stellar anchors or wallets that already serve freelancers for
   onboarding and cash-out.
4. Offer a simple, free "escrow link" for one-off projects between two known
   parties, where trust in a platform is not needed.
5. Measure activation (wallet connected, agreement funded) and repeat use
   before spending on paid acquisition.

### Expansion opportunities

- **Stablecoin escrow:** accept USDC or other SEP-41 assets through their SACs.
  The contract currently checks the token at construction, so a multi-asset or
  per-agreement asset design would be needed.
- **Headless escrow:** a small SDK or API so marketplaces and clients can use
  StagePay contracts without the StagePay UI.
- **Better off-chain evidence:** upload deliverable and feedback files to
  content-addressed storage and store only the hash on-chain.
- **Scope-change and mutual-resolution UI:** finish the contract features that
  are already tested.
- **Mobile-friendly wallet flow** with passkey or embedded wallet support
  using Stellar smart accounts when available.
- **Portable reputation:** show completed agreements and dispute outcomes as
  verifiable history that freelancers can share.

## 3. Validated facts vs hypotheses vs assumptions

| Type | Statement |
| --- | --- |
| Validated fact | The Soroban contract deploys on Stellar Testnet and passes 145 unit tests. |
| Validated fact | Agreement #3 completed create, accept, fund, submit, one revision, resubmit, approve, and release on Stellar Testnet. All seven transactions are `SUCCESS`. |
| Validated fact | Both milestones were released: 5,000,000 stroops (0.5 XLM) for Milestone 1 and 5,000,000 stroops (0.5 XLM) for Milestone 2, for a total of 1.0 XLM released and 0 XLM remaining in escrow. |
| Validated fact | The frontend test suite passes (736 tests), TypeScript passes, and the production build passes. |
| Validated fact | External surveys and official fee pages show late payment, platform fees, and cross-border payout concerns (section 6). |
| Reasonable hypothesis | Freelancers and small agencies will prefer a lower-fee, self-custodial escrow option for cross-border milestone work. |
| Reasonable hypothesis | A 1–2% optional fee or an agency subscription could fund the product. |
| Reasonable hypothesis | Stellar is a good settlement rail for this use case because of low fees, fast finality, and built-in asset contracts. |
| Assumption needing research | Target users are willing to install and fund a Stellar wallet for this workflow. |
| Assumption needing research | If a milestone raises the total, the client will fund the exact gap on time. |
| Assumption needing research | Hiring a resolver chosen at agreement creation is acceptable to both parties. |
| Assumption needing research | XLM is acceptable for pricing; stablecoins may be required for real adoption. |
| Missing evidence | User interviews, pilot usage, conversion rates, willingness to pay, dispute frequency, legal review, and real-funds testing. |

## 4. User interview questionnaire

Use these questions with real freelancers and clients. Record answers exactly.
Do not present answers as traction until they are collected and documented.

**For freelancers and agencies**

1. How do you usually get paid for a project: platform, invoice, deposit, or
   something else? What fee or delay do you pay?
2. Think of the last time a client delayed or refused payment. What happened,
   and how was it resolved?
3. How do you handle revision requests today? Do you cap the number of
   revisions or charge for extra work?
4. What would make you trust an escrow service that holds funds in a smart
   contract instead of a company account?
5. Would you install a crypto wallet to receive a milestone payment? What would
   stop you?
6. Would you prefer to be paid in XLM, a stablecoin like USDC, or local
   currency? Why?
7. What fee would you accept for a service that locks funds before work and
   releases them on approval? Would you pay it, or should the client pay?
8. What would you need to see before using this with a real client?

**For clients**

1. How do you protect yourself when you pay a freelancer in advance?
2. How do you decide when a milestone is complete enough to pay?
3. Have you had a dispute over scope or quality? How did you resolve it?
4. Would you lock project funds in a smart contract with fixed milestone rules?
   What would worry you?
5. Who would you trust as a dispute resolver if you could not agree?
6. Would a public, verifiable payment record be useful or a privacy concern?

## 5. What is missing from market evidence

- No interviews have been conducted yet.
- No pilot or real-funds transaction exists.
- No pricing test, waitlist, or usage data exists.
- No legal analysis of hash commitments or dispute outcomes in target markets.
- Stated market size numbers vary widely. Instead of claiming a single total,
  this document cites the World Bank / BIS range of 154–435 million online gig
  workers and focuses on the specific milestone-work segment.

## 6. Sources

- Stellar Hacks: Full Orbit submission page and official rules:
  https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail and
  https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules
- Stellar docs, smart contracts overview:
  https://developers.stellar.org/docs/build/smart-contracts/overview
- Stellar docs, Stellar Asset Contract (SAC):
  https://developers.stellar.org/docs/tokens/stellar-asset-contract
- Stellar docs, fees and metering:
  https://developers.stellar.org/docs/learn/fundamentals/fees-resource-limits-metering
- Upwork pricing for freelancers (service fee 0–15%):
  https://www.upwork.com/pricing/freelancer and
  https://support.upwork.com/hc/en-us/articles/211062538-Learn-about-the-Freelancer-Service-Fee
- Fiverr and Upwork fee comparison (Fiverr 20% seller commission, buyer fee):
  https://www.upwork.com/resources/upwork-vs-fiverr
- Fiverr payment terms (buyer service fee 5.5%, $3.50 small order fee as of
  September 2025):
  https://www.fiverr.com/legal-portal/legal-terms/payment-terms-of-service
- Escrow.com fees and calculator:
  https://www.escrow.com/fee-calculator and
  https://www.escrow.com/disbursement-methods
- Fairwork Cloudwork Ratings 2025 (31.2% non-payment, 38% late payment among
  survey respondents):
  https://fairwork.oii.ox.ac.uk/wp-content/uploads/sites/17/2025/05/Fairwork-Cloudwork-Report-2025-FINAL.pdf
- The State of Freelance Work 2025 (only 15% always paid on time):
  https://assets.ctfassets.net/8naaccf28y0f/7llxHUuxPx38PzrA1lMdES/03a2a0b9c85384fb9b4471e16426f02d/The_State_of_Freelance_Work_2025.pdf
- Stripe, stablecoin payouts survey (57% of 2,300+ independent workers in 20
  countries):
  https://stripe.com/blog/why-global-workers-are-driving-demand-for-stablecoin-payouts
- BIS, "The gig economy and digital payments" (154–435 million online gig
  workers estimate):
  https://www.bis.org/publications/paper-177-gig-economy-and-digital-payments
- Stellar Expert pages for the verified release transaction and contract:
  https://stellar.expert/explorer/testnet/tx/281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f
  and
  https://stellar.expert/explorer/testnet/contract/CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB
