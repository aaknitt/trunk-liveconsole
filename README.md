# Live console

An interface for [Trunk Recorder Pro](https://github.com/TrunkRecorder/trunk-recorder-pro): a grid of
cards, each of which plays one talkgroup live, or scans several. Every card shows who is talking
all the time; turn its audio on to hear it, expand it to replay recent recordings.

<img src="/public/screenshots/console.png" width="400">

It is a static web app (an *interface*, not a plugin): the recorder serves it on its own port
with listen access, and it needs nothing from the recorder's code.

The same UI package also powers the [Live Console Hub](https://github.com/aaknitt/trunk-liveconsole-hub)
listen page: a thin **Host** adapter talks to either Trunk Recorder Pro (`TrpHost`) or the hub
(`HubHost`). Cards, scan, arbiter, patches, and layouts live once in this repo.

A lightweight wrapper app for Android that allows audio from the Live Console to keep laying when the screen goes to sleep can be found [here](https://github.com/aaknitt/trunk-liveconsole-android)

## Building and running

### Installing it (no server of your own)

The recorder serves an interface itself, on a port of its own, and the Interfaces page has an
**Open** button for it. You never run a server for the console. Two ways to get it there:

- **From a release** (nothing to build): on the Interfaces page, **Install from GitHub…** with
  this repository's address, or `trunk-pro interface install <owner>/<repo>`. The recorder
  downloads the release, checks it, and serves it; **Open** shows it.
- **From a folder**: `npm install && npm run build`, then **Add a folder…** on the Interfaces
  page and choose `dist` (or `trunk-pro interface add dist`). It's served at once.

### Making a release

Set `repository` in `public/interface.json` to this repository's address, raise `version`, then
push a tag `v<version>` (for example `v0.1.0`). `.github/workflows/release.yml` tests it, builds
it, and publishes `liveconsole-<version>.zip`, each screenshot from `public/screenshots/` again as `liveconsole-<version>-<name>`, and `SHA256SUMS` as a GitHub release, in the form
the recorder installs. `npm run package` makes the same files in `release/` to look at
(it needs `python`).

### Working on it

`npm run dev` serves it from Vite and proxies `/api` (the WebSocket included) and `/calls` to a
recorder on `127.0.0.1:8080` (`RECORDER=host:port npm run dev` for another). `npm test` runs the
unit tests (the scan logic, live display, saved layouts). `trunk-pro --ui dist` serves a build
for one run, without saving anything.

**Shared package.** `src/index.ts` exports the console for the hub (`App`, `ConsoleHost`,
`TrpHost`, scan/arbiter/storage, …). The hub depends on this repo via
`file:../trunk-liveconsole` (sibling checkout). Flavor-specific behaviour is gated by
`host.features` (multi-recorder, Admin link, Active cards only, recording phase, …). On the hub,
scan and priority cards may include talkgroups from more than one recorder.

## A card

- **One talkgroup**, chosen from the recorder's configured list (or typed by number), or
  **Scan**: several talkgroups, played first come, first served.
- **Priority scan**: each talkgroup has a priority (set in the card's editor). A call from a
  higher-priority talkgroup cuts in on what's playing. Whether the interrupted call is picked up
  again if it is still on the air is a setting (**resume**).
- **Audio on/off** is a real unsubscribe, not a mute. On a recorder that takes `filters` (Opus /
  listenFilters), every card with audio on shares **one** live-audio WebSocket: turning a card on
  only updates that connection's filter list, so you don't pay again for the talkgroups / history /
  units greeting or for a second copy of the status stream (important over Tailscale with many
  cards). Turning the last card off closes the socket. Older recorders still get one socket per
  card. The live display always comes from the shared metadata connection.
- **Volume and pan**, per card, for live audio and replays alike (double-click the pan slider to
  centre it). **Mute all** at the top.
- **A card that is playing is lit**: a green border while its sound is coming out of the page (live
  audio or a replay). Nothing else lights it, so you can see at a glance which cards are
  actually sending audio.
- The card header shows the **system short name** (hover for the card's title). The display's big
  line is the card's title if you set one, otherwise the talkgroup name; on a scan card with no
  title it shows **SCANNING** / **HELD** / … until a call is on the air, then the active talkgroup.
  Under that, the talker (full width). Full mode also has TGID, frequency and length. A patch is a
  **Patch ×N** tag. The talkgroup description is in the name's tooltip.
  With none on the air a one-talkgroup card shows its name and when it was last heard, and a scan
  card shows **SCANNING** (or **HELD**, or **AUDIO OFF**).
- **Collapsed** shows the display, the scan controls (scan cards), and volume and pan.
  **Expanded** adds the card's recent recordings, newest first; press one to play it through the
  card's volume and pan.
- **Compact** (**Layouts ▾ → Compact cards**) draws every card small, to fit more on a phone. It is
  a setting of the layout, not of a card, so a saved layout or an exported file keeps it. The card
  header shows the **system short name**; the display's big line is the card's title if set, else
  the talkgroup name (or **SCANNING** / **HELD** / … on a scan card with no title). While a call is
  on the air that line is the active talkgroup; the **talker** is a full-width row under it. TGID,
  frequency, length and "last heard" are left out (the length is the clock in the top line). Volume
  stays; **pan appears only when the card is expanded**. Spacing is tighter and the grip is hidden
  on a touch screen.
- **Scan controls** (scan cards, always visible): one button that is **Hold** while scanning
  and **Scan** while held. Hold keeps the card on the talkgroup playing now, or one that played in
  the last 10 seconds (calls are short), and ignores the rest; it is greyed when there's nothing
  to hold. The **Scan** / **PRI** badge becomes **HOLD** while held, so hold stays visible even
  when a custom title occupies the main line. **Skip TG** drops a nuisance talkgroup from the
  scan; nothing is asked of the recorder, so nothing re-subscribes. A skip lasts until you press
  **Clear skips** (the button counts the skipped talkgroups) or the ✕ on that talkgroup's tag in
  the expanded card (just that one). Holding and scanning again, turning the card's audio off and
  on, and collapsing it all leave skips alone; reloading the page clears them, and so does editing
  the card to drop the talkgroup.

- **Order.** Drag a card by its grip (⋮⋮ at the left of its header) onto another: a bar shows
  which side it will land on. On a touch screen, where browsers don't drag like this, use
  **Move earlier / later** in the card menu. The order is saved with the layout, and it decides
  which of two cards for one talkgroup plays it (below).
- **One call, heard once.** Several cards may want the same call, and playing it on each would
  sound like an echo. A one-talkgroup card whose audio is on and playing is the **dedicated**
  card for its talkgroup: scan cards leave that talkgroup's calls to it (quietly: it is not a
  skip, and there is nothing to clear). If two dedicated cards share a talkgroup, the first in the
  layout plays it and the other says **▶ <card>** (where it plays). Between scan cards, the one
  that began a call keeps it. A card that is replaying, or whose audio is off, doesn't count.
- **Patches.** When the system patches talkgroups together, the recorder records one call and
  lists the others on it. Every card that has any talkgroup of the patch shows the call on the
  air, with a line **Patch: A + B + C**, and the call plays once (by the rules above). The
  recorder sends a patched call's audio under one talkgroup, so while a patch with its
  talkgroup stands, a one-talkgroup card asks for its whole system and picks its calls out
  itself (the card returns to its one talkgroup when the patch ends). The console learns of
  patches by subscribing its shared connection to `decode:<system>` for the systems the cards
  use.

## Saving layouts

The cards on screen are saved in the browser as you change them and come back on the next visit.
**Layouts** also keeps named layouts (up to 50) to switch between, and exports and imports a
layout as a JSON file, to move it to another browser or share it. A layout is its cards, whether all are muted, whether they are compact, and (on the hub) whether
**Active cards only** is on. A saved layout has a version;
one from a newer console is refused rather than half-read, and anything read is checked and
clamped before use (see `src/storage.ts`).

## How it talks to the recorder

It loads `/api/client.js` from the recorder at run time (it is never bundled), and uses
relative paths only.

A connection has one `listen` request, and a new one replaces the old. A recorder that takes
`filters` (it has the `audioOpus` capability, or `listenFilters` in the first builds with them) is
sent the list of (system, talkgroup) filters; an older one takes one system and one talkgroup, or
everything. The console gives client.js both (the list, and the single filter that is the smallest
superset of it), and the recorder's own client.js sends what that recorder reads, so it works with
either. So:

- one **shared connection** carries the metadata for every card (the calls on the air about every
  half second, the recorder's recent calls, talkgroup and unit names);
- one **shared audio connection** (when the recorder takes `filters`) carries live audio for every
  card whose audio is on: its `listen` is the union of those cards' talkgroups, updated in place
  as cards turn on and off. Against an older recorder each card still has its own audio
  connection. A scan card on an older recorder asks for the system (or everything, across
  systems), and the talkgroups are chosen in the browser, so it is sent more audio than it plays
  (the card says so). A card with a standing patch widens to its whole system either way, to hear
  the patched call.
- the audio is sent as **Opus** (about 12 kbit/s a call, a tenth of the PCM's 128) when the
  recorder has `audioOpus` and the browser can decode it with WebCodecs, which needs `https` or
  `localhost`. Otherwise it is PCM, as before; nothing to configure, and a card plays the same
  either way.
- recent recordings come from the recorder's call store, asked when a card appears, plus the
  calls that conclude while the page is open.

## Things to know

- A patch is learned from the recorder's decoding feed once a second, and a call lists its
  patched talkgroups as it starts, so the first moments of a patched call to a card that wasn't
  yet asking for the whole system may be missed.
- A scan card in priority mode doesn't cut in on a talkgroup that another card is already
  playing; that call is the other card's.

- Only calls the recorder is recording have live audio. A talkgroup it doesn't record shows
  nothing.
- Replays play the saved `.m4a` or `.wav`; a recording whose audio the recorder doesn't keep
  can't be replayed (its row is dimmed).
- Browsers don't play sound until the page has been clicked. A layout restored with audio on shows
  a **Resume audio** banner; one click starts those cards.
- The recorder checks the `Origin` of connections; the dev server's proxy sets it for you.
- No sound is played for a card whose audio is off, and nothing is changed on the recorder: the
  console only listens, subscribes and queries calls.
