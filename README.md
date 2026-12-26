# Dart shot tracker

Film your darts hitting a paper target, and get a shot plot with accuracy numbers. Everything runs in your browser. No footage leaves your computer.

![Shot plot page: 15 numbered shots on a photo of the paper, with 50% and 95% circles, and tables of group statistics and shot positions](docs/images/shot-plot.jpg)

*Footage by [Flygonial](https://github.com/Flygonial).*

## Why I made this

I wanted a quick way to test how different Nerf accuracy devices perform, with numbers to be able to quantitatively compare. Making a shot plot usually means marking every hit by hand in a video editor, then measuring the result in another program which is more work than I wanted to do repeatedly.

This app does the whole job in one place:

- **Finds the hits for you.** It goes through the footage and marks where each dart landed. You check the shots in slow motion and fix any that are off.
- **Gives you numbers to compare.** You get the group size, average distance from center, standard deviation radius, and 50% and 95% CEP.
- **Needs no other software.** There is no video editing. Save the plot as a picture, or the shots as a table.

To compare devices, film one clip for each. Keep the blaster, darts, distance and number of shots the same, then compare the numbers. More shots per clip make the comparison more reliable.

## Start it

### Online

Open **<https://davidpyo.github.io/dart-auto-shot-plotter/>**. There is nothing to install. The page is only the app: it runs locally in your browser and does not upload your footage, your shots or any other data.

### On your own computer

You need Node.js or Python, only to serve the files to your browser.

    node serve.mjs                  # then open http://localhost:8080

or

    python3 -m http.server 8080     # then open http://localhost:8080

Use Node.js if you can. With Python, the browser may keep using old files after an update until you clear its cache.

There is nothing to install or build. Opening `index.html` directly does not work, because browsers block modules on `file://`.

Use a current version of Chrome, Edge, Safari or Firefox. If your browser cannot decode iPhone HEVC clips, the app converts them on your computer first. A 14 second 1080p60 clip took about a minute.

## Use it

1. **Clip.** Choose the video.
2. **Mark paper.** (Or print a target with markers and let the app find it, see [below](#printed-markers-beta).) Drag the four handles to the corners and set the real size. Add more papers if you have several. Sheets taped together count as one.
3. **Trim clip.** Play the clip and drag the two markers to the first and last shot. Or press **Suggest start and end** for a quick scan that sets them for you. Only that part is searched, which saves time. Then press **Find shots**.
4. **Review shots.** Each shot loops in slow motion with its marker. Click the right spot to move the marker. This also sets the frame you are on as the hit. Drag the picture to pan. To look for missed shots, press **Play clip**: each marker appears as its shot lands, so a hit without one was missed. Pause on it and click where it landed.
   Keys: Space plays and pauses, the arrows step a frame, Enter accepts, Delete removes, Ctrl+Z undoes a moved, added or removed marker.
5. **Shot plot.** See the group size, average distance from center, standard deviation radius, and 50% and 95% CEP. Tick a shot as an outlier to recalculate without it. Save the picture (PNG) or the table (CSV).

The review step, with the dart just after it hit and the marker where it landed:

![Review page: close-up of the paper with a marker, a strip of frames around the hit, a timeline and a list of shots](docs/images/review-shots.jpg)

Your work on each clip is saved in the browser and comes back when you open the same file again. To keep it safe or move it to another computer, press **Save project file** on the Clip page or the plot page. **Start over** on the Clip page clears the saved work.

## Printed markers (beta)

A target with a black and white marker in each corner lets the app find the paper and its size by itself, more exactly than by hand.

1. On the Clip page, choose a paper size and press **Save PDF**. There are letter and A4 targets, as one sheet or four taped together.
2. Print at 100% (actual size) and measure the check line on the print.
3. Tape four sheets edge to edge, without overlap. Fix the target flat, and keep tape off the markers.
4. In **Mark paper**, choose **With printed markers**. Enter the length of the check line if it differs.

The app needs to see at least three of the four markers. This has been tested with simulated prints in real footage, not yet with real ones, so check that the outline fits the paper.

## Filming

- Film at a slight angle, as close to straight on as you safely can. Keep the camera still, with the whole paper in view.
- Fix the paper to a flat surface, in bright, even light.
- Use the highest frame rate your camera has, 60 fps or more. At 30 fps some darts hit and leave between two frames.
- Slow motion from Samsung and other Android phones is saved as a 30 fps video that plays slowly. The app reads the real frame rate from the file and corrects the timing, without converting anything. Use the original file, because editing or sending it through a chat app can remove that information.
- The page also works on phones. Choose the clip with a file app such as Files or My Files, because the photo picker may pass on a converted copy. A computer is faster for long clips.
- Trim the clip as needed, or set the start and end in the app.
- Use footage with no marks drawn on it. Moving or drawn-in marks look like darts.

## Build your own

[docs/BUILD.md](docs/BUILD.md) covers setup, filming, how the code works, testing, and putting your own copy online with GitHub Pages.

## How detection works

The search has two passes. A quick look at small frames finds the moments when something moves at the paper, and only those moments are searched in full detail. `src/detector.js` compares each frame with the median of nine earlier ones. It ignores changes that a paper shifting by up to 2 pixels would explain. What is left is the dart. The hit is the tip of the dart in the last frame before it bounces back. If the clip is fast enough to show the dart flying in, the hit is worked out between frames, as the point where the path in and the path of the bounce meet. A dart seen only beside the paper is reported with a guessed position and flagged.

Limits: two darts within 0.1 seconds count as one, and a hit that no frame shows cannot be found.

## Tests

    npm test
    node tools/backtest.mjs your-clip.mp4 tools/clips/protean.json   # needs ffmpeg

The backtest compares detection with hand marks. It can read blue dots already drawn into a clip, and hides them from the detector. To add a clip, copy a file in `tools/clips` and change the corners (top left, top right, bottom right, bottom left, in video pixels).

## Credits

The footage in the screenshots is by [Flygonial](https://github.com/Flygonial). It belongs to them and is not covered by this project's license.

The choice of group statistics follows [FlyPlot](https://github.com/Flygonial/nerf-flyplot) by Flygonial. The code here was written separately.

## License

Copyright (C) 2026 davidpyo. This program is free software under the [GNU General Public License](LICENSE.txt), version 3 or later. It comes with no warranty.

## Included libraries

- mp4box.js 2.6.0 (BSD-3-Clause) reads MP4 and MOV files.
- ffmpeg.wasm wrapper (MIT) and core 0.13.0 (GPL-2.0-or-later) convert clips the browser cannot decode.

If you publish the app, you must also offer the source code of the ffmpeg core. The deploy workflow does this for you. Details are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) and [docs/BUILD.md](docs/BUILD.md#7-licenses).
