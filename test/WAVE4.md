# LiveSnaps — Wave 4: two Play Log fixes (2.92.1)

Base: 2.92. No features changed. Both bugs were already in 2.91b.

## What changed

| Finding | What the coach saw | Fix | File |
| --- | --- | --- | --- |
| W4-01 | A drive's time of possession could be far too long. In the demo season, Drive #13 showed 28:48. A drive only ended at halftime when the next play was in Q3, so with no Q3 plays logged, a Q2 drive ran on into Q4 and counted all of Q3. | Halftime always ends a drive: any move from Q1/Q2 to Q3 or later. Drives that continue from Q1 to Q2 are unchanged. | utils.ts (calculateDrives) |
| W4-02 | Play descriptions could start with a stray comma: ", Adams pass complete to , Lewis". About 30% of names were shown as "Position, Name", and players without a position came out as ", Name". The choice was also random on every redraw, so a play's text could change while you looked at it. | Same 70/30 mix of "number X, Name" and "Position, Name" (kept for variety in the Gamecast narration), but fixed per play. A missing number or position is skipped: number, then position, then the last name. | utils.ts (generatePlayDescription) |

## Review (fresh reviewer, 18-wave4-review.md: no Blockers or Majors, 8 Minors)

Seven Minors were fixed and the re-review said ship:
- The play window's drive preview now uses the same halftime rule as the Action Log (one shared `isHalftimeBreak`).
- Legacy plays without a quarter behave as in 2.92.
- A blank name or an invalid jersey number never shows as a stray comma, "NaN" or a blank.
- Each name in a play gets its own style.
- Tests now check drive time, every quarter case, a PAT after halftime, both description styles and odd inputs.

Deferred: W4-R-08. The demo season puts almost every play in Q1 (31), 4 in Q2, none in Q3 and 1 in Q4. That spread is what exposed W4-01. Spreading the demo plays across all four quarters is a later, optional change.

## Tests

`npm test`: 102 unit tests (10 new in tests/unit/wave4.test.ts) and 30 server tests. Type-check and build are clean.

## Deploy

Client and server as usual. No Firestore rules change.
