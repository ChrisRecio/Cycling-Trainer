# Cycling Trainer

A single-player Windows game for riding real courses on a smart trainer. The road follows each course's real path and elevation, the trainer gets harder and easier with the hills, and everything stays on your PC.

![Racing on the Ironman Lake Placid course, with power, heart rate, gradient, the course map and the hills ahead on the screen](docs/images/ride.jpg)

- **Courses:** four Ironman courses (Kona, Lake Placid, Mont-Tremblant and Coeur d'Alene), sixteen shorter routes and famous climbs, connected roads around Lake Placid and Mont-Tremblant where you choose the way at every junction, plus any GPX route you import or route you draw on a map.
- **Hardware:** ANT+ through a USB stick, or Bluetooth. Built for the Garmin Tacx Flux 2 and a standard heart rate monitor.
- **On the road:** climb and sprint segments with a leaderboard of your own efforts, your own past rides as ghosts, races and seasons against simulated rivals, and pace partners who hold the W/kg you choose.
- **The view:** the real hills, lakes, woods and open ground around every bundled course, with trees, grass, houses, road signs, riders and light drawn in detail. Pick the weather and the season, and choose your bike, jersey, helmet and rider in Settings. There is also a lighter option for slower PCs.
- **Workouts:** a library with warm-ups, intervals and cool-downs, a builder for your own, two FTP tests, and training plans built back from your race date that adapt when you miss rides. The trainer holds the target power.
- **Race preparation:** a pacing plan for your FTP, race-day wind and heat, and a rehearsal that reminds you to eat and drink.
- **Afterwards:** a summary with charts and segment times, and a replay you can film clips from.
- **Your data:** every ride is saved as a FIT file in `Documents\Cycling Trainer`, and can be sent to Garmin Connect by itself.

**Contents:** [Install](#install) · [First ride](#first-ride) · [During a ride](#during-a-ride) · [Routes](#routes) · [Riding with others](#riding-with-others) · [Preparing for a race](#preparing-for-a-race) · [Workouts and FTP](#workouts-and-ftp) · [After a ride](#after-a-ride) · [Matching outdoor riding](#matching-outdoor-riding) · [Development](#development)

## Install

Download `Cycling-Trainer-Setup-….exe` from [Releases](../../releases) and run it. The installer is not code-signed, so Windows SmartScreen may warn you: choose **More info**, then **Run anyway**.

The app shows its version next to its name. It looks for a newer one when it starts, and never during a ride. When one is ready, choose **Restart to update**.

This repository is private, so the app needs a key to see its releases:

1. On GitHub, open [Fine-grained tokens](https://github.com/settings/personal-access-tokens/new).
2. Under **Repository access**, choose **Only select repositories** and pick this one.
3. Under **Permissions**, give **Contents** read-only access. Generate the token and copy it.
4. In the app, open **Settings**, paste it under **GitHub key** and choose **Save key**. It is stored encrypted on your PC.

## First ride

1. Plug in the ANT+ stick and close other cycling programs, because only one can use the stick at a time.
2. Choose **Set up your trainer…** at the bottom of the **Ride** page. The search over ANT+ starts by itself. Turn the pedals and put on the heart rate strap. Pick your devices from the list. They are remembered. A power meter or a cadence sensor can be added there too, and is then used instead of the trainer's own numbers. **Calibrate** runs a spin-down after you have ridden for ten minutes. If your trainer does not answer it, use the maker's app: the trainer keeps the result.
3. On the **Ride** page, check your weight, bike weight and FTP. Speed is only as accurate as these, so see [Matching outdoor riding](#matching-outdoor-riding).
4. Pick a course, then choose **Ride**. To ride [only a part of it](#riding-part-of-a-course), choose that first. The trainer may still be asleep: the ride loads and waits until you turn the pedals.

The next time, the **Ride** page gets you going with one press:

- **Ride it again** starts your last ride once more, with the same laps, part of the course, race and pacing plan. It shows when the page is set to something else.
- **Start workout** starts what the page suggests for today, on the course you have open, or on another one if that is too short.
- The routes you rode last are at the top of the list. Search the list by name or place and press Enter for the first match, or show only routes up to a certain time a lap.

Pace partners, the number of other riders, the pacing plan, the time of year and the start and finish sliders are under **More options**, which names the ones in use.

**Try without a trainer** lets you look around, with the arrow keys setting your power. The **Ride** page suggests what to do today, from your training plan or from how hard the last weeks were, and shows your best time for the whole route.

If the ANT+ stick is not found, check in Device Manager that it has a driver. The app works with both the libusb-win32 driver from Garmin and WinUSB.

## During a ride

The ride screen shows average speed and kilojoules as you go. Choose which numbers it shows under **Settings**.

| Key | What it does |
| --- | --- |
| `A` | On and off the aero bars, if your bike has them |
| `C` | Change the camera |
| `U` | Turn around |
| `L` | Hold the power you are riding at instead of following the hills. The up and down arrows change it by 5 W, and `L` again brings the hills back |
| `G` | Bring your pace group back to you |
| `P` | Save a photo without the numbers to `Pictures\Cycling Trainer` |
| `H` | Hide the numbers |
| `F` | Show the frame rate |
| `F11` | Fill the screen |
| `Esc` | Pause, like the **Pause** button |

On connected roads the left and right arrows choose the way. [Workouts](#workouts-and-ftp) have keys of their own.

The pause menu lists these keys again, and changes the sound and how strongly the trainer imitates the hills.

### Voice

A voice says what comes next, so you do not have to read the screen: workout steps, climbs and sprints, your place and the gaps in a race, the last kilometre, junctions, and when to eat and drink in a race rehearsal. It uses the voices installed with Windows, so it works without the internet. Choose the speaker, the loudness and what is spoken under **Settings**, or turn it down in the pause menu.

### Phone remote

Switch it on under **Settings**, press **Pair a phone** and scan the code. The phone then shows your numbers and has buttons to pause, change the watts or a workout, skip a step, change the camera and end the ride. It is off until you switch it on. It answers only phones you paired, on your own network, and the connection is not encrypted. Windows asks once whether Cycling Trainer may use the network: allow private networks.

### Turning around

Turning around works anywhere on a route. The hills, the trainer and the riders with you follow, and the ride ends at the start line if you go all the way back. A ride you turned around on does not count for whole-route times, and segments are only timed in their usual direction.

### After the finish

After the finish the ride goes on, so you can cool down: another lap of a loop, or back the way you came. Your time for the route is taken at the line. The ride ends and saves itself once you rest for a minute.

### If the app or the PC stops

A ride is written to disk every few seconds. If the app or the PC stops, the ride is saved at the next start and you can carry on where it was cut off. A workout carries on at the same step. An FTP test is saved, but has to be ridden again. The summary of an unfinished ride can start a new one from where you stopped.

## Routes

| Route | Where | Length | Climbing |
| --- | --- | --- | --- |
| Ironman World Championship | Kailua-Kona, Hawaii | 180.9 km | 1,372 m |
| Ironman Lake Placid | Lake Placid, New York | 2 × 91.3 km | 970 m a lap |
| Ironman Mont-Tremblant | Mont-Tremblant, Quebec | 2 × 89.0 km | 865 m a lap |
| Ironman Coeur d'Alene | Coeur d'Alene, Idaho | 2 × 89.6 km | 820 m a lap |
| Stanley Park Loop | Vancouver, British Columbia | 8.6 km | 89 m |
| Acadia Park Loop | Bar Harbor, Maine | 29.7 km | 424 m |
| Gatineau Park and Champlain Lookout | Gatineau, Quebec | 45.7 km | 697 m |
| Lookout Mountain | Golden, Colorado | 6.8 km | 386 m |
| Cypress Mountain | West Vancouver, British Columbia | 12.9 km | 692 m |
| Mount Diablo | Danville, California | 18.1 km | 1,011 m |
| Mount Washington Auto Road | Gorham, New Hampshire | 12.3 km | 1,418 m |
| Presque Isle Loop | Erie, Pennsylvania | 20.9 km | 14 m |
| Mirror Lake Loop | Lake Placid, New York | 4.4 km | 23 m |
| River Road Loop | Lake Placid, New York | 14.9 km | 111 m |
| Mercer Island Loop | Mercer Island, Washington | 21.2 km | 175 m |
| Wilmington and Jay Loop | Wilmington, New York | 22.3 km | 235 m |
| Tremblant Village Loop | Mont-Tremblant, Quebec | 26.0 km | 230 m |
| Chemin Duplessis, out and back | Mont-Tremblant, Quebec | 27.6 km | 345 m |
| Old La Honda Road | Woodside, California | 5.3 km | 401 m |
| Whiteface Mountain Climb | Wilmington, New York | 12.9 km | 1,083 m |

The list shows how long each lap takes at 70% of your FTP. Loops can be ridden for several laps; the climbs end at the top.

The Flux 2 is listed as simulating climbs up to 16%. Only the last ramps of Mount Washington and Mount Diablo are steeper, at about 17%.

### Connected roads

![A junction near Mont-Tremblant in autumn, with a card that shows the two ways on](docs/images/junction.jpg)

Two areas are at the top of the list:

- **Lake Placid Roads:** 237 km of road between Lake Placid, Wilmington, Jay, Keene and Au Sable Forks, with 43 junctions.
- **Mont-Tremblant Roads:** 277 km between the resort, Saint-Jovite, Saint-Faustin, Lac-Supérieur, Labelle, La Conception and Brébeuf, with 44 junctions.

Pick a town to start in and a road to set off along. There is no finish: ride for as long as you like.

Before each junction a card shows the ways on and the town each leads towards, with the distance and climbing to the next junction. Press the left and right arrow keys to choose, click a road, or use the phone remote. If you choose nothing you go straight on, and at the end of a dead-end road you turn around. The choice is final about 35 metres before the junction, or earlier when you ride fast. `U` turns you back anywhere except right beside a junction. The map in the corner shows the roads around you and the way ahead in yellow.

Climbs and sprints are timed in both directions, however you reach them, and have their own leaderboards. Simulated riders stay on their own road when you turn off; a pace group comes with you. Races, ghosts, laps and the pacing plan need a fixed route, so they are only on the other courses. Workouts can be ridden here.

### Riding part of a course

Under **Which part** on the Ride page, choose the last 5 to 50 km of a course or one of its climbs, which come with a short run-up. For any other stretch, drag across the profile, or move the **Start at** and **Finish at** sliders under **More options**. The part gets its own start and finish arches, distance, climbing and time estimate, and races and the pacing plan run to its finish. Past that finish the road goes on, so you can cool down.

Rides of the same part are ranked together. They never count as a time for the whole route, but climbs and sprints that you ride in full count as usual. You can race any past ride that passed your start point.

### Drawing a route

Press **Draw a route…** below the list of routes, click where you want to start and then click along the way. The line follows roads and paths unless you switch that off. **Close the loop** and **Same way back** bring you back to the start. The map, the place search and the roads come from OpenStreetMap services and the heights from the public Terrain Tiles, so those services see which places you look at. The heights are coarser than on the built-in routes: compared with the laser-measured heights of two of the Ironman courses, the climbing came out within about 8 percent, but single steep ramps can be off by several percent of grade.

## Riding with others

### Pace partners

Pace partners, under **More options** on the Ride page, ride at the W/kg you pick with your own weight and bike, so holding their watts keeps you together on every hill. The ride screen tells you when you are dropping off, and `G` brings the group back to you.

### Races

Choose a field under **Race simulated riders** on the Ride page: weaker than you, about as strong, or stronger, measured by your FTP per kilogram. Everyone starts together and rides by the same physics as you. They pace themselves for the distance, push on climbs, attack now and then, and sprint for the line in races under about two and a half hours. They do not wait for you. With drafting switched on in Settings they shelter behind each other and form groups; with it off everyone rides alone, as in an Ironman. Your place shows as you ride, and the summary lists every result.

### Rivals

The riders you race are always the same 36, each a climber, sprinter, time trialist, attacker or all-rounder with a fixed weight and talent, so the route decides who is dangerous. Riders you have met turn up more often. One you beat comes back 1 percent stronger, up to 3 percent after three times in a row, and attacks before the finish the next time. One who keeps beating you takes it a little easier. The **Races** page shows how often each of you finished ahead. This is read from your past rides, so deleting a race makes them forget it. Rides without a trainer do not count.

### Season

On the **Races** page, six races on different routes of about 20 or 45 minutes each, always against the same field. The standings add up everyone's time, and the first time you finish a race is the one that counts.

## Preparing for a race

### Pacing plan

On the Ride page, under **More options**, set **Pacing plan** to **Show target watts** and choose an effort. The plan asks for more on climbs and less downhill, which is faster than even power for the same strain, and predicts your time with the same physics as the ride. The ride screen shows the target, the next change, and how far ahead of or behind the plan you are. Afterwards the summary draws your power against the target and lists, stretch by stretch, where you went over or under.

### Race-day weather

With a pacing plan on, enter the wind and temperature a forecast gives for your race. The page then predicts your time in that weather. Heat also lowers the target watts, less so if you are used to it. The ride itself stays in still, mild air, and the trainer's watts are never changed, so the ride screen compares you with the time the same watts take there. The loss to heat comes from published time trials of about an hour, so for a race of many hours it is only a guide.

### Race rehearsal

Choose **Rehearse the race** to be reminded, on top of the plan, to eat every 20 minutes and drink every 15. Set how many grams of carbs and millilitres you want an hour, and the page says how much to have ready.

## Workouts and FTP

Open **Workouts**, choose one and a route to ride it on, then **Start workout**. Targets are fixed watts or a percentage of your FTP, and the watts follow when your FTP changes. Set your FTP on the same page. The workout's clock waits when you stop pedalling. The ride screen shows your average power for the current step: green within 5% of the target, orange below it and blue above.

While you ride one, the up and down arrows make the rest of it harder or easier in steps of 5%, `M` adds a minute to the current step and `N` skips the rest of it. `T` switches the trainer's hold off, so the road sets the load and you keep to the target yourself, and on again. The buttons under the workout do the same. FTP tests cannot be changed this way, because their result depends on the steps.

**Build a workout** puts together warm-ups, steady blocks, intervals, cool-downs and free riding. **Copy and edit** starts from a library workout.

The library has 41 workouts, from recovery spins to sprints. After a workout, the ride summary sets the power you rode in each step beside what it asked for. After any ride, the power curve shows the best power you held for each length of time against the six weeks before.

### Importing workouts

**Import workouts** reads `.zwo`, `.erg`, `.mrc` and `.fit` workout files, one or many at a time. On-screen messages and cadence targets in them are left out, and an FTP test inside one does not change your FTP. Watts in an `.erg` file become percentages when the file names the FTP they were written for. In a `.fit` workout, a power range becomes its middle and a step that ends with the lap button lasts 5 minutes; steps by distance or heart rate cannot be read.

### FTP tests

Two tests set your FTP for you:

- **20-minute FTP test:** 95% of your average power over 20 minutes at your own effort. The trainer stays on an even slope for it, and a break counts as time at zero watts.
- **Ramp FTP test:** 20 W more every minute from 100 W, until you stop or press `E`. FTP is 75% of your best minute.

An ordinary ride can also show that your FTP has gone up. The summary then offers the new number, and nothing changes unless you accept it.

Stopping a test early, or trying one without a trainer, leaves your FTP alone. The ride summary can undo the change.

### Training plans

Training plans put the library in order over four to eight weeks, with three rides a week. Choose your three days, and the plan page shows each week as a calendar. Drag a ride to another day, or use its arrows. If you miss some, **Carry on from today** lays out the rest again. After a hard day the **Ride** page suggests an easy ride and offers to move the plan's hard ride to tomorrow. A ride is ticked off when you finish its workout on the trainer, even if you skip the cool-down. Skipping more than a quarter of the workout leaves it open.

### Plan for a race

![A plan built back from a race date, with three rides a week](docs/images/plan.png)

**Plan for a race** builds a plan back from your race date, for a full- or half-distance triathlon or a road race. It starts with base weeks, adds strength and race effort, has an easy week with an FTP test every fourth week, and gets lighter before the race. It needs at least three weeks and covers at most the last thirty.

### Plans that adapt

Every plan with days can adapt. When you miss rides, fall short of the target in a third of the hard steps of a workout, or tire yourself far more than usual, the app says what it noticed and offers a changed plan. Nothing changes until you accept. A race plan never moves past its race: the most useful missed ride moves to a free day and the others are left out.

### Heart rate drift

Heart rate drift is a sign of long-course fitness: how much your heart rate rises at the same power from the first half of a steady ride to the second. Up to 5% means your endurance was good enough for that effort at that length, so for a long race, long rides at race effort say the most. The summary shows it after a ride with at least 50 minutes of steady riding, of which the first ten are the warm-up, and **Past rides** shows how it changes over six months. A ride that cannot tell says why: no heart rate monitor worn, too short, too many surges, a long stop, halves more than 5% apart in power, or an effort close to FTP. A warm room or too little drink raises it too, so compare rides like with like.

## After a ride

Every ride ends in a summary with calories, charts and segment times, and **Past rides** can reopen it. That page also adds up your weeks and shows your best power, your time in power zones and how your fitness is moving. You can set a weekly goal there in hours, distance or rides. Calories are estimated from the work at the pedals, about one per kilojoule.

### Replays and clips

**Watch replay** on the summary of any ride plays it back, filmed from beside the road, from above, from behind, from the side or through your own eyes, or cut together from all of these. Pause with `Space`, skip 10 seconds with the left and right arrows, change the camera with `C`, hide the controls with `H`, or go straight to a climb, your fastest moment or the finish. **Save clip** films the next 10 to 60 seconds as you are watching them and saves an MP4 video without sound in `Videos\Cycling Trainer`. It draws each picture in turn, so the clip is smooth even where the PC was not. In a race the riders you raced are there too. Other simulated riders and past rides you raced are not saved with a ride, so they are missing. Rides from before version 0.20 did not note their weather and time of year, so they use your weather setting and the season of the day you rode.

### Adding a ride to Garmin Connect

Open **Settings**, choose **Sign in to Garmin** and sign in on Garmin's own page, which opens in a separate Microsoft Edge window. Tick **Remember me** there, or Garmin will ask again sooner. From then on each ride is sent after it is saved. A ride that could not be sent waits, and is tried again when the app next starts or when you choose **Try Garmin again**. Older rides have a **Send to Garmin** button under **Past rides**. Try-outs without a trainer are never sent.

The app never sees your password. Edge keeps the session in a profile that only this app uses, encrypted as for any website, and **Sign out** deletes it. Without Edge, the app uses Chrome. Edge shows in the taskbar while a ride is being sent.

This is unofficial. Garmin gives individuals no way to upload from their own programs, so the app uses Garmin Connect's website, and a change there can break it. Your rides and FIT files are safe either way: open [connect.garmin.com](https://connect.garmin.com), choose **Import Data**, and drop in the FIT file. **Show FIT file** in the app opens its folder.

## Matching outdoor riding

The power on screen is the trainer's own reading, averaged over about three seconds and never scaled. Speed comes from that power, your total weight, the road's gradient, air drag, rolling resistance and the thinner air at altitude, with no wind. The trainer is sent the same values, so its resistance fits the speed you see. During a workout it holds the target power instead.

Set these under **Settings**:

- your weight dressed to ride, and your bike's weight with bottles and bags. They matter most on climbs.
- air drag (CdA): about 0.32 on the hoods, 0.25 on aero bars. It matters most on flat roads. If you know yours from a test, use it.
- rolling resistance (Crr): about 0.005 on ordinary asphalt.
- hill strength: keep it at 100%.

Drafting behind simulated riders is off unless you turn it on. Trainers read a little below pedal or crank power meters, because the chain takes some power first.

## Development

Needs Node.js 22 or newer.

```
npm ci
npm start            # build and open the app
npm test             # unit tests
npm run test:coverage  # unit tests, and how much of src/shared and src/main they run (at least 95% of the lines)
npm run lint         # looks for likely mistakes and circular imports
npm run test:app     # rides in the real app (run `npm run build` first)
npm run test:start   # the quick ways into a ride, in the real app
npm run test:recovery  # cuts rides off in the real app and checks that they survive
npm run test:garmin    # sends rides to a stand-in for Garmin Connect
npm run check          # everything above, the way it has to pass before a merge
npm run dist           # Windows installer, in release/ (on Windows)
npm run release        # Windows installer on Linux; with `-- --publish` also the GitHub release
```

| Folder | What it holds |
| --- | --- |
| `src/shared` | Course geometry, physics, segments, ghosts, simulated riders, workouts, FIT and sensor formats. No screens or hardware. |
| `src/main` | Desktop side: ANT+ stick, files, window. `ipc.ts` holds everything the screens can ask of it, with a check on each request; `src/shared/channels.ts` lists the names. |
| `src/renderer` | Screens, Bluetooth and the 3D world. `app.ts` starts it and holds what the pages share. |
| `src/renderer/pages` | One file for each page of the menu, and the summary after a ride. |
| `src/renderer/workouts` | The Workouts page: list, builder, plans and calendar. |
| `src/renderer/ride` | The ride screen: keys, panels, backups and what a paired phone sees. |
| `src/renderer/world` | The 3D world. `world.ts` puts together the ground, trees, riders, light and cameras, which each have their own file. |
| `tests` | Unit tests. `tests/screens` presses the buttons of the real pages in a pretend browser, and `tests/app` runs the whole app. |
| `src/renderer/public/world` | Riders, trees, surfaces and land heights, generated by `tools/graphics` and `tools/courses`. |
| `courses` | Bundled courses and connected roads, generated by `tools/courses`. |
| `docs/images` | The pictures in this README. They are not part of the installer. |

`tests/trainer.test.ts` runs the app's own sensor code against a simulated Flux 2 in `tests/sim`: connecting, the road's resistance, holding a power, calibration and dropouts, over ANT+ and both kinds of Bluetooth. It works byte by byte, from published protocol documents. Nobody publishes how fast the real brake reacts, how it calibrates or how strict it is, so those are guesses, listed at the top of `tests/sim/flux2.ts` and marked ASSUMED. Passing these tests does not replace a ride on the real trainer.

Work starts as a GitHub issue and is merged through a pull request once the checks pass. They run on our own machines, because GitHub's free minutes for a private repository run out quickly:

1. Raise `version` in `package.json` and `package-lock.json` to the next free number.
2. Run `npm run check` on Linux (needs `xvfb`), then on a Windows PC in a fresh clone. There it also builds the installer and tests the packaged app, in a temporary folder and without installing it. Note both results on the pull request.
3. Merge, then publish. Installed apps find the new version from there. Either:
   - On the Windows PC, use the installer the check just built, if the tested commit has the same files as `main`: `gh release create v<version> release/Cycling-Trainer-Setup-<version>.exe release/latest.yml --target <commit on main> --title "Cycling Trainer v<version>" --generate-notes --latest`.
   - On Linux, check out `main` and run `npm run release -- --publish`. This needs a GitHub sign-in that may create releases, which Claude's cloud machines do not have.

The same steps exist as a GitHub workflow, **Build and test**, which only runs when it is started by hand. It also tries an update from one installed version to the next.

### How the courses were made

The routes are listed in `tools/courses/routes.py`, and each script takes route ids to work on just those. `tools/courses` rebuilds them: `pip install -r requirements.txt`, then `python fetch_roads.py`, `python build_courses.py`, `python fetch_lakes.py` and `python fetch_terrain.py`. Building the courses drops their lakes, so always fetch the lakes again afterwards. The Ironman courses follow the published turn lists along OpenStreetMap roads (through Overture Maps), the shorter routes the roads they are named after. `build_roads.py` builds the connected roads, listed in `tools/courses/roads.py`, from the same sources; run it before `fetch_lakes.py`, and only with the id of a new area, because released areas must keep their roads. Saved rides keep the ids of the roads they took, so never rename, move or remove a road once it is released. Heights are read every 15 metres from lidar-based government elevation models. Part of Cypress Mountain has no lidar, so a smoothed 30-metre model fills it in. A route's `bridges` setting keeps the road level over water, where the models show the ground below. Rebuilding a released course can move its segments, which would orphan the times riders have set on them. The Ironman courses are not Ironman's own GPX files, and a race may change its course from year to year. The land heights, lakes, woods and bare ground around the courses are real, the last two from ESA's 10-metre satellite map. Single trees, houses, fences and power lines are invented, and so are the hills around an imported or drawn route.

### How the graphics were made

`tools/graphics` turns openly licensed models and photos into the files the ride draws. Each script says at its top which npm package it reads.

- **Riders:** `build_riders.py` poses [MakeHuman](http://www.makehumancommunity.org) bodies (CC0) on the bike and dresses them. `riderMotion.ts` in `src/renderer/world` moves them: hips, back, shoulders and head follow each pedal stroke, the elbows give, the chest breathes, and riders look around, lean into bends, coast with level pedals and get out of the saddle now and then on slopes over 4.5% or above 600 watts. The movements are made up from your speed, cadence, power and the road, so standing up on screen does not mean you did.
- **Sounds:** made while you ride by `src/renderer/ui/sound.ts`, from noise and clicks. There are no recordings, so nothing to license. Settings has a loudness for each kind.
- **Voice:** `src/shared/cues.ts` decides what to say and when, and `src/renderer/ui/voice.ts` says it with Windows' own voices. A new kind of cue needs a line in `CUES`, which gives it a checkbox in Settings, and a call to `voice.say`.
- **Seasons:** each ride takes place in the season it is outside, or in the one picked under Time of year. `season.ts` in `src/renderer/world` says what a season does to each kind of country: maples turn red in the Adirondacks, winter is green by the Pacific and white above about 560 metres, and nothing changes on the lava of Kona. Rain falls as snow where snow lies. Only small lakes freeze.
- **Landmarks:** `tools/courses/landmarks.py` reads skylines, ski runs, lifts and some building outlines from Overture Maps into `landmarks.json`, and `landmarks.ts` draws them and the hand-built ones (the Lake Placid ski jumps, Whiteface Castle, Lions Gate Bridge and others) at their real places. Sizes follow published figures where there are any; details such as the carvings on the totem poles, the heights of the masts above Golden and the place of its white M on the mountain are approximate. Trees are thinned in a few spots so that riders can see them.
- **Weather:** five kinds of light, defined in `src/renderer/world/sky.ts` and chosen before each ride. They change only what you see and hear.
- **Bikes:** drawn by `src/renderer/world/bike.ts` and the folder `bike` beside it. Their shapes follow well-known bikes, without brand names or logos on them, and they change nothing about your speed, and neither do the aero bars. This project is not affiliated with any bike maker.
- **Trees:** `build_trees.mjs` grows them with [EZ-Tree](https://github.com/dgreenheck/ez-tree) by Dan Greenheck (MIT).
- **Surfaces and sky:** `build_textures.py` uses the pictures that come with EZ-Tree (bark from texturecan.com and Poly Haven) and a rock surface from the aframe-enviropacks package (MIT). It computes the asphalt, clouds, road wear, ripples and how matt each surface is. There are three skies: scattered clouds, low sun and overcast.
- **Keeping up:** `pace.ts` watches how long the graphics card takes for a frame (`gpuClock.ts`). When that stays above 11 ms it lowers edge smoothing, shadow detail, grass and then sharpness step by step, and brings them back when there is room. Cards that can't be timed go by the frame rate. Each ride keeps its frame rate and the card's load, shown in its summary and under Settings. To see where the card's time goes, run `npm run build` and `node tests/app/measure.mjs` on a PC with a real graphics card.
- **Starting quickly:** `loadWorld` in `loading.ts` asks the graphics driver for all shaders at once (`warm.ts`) and builds the land while the driver makes them. Pictures are unpacked on other threads (`unpack` in `assets.ts`). A material that is first added during a ride makes its frame wait for its shader. The list of rides is kept in `ride-list.json`, which is only a copy and can be deleted. `node tests/app/loading.mjs` times all of it after `npm run build`.
- **Light and air:** `sunlight.ts` softens shadows with distance and shades the land under passing clouds, `post.ts` adds contact shadows, sunbeams and the colour grade, `mirror.ts` draws the reflections in lakes, and `particles.ts` the pollen, falling leaves and wheel spray. The colour grade of each weather is in `sky.ts`. The lighter graphics option in Settings leaves out all of these but the grade.
- **Speed:** only trees and grass in view are drawn (`eyeline.ts`), and distant riders and bikes get lighter shapes (`simplify.ts`). The shadows of things that stand still are drawn once and kept for a few metres, so each frame only adds those of the riders (`shade.ts`): put anything new that moves and throws a shadow on the `MOVING` layer. Leaves are drawn twice, first unseen and then lit only where nothing hides them (`forest.ts`).

Licence notices are in `src/renderer/public/world/LICENSES.txt`.

Course road, lake and landmark data © OpenStreetMap contributors, Overture Maps Foundation, under the [ODbL](https://opendatacommons.org/licenses/odbl/). Elevation: USGS 3DEP, and HRDEM and MRDEM from Natural Resources Canada under the Open Government Licence – Canada. Woods and bare ground: © ESA WorldCover project 2021, contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This project is not affiliated with Ironman, Garmin or Tacx.
