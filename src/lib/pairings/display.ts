import type { AlignmentResults, ConflictItem } from "@/types";
import { MATCH_VERSION } from "./matching-config";

/** False for matches scored before version 2 and not refreshed since. */
export function isCurrentMatch(alignment: AlignmentResults): boolean {
  return alignment.version === MATCH_VERSION;
}

/** Older reports put both people's private scores in the description. */
export function conflictText(item: ConflictItem, current: boolean): string {
  return current ? item.description : `You have different approaches to ${item.categoryName.toLowerCase()}.`;
}
