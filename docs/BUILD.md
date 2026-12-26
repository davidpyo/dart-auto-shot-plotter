# Build your own dart shot tracker

This guide takes you from an empty folder to a working shot tracker, on your own computer or online. It also explains how the code works, so you can change it.

You film foam darts hitting a paper target. The app finds each hit, lets you check it in slow motion, and draws a picture of where every shot landed. It runs entirely in the browser, and your footage never leaves your computer.

1. [Run it on your computer](#1-run-it-on-your-computer)
2. [Set up the target and camera](#2-set-up-the-target-and-camera)
3. [Make a shot plot](#3-make-a-shot-plot)
4. [How the code works](#4-how-the-code-works)
5. [Test and tune detection](#5-test-and-tune-detection)
6. [Put it online](#6-put-it-online)
7. [Licenses](#7-licenses)
8. [Troubleshooting](#8-troubleshooting)

## 1. Run it on your computer

You need:

- [Git](https://git-scm.com), or the "Download ZIP" button on GitHub
- [Node.js](https://nodejs.org), current LTS version. Python 3 also works if you only want to run the app.
- A current version of Chrome, Edge, Firefox or Safari

```
git clone https://github.com/davidpyo/dart-auto-shot-plotter.git
cd dart-auto-shot-plotter
node serve.mjs
```

Open <http://localhost:8080>. There is nothing to install or compile: the libraries are already in `vendor/`, and the browser runs the source files as they are. After a change to the code, reload the page.

- **Other port:** set `PORT` first. PowerShell: `$env:PORT=9000; node serve.mjs`. Mac or Linux: `PORT=9000 node serve.mjs`.
- **Python instead of Node:** `python -m http.server 8080` (on some systems, `python3`). It does not tell the browser to check for newer files, so after you change or update the code, parts of the old version can keep running. If something does not work as described, clear the browser's cached files or use `serve.mjs`, which prevents this.
- **Opening `index.html` by double-clicking does not work.** Browsers block JavaScript modules on `file://` pages.
- **Opening it from another device** needs HTTPS, because browsers only offer the video decoder on `localhost` and secure pages. Use the online version from [section 6](#6-put-it-online) for that.

## 2. Set up the target and camera

Good footage matters more than any setting in the app.

**Target**

- Use plain white paper with visible corners. The app uses the four corners to undo the camera angle.
- For a larger target, tape sheets together and treat them as one. Four letter sheets, 2 by 2, make 17 by 22 in.
- Fix the paper to a flat surface, such as a wall or a board. The app allows for a paper that shifts by a pixel or two, not for one that flaps.
- Measure the target. Every distance in the result depends on the size you enter.

**Camera**

- Put it on a tripod or a solid surface. It must not move during the clip.
- Film at a slight angle: out of the line of fire and of rebounding darts, but as close to straight on as you safely can. Keep the whole paper in view, with some space around it. The app also looks for darts just beside the paper.
- Film at the highest frame rate your camera has, and at least 60 fps. At 30 fps, some darts hit and bounce away between two frames. The detector has been tested with clips from 30 to 240 fps.
- Samsung and other Android phones save slow motion as a 30 fps video that plays slowly. The app reads the real frame rate from the file and corrects the timing. Use the original file: an editor or a chat app can remove that information, and the app then takes the clip for 30 fps, which causes false and double shots.
- Use bright, even light. It also keeps fast darts sharper.

**While filming**

- Leave a second of still footage before the first shot.
- Leave at least half a second between shots. Two hits within 0.1 seconds count as one.
- Trim the clip to the shooting afterwards, or set the start and end in the app. Keep the original frame rate when you export.
- Do not draw marks or add overlays to the clip. They look like darts.

MP4 and MOV files work directly. That includes iPhone HEVC clips if the browser can decode them. The app converts anything else on your computer first, which is slow for long clips.

## 3. Make a shot plot

1. **Clip.** Choose the video or drop it on the page.
2. **Mark paper.** Drag the four handles onto the corners of the paper and enter its real size. A magnifier helps you aim, and the arrow keys nudge the last handle. Add another paper if you shot at several. Drag **Move through clip** to find a frame where the corners are clear. With a printed target, choose **With printed markers** instead (beta, see below).
3. **Trim clip.** Play the clip or drag along the bar, then drag the two markers to the first and last shot, or press **Start here** and **End here**. **Suggest start and end** does this for you: it looks from both ends of the clip towards the middle, stops at the first dart on each side, and sets the markers one second outside them. A person or hand close to the paper can look like a dart, so cut that away by hand if it happens. Check that it did not miss one. Leave about half a second before the first shot, so that the app knows what the empty paper looks like. Only this part is searched, and the search takes about as much less time as you cut away. Then press **Find shots**.
4. **Review shots.** Each shot loops in slow motion with its marker. Accept it, or go to the frame of the hit and click the right spot. Drag the picture to pan, or drag the marker to move it. Remove false hits. To look for missed ones, press **Play clip**. It plays the part you searched, and each marker appears as its shot lands. If a dart hits without one, pause, go back to the frame of the hit, and click where it landed. You can also click an empty part of the timeline. Look closely at shots marked "Check this one", which may not be shots at all. **Undo** takes back markers that were moved, added or removed.
5. **Shot plot.** Read the group statistics, described below. Tick a shot as an outlier to leave it out, and everything is recalculated. Pick a style and save the picture (PNG) or the table (CSV).

| Statistic | Meaning | Calculation |
| --- | --- | --- |
| Width, height | Size of the group | Largest minus smallest position |
| Widest gap | Also called extreme spread | Largest distance between any two shots |
| Average distance from center | Also called mean radius | Mean distance to the group center |
| Standard deviation radius | Typical scatter in one direction | √((σx² + σy²) / 2), with sample standard deviations |
| 50% CEP | Circle that holds half the shots | Median distance to the group center |
| 95% CEP | Circle expected to hold 95% of shots | 2.448 × standard deviation radius |

The last three need at least three shots. The 95% CEP assumes a round, normal spread. A group that is much wider than it is high, or one with few shots, makes it less reliable. All of them use every shot on the paper that is not ticked as an outlier. Outliers stay on the plot as hollow markers, the picture says how many were left out, and the CSV marks them. Leave a shot out only for a reason, such as a damaged dart or a slip of the hand. Removing shots just because they landed far away makes a blaster look better than it is. Darts that miss the paper are not counted, so a target that is too small makes a blaster look better than it is.

| Key in review | Action |
| --- | --- |
| Space | Play or pause |
| Left, right arrow | Step one frame |
| Enter | Accept and go to the next shot |
| Delete or Backspace | Remove the shot |
| Ctrl+Z | Undo the last marker that was moved, added or removed |

The app saves your work for each clip in the browser (`localStorage`), under the file's name and size. It does not save the video. Clearing the browser's site data deletes this work.

To keep it, press **Save project file** on the Clip page or the plot page. This saves the paper corners, shots, search range and settings as a JSON file, without the video. To carry on, press **Open a project file** and then choose the clip, or drop both on the page together. The app recognizes the clip by its size, so you can rename it.

**Start over** on the Clip page deletes the saved work on the open clip. It cannot be undone, so save a project file first if you may want it back.

## 4. How the code works

The app is plain HTML, CSS and JavaScript modules, with no framework and no build tool.

```
video file
  -> video.js            reads the file and decodes numbered frames
  -> analyze.js          quick scan first, then full detail where something moved
  -> analysis-worker.js  decodes frames and runs detector.js, in up to four workers at once
  -> review-view.js      you correct the shots
  -> geometry.js         turns video pixels into inches or centimeters
  -> plot.js             draws the picture and writes the CSV
```

| File | Job |
| --- | --- |
| `index.html`, `style.css` | The page: all five steps, shown one at a time |
| `serve.mjs` | Small local web server, reachable only from your computer |
| `src/app.js` | Shared state, moving between steps, saving and restoring |
| `src/project.js` | Writes, checks and reads project files |
| `src/video.js` | Frame-exact video access, and conversion of unsupported clips |
| `src/paper-view.js` | Step 2: corner handles, paper size, marker mode |
| `src/markers.js` | Printed markers: layouts, finding them in a frame, working out the paper |
| `src/template.js` | Writes the printable targets as PDF |
| `src/trim-view.js` | Step 3: playback, start and end of the search |
| `src/frame-preview.js` | Plays the clip and follows the slider, for steps 2, 3 and 4 |
| `src/touch.js` | Pinch to zoom, magnifier, and what differs on phones |
| `src/analyze.js`, `src/analysis-worker.js` | Feed frames to the detector |
| `src/detector.js` | Finds the hits |
| `src/review-view.js` | Step 4: slow-motion loop, panning, markers, timeline, playing the clip |
| `src/geometry.js` | Perspective math and group statistics |
| `src/plot-view.js`, `src/plot.js` | Step 5: options, drawing, export |
| `test/` | Automatic tests |
| `tools/` | Backtest, site build, and source code download for the ffmpeg core |
| `vendor/` | Included libraries |

### Reading video

A normal `<video>` element cannot reliably show "frame 217", and marking hits depends on exact frames. So `video.js` reads the file's index with mp4box.js and decodes frames with the browser's WebCodecs decoder, each stamped with its number. To reach a frame, it starts at the key frame before it. It also applies the rotation stored by phones, and leaves out frames that were trimmed on an iPhone but are still in the file.

Android phones save slow motion with stretched times and note the camera's rate in the header as `com.android.capture.fps`. If that rate is clearly higher than the file's own, `video.js` divides all times by the difference. No frame is changed, so this takes no time and loses no quality.

If the browser cannot decode the clip, ffmpeg.wasm makes an H.264 copy in memory. The app loads that 35 MB library only when it is needed.

### Two passes

Looking at every frame in full detail is slow, and most frames show an empty paper. So `analyze.js` searches twice:

1. **Quick scan.** Look at up to 80 frames per second, scaled down to 220 pixels, with a slightly higher sensitivity. This only finds the moments when something moves.
2. **Full detail.** Search every frame at full size, from 0.25 seconds before each such moment to 0.2 seconds after it. The hit is worked out from these frames.

**Suggest start and end** needs only the first and the last dart. It searches pieces of 1.5 seconds from both ends, at 60 frames per second, and stops as soon as each side has a sighting that is clearly a dart: small, and much stronger than the noise. The middle of the clip is never decoded.

Up to four workers share the clip. Each one decodes its own part and goes on decoding while its detector works. Two things about graphics cards matter here. Drawing a decoded frame takes longer than decoding it, so the scan leaves frames out. And fetching a picture back takes about as long for a small one as for a large one, so 16 frames are drawn side by side on one sheet and fetched together.

On the 240 fps sample clip in Chrome, a search of 46 seconds of footage took 22 seconds, and finding both ends of the 80 second clip took 9. Firefox is slower, because it decodes on the processor.

### Finding hits

Foam darts bounce off and often leave no mark, so the detector looks for the dart itself. For each frame, `detector.js` does the following:

1. **Smooth.** Average each pixel with its neighbors to reduce noise.
2. **Model the background.** Take the median of up to nine earlier frames, at most 90 per second, so that a dart in slow motion does not become background. Differences in overall brightness are evened out, because room lights flicker in slow motion.
3. **Compare.** A pixel has changed only if its value lies outside the range found within 2 pixels of it in the background. This hides edges that merely shift when the paper sways.
4. **Group.** Join changed pixels into blobs, drop tiny ones and those that do not stand out from the noise of the picture, and reconnect pieces of a dart that tape or a crease has split.

After the last frame, it turns the blobs into shots:

5. **Leave out shadows.** If the darts have one solid color, gray changes are shadows and are removed. With darts of several colors this step is skipped, because parts of the dart would go too.
6. **Split into events.** Blobs less than 0.1 seconds apart belong to the same shot. Anything seen for less than 0.0085 seconds is dropped.
7. **Find the shooter's side.** Darts bounce back the way they came, so the average direction of the bounces points to the shooter. At high frame rates the dart is also seen flying in. That part is much faster and points the other way, so it is counted in reverse. You can also set the side by hand.
8. **Find the hit.** Follow the tip of the dart until it stops moving away from the shooter. That frame and position are the hit. If most shots show the dart flying in, the hit usually falls between two frames, so it is worked out: the dart flies in along one line and bounces off along another, both at a known speed, and it touched the paper at the moment when the two lines meet. If they do not meet, the position from the last flying frame is used.
9. **Drop flickers.** Changes far weaker than the typical dart in the clip are left out.
10. **Check beside the paper.** A dart seen only next to the paper gets a guessed position and low confidence, so review flags it.

### Printed markers (beta)

The targets carry one square marker per corner, like the ArUco and AprilTag markers used in robotics. Each has a black border and a 4 by 4 code. This kind was chosen because one marker gives four exact points, its code tells which corner of which template it is, and it can still be read at about 4 pixels per cell. A QR code needs much finer detail, and plain dots or crosses cannot be told apart. The codes are our own, so ArUco and AprilTag software does not read them.

`findMarkers()` looks for dark areas with four sides, moves each side onto the sharpest change from black to white, and reads the code. The Mark paper step does this on five frames and takes the middle value of each corner. `solvePapers()` fits one homography through all marker corners, up to 16 points instead of the four clicked by hand, and projects the paper's corners from it. If one of four markers does not fit the others, it is left out. The page shows how well the markers fit the template. A bad fit means a bent sheet, sheets taped with a gap, or a wrong check line.

Lens distortion is not corrected. It matters if the paper fills most of a wide-angle picture, so film such targets from farther away or with a narrower lens setting.

In simulated prints painted into the 120 fps test clip, at 11 pixels per inch and with tape across two markers, the paper corners were within 0.15 pixels, or about 0.01 in. On the first real print, filmed at 240 fps, all four markers were read in every frame tried, and they fit the template within about 0.01 in.

### Phones

The same page serves phones. `style.css` has rules for narrow screens and for fingers, and `touch.js` holds the rest:

- One finger moves a handle, a marker or a zoomed picture. Anywhere else on a picture it scrolls the page. Two fingers zoom, and undo what the first finger had begun.
- Phones use two workers instead of four and keep fewer frames in memory, because they have less memory and run fewer decoders at once.
- The screen stays on during a search, where the browser allows it. A search can still stop if you switch to another app.

To try this without a phone, open the developer tools of Chrome and turn on the device toolbar. A phone cannot open the local server, which only accepts connections from your own computer. Use the published page instead.

### Undoing the camera angle

The four corners define a homography, the math that maps one flat view onto another. `paperHomography()` maps video pixels to paper units, measured right and down from the top left corner. The same math straightens the photo in the plot.

This is exact only for points on the paper. A dart has thickness and sticks out toward the camera, which is one reason the automatic position can be off.

## 5. Test and tune detection

### Automatic tests

```
npm test
```

These use small artificial scenes and need no footage or extra installs.

### Backtest against real footage

The backtest compares the detector with marks made by hand. It needs [ffmpeg](https://ffmpeg.org/download.html) and `ffprobe` on your PATH.

```
node tools/backtest.mjs your-clip.mp4 tools/clips/your-clip.json
```

The sample footage is not in the repository. These are the results for the five sample clips:

| Clip | Shots found | False shots | Median distance from hand mark |
| --- | --- | --- | --- |
| `protean` (30 fps) | 15 of 15 | 0 | 0.7 in |
| `strix-comparison-part-1` (30 fps) | 13 of 15 | 0 | 0.8 in |
| `strix-followup` (60 fps) | 15 of 15 | 0 | 1.1 in |
| `strix-gopro-120fps` (120 fps) | 15 of 15 | 0 | 2.6 in (see below) |
| `samsung-240fps` (240 fps) | 15 of 15 | 0 | see below |

The marks for the 120 fps clip were read from a picture of the finished plot, which does not say which mark belongs to which shot, so its distance is not a measure of accuracy. On average those marks lie about 2.5 in back toward the shooter, where the dart is still in the air. In the footage, the detected positions match the place where the dart turns around.

The marks for the 240 fps clip are the detected positions, checked by eye against the frames, with one corrected by hand. They show whether a change makes things worse, not how accurate the detector is.

A few shots were 3 to 9 in off, so do not skip the review step. The settings were developed with these clips, so expect other footage to do somewhat worse.

To add your own clip, create a file like this in `tools/clips`:

```json
{
  "corners": [[351, 473], [688, 511], [674, 992], [355, 1004]],
  "size": [17, 22],
  "unit": "in",
  "shots": [{ "frame": 117, "x": 539.6, "y": 621.7 }]
}
```

- `corners`: top left, top right, bottom right, bottom left, in video pixels.
- `shots`: the hits you marked by hand. The app's CSV export gives you `frame`, `video_x_px` and `video_y_px`.
- `"dots": true` instead of `shots`: reads blue dots already drawn into the clip.
- `from`, `to` (optional): first and last frame to use.
- `speed` (optional): how many times slower the file plays than it was filmed, such as `8` for 240 fps saved as 30.
- `options` (optional): detector settings to try, such as `{ "sensitivity": 1.5 }`.

### Settings

Try **Sensitivity** and **Darts enter the picture from** in the app first. The rest is at the top of `src/detector.js`:

| Name | Default | Effect |
| --- | --- | --- |
| `sensitivity` | 1 | Higher finds fainter darts, and more false ones |
| `wobble` | 2 | Pixels the paper may shift. Raise it if a swaying paper causes false shots |
| `minGap` | 0.1 | Seconds of quiet between two shots. Lower it for rapid fire |
| `approach` | `auto` | Side the darts come from |
| `HISTORY` | 9 | Frames in the background model |
| `LOW`, `HIGH` | 9, 24 | Change needed to belong to a dart, and to count as one |
| `NOISE_LOW`, `NOISE_HIGH` | 2.5, 8 | The same limits as multiples of the picture noise, used in noisy clips |
| `COLORED`, `ONE_COLOR` | 0.75, 0.8 | How clearly the darts must have one color before shadows are left out |
| `BORDER` | 0.3 | Width of the watched area beside the paper, as a share of its size |

Change one value at a time, and run the backtest on every clip you have. A change that helps one clip can harm another.

## 6. Put it online

The site is a folder of static files. `.github/workflows/deploy.yml` tests it and publishes it on GitHub Pages at no cost for public repositories. "Online" means only the app itself: visitors' footage still stays on their computers.

### First time

1. Fork the repository, or push your copy to a new GitHub repository with a `main` branch.
2. In the repository, open **Settings > Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. If you forked, open the **Actions** tab and enable workflows.
4. Push to `main`, or open **Actions > Test and deploy > Run workflow**.

The address is `https://<your-name>.github.io/<repository>/`. It is also shown on the finished run. No tokens or secrets are needed.

### What the workflow does

| Job | Runs on | Job |
| --- | --- | --- |
| `test` | Every push to `main` and pull request | `npm test` |
| `build` | Same | Copies the site's files to `_site` |
| `core-source` | `main` only | Publishes the ffmpeg core's source code as a release, once. See [Licenses](#7-licenses) |
| `deploy` | `main` only, after the other three succeed | Publishes `_site` |

If a test fails, the site that is already online stays as it is. To undo a bad release, revert the commit and push.

### Other hosts

Run `bash tools/build-site.sh` (Git Bash on Windows) and upload the `_site` folder to any static host that uses HTTPS. The host must serve `.js` files as JavaScript and accept a 35 MB file. You then have to offer the ffmpeg core's source yourself, as described next.

## 7. Licenses

This is a summary, not legal advice.

| Part | License | What you must do when you publish the app |
| --- | --- | --- |
| The app itself | GPL 3.0 or later | Keep the notices, share your changed version under the GPL, and offer its source code |
| mp4box.js 2.6.0 | BSD 3-Clause | Keep its copyright notice and license |
| ffmpeg.wasm wrapper 0.13.0 | MIT | Keep its copyright notice and license |
| ffmpeg.wasm core 0.13.0 | GPL 2.0 or later | Include the GPL text, keep all notices, and offer the exact source code |
| Libraries inside the core, such as x264 and LAME | GPL, LGPL, BSD and similar | Keep their notices. The core's source must include theirs |

The repository already handles this:

- The license texts are in `vendor/`, and are published with the site.
- [`THIRD-PARTY-NOTICES.txt`](../THIRD-PARTY-NOTICES.txt) lists every part. The app links to it at the bottom of each page.
- `tools/core-source.sh` collects the source of the core and its libraries, at the exact versions used. The workflow attaches it to a release named `ffmpeg-core-0.13.0-source` before it deploys. In a fork, the published notices point to the fork's own repository and release.
- [`LICENSE.txt`](../LICENSE.txt) holds the license of the app itself. If you change the app, keep the original copyright line, add your own, and note that you changed it. Keep your fork public, or offer its source another way.

**Keep** that release, the notices and the link for as long as your copy is online.

Using the app on your own computer without passing it on brings none of these duties. The GitHub Actions and Node.js used for testing are not part of the site.

**Video patents** are separate from copyright licenses. H.264 and HEVC are covered by patents in some countries. If you plan to sell the app or build it into a product, get advice on this.

**Do not want the ffmpeg part?** The app itself stays under the GPL, but you no longer need the source release. Delete `vendor/ffmpeg`, remove `convertToH264` from `src/video.js` and its use in `src/app.js`, and remove the `core-source` job, its entry in `needs`, and sections 1 and 2 of the notices. Clips that the browser cannot decode will then not open.

### Updating the libraries

- **mp4box.js:** run `npm pack mp4box@<version>` and unpack it. Copy `mp4box.all.mjs` and the files it imports from `dist`, rename them to `.js`, and update the import lines.
- **ffmpeg.wasm:** always update both parts together. Copy `dist/esm/ffmpeg-core.js` and `.wasm` from `@ffmpeg/core`, and the `.js` files in `dist/esm` from `@ffmpeg/ffmpeg`. Then copy the new commits from the `Dockerfile` at that version's tag into `tools/core-source.sh`, including the Emscripten version. Update the version in `THIRD-PARTY-NOTICES.txt` and in `SOURCE_RELEASE` in the workflow, and check `LICENSES-core-libraries.txt` for added or removed libraries.

Afterwards, run the tests, open one clip the browser can decode and one it cannot, and check the notices.

## 8. Troubleshooting

| Problem | Try this |
| --- | --- |
| Blank page or no response to buttons | Open the app through `http://localhost:8080`, not as a file |
| "This browser has no WebCodecs support" | Update the browser. On another device, use the HTTPS address |
| Opening a clip takes minutes | The browser cannot decode it and is converting it. Try another browser, trim the clip, or set the iPhone to **Settings > Camera > Formats > Most Compatible** |
| Shots are missed | Raise the sensitivity, check the corners, and film at 60 fps or more |
| False shots | Lower the sensitivity, fix the paper more firmly, and limit the search to the part with shots |
| Markers sit at the wrong end of the dart | Set the side the darts enter from by hand |
| Distances look wrong | Check the paper size, the unit, and that each handle is on the right corner |
| Pages deploy fails with "Not Found" | Set **Settings > Pages > Source** to **GitHub Actions**, then run the workflow again |
| The `core-source` job fails | One of the source servers may be down. Run the failed job again |
