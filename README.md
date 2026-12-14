# Catopia — A Living Island Paradise

Catopia is a single-player, browser-based 3D island you create once and then simply watch. You pick an island style and a seed, choose the founding cats, and from then on the cats live on their own: they hunt, fish, drink, nap, wash, play, nuzzle their friends, pair up, raise kittens, grow old and pass away peacefully. The island keeps living while the tab is closed and tells you what happened when you come back.

There is nothing to win, nothing to manage and no way to control a cat. It is a place to look at.

![Overview of a tropical island with the in-world controls](docs/images/overview.jpg)

| Founding cats | Cat profile and family tree |
| --- | --- |
| ![Island creation](docs/images/create.jpg) | ![Roster and profile](docs/images/profile.jpg) |
| **Cinematic camera** | **Aurora over the Northern Escape** |
| ![Cinematic shot of a cat at play](docs/images/cinematic.jpg) | ![Night sky with aurora](docs/images/aurora.jpg) |

## Run it

Requirements: **Node.js 20.19+ or 22.12+** and a browser with WebGL 2 (current Chrome, Edge, Firefox or Safari).

On an Apple Silicon Mac, run npm from a native terminal. Under Rosetta (for example in the integrated terminal of the Intel build of VS Code), Node runs as x64 and TypeScript, Vite and Vitest look for Intel binaries that `npm install` did not fetch; `uname -m` should print `arm64`. Prefixing a command with `arch -arm64` also works.

```bash
npm install
npm run dev        # start the dev server, then open the printed URL
```

To play from a phone or TV on the same Wi-Fi, run `npm run serve`: it builds the game and serves the build on port 5173 for the whole network; open the `Network:` URL it prints. The game works over plain HTTP from a LAN address; nothing in it needs a secure page. (`npm run dev -- --host` does the same with the live-reloading dev server, without offline caching.)

