# NDSM home dashboard (iPad)

![Dashboard on an iPad](docs/screenshot-ipad.png)

| Wi-Fi QR code | Night screensaver |
|---|---|
| ![Wi-Fi QR](docs/screenshot-share.png) | ![Night](docs/screenshot-night.png) |

A full-screen iPad web app in three columns: weather and ferries on the left, music in the middle, home controls on the right.
- **Ferries from NDSM**: live GVB departures (F7 to Centraal, F4 to Pontsteiger) from OVapi, with delays and a "leave in N min" hint based on your walk to the pier.
- **Weather**: current conditions and the next 12 hours (Open-Meteo), plus **rain for the next 2 hours** in 5-minute steps (Buienradar radar nowcast; Open-Meteo is the fallback).
- **Ferry disruptions**: GVB service messages for the NDSM stop, plus cancellations and delays of 5+ min, shown in the ferry panel and as a banner.
- **Music**: now playing, play/pause/skip and volume for the HomePods and KEF speakers, plus an input picker for the KEFs (Wi-Fi, TV, record player…).
- **Wi-Fi QR code**: a button that shows a big QR code guests can scan to join the Wi-Fi.
- **Screensaver**: a calm clock with weather and the next boats after a few idle minutes. It goes dimmer at night, and the 🌙 button dims it straight away for movies. Tap to wake.
- **Smart home**: tiles for Home Assistant lights, switches, scenes, thermostat, blinds, locks and sensors. It runs in demo mode until you add a token.

No API keys are needed for ferries or weather. Nothing to install apart from Node 18 or newer.

## Install on the Raspberry Pi (Home Assistant add-on)

This folder is a Home Assistant add-on repository. The app itself is in `ndsm_dashboard/`.

**Option A, from GitHub (easiest to update):** push this folder to a GitHub repo. In Home Assistant: Settings → Add-ons → Add-on Store → ⋮ → Repositories → paste the repo URL. Then install **NDSM Dashboard**.

**Option B, local:** install the **Samba share** or **Advanced SSH & Web Terminal** add-on. Copy the `ndsm_dashboard` folder into the `addons` share on the Pi. Then go to Add-on Store → ⋮ → Check for updates; it appears under *Local add-ons*.

Then:
1. Install it (the first build on a Pi takes a few minutes), turn on **Start on boot**, and click Start.
2. Edit `config.json` in `/addon_configs/…_ndsm_dashboard/` (File editor or Samba) with your entities, then restart the add-on.
3. Open `http://<pi-ip>:8080` on the iPad. Give the Pi a fixed IP in your router so this address keeps working.

No Home Assistant token is needed: the add-on uses Home Assistant's own API access.
Note: anyone on your Wi-Fi can open the dashboard and use the tiles on it, just like a wall switch.

**If your Pi runs Home Assistant Container (Docker) instead of Home Assistant OS**, there's no add-on store. Run it with Node, or build the Dockerfile:
```bash
cd ndsm_dashboard && cp config.example.json config.json   # add a long-lived token here
node server.js                                            # or: docker build -t ndsm . && docker run -d --restart unless-stopped -p 8080:8080 -v $PWD/config.json:/app/config.json ndsm
```

**Testing on a laptop:** `cd ndsm_dashboard && MOCK=1 node server.js` serves fake ferry and weather data.

## Config (`config.json`)

| key | what |
|---|---|
| `location.lat/lon` | where the weather and rain are for (default: NDSM) |
| `ferry.lines` | line order on screen |
| `ferry.walkMinutes` | your walk to the pier, used for "leave in …" |
| `ferry.stopNameMatch` | the server finds the stop's codes by matching this name on GVB boat lines |
| `ferry.timingPointCodes` | optional: pin the stop codes instead (the server logs the ones it finds) |
| `homeAssistant.url/token` | only needed outside the add-on: HA URL and a long-lived token (Profile → Security) |
| `tiles` | the entities to show, each with a `room`. Only these can be controlled through the server. |
| `roomOrder` | order of the rooms in the Home column (Living room first). A tile without `room` uses its area from Home Assistant. |
| `musicShortcuts` | start-music buttons: each runs an iPad Shortcut by name (see Music) |

Tile behaviour by domain: `light`/`switch`/`fan`/`input_boolean` toggle; `scene`/`script` run; `climate` gets −/+ for the target temperature; `cover` opens or closes; `lock` locks, and unlocking takes a second tap; `sensor` only displays.

## Washing machine (LG ThinQ)

