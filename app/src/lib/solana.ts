import { PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey(
  "ARotyuiq1hkafJvNyHXHFuWLeKmUVQX3uZ5hdQpw1y6P"
);

export interface SignableWallet {
  publicKey: PublicKey;
  signTransaction: <T extends Transaction | VersionedTransaction>(
    tx: T
  ) => Promise<T>;
  signAllTransactions: <T extends Transaction | VersionedTransaction>(
    txs: T[]
  ) => Promise<T[]>;
}

export interface PhantomProvider {
  isPhantom?: boolean;
  publicKey?: PublicKey | { toBase58: () => string } | null;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey: { toBase58: () => string };
  }>;
  disconnect: () => Promise<void>;
  signTransaction: <T extends Transaction | VersionedTransaction>(
    tx: T
  ) => Promise<T>;
  signAllTransactions: <T extends Transaction | VersionedTransaction>(
    txs: T[]
  ) => Promise<T[]>;
}

export function getPhantomProvider(): PhantomProvider | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    phantom?: { solana?: PhantomProvider };
    solana?: PhantomProvider;
  };
  const provider = win.phantom?.solana ?? win.solana;
  return provider?.isPhantom ? provider : null;
}

export function parsePublicKeySafe(value: string): PublicKey | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return new PublicKey(trimmed);
  } catch {
    return null;
  }
}

export function getTrackPda(
  creatorKey: PublicKey,
  idStr: string
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("track"), creatorKey.toBuffer(), Buffer.from(idStr)],
    PROGRAM_ID
  );
}

export function getFanReceiptPda(
  trackPda: PublicKey,
  fanKey: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("fan"), trackPda.toBuffer(), fanKey.toBuffer()],
    PROGRAM_ID
  );
}

export function getRawErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const withLogs = err as Error & { logs?: string[] };
    return Array.isArray(withLogs.logs) && withLogs.logs.length > 0
      ? `${err.message} | Logs: ${withLogs.logs.join(" / ")}`
      : err.message;
  }
  if (typeof err === "object" && err !== null) {
    const obj = err as {
      message?: unknown;
      error?: { message?: unknown };
      logs?: unknown;
    };
    const baseMsg =
      typeof obj.message === "string"
        ? obj.message
        : typeof obj.error?.message === "string"
        ? obj.error.message
        : JSON.stringify(err);
    return Array.isArray(obj.logs) && obj.logs.length > 0
      ? `${baseMsg} | Logs: ${obj.logs.join(" / ")}`
      : baseMsg;
  }
  return String(err);
}

export function getErrorMessage(err: unknown): string {
  const raw = getRawErrorMessage(err);
  if (raw.includes("AlreadyAccepted") || raw.includes("6004")) {
    return "AlreadyAccepted (Error 6004): This collaborator has already accepted the split agreement for this track.";
  }
  return raw;
}

export function isAccountNotFoundError(err: unknown): boolean {
  const msg = getRawErrorMessage(err).toLowerCase();
  return (
    msg.includes("account does not exist") ||
    msg.includes("could not find account") ||
    msg.includes("has no data") ||
    msg.includes("accountnotinitialized")
  );
}

export async function computeFileSha256Bytes(file: File): Promise<number[]> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuffer));
}

export function bytesToHex(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function extractTxSignature(msg: string): string | null {
  const match = msg.match(/\bTx:\s*([1-9A-HJ-NP-Za-km-z]{32,88})\b/);
  return match ? match[1] : null;
}

export function shortenAddress(addr: string, start = 6, end = 5): string {
  if (addr.length <= start + end + 2) return addr;
  return `${addr.slice(0, start)}...${addr.slice(-end)}`;
}

export async function runWithBlockhashRetry<T>(
  action: () => Promise<T>,
  retries = 2
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await action();
    } catch (err: unknown) {
      lastErr = err;
      const msg = getErrorMessage(err).toLowerCase();
      const isBlockhashIssue =
        msg.includes("blockhash not found") || msg.includes("blockhash");
      if (!isBlockhashIssue || attempt === retries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
  throw lastErr;
}