**Install it as an app.** The page is a progressive web app: on an iPhone open it in Safari, tap Share, then *Add to Home Screen*; on Android or desktop Chrome use the browser's *Install* prompt. The installed app opens full screen with its own icon, and because the production build ships a service worker that caches every file it needs (about 1.7 MB), it keeps working when the Mac is off or the phone is away from the Wi-Fi. Islands are stored in the browser's own database under that address, so keep the Mac's address stable; a home-screen app on iOS is also exempt from Safari's seven-day storage purge.

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run build` | Type-check, then build a static site into `dist/` |
| `npm run preview` | Serve the built site locally |
| `npm test` | Run the headless simulation tests |
| `npm run typecheck` | Type-check without building |

The build is fully static. It needs no server, account or network access; any static host works.

## What you can do

**Create an island.** Four presets, each with its own terrain, plants, light and weather, each shown on its card as a rendered example island:

| Preset | Character |
| --- | --- |
| Sunset Cat Cove (Tropical Paradise) | Crescent beach, palms, lagoon, waterfall, coral sunsets |
| Wildflower Coast | Rolling meadows, oak copses, sea cliffs, breezy weather |
| Sakura Island | Cherry groves shedding petals on the breeze, still ponds and streams, misty mornings |
| Northern Escape | Pine woods, a rocky crag, distant mountains, aurora at night |

Weather passes over every island: the wind gusts, and grass, rain, blossom and water lean and breathe with it; when rain comes it brings wind, the swell rises, the crests offshore break into whitecaps and the rain dimples the ponds. The same preset and seed always grow the same island. You also choose the number of founders (2–10), the island's population capacity (12–50), and each founder's name, sex, coat, pattern, white markings, fur length, eye colour and age.

**Watch.** Five camera modes:

| Mode | Key | Controls |
| --- | --- | --- |
| Overview | `1` | Drag to orbit, scroll to zoom, right-drag to pan. Touch: pinch to zoom, two fingers to pan |
| Explore | `2` | `W A S D` to move, drag to look, `Q`/`E` down/up, `Shift` to hurry. Touch: a stick under the left thumb moves (push it to the edge to hurry), ▲ ▼ buttons under the right go up and down, drag elsewhere to look |
| Follow | `3` | Follows the selected cat; drag to look around, scroll or pinch to zoom |
| Cat-eye | `4` | The island from the selected cat's height |
| Cinematic | `5` | An automatic director alternating scenic views and cats doing something interesting |

Hover over a cat to see its name. In Follow and Cinematic the selected cat keeps its name above it; the Overview and Explore stay clear of labels so nothing sits in the view. Click any cat to select it and open its profile: personality, age, current activity, needs, relationships, favourite places, memories and family tree. The controls fade away when the pointer rests.

On a phone the volume slider and frame-rate switch are left out of the bar (the look switch stays), which scrolls sideways if it does not fit. Leave an island with the Islands button at the left of the bar (tap the screen if the bar has faded); an installed app is closed like any other, with the phone's home gesture.

Other keys: `Space` pause/resume, `C` cat list, `M` mute, `F` fullscreen (the island fills the screen with no browser bars; `F` or `Esc` returns), `Esc` close a panel or return to the overview.

**Cat life.** Cats walk, run, stalk and pounce, sit and watch the view, fish, eat and drink, groom after meals and naps, and sleep on their side, curled in a crescent or sphinx-fashion with the head on their paws. They stretch when they wake, shake themselves off when they reach shelter in the rain, and nuzzle their friends. The poses, how they were drawn from real cat behaviour and how they were checked are in [docs/CAT_MOTION.md](docs/CAT_MOTION.md).

**Family life.** Cats form friendships and pairs on their own. A day before her kittens are due, a mother settles into a sheltered spot; the kittens are born there, asleep against her, and she stays with them for their first two days. A notice announces each birth; click it to go and watch the mother and her litter. Births listed in the return summary can be clicked the same way, and Cinematic mode favours a mother with newborn kittens.

**Let time pass.** By default one real hour is one island day. Pace buttons speed that up 6×, 60× or 360×. A cat lives 12–18 island years. When you return after time away, the island has moved on at the default pace and a short, dismissible summary lists the births, farewells and newcomers you missed.

**Keep several islands.** Every island is saved automatically in this browser (IndexedDB) and listed on the home screen. Clearing the site's data deletes them; nothing is uploaded anywhere.

## Settings in the control bar

- **Pause / pace**: pause, or run at 1×, 6×, 60×, 360× the default pace.
- **Volume / mute**: all sound is generated in the browser (surf, wind, rain, birds, night insects, waterfall, purrs and meows) and starts after your first click. The meows are real cats' calls, transcribed from recordings and replayed in each cat's own pitch and tempo: a cat nearby calls now and then (softly when stretching or cuddling), kittens with kitten calls, and about six in ten cats purr when you come close while they sleep or cuddle.
- **30 / 60 fps**: 30 FPS is the default to save energy; 60 FPS is optional. Resolution adapts automatically if frames run slow.
- **Poly / Soft**: the look of the island. *Poly* is the hand-cut low-poly style: flat facets, one colour each. *Soft* draws the same island with rounded, smoothly shaded forms: ground that blends inside a meadow and meets rock or sand along a crisp wandering line, rounded tree crowns and boulders, and cats with round eyes and soft fur: stripes and patches are painted hair by hair onto the smooth coat, the outline frays into single hairs and catches the light, and the nearest cats get a rounder mesh. The island costs the same in either look; the few cats closest to the camera cost a little more in Soft. The choice is remembered on this device.

## What Catopia deliberately does not do

No player control of cats, no building, no photo mode, no replay, no accounts, no multiplayer and no backend. A Gaussian-splat environment was considered and is not implemented; the island is rendered entirely with meshes and shaders.

## Project layout

```
src/sim/       Pure TypeScript simulation: island generator, navigation, behaviour, genetics, ecology
src/worker/    Web Worker that owns a running world, plus its message protocol
src/storage/   IndexedDB persistence
src/state/     Main-thread state: UI store, live snapshots, session control
src/render/    React Three Fiber scene: sky, ocean, terrain, plants, cats, cameras
src/audio/     Procedural WebAudio soundscape
src/ui/        Home, creation, in-world controls, cat profile
tests/         Headless simulation tests
docs/          Technical report, cat-motion report and screenshots
```

For how it works and where each behaviour lives in the source, see the [technical report](docs/TECHNICAL_REPORT.md).

## Development shortcuts

These URL parameters skip the menus while working on visuals or behaviour:

| URL | Effect |
| --- | --- |
| `?preview=sakura&seed=abc&hour=6.5&cats=6` | Show an island without starting a world |
| `?play=tropical&seed=abc&speed=60&cam=cinematic` | Create a throwaway world and jump straight in |

Optional extras for `preview`: `weather=rain|cloudy|clear|aurora|rainbow`, `focus=1` (frame the cats), `select=<n>`, `anim=<ids>` (pose the cats), `yaw`, `pitch`, `dist`, `tx`, `tz`, `ui=0` (hide panels). Adding `debug=1` to any URL exposes the running state as `window.__catopia`.

## License

Apache License 2.0; see [LICENSE](LICENSE).
