# birdframe

Listen to the birds outside your window, identify them with
[BirdNET](https://github.com/birdnet-team/birdnet), and turn each day's birdlife
into a stylised AI painting — posted to a shared
[Inky Frame](https://github.com/ddrayne/inky-frame) e-ink display and kept as
your own growing bird census.

It runs quietly in the background on a Mac (a menu-bar app plus a local web
dashboard) or on a Raspberry Pi (just the dashboard, which is made for your
phone), with a continuous *audio → BirdNET → SQLite → gpt-image → frame*
pipeline. Analysis runs in memory. Birdframe saves a short local recording
for each species and day to let you listen back. The Inky frame
is optional, and the journal can be published as a public website.

<p align="center">
  <img src="docs/screenshots/artwork.png" alt="A day's birds painted as an Edinburgh scene" width="440">
</p>

<p align="center"><em>A day at the window, painted: blackbird, heron, song thrush,
gull, curlew, greenfinch and dunnock over the Edinburgh skyline.</em></p>

### The dashboard

Use the magnifying glass or **⌘K** (**Ctrl+K** on Windows or Linux) to
find birds, dates and pages. The sun and moon switch between day and night.
The dashboard follows your system appearance until you choose a theme in
that browser. On phones, **More** opens the complete navigation.

- **Explore** opens on the 3D year wheel with up to 366 dates. The
  landscape, species clock and heatmap cover up to eight weeks. Old
  **Today** bookmarks open the wheel too.
- **Live** shows today's detections, species and recordings. In **Daily
  pulse**, pick a species and drag along the graph, tap a quarter or use
  the arrow keys. **Explore** opens the leading voice for that quarter.
  A single call's confidence can differ from the full day's evidence.
- **Journal** reopens any listening day with its artwork, 15-minute
  soundscape, species-aware hourly rhythm, recordings, discoveries, and full
  roll call.
- **Seasons** tells the longer story: a short written account of the season
  so far; who arrived, who went quiet and who passed through, with a
  week-by-week chart of every species; a “season clock” of every listening
  day against sunrise and sunset, showing the chorus following the light;
  who wakes first at dawn and what calls after dark; voices grown louder or
  quieter lately; notable and doubtful visitors; records; the growing life
  list; and a dated chronicle.
- **Species** is the life list. Every species has a permanent dossier with
  day-by-day history, time-of-day pattern, confidence profile, recordings,
  co-occurring soundscapes, raw matches, and artwork appearances.
- **Patterns** reveals the long view: volume, richness, unusual voices,
  day-by-hour heatmaps, and a searchable “soundscape score” showing when each
  species is active through the 24-hour day.
- **Pictures** is a visual studio in three rooms: **Editions** preserves each
  artwork with its exact prompt and the reason its style was chosen;
  **Reimagine a day** can return to any listening date and reveal its acoustic
  fingerprint before painting another interpretation; and the **Style
  library** holds 21 editable, historically grounded and data-native
  directions. Load earlier editions to extend the search beyond the newest
  hundred prints. Filters apply to the editions loaded so far.
- **Settings** opens on system health. Choose a category to make changes.
  The save bar lists pending fields across categories. Saving applies only
  those fields. Publishing, backups and unblocking are separate actions.

Select a bird portrait to see the full reference photograph, author, source
and licence. These portraits come from the Mac or Pi's existing local
Wikimedia cache. Initials appear when there is no credited photo. Recording
playback starts on request. Use the player to pause, seek or replay a clip.

### Explore a day

Choose **Live → Listen back**, or open a date in **Journal**. The
listening view pairs each edition with the detections for that date. Choose
a bird and tap its clock or move the slider. The longest bar marks its busiest
quarter-hour. Gold around the dial shows daylight. Playback uses the best
available recording for that bird on that date, with its own timestamp.
A painting's brief names the intended subjects. The model may draw them
differently.

### Explore the chorus in 3D

Open **Explore → Year wheel**. Dates run clockwise,
with midnight at the inner edge and the end of the day at the rim. Each
ridge represents one date. The gold and lilac lines trace local sunrise
and sunset. Drag the wheel to rotate it. Click a ridge or use the arrow
keys to change date and time. Follow the selected interval to its journal.
Switch to **Landscape** or **Heatmap** to inspect the same quarter against
neighbouring dates. For older selections, **Latest dates** returns to the
present. The year wheel retains the selected species and interval.

The discoveries above the wheel are calculated from this recorder's
archive. **How we know** gives the method for each. For example, the Wren
comparison finds the first pair of consecutive quarters containing at
least two detections each, searching the entire local date. It compares
the median absolute deviation of these starts by the clock and relative
to sunrise. Choose **Align sunrise** to see the difference. Date gaps and
incomplete days can change the observed start. The comparison around a
clock change excludes the transition day. The archive can skip or combine
an hour on that day.

Explore **Month by month** for a dated heatmap and a look back at the
same quarter of the previous 28 days. **This hour** selects the recorder's
local quarter. At Edinburgh, links to the Scottish Ornithologists’ Club
and other field guides give regional context. A recording alone cannot
establish an arrival, departure or migration route.

**Compare voices** puts two species on the same time and month axes.
Each daily profile uses the species' own detections as its denominator.
Monthly presence uses dates with measured listening or qualifying
detections. A shared quarter only means that both species registered in
the same 15 minutes. The strongest shared quarter maximises the smaller
of the two counts, then their sum. The searchable **Species index**
shows the number of dates with matches in each month, the peak time and
the share of detections in complete quarters before civil dawn or after
civil dusk. Select a month cell for the strongest interval for that bird.

In **Landscape**, each row is one date, newest
in front. Each sample spans 15 minutes of local time. Height and colour
use a square-root scale for detections or species count. Only confirmed
and probable voices contribute. Drag to rotate, pinch to zoom or use the
camera buttons. Select a peak for its original counts, leading voices,
recording and listening journal. Arrow keys change the date and quarter.
Shift and arrow keys rotate the landscape. **Play days** steps through
daily peaks. Copy the URL to return to the selection within the rolling
period. The original dawn chart remains under **How to read this**.

Compare 7, 14, 28 or 56 days by local time or align each day to the nearest
quarter-hour at sunrise or sunset. Solar views show up to six hours on
either side within that date. The day list totals the visible hours. The
header totals cover all hours and species. The heatmap exposes hidden peaks
and works without WebGL. Older dates have unknown listening time. Coverage
measures the union of successfully analysed audio intervals, including
quiet ones. A gap or zero alone cannot establish silence.

In **Species clock** each sphere sits at its species’ busiest quarter-hour
summed across dates. Distance from the centre measures dates heard. Height
uses the logarithm of one plus total detections. Select a sphere to open
the strongest individual quarter, which can fall at another time. The
inspector also finds the busiest pair of adjacent quarters across dates.

Play a saved window recording, then choose **3D spectrum** in the player.
The browser computes a spectrogram locally, up to 8 kHz. Height and colour
show signal level relative to the strongest sound in the selected frequency
range. Other species and background sounds can contribute. Tap to seek,
rotate the spectrum or switch to **Top view** for the flat spectrogram.
The 3D views load the bundled Three.js r180 modules on demand.

### Painting and delivery

New configurations use `gpt-image-2.5-sunburst` at high quality. Settings
lets you select a provider, model and quality. Existing explicit choices
are preserved. Narration uses `narration_model` in config.toml and falls back
to a local sentence. The default is `gpt-5.6-luna`.

Morning editions feature one subject. Later editions use up to three, drawn
from the evidence available by render time. The archive keeps the full eligible
species list and the brief separately. A scheduled slot is reserved before
work begins. A restart leaves an interrupted slot handled because the provider
may already have processed it. A quota rejection pauses automatic submissions
to that provider for up to six hours. Explicit manual generations and style
examples may incur separate charges. Settings shows the latest render attempt.

The frame can accept a job before it has refreshed. With a compatible frame
server, Birdframe checks the job for a bounded period without resending it.
The Pictures view distinguishes acceptance, completion and simulation. A
completed job records a past event. Other clients can change the panel later.

## What it does

- **Listens continuously** and identifies birds, filtered to species plausible
  at your location and season (BirdNET's geo model).
- **Judges its own confidence.** Every detection is weighed on three axes —
  how clearly it was heard, how likely it is here, and how often — into a
  **confirmed / probable / tentative** tier with plain-language reasons.
  Doubtful detections are shown but cordoned off, and kept out of the artwork.
- **Records a clip** of the best detection per species per day. New clips
  include one second of context on each available side of a timed detection.
  If the detector provides no usable segment, the clip covers the whole chunk.
  Pausing closes the microphone and discards pending audio. The app leaves
  system mute controls alone.
- **Paints the day.** On schedule or on demand, it composes a picture
  with OpenAI or Gemini. A responsive art director matches
  the day's timing, richness, weather, balance, and first arrivals to one of 21
  fully editable visual traditions; rotation and a pinned house style remain
  available. Detection volume controls rhythm and density, never a fictional
  count of individual birds.
- **Builds a census.** A life list with first-heard dates, an all-time daily
  rhythm chart, totals, and CSV export.
- **Reads the seasons.** Arrivals, departures, passage birds and silent
  spells are judged by how unlikely each silence would be by chance (a bird
  has “gone quiet”, never certainly “left”), dawn and dusk are timed against
  the sun at your location, and only well-supported species tell the story.
- **Tells the story.** A short LLM-written line about each day's birdsong.
- **Stays out of your way, tells you when it matters** — menu bar status, a
  health panel, and macOS notifications for a new life-list bird, a lost mic, or
  a frame it can't reach.
- **Repairs its own audio pipeline.** It distinguishes a genuinely quiet window
  from a stale or flat USB feed, reopens the microphone after disconnects and
  CoreAudio faults, and asks launchd for a clean process when BirdNET itself
  stops making progress.

The dashboard is installable as a PWA and reachable from your phone on the same
network.

**Requirements:** macOS (Apple Silicon or Intel) and [Homebrew](https://brew.sh),
or a Raspberry Pi 4/5 with 64-bit Raspberry Pi OS ([below](#on-a-raspberry-pi)).
Python 3.12 is fetched automatically by `uv` — you don't need it pre-installed.

## Install (one line)

```sh
git clone https://github.com/ddrayne/birdframe && cd birdframe
./install.sh
```

The installer sets up `uv` + `libsndfile`, syncs dependencies, offers to store
your OpenAI key, runs a setup check, installs the background service, and creates
a **Birdframe.app** in `~/Applications`. Grant microphone access when macOS asks.

Then open the dashboard at **http://localhost:8355** — or, on your phone on the
same network, the LAN URL printed at startup. Double-clicking **Birdframe.app**
(Spotlight → "Birdframe") ensures it's running and opens the dashboard.

Set your **location** and everything else in the dashboard's **Settings** tab.
Without an OpenAI key birdframe still runs and posts a tidy text poster instead
of a painting; the key lives in the macOS Keychain (or the `OPENAI_API_KEY`
environment variable).

### Manual setup

```sh
brew install uv libsndfile
uv sync --extra dev
uv run birdframe set-key      # optional; store the OpenAI key
uv run birdframe doctor       # check location, key, mic, frame
uv run birdframe              # run in the foreground
```

## Running as a service

birdframe manages its own macOS LaunchAgent — no `launchctl` needed:

```sh
uv run birdframe install      # start at login and keep running (restarts on crash)
uv run birdframe status       # is it installed / running?
uv run birdframe restart      # after changing restart-required settings
uv run birdframe stop         # / start
uv run birdframe logs         # follow the log
uv run birdframe uninstall    # remove the service (data & settings untouched)
uv run birdframe make-app     # (re)create ~/Applications/Birdframe.app
```

Logs: `~/Library/Logs/birdframe.log`. Data (SQLite, images, clips):
`~/.local/share/birdframe/`. Settings: `~/.config/birdframe/config.toml`.

The service is designed for unattended, continuous operation. There are three
recovery layers: the audio watchdog reconnects an unhealthy stream with bounded
backoff and clears a USB input's hidden CoreAudio mute; the process watchdog
exits on a stalled detector so the LaunchAgent can
start a clean model session; and a quiet-hours daily refresh bounds slow native
library or CoreAudio resource creep. **Settings → System health** reports the
changing signal level, last completed audio chunk, and automatic reconnects.
Detection count is not used as an audio health signal—a silent garden is valid
as long as fresh, changing samples continue to arrive.

## On a Raspberry Pi

birdframe also runs headless on Linux, which makes a Raspberry Pi with a USB
microphone a good permanent listener. The same code runs on both; the Pi
simply has no menu bar, so you use the dashboard from your phone.

You need a **Raspberry Pi 5 or 4 (2 GB or more)** running 64-bit Raspberry Pi
OS (Lite is fine) and a USB microphone. Then, on the Pi:

```sh
git clone https://github.com/ddrayne/birdframe && cd birdframe
./install.sh
```

The installer adds PortAudio and a caption font with apt, installs `uv` (which
fetches Python 3.12 for birdframe, whatever the system Python is), syncs the
dependencies, offers to store your OpenAI key, runs `birdframe doctor`, and
installs a **systemd user service** that starts at boot and restarts if it ever
stops. Then open **http://&lt;your-pi&gt;.local:8355** on your phone and add it
to your home screen.

What's different from a Mac:

- **Keys** — a Pi has no Keychain, so `uv run birdframe set-key` stores keys in
  `~/.config/birdframe/secrets.env`, readable only by you (mode 600) and never
  in `config.toml`. Environment variables still take precedence.
- **The service** — `uv run birdframe install | status | restart | logs |
  uninstall` manage `~/.config/systemd/user/birdframe.service`. If
  `birdframe status` says it won't start at boot, run
  `sudo loginctl enable-linger $USER` once.
- **Logs** are in `~/.local/state/birdframe/birdframe.log`
  (`uv run birdframe logs`). Notifications (a new bird, microphone trouble)
  become log lines; the dashboard shows the same health.
- **The microphone** — your user needs to be in the `audio` group (the Pi's
  first user is). `arecord -l` lists devices; pick one under **Settings** if
  the default isn't your USB mic.
- **BirdNET** runs on the lightweight LiteRT runtime; no TensorFlow needed.
- **Sharing a Pi with the Inky frame** — if the frame's own server runs on the
  same Pi, point birdframe at it with `frame_url = "http://localhost:5000"`.

If the model crashes at startup on a Pi 5, add `kernel=kernel8.img` to
`/boot/firmware/config.txt` and reboot. Some native libraries still assume
4 KB memory pages, and the Pi 5's default kernel uses 16 KB pages.

## A public edition of the journal

The public observatory opens on the **Year wheel**. Select a date and
quarter to explore that day's painting, activity and leading voices. Follow
the same interval in **Landscape** and **Heatmap**, or choose **Species
clock** to see the times each species peaks across the selected days.
**Compare voices** looks for shared quarters and seasonal patterns.
The **Species index** links to the strongest quarter in each month.

The wheel covers up to 366 calendar days, including gaps. Its compact
calendar file uses only published quarter-hour aggregates for matches
rated confirmed or probable on each date. The wider census evaluates
each species over its entire history, so its totals can differ. Clock
times are local to the recorder. Regional notes and the sunrise and
twilight comparisons depend on available location and time data.

**Field notes** includes the latest activity dial, all-time detections,
hourly rhythms, a clickable day-by-hour heatmap and changes in activity.
**Daybook** opens every recorded day with a quarter-hour replay, a
scrubber, complete species list and CSV download.
Searchable bird profiles include confidence, daily histories and shared
recorded days; compare up to three species' daily rhythms side by side.
**Data** starts with guided questions, then opens a searchable, sortable
species dataset and CSV export. Confidence distributions and measured signal
levels / signal-to-noise ratios add the acoustic detail; these are digital
recorder measurements, not physical loudness or counts of individual birds.
Real reference photographs, with Wikimedia photographer and license credits,
bring each species to life. Dawn timing, night voices, activity trends,
life-list milestones and a dated chronicle reveal the long view, while
**Frame mode** (`…/#frame`) turns any tablet into a picture frame.

Charts use real aggregates. Counts are acoustic detections, not estimates of
individual birds; a quiet interval can also mean noise or a recording gap.
Motion respects the visitor's reduced-motion preference. Detailed day records
load on demand, keeping the initial page small.
It is a static site: HTML, CSS, JSON and WebP images that any static host can
serve (Cloudflare Pages, GitHub Pages, Netlify, a Raspberry Pi). Nothing on it
can write back to birdframe, and it leaves out what shouldn't leave the house:
coordinates, raw detections, the frame's address, and doubtful
identifications (only confirmed and probable birds appear).

Saved bird recordings can be published with `public_audio = true` in the
config file (off by default). This shares the best saved short clip per
species/day, including any background sound in that clip. The listening room
opens one clear recording per species; bird profiles browse every saved day,
and the daybook offers inline playback. The website fetches audio only
when a visitor requests playback or a **3D spectrum**. Compatible browsers
compute the spectrogram locally from that saved clip. The recording can
come from a different time on the selected day. A better recording gets
a new content-addressed URL. Turning the
setting off removes owned recordings on the next successful build and upload.
Each recording must also pass that day's reliability checks. For a recording
you want to keep locally, use the exact species name and date on the recorder.

```sh
uv run birdframe clip-private 2026-12-11 'European Robin'
uv run birdframe clip-private --list
uv run birdframe clip-private --release 2026-12-11 'European Robin'
```

An exclusion also covers future replacements for that species and day.
It takes effect in the next build that reads the exclusion. The live site
changes after upload. Prior downloads cannot be recalled. Identical files are
withheld together, but different recordings can contain the same background
sound. Leave public audio off when that matters.

Use a dedicated export folder. The builder tracks its files in
`.birdframe-owned.json` and can adopt the previous journal's linked files.
It refuses private archive destinations and symlinks. Unexpected files in
the export stop the directory uploader. Keep unrelated material elsewhere.

Photographs and short Wikipedia introductions are cached locally, with their
source, author and license credits. Each build resolves at most two missing
species, off the detector thread. Failed lookups retry the next day and never
prevent the public site from building.

```sh
uv run birdframe publish ~/Sites/birdframe      # build it once, then preview:
python3 -m http.server --directory ~/Sites/birdframe 8356
```

### How public updates work

The deployed site at **[birds.apps.drayne.xyz](https://birds.apps.drayne.xyz/)**
uses a **five-minute build and upload cadence**. Birdframe on the recording Mac
is the source of updates; Hetzner serves the exported files through Coolify and
nginx. Coolify does not collect bird data or pull the live records from GitHub.

1. The running Mac app listens continuously and saves detections to its local
   SQLite database, analysing audio in approximately 15-second chunks.
2. Its background public-site publisher rebuilds the read-only export about
   every five minutes, including bird counts, daily records and saved clips.
3. When the content changes, the configured restricted SSH/rsync uploader sends
   changed files to `/srv/birdframe/public` on Hetzner. Ordinary data uploads
   have a five-minute minimum gap. New paintings bypass that gap. A small
   recorder heartbeat is also sent on this cadence when bird data is unchanged.
4. An open public page checks `version.json` and `freshness.json` every minute
   and whenever the tab becomes visible again. Status keeps updating during
   audio playback, spectrogram inspection, a tour or day replay. The full-page
   reload waits until those activities stop.

New detections normally appear after the next publishing cycle, plus the build
and transfer time and up to a minute for an already-open browser to check.
These are periodic snapshots, not a continuous microphone stream. The cadence
is best-effort: a busy renderer or a slow network can delay a publishing cycle.

The production settings live on the recording computer in
`~/.config/birdframe/config.toml`:

```toml
public_refresh_minutes = 5
public_upload_minutes = 5
```

Restart Birdframe after changing these settings (`uv run birdframe restart`
for an installed service). Repository defaults remain an hourly build and a
six-hour minimum data-upload gap; the production settings above override them.
Generated field notes have a separate six-hour request limit. That does not
slow the five-minute updates to measured bird data or recordings.

**What must stay running.** The recording Mac needs power, a working microphone,
the Birdframe app and internet access for fresh public data. `uv run birdframe
install` installs the macOS LaunchAgent, which starts the app at login and
restarts it if it exits. While running, Birdframe uses `caffeinate` to prevent
idle system sleep. Hetzner/Coolify must also be available to receive and serve
the export. If the Mac is stopped or offline, the public website remains
available with its last successful snapshot, but cannot acquire new records.

**Freshness and recorder status.** A panel beneath the public navigation shows
**Site updated** (the last published content change) separately from the
recorder's latest check-in. Both include relative ages and absolute timestamps
with an explicit time zone. Healthy audio shows **Recorder online**; paused,
starting or unhealthy audio has a separate state. No check-in for three expected
publishing cycles (15 minutes with the production settings) shows **Recorder not
reporting**. This can indicate recorder or connection trouble; it is not inferred
from how recently a bird called. A failed browser fetch shows that status cannot
be checked. Static previews without a heartbeat show status unavailable.

**Quiet periods and failures.** Unchanged bird content keeps the same site
version and **Site updated** time, while a small heartbeat still uploads on the
five-minute cadence. The last check-in can therefore be fresh even when no new
bird data has arrived. Heartbeats contain only the coarse audio state, update
times, expected interval and site version; listener diagnostics and device data
stay private. A failed build or upload leaves the last successful public files
available and backs off for 30 minutes before retrying. The last successful
upload is saved
in `~/.local/share/birdframe/public-site.json`, so restarting the app does not
cause duplicate uploads.

**Checking and publishing.** The local dashboard's **Settings → Public site**
shows the last build, last upload and any error. `GET /api/public` exposes the
same status; `GET /api/health` also reports recorder health. **Publish now** (or
`POST /api/public/publish`) requests a background build and upload. From the
recording computer, `uv run birdframe publish` builds and uploads once; adding
a folder argument only builds a local preview. Committing or pushing to
GitHub alone does not publish bird data or update the running Mac checkout.
After deploying new app code to that checkout, restart the app and publish.

### Optional generated field notes

Set `public_insights = true` to use the existing OpenAI key for short field notes.
Only the public aggregate facts are sent. The model selects evidence IDs and
writes brief observational text; headings, counts, dates and evidence links come from code. The
same measured facts also power the guided questions, with no model required.
Generated notes use structured output, reject unknown evidence IDs and numeric
claims in the prose, and fall back to data-derived text if unavailable. Results
are cached on the recorder, with a persisted six-hour minimum between attempts
(including failures); open public pages never make model requests or receive a
key. If evidence changes during that interval, only notes with unchanged
supporting evidence are reused. The model is configured with `public_insights_model` (default `gpt-5.6-luna`).
Changing the configured model starts a separate six-hour attempt window.

### Free hosting on Cloudflare Pages

birdframe can publish straight to [Cloudflare Pages](https://pages.cloudflare.com),
which hosts static sites free and doesn't limit visits:

1. In a free Cloudflare account, open **My Profile → API Tokens → Create
   Token → Create Custom Token**. Give it one permission,
   **Account · Cloudflare Pages · Edit**, and copy the token. Copy your
   **Account ID** too; it's on the Workers & Pages overview page.
2. Store the token: `uv run birdframe set-key cloudflare`
3. Add to `~/.config/birdframe/config.toml`:

   ```toml
   place_name = "Edinburgh"                  # names the place in prompts and on the site
   cloudflare_project = "edinburgh-window"   # the site becomes edinburgh-window.pages.dev
   cloudflare_account_id = "0123456789abcdef0123456789abcdef"
   ```

4. Install **Node.js 22 or newer**. Cloudflare's uploader, Wrangler, runs on it
   and birdframe fetches Wrangler itself with `npx`.
   - Mac: `brew install node`
   - Raspberry Pi: `curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs`
5. Check the setup with `uv run birdframe doctor`, then run
   `uv run birdframe publish`. The first publish creates the project and prints
   its address. After that, restart birdframe and it keeps the site current.

**Default upload schedule.** Each new painting goes up straight away. Other changes,
such as more birds heard, go up at most every six hours. A restart doesn't
trigger an upload, and after a failed upload birdframe waits half an hour
before trying again. Wrangler sends only the files Cloudflare doesn't already
have, so a typical update is the page plus one new painting.
**Settings → Public site** shows when the site was last built and sent, and
has a **Publish now** button.

**Your own domain.** Add it in the Cloudflare dashboard under your project's
**Custom domains** tab, then set `public_site_url = "https://birds.example.org"`
so link previews use it.

### Other hosts

To publish somewhere else, build into a folder you choose and, optionally,
run your own deploy command after each build:

```toml
public_site_dir = "~/Sites/birdframe"    # rebuilt after each painting, and hourly
public_site_url = "https://example.org"  # optional: for link previews
public_deploy_command = "rsync -a --delete {dir}/ me@example.org:/var/www/birds/"
```

The deploy command runs with `{dir}` replaced by the folder. It is split like
a shell command but never run through a shell, and it follows the same upload
schedule as Cloudflare. The build includes a `_headers` file of caching rules
that Cloudflare Pages and Netlify apply. All of these settings live only in
`config.toml`: the LAN dashboard can trigger **Publish now**, but it can't
change where the site is written or how it's deployed.

### Hetzner with Coolify

Coolify can serve the public edition from a persistent folder while birdframe
uploads changes over SSH. The last successful upload stays online when the
listening computer is asleep or offline; it does not need access to the home
dashboard, microphone or database.

Create a Docker Compose resource using
[`packaging/public-site.compose.yaml`](packaging/public-site.compose.yaml),
set the web service's domain and port 80, and create `/srv/birdframe/public`
on that server. The directory is mounted read-only by the web container and
survives container restarts and redeployments.

Use a dedicated SSH key for uploads. On the server, restrict its authorized-key
entry with `restrict,command="/usr/bin/rrsync -wo /srv/birdframe/public"` (verify
the path to `rrsync` first). This permits rsync writes inside the public folder
without allowing shell access or forwarding. Verify the server's host key
through a trusted connection and store it in a dedicated known-hosts file.
On macOS, install GNU rsync with `brew install rsync` and use its full path
(usually `/opt/homebrew/bin/rsync`) in the deploy command. Apple's bundled
OpenRSYNC uses a remote command format that `rrsync` does not accept.

For five-minute bird-data updates, set these config-file-only settings:

```toml
public_site_dir = "~/.local/share/birdframe/public-site"
public_site_url = "https://birds.example.org"
public_refresh_minutes = 5
public_upload_minutes = 5
public_deploy_command = 'rsync -rtz --delay-updates --delete-delay --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r -e "ssh -i /absolute/path/to/upload_key -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/absolute/path/to/known_hosts" {dir}/ upload-user@server:./'
```

Run `uv run birdframe publish` for the first upload, then restart birdframe to
activate background updates. New paintings upload immediately; changed bird
data uploads on the configured interval. Failed uploads back off for half an
hour. An unchanged edition still sends a recorder heartbeat on the configured
interval. `--delay-updates` keeps incomplete
files out of the live site until the transfer finishes. Keep this destination
dedicated to birdframe: `--delete-delay` removes files absent from its export.

An open public page checks `version.json` and the recorder heartbeat in
`freshness.json` every minute. It reloads for a new edition, including in frame
mode, while postponing reloads during audio playback or replay. Status updates
continue during playback. Both checks also run when the tab becomes visible
again. Existing installations retain the default
hourly local build and six-hour data-upload interval unless configured above.

**Without an Inky frame**: set `frame_url = ""`. Paintings are still made on
schedule, archived and published; nothing is sent to a display.

## Agent and MCP access

The dashboard includes a read-only analytical API for agents as well as its UI.
FastAPI documents the complete schema at `http://localhost:8355/docs` and
`http://localhost:8355/openapi.json`. Useful endpoints include:

- `GET /api/almanac` — up to 366 local dates of confirmed and probable species
  by quarter-hour, coverage, civil twilight, sunrise, sunset and noon UTC offset
- `GET /api/detections` — raw observations with date/species/confidence filters
- `GET /api/detections?after_id=123&wait=30` — bounded realtime long polling
- `GET /api/rankings?metric=detections` — most frequently detected species
- `GET /api/rankings?metric=earliest_time` — earliest singers
- `GET /api/rankings?metric=rms_dbfs` — loudest detected segments
- `GET /api/rankings?metric=snr_db` — calls most prominent above ambient sound
- `/api/now`, `/api/today`, `/api/census`, `/api/day/{day}`, and
  `/api/species/{common_name}` — live, historical, and species-level context
- `GET /api/seasons` — the long view: statuses (arrived, gone quiet, passage,
  resident…), the chorus against sunrise and sunset, trends, notable visitors,
  records and a dated chronicle

`birdframe-mcp` wraps those endpoints as a local, read-only MCP server over
stdio. Configure an MCP client to run it from this checkout, for example:

```json
{
  "mcpServers": {
    "birdframe": {
      "command": "/path/to/birdframe/.venv/bin/birdframe-mcp"
    }
  }
}
```

Alternatively run it manually with `uv run birdframe-mcp`. Set
`BIRDFRAME_API_URL` only if the dashboard is not at
`http://localhost:8355`. Exposed tools cover the current soundscape, realtime
waiting, raw queries, rankings, period comparisons, day/species dossiers,
census data, the season's story, and the retained best clips. Posting, generation, settings, and
blocklisting are intentionally not exposed through MCP.

Counts mean BirdNET detection events or calls, not individual birds. New
detections store only RMS, peak, estimated noise floor, and SNR numbers; raw
audio handling is unchanged and birdframe still keeps at most one best clip per
species per day. Historical rows naturally show `null` for acoustic metrics.

birdframe creates a transactionally consistent SQLite snapshot every day under
`~/.local/share/birdframe/backups/` and keeps 30 days by default. This uses
SQLite's online backup API, so committed WAL data is included safely while the
listener continues running. Use `uv run birdframe backup` or **Back up now** in
Settings for an extra restore point; change `backup_keep_days` in Settings to
adjust retention (0 keeps snapshots forever).

To restore, stop birdframe first, preserve the current
`birdframe.sqlite` under another name, copy the chosen snapshot into its
place, and start birdframe again. Never replace the live database while the
listener is running.

## Tips

- Detection quality is capped by the microphone. Through double glazing it only
  catches loud, close birds — a cheap USB mic near or outside the window helps
  more than any setting.
- Heard a surprising bird? Play its clip. If it's a mishearing, click **not
  here** to veto it.

## Tests

```sh
uv run pytest                 # full suite (no model download or API spend needed)
node --test tests/js/*.cjs    # atlas and public status tests
BIRDFRAME_SMOKE=1 uv run pytest tests/test_smoke.py -s   # opt-in real-model check
```

CI runs the suite on macOS via GitHub Actions.

## License

birdframe's code is [MIT-licensed](LICENSE). It builds on
[BirdNET](https://github.com/birdnet-team/birdnet) (library MIT); note that the
**BirdNET models** are licensed
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) —
**non-commercial** use — so review those terms before any commercial use.
Generated images are subject to your image provider's usage terms.
