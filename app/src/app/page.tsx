"use client";

import React, { useMemo, useState, useSyncExternalStore } from "react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { AnchorProvider, BN, Program, Idl } from "@coral-xyz/anchor";
import {
  useAnchorWallet,
  useConnection,
  useWallet,
} from "@solana/wallet-adapter-react";
import {
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import idlJson from "@/idl/soundsplit_solana.json";

const PROGRAM_ID = new PublicKey("ARotyuiq1hkafJvNyHXHFuWLeKmUVQX3uZ5hdQpw1y6P");
const MAX_BPS = 10_000;
const LAMPORTS_DECIMALS = 9;
const LAMPORT_SCALE = new BN(1_000_000_000);

interface CollaboratorItem {
  wallet: PublicKey;
  shareBps: number;
  accepted: boolean;
}

interface ExtraCollaboratorInput {
  id: string;
  wallet: string;
  shareBps: string;
}

interface TrackAccountData {
  creator: PublicKey;
  trackId: string;
  title: string;
  totalRaised: BN;
  fanPoolBps: number;
  allocatedFanBps: number;
  isActive: boolean;
  collaborators: CollaboratorItem[];
  pda?: string;
}

interface FanReceiptData {
  track: PublicKey;
  fan: PublicKey;
  amountContributed: BN;
  rewardShareBps: number;
  unlockedPerk: boolean;
  pda?: string;
}

interface AnchorAccountClient {
  trackAccount: {
    fetch: (address: PublicKey) => Promise<TrackAccountData>;
  };
  fanContribution: {
    fetch: (address: PublicKey) => Promise<FanReceiptData>;
  };
}

interface SoundsplitMethods {
  initializeTrack: (
    trackId: string,
    title: string,
    audioHash: number[],
    targetLamports: BN,
    fanPoolBps: number,
    collaboratorWallets: PublicKey[],
    collaboratorShares: number[]
  ) => {
    accounts: (accs: {
      creator: PublicKey;
      track: PublicKey;
      systemProgram: PublicKey;
    }) => {
      transaction: () => Promise<Transaction>;
    };
  };
  acceptSplit: () => {
    accounts: (accs: {
      collaborator: PublicKey;
      track: PublicKey;
    }) => {
      transaction: () => Promise<Transaction>;
    };
  };
  contributeAndDistribute: (amount: BN) => {
    accounts: (accs: {
      fan: PublicKey;
      track: PublicKey;
      fanReceipt: PublicKey;
      systemProgram: PublicKey;
    }) => {
      remainingAccounts: (
        accs: Array<{ pubkey: PublicKey; isWritable: boolean; isSigner: boolean }>
      ) => {
        transaction: () => Promise<Transaction>;
      };
    };
  };
}

interface SignableWallet {
  publicKey: PublicKey;
  signTransaction: <T extends Transaction | VersionedTransaction>(tx: T) => Promise<T>;
  signAllTransactions: <T extends Transaction | VersionedTransaction>(txs: T[]) => Promise<T[]>;
}

interface PhantomProvider {
  isPhantom?: boolean;
  publicKey?: PublicKey | { toBase58: () => string } | null;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey: { toBase58: () => string };
  }>;
  disconnect: () => Promise<void>;
  signTransaction: <T extends Transaction | VersionedTransaction>(tx: T) => Promise<T>;
  signAllTransactions: <T extends Transaction | VersionedTransaction>(txs: T[]) => Promise<T[]>;
}

function getPhantomProvider(): PhantomProvider | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    phantom?: { solana?: PhantomProvider };
    solana?: PhantomProvider;
  };
  const provider = win.phantom?.solana ?? win.solana;
  return provider?.isPhantom ? provider : null;
}

function parsePublicKeySafe(value: string): PublicKey | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return new PublicKey(trimmed);
  } catch {
    return null;
  }
}

