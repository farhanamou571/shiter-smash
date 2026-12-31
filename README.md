# Shiter Smash: Dhaka Winter Badminton

Every winter in Dhaka, people tie a net between two bamboo poles in the lane, hang a bulb overhead and play badminton until midnight. **Shiter Smash** ("winter smash") turns that into a side-view arcade badminton game. Beat three local rivals in a Mirpur lane, on a windy Dhanmondi rooftop and in an Old Dhaka alley where the power goes out mid-match. It runs in any browser, on phone or desktop.

Built for the **Ultimate AI Game Hackathon** by Starfield Labs.

- **Play it:** https://farhanamou571.github.io/shiter-smash/
- **Video:** YOUTUBE_LINK

![Shiter Smash cover](docs/cover.png)

![Mirpur lane](docs/screenshot-lane.png)

## How to run

**Option 1: play online.** Open the link above. Nothing to install.

**Option 2: run it locally.**

```bash
git clone https://github.com/farhanamou571/shiter-smash.git
cd shiter-smash
python3 -m http.server 8000
# open http://localhost:8000
```

You can also just open `index.html` in Chrome, Edge, Firefox or Safari. There is no build step. An internet connection is only needed for two Google Fonts; the game falls back to system fonts without it.

## How to play

| Action | Keyboard | Phone |
|---|---|---|
| Move | A / D or Left / Right | Left and right buttons |
| Jump | W or Up | Jump button |
| Hit / smash | J or Space | Hit button |
| Drop shot | K | Drop button |
| Pause | Esc or P | Pause button |

- **Hit** when the shuttle is near your racket. The shot depends on where you meet it: low contact lifts it high, chest height can drive it flat (hold toward the net), and a high contact while jumping is a **smash**.
- Hold **away from the net** for a deep clear, **toward the net** for a shorter, flatter shot.
- **Drop** plays a soft shot that falls just over the net.
- Hitting near the middle of the racket is accurate. Late or edge hits drift long or into the net.
- Rally scoring: every rally wins a point, the winner serves next, win by 2. Choose a match to 7, 11 or 21.

## The three rivals

| # | Venue | Rival | What makes it different |
|---|---|---|---|
| 1 | Mirpur lane | Rafi, 12 | Fast and loves to smash, but makes mistakes. Tea stall and a parked rickshaw by the court. |
| 2 | Dhanmondi rooftop | Kamal Mama | Slow, with a heavy smash. **Wind** changes every rally and pushes the shuttle. A cloth on the clothesline and the HUD show its strength. |
| 3 | Old Dhaka alley | Shathi Apa | The para champion: fast, accurate, loves drops. Halfway through, **load-shedding** cuts the power for two rallies and you play by phone torchlight. |

After each match a **coach tip** reads how you lost your points (net errors, outs, smashes or drops) and suggests one change.

![Dhanmondi rooftop with wind](docs/screenshot-rooftop.png)

## How AI was used

The game was built with an AI agent, from the first idea to the final build. The human role was direction, design choices and playtesting; the AI did the engineering and made the content.

| Tool / model | What it did |
|---|---|
| **Perplexity Computer** (AI agent) | Wrote all of the code in `game.js`, `style.css` and `index.html`: shuttle physics, the shot solver, player movement and hitting, the rival AI, rules and scoring, the three venues, wind and blackout, HUD, menus, coach tips and touch controls. |
| **Perplexity Computer** (AI agent) | Drew every visual with canvas code: Dhaka buildings with grilled windows, tangled electric wires, fairy lights, a tea stall, a rickshaw, an Old Dhaka mosque, the rooftop skyline, players, rackets, the shuttle and breath fog in the winter air. There are no image files in the game. |
| **Perplexity Computer** (AI agent) | Made every sound with the Web Audio API: racket hits, smashes, net, landing, crowd cheers, a rickshaw bell and the power cut. There are no audio files in the game. |
| **Autopilot bot** (written by the AI) | `window.__ssBot` plays full matches in headless Chrome through Playwright, using the same AI as the rivals. We used it to tune difficulty (see below). |

### AI inside the game

The rivals are not scripted. Each time the shuttle comes over, a rival **runs the same physics forward** to predict the flight, then picks a contact point it can reach in time, given its speed and reaction delay. It prefers high contacts it can smash, lets shots that will land out drop (better rivals do this more often), and chooses a shot based on where you are standing: drop when you are deep, clear when you are at the net. Errors grow under pressure: when the rival barely reaches the shuttle, or the incoming shot is fast, it is more likely to hit out or into the net.

### What the bot found while tuning

1. **Rallies never ended.** In the first build an average rally was 50 shots, because every rival reached every shuttle. We added the pressure model above and a chance to miss fast shots. Average rallies dropped to 5 to 11 shots.
2. **Rival mistakes did not cost points.** Random errors usually still landed in the court. Mistakes now aim long past the baseline or low into the net.
3. **Deep clears fell short.** A physics check showed that with real shuttle drag, a clear launched at 48° stopped near mid-court even at full speed, and flew up to 8 m high, off the top of the screen. Real players clear flatter, so the solver now starts at 44° and lowers the angle until the shot reaches the back line (about 35° at 44 m/s, peaking near 6 m). A small marker shows the shuttle's height if it ever leaves the screen.
4. **A clear difficulty curve.** After these fixes, with the same bot on the player side: it beat Rafi 11-2 and 11-2, beat Kamal Mama 11-9 and 11-7, and lost to Shathi Apa 4-11 and 0-11. Average rallies were 4.5 to 9.7 shots, with no console errors.

### What was reused

Nothing from other games, and no engines or libraries. The only outside resources are two open-source fonts from Google Fonts, **Baloo Da 2** and **Hind Siliguri** (SIL Open Font License). All art and sound is generated in code.

## Tech and architecture

- **HTML5 Canvas 2D and Web Audio**, no libraries and no build step.
- **Units are metres.** The court is a real singles court: 13.4 m long, net at 1.55 m, short service line at 1.98 m.
- **Shuttle physics:** gravity plus quadratic drag on the velocity relative to the air, `a = g − k·|v − w|·(v − w)`. With `k = 0.205` the terminal speed is about 6.9 m/s, close to a real feather shuttle, so the shuttle slows down hard and falls steeply, the way a real one does. Wind `w` enters the same formula.
- **Fixed timestep** of 1/120 s, so the game and every prediction use exactly the same steps.
- **Shot solver:** for each shot the game knows where it wants the shuttle to land. It uses bisection on launch speed (clears, lifts, drops, with the angle lowered step by step for high shots until they reach) or launch angle (smashes, drives), simulating each candidate flight, and checks that the shuttle clears the net. A shot that cannot clear falls back to a safer type.
- **Static layer:** buildings, sky, court and props are drawn once per venue to an offscreen canvas. Each frame adds lights, players, net, shuttle and particles.

```
index.html   page structure, HUD, menus and touch buttons
style.css    HUD, panels and touch pads
game.js      everything else, in sections:
             helpers, config, audio, input, physics, shot solver,
             players and AI, rules, match flow, HUD, scene, menus, loop
```

![Blackout in Old Dhaka](docs/screenshot-blackout.png)

## Known limitations

- Singles only; there is no doubles or two-player mode yet.
- Only the "beaten" badges are saved (in localStorage); there is no profile or online play.

## License

MIT. See [LICENSE](LICENSE).
