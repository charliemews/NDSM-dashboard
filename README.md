# NDSM home dashboard (iPad and phone)

![Dashboard on an iPad](docs/screenshot-ipad.png)

| Wi-Fi QR code | Screensaver |
|---|---|
| ![Wi-Fi QR](docs/screenshot-share.png) | ![Screensaver](docs/screenshot-screensaver.png) |

A full-screen dashboard for a wall-mounted iPad, laid out for the **iPad Pro 12.9" (3rd gen) in landscape** (1366 × 1024). Other screen sizes and portrait still work, with a more compact layout. Three columns:
- **Left, three tiles: time and date, weather, ferries.**
  - **Time and date:** large, at the top.
  - **Weather:** current conditions, wind (an arrow shows which way it blows), today's low–high, sunrise and sunset, the next 6 hours, and rain for the next 2 hours in 5-minute steps. Tap it for the **7-day forecast**.
  - **Ferries:** live GVB departures from NDSM (F7 to Centraal, F4 to Pontsteiger): the next boat, "also in N min" for the one after, delays and disruption alerts. Tap a boat for **its timetable for the rest of tonight**, with the **last boat** marked. GVB only publishes a few hours ahead, so earlier in the day the last boat isn't marked yet and a short note says more boats will appear.
- **Middle, music.**
  - **Speakers:** KEF and HomePods, with now playing, play/pause/skip and per-speaker volume. Speakers playing the same song merge into one card.
  - **KEF inputs:** Wi-Fi, TV, record player and the rest.
  - **Search:** tap the search bar (or the empty cover when nothing's playing) to search Music Assistant (artists, albums, playlists, songs) or pick something you played before, choose the speakers, and it plays. It switches to the new song straight away while the speakers catch up. **+** adds a song to the queue instead.
  - **Now playing:** album art, progress, what's up next, and a chip per speaker: tap one to add it to the group or take it out.
  - **Speakers:** at the bottom of the music panel, one volume bar per speaker (drag anywhere on the bar), and the KEF's inputs (Wi-Fi, TV, optical...).
  - **Start buttons:** each one groups the speakers and starts a playlist through Music Assistant.
- **Right, home controls**, grouped by room with Living room first. Tiles show their icon on top with the name and state below. This column also has the washing machine, whose tile turns green when the wash is done.
- **Wi-Fi QR button** at the top right of the Home tile: guests scan it to join the Wi-Fi.
- **Calendar button** next to it: your shared calendar, a month at a time, with what's coming up beside it.
- **Bottom of the Home tile:** any data errors.
- **Three equal columns** on the iPad in landscape: clock, weather and ferries; music; home.
- **Screensaver:** a calm, dim clock screen after a few idle minutes, the same day and night.

It runs as a Home Assistant add-on on the Raspberry Pi, next to Home Assistant. Ferries and weather need no API keys.

---

# Setup checklist

Do these in order. Each step says where to do it: **HA** (Home Assistant in a browser), **Router**, **iPad**, or **Pi files**.

## 1. Network (Router)

- [ ] Give the **Raspberry Pi** a fixed IP address (a "DHCP reservation" in your router). The iPad opens the dashboard at this address.
- [ ] Give the **KEF speakers** a fixed IP address too. Home Assistant connects to them by IP. The KEF Connect app shows their current address.

Don't forward port 8080 to the internet. The dashboard has no login, so it's meant for your home network only. Anyone on your Wi-Fi can open it and use the tiles, like a wall switch.

## 2. Devices in Home Assistant (HA)

Add these under **Settings → Devices & services → Add integration**. Most are found automatically and show up under "Discovered".

- [ ] **Philips Hue**: press the button on the Hue Bridge when asked. Your Hue lights, plus the **Hue plug for the iPad charger**, appear in HA. The plug may show up as a `light.…` entity; that's normal.
- [ ] **Apple TV**: this integration also finds the **HomePods**. Add each one and enter the PIN it shows.
- [ ] **HACS**, the community add-on store needed for the KEF integration: follow [hacs.xyz](https://hacs.xyz). It's a one-time setup and needs a GitHub login.
- [ ] **KEF Connector** (through HACS, for the LS50 Wireless II): HACS → search *KEF Connector* → Download, then restart HA. Then Add integration → **KEF Connector** → enter the KEF's IP address. ([N0ciple/hass-kef-connector](https://github.com/N0ciple/hass-kef-connector). HA's built-in "KEF" integration only works with the first-generation LS50 Wireless.)
- [ ] **LG ThinQ** (washing machine): it asks for a Personal Access Token, which you create by signing in with your LG account on the token page linked from the dialog.
- [ ] **Your other devices** (thermostat, blinds, lock…): add their integrations. For devices already in Apple Home:
  - **Matter devices:** these can be in both. In Apple Home, open the device → Turn On Pairing Mode, then enter the code in HA's **Matter** integration.
  - **Other brands:** many have their own HA integration.
- [ ] Optional, **HomePod temperatures** (HomePod mini and HomePod 2nd gen have a sensor): Home Assistant can't read them by itself. One option is the community integration **HomePod Sensor Link** (HACS → search *HomePod Sensor Link*; check it's listed and supports your HomePods before relying on it). The older alternative is an Apple Home/Shortcuts automation that sends the readings to Home Assistant every few minutes. Once there's a temperature sensor with "HomePod" in its name, the dashboard shows it next to "Home"; otherwise list the sensors in `indoorTemperature`.
- [ ] Optional, **HomeKit Bridge**: shows HA devices (including the washer and KEF) in Apple Home and Siri.
- [ ] Optional, **Areas**: put each device in a room (device page → ✏️ → Area). The dashboard uses these rooms for any tile you don't give a `room` in the config.

