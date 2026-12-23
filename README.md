# Dota 2 Lobby Knockouts

A zero-dependency browser app for tracking **Dota 2 Lobby Knockout / Lockout** series, complete with all **128 official Valve heroes** (including Largo and Bex & Bogg), official hero portraits & minimap icons, persistent `localStorage` history, and 4 built-in draft modes.

**Live App (GitHub Pages):** https://ariok12.github.io/dota2-lobby-knockouts/

## Using the draft board
- Select a series, ruleset, and draft mode above the hero pool. The **+** button creates a series.
- In General mode, select a click action and then a portrait. You can also select an empty team slot to switch to that team's pick action.
- On smaller screens, tap the game summary to switch between the pool and draft controls. The timer stays visible while you browse heroes.
- Open **…** in the top bar to copy the summary, import or export JSON, or manage saved data.

## Draft Modes
- **General** — Free click-to-act draft (`Ban`, `Pick Radiant`, `Pick Dire`, `Played`).
- **Captain's Mode (Patch 7.42)** — Official 24-step sequence (`3-2-2 / 4-1-2` bans, `1-3-1` picks = 14 bans + 10 picks), live turn timer (`15s` P1 bans, `30s` other turns), Swap First Pick, Undo Step, and bright emerald (Radiant) vs. orange (Dire) phase pips.
- **Reverse Captain's Mode** — Same 24-step sequence, where bans work normally and pick turns draft **for the opposing team** (while crediting the hero to the team forced to play it in History & Lockout).
- **Auction Mode** — Configurable team budgets (`1000g`), min bid increment (`25g`), countdown timer, random hero nomination, Pre-Ban toggle, quick bid buttons, Sold!/Skip, and 1-click Refund.

## Knockout Rulesets
- **Endless Lobby** — Locks heroes across all games until manually unlocked or reset.
- **Lockout Bo3** — Cumulative lockout (G1 → G2 → G3).
- **Lockout Bo5** — Rolling release (Game 4 unlocks Game 1's heroes, Game 5 unlocks Game 2's).
- **Lock Bans Toggle** — ON = Lockout (locks both picks & bans); OFF = Fearless (locks only picks).

## Live Match Sessions (Multi-Team Real-Time Sync)
- Click **Live Session** in the top bar to **Host a New Match** and get a shareable Match ID (e.g. `DOTA-7K4M`).
- Copy separate invite links for **Radiant Captain**, **Dire Captain**, and **Spectator / Caster**—two teams in different voice channels can draft together in real time directly over PeerJS (WebRTC), with zero backend or account required.
- Captains can only pick/ban on their own turn (CM / Reverse CM) and only bid for their own team (Auction Mode); spectators get a live read-only view.

## Features
- Live **Available / Total / Banned / Picked** counters and pool progress meter.
- **Hero Lists** tab with one-click copy buttons and **Match History** timeline.
- Multiple named lobby series saved automatically in `localStorage`, plus **Export / Import JSON** backup and **Copy List** Discord/chat summary.
- Keyboard shortcuts: `/` search, `Ctrl+Z` undo, `Right-click` or `Shift+Click` to inspect/add notes/unlock.
