// Cardputer Home Assistant remote
//
// Rooms and devices come straight from Home Assistant (your Areas), over the
// REST API with a long-lived token. Settings live in include/config.h.
//
// Keys
//   ; .        up / down (the arrow keys; Fn isn't needed)
//   Enter      open a room / toggle a device / activate a scene
//   , /        lights: dimmer / brighter   covers: close / open a step
//              speakers: volume down / up  thermostats: 0.5 degrees down / up
//   Tab        next room
//   1-9        toggle a favourite from any screen
//   a-z        search every device by name (Backspace deletes, Esc clears)
//   ` or Del   back
//   G0 button  refresh now

#include <M5Cardputer.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <vector>

#if __has_include("config.h")
#include "config.h"
#else
#error "Copy include/config.example.h to include/config.h and fill in your Wi-Fi and Home Assistant details."
#endif

#ifndef ROOM_ORDER
#define ROOM_ORDER ""
#endif
#ifndef FAVOURITES
#define FAVOURITES ""
#endif
#ifndef EXCLUDE
#define EXCLUDE ""
#endif
#ifndef DOMAINS
#define DOMAINS "light,switch,fan,cover,lock,scene,script,input_boolean,media_player,climate"
#endif
#ifndef DIM_AFTER_S
#define DIM_AFTER_S 20
#endif
#ifndef OFF_AFTER_S
#define OFF_AFTER_S 60
#endif
#ifndef REFRESH_S
#define REFRESH_S 10
#endif

// ---------------------------------------------------------------- data

struct Entity {
  String id, name, state, extra;
  int level = -1;  // light brightness %, cover position %, volume %, thermostat target x10
  String domain() const { return id.substring(0, id.indexOf('.')); }
};

struct Room {
  String name;
  std::vector<int> ents;  // indexes into entities
};

static std::vector<Entity> entities;
static std::vector<Room> rooms;   // rooms[0] is Favourites when FAVOURITES is set
static std::vector<int> favourites;

// ---------------------------------------------------------------- ui state

enum Screen { ROOMS, ROOM };
static Screen screen = ROOMS;
static int roomIdx = 0;
static int cursor = 0, scrollTop = 0;
static int roomsCursor = 0;
static String query;
static String toast;
static uint32_t toastUntil = 0;
static uint32_t lastKey = 0, lastRefresh = 0, refreshSoon = 0;
static bool loaded = false;
static int brightnessStage = 0;  // 0 on, 1 dim, 2 off

static M5Canvas canvas(&M5Cardputer.Display);

static const int W = 240, H = 135, HEADER = 20, ROW = 19, ROWS = 6;
static const uint16_t C_BG = 0x0000, C_FG = 0xFFFF, C_DIM = 0x8410, C_ON = 0xFEA0,
                      C_SEL = 0x2945, C_HEAD = 0x18E3, C_ERR = 0xF986, C_ACCENT = 0x5D1F;

static std::vector<String> splitList(const char* s) {
  std::vector<String> out;
  String cur;
  for (const char* p = s; ; ++p) {
    if (*p == ',' || *p == 0) {
      cur.trim();
      if (cur.length()) out.push_back(cur);
      cur = "";
      if (*p == 0) break;
    } else {
      cur += *p;
    }
  }
  return out;
}

static void showToast(const String& msg, uint32_t ms = 2500) {
  toast = msg;
  toastUntil = millis() + ms;
}

// ---------------------------------------------------------------- Home Assistant

static String haBase() {
  String u = HA_URL;
  while (u.endsWith("/")) u.remove(u.length() - 1);
  return u;
}

// POST to the HA REST API. Returns the HTTP status (negative on connection errors).
static int haPost(const String& path, const String& body, String* response = nullptr) {
  if (WiFi.status() != WL_CONNECTED) return -1;
  String url = haBase() + path;
  HTTPClient http;
  WiFiClient plain;
  WiFiClientSecure secure;
  bool ok;
  if (url.startsWith("https")) {
    secure.setInsecure();
    ok = http.begin(secure, url);
  } else {
    ok = http.begin(plain, url);
  }
  if (!ok) return -1;
  http.setTimeout(8000);
  http.setConnectTimeout(4000);
  http.addHeader("Authorization", String("Bearer ") + HA_TOKEN);
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(body);
  if (response && code > 0) *response = http.getString();
  http.end();
  return code;
}