**Find the entity IDs** you'll need for the config: **Settings → Devices & services → Entities** and search, or **Developer tools → States**. Write these down:
- Each light, switch, scene, the thermostat, blinds, lock and sensors (e.g. `light.living_room`)
- The **KEF** and each **HomePod** (`media_player.…`)
- The washer's **current status** and **remaining time** sensors (`sensor.…`)
- The **Hue plug** on the iPad charger (`light.…` or `switch.…`)

## 3. Install the add-on (HA)

- [ ] In HA: Settings → **Apps** (Add-ons in older versions) → store → ⋮ (top right) → **Repositories** → add `https://github.com/charliemews/NDSM-dashboard` → Close.
- [ ] Reload the store (⋮ → **Check for updates**). **NDSM Dashboard** appears in its own section.
- [ ] Open it → **Install** (the first build on a Pi takes a few minutes) → turn on **Start on boot** → **Start**.
- [ ] Check the **Log** tab. It should say `Dashboard on http://localhost:8080 … home: Home Assistant`.

No Home Assistant token is needed, because the add-on uses Home Assistant's own API access.

To edit `config.json` in the next step you need access to the Pi's files. Install **Samba share** (set a username and password in its Configuration tab, then connect from Finder: Go → Connect to Server → `smb://<pi-ip>`), or the **Studio Code Server** app to edit in the browser.

## 4. Fill in `config.json` (Pi files)

On first start, the add-on creates `config.json` in the **`addon_configs`** folder, in a folder whose name ends in **`_ndsm_dashboard`** (for example `a1b2c3d4_ndsm_dashboard`).

