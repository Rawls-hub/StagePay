# StagePay — Judge Walkthrough

A short guide to check StagePay without developer help. Total time: about 5
minutes. You need Node.js, npm, and a modern browser. A Freighter wallet is
needed only for signing actions; reading does not need a wallet.

## 1. See the verified Agreement #3 in the app (2 minutes)

1. Get the code and start the app:
   ```sh
   git clone https://github.com/Rawls-hub/StagePay.git
   cd StagePay
   cp frontend/.env.example frontend/.env.local
   cd frontend && npm install && npm run dev
   ```
2. Open `http://localhost:3000`.
3. Scroll to **Agreement workspace**. In **Import agreement ID**, type `3`
   and click **Import**.
4. Select agreement `3` in the list. The app reads the deployed contract
   directly and shows:
   - Agreement **3**: status **Active**.
   - Client `GCDF77...I33R`, Freelancer `GCHEIM...BSH2`, Resolver `GA6PHN...MFIJ`.
   - Total amount **1 XLM**, deposited **1 XLM**, released **1.0 XLM**.
   - **Milestone 1** (index 0): **Released**, amount 0.5 XLM, revisions **1**,
     feedback hash `5527a851...c218a781`, submission hash
     `a8f3c91d...a2b5e7c4`.
   - **Milestone 2** (index 1): **Released**, amount 0.5 XLM, revisions **0**,
     submission hash `89c2cafe...c218a781`.
   - **Escrow accounting**: escrow balance **0 XLM**, released total **1.0 XLM**,
     outstanding obligations **0 XLM**, refunded **0 XLM**.
5. Click **Sync** to discover agreements from on-chain events.

Notes:

- The four cards at the top of **Overview** are clearly labelled sample data.
  The agreement workspace and accounting cards are live contract data.
- The **Create agreement** form shows validation and the wallet requirement.
  Submitting it would ask Freighter to sign a new Testnet transaction. Do not
  submit unless you intend to create a new agreement.
- Other actions (accept, fund, submit, revision, approve, cancel, dispute)
  appear only for the connected wallet role and agreement state.

## 2. Verify the lifecycle on-chain (1 minute)

- **Release transaction:**
  https://stellar.expert/explorer/testnet/tx/281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f
  Status Successful, ledger 6502479, calls `approve_milestone(3, 0)` on the
  contract, source account `GCDF77...I33R` (client).
- **Contract page:**
  https://stellar.expert/explorer/testnet/contract/CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB
  Shows contract balance **0.5 XLM** and the full call history for Agreement
  #3: create, accept, fund, submit, request revision, resubmit, approve.
- All seven transaction hashes with ledger numbers are in the
  [README](../README.md#stellar-testnet-verification) and in
  [SUBMISSION.md](../submission-assets/SUBMISSION.md).

## 3. Watch the demo (88 seconds)

Open `submission-assets/video/StagePay-demo.mp4`. It shows the real app with
Agreement #3 and real Stellar Expert pages. It is a read-only walkthrough; no
new transactions were sent for the video.

## 4. Run the checks (2 minutes)

```sh
cd frontend
npx vitest run        # 736 tests
npx tsc --noEmit
npm run build

cd ../contracts
cargo test            # 145 tests
```

## 5. Read the evidence

- `README.md`: purpose, features, how to run, contract and transaction hashes.
- `docs/architecture-and-user-workflow.md`: modules, workflows, limitations.
- `docs/innovation-and-market.md`: why StagePay exists, honest comparison,
  market analysis, interview questions, sources.
- `docs/security-review.md`: internal review and findings.
- `docs/testing-report.md`: all checks run and results.
- `submission-assets/SUBMISSION.md`: complete DoraHacks submission text.
- `submission-assets/screenshots-final/`: genuine 1920x1080 screenshots from
  the running app and Stellar Expert.

## What is not implemented

- Scope-change UI and mutual dispute resolution UI (contract only).
- Local transaction history beyond the current action.
- Hosted live demo link, mobile app, stablecoins, and Mainnet deployment.
- Real user interviews, traction, or a paid pilot.

The README "Known limitations" section lists the same items.
