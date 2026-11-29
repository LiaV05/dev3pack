# SoundSplit — Verifiable Music Splits & Fan Crowdfunding on Solana

[![Solana Devnet](https://img.shields.io/badge/Solana-Devnet-14F195?style=flat-square&logo=solana)](https://explorer.solana.com/address/ARotyuiq1hkafJvNyHXHFuWLeKmUVQX3uZ5hdQpw1y6P?cluster=devnet)
[![Anchor Framework](https://img.shields.io/badge/Anchor-Rust-orange?style=flat-square&logo=rust)](https://www.anchor-lang.com/)
[![Next.js](https://img.shields.io/badge/Next.js-TypeScript-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![Live Demo](https://img.shields.io/badge/Live_Demo-Vercel-000000?style=flat-square&logo=vercel)](https://dev3pack-six.vercel.app)
[![Demo Video](https://img.shields.io/badge/Demo_Video-YouTube-FF0000?style=flat-square&logo=youtube)](https://youtu.be/vJTmVn8X0Pk)

> **No dashboard promises — just cryptographic proof and code that executes payouts.**

**SoundSplit** is a decentralized application built on **Solana Devnet** that addresses real challenges for independent musicians and bands: immutable on-chain audio integrity and timestamping **SHA-256**, programmatic revenue splitting using **basis points (`bps`)**, and transparent **fan crowdfunding with proportional reward claims**.

---

## The Problem & Why Solana

Independent bands and emerging artists often manage collaborator revenue splits and fan backing through spreadsheets, informal promises, or centralized dashboards where distributions rely on manual execution and opaque accounting.

**Why build this on Solana:**
* **Immutable Timestamped Authorship:** Hashing the audio file (`SHA-256`) in the browser and anchoring the digest inside a deterministic Program Derived Address (`PDA`) creates verifiable, tamper-proof proof of creation and ownership on-chain.
* **Programmatic Split Execution:** Collaborator splits and fan pool allocations are handled directly by on-chain Anchor instructions using checked `bps` arithmetic (`10,000 bps = 100%`), reducing manual calculation and trust bottlenecks.
* **On-Chain Fan Receipts & Idempotent Claims:** Fans receive a `FanContribution` PDA recording their contribution and claimed rewards (`claimed_lamports`), enabling proportional claims once a track reaches its funding goal without double-paying on repeated claims or draining rent-exempt minimums.

---

## Key Features & Scope

1. **Client-Side SHA-256 Proof of Creation:** Computes the real SHA-256 hash of an uploaded audio file in the browser and stores it on-chain inside a deterministic `Track` PDA.
2. **Automated Basis-Point (`bps`) Splits:** Configures collaborator shares and a reserved Fan Reward Pool, distributing SOL proportionally when fans back a track.
3. **Crowdfunding Goal & Proportional Fan Rewards (`claim_fan_reward`):** Once `total_raised >= funding_goal`, fans can claim their share from the fan pool on Solana Devnet.
4. **Idempotency & Rent-Exempt Protection:** Tracks `claimed_lamports` per fan receipt so repeated claim attempts without new contributions result in `0` additional payout while preserving the PDA's rent-exempt balance.
5. **Exclusive Perk Unlock (Demo Scope):** Backing a track mints a fan receipt and unlocks exclusive content access in the UI *(implemented as a lightweight client-side check for this hackathon demo)*.

---

## Architecture & On-Chain Design

```text
┌───────────────────────────┐       SHA-256 + Wallet Tx       ┌──────────────────────────────────────────────┐
│   Next.js Frontend        │ ──────────────────────────────► │   Solana Devnet Program (Anchor/Rust)        │
│   (Vercel + Phantom)      │                                 │   ARotyuiq1hkafJvNyHXHFuWLeKmUVQX3uZ5hdQpw1y6P │
└───────────────────────────┘                                 └──────────────────────┬───────────────────────┘
                                                                                     │
                                                       ┌─────────────────────────────┴─────────────────────────────┐
                                                       ▼                                                           ▼
                                        ┌──────────────────────────────┐                            ┌──────────────────────────────┐
                                        │  Track PDA                   │                            │  FanContribution PDA         │
                                        │  Seeds: ["track", creator,   │                            │  Seeds: ["fan", track_pda,   │
                                        │          track_id]           │                            │          fan_wallet]         │
                                        │  • audio_sha256: [u8; 32]    │                            │  • contributed_lamports      │
                                        │  • funding_goal / raised     │                            │  • claimed_lamports          │
                                        │  • fan_pool_bps & splits     │                            │  • unlocked_perk             │
                                        └──────────────────────────────┘                            └──────────────────────────────┘
```

### Deployed Program & Links
* **Network:** Solana Devnet
* **Program ID:** `ARotyuiq1hkafJvNyHXHFuWLeKmUVQX3uZ5hdQpw1y6P`
* **Solana Explorer:** [View Program on Devnet](https://explorer.solana.com/address/ARotyuiq1hkafJvNyHXHFuWLeKmUVQX3uZ5hdQpw1y6P?cluster=devnet)
* **Live App (Vercel):** [https://dev3pack-six.vercel.app](https://dev3pack-six.vercel.app)

---

## App Walkthrough (How to Test on Devnet)

1. **Connect Wallet:** Open the live app on Vercel and connect **Phantom** switched to **Solana Devnet**.
2. **Register Track & SHA-256:** Enter a unique Track ID, title, funding goal (SOL), and fan pool (`bps`), choose an audio file to compute its SHA-256 hash, and submit the transaction to create the `Track` PDA.
3. **Back Track & Unlock Perk:** Enter a SOL contribution amount and confirm the transaction to allocate `bps`, mint/update the fan receipt, and unlock the demo perk view.
4. **Claim Fan Reward & Verify Idempotency:** Once the funding goal is reached, click **Claim Fan Reward** to withdraw your proportional share from the fan pool, refresh state to see `Claimed so far` updated, and verify that claiming again without new contributions transfers no extra funds.

---

## Repository Navigation

```text
soundsplit-solana/
├── programs/
│   └── soundsplit-solana/
│       └── src/
│           └── lib.rs          # Anchor program instructions, PDA seeds, bps math & claim logic
├── tests/                      # Anchor / Rust unit and integration tests
├── app/                        # Next.js (App Router) + TypeScript + Tailwind frontend
│   └── src/
│       ├── app/                # Main interactive workflow UI
│       ├── components/         # Wallet context provider (Phantom / Solana Devnet)
│       └── idl/                # Synchronized IDL (soundsplit_solana.json)
└── Anchor.toml                 # Workspace & Devnet provider configuration
```

---

## Local Setup & Verification

### Prerequisites
* **Rust & Solana CLI** set to `devnet`
* **Anchor CLI**
* **Node.js & npm**
* **Phantom Wallet** configured for **Solana Devnet**

### 1. Build & Run Rust Tests
```bash
cd soundsplit-solana
anchor build
anchor test
```

### 2. Run the Frontend Locally
```bash
cd soundsplit-solana/app
npm install
npm run lint && npm run build
npm run dev
```

---

## Solo Builder & Development Notes

Built solo by **Lía Velasco**, a Computer Engineering student and band musician experiencing firsthand how independent tracks, splits, and fan backing work in practice. Development was accelerated using AI and vibe-coding workflows while carefully reviewing, testing, and validating transactions and state transitions on Solana Devnet.
