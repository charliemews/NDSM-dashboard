# NDSM home dashboard (iPad)

![Dashboard on an iPad](docs/screenshot-ipad.png)

A full-screen iPad web app with:
- **Ferries from NDSM**: live GVB departures (F7 to Centraal, F4 to Pontsteiger) from OVapi, with delays and a "leave in N min" hint based on your walk to the pier.
- **Weather**: current conditions and the next 12 hours (Open-Meteo), plus **rain for the next 2 hours** in 5-minute steps (Buienradar radar nowcast; Open-Meteo is the fallback).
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
| `tiles` | the entities to show. Only these can be controlled through the server. |

Tile behaviour by domain: `light`/`switch`/`fan`/`input_boolean` toggle; `scene`/`script` run; `climate` gets −/+ for the target temperature; `cover` opens or closes; `lock` locks, and unlocking takes a second tap; `sensor` only displays.

## Washing machine (LG ThinQ)

1. In Home Assistant: Settings → Devices & services → Add integration → **LG ThinQ**. It asks for a Personal Access Token, which you create by signing in with your LG account on LG's ThinQ token page linked from the integration dialog.
2. Open the washer device and note the entity IDs of its **current status** and **remaining time** sensors. Put them in the `appliance` tile in `config.json`.
3. Check which status value means finished (watch the status sensor's history after a wash) and set `doneStates` to it. The default is `end`.
4. For a phone alert, import `home-assistant/washer-finished.yaml` as an automation. The dashboard shows its own green banner either way.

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
