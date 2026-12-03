"use client";

import { useState, useTransition } from "react";
import type { AssessmentCategory, RelationshipType } from "@/types";
import { CATEGORY_LABELS } from "@/lib/assessment/questions";
import { profileCategories } from "@/lib/scoring/profile";
import { MAX_PRIORITIES } from "@/lib/pairings/matching-config";
import { saveMyMatchPriorities } from "@/lib/pairings/priority-actions";
import { partnerLabel } from "@/lib/mode";
import { Button } from "@/components/ui/Button";

export function MatchPrioritiesPicker({ initial, mode }: { initial: AssessmentCategory[]; mode?: RelationshipType }) {
  const [picked, setPicked] = useState<AssessmentCategory[]>(initial);
  const [saved, setSaved] = useState<AssessmentCategory[]>(initial);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [pending, startTransition] = useTransition();
  const person = partnerLabel(mode);
  const changed = picked.length !== saved.length || picked.some((c) => !saved.includes(c));

  const toggle = (category: AssessmentCategory) => {
    setMessage(null);
    setPicked((prev) =>
      prev.includes(category) ? prev.filter((c) => c !== category) : prev.length < MAX_PRIORITIES ? [...prev, category] : prev,
    );
  };

  const save = () =>
    startTransition(async () => {
      const result = await saveMyMatchPriorities(picked);
      if (result.success && result.categories) {
        setSaved(result.categories);
        setPicked(result.categories);
        setMessage({ text: "Saved. Your matches use this from their next refresh." });
      } else {
        setMessage({ text: result.error ?? "Could not save your priorities.", error: true });
      }
    });

  return (
    <div className="rounded-xl border border-solid-border bg-solid-surface p-6">
      <h3 className="text-[16px] font-semibold text-solid-text">What matters most to you?</h3>
      <p className="mt-1 text-[13px] text-solid-text-secondary">
        Pick up to {MAX_PRIORITIES} topics. They count twice in your matches, combined with what your {person} picks. Your {person}{" "}
        never sees which topics you chose.
      </p>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Most important topics">
        {profileCategories(mode ?? "romantic").map((category) => {
          const on = picked.includes(category);
          const full = !on && picked.length >= MAX_PRIORITIES;
          return (
            <button
              key={category}
              type="button"
              aria-pressed={on}
              disabled={full || pending}
              onClick={() => toggle(category)}
              className={`rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors ${
                on
                  ? "border-solid-accent bg-solid-accent text-white"
                  : "border-solid-border text-solid-text-secondary hover:border-solid-accent/40 disabled:opacity-40"
              }`}
            >
              {CATEGORY_LABELS[category]}
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button variant="filled" size="sm" type="button" onClick={save} disabled={!changed || pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <span className="text-[12px] text-solid-text-tertiary">{picked.length}/{MAX_PRIORITIES} chosen</span>
      </div>
      {message && (
        <p role="status" className={`mt-3 text-[13px] ${message.error ? "text-solid-error" : "text-solid-text-secondary"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
