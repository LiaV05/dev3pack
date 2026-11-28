"use client";

import React from "react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PROGRAM_ID, extractTxSignature, shortenAddress } from "@/lib/solana";
import { useSoundsplitProgram } from "@/hooks/useSoundsplitProgram";
import { TrackRegistrationCard } from "@/components/TrackRegistrationCard";
import { FanBackingCard } from "@/components/FanBackingCard";

export default function HomePage() {
  const {
    isClient,
    loading,
    displayedAddress,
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
    handleAddCollaboratorRow,
    handleUpdateCollaboratorRow,
    handleRemoveCollaboratorRow,
    handleDirectPhantomConnect,
    handleRefreshState,
    handleInitializeTrack,
    handleAcceptSplit,
    handleFanContribute,
    handleClaimFanReward,
  } = useSoundsplitProgram();

  const txSignature = extractTxSignature(statusMsg);
  const isErrorBanner =
    statusMsg.toLowerCase().includes("failed") ||
    statusMsg.toLowerCase().includes("error") ||
    statusMsg.toLowerCase().includes("invalid") ||
    statusMsg.toLowerCase().includes("not initialized");

  return (
    <main className="min-h-screen bg-linear-to-b from-zinc-950 via-zinc-950 to-zinc-900 text-zinc-100 px-4 py-8 md:px-10">
      <div className="max-w-5xl mx-auto space-y-7">
        <header className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 backdrop-blur p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-0.5 text-[11px] font-medium text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Solana Devnet · Program {shortenAddress(PROGRAM_ID.toBase58(), 5, 5)}
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-white">
              SoundSplit
            </h1>
            <p className="text-sm text-zinc-400 max-w-2xl">
              SHA-256 audio proof of creation, automated revenue splits, and fan crowdfunding with exclusive perks.
            </p>
            {displayedAddress && (
              <p className="text-xs font-mono text-emerald-400 pt-1 break-all">
                Active Wallet: {displayedAddress}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 relative z-20 shrink-0">
            <button
              type="button"
              onClick={handleDirectPhantomConnect}
              className="rounded-xl bg-purple-600 hover:bg-purple-500 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition cursor-pointer"
            >
              Connect Phantom
            </button>
            {isClient && <WalletMultiButton />}
          </div>
        </header>

        {statusMsg && (
          <div
            className={`rounded-xl border p-4 text-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
              isErrorBanner
                ? "border-amber-500/40 bg-amber-950/20 text-amber-100"
                : "border-zinc-800 bg-zinc-900/80 text-zinc-200"
            }`}
          >
            <p className="break-all leading-relaxed">{statusMsg}</p>
            {txSignature && (
              <a
                href={`https://explorer.solana.com/tx/${txSignature}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 transition"
              >
                View on Explorer ↗
              </a>
            )}
          </div>
        )}

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <TrackRegistrationCard
            loading={loading}
            displayedAddress={displayedAddress}
            trackId={trackId}
            setTrackId={setTrackId}
            creatorInput={creatorInput}
            setCreatorInput={setCreatorInput}
            creatorInputInvalid={creatorInputInvalid}
            derivedTrackPdaStr={derivedTrackPdaStr}
            title={title}
            setTitle={setTitle}
            targetSol={targetSol}
            setTargetSol={setTargetSol}
            fanPoolBps={fanPoolBps}
            setFanPoolBps={setFanPoolBps}
            extraCollaborators={extraCollaborators}
            onAddCollaborator={handleAddCollaboratorRow}
            onUpdateCollaborator={handleUpdateCollaboratorRow}
            onRemoveCollaborator={handleRemoveCollaboratorRow}
            onSelectAudioFile={(file) => {
              setAudioFile(file);
              if (!file) setPreviewSha256Hex("");
            }}
            previewSha256Hex={previewSha256Hex}
            onSubmitRegister={handleInitializeTrack}
            onAcceptSplit={handleAcceptSplit}
          />

          <FanBackingCard
            loading={loading}
            fanSol={fanSol}
            setFanSol={setFanSol}
            onRefreshState={() => handleRefreshState()}
            onSubmitContribute={handleFanContribute}
            onClaimReward={handleClaimFanReward}
            trackData={trackData}
            fanReceiptData={fanReceiptData}
          />
        </section>
      </div>
    </main>
  );
}