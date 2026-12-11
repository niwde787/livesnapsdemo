# LiveSnaps — Wave 2: correct football logic

Base: 2.91d (Wave 1). No features removed. Bug fixes only; two owner decisions stay open (below).

## What changed

| Finding | What the coach saw | Fix |
| --- | --- | --- |
| LOG-05 | After a punt, turnover or failed 4th down the opponent's spot was mirrored (e.g. our 20 instead of theirs), so a 20-yard opponent run could be auto-scored as a touchdown. The first play of a new quarter also flipped the ball. | One team-fixed coordinate system everywhere (0 = our goal line). The opponent takes over at the real spot; no flip at quarter change. |
| LOG-07 | Penalty presets gave the wrong down and distance (offside → 2nd & 5; holding could grant a first down). | Penalty yards move the ball by who committed it; the down repeats unless "loss of down"; auto first down works; line to gain kept across a replayed 1st down. |
| LOG-08 (rest) | A penalty on 3rd/4th down asked the 4th-down question or turned the ball over. | Penalties replay the down. |
| LOG-11 | The clock stopped when the iPad locked or the app was in the background. | Clock runs on real elapsed time; quarter end fires once. |
| W0-R-12, W1-R-07 | Gamecast clock only moved when the game saved; a closed tablet could leave "running" stored. | Viewers tick from the coach's saved clock start; a stale running flag is cleared on the coach's next load. |
| LOG-13 | "Insert play before #N" put the play at the end with the live time, and moved the live clock and possession. | Inserted play takes its neighbour's quarter and time and does not change the live game. Down/distance suggestions come from the insertion point. |
| LOG-14 | Team stats: our takeaways counted as our turnovers; first downs overcounted; 3rd-down conversions by "10+ yards"; penalties counted as offense; 2-pt tries missing from PAT stats. | New stats module (logic/teamStats.ts) with tests. |
| LOG-15 | After a 2-pt try return the wrong team kicked off. | Next situations swapped to the right team. |
| LOG-16 | Deleting a player or resetting a week didn't update the screen, and the next save wrote the old data back. | Applied on screen immediately. |
| LOG-17 | A manual score change was treated as a Special Teams play, breaking drives and time of possession. | Manual adjustments are skipped by drives, downs and stats. |
| LOG-18 | A score typed in Edit Play reverted a second later. | Kept as a manual adjustment on that play. |
| LOG-19 | Roster edits could overwrite each other; a week without a roster crashed edits; import copied this week's injuries and play counts into every week; deleted players came back via the depth chart. | Transactions; null guards; each week keeps its own status and counts; global depth chart cleaned. Import matches by name before jersey. |
| LOG-20 | A fast week switch could leave a week stuck on "loading". | The week's first snapshot always ends loading; stale timers cleared. |
| LOG-22 | Leaderboard dropped players missing from one week; interception returns counted as passing yards; our returns counted as yards allowed; out-of-bounds returns missing. | Profile roster + all weeks; result-specific stat rules (logic/leaderboardStats.ts). |
| LOG-23 | Editing could save over a different play if the log re-sorted. | Edits find the play by its id. |
| LOG-25 | Play-entry dialog could crash (hook order); "1st & 10" at the 5; a penalty on defense flipped the playbook to Offense; a finished game's result went stale after edits; demo dates a day off. | All fixed. |
| Prompt | Quarter Summary AI was told the team is "Cheshire" for every team. | Uses the coach's team name. |
| W1-R-10/11/12 | Slow demo load/unload; role-lookup failure reported as an AI error; team-creation failure lost the form. | Parallel cleanup; 503; inline error on the welcome screen. |

## Review fixes (fresh reviewer, 14-wave2-review.md: one Blocker, six Majors, all fixed)

- **W2-R-01 (Blocker):** Edit Play only turns the score fields into a correction when the coach types in them, so routine edits keep a play's manual adjustment. A test renders the real Edit Play window.
- **W2-R-02:** Manual score changes are back in the Action Log; only downs and stats skip them.
- **W2-R-03:** The play window asks "Penalty on: Offense / Defense" for accepted penalties (required). Penalties saved before Wave 2 keep the sign the coach typed.
- **W2-R-04:** Reset Week also resets the score and removes that game's saved result.
- **W2-R-05:** An inserted play sorts between its neighbours, including "before #1" and plays with the same game time.
- **W2-R-06:** First downs are counted only on scrimmage snaps. A touchdown counts when it covered the distance (goal-to-go does not), the same for every touchdown result.
- **W2-R-07:** Opening a week no longer writes to it. A running clock is picked up from the saved start, by a reload or a second device; only an expired one is cleared.
- **Minors:**
  - The field-position side selector says Own/Opp (it said Home/Away, which was backwards in away games).
  - The drive chart draws penalties in the right direction.
  - "Add player" works offline again.
  - The Edit Play window looks up its play by id and can't crash on hook order.
  - A profile save no longer replaces a week's own depth chart.
  - "Penalty Yards" is shown only for accepted penalties.

Second review round (three new Majors from the fixes, all fixed):
- **R2-01:** The game clock belongs to the browser tab that started it. That tab resumes it after a reload. Another coach device (phone and tablet) leaves it running and keeps it running in its saves, but never runs, stops or ends the quarter itself.
- **R2-02:** A return touchdown (pick-six, scoop-and-score) counts only for the team that scored it.
- **R2-03:** Offline, "Add player" writes only to the team roster and the open week. Future weeks no longer get a one-player roster. Weeks that already have their own roster don't get the new player until the roster is next updated online (edit or re-import).
- **Minors:**
  - A play edited into an accepted penalty uses the new penalty meaning.
  - A clock that ran out while the app was closed shows 0:00.
  - The depth-chart flag is reset on every load path and on Reset Week.

Third review round: ship. The three Minors were fixed in the final build (2.92):
- A coach device that doesn't own the running clock now shows the real running time, so Start continues from it.
- The own-roster flag is set on both load paths.
- Edit Play asks for the penalty side when a play is changed into an accepted penalty.

Known limits, not changed: viewer clocks follow device clock differences (phones are normally within a second); games recorded before Wave 2 with the old quarter flip can show odd first-down counts around Q1→Q2 and Q3→Q4; opponent passing/rushing yards are still not computed; opening a finished week whose stored score doesn't match its plays saves the corrected score once.

## Still open (owner decisions)

- **Decision 4 (league rules):** a kicked PAT is still worth 2 points; quarters are still 10:00; no overtime. Legacy "Opponent PAT Good" plays still score 0.
- **Decision 5 (undo):** Undo still reverses newly added plays only. It now says so instead of "Undo successful" when nothing was undone.

## Tests

`npm test`: 77 unit tests (field position, penalties, downs, team stats, leaderboard, clock, provider behaviour) and 28 server tests.