static String errorText(int code) {
  if (code == 401) return "HA said 401: check HA_TOKEN";
  if (code == 404) return "HA said 404: check HA_URL";
  if (code < 0) return "Can't reach Home Assistant";
  return "HA error " + String(code);
}

// One template call returns every room with its devices as JSON:
// [[room, [[entity_id, name, state, level, extra], ...]], ...]
static const char TEMPLATE[] = R"J(
{%- set D = '__DOMAINS__'.split(',') -%}
{%- set ns = namespace(groups=[], seen=[], rooms=[]) -%}
{%- for a in areas() -%}
  {%- set ns.groups = ns.groups + [[area_name(a), area_entities(a)]] -%}
  {%- set ns.seen = ns.seen + area_entities(a) -%}
{%- endfor -%}
{%- set ns.groups = ns.groups + [['Other', states | selectattr('domain', 'in', D) | rejectattr('entity_id', 'in', ns.seen) | map(attribute='entity_id') | list]] -%}
{%- for g in ns.groups -%}
  {%- set r = namespace(e=[]) -%}
  {%- for s in states | selectattr('domain', 'in', D) | selectattr('entity_id', 'in', g[1]) | sort(attribute='name') -%}
    {%- set nm = s.name -%}
    {%- if nm | lower != g[0] | lower and (nm | lower).startswith(g[0] | lower ~ ' ') -%}{%- set nm = nm[g[0] | length:] | trim -%}{%- set nm = nm[:1] | upper ~ nm[1:] -%}{%- endif -%}
    {%- set at = s.attributes -%}
    {%- set lv = -1 -%}{%- set ex = '' -%}
    {%- if s.domain == 'light' and at.brightness is number -%}{%- set lv = (at.brightness / 2.55) | round | int -%}
    {%- elif s.domain == 'cover' and at.current_position is number -%}{%- set lv = at.current_position | int -%}
    {%- elif s.domain == 'media_player' -%}
      {%- if at.volume_level is number -%}{%- set lv = (at.volume_level * 100) | round | int -%}{%- endif -%}
      {%- set ex = at.media_title or '' -%}
    {%- elif s.domain == 'climate' -%}
      {%- if at.temperature is number -%}{%- set lv = (at.temperature * 10) | round | int -%}{%- endif -%}
      {%- if at.current_temperature is number -%}{%- set ex = at.current_temperature | string -%}{%- endif -%}
    {%- endif -%}
    {%- set r.e = r.e + [[s.entity_id, nm, s.state, lv, ex]] -%}
  {%- endfor -%}
  {%- if r.e -%}{%- set ns.rooms = ns.rooms + [[g[0], r.e]] -%}{%- endif -%}
{%- endfor -%}
{{ ns.rooms | to_json }}
)J";

static bool excluded(const String& id, const std::vector<String>& rules) {
  for (const auto& r : rules) {
    if (r.endsWith("*") ? id.startsWith(r.substring(0, r.length() - 1)) : id == r) return true;
  }
  return false;
}

static int orderOf(const String& room, const std::vector<String>& order) {
  for (size_t i = 0; i < order.size(); i++)
    if (order[i].equalsIgnoreCase(room)) return i;
  if (room == "Other") return 100000;
  return 1000;
}

