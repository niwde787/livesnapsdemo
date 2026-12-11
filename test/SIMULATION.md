# Football logic checked against real games (2026-12-10)

Real NFL games, with public play-by-play from nflverse, were replayed snap by snap through the app's own logic:
- the same down/distance/spot function the Game screen uses
- drives
- team stats
- the scoring rule table

Before every snap, the app's suggested down, distance, ball spot and possession were compared with what really happened.

## Golden game: Super Bowl LVII (KC 38, PHI 35), now a permanent test
- **Snaps:** 141 checked; 140 match exactly. The one difference is a league rule: after a missed field goal, NFL rules give the ball back at the spot of the kick; the app uses the line of scrimmage.
- **Score:** from the app's own rules, KC 38, PHI 35.
- **Stats:** first downs 21/25, third downs 4/8 and 11/18, fourth downs PHI 2/2, turnovers 0/1 and tries 5/5 and 4/4 all match the real box score.
- **Test:** `tests/unit/replay-sb57.test.ts` (runs on every change). Data: `tests/sim/fixtures/sb57.json`.

## Whole 2022 season (284 games, run through `tests/sim/replay.ts`; the data is not stored)
Each game is replayed once, with the home team as "us" (the same as the first run). Results of the first run (before Wave 5) and the rerun with the Wave 5 translator (2026-12-10):

| | First run (before Wave 5) | Rerun (Wave 5) |
| --- | --- | --- |
| Snaps checked | 41,489 (overtime included) | 41,195 (regulation only, spikes now included) |
| Exact | 98.26% | **99.34%** (272 differences; 126 of 284 games have none) |
| Score at the end of Q4 | not checked | **284 of 284 games** |
| First downs, both teams | not checked | **276 of 284 games** (241 before the Wave 5 review fix) |
| Third downs | not checked | 259 of 284 games |
| Fourth downs | not checked | 281 of 284 games |
| Turnovers | not checked | 267 of 284 games |

The translator now maps return TDs, safeties, blocked kicks, onside kicks, opponent field goals, kickoff touchbacks we receive, muffs and kick fumbles we recover, and penalties on plays that count (`livePenalty`, including kickoffs and punts). Overtime is not replayed; spots are compared with a tolerance of 1 yard.
Before the translator was updated, the same data run through the Wave 5 logic gave 97.96% (41,489 snaps): half the distance to the goal is now enforced, which exposes the NFL spot fouls below.

**The 272 remaining differences (snaps), by cause**

| Cause | Snaps | What it means |
| --- | --- | --- |
| League rule: spot after a missed field goal | 112 | NFL: the ball is spotted at the kick (or the 20); the app uses the line of scrimmage (decision 4). |
| League rule: NFL spot fouls | 91 | Pass interference is enforced at the spot of the foul, not half the distance. The app applies half the distance to the previous spot (correct for NFHS/NCAA codes). |
| League rule: intentional grounding | 14 | Spot of the foul, which can be more than half the distance. |
| Several fouls in one row | 37 | The data row has one `penalty_yards`: double fouls, fouls between downs after a spot foul, kicks that were negated. |
| Carry-over | 8 | The same series as one of the differences above (the distance is wrong until the next first down). |
| Data: the fumble yards | 6 | Fumbles recovered by the offense where `yards_gained` is not the real spot change. |
| Not exact in the data | 4 | A replay-reversed punt, a `yards_gained` that is one yard off the description, two holds. |

**Team statistics, by game** (against the same rows):
- **Score:** all 284 games match at the end of Q4.
- **First downs, 8 games differ.** Rows with two fouls. (Before the review fix 43 games differed: a penalty on 1st & Goal counted as a new first down, 42 plays; fixed in `earnedFirstDown`.)
- **Third downs, 25 games differ, fourth downs 3.** A first down gained by a penalty on 3rd down counts as a conversion in the app; NFL stats do not count it (the data marks it failed). A stat-definition difference.
- **Turnovers, 17 games differ.** The app counts a recovered blocked kick as an opponent turnover (13 games); NFL stats do not.

## Golden games from the 2022 season (permanent tests)
`tests/unit/replay-season-golden.test.ts`, data in `tests/sim/fixtures/2022_*.json` (only the columns the replay reads):
- **2022_13_CLE_HOU** (us = HOU): a safety, a pick-six and a fumble-return TD against us, an onside kick, a kickoff touchback we receive. 147 snaps, all exact.
- **2022_03_NO_CAR** (us = NO): a fumble-return TD, a blocked field goal, an onside kick. 149 snaps, 1 known difference (missed-FG spot).
- **2022_02_ATL_LA** (us = ATL): we block a punt and return it for a TD, a safety. 130 snaps, 1 known difference (missed-FG spot).
- **2022_08_ARI_MIN** (us = MIN): a blocked field goal, a muffed punt we recover. 163 snaps, all exact.
Each asserts the snap count, the exceptions, the score at the end of Q4, and first, third and fourth downs and turnovers against the real game.

## Fixed
- **SIM-01:** a touchdown scored from scrimmage now always counts as a first down, goal to go included. This is the official statistics convention, and the Super Bowl replay proved it: before the fix, first downs came out 19/22 instead of 21/25. Wave 2 had excluded goal-to-go TDs.
