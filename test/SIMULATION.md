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

## Whole 2022 season (284 games, 41,489 snaps; run once, not stored)
**Result:** 98.3% of snaps matched exactly, with no crashes. Every difference that was traced came from one of the causes below, not from the core rules for downs, distance, spot or possession.

| Cause | What it means |
| --- | --- |
| Half-yard ball spots | The data rounds spots to whole yards (63 cases, off by 1). |
| A play plus a penalty on the same snap | For example holding enforced from the spot of the foul with the down replayed, or a run plus a facemask. The app records one result per snap, so this cannot be entered exactly. **App gap G1.** |
| Results the app doesn't have | **G2:** an opponent field goal, made, missed or blocked (only a manual score change works today). **G3:** receiving a kickoff touchback. **G4:** recovering the opponent's muffed punt or kick-return fumble. **G5:** penalties on kickoffs and punts. |
| League rules | Overtime; the spot after a missed field goal; NFL spot-foul enforcement. These belong in the rule sets (decision 4, tackle/flag). |
| Gaps in the test's translator, not the app | Pick-sixes and other return TDs, safeties, blocked kicks and onside kicks: the app has these results, and the translator will map them next. |

## Fixed
- **SIM-01:** a touchdown scored from scrimmage now always counts as a first down, goal to go included. This is the official statistics convention, and the Super Bowl replay proved it: before the fix, first downs came out 19/22 instead of 21/25. Wave 2 had excluded goal-to-go TDs.