static bool loadAll() {
  String tpl = TEMPLATE;
  tpl.replace("__DOMAINS__", DOMAINS);
  JsonDocument req;
  req["template"] = tpl;
  String body;
  serializeJson(req, body);

  String resp;
  int code = haPost("/api/template", body, &resp);
  if (code != 200) {
    showToast(errorText(code), 5000);
    return false;
  }
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, resp);
  resp = String();
  if (err) {
    showToast(String("Bad reply from HA: ") + err.c_str(), 5000);
    return false;
  }

  String keepRoom = (screen == ROOM && roomIdx < (int)rooms.size()) ? rooms[roomIdx].name : "";
  String keepEnt = (screen == ROOM && roomIdx < (int)rooms.size() && cursor < (int)rooms[roomIdx].ents.size())
                       ? entities[rooms[roomIdx].ents[cursor]].id : "";

  auto exclude = splitList(EXCLUDE);
  auto order = splitList(ROOM_ORDER);
  entities.clear();
  rooms.clear();
  for (JsonArray r : doc.as<JsonArray>()) {
    Room room;
    room.name = r[0].as<const char*>();
    for (JsonArray e : r[1].as<JsonArray>()) {
      Entity en;
      en.id = e[0].as<const char*>();
      if (excluded(en.id, exclude)) continue;
      en.name = e[1].as<const char*>();
      en.state = e[2].as<const char*>();
      en.level = e[3] | -1;
      en.extra = e[4] | "";
      entities.push_back(en);
      room.ents.push_back(entities.size() - 1);
    }
    if (!room.ents.empty()) rooms.push_back(room);
  }
  std::stable_sort(rooms.begin(), rooms.end(), [&](const Room& a, const Room& b) {
    int oa = orderOf(a.name, order), ob = orderOf(b.name, order);
    if (oa != ob) return oa < ob;
    return a.name.compareTo(b.name) < 0;
  });

  favourites.clear();
  for (const auto& id : splitList(FAVOURITES)) {
    for (size_t i = 0; i < entities.size(); i++)
      if (entities[i].id == id) { favourites.push_back(i); break; }
  }
  if (!favourites.empty()) {
    Room fav;
    fav.name = "Favourites";
    fav.ents = favourites;
    rooms.insert(rooms.begin(), fav);
  }

  // Stay on the same room and device after a refresh.
  if (screen == ROOM) {
    bool found = false;
    for (size_t i = 0; i < rooms.size() && !found; i++) {
      if (rooms[i].name != keepRoom) continue;
      roomIdx = i;
      found = true;
      cursor = std::min(cursor, (int)rooms[i].ents.size() - 1);
      for (size_t j = 0; j < rooms[i].ents.size(); j++)
        if (entities[rooms[i].ents[j]].id == keepEnt) cursor = j;
    }
    if (!found) { screen = ROOMS; cursor = 0; }
  }
  if (screen == ROOMS) cursor = std::min(cursor, std::max(0, (int)rooms.size() - 1));
  loaded = true;
  return true;
}

static bool callService(const String& domain, const String& service, JsonDocument& data) {
  String body;
  serializeJson(data, body);
  int code = haPost("/api/services/" + domain + "/" + service, body);
  if (code != 200) {
    showToast(errorText(code));
    return false;
  }
  return true;
}

// ---------------------------------------------------------------- actions

static bool isOn(const Entity& e) {
  const String& s = e.state;
  return s == "on" || s == "open" || s == "opening" || s == "playing" || s == "unlocked" ||
         s == "heat" || s == "cool" || s == "heat_cool" || s == "auto" || s == "dry" || s == "fan_only";
}

static void toggle(Entity& e) {
  String d = e.domain();
  JsonDocument data;
  data["entity_id"] = e.id;
  bool ok;
  if (d == "scene" || d == "script") {
    ok = callService(d, "turn_on", data);
    if (ok) showToast(e.name + (d == "scene" ? " activated" : " started"), 1500);
  } else if (d == "lock") {
    bool locked = e.state == "locked";
    ok = callService("lock", locked ? "unlock" : "lock", data);
    if (ok) e.state = locked ? "unlocking" : "locking";
  } else if (d == "cover") {
    ok = callService("cover", "toggle", data);
    if (ok) e.state = isOn(e) ? "closing" : "opening";
  } else if (d == "media_player") {
    ok = callService("media_player", "media_play_pause", data);
    if (ok) e.state = e.state == "playing" ? "paused" : "playing";
  } else if (d == "climate") {
    ok = callService("climate", e.state == "off" ? "turn_on" : "turn_off", data);
    if (ok) e.state = e.state == "off" ? "on" : "off";
  } else {
    bool on = e.state == "on";
    ok = callService("homeassistant", "toggle", data);
    if (ok) e.state = on ? "off" : "on";
  }
  refreshSoon = millis() + 800;
}

