# GLB2 LED Playground

Publish **simulator.html** on a static web server. For local testing, run
`python3 -m http.server 8000 --bind 127.0.0.1` in this directory and open
[the simulator](http://127.0.0.1:8000/simulator.html). Only the HTML file needs to be
published. Keep the hardware sketches private because they contain Wi-Fi settings.

CodeMirror 5.65.16 loads from cdnjs for syntax highlighting. A plain text editor
works without it. Presets and simulation run in the browser. No controller,
API, account, or build step is required.

## Try your first effect

1. Select Discoball. Adjust the color, then reduce Fade to make longer trails.
2. Replace `randomIndex()` with `frame % count`. The sparks now follow the strip.
3. Choose **Save as…** and name your preset. **Save** updates a personal preset.
4. **Export** downloads the current code and settings. Back up your work before
   clearing browser data or moving to a different browser or host.

Strobe and Rencontre include flashes. Selecting a library item starts playback.
Imported JSON opens stopped for review. Only run or save code you trust.
The worker protects the UI against ordinary endless loops. It is not a security
sandbox. JavaScript can access worker APIs including network requests.
Host the page on an isolated static origin without sensitive services.
If using a content security policy, the runner needs blob workers and dynamic
JavaScript compilation, and the page uses inline scripts and styles.

## What runs each step

Write the body of a synchronous JavaScript function. The playground calls it in
strict mode for each step, publishes the LED array, then schedules the next call.
No setup function, loop around the whole script, or display command is needed.

```js
const speed = slider("Delay (ms)", 30, 1, 255);
const reverse = toggle("Reverse", false);
const style = select("Style", ["Rainbow", "Solid"]);
const color = colorPicker("Solid color", "#44ccff");

fade(40);
const pos = state.pos ?? 0;
leds[pos] = style === "Rainbow" ? hsv(frame * 4, 100, 100) : color;
state.pos = wrap(pos + (reverse ? -1 : 1));
delay(speed);
```

- `count` is the strip length (1–1,000, initially 240). The first LED is
  top left on the default strip. Each row reverses direction. Resizing the
  window changes the folding without changing addresses.
- `leds` is a persistent array of six-digit hex strings. Assign to indices
  0 through `count - 1`. Don't resize the array. All LEDs start at BLACK.
- `frame` starts at 0 and increases once per completed step. `time` starts at
  0 and accumulates the requested delays in milliseconds. Use `state` (initially
  `{}`) for other persistent data. Local variables start fresh each step.
- `delay(ms)` sets the duration of this step. It returns immediately. The last
  call wins, with a default of 1000/60 ms. Use separate steps for separate
  visible states. Timers, processing and display refresh limit real playback speed.
- **Pause** preserves the current step and **Run** resumes. **Off** stops and
  clears. **Restart** or Ctrl/Cmd+Enter starts from zero. Changing the count
  resets playback state and continues only if running. Edits during playback
  or pause restart after 400 ms. When off, press Run to try edits.
- A step taking over 1.5 seconds triggers the watchdog. Fix the code and restart.
  Avoid asynchronous work and browser-specific APIs for portability.

## Console

Use `print("Step", frame, "First LED", leds[0]);` anywhere in your code.
Each call prints one line, with spaces between values. Arrays and objects
are captured when printed. Each muted loop marker starts a new frame.
Pause to read, or scroll up to stop following new output. Clear removes
the history without restarting the effect. Restarting clears the console.

The console keeps 500 entries and displays up to 100 calls per step and
4,096 characters per call. Output arrives when the step finishes or throws.
Omit these debugging calls when translating to firmware.

## Controls

Declare controls unconditionally at the top of the snippet, once per step.
Each declaration returns its current value. The unique, case-sensitive label
identifies the control across edits. Changing a label creates a fresh setting.

| Function | Value |
| --- | --- |
| `slider(label, initial, min, max, step = 1)` | Number between inclusive bounds. Use a positive step and an aligned initial value. |
| `colorPicker(label, "#ff0000")` | Hex RGB string |
| `toggle(label, false)` | Boolean |
| `select(label, ["Left", "Right"])` | String, initially the first option |

Adjustments apply on the next step without clearing the strip. Compatible values
survive edits. **Defaults** uses the initial values in code. **Reset code** reloads
the selected preset's saved source and settings. Built-ins always save as copies.

## Drawing helpers

| Expression | Result |
| --- | --- |
| `fill(color)`, `clear()` | Set every LED to the color or black |
| `fade(amount)` | Multiply each channel by (255 − amount) / 255 and round down. Use 0 for no fade and 255 to clear. |
| `rgb(r, g, b)` | Round and clamp channels to 0–255 and return a hex string |
| `hsv(h, s, v)` | Hue wraps at 360 degrees. Saturation and brightness use 0–100 percent. |
| `random(min, max)` | Random integer from min inclusive to max exclusive for integer bounds |
| `randomIndex()` | Equivalent to `random(0, count)` |
| `wrap(i)` | Wrap an integer to a valid index, including negative values |

Named colors follow controller.py. BLACK, RED, GREEN, BLUE, CYAN, PURPLE and
WHITE use full channels. YELLOW is #ff7f00, ORANGE is #ff2500 and PINK is #ff3232.

## Sharing and translation

Local storage key `glb2.presets.v1` contains an array of personal presets with
name, code and values. Export wraps one preset with a version field. For example,

```json
{
  "version": 1,
  "name": "Blue wash",
  "code": "const color = colorPicker(\"Color\", \"#ff0000\");\nfill(color);",
  "values": { "Color": "#0088ff" }
}
```

Use the declarations for types, ranges and defaults. Use exported values for
the chosen settings. The strip length is a preview setting. Map `count` to
NUM_LEDS on hardware. Preserve step order, integer index rounding, persistent
state and delay after display. The JS runtime uses floating-point numbers and
standard HSV. FastLED rounding, brightness and physical timing can differ.

| Preset | Source | Simulation choices |
| --- | --- | --- |
| Full color / Blackout | f / b | Fill the buffer with the chosen color or black. |
| Discoball | A | Fade and spark at any valid index, including the last. |
| Tension | B | Start full for 100 ms. Drop random LEDs between refreshes. |
| Double twister | C | Use a valid last index and integer half-speed motion. |
| Column rotate | E | Paint every seventh LED and a moving highlight. Merge the two scan orders and keep writes in range. |
| Rencontre | r | Advance from both ends, flash white, then clear. Expose movement and flash times separately from the original packed bytes. |
| Strobe | Python strobe | Alternate visible color and blackout continuously, with adjustable durations. |

The initial red matches the firmware. Timing and fade choices draw on the
recorded sequences and development sketch. Each effect owns its color control.
The simulator does not replay group commands, emulate networking, generate C++,
or include the unfinished split effect or unused dimmer.
