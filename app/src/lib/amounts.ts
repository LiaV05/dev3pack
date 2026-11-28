import { BN } from "@coral-xyz/anchor";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";

export const MAX_BPS = 10_000;
export const LAMPORTS_DECIMALS = 9;
export const LAMPORT_SCALE = new BN(1_000_000_000);

export function solToLamportsBn(rawInput: string): BN {
  const normalized = rawInput.replace(",", ".").trim();
  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    throw new Error("Enter a valid positive SOL amount (e.g. 0.02).");
  }

  const [wholePart, fracPart = ""] = normalized.split(".");
  if (fracPart.length > LAMPORTS_DECIMALS) {
    throw new Error(
      `SOL amount supports at most ${LAMPORTS_DECIMALS} decimal places (1 lamport = 10^-9 SOL).`
    );
  }

  const wholeBn = new BN(wholePart, 10);
  const paddedFrac = fracPart.padEnd(LAMPORTS_DECIMALS, "0");
  const fracBn = new BN(paddedFrac || "0", 10);
  const total = wholeBn.mul(LAMPORT_SCALE).add(fracBn);

  if (total.lte(new BN(0))) {
    throw new Error("SOL amount must be greater than 0.");
  }

  return total;
}

export function formatLamportsAsSol(lamportsStr: string, decimals = 4): string {
  const num = Number(lamportsStr);
  if (!Number.isFinite(num)) return "0.0000";
  return (num / LAMPORTS_PER_SOL).toFixed(decimals);
}