// dir is -1 (left) or +1 (right). Returns false when this device has nothing to adjust.
static bool adjust(Entity& e, int dir) {
  String d = e.domain();
  JsonDocument data;
  data["entity_id"] = e.id;
  if (d == "light") {
    if (dir < 0 && e.state != "on") return true;
    data["brightness_step_pct"] = dir * 10;
    if (callService("light", "turn_on", data)) {
      int base = e.state == "on" && e.level >= 0 ? e.level : 0;
      e.level = constrain(base + dir * 10, 1, 100);
      e.state = "on";
    }
  } else if (d == "cover") {
    if (e.level >= 0) {
      int pos = constrain(e.level + dir * 10, 0, 100);
      data["position"] = pos;
      if (callService("cover", "set_cover_position", data)) e.level = pos;
    } else {
      callService("cover", dir > 0 ? "open_cover" : "close_cover", data);
    }
  } else if (d == "media_player") {
    if (e.level >= 0) {
      int vol = constrain(e.level + dir * 5, 0, 100);
      data["volume_level"] = vol / 100.0;
      if (callService("media_player", "volume_set", data)) e.level = vol;
    } else {
      callService("media_player", dir > 0 ? "volume_up" : "volume_down", data);
    }
  } else if (d == "climate" && e.level >= 0) {
    int t = e.level + dir * 5;
    data["temperature"] = t / 10.0;
    if (callService("climate", "set_temperature", data)) e.level = t;
  } else {
    return false;
  }
  refreshSoon = millis() + 1200;
  return true;
}

// ---------------------------------------------------------------- drawing

struct Row {
  String left, right;
  uint16_t rightColor;
};

static String stateText(const Entity& e) {
  String d = e.domain();
  const String& s = e.state;
  if (s == "unavailable") return "offline";
  if (d == "scene") return "activate";
  if (d == "script") return s == "on" ? "running" : "run";
  if (d == "light" && s == "on" && e.level >= 0) return String(e.level) + "%";
  if (d == "cover" && e.level >= 0 && s != "closed") return String(e.level) + "%";
  if (d == "media_player" && (s == "playing" || s == "paused")) {
    String v = s == "playing" ? ">" : "||";
    if (e.level >= 0) v += " " + String(e.level);
    return v;
  }
  if (d == "climate") {
    String v;
    if (e.extra.length()) v = e.extra + String("\xC2\xB0");  // degree sign
    if (s != "off" && e.level >= 0) v += " > " + String(e.level / 10.0, e.level % 10 ? 1 : 0) + "\xC2\xB0";
    if (s == "off") v += v.length() ? " off" : "off";
    return v;
  }
  return s;
}

static uint16_t stateColor(const Entity& e) {
  if (e.state == "unavailable") return C_ERR;
  String d = e.domain();
  if (d == "scene" || d == "script") return e.state == "on" && d == "script" ? C_ON : C_ACCENT;
  return isOn(e) ? C_ON : C_DIM;
}

static std::vector<int> searchResults() {
  std::vector<int> out;
  String q = query;
  q.toLowerCase();
  for (size_t i = 0; i < entities.size(); i++) {
    String n = entities[i].name;
    n.toLowerCase();
    if (n.indexOf(q) >= 0) out.push_back(i);
  }
  return out;
}

// The devices the cursor is moving over right now (search results, or the open room).
static std::vector<int> currentEntities() {
  if (query.length()) return searchResults();
  if (screen == ROOM && roomIdx < (int)rooms.size()) return rooms[roomIdx].ents;
  return {};
}

static std::vector<Row> currentRows(String& title) {
  std::vector<Row> rows;
  if (query.length() || screen == ROOM) {
    title = query.length() ? "Search: " + query : rooms[roomIdx].name;
    auto ents = currentEntities();
    for (size_t i = 0; i < ents.size(); i++) {
      const Entity& e = entities[ents[i]];
      String left = e.name;
      if (!query.length() && screen == ROOM && roomIdx == 0 && !favourites.empty() && i < 9)
        left = String(i + 1) + " " + left;
      rows.push_back({left, stateText(e), stateColor(e)});
    }
  } else {
    title = "Home";
    for (const auto& r : rooms) {
      int on = 0;
      for (int i : r.ents) {
        String d = entities[i].domain();
        if ((d == "light" || d == "switch" || d == "fan" || d == "media_player") && isOn(entities[i])) on++;
      }
      rows.push_back({r.name, on ? String(on) + " on" : "", C_ON});
    }
  }
  return rows;
}