- [ ] Open it in a text editor (TextEdit: Format → Make Plain Text), fill it in using the [config reference](#config-reference) below, and save.
- [ ] Restart the add-on (add-on page → **Restart**) after every change.
- [ ] If the dashboard doesn't load after a change, the file probably has a typo, like a missing comma or quote. The add-on **Log** says which line.

What to fill in:
- [ ] **`tiles`**: your devices, each with a `room`, a short `name` and an `icon` (see [Icons](#icons)).
- [ ] **The washing machine tile**: its status and remaining-time sensors.
- [ ] **`music`**: KEF first, then the Bathroom HomePod, then the living room HomePod with `"secondary": true`.
- [ ] **`share`**: your Wi-Fi name and password, preferably a guest network.

## 5. Set up the iPad (iPad)

- [ ] In **Safari**, open `http://<pi-ip>:8080` → Share → **Add to Home Screen**. Always open it from that icon; it runs full screen.
- [ ] Settings → Display & Brightness → **Auto-Lock → Never**.
- [ ] Optional: Settings → Accessibility → **Guided Access** keeps the iPad locked to the dashboard. Triple-click the top button to start it.

**Battery protection (Hue plug on the charger).** An iPad that's always charging wears out its battery. This keeps it between 25% and 80%:
- [ ] On the iPad, install the **Home Assistant** app from the App Store and log in to your HA. In iPad Settings → Home Assistant, allow **Background App Refresh**. This creates `sensor.<ipad name>_battery_level` in HA.
- [ ] In HA: Settings → Automations → Create automation → ⋮ → **Edit in YAML**. Paste [`home-assistant/ipad-charging.yaml`](home-assistant/ipad-charging.yaml), replace the two entity IDs (battery sensor, Hue plug), and save.

**Start-music buttons (Music Assistant).** The ▶ buttons ask Home Assistant to group the speakers and play a playlist. Nothing opens on the iPad and there's no "allow" prompt. Set this up in Home Assistant:
- [ ] Settings → **Apps** (called Add-ons in older versions) → store → install **Music Assistant** → Start on boot, Show in sidebar → **Start**.
- [ ] In Music Assistant → Settings → Providers: add **Apple Music** (sign in) under Music, and **AirPlay** under Players.
- [ ] In HA: Settings → Devices & services → add the **Music Assistant** integration (usually under "Discovered"). It creates a `media_player.…` for each speaker Music Assistant plays to.
- [ ] Find those new entity IDs in Developer tools → States (they're the ones whose `mass_player_type` attribute is set). Use them in `music` and `musicStart`; see the [config reference](#config-reference).
- [ ] Test once from Music Assistant's own page: play a playlist to the KEF with the Bathroom grouped to it, then pause. Both should play in sync and stop together.

The older approach, a ▶ button that runs an iPad Shortcut (`musicShortcuts`), still works, but iPadOS asks for permission each time.

**Dark screen at night (optional).** A web page can't change the screen brightness, so the screensaver only goes nearly black. For a really dark screen:
- [ ] Shortcuts → Automation → **+** → Time of Day 23:00 → **Run Immediately** → action **Set Brightness** 5%.
- [ ] A second automation at 07:00 → Set Brightness 60%.

## 5b. On your phone (optional)

The same address works on a phone. Under 700 px wide the dashboard switches to a phone layout: one panel at a time, picked from a tab bar at the bottom (**Home** controls, **Music**, and **Now** for weather and ferries; the phone shows the time already, so there's no clock). On **Now**, switch the ferries between **From NDSM** and **To NDSM**: the boats home from Centraal Station (F4) and Pontsteiger (F7), with their timetables. There's no screensaver on a phone, and the data refreshes as soon as you open it.

- [ ] In **Safari** on the iPhone, open `http://<pi-ip>:8080` → Share → **Add to Home Screen**. It opens full screen and remembers the last tab.

**Away from home.** The dashboard has no login, so never forward port 8080 on the router. Use a VPN into your home network instead; the dashboard only uses relative addresses, so any VPN works:
- **Tailscale** (recommended): install the **Tailscale** app in Home Assistant (Settings → Apps → store) and the Tailscale app on the phone, sign in to both with the same account. Then open `http://<pi's Tailscale name or 100.x address>:8080`. No router changes, and it works even if your internet provider doesn't give you a public IP address.
- **The router's own VPN server** (for example Deco → More → VPN Server): works too, but needs a public IP address from your provider and usually dynamic DNS. Connect the VPN on the phone, then use the normal `http://<pi-ip>:8080`.

## 6. Check it works

- [ ] **Bottom right:** no red "mock data", "demo data" or error lines.
- [ ] **Ferries:** real departures from NDSM, with no "Ferries:" error at the bottom right.
- [ ] **Rain chart:** the bars cover the next 2 hours, with dashed lines at 30 min, 1 hour and 1½ hours. To see which source it uses, open `http://<pi-ip>:8080/api/weather` and look for `"source"`: "Buienradar" is normal, "Open-Meteo" means Buienradar didn't answer and the fallback is in use.
- [ ] **Tiles:** each one switches the right device.
- [ ] **KEF inputs:** compare them with the KEF's `source_list` in Developer tools → States. If aux has another name than `analog`/`aux`, add it to `sourceLabels` as "Record player".
- [ ] **Speaker group:** play on KEF + Bathroom from the ▶ button, then press pause on the dashboard. Both should stop. If only the KEF stops, tell me and I'll change how the group's controls work.
- [ ] **Washer:** after one wash, check what the status sensor showed when it finished (washer sensor → History). If it isn't `end`, put that value in `doneStates`.
- [ ] **iPad charging:** after a day, the iPad battery should go up and down between about 25% and 80%.

---

# Config reference

`config.json` is JSON: text in "double quotes", a comma between items, and no comma after the last item in a list.

| Key | What it does |
|---|---|
| `title` | Page title. |
| `port` | Port the dashboard runs on. Leave it at 8080 for the add-on. |
| `location` | `name`, `lat` and `lon` for weather and rain. Default: NDSM. |
| `ferry.lines` | Order of the ferry lines on screen, e.g. `["F7", "F4"]`. |
| `ferry.timingPointCodes` | OVapi stop code(s) of the ferry stop. Leave empty for the NDSM pier (`30009902`). |
| `ferry.homeTimingPointCodes` | Stop codes for the boats home (phone, **To NDSM**). Leave empty for Centraal Station (`30009903`) and Pontsteiger (`30009900`); only boats heading to NDSM are shown. |
| `screensaver.idleSeconds` | Screensaver after this many seconds without a touch. `0` turns it off. Default 30. (The old `idleMinutes` setting is ignored.) |
| `music` | Speakers, in display order (main speaker first). Each has `entity`, `name` and `icon`. Use the **Music Assistant** entity, so the dashboard shows and controls what Music Assistant plays. For the KEF, add `"sourceEntity"` with the **KEF Connector** entity: the input picker (Wi-Fi, Aux/Record player…) uses that one. Add `"secondary": true` to show a speaker as a slim volume row unless it's playing. Music started from a phone (Apple Music over AirPlay, Spotify Connect) isn't Music Assistant's, so the dashboard also looks at the speaker's own entity: `sourceEntity` by default, or list others in `"nowPlayingFrom"` (e.g. a HomePod's **Apple TV** integration entity). When one of those is playing and Music Assistant isn't, the panel shows that song ("via Apple Music") and play/pause, skip and volume go to it. |
| *(Browse)* | Uses the Music Assistant speakers in `music`. "Recently played" lists what you started from the dashboard (kept in `recent.json` next to `config.json`). "Favourites" shows what you've hearted in Music Assistant (playlists, albums, artists, radio, songs). Below them are your Music Assistant playlists. The speakers you pick are remembered on the iPad. |
| `musicAssistant` | Optional. `{ "url": "http://<pi-ip>:8095", "token": "…" }`. With a token (Music Assistant → Settings → Profile → Long-lived access tokens), Browse also shows your Apple Music recently played, stations (Stations for You, artist stations) and your own Apple Music playlists. Restart the app after changing it. |
| `musicStart` | Start-music buttons (Music Assistant): `{ "name": "Dinner", "media": "playlist name", "players": ["media_player.<kef>", "media_player.<bathroom>"], "volume": 0.3, "icon": "play" }`. The first player leads; the others join it. `media` is a playlist name as Music Assistant shows it (or a URI); leave it out to resume what was playing. Optional: `"type"` (`playlist`, `album`, `artist`, `track` or `radio`; default `playlist`) and `"radio": true` to keep playing similar music afterwards. |
| `musicShortcuts` | Older alternative: buttons that run an iPad Shortcut, `{ "name": "button text", "shortcut": "exact Shortcut name", "icon": "play" }`. iPadOS asks for permission each time. |
| `sourceLabels` | Friendly names for speaker inputs, e.g. `"analog": "Record player"`. Matching ignores upper and lower case. |
| `share` | The Wi-Fi QR code: `{ "type": "wifi", "title": "Wi-Fi", "subtitle": "…", "ssid": "network name", "password": "…", "showPassword": true }`. Add `"hidden": true` for a hidden network, `"security": "WEP"` for very old routers. |
| `calendar` | Optional: `{ "entity": "calendar.…" }`, the Home Assistant calendar behind the calendar button. Left out, the dashboard asks once which one to show and remembers it. See [Shared calendar](#how-things-work). |
| `roomOrder` | Order of the rooms in the Home column, e.g. `["Living room", "Kitchen", "Bedroom", "Bathroom", "Whole home"]`. Rooms not listed come after these; "Other" comes last. |
| `indoorTemperature` | Optional. The temperature next to "Home": one sensor or a list, e.g. `["sensor.living_room_homepod_temperature", "sensor.bathroom_homepod_temperature"]` (several are averaged; hold a finger on it to see each one). Left out, any temperature sensor with "HomePod" in its name or ID is used, and nothing shows if there's none. |
| `tiles` | Your devices (see below). Only entities listed here can be controlled through the dashboard. |
| `homeAssistant.url` / `token` | **Only outside the add-on** (see [Running without the add-on](#running-without-the-add-on)). Leave them as they are in the add-on. |

**Tiles**: `{ "room": "Living room", "entity": "light.living_room", "name": "Ceiling", "icon": "lightbulb" }`. What a tap does depends on the entity type:

| Entity | Tile |
|---|---|
| `light`, `switch`, `fan`, `input_boolean` | Tap to toggle on/off. For lights that can dim, press and hold for brightness, white tone, a colour wheel, and Hue effects (Sparkle, Glisten, Prism...) where the light supports them. |
| *(rooms)* | Each room with lights gets an **All on / All off** button next to its name, for every light tile in that room. |
| *(quiet when off)* | Add `"notifyOffline": false` to a tile or speaker that's often unreachable on purpose, e.g. a projector switched off at the wall. Its tile still shows it as unavailable, but the screensaver doesn't raise an "is offline" notification for it. |
| *(group)* | Add `"entities": ["light.a", "light.b"]` to a tile to drive several lights or blinds as one (`entity` is the first of them). It shows On/Open if any of them is, e.g. "On · 1 of 3". |
| `scene`, `script` | Tap to run. |
| `climate` | Full-width row with − / + for the target temperature (0.5° steps). |
| `cover` (blinds) | Tap to open/close. Press and hold to set how far open (0–100%), with Open and Close buttons. For a group of blinds (`"entities": [...]`) the panel has a slider for all of them and one for each blind. |
| `lock` | Tap to lock. Unlocking takes a second tap within 3 seconds. |
| `sensor` | Shows the value. Add `"unit": "°C"` if HA doesn't give one. |

If a tile has no `room`, the dashboard uses the device's Area from Home Assistant; failing that, it goes under "Other".

### Icons

The `icon` of a tile, speaker or music button is the name of a line icon:

`bath`, `bed-double`, `blinds`, `bluetooth`, `cable`, `clapperboard`, `cloud`, `coffee`, `disc-3`, `lamp-floor`, `leaf`, `lightbulb`, `lock`, `moon`, `music`, `play`, `power`, `radio`, `ship`, `snowflake`, `sofa`, `sparkles`, `speaker`, `sun`, `sunrise`, `sunset`, `thermometer`, `tv`, `umbrella`, `washing-machine`, `wifi`, `wind`

- Leave `icon` out and the tile gets a default for its type (bulb for lights, lock for locks, and so on).
- Common emoji (💡 🛋️ 🎬 🔒 🌙 🔊 …) are swapped for the matching line icon automatically. Any other emoji is shown as it is.
- To add another icon, copy its SVG contents from [lucide.dev](https://lucide.dev) into `ndsm_dashboard/public/icons.js`.

**Washing machine tile**:
```json
{ "room": "Bathroom", "kind": "appliance", "name": "Washing machine", "icon": "washing-machine",
  "entity": "sensor.<washer>_current_status", "remainingEntity": "sensor.<washer>_remaining_time",
  "doneStates": ["end"], "idleStates": ["power_off", "initial", "sleep", "off", "unavailable"],
  "doneEvent": "event.washer_notification", "doneEventTypes": ["washing_is_complete"] }
```
- **While it runs:** the tile shows the stage, the time left and when it'll be ready.
- **`controls` (optional):** `{ "operation": "select.washer_operation", "remoteStart": "binary_sensor.washer_remote_start", "delayedEnd": "number.washer_delayed_end", "readyAt": "sensor.washer_delayed_end" }` adds **Start**, **Ready by…** (finish in 3–14 hours), **Pause/Resume** and **Cancel** to the tile. LG only accepts these after you press **Remote Start** on the machine, so the buttons appear only then. The programme is whatever is set on the machine.
- **`totalEntity` (optional):** the programme's total time (e.g. `sensor.washer_total_time`), for a progress bar under the live countdown. The countdown itself comes from `remainingEntity` and ticks every second, wherever the wash was started.
- **`doneEvent` (optional):** the LG washer shows `end` for under a minute before powering off, so the finished banner uses its "complete" event instead (an `event.` entity; `doneEventTypes` lists which event types mean finished). The banner stays until tapped, or for 8 hours.
- **When the status matches `doneStates`:** the tile turns green and a "Washing machine is finished" banner appears. Tap the tile to clear it.

---

# How things work

**Ferries.** Departures update every 30 seconds.
- **Live dot:** a green dot means the boat is tracked live.
- **Delays:** `+2` means 2 minutes late.
- **Alerts:** these appear in the ferry panel and as a banner. They come from GVB service messages for the stop, and from cancellations or delays of 5+ minutes in the next hour. I couldn't confirm that GVB publishes ferry service messages in this feed. Cancellations and delays show either way.

**Music.**
- **Order:** speakers appear in the order of `music`.
- **Playing together:** speakers playing the same song (KEF + Bathroom over AirPlay) merge into one card. It has one set of controls, sent to the first speaker in the group, and a volume slider per speaker.
- **KEF inputs:** the KEF card has its input buttons. On a physical input like the record player, the card shows the input instead of track info.
- **Starting music:** the ▶ buttons go through Music Assistant, which plays Apple Music to the speakers over AirPlay. Music Assistant's Apple Music support is marked beta. If it acts up, use **Open Apple Music**, Siri or your phone. When music is AirPlayed from a phone, a HomePod sometimes reports less track info.

**Screensaver.**
- **When:** after `idleSeconds` without a touch (30 by default), day or night, the screen shows a large clock, temperature, rain, the next boats and any alerts.
- **Now playing:** while music plays, the song, artist and speakers, with a small dimmed cover. Paused music isn't shown.
- **Rain warning:** when rain is due within 30 minutes, an umbrella line counts down to it ("Rain in 12 min · 18:20").
- **One look:** the same dim screen day and night (older `nightStart`, `nightEnd` and `nightIdleMinutes` settings are ignored).
- **Built to stay dark:** pure black, dim warm text, no filled shapes (ferry lines and alerts are coloured text only), and it fades in.
- **Waking it:** tap anywhere.
- **Content position:** it drifts slowly to a new spot every minute so nothing sits on the same pixels all night.

**Shared calendar.**
- **Setting it up:** the dashboard shows a calendar that's in Home Assistant. For a Google calendar, open Google Calendar on a computer → ⚙️ → Settings → pick the calendar on the left → **Integrate calendar** → copy the **Secret address in iCal format**. In HA: Settings → Devices & services → Add integration → **Remote Calendar**, give it a name and paste the address. Then tap the calendar button and pick it. Calendars from HA's Google Calendar integration work too.
- **Changing which one it shows:** you pick once. To change it, set `calendar` in `config.json`, or delete `calendar.json` next to it, and restart the add-on.
- **Fresh events:** opening the calendar asks Home Assistant for the latest version, at most every 5 minutes. Google can take a while to put a new event in the iCal address.
- **Read only:** add and change events in Google Calendar.
- **Privacy:** anyone on your Wi-Fi who opens the dashboard can see the events' titles, times and places. Keep the secret address to yourself: whoever has it can read the calendar.

**Wi-Fi QR code.**
- **Setting it up:** in `config.json`, fill in the `share` entry with your network name (`ssid`) and `password`, then restart the add-on. A guest network is best. The button only appears when there is a `share` entry.
- **Options:** `"showPassword": false` leaves the password off the card (the QR code still contains it). `"hidden": true` for a hidden network. `"security"` defaults to `"WPA"` (also right for WPA2/WPA3); use `"WEP"` for very old routers, and leave `password` empty for an open network.
- **Opening it:** the QR button shows the code full screen, with the network name and password as text for laptops.
- **Closing it:** tap anywhere. It also closes by itself after 3 minutes.
- **Privacy:** the password is stored in `config.json` on the Pi and is visible to anyone who opens the dashboard on your network.
- **SharePlay:** there's no fixed SharePlay QR code, because the iPhone creates a new one for each listening session and you approve each guest. Start SharePlay from your phone (Now Playing → SharePlay icon).

---

# Updating

When the code changes on GitHub and its `version` goes up, Home Assistant shows **NDSM Dashboard** under Settings → Updates. Tap it → **Update**. Your `config.json` is kept.

On the iPad, the dashboard reloads by itself within a minute or so of the update. If search or a popup is open, it waits until you close it.

**Moving from the old local copy** (the `ndsm_dashboard` folder in the `addons` share): first copy your `config.json` out of `addon_configs/local_ndsm_dashboard`. Then uninstall the local add-on, delete the folder from `addons`, install from the repository as in step 3, and put `config.json` into the new `addon_configs/…_ndsm_dashboard` folder. Restart the add-on.

# Troubleshooting

| What you see | What to do |
|---|---|
| Red text at the bottom right | It names the part that failed (Weather, Ferries or Home). The add-on **Log** has details. |
| "Home: demo data" at the bottom of the Home tile | The add-on can't reach Home Assistant. Check the Log, and make sure `homeAssistant.token` is still `PASTE_…` (the add-on then uses HA's own access). |
| Ferries: "fetch failed" or "OVapi has no stop for timing point …" | OVapi may be down, or the stop code changed. Look up the current code and set `ferry.timingPointCodes`. |
| A tile says "unavailable" | The entity ID in `config.json` doesn't exist in HA, or the device is offline. |
| A KEF or HomePod card is missing track info | Normal for AirPlay from a phone, or for physical inputs. |
| The ▶ music button shows an error bottom right | Check the `players` are Music Assistant entities and the playlist name matches exactly. Try the same playlist from Music Assistant's own page. For `musicShortcuts` buttons, the Shortcut name must match `shortcut` exactly, including capitals. |
| Changes in `config.json` don't show | Restart the add-on, then reopen the dashboard on the iPad. |
| The dashboard doesn't load at all | Check the add-on is running and read its **Log**. A typo in `config.json` stops it from starting. |

# Running without the add-on

If your Pi runs **Home Assistant Container** (Docker) instead of Home Assistant OS, there's no add-on store. In that case:
1. Create a token in HA: your profile → **Security** → Long-lived access tokens.
2. Copy `config.example.json` to `config.json` and put the token and your HA URL under `homeAssistant`.
3. Run it:
```bash
cd ndsm_dashboard
node server.js        # needs Node 18+
# or with Docker:
docker build -t ndsm . && docker run -d --restart unless-stopped -p 8080:8080 -v $PWD/config.json:/app/config.json ndsm
```

**Testing on a laptop:** `cd ndsm_dashboard && MOCK=1 node server.js` serves fake ferry and weather data, with the home controls in demo mode, at http://localhost:8080. Extra test switches: `MOCK_ALERT=1` adds a ferry disruption, `MOCK_FERRY_MINUTES=180` sets how far ahead the fake boats run, `DEMO_MUSIC_IDLE=1` starts with nothing playing.

# Data sources

- Ferries: [OVapi](https://v0.ovapi.nl), the free realtime public transport feed that covers GVB.
- Weather: [Open-Meteo](https://open-meteo.com), free, no key.
- Rain for the next 2 hours: Buienradar's radar forecast (`gpsgadget.buienradar.nl`).
- QR codes: drawn on the Pi with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT licence), included in `ndsm_dashboard/vendor/`.
- Icons: [Lucide](https://lucide.dev) (ISC licence), included in `ndsm_dashboard/public/icons.js`.

---

# Cardputer remote

The `cardputer/` folder has firmware that turns an M5Stack Cardputer into a pocket Home Assistant remote: rooms from your HA Areas, toggle and dim from the keyboard. See [cardputer/README.md](cardputer/README.md).
