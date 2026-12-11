// Golden game: Super Bowl LVII (KC 38, PHI 35) replayed play by play through the app's own logic.
// Data: nflverse play-by-play (github.com/nflverse/nflverse-data), saved in tests/sim/fixtures.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { replayGame } from '../sim/replay';

const data = JSON.parse(readFileSync('tests/sim/fixtures/sb57.json', 'utf8'));
const r = replayGame(data.plays, 'KC');
const kc = r.stats.ourStats, phi = r.stats.opponentStats;

describe('SIM: Super Bowl LVII replay', () => {
  it('predicts down, distance, spot and possession on every snap but one', () => {
    expect(r.checked).toBe(141);
    // The one known difference: after KC's missed 42-yard field goal, NFL rules give PHI the ball at the
    // spot of the kick; the app returns it at the line of scrimmage (a league-rules setting, decision 4).
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ field: 'spot', expected: '68', got: '76' });
  });
  it('final score from the app\'s own scoring rules: KC 38, PHI 35', () => {
    expect(r.score).toEqual({ us: 38, opponent: 35 });
  });
  it('team stats match the real box score', () => {
    expect([kc.firstDowns, phi.firstDowns]).toEqual([21, 25]); // SIM-01: goal-to-go TDs count
    expect([kc.thirdDownConversions, kc.thirdDownAttempts]).toEqual([4, 8]);
    expect([phi.thirdDownConversions, phi.thirdDownAttempts]).toEqual([11, 18]);
    expect([phi.fourthDownConversions, phi.fourthDownAttempts]).toEqual([2, 2]);
    expect([kc.turnovers, phi.turnovers]).toEqual([0, 1]);
    expect([kc.patConversions, kc.patAttempts, phi.patConversions, phi.patAttempts]).toEqual([5, 5, 4, 4]);
  });
});
