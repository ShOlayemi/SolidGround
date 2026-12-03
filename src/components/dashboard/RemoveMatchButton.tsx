"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserMinus } from "lucide-react";
import { disconnectPairing } from "@/lib/pairings/actions";

/** Removes a match after a confirmation step. Each person keeps their own Blueprint. */
export function RemoveMatchButton({ pairingId, partnerLabel }: { pairingId: string; partnerLabel: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setLoading(true);
    setError(null);
    try {
      const result = await disconnectPairing(pairingId);
      if (result.success) {
        router.push("/dashboard/pairings");
        router.refresh();
        return;
      }
      setError(result.error ?? "Could not remove this match. Please try again.");
    } catch {
      setError("Could not remove this match. Please try again.");
    }
    setLoading(false);
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-solid-text-tertiary transition-colors hover:text-solid-error"
      >
        <UserMinus size={13} />
        Remove match
      </button>
    );
  }

  return (
    <div role="alertdialog" aria-label="Remove this match?" className="max-w-md rounded-xl border border-red-200 bg-red-50 p-4 text-left">
      <p className="text-sm font-semibold text-solid-text">Remove this match?</p>
      <p className="mt-1 text-sm text-solid-text-secondary">
        This deletes the report, your messages, and your shared topics, goals and agreements for both you and your {partnerLabel}. It
        can&apos;t be undone. Your own Blueprint and private reflections are kept.
      </p>
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          onClick={remove}
          disabled={loading}
          className="rounded-lg bg-solid-error px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
        >
          {loading ? "Removing…" : "Remove match"}
        </button>
        <button type="button" onClick={() => setConfirming(false)} disabled={loading} className="text-sm font-medium text-solid-text-secondary">
          Cancel
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-solid-error">{error}</p>}
    </div>
  );
}
