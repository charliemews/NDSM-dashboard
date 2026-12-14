// Copy this file to config.h (same folder) and fill it in.
// config.h is in .gitignore, so your Wi-Fi password and token stay on your computer.
#pragma once

// ---- Wi-Fi (2.4 GHz only: the ESP32 can't see 5 GHz networks) ----
#define WIFI_SSID     "your-network"
#define WIFI_PASSWORD "your-password"

// ---- Home Assistant ----
// The address you open HA at on your home network. An IP address is the most
// reliable; homeassistant.local usually works too. https works as well, but the
// certificate isn't checked (fine on your own network, not over the internet).
#define HA_URL   "http://192.168.1.10:8123"

// Long-lived access token: in HA, click your name (bottom left) -> Security tab
// -> Long-lived access tokens -> Create token. Paste the whole thing here.
#define HA_TOKEN "paste-your-long-lived-access-token-here"

// ---- Optional ----

// Rooms come from your HA Areas. List the ones you want first, comma-separated.
// Rooms not listed follow alphabetically, and devices with no Area go in "Other".
#define ROOM_ORDER "Living room,Kitchen,Bedroom,Bathroom"

// Favourites: shown as the first "room", and keys 1-9 toggle them from any screen.
// Entity IDs, comma-separated, in the order of the number keys.
#define FAVOURITES ""   // e.g. "scene.evening,light.living_room,switch.ipad_charger"

// Entities to hide, comma-separated. A * at the end matches the start of an ID,
// e.g. "scene.hue_*" hides every scene whose ID starts with scene.hue_
#define EXCLUDE ""

// Which kinds of entities to show.
#define DOMAINS "light,switch,fan,cover,lock,scene,script,input_boolean,media_player,climate"

// Screen dims after this many seconds without a key press, and turns off after the second.
#define DIM_AFTER_S  20
#define OFF_AFTER_S  60

// How often to refresh states while the screen is on.
#define REFRESH_S    10
