# Sketch to Trail

Draw a mountain bike trail on paper, photograph it, and ride what you drew.

A photo of a sketch goes in. The app traces the route, reads the labels, tips
the page into 3D and hands you the bike. A run takes about 30 seconds.

## Run it

```sh
npm install
npm run build
npm start          # http://localhost:8787
```

For development, `npm run dev` starts Vite with the same API mounted, so
there is only one process to run.

## Credentials

Live interpretation and text edits call the OpenAI API from the server. Copy
`.env.example` to `.env` and set:

```sh
OPENAI_API_KEY=sk-...
```

Optional: `SKETCH_MODEL` (default `gpt-5.4`), `OPENAI_BASE_URL`, `PORT`.
The key is read by the Node server and never sent to the browser.

Without a key the bundled trails still run from the opening screen to the
finish. Uploads and edits then return a plain explanation and a way to retry.

## Trails

Four trails ship with the demo, so there is something to ride before you
draw anything. Pick one from the shelf on the opening screen and it rides
straight away; no API key is involved.

| Trail | Page | What is on it |
|---|---|---|
| Creek Run | Landscape | Two switchbacks, a creek crossing, a drop. The sample. |
| Ridge Traverse | Landscape | A long diagonal off the ridge, a rock garden, a drop. |
| Up the Creek | Portrait | Creek and bridge first, then a jump and a climb. |
| Switchback Hill | Portrait | Three hairpins, rocks, trees and a jump. |

Each one lives in `public/maps/<slug>/` as a photo, a thumbnail and the
course that was drawn from it, and `public/maps/index.json` lists them.

## Controls

| | Desktop | Touch |
|---|---|---|
| Steer | Left and right arrows, or A and D | Left and Right buttons, and you can slide between them |
| Brake | Down arrow or S | Brake button |
| Crouch, then pop | Hold Space, let go | Pop button |
| Pedal | Up arrow or W | Pedal button |
| Restart | R | Restart |

Let go of Space from about a third of a second before a lip to a third of a
second after it and you get the big jump; hold it through the lip and the
bike soaks it up instead. In the air, left and right whip the bike round, up
takes your hands off the bars and down tips the nose for a steep landing.
Straighten up before you touch down.

## Riding

The bike is not on rails. The bars turn at a rate that builds while you hold
a key and settle back when you let go, the bike has to lean before it turns,
and gravity and pedalling set the pace. A corner taken faster than the tyres
hold skids and runs wide, and a skid held for a couple of seconds washes
out. Run off the dirt for more than a moment, hit a tree or a rock, land
sideways or flat, and you crash: the rider is thrown, the run's combo is
gone, and you start again from just before the last landmark you passed.

Air time and tricks score, and a clean landing builds a combo. The finish
page stamps a medal against par (gold under 90% of par, silver under par,
bronze under 115%) and marks every crash and every jump on a redrawn route.
Your best time for each bundled trail is kept in the browser.

## How it works

- **Reading the sketch.** The browser turns a portrait photo to landscape and
  draws a faint numbered grid over it, then posts it to `/api/interpret`. The
  model returns the route in ride order, the start and finish, and each
  landmark with the spot on the trail it refers to and where its word is
  written.
- **Validating.** `shared/course.js` cleans and checks the course. A route
  that crosses itself, is too short, or cannot be told apart from a second
  route is refused with a sentence about what to fix, and the last playable
  course is kept.
- **Editing.** `/api/edit` takes the current course and the rider's words and
  returns small operations: slide a landmark, widen or tighten a turn, redraw
  a stretch, add, remove or rename. The game applies them, so anything the
  rider did not name stays exactly where it was.
- **Building the trail.** `src/world/terrain.js` turns the course into a
  heightfield with the trail cut into it, plus the creek, bridge, jumps, drops,
  trees and rocks. The ride physics live in `src/world/ride.js`, and
  `src/world/autopilot.js` is a simple test rider that follows the line.
- **Drawing it.** Three.js renders the page, the watercolour hills, the
  hatching and the ink outlines. `src/world/stage.js` holds the shaders and
  `src/world/ink.js` is the pass that inks the silhouettes and lays the paper
  over the frame. `src/world/audio.js` makes the tyre, wind and landing noise
  with WebAudio; there are no sound files.

## Checking it

```sh
npm test           # course model and edit operations
npm run verify     # the whole flow in a real browser
```

`npm run verify` needs a browser: run `npx playwright install chromium` once.
With an API key it pushes two sketches the app was not built around through
live interpretation, refuses an ambiguous one, applies the scripted edit and
rides the result. Without a key it checks the bundled trails, the controls,
the error paths and the phone layout. Screenshots are written to
`test/artifacts/`.

The check drives the ride with the test rider, which you can also switch on
in the browser console with `__sketchToTrail.setAutopilot(true)`. One check
turns it off and makes sure a run with no input never reaches the finish.

## The sketches

`npm run sketches` redraws the bundled trails in `public/maps/` and the
fixtures in `test/fixtures/`. The picture is drawn from the same path samples
that go into the course JSON beside it, so the sketch and the ride cannot
drift apart.

## Credits

The handwriting is Kalam and Reenie Beanie, both under the SIL Open Font
License; the licence texts are in `public/fonts/`. All other artwork,
including the sketches, is generated by the code in this repository.
