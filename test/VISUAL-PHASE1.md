# LiveSnaps — Visual Phase 1: the "Game Day" theme (2.93 alpha 1)

A new fifth theme, **Game Day**, in Settings > Appearance. It's the first step of the Madden-style redesign. Nothing else changes, and the other four themes (Classic Dark, Daylight, Material You, Custom) look exactly as before.

## What Game Day changes
- **Colours:**
  - near-black background
  - flat dark panels with thin borders
  - the logo's volt yellow-green as the single accent
  - offense blue, defense red, special teams purple
- **Type:** headings in bold italic condensed capitals (Barlow Condensed). Stats and the clock use the same font with even-width digits.
- **Shapes:**
  - sharper corners
  - wide main buttons get angled ends
  - round and small buttons keep their shape
- **Readability:** dark text on every volt button and badge, including the clock button.
- **Bottom bar:** the active tab gets a volt top line.
- **Confirmation:** says "Theme updated to Game Day." (all theme names now read properly).

## Not in this phase
- the field
- the score bar
- the 5-tab bottom bar
- play-call cards
- per-screen redesigns

Those are Phases 2–4. Game Day is not the default theme yet; that is an owner decision.

## How to try it
Settings > Appearance > **Game Day**. Switch back to Classic Dark at any time.

## Checks
`npm test`: 104 unit tests (2 new theme tests) and 30 server tests. Type-check and build are clean. Screenshots were reviewed with the demo season on every main tab.
