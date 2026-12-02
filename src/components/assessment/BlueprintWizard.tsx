"use client";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  QUESTIONS,
  CATEGORY_ORDER,
  CATEGORY_LABELS,
  getQuestionsByCategory,
} from "@/lib/assessment/questions";
import {
  saveAnswer,
  completeSession,
} from "@/lib/assessment/actions";
import { missingQuestionIds } from "@/lib/assessment/completeness";
import { acceptInvite } from "@/lib/pairings/actions";
import { computeResults } from "@/lib/scoring/actions";
import type {
  AssessmentSession,
  AssessmentAnswer,
  AssessmentCategory,
} from "@/types";
import { QuestionCard } from "./QuestionCard";
import { CategorySidebar } from "./CategorySidebar";
import { AssessmentProgressBar } from "./AssessmentProgressBar";
import { ResetSessionButton } from "./ResetSessionButton";
import { Button } from "@/components/ui/Button";
import { trackEvent } from "@/lib/analytics/events";

/* ── Types ────────────────────────────────────────────────── */

type WizardState = "answering" | "category_complete" | "all_complete";

interface WizardProps {
  session: AssessmentSession;
  initialAnswers: AssessmentAnswer[];
  inviteCode?: string;
  mode?: "romantic" | "platonic";
}

/* ── Derived data ─────────────────────────────────────────── */

interface CategoryProgressData {
  category: AssessmentCategory;
  label: string;
  answered: number;
  total: number;
  complete: boolean;
}

interface FlatQuestion {
  question: (typeof QUESTIONS)[number];
  flatIndex: number;
  categoryIndex: number; // which category (0-11) this question belongs to
}

// Build flat question list in category order
const FLAT_QUESTIONS: FlatQuestion[] = [];
let idx = 0;
for (let ci = 0; ci < CATEGORY_ORDER.length; ci++) {
  const cat = CATEGORY_ORDER[ci];
  const qs = getQuestionsByCategory(cat);
  for (const q of qs) {
    FLAT_QUESTIONS.push({ question: q, flatIndex: idx, categoryIndex: ci });
    idx++;
  }
}

/* ── Helpers ──────────────────────────────────────────────── */

/** Categories in this assessment: friendships have no children questions. */
function categoriesFor(mode: "romantic" | "platonic"): AssessmentCategory[] {
  return mode === "platonic" ? CATEGORY_ORDER.filter((c) => c !== "children") : [...CATEGORY_ORDER];
}

function computeCategoryProgress(
  categories: AssessmentCategory[],
  answers: Map<string, unknown>,
): CategoryProgressData[] {
  return categories.map((cat) => {
    const qs = getQuestionsByCategory(cat);
    const total = qs.length;
    const answered = qs.filter((q) => answers.has(q.id)).length;
    return {
      category: cat,
      label: CATEGORY_LABELS[cat],
      answered,
      total,
      complete: answered >= total,
    };
  });
}

function findFirstUnansweredInCategory(
  cat: AssessmentCategory,
  answers: Map<string, unknown>,
): number {
  const qs = getQuestionsByCategory(cat);
  for (let i = 0; i < qs.length; i++) {
    if (!answers.has(qs[i].id)) return i;
  }
  return qs.length - 1; // all answered, return last
}

function remainingMessage(count: number): string {
  return count === 1 ? "You have 1 question left to answer." : `You have ${count} questions left to answer.`;
}

/* ── Component ────────────────────────────────────────────── */

