import type { RelationshipType } from "@/types";
import { QUESTIONS } from "./questions";

/** Question ids still to answer, in assessment order. Friendships skip children. */
export function missingQuestionIds(
  mode: RelationshipType | null | undefined,
  answered: { has(questionId: string): boolean },
): string[] {
  return QUESTIONS.filter((q) => mode !== "platonic" || q.category !== "children")
    .map((q) => q.id)
    .filter((id) => !answered.has(id));
}