function solToLamportsBn(rawInput: string): BN {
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

function isAccountNotFoundError(err: unknown): boolean {
  const msg = getRawErrorMessage(err).toLowerCase();
  return (
    msg.includes("account does not exist") ||
    msg.includes("could not find account") ||
    msg.includes("has no data") ||
    msg.includes("accountnotinitialized")
  );
}

function getRawErrorMessage(err: unknown): string {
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

function getErrorMessage(err: unknown): string {
  const raw = getRawErrorMessage(err);
  if (raw.includes("AlreadyAccepted") || raw.includes("6004")) {
    return "AlreadyAccepted (Error 6004): This collaborator has already accepted the split agreement for this track.";
  }
  return raw;
}

async function computeFileSha256Bytes(file: File): Promise<number[]> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuffer));
}

async function runWithBlockhashRetry<T>(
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

const emptySubscribe = () => () => {};

export default function HomePage() {
  const { connection } = useConnection();
  const { publicKey, select, wallets, connect } = useWallet();
  const anchorWallet = useAnchorWallet();

  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [trackId, setTrackId] = useState("");
  const [creatorInput, setCreatorInput] = useState("");
  const [title, setTitle] = useState("");
  const [targetSol, setTargetSol] = useState("0.1");
  const [fanPoolBps, setFanPoolBps] = useState("2000");
  const [extraCollaborators, setExtraCollaborators] = useState<
    ExtraCollaboratorInput[]
  >([]);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [fanSol, setFanSol] = useState("0.02");

  const [directWalletKey, setDirectWalletKey] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("Ready on Solana Devnet.");
  const [trackData, setTrackData] = useState<TrackAccountData | null>(null);
  const [fanReceiptData, setFanReceiptData] = useState<FanReceiptData | null>(null);
  const [loading, setLoading] = useState(false);

  const activePubkey = useMemo(() => {
    if (publicKey) return publicKey;
    if (directWalletKey) {
      const parsed = parsePublicKeySafe(directWalletKey);
      if (parsed) return parsed;
    }
    if (isClient) {
      const phantom = getPhantomProvider();
      if (phantom?.publicKey) {
        return parsePublicKeySafe(phantom.publicKey.toBase58());
      }
    }
    return null;
  }, [publicKey, directWalletKey, isClient]);

  const creatorInputInvalid = useMemo(() => {
    return (
      creatorInput.trim().length > 0 && parsePublicKeySafe(creatorInput) === null
    );
  }, [creatorInput]);

  const targetCreatorPubkey = useMemo(() => {
    if (creatorInput.trim().length > 0) {
      return parsePublicKeySafe(creatorInput);
    }
    return activePubkey;
  }, [creatorInput, activePubkey]);

  const getTrackPda = (creatorKey: PublicKey, idStr: string) => {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("track"), creatorKey.toBuffer(), Buffer.from(idStr)],
      PROGRAM_ID
    );
  };

  const getFanReceiptPda = (trackPda: PublicKey, fanKey: PublicKey) => {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("fan"), trackPda.toBuffer(), fanKey.toBuffer()],
      PROGRAM_ID
    );
  };

  const derivedTrackPdaStr = useMemo(() => {
    const cleanId = trackId.trim();
    if (!targetCreatorPubkey || !cleanId) return "";
    try {
      const [pda] = getTrackPda(targetCreatorPubkey, cleanId);
      return pda.toBase58();
    } catch {
      return "";
    }
  }, [targetCreatorPubkey, trackId]);

  const program = useMemo(() => {
    let signerWallet: SignableWallet | null = null;

    if (anchorWallet) {
      signerWallet = anchorWallet as unknown as SignableWallet;
    } else if (activePubkey) {
      const phantom = getPhantomProvider();
      if (phantom) {
        signerWallet = {
          publicKey: activePubkey,
          signTransaction: phantom.signTransaction.bind(phantom),
          signAllTransactions: phantom.signAllTransactions.bind(phantom),
        };
      }
    }

    if (!signerWallet) {
      const dummyWallet: SignableWallet = {
        publicKey: PROGRAM_ID,
        signTransaction: async (tx) => tx,
        signAllTransactions: async (txs) => txs,
      };
      const provider = new AnchorProvider(connection, dummyWallet, {
        commitment: "confirmed",
        preflightCommitment: "confirmed",
      });
      return new Program(
        { ...(idlJson as Idl), address: PROGRAM_ID.toBase58() } as Idl,
        provider
      );
    }

    const provider = new AnchorProvider(connection, signerWallet, {
      commitment: "confirmed",
      preflightCommitment: "confirmed",
    });
    const normalizedIdl = {
      ...(idlJson as Idl),
      address: PROGRAM_ID.toBase58(),
    };
    return new Program(normalizedIdl as Idl, provider);
  }, [connection, anchorWallet, activePubkey]);

  const ensureSigner = async (): Promise<PublicKey> => {
    if (activePubkey) return activePubkey;
    const phantom = getPhantomProvider();
    if (!phantom) {
      throw new Error("Phantom extension not detected.");
    }
    const resp = await phantom.connect();
    const key = new PublicKey(resp.publicKey.toBase58());
    setDirectWalletKey(key.toBase58());
    return key;
  };

  const resolveCreatorOrThrow = async (signer: PublicKey): Promise<PublicKey> => {
    if (creatorInput.trim().length > 0) {
      const parsed = parsePublicKeySafe(creatorInput);
      if (!parsed) {
        throw new Error(
          "Creator Wallet must be a valid Solana public key (Base58), not a track name or Track ID."
        );
      }
      return parsed;
    }
    return signer;
  };

  const buildCollaboratorsPayload = (
    creatorKey: PublicKey,
    poolBps: number
  ): { wallets: PublicKey[]; shares: number[] } => {
    const maxCollabBps = MAX_BPS - poolBps;
    if (maxCollabBps <= 0) {
      throw new Error("Fan pool bps must be strictly less than 10000.");
    }

    if (extraCollaborators.length === 0) {
      return {
        wallets: [creatorKey],
        shares: [maxCollabBps],
      };
    }

    const parsedExtras: Array<{ wallet: PublicKey; bps: number }> = [];
    let extraSum = 0;

    for (const item of extraCollaborators) {
      const pub = parsePublicKeySafe(item.wallet);
      if (!pub) {
        throw new Error(`Invalid collaborator wallet address: "${item.wallet}".`);
      }
      const bps = parseInt(item.shareBps, 10);
      if (isNaN(bps) || bps <= 0) {
        throw new Error("Each extra collaborator share must be a positive integer in bps.");
      }
      extraSum += bps;
      parsedExtras.push({ wallet: pub, bps });
    }

    const creatorBps = maxCollabBps - extraSum;
    if (creatorBps <= 0) {
      throw new Error(
        `Collaborator shares (${extraSum} bps) exceed available split budget (${maxCollabBps} bps).`
      );
    }

    return {
      wallets: [creatorKey, ...parsedExtras.map((e) => e.wallet)],
      shares: [creatorBps, ...parsedExtras.map((e) => e.bps)],
    };
  };

  const sendBuiltTx = async (tx: Transaction, signer: PublicKey): Promise<string> => {
    const phantom = getPhantomProvider();

    return await runWithBlockhashRetry(async () => {
      const { blockhash, lastValidBlockHeight } =
        await connection.getLatestBlockhash("confirmed");
      tx.recentBlockhash = blockhash;
      tx.feePayer = signer;

      let rawBytes: Uint8Array;
      if (phantom?.signTransaction) {
        const signed = await phantom.signTransaction(tx);
        rawBytes = signed.serialize();
      } else if (anchorWallet?.signTransaction) {
        const signed = await anchorWallet.signTransaction(tx);
        rawBytes = signed.serialize();
      } else {
        throw new Error("No wallet signer available.");
      }

      const sig = await connection.sendRawTransaction(rawBytes, {
        preflightCommitment: "confirmed",
      });
      await connection.confirmTransaction(
        { signature: sig, blockhash, lastValidBlockHeight },
        "confirmed"
      );
      return sig;
    });
  };

  const handleAddCollaboratorRow = () => {
    setExtraCollaborators((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${prev.length}`,
        wallet: "",
        shareBps: "1000",
      },
    ]);
  };

  const handleUpdateCollaboratorRow = (
    id: string,
    field: "wallet" | "shareBps",
    value: string
  ) => {
    setExtraCollaborators((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
  };

  const handleRemoveCollaboratorRow = (id: string) => {
    setExtraCollaborators((prev) => prev.filter((row) => row.id !== id));
  };

  const handleDirectPhantomConnect = async () => {
    const phantom = getPhantomProvider();
    if (!phantom) {
      setStatusMsg(
        "Phantom extension was not detected in this browser/profile. Open http://localhost:3000 in Brave where Phantom is installed and enabled."
      );
      return;
    }

    try {
      const phantomAdapter = wallets.find((w) =>
        w.adapter.name.toLowerCase().includes("phantom")
      );
      if (phantomAdapter) {
        select(phantomAdapter.adapter.name);
        try {
          await connect();
        } catch {
          // Fallback to direct provider connect below
        }
      }

      const resp = await phantom.connect();
      const keyStr = resp.publicKey.toBase58();
      setDirectWalletKey(keyStr);
      setStatusMsg(`Phantom connected: ${keyStr}`);
    } catch (err: unknown) {
      setStatusMsg(`Phantom connection failed: ${getErrorMessage(err)}`);
    }
  };

  const handleRefreshState = async (explicitTrackId?: string) => {
    const cleanTrackId = (explicitTrackId ?? trackId).trim();
    if (!cleanTrackId) {
      setStatusMsg("Enter a Track ID first.");
      return;
    }

    if (creatorInputInvalid) {
      setStatusMsg(
        "Creator Wallet is not a valid Solana public key. Enter a valid Base58 wallet address or clear it."
      );
      return;
    }

    const signer = await ensureSigner().catch(() => null);
    const creatorToLookup = targetCreatorPubkey ?? signer;
    if (!creatorToLookup) {
      setStatusMsg("Connect Phantom or enter a valid Creator Wallet address.");
      return;
    }

    const fanToLookup = signer ?? creatorToLookup;
    const accountsClient = program.account as unknown as AnchorAccountClient;
    const [trackPda] = getTrackPda(creatorToLookup, cleanTrackId);

    try {
      const tAccount = await accountsClient.trackAccount.fetch(trackPda);
      setTrackData({ ...tAccount, pda: trackPda.toBase58() });

      const [receiptPda] = getFanReceiptPda(trackPda, fanToLookup);
      try {
        const rAccount = await accountsClient.fanContribution.fetch(receiptPda);
        setFanReceiptData({ ...rAccount, pda: receiptPda.toBase58() });
      } catch (receiptErr: unknown) {
        if (!isAccountNotFoundError(receiptErr)) {
          setStatusMsg(
            `Track refreshed, but fan receipt lookup failed: ${getErrorMessage(receiptErr)}`
          );
          return;
        }
        setFanReceiptData(null);
      }

      setStatusMsg(
        `State refreshed for "${cleanTrackId}" (PDA: ${trackPda.toBase58()}).`
      );
    } catch (err: unknown) {
      setTrackData(null);
      setFanReceiptData(null);
      if (isAccountNotFoundError(err)) {
        setStatusMsg(
          `Account not initialized on Devnet for PDA ${trackPda.toBase58()} (creator: ${creatorToLookup.toBase58()}, trackId: "${cleanTrackId}").`
        );
      } else {
        setStatusMsg(
          `Error fetching track state (${trackPda.toBase58()}): ${getErrorMessage(err)}`
        );
      }
    }
  };

  const handleInitializeTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTrackId = trackId.trim();
    const cleanTitle = title.trim();
    if (!cleanTrackId || !cleanTitle) {
      setStatusMsg("Enter both a Unique Track ID and a Track Title.");
      return;
    }

    if (!audioFile) {
      setStatusMsg(
        "Please select an audio file to compute its real SHA-256 hash on-chain."
      );
      return;
    }

    setLoading(true);
    setStatusMsg("Computing audio SHA-256 hash and sending transaction to Solana Devnet...");

    try {
      const signer = await ensureSigner();
      const audioHash = await computeFileSha256Bytes(audioFile);
      const targetLamports = solToLamportsBn(targetSol);
      const poolBps = parseInt(fanPoolBps, 10);

      if (isNaN(poolBps) || poolBps < 0 || poolBps >= MAX_BPS) {
        throw new Error("Fan pool bps must be between 0 and 9999.");
      }

      const { wallets: collabWallets, shares: collabShares } =
        buildCollaboratorsPayload(signer, poolBps);

      const [trackPda] = getTrackPda(signer, cleanTrackId);
      const methods = program.methods as unknown as SoundsplitMethods;

      const tx = await methods
        .initializeTrack(
          cleanTrackId,
          cleanTitle,
          audioHash,
          targetLamports,
          poolBps,
          collabWallets,
          collabShares
        )
        .accounts({
          creator: signer,
          track: trackPda,
          systemProgram: SystemProgram.programId,
        })
        .transaction();

      const txSig = await sendBuiltTx(tx, signer);
      setCreatorInput(signer.toBase58());
      setStatusMsg(`Track registered on Devnet. Tx: ${txSig}`);
      await handleRefreshState(cleanTrackId);
    } catch (err: unknown) {
      setStatusMsg(`Registration failed: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleAcceptSplit = async () => {
    const cleanTrackId = trackId.trim();
    if (!cleanTrackId) {
      setStatusMsg("Enter the Track ID first.");
      return;
    }

    setLoading(true);
    setStatusMsg("Checking track account and submitting collaborator split approval...");

    try {
      const signer = await ensureSigner();
      const creatorKey = await resolveCreatorOrThrow(signer);
      const [trackPda] = getTrackPda(creatorKey, cleanTrackId);

      const accountsClient = program.account as unknown as AnchorAccountClient;
      try {
        await accountsClient.trackAccount.fetch(trackPda);
      } catch (err: unknown) {
        if (isAccountNotFoundError(err)) {
          throw new Error(
            `Track PDA ${trackPda.toBase58()} is not initialized on Devnet for creator ${creatorKey.toBase58()} and trackId "${cleanTrackId}".`
          );
        }
        throw err;
      }

      const methods = program.methods as unknown as SoundsplitMethods;
      const tx = await methods
        .acceptSplit()
        .accounts({
          collaborator: signer,
          track: trackPda,
        })
        .transaction();

      const txSig = await sendBuiltTx(tx, signer);
      setStatusMsg(`Split accepted on Devnet. Tx: ${txSig}`);
      await handleRefreshState(cleanTrackId);
    } catch (err: unknown) {
      setStatusMsg(`Accept split failed: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleFanContribute = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTrackId = trackId.trim();
    if (!cleanTrackId) {
      setStatusMsg("Enter the Track ID first.");
      return;
    }

    setLoading(true);
    setStatusMsg("Submitting contribution, splitting funds, and minting fan receipt...");

    try {
      const signer = await ensureSigner();
      const creatorKey = await resolveCreatorOrThrow(signer);
      const accountsClient = program.account as unknown as AnchorAccountClient;
      const methods = program.methods as unknown as SoundsplitMethods;

      const [trackPda] = getTrackPda(creatorKey, cleanTrackId);
      const tAccount = await accountsClient.trackAccount.fetch(trackPda);
      const amountLamports = solToLamportsBn(fanSol);

      const [receiptPda] = getFanReceiptPda(trackPda, signer);
      const remainingAccounts = tAccount.collaborators.map((c) => ({
        pubkey: new PublicKey(c.wallet),
        isWritable: true,
        isSigner: false,
      }));

      const tx = await methods
        .contributeAndDistribute(amountLamports)
        .accounts({
          fan: signer,
          track: trackPda,
          fanReceipt: receiptPda,
          systemProgram: SystemProgram.programId,
        })
        .remainingAccounts(remainingAccounts)
        .transaction();

      const txSig = await sendBuiltTx(tx, signer);
      setStatusMsg(`Contribution completed and distributed. Tx: ${txSig}`);
      await handleRefreshState(cleanTrackId);
    } catch (err: unknown) {
      setStatusMsg(`Contribution failed: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const displayedAddress = activePubkey?.toBase58() ?? "";

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 p-6 md:p-10">
      <div className="max-w-4xl mx-auto space-y-8">
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-zinc-800 pb-6">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">SoundSplit</h1>
            <p className="text-sm text-zinc-400">
              SHA-256 proof of creation, automated split distribution, and fan crowdfunding on Solana Devnet
            </p>
            {displayedAddress && (
              <p className="text-xs text-emerald-400 mt-1 break-all">
                Connected: {displayedAddress}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 relative z-20">
            <button
              type="button"
              onClick={handleDirectPhantomConnect}
              className="rounded-md bg-purple-700 hover:bg-purple-600 px-3.5 py-2 text-sm font-medium transition cursor-pointer"
            >
              Connect Phantom
            </button>
            {isClient && <WalletMultiButton />}
          </div>
        </header>

        {statusMsg && (
          <div className="rounded-lg border border-zinc-700 bg-zinc-900 p-4 text-sm break-all">
            {statusMsg}
          </div>
        )}

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <form
            onSubmit={handleInitializeTrack}
            className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-4"
          >
            <h2 className="text-xl font-semibold">1. Register Track &amp; Hash</h2>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Unique Track ID</label>
              <input
                type="text"
                value={trackId}
                onChange={(e) => setTrackId(e.target.value)}
                placeholder="Exact registered Track ID (e.g. track-test-01)"
                className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs text-zinc-400">
                  Creator Wallet (Base58 public key, optional)
                </label>
                {displayedAddress && (
                  <button
                    type="button"
                    onClick={() => setCreatorInput(displayedAddress)}
                    className="text-[11px] text-emerald-400 hover:underline cursor-pointer"
                  >
                    Use connected wallet
                  </button>
                )}
              </div>
              <input
                type="text"
                value={creatorInput}
                onChange={(e) => setCreatorInput(e.target.value)}
                placeholder={displayedAddress || "Creator Base58 public key"}
                className={`w-full rounded-lg bg-zinc-950 border px-3 py-2 text-sm ${
                  creatorInputInvalid ? "border-red-500" : "border-zinc-800"
                }`}
              />
              {creatorInputInvalid && (
                <p className="text-[11px] text-red-400 mt-1">
                  Invalid Base58 public key. Paste a wallet address, not a track name or ID.
                </p>
              )}
            </div>

            {derivedTrackPdaStr && (
              <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 px-3 py-2 text-[11px] text-zinc-400 break-all">
                Derived Track PDA:{" "}
                <span className="text-zinc-200">{derivedTrackPdaStr}</span>
              </div>
            )}

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Track Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Track title"
                className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Goal (SOL)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={targetSol}
                  onChange={(e) => setTargetSol(e.target.value)}
                  className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Fan Pool (bps, 2000 = 20%)
                </label>
                <input
                  type="number"
                  value={fanPoolBps}
                  onChange={(e) => setFanPoolBps(e.target.value)}
                  className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm"
                  required
                />
              </div>
            </div>

            <div className="space-y-2 rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-zinc-300">
                  Extra Collaborators (optional)
                </span>
                <button
                  type="button"
                  onClick={handleAddCollaboratorRow}
                  className="text-xs text-emerald-400 hover:underline cursor-pointer"
                >
                  + Add Collaborator
                </button>
              </div>
              {extraCollaborators.map((row) => (
                <div key={row.id} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={row.wallet}
                    onChange={(e) =>
                      handleUpdateCollaboratorRow(row.id, "wallet", e.target.value)
                    }
                    placeholder="Collaborator Base58 wallet"
                    className="flex-1 rounded bg-zinc-900 border border-zinc-800 px-2 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    value={row.shareBps}
                    onChange={(e) =>
                      handleUpdateCollaboratorRow(row.id, "shareBps", e.target.value)
                    }
                    placeholder="bps"
                    className="w-20 rounded bg-zinc-900 border border-zinc-800 px-2 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleRemoveCollaboratorRow(row.id)}
                    className="text-xs text-zinc-400 hover:text-red-400 px-1.5 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Audio file (required for SHA-256)
              </label>
              <input
                type="file"
                accept="audio/*"
                onChange={(e) => setAudioFile(e.target.files?.[0] ?? null)}
                className="w-full text-xs text-zinc-400"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 py-2.5 text-sm font-medium transition cursor-pointer"
            >
              {loading ? "Processing..." : "Register on Devnet"}
            </button>

            <button
              type="button"
              onClick={handleAcceptSplit}
              disabled={loading}
              className="w-full rounded-lg border border-zinc-700 hover:bg-zinc-800 disabled:opacity-50 py-2 text-xs font-medium transition cursor-pointer"
            >
              Accept Split (Collaborator)
            </button>
          </form>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold">2. Fan Backing &amp; Perks</h2>
              <button
                type="button"
                onClick={() => handleRefreshState()}
                disabled={loading}
                className="rounded-md border border-zinc-700 px-2.5 py-1 text-xs hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                Refresh State
              </button>
            </div>

            <form onSubmit={handleFanContribute} className="space-y-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Fan Contribution (SOL)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={fanSol}
                  onChange={(e) => setFanSol(e.target.value)}
                  className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 py-2.5 text-sm font-medium transition cursor-pointer"
              >
                {loading ? "Processing..." : "Contribute SOL & Unlock Perk"}
              </button>
            </form>

            {trackData && (
              <div className="rounded-lg bg-zinc-950 border border-zinc-800 p-3 text-xs space-y-1 break-all">
                <p>
                  <span className="text-zinc-400">Track:</span> {trackData.title} (
                  {trackData.isActive ? "Active" : "Pending"})
                </p>
                <p>
                  <span className="text-zinc-400">On-chain Track ID:</span>{" "}
                  {trackData.trackId}
                </p>
                <p>
                  <span className="text-zinc-400">On-chain Creator:</span>{" "}
                  {trackData.creator.toBase58()}
                </p>
                <p>
                  <span className="text-zinc-400">Raised:</span>{" "}
                  {(Number(trackData.totalRaised.toString()) / LAMPORTS_PER_SOL).toFixed(4)}{" "}
                  SOL
                </p>
                <p>
                  <span className="text-zinc-400">Allocated Fan Pool:</span>{" "}
                  {trackData.allocatedFanBps} / {trackData.fanPoolBps} bps
                </p>
              </div>
            )}

            {fanReceiptData?.unlockedPerk ? (
              <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/30 p-3 text-xs space-y-1">
                <p className="font-semibold text-emerald-300">
                  Exclusive Content Unlocked
                </p>
                <p>
                  Earned share: {(fanReceiptData.rewardShareBps / 100).toFixed(2)}% (
                  {fanReceiptData.rewardShareBps} bps)
                </p>
                <p className="text-zinc-300">
                  Access granted to unreleased demo and production stems.
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
                Exclusive content locked: submit a SOL contribution to unlock perks.
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}