static String fit(const String& s, int maxW) {
  if (canvas.textWidth(s) <= maxW) return s;
  String t = s;
  while (t.length() && canvas.textWidth(t + "..") > maxW) t.remove(t.length() - 1);
  return t + "..";
}

static void drawHeader(const String& title) {
  canvas.fillRect(0, 0, W, HEADER, C_HEAD);
  canvas.setFont(&fonts::efontJA_14_b);
  canvas.setTextColor(C_FG);
  canvas.setTextDatum(middle_left);
  int bat = M5Cardputer.Power.getBatteryLevel();
  String right = (WiFi.status() == WL_CONNECTED ? "" : "no wifi  ") + (bat >= 0 ? String(bat) + "%" : String(""));
  int rw = canvas.textWidth(right);
  canvas.drawString(fit(title, W - rw - 14), 4, HEADER / 2);
  canvas.setTextDatum(middle_right);
  canvas.setTextColor(WiFi.status() == WL_CONNECTED ? C_DIM : C_ERR);
  canvas.drawString(right, W - 4, HEADER / 2);
}

static std::vector<String> nearby;  // filled when the configured Wi-Fi isn't found

static void scanNearby() {
  WiFi.disconnect();
  int n = WiFi.scanNetworks();
  nearby.clear();
  for (int i = 0; i < n && nearby.size() < 5; i++) {
    String ssid = WiFi.SSID(i);
    if (!ssid.length()) continue;
    bool dup = false;
    for (const auto& s : nearby) dup |= s == ssid;
    if (!dup) nearby.push_back(ssid);
  }
  WiFi.scanDelete();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

static const char* wifiText() {
  switch (WiFi.status()) {
    case WL_CONNECTED: return "Loading rooms...";
    case WL_NO_SSID_AVAIL: return "Wi-Fi " WIFI_SSID " not found";
    case WL_CONNECT_FAILED: return "Wi-Fi password refused";
    default: return "Connecting to Wi-Fi...";
  }
}

static void draw() {
  canvas.fillScreen(C_BG);
  String title;
  if (!loaded) {
    drawHeader("Home Assistant");
    canvas.setFont(&fonts::efontJA_14);
    canvas.setTextDatum(middle_center);
    canvas.setTextColor(C_DIM);
    if (WiFi.status() == WL_NO_SSID_AVAIL && !nearby.empty()) {
      // Show what the Cardputer can see, in quotes so stray spaces show up.
      canvas.drawString(fit(wifiText(), W - 8), W / 2, HEADER + 12);
      canvas.setTextDatum(middle_left);
      canvas.drawString("2.4 GHz networks it can see:", 6, HEADER + 30);
      canvas.setTextColor(C_FG);
      for (size_t i = 0; i < nearby.size(); i++)
        canvas.drawString(fit("\"" + nearby[i] + "\"", W - 12), 10, HEADER + 47 + i * 16);
    } else {
      canvas.drawString(wifiText(), W / 2, H / 2 + 8);
    }
  } else {
    auto rows = currentRows(title);
    drawHeader(title);
    if (cursor < scrollTop) scrollTop = cursor;
    if (cursor >= scrollTop + ROWS) scrollTop = cursor - ROWS + 1;
    canvas.setFont(&fonts::efontJA_14);
    for (int i = 0; i < ROWS && scrollTop + i < (int)rows.size(); i++) {
      const Row& r = rows[scrollTop + i];
      int y = HEADER + 1 + i * ROW;
      bool sel = scrollTop + i == cursor;
      if (sel) canvas.fillRoundRect(2, y, W - 8, ROW - 1, 4, C_SEL);
      canvas.setTextDatum(middle_right);
      canvas.setTextColor(r.rightColor);
      String right = fit(r.right, 90);
      int rw = canvas.textWidth(right);
      canvas.drawString(right, W - 12, y + ROW / 2);
      canvas.setTextDatum(middle_left);
      canvas.setTextColor(C_FG);
      canvas.drawString(fit(r.left, W - 26 - rw), 8, y + ROW / 2);
    }
    if (rows.empty()) {
      canvas.setTextDatum(middle_center);
      canvas.setTextColor(C_DIM);
      canvas.drawString(query.length() ? "No matches" : "Nothing here", W / 2, H / 2 + 8);
    }
    // Scrollbar
    if ((int)rows.size() > ROWS) {
      int track = H - HEADER - 4;
      int h = std::max(8, track * ROWS / (int)rows.size());
      int y = HEADER + 2 + (track - h) * scrollTop / ((int)rows.size() - ROWS);
      canvas.fillRoundRect(W - 4, y, 3, h, 1, C_DIM);
    }
  }
  if (toast.length() && millis() < toastUntil) {
    canvas.setFont(&fonts::efontJA_14);
    String t = fit(toast, W - 20);
    int tw = canvas.textWidth(t) + 14;
    canvas.fillRoundRect((W - tw) / 2, H - 24, tw, 20, 6, toast.startsWith("HA") || toast.startsWith("Can't") || toast.startsWith("Bad") ? C_ERR : C_ACCENT);
    canvas.setTextColor(C_BG);
    canvas.setTextDatum(middle_center);
    canvas.drawString(t, W / 2, H - 14);
  }
  canvas.pushSprite(0, 0);
}

// ---------------------------------------------------------------- input

static void back() {
  if (query.length()) {
    query = "";
    cursor = screen == ROOM ? 0 : roomsCursor;
  } else if (screen == ROOM) {
    screen = ROOMS;
    cursor = roomIdx;
  }
  scrollTop = 0;
}

static void moveCursor(int d) {
  String t;
  int n = currentRows(t).size();
  if (n == 0) return;
  cursor = (cursor + d + n) % n;
}

static void openRoom(int i) {
  if (i < 0 || i >= (int)rooms.size()) return;
  screen = ROOM;
  roomIdx = i;
  cursor = 0;
  scrollTop = 0;
}

// Older M5Cardputer releases report Backspace as `del` and have no `backspace` or `esc`
// fields, so read them only when they exist.
template <typename T> static auto backspaceOf(const T& k, int) -> decltype(k.backspace, bool()) { return k.backspace || k.del; }
template <typename T> static bool backspaceOf(const T& k, long) { return k.del; }
template <typename T> static auto escOf(const T& k, int) -> decltype(k.esc, bool()) { return k.esc; }
template <typename T> static bool escOf(const T&, long) { return false; }

static void handleKeys(Keyboard_Class::KeysState& k, bool repeat) {
  // The arrows are the ; . , / keys; with Fn held some library versions report them
  // as up/down/left/right instead, which this ignores (Fn isn't needed).
  bool up = false, down = false, left = false, right = false, esc = escOf(k, 0);
  bool backspace = backspaceOf(k, 0);
  String typed;
  for (char c : k.word) {
    switch (c) {
      case ';': up = true; break;
      case '.': down = true; break;
      case ',': left = true; break;
      case '/': right = true; break;
      case '`': esc = true; break;
      default: typed += c;
    }
  }
  if (up) moveCursor(-1);
  if (down) moveCursor(1);
  if (repeat) return;  // only arrows repeat while held

  bool inList = query.length() || screen == ROOM;
  if (left || right) {
    if (inList) {
      auto ents = currentEntities();
      if (cursor < (int)ents.size() && !adjust(entities[ents[cursor]], right ? 1 : -1) && left) back();
    } else if (right) {
      roomsCursor = cursor;
      openRoom(cursor);
    }
  }
  if (esc) back();
  if (backspace) {
    if (query.length()) {
      query.remove(query.length() - 1);
      cursor = 0;
      scrollTop = 0;
      if (!query.length()) back();
    } else {
      back();
    }
  }
  if (k.tab && !rooms.empty()) {
    query = "";
    openRoom(screen == ROOM ? (roomIdx + 1) % rooms.size() : 0);
  }
  if (k.enter) {
    if (inList) {
      auto ents = currentEntities();
      if (cursor < (int)ents.size()) toggle(entities[ents[cursor]]);
    } else {
      roomsCursor = cursor;
      openRoom(cursor);
    }
  }
  for (char c : typed) {
    if (c >= '1' && c <= '9' && !query.length()) {
      int i = c - '1';
      if (i < (int)favourites.size()) toggle(entities[favourites[i]]);
      else showToast("No favourite " + String(c) + " (set FAVOURITES)");
      continue;
    }
    if (c == ' ' && !query.length()) continue;
    if (isalnum((unsigned char)c) || c == ' ' || c == '-') {
      if (!query.length()) roomsCursor = screen == ROOMS ? cursor : roomsCursor;
      query += (char)tolower(c);
      cursor = 0;
      scrollTop = 0;
    }
  }
}

static void setStage(int stage) {
  if (stage == brightnessStage) return;
  brightnessStage = stage;
  M5Cardputer.Display.setBrightness(stage == 0 ? 120 : stage == 1 ? 20 : 0);
  if (stage == 2) M5Cardputer.Display.sleep(); else M5Cardputer.Display.wakeup();
}

// ---------------------------------------------------------------- main

void setup() {
  auto cfg = M5.config();
  M5Cardputer.begin(cfg, true);
  // Landscape. Newer M5GFX already turns the Cardputer's panel, so rotation 0 is
  // landscape there; older releases need 1. Pick whichever makes it wide.
  M5Cardputer.Display.setRotation(0);
  if (M5Cardputer.Display.width() < M5Cardputer.Display.height()) M5Cardputer.Display.setRotation(1);
  M5Cardputer.Display.setBrightness(120);
  canvas.setColorDepth(16);
  canvas.createSprite(W, H);

  WiFi.mode(WIFI_STA);
  WiFi.setHostname("cardputer-remote");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  draw();
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
    delay(200);
    M5Cardputer.update();
  }
  if (WiFi.status() != WL_CONNECTED) showToast("No Wi-Fi: check WIFI_SSID / PASSWORD", 8000);
  draw();
  if (WiFi.status() == WL_CONNECTED) loadAll();
  lastRefresh = lastKey = millis();
  draw();
}