export function BlueprintWizard({ session, initialAnswers, inviteCode, mode = session.mode ?? "romantic" }: WizardProps) {
  const router = useRouter();
  const activeQuestions = useMemo(() => mode === "platonic" ? FLAT_QUESTIONS.filter((f) => f.question.category !== "children") : FLAT_QUESTIONS, [mode]);

  // Build answers map from initial data
  const [answers, setAnswers] = useState<Map<string, unknown>>(() => {
    const m = new Map<string, unknown>();
    for (const a of initialAnswers) {
      m.set(a.question_id, a.answer);
    }
    return m;
  });

  // Determine starting question
  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    // Find first unanswered question
    for (let i = 0; i < activeQuestions.length; i++) {
      if (!answers.has(activeQuestions[i].question.id)) return i;
    }
    return activeQuestions.length - 1;
  });

  const [wizardState, setWizardState] = useState<WizardState>(() => {
    // Check if all are answered
    if (missingQuestionIds(mode, answers).length === 0) return "all_complete";
    return "answering";
  });

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const categoryAdvanceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedLabelTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answersRef = useRef(answers);
  answersRef.current = answers;

  const currentFlat = activeQuestions[currentIndex];
  const currentQuestion = currentFlat.question;

  // Category progress
  const categoryProgress = useMemo(
    () => computeCategoryProgress(categoriesFor(mode), answers),
    [mode, answers],
  );

  // Overall progress
  const totalAnswered = activeQuestions.filter((f) => answers.has(f.question.id)).length;
  const totalQuestions = activeQuestions.length;
  const percentage =
    totalQuestions > 0
      ? Math.round((totalAnswered / totalQuestions) * 100)
      : 0;

  // Current category info
  const currentCatQuestions = getQuestionsByCategory(currentQuestion.category);
  const currentCatQuestionIndex =
    currentCatQuestions.findIndex((q) => q.id === currentQuestion.id) + 1;
  const currentCatTotal = currentCatQuestions.length;

  // Is current question the last in its category?
  const isLastInCategory =
    currentCatQuestionIndex >= currentCatTotal;

  // Is current question the last overall?
  const isLastOverall = currentIndex >= activeQuestions.length - 1;

  // Questions left besides the current one. The sidebar lets people skip ahead,
  // so reaching the last question does not mean everything is answered.
  const otherMissing = useMemo(
    () => missingQuestionIds(mode, answers).filter((id) => id !== currentQuestion.id),
    [mode, answers, currentQuestion.id],
  );

  // Current answer value
  const currentAnswer = answers.get(currentQuestion.id) ?? null;

  /* ── Save ──────────────────────────────────────────────── */

  const doSave = useCallback(
    async (questionId: string, answer: unknown) => {
      const q = activeQuestions.find((f) => f.question.id === questionId);
      if (!q) return;

      setIsSaving(true);
      setSaveError(null);
      try {
        const result = await saveAnswer(
          session.id,
          questionId,
          q.question.category,
          answer,
        );
        if (!result.success) {
          setSaveError(result.error ?? "Failed to save");
        } else {
          setJustSaved(true);
          if (savedLabelTimeoutRef.current) clearTimeout(savedLabelTimeoutRef.current);
          savedLabelTimeoutRef.current = setTimeout(() => setJustSaved(false), 2000);
        }
      } catch {
        setSaveError("Network error. Your answer will be saved when you continue.");
      } finally {
        setIsSaving(false);
      }
    },
    [session.id, mode],
  );

  /* ── Handle answer change ──────────────────────────────── */

  const handleAnswerChange = useCallback(
    (value: unknown) => {
      const qId = currentQuestion.id;
      setAnswers((prev) => {
        const next = new Map(prev);
        next.set(qId, value);
        return next;
      });

      // Debounced save
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
      saveTimeoutRef.current = setTimeout(() => {
        doSave(qId, value);
      }, 800);
    },
    [currentQuestion.id, doSave],
  );

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, []);

  /* ── Navigation ────────────────────────────────────────── */

  /** Index within the active questions: friendships skip a category. */
  const goToQuestion = useCallback(
    (questionId: string) => {
      const index = activeQuestions.findIndex((f) => f.question.id === questionId);
      if (index >= 0) setCurrentIndex(index);
    },
    [activeQuestions],
  );

  const saveCurrentAndNavigate = useCallback(
    async (direction: "next" | "prev") => {
      const qId = currentQuestion.id;
      const answer = answers.get(qId);

      if (answer !== undefined && answer !== null) {
        // Clear any pending debounced save
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }
        await doSave(qId, answer);
      }

      if (direction === "next") {
        // Nothing left to answer, wherever we are
        if (otherMissing.length === 0) {
          setWizardState("all_complete");
          return;
        }

        // End of the list with skipped questions: go back to the first one
        if (isLastOverall) {
          goToQuestion(otherMissing[0]);
          setSaveError(remainingMessage(otherMissing.length));
          return;
        }

        // Check if we're completing a category
        if (isLastInCategory) {
          setWizardState("category_complete");
          // Auto-advance after 2 seconds
          categoryAdvanceTimeoutRef.current = setTimeout(() => {
            setCurrentIndex((prev) => prev + 1);
            setWizardState("answering");
          }, 2000);
          return;
        }

        setCurrentIndex((prev) => prev + 1);
      } else {
        setCurrentIndex((prev) => Math.max(0, prev - 1));
      }
    },
    [currentQuestion.id, answers, doSave, goToQuestion, isLastInCategory, isLastOverall, otherMissing],
  );

  /* ── Category sidebar click ────────────────────────────── */

  const handleSelectCategory = useCallback(
    (cat: AssessmentCategory) => {
      if (categoryAdvanceTimeoutRef.current) { clearTimeout(categoryAdvanceTimeoutRef.current); categoryAdvanceTimeoutRef.current = null; }
      const unansweredOffset = findFirstUnansweredInCategory(cat, answers);
      const qs = getQuestionsByCategory(cat);
      // Find the flat index of this specific question
      const targetQId = qs[unansweredOffset]?.id;
      const targetFlat = activeQuestions.find(
        (f) => f.question.id === targetQId,
      );
      if (targetFlat) {
        // Save current before navigating
        const currentAnswer = answers.get(currentQuestion.id);
        if (currentAnswer !== undefined && currentAnswer !== null) {
          if (saveTimeoutRef.current) {
            clearTimeout(saveTimeoutRef.current);
            saveTimeoutRef.current = null;
          }
          doSave(currentQuestion.id, currentAnswer);
        }
        goToQuestion(targetFlat.question.id);
        setWizardState("answering");
      }
    },
    [activeQuestions, answers, currentQuestion.id, doSave, goToQuestion],
  );

  /* ── Completion effect ─────────────────────────────────── */

  const [isComputing, setIsComputing] = useState(false);
  const completionStartedRef = useRef(false);

  useEffect(() => {
    if (wizardState === "all_complete" && !completionStartedRef.current) {
      completionStartedRef.current = true;
      const finish = async () => {
        setIsComputing(true);
        try {
          const completionResult = await completeSession(session.id);
          const missing = completionResult.missingQuestionIds;
          if (missing?.length) {
            // Answers that never reached the server: ask for them again.
            completionStartedRef.current = false;
            setAnswers((prev) => new Map([...prev].filter(([id]) => !missing.includes(id))));
            goToQuestion(missing[0]);
            setSaveError(remainingMessage(missing.length));
            setIsComputing(false);
            setWizardState("answering");
            return;
          }
          if (!completionResult.success) {
            console.error("Failed to complete assessment:", completionResult.error);
            router.push("/dashboard/blueprint");
            return;
          }

          // Auto-compute results immediately after marking complete
          const computeResult = await computeResults(session.id);
          if (computeResult.success) {
            trackEvent("assessment_completed", { score: computeResult.results?.overallScore ?? 0, categories_completed: categoriesFor(mode).length });
            if (inviteCode) {
              const acceptResult = await acceptInvite(inviteCode);
              if (acceptResult.success && acceptResult.pairingId) {
                router.push(`/dashboard/pairings/${acceptResult.pairingId}`);
                return;
              }
              // If auto-accept fails, redirect to invite page which will retry with autoAccept
              console.error("Failed to accept pairing invite after assessment:", acceptResult.error);
              router.push(`/invite/${inviteCode}`);
              return;
            }
            router.push(
              `/dashboard/blueprint/results?sessionId=${session.id}`,
            );
          } else {
            console.error("Failed to compute results:", computeResult.error);
            router.push("/dashboard/blueprint");
          }
        } catch (err) {
          console.error("Completion error:", err);
          router.push("/dashboard/blueprint");
        }
      };
      finish();
    }
  }, [wizardState, session.id, inviteCode, router, goToQuestion, mode]);

  /* ── Keyboard navigation ───────────────────────────────── */

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (wizardState !== "answering") return;
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
      if (/^[1-5]$/.test(e.key)) { handleAnswerChange(Number(e.key)); return; }
      if (e.key === "Enter") { e.preventDefault(); if (answers.get(currentQuestion.id) != null) saveCurrentAndNavigate("next"); return; }
      if (e.key === "ArrowLeft" || (e.key === "ArrowUp" && e.metaKey)) {
        e.preventDefault();
        if (currentIndex > 0) {
          saveCurrentAndNavigate("prev");
        }
      }
      // Don't auto-advance on arrow right — user must click Next
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [wizardState, currentIndex, saveCurrentAndNavigate, handleAnswerChange, answers, currentQuestion.id]);

  /* ── Category complete interstitial ────────────────────── */

  if (wizardState === "category_complete") {
    const completedCategory = currentQuestion.category;
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-6 text-center px-4">
        <div className="w-16 h-16 rounded-full bg-solid-accent-subtle flex items-center justify-center">
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-solid-accent"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </div>
        <div>
          <h2 className="text-[24px] font-semibold tracking-tight text-solid-text mb-1">
            {CATEGORY_LABELS[completedCategory]} complete
          </h2>
          <p className="text-[15px] text-solid-text-secondary">
            Moving to the next category…
          </p>
        </div>
        <div className="w-48 h-1 rounded-full bg-solid-border overflow-hidden">
          <div className="h-full rounded-full bg-solid-accent animate-[progress_2s_ease-in-out]" />
        </div>
      </div>
    );
  }

  /* ── All complete ──────────────────────────────────────── */

  if (wizardState === "all_complete") {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-8 text-center px-4">
        {/* Animated checkmark */}
        <div className="relative w-20 h-20">
          <svg
            width="80"
            height="80"
            viewBox="0 0 80 80"
            fill="none"
            className="absolute inset-0"
          >
            <circle
              cx="40"
              cy="40"
              r="36"
              fill="none"
              stroke="currentColor"
              strokeWidth={3}
              className="text-solid-accent"
            />
            <path
              d="M24 40 l12 12 l20-24"
              stroke="currentColor"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-solid-accent"
              strokeDasharray="60"
              strokeDashoffset="60"
              style={{
                animation: "check-draw 0.6s ease-out 0.2s forwards",
              }}
            />
          </svg>
        </div>

        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-solid-text mb-2">
            Blueprint Complete
          </h1>
          <p className="text-[16px] text-solid-text-secondary max-w-md">
            You&apos;ve answered all {totalQuestions} questions across{" "}
            {categoriesFor(mode).length} dimensions.
          </p>
          {isComputing && (
            <p className="text-[14px] text-solid-text-tertiary mt-3 animate-pulse">
              Computing your Compatibility Blueprint…
            </p>
          )}
        </div>

        <ResetSessionButton
          variant="link"
          label="Start a New Assessment"
          description="Your results are being saved. You can start fresh any time."
        />
      </div>
    );
  }

  /* ── Answering state ───────────────────────────────────── */

  const hasCurrentAnswer =
    currentAnswer !== null && currentAnswer !== undefined;

  return (
    <div className="flex flex-col h-full">
      {/* Progress bar at top */}
      <div className="mb-8">
        <AssessmentProgressBar
          currentQuestion={currentIndex + 1}
          totalQuestions={totalQuestions}
          categoryLabel={CATEGORY_LABELS[currentQuestion.category]}
          categoryQuestion={currentCatQuestionIndex}
          categoryTotal={currentCatTotal}
          percentage={percentage}
        />
      </div>

      {/* Two-column layout */}
      <div className="flex min-w-0 flex-1 flex-col gap-0 md:flex-row">
        {/* Category sidebar */}
        <CategorySidebar
          categories={categoryProgress}
          currentCategory={currentQuestion.category}
          answeredQuestionIds={
            new Set(Array.from(answers.keys()))
          }
          onSelectCategory={handleSelectCategory}
        />

        {/* Main question area */}
        <div className="flex-1 md:pl-8 min-w-0">
          <div className="max-w-[640px]">
            {/* Question */}
            <QuestionCard
              question={mode === "platonic" ? { ...currentQuestion, text: currentQuestion.platonicText ?? currentQuestion.text } : currentQuestion}
              value={currentAnswer}
              onChange={handleAnswerChange}
              error={saveError ?? undefined}
              questionNumber={currentCatQuestionIndex}
              totalInCategory={currentCatTotal}
            />

            {/* Navigation */}
            <div className="mt-8 flex flex-col-reverse items-stretch gap-3 border-t border-solid-border pt-6 sm:flex-row sm:items-center sm:justify-between">
              <Button
                variant="ghost"
                size="md"
                className="min-h-11 w-full sm:w-auto"
                onClick={() => saveCurrentAndNavigate("prev")}
                disabled={currentIndex === 0 || isSaving}
              >
                ← Previous
              </Button>

              <Button
                variant="filled"
                size="md"
                className="min-h-11 w-full sm:w-auto"
                onClick={() => saveCurrentAndNavigate("next")}
                disabled={!hasCurrentAnswer || isSaving}
              >
                {isSaving
                  ? "Saving…"
                  : otherMissing.length === 0
                    ? "See Your Results"
                    : isLastOverall
                    ? "Go to unanswered questions →"
                    : isLastInCategory
                      ? `Complete ${CATEGORY_LABELS[currentQuestion.category]} →`
                      : "Next →"}
              </Button>
            </div>

            {/* Save indicator */}
            <p className="text-[12px] text-solid-text-tertiary text-center mt-4">
              {isSaving ? "Saving…" : justSaved ? "Saved ✓" : "Your answers are saved automatically"}
            </p>
          </div>
        </div>
      </div>

      {/* Keyframe styles for animations */}
      <style jsx>{`
        @keyframes check-draw {
          to {
            stroke-dashoffset: 0;
          }
        }
        @keyframes progress {
          from { width: 0%; }
          to { width: 100%; }
        }
      `}</style>
    </div>
  );
}