1. In Home Assistant: Settings → Devices & services → Add integration → **LG ThinQ**. It asks for a Personal Access Token, which you create by signing in with your LG account on LG's ThinQ token page linked from the integration dialog.
2. Open the washer device and note the entity IDs of its **current status** and **remaining time** sensors. Put them in the `appliance` tile in `config.json`.
3. Check which status value means finished (watch the status sensor's history after a wash) and set `doneStates` to it. The default is `end`.
4. When the washer finishes, the iPad shows a green banner and the tile turns green. Tap the tile to clear it.

## Music (HomePods, KEF)

- **HomePods**: Settings → Devices & services → Add integration → **Apple TV**. It also finds HomePods; enter the PIN it asks for. Each HomePod becomes a `media_player.…` entity.
- **KEF LS50 Wireless II** (also LSX II, LS60): install [HACS](https://hacs.xyz), then the **KEF Connector** integration ([N0ciple/hass-kef-connector](https://github.com/N0ciple/hass-kef-connector)). Add it with the speakers' IP address (find it in the KEF Connect app; give it a fixed IP in your router). HA's built-in KEF integration only supports the first-generation LS50 Wireless and LSX.
- Put the entity IDs under `music` in `config.json`, **main speaker first** (the KEF). Mark a speaker `"secondary": true` to keep it as a slim volume row unless it's playing (the living room HomePod, used mostly for Siri).
- Speakers playing the same song (e.g. KEF + Bathroom over AirPlay) merge into one card: one set of controls, sent to the first speaker in the group, plus a volume slider per speaker.

**KEF inputs**: the KEF card shows a button for each input the speakers report. Rename them under `sourceLabels` in `config.json`. The example already shows the analog/aux input as "Record player". I haven't seen the exact input names KEF Connector reports, so check them in Developer tools → States (attribute `source_list`) and adjust the labels if needed.

**Starting music**: Home Assistant can't start Apple Music, but an iPad Shortcut can, and the dashboard runs it with one tap. Make it once on the wall iPad:
1. Open the **Shortcuts** app → **+**, name it exactly as in `musicShortcuts` (example: `Music Living room + Bathroom`).
2. Add **Set Playback Destination** → choose the KEF.
3. Add another **Set Playback Destination**, tap *Set* to change it to **Add**, and choose the Bathroom HomePod.
4. Add **Play Music** and pick a playlist, or **Play** to resume what was playing. Optionally add **Set Volume**.

The first time, the iPad asks to allow opening Shortcuts. Afterwards, the "◀ Home" link in the top-left corner brings you back to the dashboard. **Open Apple Music** opens the Music app for anything else (AirPlay from there).

What works: now playing (title, artist, artwork), play/pause, next/previous, volume and mute.
Limitation: Home Assistant can't browse Apple Music or start a playlist, so you start music from your phone or with Siri, and control it on the iPad. When music is AirPlayed from an iPhone, a HomePod sometimes reports less track info.

## Wi-Fi QR code

The QR button in the top right shows a full-screen QR code that guests scan with the iPhone or Android camera to join the Wi-Fi. The network name and password are shown as text too, for laptops. Tap anywhere to close; it also closes by itself after 3 minutes. Set it under `share` in `config.json`: `{ "type": "wifi", "ssid": "…", "password": "…", "showPassword": true }`. If you have a guest network, use that one.

The password is stored in `config.json` on the Pi and is visible to anyone who opens the dashboard on your network.

**SharePlay**: a fixed SharePlay QR isn't possible, because the iPhone creates a new code for each listening session and you approve each guest. Start SharePlay from your phone (Now Playing → SharePlay icon) and let guests scan it there.

## Screensaver and movie mode

Set it in `config.json` → `screensaver`:
- `idleMinutes` (default 10): daytime screensaver after this many minutes without touch. Use `0` to turn it off.
- `nightStart` / `nightEnd` / `nightIdleMinutes`: at night it comes on after 1 minute and is much dimmer.
- The 🌙 button in the top right dims straight to movie mode (just a faint clock and the next boats). Tap anywhere to wake.

A web page can't change the iPad's backlight, so the screensaver dims by going nearly black. On an LCD iPad a little glow remains. For a truly dark screen at night, add two personal automations in the iPad's **Shortcuts** app: at 23:00 *Set Brightness* to 5%, and at 07:00 back to 60%, each with "Run Immediately".

## iPad battery (Hue plug)

An iPad that's charging all the time wears out its battery. `home-assistant/ipad-charging.yaml` switches the Hue plug on the charger so the battery stays between 25% and 80%. It needs the Home Assistant app on the iPad for the battery level; the steps are in the file. If the iPad stops reporting for 30 minutes, the plug turns on, so the iPad never runs flat.

## Apple Home / HomeKit

Web apps can't talk to HomeKit directly, so the dashboard goes through Home Assistant:
- **Devices already in Apple Home** (Hue, Eve, Aqara, Matter devices…): add them to Home Assistant. Matter devices can be shared with both (Apple Home → device → Turn On Pairing Mode, then add the code in HA's Matter integration). Many brands also have their own HA integration (Hue, for example).
- **Keeping Siri and the Home app:** add HA's **HomeKit Bridge** integration. It shows HA devices, including the washer status, in Apple Home.

## Put it on the iPad

1. In Safari, open `http://<server-ip>:8080`.
2. Share → **Add to Home Screen**. It then opens full screen with no browser bar.
3. Optional kiosk setup: Settings → Accessibility → **Guided Access** keeps the iPad locked to the app. Set Display → Auto-Lock to Never while it's on its stand (the app also asks iPadOS to keep the screen awake).

## Data sources
- Ferries: OVapi (`v0.ovapi.nl`), the free KV78 realtime feed that covers GVB.
- Weather: Open-Meteo (`api.open-meteo.com`), free, no key.
- Rain nowcast: Buienradar (`gpsgadget.buienradar.nl/data/raintext`).