void loop() {
  M5Cardputer.update();
  uint32_t now = millis();
  static uint32_t pressedAt = 0, lastRepeat = 0;
  bool redraw = false;

  if (M5Cardputer.Keyboard.isChange() && M5Cardputer.Keyboard.isPressed()) {
    pressedAt = lastRepeat = now;
    lastKey = now;
    if (brightnessStage != 0) {
      setStage(0);  // the first key press only wakes the screen
      refreshSoon = now;
    } else {
      handleKeys(M5Cardputer.Keyboard.keysState(), false);
    }
    redraw = true;
  } else if (M5Cardputer.Keyboard.isPressed() && now - pressedAt > 400 && now - lastRepeat > 90) {
    lastRepeat = lastKey = now;
    handleKeys(M5Cardputer.Keyboard.keysState(), true);
    redraw = true;
  }

  if (M5Cardputer.BtnA.wasPressed()) {
    lastKey = now;
    setStage(0);
    refreshSoon = now;
  }

  uint32_t idle = (now - lastKey) / 1000;
  setStage(idle >= OFF_AFTER_S ? 2 : idle >= DIM_AFTER_S ? 1 : 0);

  if (WiFi.status() != WL_CONNECTED) {
    static uint32_t lastTry = 0, lastScan = 0;
    if (WiFi.status() == WL_NO_SSID_AVAIL && (!lastScan || now - lastScan > 30000)) {
      lastScan = lastTry = now;
      scanNearby();
      redraw = true;
    } else if (now - lastTry > 10000) {
      lastTry = now;
      WiFi.reconnect();
    }
  } else if (brightnessStage < 2 &&
             ((refreshSoon && now >= refreshSoon) || now - lastRefresh > (uint32_t)REFRESH_S * 1000 || !loaded)) {
    refreshSoon = 0;
    lastRefresh = now;
    loadAll();
    redraw = true;
  }

  static bool toastShown = false;
  bool toastNow = toast.length() && now < toastUntil;
  if (toastNow != toastShown) {
    toastShown = toastNow;
    redraw = true;
  }
  static uint32_t lastHeader = 0;
  if (now - lastHeader > (loaded ? 30000u : 1000u)) {  // battery, Wi-Fi and the loading message
    lastHeader = now;
    redraw = true;
  }

  if (redraw && brightnessStage < 2) draw();
  delay(10);
}
