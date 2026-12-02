# Alignment Match (version 2)

Compares two people's assessment answers. Deterministic, no AI. The rules and
limits are judgement calls; they do not predict whether a relationship succeeds.

| File | Role |
|---|---|
| `matching-config.ts` | Question groups, limits, version number |
| `alignment.ts` | Pure comparison (`buildMatch`) |
| `match.ts` | Reads answers, saves the report; used by web and mobile |
| `display.ts` | How stored matches of any version are shown |

## Scoring

Each question both people answered scores 0–100:

- **Preferences** (68): `100 - 25 × distance`. Choice questions use a scale where
  one exists, otherwise 100 for the same choice and 50 for different ones.
- **Skills** (12): the average of how healthy both answers are.
- **Openness** (8): not scored.

A category is the average of its compared questions, and is left out when fewer
than half can be compared. The overall score is the weighted average of the
remaining categories (`DEFAULT_WEIGHTS`). Friendships skip children.

`coverage` is the share of scored questions both people answered. Below 70%
there is no score (`overallAlignment: null`) and no report.

Each person's newest completed assessment with enough answers is used
(`findMatchSession`), so an incomplete retake does not replace a full one.

## Limits

| Situation | Highest overall score |
|---|---|
| One wants children, the other wants none, and the first is not comfortable with that | 44 (children at most 20) |
| Core values below 50 and at least one person requires shared values | 69 |
| Conflict resolution below 40 | 69 |

Being undecided about children, family-first differences, differences in how much
faith matters, and any category below 50 become topics without limiting the score.

## Versions

New and refreshed matches store `version: 2`. Older ones have no version, keep
their score, and change only when someone refreshes them. If a refresh cannot be
scored, the existing match is kept. Raise `MATCH_VERSION` when changing the rules.
