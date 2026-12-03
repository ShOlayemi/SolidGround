import type { AlignmentResults, ConflictItem } from "@/types";

/**
 * False for matches scored before version 2 and not refreshed since: their
 * text and labels use the old format. Versions 2 and later share one format.
 */
export function isCurrentMatch(alignment: AlignmentResults): boolean {
  return (alignment.version ?? 0) >= 2;
}

/** Older reports put both people's private scores in the description. */
export function conflictText(item: ConflictItem, current: boolean): string {
  return current ? item.description : `You have different approaches to ${item.categoryName.toLowerCase()}.`;
}
