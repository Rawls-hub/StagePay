# StagePay frontend

This directory contains the StagePay web application: a Next.js (React) client
for the StagePay milestone escrow contract on Stellar Testnet.

For complete setup, configuration, testing, and development instructions, see
the root [`README.md`](../README.md).

## Frontend-specific notes

- Framework: Next.js 16 with React 19, TypeScript, and Tailwind CSS.
- Wallet: Freighter (Stellar Testnet only).
- Tests: Vitest (`npm run test`).
- Scripts: `npm run dev`, `npm run build`, `npm run start`, `npm run lint`,
  `npm run test`.
- Environment variables are read from `frontend/.env.local`; see
  `frontend/.env.example` and the root README for the required variable names.
- The overview dashboard on the home page shows illustrative sample data, not
  live contract state. Only the agreement workspace reads from the deployed
  contract.