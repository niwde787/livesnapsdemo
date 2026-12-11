# Wave 5: goal-line penalties, safeties and the missing situations

Parts 1 and 2 (W5-01 to W5-06). Part 3 (the replay translator) is done separately.

## What changed
- **W5-01** `enforcePenalty` in `logic/fieldPosition.ts`. Accepted penalties with `penaltySigned` never move the ball more than half the distance to the goal line they move toward (direction from the team that committed it). `offenseYards(play, start?)` returns the enforced distance when `start` is passed (`calculateDrives`, `DriveChart`, the save check in `GameStateContext`). Legacy penalties (no `penaltySigned`) are untouched. Distances stay fractional in the logic; `formatDistance` / `formatDownAndDistance` / `formatSpot` round for display ("& inches" under a yard).
- **W5-02** `OffensiveSafety` -> `kickoff` (we free-kick from our 20), `DefensiveSafety` -> `receive_kickoff`, both with the Special Teams tab. The UI already switches to the kickoff / kickoff-return formation for those situations; only the toast text is new.
- **W5-03** `Play.livePenalty`, enforced in `endSpot`, `computeNextPlayState` (replayed down, line to gain survives a replayed 1st down, first down on reach or `autoFirstDown`, `lossOfDown`), drives and team stats. New `components/LivePenaltyFields.tsx` and `logic/livePenalty.ts` are shared by `PlayDetailsModal` and `EditPlayModal`. `generatePlayDescription` appends " + N-yard penalty on us / the opponent".
- **W5-04** `OpponentFieldGoalGood` / `OpponentFieldGoalMissed` (rules, Defense list "Opponent Kicking", descriptions). Not scrimmage snaps for stats.
- **W5-05** `KickoffTouchbackReceived`. **W5-06** `PuntMuffRecovered`, `KickoffFumbleRecovered` (counted as opponent turnovers).

## Tests
- New: `tests/unit/wave5.test.ts`. No existing test needed a change.

## Season rerun (Part 3: the translator, 2026-12-10)
`tests/sim/replay.ts` now maps the new mechanisms; all 284 games of the 2022 season were replayed (home team = us, regulation only).

**Translator**
- Accepted penalty on a play that counts -> `livePenalty`. `enforcedFrom` is found by trying the previous spot, then the end of the play, against the real next spot (within half a yard); if neither fits (NFL spot fouls) it is end of play with the play yards set so the next spot is right. `autoFirstDown` comes from `first_down_penalty`, or from the play's own `first_down` flag when the play reached the line before a dead-ball foul. A down that counts (intentional grounding, a foul after the whistle) is entered as "Loss of down". Also done for kickoffs, punts and kicks.
- New results: opponent field goals, kickoff touchbacks we receive, punt muffs and kick fumbles we recover (and the opposite cases), onside kicks, blocked kicks, safeties, return TDs, spikes (as incomplete passes), fumbles the offense recovers (the real spot change).
- Negated kicks ("No Play") are skipped or, when the kicking team keeps the ball, entered as a penalty. Overtime is not replayed. Spots compare within 1 yard.

**Results** (baseline: 41,489 snaps, 98.26%)
- Snaps: 41,195 checked, **99.34% exact** (272 differences, 126 games with none). The same data through the Wave 5 logic with the old translator: 97.96%.
- Score at the end of Q4: **284 of 284** games.
- First downs **276/284 games** (241 before the review fix below), third downs 259/284, fourth downs 281/284, turnovers 267/284.
- Remaining differences by cause: missed-field-goal spot 112, NFL spot fouls (pass interference) 91, intentional grounding spot 14, several fouls in one row 37, carry-over 8, data (fumble yards) 6, data/other 4. See SIMULATION.md for examples.

**Findings in the app**
- **Fixed (Wave 5 slip, test added in `wave5.test.ts`):** after W5-02 a safety counted as a first down (`earnedFirstDown` saw the new kickoff situation as "1st down"). One line in `logic/teamStats.ts`.
- **Fixed in the review (M1):** a penalty on 1st & Goal counted as a new first down. `earnedFirstDown` now asks `reachedLineToGain` for a replayed 1st down. Season first downs went from 241 to 276 of 284 games; the rest are rows with two fouls.
- **Stat definitions (decisions for the league rules):** a first down by penalty on 3rd/4th down counts as a conversion (NFL stats do not); a blocked-kick recovery counts as an opponent turnover (NFL stats do not).
- **Gap:** there is no way to say "the play reached the line to gain before the foul", other than "Automatic first down". There is no result for an opponent onside kick or kick-return fumble they recover; the translator uses `OnsideKickLost` and `MuffedPuntLost` for the situation.

**Tests:** new `tests/unit/replay-season-golden.test.ts` (4 games), one new test in `wave5.test.ts`. No existing test changed.

## Review fixes (2026-12-11)
- **M1** first down on a replayed 1st-down penalty uses the line to gain. **M2** `resolveAutoTouchdown` (`logic/gameLogic.ts`): a play that reaches the end zone still becomes the touchdown unless the live penalty is enforced from the previous spot; with "end of play" the foul is dropped. Works for our offense and for opponent snaps.
- **m1** turnover on downs plus a live penalty without loss of down replays the 4th down at the enforced spot (the drive continues, no attempt counted). **m2** penalty yards for signed penalties are the enforced distance. **m3** live-penalty yards are a whole number 1 to 99 (zod, `livePenaltyError`, Edit modal); "Automatic first down" with "Loss of down" is rejected. **m4** the description shows the enforced yards ("3-yard penalty on the opponent (half the distance)", "inches" under a yard).
- **Test values changed:** the old `wave5.test.ts` turnover-on-downs test (it expected a turnover with a live penalty) is replaced. The four golden games did not change.
