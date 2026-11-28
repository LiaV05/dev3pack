"use client";

import React from "react";
import { formatLamportsAsSol } from "@/lib/amounts";
import { shortenAddress } from "@/lib/solana";
import { FanReceiptData, TrackAccountData } from "@/hooks/useSoundsplitProgram";

interface FanBackingCardProps {
  loading: boolean;
  fanSol: string;
  setFanSol: (val: string) => void;
  onRefreshState: () => void;
  onSubmitContribute: (e: React.FormEvent) => void;
  onClaimReward: () => void;
  trackData: TrackAccountData | null;
  fanReceiptData: FanReceiptData | null;
}

export function FanBackingCard({
  loading,
  fanSol,
  setFanSol,
  onRefreshState,
  onSubmitContribute,
  onClaimReward,
  trackData,
  fanReceiptData,
}: FanBackingCardProps) {
  const goalReached =
    trackData !== null &&
    trackData.totalRaised.gte(trackData.targetLamports);

  const canClaim =
    Boolean(trackData?.isActive) &&
    goalReached &&
    Boolean(fanReceiptData) &&
    (fanReceiptData?.rewardShareBps ?? 0) > 0;

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-5 shadow-lg">
      <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
        <div>
          <span className="text-[11px] uppercase tracking-wider text-indigo-400 font-semibold">
            Step 02
          </span>
          <h2 className="text-xl font-semibold text-white">
            Fan Backing &amp; Perks
          </h2>
        </div>
        <button
          type="button"
          onClick={onRefreshState}
          disabled={loading}
          className="rounded-xl border border-zinc-700 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50"
        >
          ↻ Refresh State
        </button>
      </div>

      <form onSubmit={onSubmitContribute} className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">
            Contribution Amount (SOL)
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={fanSol}
            onChange={(e) => setFanSol(e.target.value)}
            className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 focus:outline-none px-3.5 py-2.5 text-sm font-mono"
            required
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 py-3 text-sm font-semibold text-white transition cursor-pointer"
        >
          {loading ? "Processing..." : "Contribute SOL & Unlock Perk"}
        </button>
      </form>

      {trackData && (
        <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-4 text-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-white">
              {trackData.title}
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                trackData.isActive
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
              }`}
            >
              {trackData.isActive ? "Active" : "Pending Splits"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 text-zinc-300">
            <div className="rounded-lg bg-zinc-900/80 p-2.5 border border-zinc-800/70">
              <span className="text-[11px] text-zinc-400 block">
                Total Raised / Goal
              </span>
              <span className="font-mono font-semibold text-white">
                {formatLamportsAsSol(trackData.totalRaised.toString())} /{" "}
                {formatLamportsAsSol(trackData.targetLamports.toString())} SOL
              </span>
            </div>
            <div className="rounded-lg bg-zinc-900/80 p-2.5 border border-zinc-800/70">
              <span className="text-[11px] text-zinc-400 block">Fan Pool</span>
              <span className="font-mono font-semibold text-white">
                {trackData.allocatedFanBps} / {trackData.fanPoolBps} bps
              </span>
            </div>
          </div>

          <div className="space-y-1 text-[11px] text-zinc-400 break-all">
            <p>
              Track ID:{" "}
              <span className="text-zinc-200 font-mono">
                {trackData.trackId}
              </span>
            </p>
            <p>
              Creator:{" "}
              <span className="text-zinc-200 font-mono">
                {trackData.creator.toBase58()}
              </span>
            </p>
            {trackData.pda && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="truncate font-mono text-zinc-300">
                  PDA: {trackData.pda}
                </span>
                <a
                  href={`https://explorer.solana.com/address/${trackData.pda}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-400 hover:underline shrink-0"
                >
                  Explorer ↗
                </a>
              </div>
            )}
          </div>

          {trackData.collaborators.length > 0 && (
            <div className="border-t border-zinc-800/80 pt-2.5 space-y-1.5">
              <span className="text-[11px] font-medium text-zinc-400 block">
                Collaborators ({trackData.collaborators.length})
              </span>
              {trackData.collaborators.map((collab, idx) => (
                <div
                  key={`${collab.wallet.toBase58()}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-lg bg-zinc-900/60 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="font-mono text-zinc-200 truncate">
                    {shortenAddress(collab.wallet.toBase58(), 6, 6)} ·{" "}
                    {collab.shareBps} bps
                  </span>
                  <span
                    className={
                      collab.accepted ? "text-emerald-400" : "text-amber-300"
                    }
                  >
                    {collab.accepted ? "Accepted" : "Pending"}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="border-t border-zinc-800/80 pt-3 space-y-2">
            <button
              type="button"
              onClick={onClaimReward}
              disabled={loading || !canClaim}
              className="w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 py-2 text-xs font-semibold text-emerald-300 transition cursor-pointer"
            >
              Claim Fan Reward
            </button>
            <p className="text-[11px] text-zinc-400">
              {!goalReached
                ? "Claims unlock once total raised reaches the funding goal."
                : fanReceiptData
                ? `Claimed so far: ${formatLamportsAsSol(
                    fanReceiptData.claimedLamports.toString()
                  )} SOL`
                : "Refresh state with your fan wallet to check claimable reward."}
            </p>
          </div>
        </div>
      )}

      {fanReceiptData?.unlockedPerk ? (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-4 text-xs space-y-1.5">
          <p className="text-sm font-semibold text-emerald-300">
            ✓ Exclusive Content Unlocked
          </p>
          <p className="text-zinc-200">
            Earned reward share:{" "}
            <span className="font-mono font-semibold">
              {(fanReceiptData.rewardShareBps / 100).toFixed(2)}% (
              {fanReceiptData.rewardShareBps} bps)
            </span>
          </p>
          <p className="text-zinc-300">
            Access granted to unreleased demo and production stems (light client
            receipt check for hackathon demo).
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 text-xs text-zinc-400">
          Exclusive content locked: submit a SOL contribution to mint a fan
          receipt and unlock perks.
        </div>
      )}
    </div>
  );
}