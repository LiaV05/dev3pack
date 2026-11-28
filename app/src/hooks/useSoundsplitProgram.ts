"use client";

import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AnchorProvider, BN, Program, Idl } from "@coral-xyz/anchor";
import {
  useAnchorWallet,
  useConnection,
  useWallet,
} from "@solana/wallet-adapter-react";
import {
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import idlJson from "@/idl/soundsplit_solana.json";
import { MAX_BPS, solToLamportsBn } from "@/lib/amounts";
import {
  PROGRAM_ID,
  SignableWallet,
  bytesToHex,
  computeFileSha256Bytes,
  getErrorMessage,
  getFanReceiptPda,
  getPhantomProvider,
  getTrackPda,
  isAccountNotFoundError,
  parsePublicKeySafe,
  runWithBlockhashRetry,
} from "@/lib/solana";

export interface CollaboratorItem {
  wallet: PublicKey;
  shareBps: number;
  accepted: boolean;
}

export interface ExtraCollaboratorInput {
  id: string;
  wallet: string;
  shareBps: string;
}

export interface TrackAccountData {
  creator: PublicKey;
  trackId: string;
  title: string;
  targetLamports: BN;
  totalRaised: BN;
  fanPoolBps: number;
  allocatedFanBps: number;
  isActive: boolean;
  collaborators: CollaboratorItem[];
  pda?: string;
}

export interface FanReceiptData {
  track: PublicKey;
  fan: PublicKey;
  amountContributed: BN;
  rewardShareBps: number;
  unlockedPerk: boolean;
  claimedLamports: BN;
  pda?: string;
}

interface AnchorAccountClient {
  trackAccount: {
    fetch: (address: PublicKey) => Promise<TrackAccountData>;
  };
  fanContribution: {
    fetch: (address: PublicKey) => Promise<Omit<FanReceiptData, "claimedLamports"> & {
      claimedLamports?: BN;
    }>;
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
  claimFanReward?: () => {
    accounts: (accs: {
      fan: PublicKey;
      track: PublicKey;
      fanReceipt: PublicKey;
    }) => {
      transaction: () => Promise<Transaction>;
    };
  };
}

const emptySubscribe = () => () => {};

export function useSoundsplitProgram() {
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
  const [previewSha256Hex, setPreviewSha256Hex] = useState<string>("");
  const [fanSol, setFanSol] = useState("0.02");

  const [directWalletKey, setDirectWalletKey] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("Ready on Solana Devnet.");
  const [trackData, setTrackData] = useState<TrackAccountData | null>(null);
  const [fanReceiptData, setFanReceiptData] = useState<FanReceiptData | null>(
    null
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    if (!audioFile) return;
    computeFileSha256Bytes(audioFile)
      .then((bytes) => {
        if (active) setPreviewSha256Hex(bytesToHex(bytes));
      })
      .catch(() => {
        if (active) setPreviewSha256Hex("");
      });
    return () => {
      active = false;
    };
  }, [audioFile]);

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

  const resolveCreatorOrThrow = async (
    signer: PublicKey
  ): Promise<PublicKey> => {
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
        throw new Error(
          "Each extra collaborator share must be a positive integer in bps."
        );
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

  const sendBuiltTx = async (
    tx: Transaction,
    signer: PublicKey
  ): Promise<string> => {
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
        setFanReceiptData({
          ...rAccount,
          claimedLamports: rAccount.claimedLamports ?? new BN(0),
          pda: receiptPda.toBase58(),
        });
      } catch (receiptErr: unknown) {
        if (!isAccountNotFoundError(receiptErr)) {
          setStatusMsg(
            `Track refreshed, but fan receipt lookup failed: ${getErrorMessage(
              receiptErr
            )}`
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
          `Error fetching track state (${trackPda.toBase58()}): ${getErrorMessage(
            err
          )}`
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
    setStatusMsg(
      "Computing audio SHA-256 hash and sending transaction to Solana Devnet..."
    );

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
    setStatusMsg(
      "Checking track account and submitting collaborator split approval..."
    );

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
    setStatusMsg(
      "Submitting contribution, splitting funds, and minting fan receipt..."
    );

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

  const handleClaimFanReward = async () => {
    const cleanTrackId = trackId.trim();
    if (!cleanTrackId) {
      setStatusMsg("Enter the Track ID first.");
      return;
    }

    setLoading(true);
    setStatusMsg("Claiming fan pool reward from track PDA...");

    try {
      const signer = await ensureSigner();
      const creatorKey = await resolveCreatorOrThrow(signer);
      const [trackPda] = getTrackPda(creatorKey, cleanTrackId);
      const [receiptPda] = getFanReceiptPda(trackPda, signer);

      const methods = program.methods as unknown as SoundsplitMethods;
      if (typeof methods.claimFanReward !== "function") {
        throw new Error(
          "claim_fan_reward is not in the current IDL yet. Deploy the updated Rust program and sync the IDL first."
        );
      }

      const tx = await methods
        .claimFanReward()
        .accounts({
          fan: signer,
          track: trackPda,
          fanReceipt: receiptPda,
        })
        .transaction();

      const txSig = await sendBuiltTx(tx, signer);
      setStatusMsg(`Fan reward claimed on Devnet. Tx: ${txSig}`);
      await handleRefreshState(cleanTrackId);
    } catch (err: unknown) {
      setStatusMsg(`Claim reward failed: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  return {
    isClient,
    loading,
    displayedAddress: activePubkey?.toBase58() ?? "",
    trackId,
    setTrackId,
    creatorInput,
    setCreatorInput,
    creatorInputInvalid,
    derivedTrackPdaStr,
    title,
    setTitle,
    targetSol,
    setTargetSol,
    fanPoolBps,
    setFanPoolBps,
    extraCollaborators,
    previewSha256Hex,
    setPreviewSha256Hex,
    setAudioFile,
    fanSol,
    setFanSol,
    statusMsg,
    trackData,
    fanReceiptData,
    handleAddCollaboratorRow: () =>
      setExtraCollaborators((prev) => [
        ...prev,
        { id: `${Date.now()}-${prev.length}`, wallet: "", shareBps: "1000" },
      ]),
    handleUpdateCollaboratorRow: (
      id: string,
      field: "wallet" | "shareBps",
      value: string
    ) =>
      setExtraCollaborators((prev) =>
        prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
      ),
    handleRemoveCollaboratorRow: (id: string) =>
      setExtraCollaborators((prev) => prev.filter((row) => row.id !== id)),
    handleDirectPhantomConnect,
    handleRefreshState,
    handleInitializeTrack,
    handleAcceptSplit,
    handleFanContribute,
    handleClaimFanReward,
  };
}