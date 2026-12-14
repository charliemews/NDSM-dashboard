# Cardputer Home Assistant remote

Firmware that turns an **M5Stack Cardputer** (or Cardputer ADV) into a pocket remote for Home Assistant. It needs nothing set up in HA beyond a token: the rooms are your HA **Areas**, and the devices in them are read from HA every 10 seconds, so new lights show up on their own.

```
 Living room                     87%
 Ceiling                         60%
 Lamp                            off
 KEF                            > 30
 Evening                    activate
 TV backlight                     on
```

## What it does

- **Rooms → devices.** Lights, switches, fans, blinds, locks, scenes, scripts, speakers and thermostats, grouped by Area. Devices with no Area go under "Other".
- **Enter** toggles a device, runs a scene or script, plays/pauses a speaker, or locks/unlocks a lock.
- **`,` and `/`** (the left/right arrows) adjust: light brightness in 10% steps, blind position, speaker volume, thermostat target in 0.5° steps.
- **Type to search** every device by name from any screen.
- **Favourites:** up to 9 devices or scenes on the number keys, working from any screen.
- The screen dims after 20 s and turns off after 60 s. Any key wakes it (that first press only wakes it).

## Keys

| Key | Does |
|---|---|
| `;` `.` | Up / down (hold to scroll) |
| Enter | Open a room, toggle a device, run a scene |
| `,` `/` | Down / up for brightness, blind position, volume or temperature. On anything else, `,` goes back |
| Tab | Next room |
| `1`–`9` | Toggle favourite 1–9 |
| Letters | Search. Backspace deletes a letter |
| `` ` `` (Esc) or Backspace | Back |
| G0 button (on the side) | Refresh now |

## Setup

### 1. Create a token in Home Assistant

In HA, click your name at the bottom left → **Security** tab → **Long-lived access tokens** → **Create token**. Name it "Cardputer" and copy it (HA only shows it once).

A token can do anything your HA user can. If you'd rather limit it, make a separate non-admin user in HA (Settings → People) and create the token while logged in as that user.

### 2. Fill in the config

Copy `include/config.example.h` to `include/config.h` and fill in:

- `WIFI_SSID` / `WIFI_PASSWORD`: a **2.4 GHz** network (the Cardputer can't see 5 GHz).
- `HA_URL`: e.g. `http://192.168.1.10:8123`, the Pi's fixed IP from the dashboard setup.
- `HA_TOKEN`: the token from step 1.

Optional settings in the same file:

- `ROOM_ORDER`: e.g. `"Living room,Kitchen,Bedroom,Bathroom"`.
- `FAVOURITES`: e.g. `"scene.evening,light.living_room,switch.ipad_charger"` for keys 1, 2, 3.
- `EXCLUDE`: hide entities, e.g. `"scene.hue_*"` to hide the dozens of Hue scenes.
- `DOMAINS`, screen timeouts and refresh interval.

`config.h` is in `.gitignore`, so your password and token never get committed.

### 3. Flash it

1. Install [VS Code](https://code.visualstudio.com) and its **PlatformIO IDE** extension.
2. Open this `cardputer` folder in VS Code (File → Open Folder).
3. Plug in the Cardputer with USB-C and switch it on.
4. Click the **→ (Upload)** arrow in the blue bar at the bottom. The first build downloads the ESP32 tools and takes a few minutes.

If the upload can't find the device, put it in download mode: hold the **G0** button while switching it on (or plugging it in), then upload again.

From a terminal instead: `pio run -t upload`, and `pio device monitor` to see the log.

To go back to M5Launcher or other firmware later, flash it again with M5Burner as usual.

## Troubleshooting

| Message | Fix |
|---|---|
| No Wi-Fi | Check SSID and password, and that it's a 2.4 GHz network. |
| Can't reach Home Assistant | Check `HA_URL` from a phone on the same Wi-Fi. If `homeassistant.local` doesn't work, use the IP address. |
| HA said 401 | The token is wrong or was deleted. Make a new one. |
| A room is missing | Only Areas with at least one device of the shown kinds appear. Put the device in an Area (device page → ✏️ → Area). |
| A device has the wrong name | It uses the HA name, with the room name taken off the front ("Living room Lamp" → "Lamp"). Rename it in HA. |

## How it works

One `POST /api/template` call renders a Jinja template in HA that lists every Area with its devices, their state and their level (brightness, position, volume or target temperature) as JSON. Buttons call `POST /api/services/<domain>/<service>`, and the screen updates straight away and re-reads HA a second later. Nothing runs on the HA side and nothing is stored on the Cardputer except `config.h`.
