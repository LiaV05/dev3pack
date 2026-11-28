"use client";

import React from "react";
import { MAX_BPS } from "@/lib/amounts";
import { ExtraCollaboratorInput } from "@/hooks/useSoundsplitProgram";

interface TrackRegistrationCardProps {
  loading: boolean;
  displayedAddress: string;
  trackId: string;
  setTrackId: (val: string) => void;
  creatorInput: string;
  setCreatorInput: (val: string) => void;
  creatorInputInvalid: boolean;
  derivedTrackPdaStr: string;
  title: string;
  setTitle: (val: string) => void;
  targetSol: string;
  setTargetSol: (val: string) => void;
  fanPoolBps: string;
  setFanPoolBps: (val: string) => void;
  extraCollaborators: ExtraCollaboratorInput[];
  onAddCollaborator: () => void;
  onUpdateCollaborator: (
    id: string,
    field: "wallet" | "shareBps",
    value: string
  ) => void;
  onRemoveCollaborator: (id: string) => void;
  onSelectAudioFile: (file: File | null) => void;
  previewSha256Hex: string;
  onSubmitRegister: (e: React.FormEvent) => void;
  onAcceptSplit: () => void;
}

export function TrackRegistrationCard({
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
  onAddCollaborator,
  onUpdateCollaborator,
  onRemoveCollaborator,
  onSelectAudioFile,
  previewSha256Hex,
  onSubmitRegister,
  onAcceptSplit,
}: TrackRegistrationCardProps) {
  const remainingBps = Math.max(0, MAX_BPS - (parseInt(fanPoolBps, 10) || 0));

  return (
    <form
      onSubmit={onSubmitRegister}
      className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4 shadow-lg"
    >
      <div className="border-b border-zinc-800/80 pb-3">
        <span className="text-[11px] uppercase tracking-wider text-emerald-400 font-semibold">
          Step 01
        </span>
        <h2 className="text-xl font-semibold text-white">
          Register Track &amp; SHA-256
        </h2>
      </div>

      <div>
        <label className="block text-xs font-medium text-zinc-300 mb-1.5">
          Unique Track ID
        </label>
        <input
          type="text"
          value={trackId}
          onChange={(e) => setTrackId(e.target.value)}
          placeholder="e.g. track-v2-01"
          className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-emerald-500/70 focus:outline-none px-3.5 py-2.5 text-sm"
          required
        />
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="block text-xs font-medium text-zinc-300">
            Creator Wallet (Base58, optional)
          </label>
          {displayedAddress && (
            <button
              type="button"
              onClick={() => setCreatorInput(displayedAddress)}
              className="text-xs text-emerald-400 hover:text-emerald-300 hover:underline cursor-pointer"
            >
              Use active wallet
            </button>
          )}
        </div>
        <input
          type="text"
          value={creatorInput}
          onChange={(e) => setCreatorInput(e.target.value)}
          placeholder={displayedAddress || "Creator Base58 public key"}
          className={`w-full rounded-xl bg-zinc-950 border px-3.5 py-2.5 text-sm font-mono focus:outline-none ${
            creatorInputInvalid
              ? "border-red-500"
              : "border-zinc-800 focus:border-emerald-500/70"
          }`}
        />
        {creatorInputInvalid && (
          <p className="text-xs text-red-400 mt-1">
            Enter a valid Base58 Solana public key.
          </p>
        )}
      </div>

      {derivedTrackPdaStr && (
        <div className="rounded-xl bg-zinc-950 border border-zinc-800/90 px-3.5 py-2.5 text-xs">
          <span className="text-zinc-400 block mb-0.5">Derived Track PDA</span>
          <span className="font-mono text-zinc-200 break-all">
            {derivedTrackPdaStr}
          </span>
        </div>
      )}

      <div>
        <label className="block text-xs font-medium text-zinc-300 mb-1.5">
          Track Title
        </label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Song title"
          className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-emerald-500/70 focus:outline-none px-3.5 py-2.5 text-sm"
          required
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">
            Funding Goal (SOL)
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={targetSol}
            onChange={(e) => setTargetSol(e.target.value)}
            className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-emerald-500/70 focus:outline-none px-3.5 py-2.5 text-sm font-mono"
            required
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">
            Fan Pool (bps)
          </label>
          <input
            type="number"
            value={fanPoolBps}
            onChange={(e) => setFanPoolBps(e.target.value)}
            className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-emerald-500/70 focus:outline-none px-3.5 py-2.5 text-sm font-mono"
            required
          />
        </div>
      </div>

      <div className="space-y-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 p-3.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-zinc-300">
            Collaborator Splits (optional)
          </span>
          <button
            type="button"
            onClick={onAddCollaborator}
            className="rounded-lg bg-zinc-800 hover:bg-zinc-700 px-2.5 py-1 text-xs font-medium text-emerald-300 transition cursor-pointer"
          >
            + Add Collaborator
          </button>
        </div>
        {extraCollaborators.length === 0 ? (
          <p className="text-[11px] text-zinc-500">
            Default: active creator receives remaining bps ({remainingBps} bps).
          </p>
        ) : (
          extraCollaborators.map((row) => (
            <div key={row.id} className="flex items-center gap-2">
              <input
                type="text"
                value={row.wallet}
                onChange={(e) =>
                  onUpdateCollaborator(row.id, "wallet", e.target.value)
                }
                placeholder="Collaborator Base58 wallet"
                className="flex-1 rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="number"
                value={row.shareBps}
                onChange={(e) =>
                  onUpdateCollaborator(row.id, "shareBps", e.target.value)
                }
                placeholder="bps"
                className="w-20 rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => onRemoveCollaborator(row.id)}
                aria-label="Remove collaborator"
                className="rounded-lg border border-zinc-800 hover:border-red-500/50 hover:text-red-400 px-2 py-1.5 text-xs text-zinc-400 transition cursor-pointer"
              >
                ✕
              </button>
            </div>
          ))
        )}
      </div>

      <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3.5 space-y-2">
        <label className="block text-xs font-medium text-zinc-300">
          Audio File (required for real SHA-256)
        </label>
        <input
          type="file"
          accept="audio/*"
          onChange={(e) => onSelectAudioFile(e.target.files?.[0] ?? null)}
          className="w-full text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-zinc-200 hover:file:bg-zinc-700"
          required
        />
        {previewSha256Hex && (
          <p className="text-[11px] font-mono text-zinc-400 break-all">
            SHA-256: <span className="text-emerald-300">{previewSha256Hex}</span>
          </p>
        )}
      </div>

      <div className="pt-1 space-y-2.5">
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 py-3 text-sm font-semibold text-white transition cursor-pointer"
        >
          {loading ? "Processing..." : "Register Track on Devnet"}
        </button>

        <button
          type="button"
          onClick={onAcceptSplit}
          disabled={loading}
          className="w-full rounded-xl border border-zinc-700 hover:bg-zinc-800/80 disabled:opacity-50 py-2.5 text-xs font-medium text-zinc-200 transition cursor-pointer"
        >
          Accept Split (Collaborator)
        </button>
      </div>
    </form>
  );
}