// NDSM home dashboard: a small server with no dependencies (Node 18+).
// It serves the iPad web app and proxies the outside data sources, so the iPad
// never runs into CORS problems and the Home Assistant token stays off the iPad.
//
//   node server.js            -> http://<this-machine>:8080
//   MOCK=1 node server.js     -> fake ferry/weather data (for offline testing)

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const IN_ADDON = Boolean(process.env.SUPERVISOR_TOKEN);
// Config: $CONFIG_PATH, else (as a Home Assistant add-on) /config/config.json, which is
// created from the example on first start; else ./config.json, else the example.
const CONFIG_PATH = (() => {
  if (process.env.CONFIG_PATH) return process.env.CONFIG_PATH;
  if (IN_ADDON) {
    const p = '/config/config.json';
    if (!fs.existsSync(p)) fs.copyFileSync(path.join(ROOT, 'config.example.json'), p);
    return p;
  }
  return fs.existsSync(path.join(ROOT, 'config.json')) ? path.join(ROOT, 'config.json') : path.join(ROOT, 'config.example.json');
})();
const config = (() => {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); }
  catch (e) {
    console.error(`\n${CONFIG_PATH} has an error, so the dashboard can't start:\n  ${e.message}\n` +
      'Usually a missing or extra comma, or a missing quote, near that position.\n');
    process.exit(1);
  }
})();
const MOCK = process.env.MOCK === '1';
const PORT = Number(process.env.PORT || config.port || 8080);
const TZ = 'Europe/Amsterdam';

// ---------------------------------------------------------------- helpers
const cache = new Map();
// Fingerprint of the code the dashboard runs, so open iPads reload themselves after an update.
const BUILD = (() => {
  const h = require('crypto').createHash('sha1');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    .forEach((f) => (f.isDirectory() ? walk(path.join(d, f.name)) : h.update(f.name).update(fs.readFileSync(path.join(d, f.name)))));
  try { h.update(fs.readFileSync(__filename)); walk(path.join(__dirname, 'public')); } catch {}
  return h.digest('hex').slice(0, 12);
})();

async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function getJSON(url, { timeout = 10000, ...opts } = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

async function getText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.text();
}

// OVapi gives local Amsterdam times without a zone ("2026-12-06T10:05:00").
function amsterdamToISO(local) {
  if (!local) return null;
  const asUTC = new Date(local + 'Z');
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(asUTC).reduce((o, p) => ((o[p.type] = p.value), o), {});
  const shown = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offset = shown - asUTC.getTime();
  return new Date(asUTC.getTime() - offset).toISOString();
}

// ---------------------------------------------------------------- ferries (OVapi, GVB realtime)
const OV = 'http://v0.ovapi.nl'; // OVapi's HTTPS certificate doesn't match its hostname

// OVapi timing point code(s) of the ferry stop. OVapi no longer lists GVB's
// ferry lines or stops, so the stop can't be looked up by name; the NDSM pier
// is 30009902. config.ferry.timingPointCodes overrides it.
const NDSM_TIMING_POINTS = ['30009902'];
function ferryTimingPoints() {
  const pinned = config.ferry?.timingPointCodes;
  return (pinned && pinned.length ? pinned : NDSM_TIMING_POINTS).map(String);
}

// Boats home: the piers the NDSM ferries leave from (Centraal Station 30009903, F4; Pontsteiger
// 30009900, F7). Only departures heading to NDSM are kept, as Pontsteiger also has F6 to Distelweg.
// config.ferry.homeTimingPointCodes overrides them.
const HOME_TIMING_POINTS = ['30009903', '30009900'];
function homeTimingPoints() {
  const pinned = config.ferry?.homeTimingPointCodes;
  return (pinned && pinned.length ? pinned : HOME_TIMING_POINTS).map(String);
}

// dir 'home': boats to NDSM from the other side; anything else: boats leaving NDSM
async function ferries(dir) {
  const home = dir === 'home';
  if (MOCK) return mockFerries(home);
  return cached(home ? 'ferries-home' : 'ferries', 25e3, async () => {
    const tpcs = home ? homeTimingPoints() : ferryTimingPoints();
    const data = await getJSON(`${OV}/tpc/${tpcs.join(',')}`);
    if (!Object.values(data).some((tp) => tp && tp.Stop)) {
      throw new Error(`OVapi has no stop for timing point ${tpcs.join(', ')}; check ferry.timingPointCodes`);
    }
    const now = Date.now();
    const deps = [];
    const seen = new Set();
    const messages = new Map();
    for (const tp of Object.values(data)) {
      // GVB service messages (diversions, cancellations, storms) for this stop
      for (const m of Object.values(tp.GeneralMessages || {})) {
        const text = (m.MessageContent || m.Message || '').trim();
        const ends = m.MessageEndTime ? Date.parse(amsterdamToISO(String(m.MessageEndTime).slice(0, 19))) : null;
        if (text && (!ends || ends > now)) messages.set(text, { text, level: 'warn', source: 'GVB' });
      }
      for (const p of Object.values(tp.Passes || {})) {
        if (p.TransportType && p.TransportType !== 'BOAT') continue;
        if (p.JourneyStopType === 'LAST') continue; // arriving here, not departing
        if (home && !/ndsm/i.test(p.DestinationName50 || '')) continue;
        const expected = amsterdamToISO(p.ExpectedDepartureTime || p.ExpectedArrivalTime);
        const planned = amsterdamToISO(p.TargetDepartureTime || p.TargetArrivalTime);
        if (!expected || new Date(expected).getTime() < now - 60e3) continue;
        const key = `${p.LinePublicNumber}|${planned}|${p.DestinationName50}`;
        if (seen.has(key)) continue;
        seen.add(key);
        deps.push({
          line: p.LinePublicNumber || p.LinePlanningNumber,
          destination: p.DestinationName50,
          ...(home ? { from: tp.Stop.TimingPointName } : {}),
          expected, planned,
          status: p.TripStopStatus, // PLANNED, DRIVING, ARRIVED, PASSED, CANCEL...
          cancelled: p.TripStopStatus === 'CANCEL',
          realtime: p.TripStopStatus === 'DRIVING' || p.TripStopStatus === 'ARRIVED',
        });
      }
    }
    deps.sort((a, b) => a.expected.localeCompare(b.expected));
    // everything OVapi gives (the timetable sheet shows the rest of the night), not just the next few
    return { updated: new Date().toISOString(), departures: deps, alerts: [...messages.values(), ...derivedAlerts(deps)] };
  });
}

// Alerts we can work out from the departures: cancellations and big delays in the next hour.
function derivedAlerts(deps) {
  const soon = deps.filter((d) => new Date(d.expected) - Date.now() < 60 * 60e3);
  const out = [];
  const cancelled = soon.filter((d) => d.cancelled);
  if (cancelled.length) {
    out.push({ level: 'warn', text: `${cancelled.length === 1 ? 'Cancelled' : cancelled.length + ' cancelled'}: ` +
      cancelled.slice(0, 3).map((d) => `${d.line} ${fmtLocal(d.planned)}`).join(', ') });
  }
  const late = soon.filter((d) => !d.cancelled && (new Date(d.expected) - new Date(d.planned)) >= 5 * 60e3);
  if (late.length) {
    const worst = Math.max(...late.map((d) => Math.round((new Date(d.expected) - new Date(d.planned)) / 60e3)));
    out.push({ level: 'info', text: `${[...new Set(late.map((d) => d.line))].join(' & ')} running late, up to ${worst} min` });
  }
  return out;
}
const fmtLocal = (iso) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', timeZone: TZ });

// ---------------------------------------------------------------- weather (Open-Meteo + Buienradar)
async function weather() {
  if (MOCK) return mockWeather();
  const { lat, lon } = config.location;
  return cached('weather', 5 * 60e3, async () => {
    const q = new URLSearchParams({
      latitude: lat, longitude: lon, timezone: TZ,
      current: 'temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,relative_humidity_2m',
      hourly: 'temperature_2m,precipitation_probability,precipitation,weather_code,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant',
      minutely_15: 'precipitation',
      forecast_minutely_15: '8',
      forecast_hours: '13',
      forecast_days: '7',
      wind_speed_unit: 'kmh',
    });
    const w = await getJSON(`https://api.open-meteo.com/v1/forecast?${q}`);
    let rain;
    try { rain = await buienradarRain(); }
    catch (e) {
      // fall back to Open-Meteo's 15-minute forecast
      rain = {
        source: 'Open-Meteo',
        stepMinutes: 15,
        points: w.minutely_15.time.map((t, i) => ({ time: amsterdamToISO(t + ':00'), mmh: (w.minutely_15.precipitation[i] || 0) * 4 })),
      };
    }
    return {
      updated: new Date().toISOString(),
      current: w.current,
      hourly: w.hourly.time.map((t, i) => ({
        time: amsterdamToISO(t + ':00'), temp: w.hourly.temperature_2m[i],
        pop: w.hourly.precipitation_probability[i], code: w.hourly.weather_code[i], isDay: w.hourly.is_day[i],
      })),
      today: {
        max: w.daily.temperature_2m_max[0], min: w.daily.temperature_2m_min[0],
        sunrise: amsterdamToISO(w.daily.sunrise[0] + ':00'), sunset: amsterdamToISO(w.daily.sunset[0] + ':00'),
      },
      // 7-day forecast, for the sheet behind the weather tile
      days: w.daily.time.map((d, i) => ({
        date: d, code: w.daily.weather_code[i], max: w.daily.temperature_2m_max[i], min: w.daily.temperature_2m_min[i],
        pop: w.daily.precipitation_probability_max[i], rain: w.daily.precipitation_sum[i],
        wind: w.daily.wind_speed_10m_max[i], gusts: w.daily.wind_gusts_10m_max[i], windDir: w.daily.wind_direction_10m_dominant[i],
        sunrise: amsterdamToISO(w.daily.sunrise[i] + ':00'), sunset: amsterdamToISO(w.daily.sunset[i] + ':00'),
      })),
      rain,
    };
  });
}

// Buienradar: 5-minute radar nowcast for the next 2 hours. Lines look like "077|10:05".
async function buienradarRain() {
  const { lat, lon } = config.location;
  const txt = await getText(`https://gpsgadget.buienradar.nl/data/raintext?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
  let prevMin = -1, dayShift = 0;
  const points = txt.trim().split(/\r?\n/).map((line) => {
    const [v, hhmm] = line.split('|');
    const [h, m] = hhmm.trim().split(':').map(Number);
    const mins = h * 60 + m;
    if (mins < prevMin) dayShift = 1; // crossed midnight
    prevMin = mins;
    const d = new Date(today + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + dayShift);
    const local = d.toISOString().slice(0, 10) + `T${hhmm.trim()}:00`;
    const val = Number(v);
    return { time: amsterdamToISO(local), mmh: val === 0 ? 0 : Math.round(Math.pow(10, (val - 109) / 32) * 100) / 100 };
  });
  if (!points.length) throw new Error('empty Buienradar response');
  return { source: 'Buienradar', stepMinutes: 5, points };
}

// ---------------------------------------------------------------- smart home (Home Assistant or demo)
const ha = { ...(config.homeAssistant || {}) };
// (a Music Assistant token pasted here by mistake doesn't count: Home Assistant would refuse it)
const hasOwnToken = ha.token && !String(ha.token).startsWith('PASTE') && ha.token !== config.musicAssistant?.token;
// As an add-on, talk to Home Assistant through the Supervisor: no token needed.
if (IN_ADDON && !hasOwnToken) { ha.url = 'http://supervisor/core'; ha.token = process.env.SUPERVISOR_TOKEN; }
const HA_LIVE = Boolean(ha.url && ha.token && !String(ha.token).startsWith('PASTE'));
const tiles = config.tiles || [];
const music = config.music || [];
const musicStart = config.musicStart || [];
// Music started outside Music Assistant (Spotify Connect, AirPlay from a phone) shows on the speaker's own
// entity, not on Music Assistant's. "nowPlayingFrom" lists those entities (default: sourceEntity); when
// Music Assistant isn't playing there and one of them is, the panel shows and controls that one instead.
const nativeOf = (m) => (Array.isArray(m.nowPlayingFrom) ? m.nowPlayingFrom : m.nowPlayingFrom ? [m.nowPlayingFrom] : m.sourceEntity ? [m.sourceEntity] : []);
const musicEntities = [...new Set(music.flatMap((m) => [m.entity, m.sourceEntity, ...nativeOf(m)].filter(Boolean)))];
const playingVia = new Map(); // MA entity -> native entity that's playing right now
// a tile can drive several entities at once ("entities": [...], e.g. three lamps or two blinds)
const members = (t) => (Array.isArray(t.entities) && t.entities.length ? t.entities : [t.entity]);
// Indoor temperature next to "Home": "indoorTemperature" in config.json (one sensor or a list), e.g. the
// HomePods' sensors. Without it, any temperature sensor with "HomePod" in its name or ID is used.
function indoorEntities() {
  const c = config.indoorTemperature;
  return (Array.isArray(c) ? c : c ? [c] : []).filter((e) => typeof e === 'string' && e.startsWith('sensor.'));
}
function indoorTemp(all) {
  const ids = indoorEntities();
  const isTemp = (s) => s && s.attributes?.device_class === 'temperature' && Number.isFinite(parseFloat(s.state));
  const picked = ids.length ? ids.map((e) => all[e]).filter(isTemp)
    : Object.values(all).filter((s) => isTemp(s) && s.entity_id.startsWith('sensor.') && /homepod/i.test(s.entity_id + ' ' + (s.attributes.friendly_name || '')));
  if (!picked.length) return null;
  const toC = (s) => (/F/.test(s.attributes.unit_of_measurement || '') ? (parseFloat(s.state) - 32) / 1.8 : parseFloat(s.state));
  const rooms = picked.map((s) => ({ name: String(s.attributes.friendly_name || s.entity_id).replace(/\s*temperature$/i, ''), temp: Math.round(toC(s) * 10) / 10 }));
  return { temp: Math.round((rooms.reduce((a, r) => a + r.temp, 0) / rooms.length) * 10) / 10, rooms };
}

// 3D printer tiles: "printer": "p2s" reads the Bambu Lab integration's entities (sensor.p2s_…)
const printerIds = (p) => ({
  nozzle: `sensor.${p}_nozzle_temperature`, nozzleTarget: `sensor.${p}_nozzle_target_temperature`,
  bed: `sensor.${p}_bed_temperature`, bedTarget: `sensor.${p}_bed_target_temperature`, chamber: `sensor.${p}_chamber_temperature`,
  task: `sensor.${p}_task_name`, light: `light.${p}_chamber_light`, hms: `binary_sensor.${p}_hms_errors`, error: `binary_sensor.${p}_print_error`,
  humidity: `sensor.${p}_ams_humidity`, cover: `image.${p}_cover_image`, camera: `camera.${p}_camera`, external: `sensor.${p}_external_spool_external_spool`,
  trays: [1, 2, 3, 4].map((i) => `sensor.${p}_ams_tray_${i}`),
  end: `sensor.${p}_end_time`,
});
const printerEntities = (t) => (typeof t.printer === 'string' && /^[a-z0-9_]+$/.test(t.printer) ? Object.values(printerIds(t.printer)).flat() : []);
const allowed = new Set([...tiles.filter((t) => t.kind !== 'appliance').flatMap(members), ...musicEntities,
  ...tiles.flatMap(printerEntities).filter((e) => e.startsWith('light.'))]);
// entities the dashboard may read (appliance tiles also read a remaining-time sensor)
// appliance controls (e.g. the LG washer): { operation, remoteStart, delayedEnd, readyAt } entity IDs
const ctl = (t) => (t.kind === 'appliance' && t.controls && typeof t.controls === 'object' ? t.controls : null);
// purifier tiles: { "sensors": { "pm25": "sensor.…", "allergen": "sensor.…" } } shown alongside the fan
const readings = (t) => (t.kind === 'purifier' && t.sensors && typeof t.sensors === 'object' ? t.sensors : null);
const readable = new Set([...tiles.flatMap((t) => [...members(t), t.remainingEntity, t.totalEntity, t.doneEvent, t.progressEntity, ...(t.layerEntities || []), ...printerEntities(t),
  ...Object.values(ctl(t) || {}), ...Object.values(readings(t) || {})].filter((e) => typeof e === 'string')), ...musicEntities, ...indoorEntities()]);
const demoStart = Date.now();
const demoWasher = {}; // demo: entity -> 'pause' | 'reserved' after Pause / Ready by
const demoState = Object.fromEntries(tiles.flatMap((t) => members(t).map((e) => [e, demoInitial(t)])));
// demo blinds get names like Home Assistant's ("Living room blinds left")
for (const [e, s] of Object.entries(demoState)) if (e.startsWith('cover.')) {
  const n = e.split('.')[1].replace(/_/g, ' ');
  s.attributes.friendly_name = n[0].toUpperCase() + n.slice(1);
}
// demo: the first two speakers play the same song together (like KEF + Bathroom over AirPlay); DEMO_MUSIC_IDLE=1 starts with nothing playing
music.forEach((m, i) => {
  demoState[m.entity] = i < 2 && !process.env.DEMO_MUSIC_IDLE
    ? { state: 'playing', attributes: { media_title: 'Holocene', media_artist: 'Bon Iver', media_album_name: 'Bon Iver, Bon Iver', volume_level: i === 0 ? 0.35 : 0.25, is_volume_muted: false,
        group_members: music.slice(0, 2).map((x) => x.entity), media_duration: 336, media_position: 80, media_position_updated_at: new Date().toISOString() } }
    : { state: 'idle', attributes: { volume_level: 0.3, is_volume_muted: false } };
  if (m.sourceEntity) demoState[m.sourceEntity] = { state: 'on', attributes: {} };
  if (/kef/i.test(m.sourceEntity || m.entity)) Object.assign(demoState[m.sourceEntity || m.entity].attributes, { source: 'wifi', source_list: ['wifi', 'bluetooth', 'tv', 'optic', 'coaxial', 'analog'] });
});
const artPaths = new Map(); // entity -> HA artwork path, for /api/art

function demoInitial(t) {
  const d = t.entity.split('.')[0];
  if (t.kind === 'appliance') return { state: 'running', attributes: {} };
  if (t.kind === 'purifier') return { state: 'on', attributes: { preset_modes: ['auto', 'medium', 'turbo', 'sleep'], preset_mode: 'auto' } };
  if (d === 'climate') return { state: 'heat', attributes: { current_temperature: 20.5, temperature: 21 } };
  if (d === 'sensor') return { state: t.demoValue ?? '21.3', attributes: { unit_of_measurement: t.unit || '°C' } };
  if (d === 'cover') return { state: 'open', attributes: { current_position: 100, supported_features: 15 } };
  if (d === 'lock') return { state: 'locked', attributes: {} };
  if (d === 'scene' || d === 'script') return { state: 'idle', attributes: {} };
  if (d === 'light') {
    // demo lights: alternate between a colour bulb, a dimmable bulb and a plain plug
    const i = tiles.indexOf(t) % 3;
    const modes = [['color_temp', 'xy'], ['brightness'], ['onoff']][i];
    return { state: i === 2 ? 'off' : 'on', attributes: { supported_color_modes: modes, ...(i < 2 ? { brightness: 150 } : {}),
      ...(i === 0 ? { color_mode: 'color_temp', color_temp_kelvin: 2700, min_color_temp_kelvin: 2000, max_color_temp_kelvin: 6535 } : {}),
      ...(t.icon === 'sparkles' ? { supported_color_modes: ['color_temp', 'xy'], effect: null, effect_list: ['off', 'candle', 'fire', 'prism', 'sparkle', 'opal', 'glisten', 'underwater', 'cosmos', 'sunbeam', 'enchant'] } : {}) } };
  }
  return { state: Math.random() > 0.5 ? 'on' : 'off', attributes: {} };
}

async function haFetch(p, opts = {}) {
  return getJSON(ha.url.replace(/\/$/, '') + p, {
    ...opts,
    headers: { Authorization: `Bearer ${ha.token}`, 'Content-Type': 'application/json' },
  });
}

// Room for each tile: "room" in config.json, else the device's area in Home Assistant.
async function haAreas() {
  if (!HA_LIVE) return {};
  return cached('ha-areas', 10 * 60e3, async () => {
    const ids = tiles.filter((t) => !t.room).map((t) => t.entity);
    if (!ids.length) return {};
    const template = `{% for e in ${JSON.stringify(ids)} %}{{ e }}|{{ area_name(e) or '' }}\n{% endfor %}`;
    const r = await fetch(ha.url.replace(/\/$/, '') + '/api/template', {
      method: 'POST', body: JSON.stringify({ template }), signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${ha.token}`, 'Content-Type': 'application/json' },
    });
    if (!r.ok) return {};
    return Object.fromEntries((await r.text()).trim().split('\n').map((l) => l.split('|')).filter((x) => x[1]));
  }).catch(() => ({}));
}

async function homeState() {
  let states, indoor;
  if (HA_LIVE) {
    const all = await haFetch('/api/states');
    states = Object.fromEntries(all.filter((s) => readable.has(s.entity_id)).map((s) => [s.entity_id, s]));
    indoor = indoorTemp(Object.fromEntries(all.map((s) => [s.entity_id, s])));
  } else {
    states = demoState;
    indoor = { temp: 21.4, rooms: [{ name: 'Living room HomePod', temp: 20.8 }, { name: 'Bathroom HomePod', temp: 22.0 }] };
    // demo washer: 12 minutes left when the server starts, then finishes
    for (const t of tiles.filter((x) => x.kind === 'appliance')) {
      const mins = Number(process.env.DEMO_WASH_MIN ?? 12);
      const left = Math.max(0, mins - Math.floor((Date.now() - demoStart) / 60e3));
      // like the LG washer: "end" for a moment, then straight to power_off, with a "complete" event
      states[t.entity] = { state: left > 0 ? 'running' : t.doneEvent ? 'power_off' : 'end', attributes: {} };
      if (ctl(t)) {
        // demo washer: Remote Start on, and Start / Pause change the status
        const c = ctl(t), op = demoWasher[t.entity];
        if (op) states[t.entity] = { state: op, attributes: {} };
        if (c.remoteStart) states[c.remoteStart] = { state: 'on', attributes: {} };
        if (c.readyAt) states[c.readyAt] = op === 'reserved' ? { state: new Date(Date.now() + demoWasher.hours * 3600e3).toISOString(), attributes: {} } : { state: 'unknown', attributes: {} };
      }
      if (t.doneEvent) states[t.doneEvent] = left > 0 ? { state: 'unknown', attributes: {} }
        : { state: new Date(demoStart + mins * 60e3).toISOString(), attributes: { event_type: (t.doneEventTypes || ['done'])[0] } };
      // like the LG washer: remaining time is the finish time; total time is the whole programme in minutes
      if (t.remainingEntity) states[t.remainingEntity] = left > 0 ? { state: new Date(demoStart + mins * 60e3).toISOString(), attributes: { device_class: 'timestamp' } } : { state: 'unknown', attributes: {} };
      if (t.totalEntity) states[t.totalEntity] = { state: String(Math.max(mins, 1) + 20), attributes: { unit_of_measurement: 'min' } };
    }
  }
  const areas = await haAreas();
  return {
    mode: HA_LIVE ? 'live' : 'demo',
    indoor,
    musicError: musicError && Date.now() - musicError.at < 60e3 ? musicError.text : null,
    music: music.map((m) => {
      let a = states[m.entity]?.attributes || {}, state = states[m.entity]?.state ?? 'unavailable';
      // Music Assistant has nothing on (or only a title-less stream): look at the speaker's own entity
      const maBusy = (state === 'playing' || state === 'paused') && a.media_title;
      const via = maBusy ? null : nativeOf(m).find((e) => ['playing', 'paused'].includes(states[e]?.state) && (states[e].state === 'playing' || states[e].attributes?.media_title));
      if (via) { a = { ...states[via].attributes, group_members: a.group_members, source_list: a.source_list }; state = states[via].state; playingVia.set(m.entity, via); }
      else playingVia.delete(m.entity);
      // inputs can come from a separate entity (e.g. the KEF Connector while Music Assistant plays)
      const src = m.sourceEntity ? states[m.sourceEntity]?.attributes || {} : a;
      if (a.entity_picture) artPaths.set(m.entity, a.entity_picture);
      return {
        ...m,
        // shown after the artist: "via Apple Music" (Apple's own entities call it "Music"), else "via AirPlay"
        state, via: via ? ({ Music: 'Apple Music' }[a.app_name] || a.app_name || 'AirPlay') : undefined,
        title: a.media_title, artist: a.media_artist, album: a.media_album_name, app: a.app_name,
        source: src.source, sources: src.source_list || [],
        // the speaker's own power (the KEF Connector's on/off), where its inputs come from a separate entity
        power: m.sourceEntity ? states[m.sourceEntity]?.state : undefined,
        // whether it can be switched on from here (media_player TURN_ON = 128); the Samsung Freestyle can't
        canPowerOn: m.sourceEntity ? Boolean((states[m.sourceEntity]?.attributes?.supported_features || 0) & 128) : undefined,
        volume: a.volume_level, muted: a.is_volume_muted,
        group: (a.group_members || []).filter((e) => music.some((x) => x.entity === e)),
        duration: a.media_duration, position: a.media_position, positionAt: a.media_position_updated_at,
        art: a.entity_picture ? `/api/art?entity=${encodeURIComponent(m.entity)}&v=${encodeURIComponent(a.media_title || '')}` : null,
      };
    }),
    roomOrder: config.roomOrder || [],
    scenes: Object.fromEntries(Object.entries(scenes).map(([room, list]) => [room, (Array.isArray(list) ? list : [])
      .map((sc) => ({ name: String(sc.name || ''), icon: sc.icon, active: sceneActive(sc, states), targets: sceneTargets(sc) }))])),
    tiles: tiles.map((t) => ({
      ...t,
      room: t.room || areas[t.entity] || 'Other',
      ...combined(t, states),
      // a group of blinds: each one's name and position, for the press-and-hold panel
      ...(t.entity.startsWith('cover.') && members(t).length > 1 ? { parts: members(t).map((e) => ({
        entity: e, name: states[e]?.attributes?.friendly_name || e, state: states[e]?.state ?? 'unavailable',
        position: states[e]?.attributes?.current_position ?? null })) } : {}),
      // finished: the appliance's "complete" event (an event entity: its state is when it last fired)
      ...(readings(t) ? { readings: Object.fromEntries(Object.entries(readings(t)).map(([k, e]) => [k,
        HA_LIVE ? { state: states[e]?.state, unit: states[e]?.attributes?.unit_of_measurement }
          : { state: k === 'pm25' ? '4' : '2', unit: k === 'pm25' ? 'µg/m³' : undefined }])) } : {}),
      finished: t.doneEvent && (t.doneEventTypes || []).includes(states[t.doneEvent]?.attributes?.event_type) && Date.parse(states[t.doneEvent]?.state)
        ? { at: states[t.doneEvent].state } : undefined,
      ...(ctl(t) ? { controls: {
        remoteStart: states[ctl(t).remoteStart]?.state === 'on',
        readyAt: Date.parse(states[ctl(t).readyAt]?.state) ? states[ctl(t).readyAt].state : null,
        delay: ctl(t).delayedEnd ? { max: states[ctl(t).delayedEnd]?.attributes?.max ?? 19 } : null,
      } } : {}),
      total: t.totalEntity ? { state: states[t.totalEntity]?.state, unit: states[t.totalEntity]?.attributes?.unit_of_measurement } : undefined,
      ...(printerEntities(t).length ? { printer: printerState(t, states) } : {}),
      // a 3D printer: percent done and layer x of y
      progress: t.progressEntity ? Number.parseFloat(states[t.progressEntity]?.state) : undefined,
      layers: Array.isArray(t.layerEntities) ? t.layerEntities.map((e) => Number.parseInt(states[e]?.state, 10)) : undefined,
      remaining: printerEntities(t).length && printerState(t, states).end ? { state: printerState(t, states).end }
        : t.remainingEntity ? { state: states[t.remainingEntity]?.state, unit: states[t.remainingEntity]?.attributes?.unit_of_measurement } : undefined,
    })),
  };
}

// Scenes: buttons by the room name. config.scenes = { "Living room": [{ name, icon, lights: [
//   { entities: [...], on, brightness_pct, color_temp_kelvin, hs_color, effect }] }] }
// Only light entities that are also tiles are used. A scene shows as on while every light in it matches.
const scenes = config.scenes && typeof config.scenes === 'object' ? config.scenes : {};
const sceneParts = (s) => (Array.isArray(s?.lights) ? s.lights : []).map((p) => ({
  ids: (Array.isArray(p.entities) ? p.entities : [p.entity]).filter((e) => typeof e === 'string' && e.startsWith('light.') && allowed.has(e)),
  set: lightSettings(p),
})).filter((p) => p.ids.length);
async function runScene(room, i) {
  const s = (scenes[room] || [])[i];
  if (!s) throw new Error('No such scene');
  await Promise.all(sceneParts(s).map(async ({ ids, set: { off, ...set } }) => {
    if (!HA_LIVE) { for (const e of ids) demoState[e].state = off ? 'off' : 'on'; return; }
    const fade = !set.effect || set.effect === 'off' ? { transition: 1 } : {};
    await haFetch(`/api/services/light/${off ? 'turn_off' : 'turn_on'}`, { method: 'POST', body: JSON.stringify({ entity_id: ids, ...set, ...fade }) });
  }));
}
// The scenes window: brightness, white or colour for the lights picked in a room, all to the same value.
// Each light gets only what it can do: brightness if it dims, white if it has colour temperature,
// colour if it has colour. A Hue effect is switched off when white or a colour is set.
async function lightsAdjust(room, v) {
  const areas = await haAreas();
  const picked = new Set(Array.isArray(v?.entities) ? v.entities : []);
  const ids = tiles.filter((t) => (t.room || areas[t.entity] || 'Other') === room && t.entity.startsWith('light.') && picked.has(t.entity)).flatMap(members);
  if (!ids.length) throw new Error('No lights picked');
  const { brightness_pct, color_temp_kelvin, hs_color } = lightSettings(v);
  if (!HA_LIVE) { for (const e of ids) demoState[e].state = 'on'; return; }
  const st = (await Promise.all(ids.map((e) => haFetch('/api/states/' + e).catch(() => null)))).filter((s) => s && s.state !== 'unavailable');
  const modes = (s) => s.attributes?.supported_color_modes || [];
  const fxOff = (s) => ((s.attributes?.effect_list || []).includes('off') ? { effect: 'off' } : {});
  const calls = [];
  for (const s of st) {
    const data = {};
    if (brightness_pct && modes(s).some((m) => m !== 'onoff')) data.brightness_pct = brightness_pct;
    if (color_temp_kelvin && modes(s).includes('color_temp')) Object.assign(data, { color_temp_kelvin }, fxOff(s));
    if (hs_color && modes(s).some((m) => ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(m))) Object.assign(data, { hs_color }, fxOff(s));
    if (!Object.keys(data).length) continue;
    calls.push(haFetch('/api/services/light/turn_on', { method: 'POST', body: JSON.stringify({ entity_id: s.entity_id, ...data, transition: 1 }) }));
  }
  await Promise.all(calls);
}
// What a scene will do to each tile, so the dashboard can show it before the lights report back:
// { tile entity: { on, brightness_pct, color_temp_kelvin, hs_color } }. A group tile follows its first bulb in the scene.
function sceneTargets(s) {
  const parts = sceneParts(s), out = {};
  for (const t of tiles.filter((x) => x.entity.startsWith('light.'))) {
    const hits = members(t).map((e) => parts.find((p) => p.ids.includes(e))).filter(Boolean);
    if (!hits.length) continue;
    const lit = hits.find((p) => !p.set.off);
    out[t.entity] = lit ? { on: true, ...lit.set } : { on: false };
  }
  return out;
}
function sceneActive(s, states) {
  const parts = sceneParts(s);
  return parts.length > 0 && parts.every(({ ids, set }) => ids.every((e) => {
    const st = states[e];
    if (!st || st.state === 'unavailable') return true;
    if (set.off) return st.state === 'off';
    if (st.state !== 'on') return false;
    const a = st.attributes || {};
    if (!HA_LIVE) return true;
    if (set.brightness_pct && Math.abs(Math.round((a.brightness || 0) / 2.55) - set.brightness_pct) > 4) return false;
    if (set.color_temp_kelvin && (a.color_mode !== 'color_temp' || Math.abs((a.color_temp_kelvin || 0) - set.color_temp_kelvin) > 150)) return false;
    const fx = a.effect && a.effect !== 'off' && a.effect !== 'None' ? a.effect : 'off';
    if (set.effect && fx !== set.effect) return false;
    return true;
  }));
}

// A 3D printer's details for its window and warnings: temperatures, AMS spools, errors, low filament.
function printerState(t, states) {
  const E = printerIds(t.printer), st = (e) => states[e]?.state;
  const num = (e) => { const v = Number.parseFloat(st(e)); return Number.isFinite(v) ? v : null; };
  const spool = (e, slot) => {
    const s = states[e]; if (!s || s.state === 'unavailable') return null;
    const a = s.attributes || {};
    return { slot, name: a.name || s.state, type: a.type, color: typeof a.color === 'string' ? a.color : null,
      remain: Number.isFinite(a.remain) && a.remain >= 0 ? a.remain : null, active: Boolean(a.active), empty: Boolean(a.empty) || s.state === 'Empty' };
  };
  // the integration puts each problem's text in attributes such as "1-Error"
  const errors = [];
  for (const e of [E.hms, E.error]) {
    const s = states[e];
    if (s?.state !== 'on') continue;
    const texts = Object.entries(s.attributes || {}).filter(([k, v]) => /error$/i.test(k) && typeof v === 'string' && v).map(([, v]) => v);
    errors.push(...(texts.length ? texts : [e === E.hms ? 'The printer reports a problem' : 'Print error']));
  }
  const trays = E.trays.map((e, i) => spool(e, i + 1)).filter(Boolean);
  const external = spool(E.external, 'External');
  const active = [...trays, external].find((x) => x && x.active && !x.empty);
  const printing = ['running', 'pause', 'prepare'].includes(st(t.entity));
  const low = printing && active && active.remain != null && active.remain <= (t.lowFilament ?? 10) ? active : null;
  const pic = states[E.cover]?.attributes?.entity_picture;
  if (pic) artPaths.set(t.entity + '#cover', pic);
  // the integration's own estimate of when the print is done (a timestamp)
  const end = Date.parse(st(E.end)) ? st(E.end) : null;
  return {
    end, nozzle: [num(E.nozzle), num(E.nozzleTarget)], bed: [num(E.bed), num(E.bedTarget)], chamber: num(E.chamber),
    camera: Boolean(st(E.camera)) && st(E.camera) !== 'unavailable',
    task: st(E.task), light: st(E.light), lightEntity: E.light, humidity: num(E.humidity),
    trays, external: external && !external.empty ? external : null, errors: [...new Set(errors)], low,
    cover: pic ? `/api/art?entity=${encodeURIComponent(t.entity + '#cover')}&v=${encodeURIComponent(st(E.cover) || '')}` : null,
  };
}

// One state for a tile: a single entity as is; a group is "on" if any light is on, "open" if any blind
// is open, moving if any is moving. Unavailable members are left out unless all of them are.
function combined(t, states) {
  const ids = members(t);
  if (ids.length === 1) return { state: states[t.entity]?.state ?? 'unavailable', attributes: states[t.entity]?.attributes || {} };
  const all = ids.map((e) => states[e] || { state: 'unavailable', attributes: {} });
  const live = all.filter((s) => s.state !== 'unavailable');
  if (!live.length) return { state: 'unavailable', attributes: all[0].attributes, count: { of: ids.length, live: 0 } };
  const has = (st) => live.some((s) => s.state === st);
  const state = has('on') ? 'on' : has('opening') ? 'opening' : has('closing') ? 'closing' : has('open') ? 'open' : live[0].state;
  const lead = live.find((s) => s.state === state) || live[0];
  return { state, attributes: lead.attributes, count: { of: ids.length, live: live.length, on: live.filter((s) => s.state === state).length } };
}

// Light settings from the press-and-hold panel: { on, brightness_pct, color_temp_kelvin, hs_color }.
// Only known keys with numbers in range get through to Home Assistant.
function lightSettings(v) {
  const num = (x, lo, hi) => (Number.isFinite(Number(x)) ? Math.min(hi, Math.max(lo, Number(x))) : undefined);
  const out = {};
  if (v && v.on === false) return { off: true };
  const b = num(v?.brightness_pct, 1, 100); if (b !== undefined) out.brightness_pct = Math.round(b);
  const k = num(v?.color_temp_kelvin, 1500, 9000); if (k !== undefined) out.color_temp_kelvin = Math.round(k);
  if (Array.isArray(v?.hs_color) && v.hs_color.length === 2) {
    const h = num(v.hs_color[0], 0, 360), s = num(v.hs_color[1], 0, 100);
    if (h !== undefined && s !== undefined) { out.hs_color = [h, s]; delete out.color_temp_kelvin; }
  }
  // Hue effects (sparkle, glisten, prism...): a short lowercase name from the light's own effect_list
  if (typeof v?.effect === 'string' && /^[a-z0-9_ ]{1,30}$/.test(v.effect)) out.effect = v.effect;
  return out;
}

// Start music through Music Assistant: group the speakers, then play a playlist (or resume).
async function startMusic(i) {
  const b = musicStart[i];
  if (!b) throw new Error('No such music button');
  if (!(b.players || []).length) throw new Error('Music button "' + b.name + '" has no players');
  return playOn(b.players, b);
}

// HA answers a service call only once it's done, and grouping or starting speakers through
// Music Assistant can take longer than that. A call that times out has still been sent and
// almost always goes through, so a slow answer isn't an error: the speakers' state shows the result.
const svc = (p, body) => haFetch('/api/services/' + p, { method: 'POST', body: JSON.stringify(body), timeout: 45000 })
  .catch((e) => { if (e.name === 'TimeoutError') { console.warn('slow answer from', p); return null; } throw e; });

// Current group of a speaker as Music Assistant reports it (itself included), limited to speakers in "music".
async function currentGroup(entity) {
  const s = await haFetch('/api/states/' + entity).catch(() => null);
  const known = new Set(music.map((m) => m.entity));
  const g = (s?.attributes?.group_members || []).filter((e) => known.has(e));
  return g.length ? g : [entity];
}

// Speakers with their own power and inputs (the KEF, through its sourceEntity) don't wake for Music
// Assistant by themselves: in standby, or on TV or optical, the stream goes nowhere. So before music goes
// to them, switch them on and to their network input (Wi-Fi), then give them a moment to come up.
const NETWORK_SOURCE = /^(wi-?fi|network|airplay|streaming)$/i;
async function wakeSpeakers(entities) {
  let woke = false;
  for (const e of entities) {
    const target = music.find((m) => m.entity === e)?.sourceEntity;
    if (!target) continue;
    const s = await haFetch('/api/states/' + target).catch(() => null);
    if (!s) continue;
    const a = s.attributes || {};
    if (['off', 'standby', 'unavailable'].includes(s.state)) {
      await svc('media_player/turn_on', { entity_id: target }).catch((err) => console.warn('could not switch on', target, err.message));
      woke = true;
    }
    const net = (a.source_list || []).find((x) => NETWORK_SOURCE.test(String(x)));
    if (net && a.source !== net) {
      await svc('media_player/select_source', { entity_id: target, source: net }).catch((err) => console.warn('could not change input of', target, err.message));
      woke = true;
    }
  }
  if (woke) await new Promise((r) => setTimeout(r, 4000)); // until it's back on the network for AirPlay
}

// Make `players` one group led by players[0], touching only the speakers that change.
async function setGroup(players) {
  const [leader, ...rest] = players;
  const now = await currentGroup(leader);
  const want = new Set(players);
  // the leader of an existing group must stay its leader; if it isn't, start over
  if (now.length > 1 && now[0] !== leader) await svc('media_player/unjoin', { entity_id: leader }).catch(() => {});
  else for (const e of now) if (!want.has(e)) await svc('media_player/unjoin', { entity_id: e }).catch(() => {});
  const add = rest.filter((e) => now[0] !== leader || !now.includes(e));
  if (add.length) await svc('media_player/join', { entity_id: leader, group_members: add });
}

// Group the players (the first one leads) and play b.media of b.type, or resume when there's no media.
// b.enqueue: replace (default) | next | add. Queueing leaves the group as it is.
async function playOn(players, b) {
  const [leader] = players;
  const enqueue = ['next', 'add'].includes(b.enqueue) ? b.enqueue : 'replace';
  if (!HA_LIVE) {
    if (enqueue !== 'replace') return;
    for (const e of players) {
      demoState[e] = demoState[e] || { state: 'idle', attributes: { volume_level: 0.3 } };
      Object.assign(demoState[e], { state: 'playing' });
      Object.assign(demoState[e].attributes, { media_title: b.name || b.media || 'Resumed', media_artist: b.sub || 'Music Assistant',
        group_members: players, media_duration: 200, media_position: 0, media_position_updated_at: new Date().toISOString() });
      if (b.volume != null) demoState[e].attributes.volume_level = b.volume;
    }
    return;
  }
  if (enqueue === 'replace') {
    await wakeSpeakers(players);
    await setGroup(players);
    if (b.volume != null) await svc('media_player/volume_set', { entity_id: players, volume_level: Number(b.volume) });
  }
  if (b.media) {
    await svc('music_assistant/play_media', { entity_id: leader, media_id: b.media, media_type: b.type || 'playlist', enqueue, ...(b.radio ? { radio_mode: true } : {}) });
  } else {
    await svc('media_player/media_play', { entity_id: leader });
  }
}

// Add one speaker to the group led by `leader`, or take it out of its group.
async function groupAction(leader, entity, join) {
  const known = new Set(music.map((m) => m.entity));
  if (!known.has(leader) || !known.has(entity)) throw new Error('Speaker not in config');
  const leaderLeaves = !join && entity === leader;
  if (!HA_LIVE) {
    const g = new Set(demoState[leader].attributes.group_members || [leader]);
    if (leaderLeaves && g.size > 1) {
      // the queue moves to the next speaker, which leads the rest
      g.delete(leader);
      const [lead] = g, from = demoState[leader];
      Object.assign(demoState[lead], { state: from.state, last_updated: from.last_updated });
      demoState[lead].attributes = { ...from.attributes, volume_level: demoState[lead].attributes.volume_level, group_members: [...g] };
      demoState[leader].state = 'idle'; demoState[leader].attributes = { volume_level: from.attributes.volume_level };
      for (const e of g) demoState[e].attributes.group_members = [...g];
      return;
    }
    if (join) { g.add(entity); Object.assign(demoState[entity], { state: demoState[leader].state }); Object.assign(demoState[entity].attributes, { media_title: demoState[leader].attributes.media_title, media_artist: demoState[leader].attributes.media_artist }); }
    else { g.delete(entity); demoState[entity].state = 'idle'; demoState[entity].attributes = { volume_level: demoState[entity].attributes.volume_level }; }
    for (const e of g) demoState[e].attributes.group_members = [...g];
    return;
  }
  if (join) {
    await wakeSpeakers([entity]);
    return svc('media_player/join', { entity_id: leader, group_members: [entity] });
  }
  if (!leaderLeaves) return svc('media_player/unjoin', { entity_id: entity });
  // The leader owns the queue, and unjoining it ends the whole group. So hand the queue
  // (song, position, up next) to the next speaker, regroup the rest under it, and stop the old leader.
  const rest = (await currentGroup(leader)).filter((e) => e !== leader);
  if (!rest.length) return svc('media_player/media_stop', { entity_id: leader });
  const [lead, ...others] = rest;
  for (const e of rest) await svc('media_player/unjoin', { entity_id: e }).catch(() => {});
  await svc('music_assistant/transfer_queue', { entity_id: lead, source_player: leader, auto_play: true });
  if (others.length) await svc('media_player/join', { entity_id: lead, group_members: others });
  await svc('media_player/media_stop', { entity_id: leader }).catch(() => {});
}

// Now playing and up next from Music Assistant's queue for a speaker.
async function musicQueue(entity) {
  if (!music.some((m) => m.entity === entity)) throw new Error('Speaker not in config');
  const pick = (q) => q && ({ name: q.media_item?.name || q.name, artist: (q.media_item?.artists || []).map((a) => a.name).join(', '),
    image: typeof q.media_item?.image === 'string' && /^https:\/\//.test(q.media_item.image) ? q.media_item.image.replace(/\/\d+x\d+bb\./, '/600x600bb.') : null });
  if (!HA_LIVE) return { current: null, next: { name: 'Next demo song', artist: 'Music Assistant', image: null }, items: 12, index: 0 };
  const r = await haFetch('/api/services/music_assistant/get_queue?return_response', { method: 'POST', body: JSON.stringify({ entity_id: entity }) });
  const q = Object.values(r.service_response || {})[0] || {};
  return { current: pick(q.current_item), next: pick(q.next_item), items: q.items || 0, index: q.current_index ?? null, shuffle: !!q.shuffle_enabled };
}

// Play requests answer straight away; grouping and starting run in the background.
// A failure shows up in the next /api/home as musicError.
let musicError = null;
function inBackground(job) {
  musicError = null;
  job().catch((e) => { musicError = { text: e.message, at: Date.now() }; console.error('music:', e.message); });
}

// ---------------------------------------------------------------- music: browse and play (Music Assistant)
// Music Assistant's actions need its config entry id; we ask HA's template engine for it via a player.
let maEntryId = null;
async function maCall(service, data) {
  if (!maEntryId) {
    const ids = music.map((m) => m.entity);
    const template = `{% for e in ${JSON.stringify(ids)} %}{% if config_entry_attr(config_entry_id(e), 'domain') == 'music_assistant' %}{{ config_entry_id(e) }}\n{% endif %}{% endfor %}`;
    const r = await fetch(ha.url.replace(/\/$/, '') + '/api/template', {
      method: 'POST', body: JSON.stringify({ template }), signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${ha.token}`, 'Content-Type': 'application/json' },
    });
    maEntryId = r.ok ? (await r.text()).trim().split('\n')[0] : '';
    if (!maEntryId) { maEntryId = null; throw new Error('No Music Assistant speaker in "music" (needs a Music Assistant entity)'); }
  }
  const r = await haFetch(`/api/services/music_assistant/${service}?return_response`, { method: 'POST', body: JSON.stringify({ config_entry_id: maEntryId, ...data }) });
  return r.service_response || {};
}

const MEDIA_TYPES = ['artist', 'album', 'playlist', 'track', 'radio'];
// artwork: a plain URL (Home Assistant's answers) or Music Assistant's metadata.images; Apple's CDN resizes by URL
const itemImage = (i) => {
  const url = typeof i.image === 'string' ? i.image
    : (i.metadata?.images || []).find((x) => /^https:\/\//.test(x.path || '') && x.remotely_accessible !== false)?.path;
  return url && /^https:\/\//.test(url) ? url.replace(/\/\d+x\d+(\w*)\.(jpg|jpeg|png|webp)$/, '/300x300$1.jpg') : null;
};
const slimItem = (i) => ({
  name: String(i.name || ''), uri: String(i.uri || ''), type: MEDIA_TYPES.includes(i.media_type) ? i.media_type : 'track',
  sub: (i.artists || []).map((a) => a.name).filter(Boolean).join(', '),
  image: itemImage(i),
  ...(/\/playlist\/ra\./.test(i.uri || '') ? { label: 'Station' } : {}),
});
const dedupe = (items) => { const seen = new Set(); return items.filter((i) => i.uri && !seen.has(i.uri) && seen.add(i.uri)); };

// Music Assistant's own API, for what Home Assistant doesn't pass on: your Apple Music playlists,
// stations and recently played. Needs "musicAssistant": { "url", "token" } in config.json.
const maDirect = config.musicAssistant?.token && config.musicAssistant.token !== 'PASTE_TOKEN_HERE' ? config.musicAssistant : null;
async function maApi(command, args) {
  const r = await fetch(String(maDirect.url || 'http://homeassistant.local:8095').replace(/\/$/, '') + '/api', {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${maDirect.token}` },
    body: JSON.stringify({ command, args: args || {}, message_id: 1 }),
  });
  if (r.status === 401) throw new Error('Music Assistant refused the token in config.json');
  if (!r.ok) throw new Error(`Music Assistant: ${r.status} ${(await r.text()).slice(0, 120)}`);
  return r.json();
}
// Apple Music shelves for Browse; cached for a couple of minutes (Apple rate-limits Music Assistant).
function appleShelves() {
  return cached('apple-shelves', 2 * 60e3, async () => {
    const am = (await maApi('providers')).find((p) => p.domain === 'apple_music');
    if (!am) return [];
    const get = (p) => maApi('music/browse', { path: `${am.instance_id}://${p}` }).catch(() => []);
    const [played, forYou, stations, lists] = await Promise.all(['recommendations/recently_played', 'recommendations/stations_for_you', 'stations', 'playlists'].map(get));
    const items = (l) => (Array.isArray(l) ? l : []).filter((i) => i.is_playable && i.media_type !== 'folder').map(slimItem);
    return [
      { title: 'Apple Music recently played', items: dedupe(items(played)).slice(0, 20) },
      { title: 'Stations', items: dedupe([...items(forYou), ...items(stations)]) },
      { title: 'Your playlists', items: dedupe(items(lists)) },
    ];
  });
}

// What was started from the dashboard, newest first. Kept next to config.json so it survives restarts and updates.
const RECENT_PATH = path.join(path.dirname(CONFIG_PATH), 'recent.json');
let recent = (() => { try { return JSON.parse(fs.readFileSync(RECENT_PATH, 'utf8')); } catch { return []; } })();
function remember(item) {
  recent = [item, ...recent.filter((r) => r.uri !== item.uri)].slice(0, 12);
  fs.writeFile(RECENT_PATH, JSON.stringify(recent, null, 2), () => {});
}

// Your favourites in Music Assistant (the heart in its app): playlists, albums, artists, radio, songs.
function favourites() {
  return cached('ma-favourites', 2 * 60e3, async () => {
    const lists = await Promise.all(['playlist', 'album', 'artist', 'radio', 'track'].map((t) =>
      maCall('get_library', { media_type: t, favorite: true, limit: 25 }).then((r) => r.items || []).catch(() => [])));
    return dedupe(lists.flat().map(slimItem)).slice(0, 40);
  });
}

// Empty query: recently played, favourites, then stations and playlists. Else: a search.
async function musicBrowse(q) {
  q = q.trim().slice(0, 100);
  if (!HA_LIVE) {
    const demo = ['Holocene', 'Folded', 'Afro-Soul Mix'].map((name, i) => ({ name, uri: 'demo://' + i, type: ['track', 'track', 'playlist'][i], sub: ['Bon Iver', 'Kehlani', ''][i], image: null }));
    const tiles = (names, label) => names.map((name, i) => ({ name, uri: `demo://${label}/${i}`, type: 'playlist', sub: '', image: null, ...(label === 'st' ? { label: 'Station' } : {}) }));
    return { sections: q ? [{ title: 'Results', items: demo.filter((d) => d.name.toLowerCase().includes(q.toLowerCase())) }]
      : [{ title: 'Recently played', items: recent, shelf: true },
        { title: 'Favourites', items: tiles(['Favourite Songs', 'Chill Vibes', 'Full DJ Sets'], 'fav'), shelf: true },
        { title: 'Stations', items: tiles(['Your Station', 'Discovery Station', 'Kehlani & Similar Artists', 'Sampha & Similar Artists', 'Olivia Dean & Similar Artists'], 'st'), shelf: true },
        { title: 'Your playlists', items: tiles(['Chill Vibes', 'Favourite Songs', 'Full DJ Sets', 'Naughties RnB', 'My Shazam Tracks', 'April 2026'], 'pl'), shelf: true }].filter((s) => s.items.length) };
  }
  if (!q) {
    // played from the dashboard first, then Apple Music's own recently played, stations and your playlists
    const [apple, favs] = await Promise.all([
      maDirect ? appleShelves().catch((e) => { console.error('Apple Music shelves:', e.message); return null; }) : null,
      favourites().catch((e) => { console.error('Favourites:', e.message); return []; }),
    ]);
    const favShelf = { title: 'Favourites', items: favs, shelf: true };
    if (apple) {
      const [played, ...rest] = apple;
      return { sections: [{ title: 'Recently played', items: dedupe([...recent, ...played.items]).slice(0, 20) }, favShelf, ...rest]
        .map((s) => ({ ...s, shelf: true })).filter((s) => s.items.length) };
    }
    const lib = await maCall('get_library', { media_type: 'playlist', limit: 24 }).catch(() => ({}));
    return { sections: [
      { title: 'Recently played', items: recent, shelf: true },
      favShelf,
      { title: 'Your playlists', items: (lib.items || []).map(slimItem), shelf: true },
    ].filter((s) => s.items.length) };
  }
  const r = await maCall('search', { name: q, media_type: ['artist', 'album', 'playlist', 'track'], limit: 6 });
  return { sections: [
    { title: 'Artists', items: r.artists }, { title: 'Albums', items: r.albums },
    { title: 'Playlists', items: r.playlists }, { title: 'Songs', items: r.tracks },
  ].map((s) => ({ title: s.title, items: (s.items || []).map(slimItem) })).filter((s) => s.items.length) };
}

// Play an item from browse on the chosen speakers (only speakers from "music").
async function musicPlay(body) {
  const known = new Set(music.map((m) => m.entity));
  const players = (Array.isArray(body.players) ? body.players : []).filter((p) => known.has(p));
  if (!players.length) throw new Error('Pick at least one speaker');
  const uri = String(body.uri || '');
  if (!uri || uri.length > 300) throw new Error('Nothing to play');
  const type = MEDIA_TYPES.includes(body.type) ? body.type : 'track';
  const enqueue = ['next', 'add'].includes(body.enqueue) ? body.enqueue : 'replace';
  inBackground(() => playOn(players, { media: uri, type, name: body.name, sub: body.sub, enqueue }));
  remember({ name: String(body.name || '').slice(0, 200), uri, type, sub: String(body.sub || '').slice(0, 200),
    image: typeof body.image === 'string' && /^https:\/\//.test(body.image) ? body.image : null });
}

// action: toggle | activate | open | close | lock | unlock | set_temperature (value) | light (settings)
// Every light tile in a room on or off at once (the button next to the room name).
async function roomLights(room, on) {
  const areas = await haAreas();
  const ids = tiles.filter((t) => (t.room || areas[t.entity] || 'Other') === room && t.entity.startsWith('light.')).flatMap(members);
  if (!ids.length) throw new Error('No lights in ' + room);
  if (HA_LIVE) return void await haFetch(`/api/services/light/${on ? 'turn_on' : 'turn_off'}`, { method: 'POST', body: JSON.stringify({ entity_id: ids }) });
  for (const e of ids) demoState[e].state = on ? 'on' : 'off';
}

// Washer: start (now, or ready in N hours) or pause. LG only accepts this while Remote Start is on.
async function applianceAction(entity, value) {
  const t = tiles.find((x) => x.entity === entity && ctl(x));
  if (!t) throw new Error('No controls for ' + entity);
  const c = ctl(t), op = value?.op;
  if (!['start', 'stop'].includes(op) || !c.operation) throw new Error('Unknown washer action');
  const hours = op === 'start' ? Math.round(Number(value?.hours) || 0) : 0;
  if (hours < 0 || hours > 19) throw new Error('Ready-by must be 0 to 19 hours');
  if (!HA_LIVE) { demoWasher[entity] = op === 'stop' ? 'pause' : hours ? 'reserved' : 'running'; demoWasher.hours = hours; return; }
  const st = c.remoteStart ? (await haFetch('/api/states/' + c.remoteStart).catch(() => null))?.state : 'on';
  if (st !== 'on') throw new Error('Press Remote Start on the washing machine first');
  if (hours && c.delayedEnd) await haFetch('/api/services/number/set_value', { method: 'POST', body: JSON.stringify({ entity_id: c.delayedEnd, value: hours }) });
  await haFetch('/api/services/select/select_option', { method: 'POST', body: JSON.stringify({ entity_id: c.operation, option: op }) });
}

// Blinds to a position (0 closed, 100 open): one blind, or every blind in a group tile.
async function coverPosition(entity, value) {
  const pos = Math.round(Number(value?.position ?? value));
  if (!Number.isFinite(pos) || pos < 0 || pos > 100) throw new Error('Position must be 0 to 100');
  // single: just this blind, even when it's also the first blind of a group tile
  const group = !value?.single && tiles.find((t) => t.entity === entity && members(t).length > 1);
  const ids = group ? members(group) : [entity];
  if (!ids.every((e) => e.startsWith('cover.'))) throw new Error('Not a blind: ' + entity);
  if (HA_LIVE) return void await haFetch('/api/services/cover/set_cover_position', { method: 'POST', body: JSON.stringify({ entity_id: ids, position: pos }) });
  for (const e of ids) Object.assign(demoState[e], { state: pos > 0 ? 'open' : 'closed', attributes: { ...demoState[e].attributes, current_position: pos } });
}

async function homeAction(entity, action, value, single = false) {
  if (action === 'appliance') return applianceAction(entity, value);
  if (action === 'preset') {
    // purifier mode (auto, sleep, turbo...): only one of the fan's own preset modes
    if (!allowed.has(entity) || !entity.startsWith('fan.')) throw new Error('Not a fan: ' + entity);
    const modes = HA_LIVE ? (await haFetch('/api/states/' + entity)).attributes?.preset_modes || [] : demoState[entity].attributes.preset_modes;
    if (!modes.includes(value)) throw new Error('Unknown mode ' + value);
    if (HA_LIVE) return void await haFetch('/api/services/fan/set_preset_mode', { method: 'POST', body: JSON.stringify({ entity_id: entity, preset_mode: value }) });
    Object.assign(demoState[entity], { state: 'on' }); demoState[entity].attributes.preset_mode = value; return;
  }
  // a scene answers straight away (the screen already shows it); the lights follow over the next second
  if (action === 'scene') { const room = String(value?.room || ''), i = Number(value?.i); if (!(scenes[room] || [])[i]) throw new Error('No such scene'); runScene(room, i).catch((e) => console.error('scene:', e.message)); return; }
  if (action === 'lights_adjust') return lightsAdjust(String(value?.room || ''), value);
  if (action === 'room_lights') return roomLights(String(value?.room || ''), Boolean(value?.on));
  if (!allowed.has(entity)) throw new Error('Entity not in config: ' + entity);
  if (action === 'position') return coverPosition(entity, value);
  // a group tile acts on all its entities
  const group = !single && tiles.find((t) => t.entity === entity && members(t).length > 1);
  if (group) {
    const ids = members(group), domain = entity.split('.')[0];
    if (action === 'toggle' && domain === 'light') {
      // anything on: all off; else all on (instead of flipping each one)
      const states = HA_LIVE ? await Promise.all(ids.map((e) => haFetch('/api/states/' + e).catch(() => null))) : ids.map((e) => demoState[e]);
      action = states.some((s) => s && s.state === 'on') ? 'light_off' : 'light_on';
    }
    if (action === 'light_on' || action === 'light_off') {
      if (HA_LIVE) return void await haFetch(`/api/services/light/${action === 'light_on' ? 'turn_on' : 'turn_off'}`, { method: 'POST', body: JSON.stringify({ entity_id: ids }) });
      for (const e of ids) demoState[e].state = action === 'light_on' ? 'on' : 'off';
      return;
    }
    if (HA_LIVE && (action === 'open' || action === 'close')) {
      return void await haFetch(`/api/services/cover/${action}_cover`, { method: 'POST', body: JSON.stringify({ entity_id: ids }) });
    }
    if (HA_LIVE && action === 'light') {
      const { off, ...settings } = lightSettings(value);
      return void await haFetch(`/api/services/light/${off ? 'turn_off' : 'turn_on'}`, { method: 'POST', body: JSON.stringify({ entity_id: ids, ...settings }) });
    }
    if (!HA_LIVE) { for (const e of ids) await homeAction(e, action, value, true); return; }
  }
  // a speaker's own power (the KEF Connector's media player, where the speaker has one)
  if (action === 'power') {
    const target = music.find((m) => m.entity === entity)?.sourceEntity || entity;
    if (!allowed.has(target) || !target.startsWith('media_player.')) throw new Error('Not a speaker: ' + entity);
    if (HA_LIVE) return void await haFetch(`/api/services/media_player/${value ? 'turn_on' : 'turn_off'}`, { method: 'POST', body: JSON.stringify({ entity_id: target }) });
    return;
  }
  if (action === 'source') entity = music.find((m) => m.entity === entity)?.sourceEntity || entity;
  // something started from a phone: play/pause, skip and volume go to the speaker's own entity
  else if (['play_pause', 'next', 'previous', 'volume', 'mute'].includes(action) && playingVia.has(entity)) entity = playingVia.get(entity);
  const domain = entity.split('.')[0];
  if (action === 'light') {
    if (domain !== 'light') throw new Error('Not a light: ' + entity);
    const { off, ...settings } = lightSettings(value);
    if (HA_LIVE) {
      await haFetch(`/api/services/light/${off ? 'turn_off' : 'turn_on'}`, { method: 'POST', body: JSON.stringify({ entity_id: entity, ...settings }) });
      return;
    }
    const s = demoState[entity];
    s.state = off ? 'off' : 'on';
    if (settings.brightness_pct) s.attributes.brightness = Math.round(settings.brightness_pct * 2.55);
    if (settings.color_temp_kelvin) Object.assign(s.attributes, { color_mode: 'color_temp', color_temp_kelvin: settings.color_temp_kelvin, hs_color: null });
    if (settings.hs_color) Object.assign(s.attributes, { color_mode: 'hs', hs_color: settings.hs_color, color_temp_kelvin: null });
    if (settings.effect) s.attributes.effect = settings.effect === 'off' ? null : settings.effect;
    return;
  }
  const call = {
    toggle: [domain === 'light' || domain === 'switch' || domain === 'fan' || domain === 'input_boolean' ? domain : 'homeassistant', 'toggle'],
    activate: [domain, 'turn_on'],
    open: ['cover', 'open_cover'],
    close: ['cover', 'close_cover'],
    lock: ['lock', 'lock'],
    unlock: ['lock', 'unlock'],
    set_temperature: ['climate', 'set_temperature'],
    play_pause: ['media_player', 'media_play_pause'],
    next: ['media_player', 'media_next_track'],
    previous: ['media_player', 'media_previous_track'],
    volume: ['media_player', 'volume_set'],
    mute: ['media_player', 'volume_mute'],
    source: ['media_player', 'select_source'],
  }[action];
  if (!call) throw new Error('Unknown action ' + action);
  const body = { entity_id: entity };
  if (action === 'set_temperature') body.temperature = Number(value);
  if (action === 'volume') body.volume_level = Math.min(1, Math.max(0, Number(value)));
  if (action === 'mute') body.is_volume_muted = Boolean(value);
  if (action === 'source') body.source = String(value);

  if (HA_LIVE) {
    await haFetch(`/api/services/${call[0]}/${call[1]}`, { method: 'POST', body: JSON.stringify(body) });
    return;
  }
  const s = demoState[entity];
  if (action === 'toggle') s.state = s.state === 'on' ? 'off' : 'on';
  if (action === 'open') { s.state = 'open'; if ('current_position' in s.attributes) s.attributes.current_position = 100; }
  if (action === 'close') { s.state = 'closed'; if ('current_position' in s.attributes) s.attributes.current_position = 0; }
  if (action === 'lock') s.state = 'locked';
  if (action === 'unlock') s.state = 'unlocked';
  if (action === 'set_temperature') s.attributes.temperature = Number(value);
  if (action === 'play_pause') s.state = s.state === 'playing' ? 'paused' : 'playing';
  if (action === 'volume') s.attributes.volume_level = body.volume_level;
  if (action === 'mute') s.attributes.is_volume_muted = body.is_volume_muted;
  if (action === 'source') { s.attributes.source = body.source; if (body.source !== 'wifi') s.state = 'on'; }
}

// Album art comes from Home Assistant and needs our credentials, so we pass it through.
async function albumArt(entity, res) {
  const p = artPaths.get(entity);
  // HA-internal paths need our token; Music Assistant gives full image URLs (its image proxy or the streaming service)
  const internal = p && p.startsWith('/api/');
  if (!HA_LIVE || !p || !(internal || /^https?:\/\//.test(p))) return send(res, 404, { error: 'no artwork' });
  const r = await fetch(internal ? ha.url.replace(/\/$/, '') + p : p, { headers: internal ? { Authorization: `Bearer ${ha.token}` } : {}, signal: AbortSignal.timeout(10000) }).catch(() => ({ ok: false }));
  if (!r.ok) return send(res, 404, { error: 'no artwork' });
  res.writeHead(200, { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'max-age=3600' });
  res.end(Buffer.from(await r.arrayBuffer()));
}

// One command over Home Assistant's websocket API (starting a camera stream has no REST call).
function haWS(msg) {
  return new Promise((resolve, reject) => {
    const base = ha.url.replace(/\/$/, '').replace(/^http/, 'ws');
    const ws = new WebSocket(base + (/\/core$/.test(base) ? '/websocket' : '/api/websocket'));
    const done = (fn, v) => { clearTimeout(timer); try { ws.close(); } catch { /* already closed */ } fn(v); };
    const timer = setTimeout(() => done(reject, new Error('Home Assistant websocket timed out')), 10000);
    ws.onerror = () => done(reject, new Error('Home Assistant websocket failed'));
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: ha.token }));
      else if (m.type === 'auth_ok') ws.send(JSON.stringify({ id: 1, ...msg }));
      else if (m.type === 'auth_invalid') done(reject, new Error('Home Assistant refused the token'));
      else if (m.id === 1) m.success ? done(resolve, m.result) : done(reject, new Error(m.error?.message || 'Home Assistant said no'));
    };
  });
}
// A 3D printer's camera as video: Home Assistant turns the printer's RTSP feed into HLS, which the
// iPad plays natively. The playlist and segments come through us, so the page needs no HA address or token.
async function printerStream(entity) {
  const t = tiles.find((x) => x.entity === entity && printerEntities(x).length);
  if (!HA_LIVE || !t) throw new Error('No camera');
  const r = await haWS({ type: 'camera/stream', entity_id: printerIds(t.printer).camera, format: 'hls' });
  const m = /^\/api\/hls\/(.+)$/.exec(r.url || '');
  if (!m) throw new Error('No stream');
  return { url: '/api/printer/hls/' + m[1] };
}
async function printerHls(rest, search, res) {
  if (!HA_LIVE || !/^[A-Za-z0-9_\-]+\/[A-Za-z0-9_\-./]+$/.test(rest) || rest.includes('..')) return send(res, 404, { error: 'not found' });
  const r = await fetch(ha.url.replace(/\/$/, '') + '/api/hls/' + rest + search,
    { headers: { Authorization: `Bearer ${ha.token}` }, signal: AbortSignal.timeout(20000) }).catch(() => ({ ok: false, status: 502 }));
  if (!r.ok) return send(res, r.status || 502, { error: 'stream ended' });
  res.writeHead(200, { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(Buffer.from(await r.arrayBuffer()));
}

// A still from a 3D printer's camera (Home Assistant's camera proxy), for the printer window's live view.
async function printerCamera(entity, res) {
  const t = tiles.find((x) => x.entity === entity && printerEntities(x).length);
  if (!HA_LIVE || !t) return send(res, 404, { error: 'no camera' });
  const r = await fetch(ha.url.replace(/\/$/, '') + '/api/camera_proxy/' + printerIds(t.printer).camera,
    { headers: { Authorization: `Bearer ${ha.token}` }, signal: AbortSignal.timeout(10000) }).catch(() => ({ ok: false }));
  if (!r.ok) return send(res, 502, { error: 'camera not answering' });
  res.writeHead(200, { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'no-store' });
  res.end(Buffer.from(await r.arrayBuffer()));
}

// ---------------------------------------------------------------- mock data (MOCK=1)
function mockFerries(home) {
  const now = Date.now();
  const deps = [];
  // until about half past midnight, like a real evening, so the timetable sheet has a last boat
  const local = new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
  const toEnd = (24 - local.getHours()) * 60 - local.getMinutes() + 30;
  const horizon = Number(process.env.MOCK_FERRY_MINUTES) || (toEnd > 0 && toEnd < 20 * 60 ? toEnd : 90);
  const add = (line, destination, firstMin, every) => {
    for (let m = firstMin; m < horizon; m += every) {
      const planned = new Date(Math.ceil((now + m * 60e3) / 60e3) * 60e3);
      const delay = m < 20 && line === 'F7' ? 2 : 0;
      deps.push({ line, destination, planned: planned.toISOString(), expected: new Date(planned.getTime() + delay * 60e3).toISOString(), status: m < 20 ? 'DRIVING' : 'PLANNED', realtime: m < 20, cancelled: false });
    }
  };
  if (home) {
    add('F4', 'NDSM-Werf', 6, 30); deps.filter((d) => !d.from).forEach((d) => (d.from = 'Centraal Station'));
    add('F7', 'NDSM-Werf', 11, 20); deps.filter((d) => !d.from).forEach((d) => (d.from = 'Pontsteiger'));
  } else {
    add('F7', 'Centraal Station', 4, 15);
    add('F4', 'Pontsteiger', 9, 15);
  }
  deps.sort((a, b) => a.expected.localeCompare(b.expected));
  return { updated: new Date().toISOString(), departures: deps, mock: true,
    alerts: process.env.MOCK_ALERT ? [{ level: 'warn', source: 'GVB', text: 'Due to strong winds F4 is not running. Take F7 to Centraal and bus 22.' }] : [] };
}

function mockWeather() {
  const now = new Date();
  const start = Math.floor(now.getTime() / 300e3) * 300e3;
  const points = Array.from({ length: 24 }, (_, i) => {
    const x = i - 11;
    return { time: new Date(start + i * 300e3).toISOString(), mmh: i > 6 && i < 17 ? Math.max(0, +(2.4 - x * x * 0.08).toFixed(2)) : 0 };
  });
  const hourly = Array.from({ length: 13 }, (_, i) => ({
    time: new Date(Math.floor(now / 3600e3) * 3600e3 + i * 3600e3).toISOString(),
    temp: Math.round((6 + Math.sin(i / 3) * 2) * 10) / 10, pop: [10, 20, 65, 80, 40, 20, 10, 5, 5, 10, 30, 40, 30][i],
    code: [3, 3, 61, 63, 61, 3, 2, 1, 1, 2, 3, 3, 3][i], isDay: i < 6 ? 1 : 0,
  }));
  return {
    updated: now.toISOString(), mock: true,
    current: { temperature_2m: 6.4, apparent_temperature: 2.9, weather_code: 3, is_day: 1, wind_speed_10m: 24, wind_direction_10m: 235, wind_gusts_10m: 48, precipitation: 0, relative_humidity_2m: 84 },
    hourly,
    days: Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now.getTime() + i * 86400e3);
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
      return { date, code: [3, 61, 63, 80, 2, 1, 71][i], max: [8.1, 9.4, 10.2, 8.8, 7.1, 6.4, 3.2][i], min: [3.2, 5.1, 7.0, 4.4, 1.9, 0.8, -1.4][i],
        pop: [65, 80, 90, 70, 20, 10, 60][i], rain: [2.1, 6.4, 12.3, 4.0, 0.2, 0, 1.5][i], wind: [24, 31, 38, 22, 14, 9, 18][i],
        gusts: [48, 62, 71, 44, 27, 18, 33][i], windDir: [235, 250, 270, 290, 320, 200, 60][i],
        sunrise: amsterdamToISO(date + 'T08:41:00'), sunset: amsterdamToISO(date + 'T16:27:00') };
    }),
    today: { max: 8.1, min: 3.2, sunrise: amsterdamToISO(new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now) + 'T08:41:00'), sunset: amsterdamToISO(new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now) + 'T16:27:00') },
    rain: { source: 'Buienradar', stepMinutes: 5, points },
  };
}

// ---------------------------------------------------------------- QR codes (Wi-Fi, links)
const qrcode = require('./vendor/qrcode.js');
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
const share = (config.share || []).filter((it) => it.type === 'wifi');

// Wi-Fi QR format understood by the iPhone/Android camera. \ ; , : " must be escaped.
function wifiText(item) {
  const e = (v) => String(v ?? '').replace(/([\\;,:"])/g, '\\$1');
  const sec = item.password ? (item.security || 'WPA') : 'nopass';
  return `WIFI:T:${sec};S:${e(item.ssid)};${item.password ? `P:${e(item.password)};` : ''}${item.hidden ? 'H:true;' : ''};`;
}
// Drawn by hand rather than with the library's black-on-white SVG: transparent background so the
// card's cream shows through, dark green modules with softened corners, and rounded corner "eyes"
// in emerald. Contrast stays high enough for any phone camera.
function qrSvg(text) {
  const qr = qrcode(0, 'Q');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), q = 2; // q: quiet zone in modules (the card around it is light too)
  const ink = '#1d2420', eye = '#1d6b4c';
  const inEye = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  let dots = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qr.isDark(r, c) && !inEye(r, c)) dots += `<rect x="${c + q}" y="${r + q}" width="1" height="1" rx=".3"/>`;
  }
  const eyeAt = (r, c) => `<rect x="${c + q + 0.5}" y="${r + q + 0.5}" width="6" height="6" rx="1.8" fill="none" stroke="${eye}" stroke-width="1"/>` +
    `<rect x="${c + q + 2}" y="${r + q + 2}" width="3" height="3" rx=".9" fill="${eye}"/>`;
  const size = n + 2 * q;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="geometricPrecision">` +
    `<g fill="${ink}">${dots}</g>${eyeAt(0, 0)}${eyeAt(0, n - 7)}${eyeAt(n - 7, 0)}</svg>`;
}
const sharePublic = () => share.map((it, i) => ({
  i, type: it.type || 'link', title: it.title || (it.type === 'wifi' ? 'Wi-Fi' : 'Link'), subtitle: it.subtitle || '',
  ssid: it.type === 'wifi' ? it.ssid : undefined,
  password: it.type === 'wifi' && it.showPassword !== false ? it.password : undefined,
}));

// ---------------------------------------------------------------- http
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

// ---------------------------------------------------------------- shared calendar
// Read through Home Assistant (Remote Calendar or Google Calendar integration). Which one to show is
// "calendar": { "entity": "calendar.…" } in config.json, or picked once on the dashboard and kept in
// calendar.json. The dashboard has no login, so only that calendar can be read, and once it's picked
// another one can't be chosen from the page.
const CALENDAR_PATH = path.join(path.dirname(CONFIG_PATH), 'calendar.json');
let calendarPick = (() => { try { return JSON.parse(fs.readFileSync(CALENDAR_PATH, 'utf8')).entity || null; } catch { return null; } })();
const calendarEntity = () => config.calendar?.entity || calendarPick;
const haCalendars = () => cached('calendars', 30e3, () => haFetch('/api/calendars'));

// Home Assistant reads a remote calendar only once a day, so ask for a fresh copy when someone looks.
let calendarRefreshed = { entity: null, t: 0 };
async function refreshCalendar(entity) {
  if (calendarRefreshed.entity === entity && Date.now() - calendarRefreshed.t < 5 * 60e3) return;
  calendarRefreshed = { entity, t: Date.now() };
  try { await haFetch('/api/services/homeassistant/update_entity', { method: 'POST', body: JSON.stringify({ entity_id: entity }) }); }
  catch (e) { console.error('calendar refresh:', e.message); } // what Home Assistant already has is still worth showing
}

const addDays = (date, n) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Events of a month's grid (whole weeks), and a month beyond it for the "coming up" list.
async function calendarMonth(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new Error('month should look like 2026-12');
  const from = addDays(month + '-01', -7), to = addDays(month + '-01', 75);
  if (!HA_LIVE) return { name: 'Shared calendar', demo: true, events: demoEvents() };
  const entity = calendarEntity();
  if (!entity) return { choose: (await haCalendars()).map((c) => ({ entity: c.entity_id, name: c.name })) };
  const known = (await haCalendars()).find((c) => c.entity_id === entity);
  if (!known) throw new Error(`Home Assistant has no calendar ${entity}`);
  await refreshCalendar(entity);
  const range = `start=${encodeURIComponent(amsterdamToISO(from + 'T00:00:00'))}&end=${encodeURIComponent(amsterdamToISO(to + 'T00:00:00'))}`;
  const events = await cached(`calendar ${entity} ${month}`, 30e3, () => haFetch(`/api/calendars/${encodeURIComponent(entity)}?${range}`));
  return { name: known.name, events: events.map(slimEvent) };
}
// All-day events have dates (the end is the day after the last one), the others have times.
const slimEvent = (e) => ({
  title: e.summary || 'Busy', allDay: Boolean(e.start.date),
  start: e.start.date || e.start.dateTime, end: e.end.date || e.end.dateTime, location: e.location || null,
});
async function chooseCalendar(entity) {
  if (calendarEntity()) throw new Error('A calendar is already chosen');
  if (!HA_LIVE || !(await haCalendars()).some((c) => c.entity_id === entity)) throw new Error('No such calendar');
  await fs.promises.writeFile(CALENDAR_PATH, JSON.stringify({ entity }, null, 2));
  calendarPick = entity;
}
function demoEvents() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
  const timed = (n, from, to, title, location = null) => ({ title, allDay: false, location, start: amsterdamToISO(`${addDays(today, n)}T${from}:00`), end: amsterdamToISO(`${addDays(today, n)}T${to}:00`) });
  const days = (n, len, title, location = null) => ({ title, allDay: true, location, start: addDays(today, n), end: addDays(today, n + len) });
  return [
    timed(-6, '19:30', '22:00', 'Cinema', 'Eye Filmmuseum'), days(-3, 1, 'Bins out'),
    timed(0, '09:00', '09:45', 'Dentist'), timed(0, '18:30', '21:00', 'Dinner with friends', 'Pllek, NDSM'),
    timed(1, '10:00', '11:00', 'Plumber'), days(3, 4, 'Weekend in Antwerp', 'Antwerp'), timed(4, '20:00', '22:30', 'Concert'),
    timed(4, '12:30', '14:00', 'Lunch'), timed(4, '15:00', '16:00', 'Museum'), timed(4, '17:00', '18:00', 'Drinks'), timed(4, '23:00', '23:30', 'Late train'),
    days(9, 1, 'Birthday'), timed(12, '19:00', '20:30', 'Yoga'), days(20, 7, 'Holiday'),
  ];
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  let b = '';
  for await (const c of req) { b += c; if (b.length > 1e4) throw new Error('body too large'); }
  return b ? JSON.parse(b) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/build') return send(res, 200, { build: BUILD });
    if (url.pathname === '/api/config') return send(res, 200, { build: BUILD, title: config.title, location: config.location, ferry: { lines: config.ferry?.lines || [] }, screensaver: config.screensaver || {}, musicShortcuts: config.musicShortcuts || [], musicStart: musicStart.map((b) => ({ name: b.name, icon: b.icon })), share: sharePublic(), sourceLabels: config.sourceLabels || {}, switchGuide: config.switchGuide || [] });
    if (url.pathname === '/api/qr') {
      const item = share[Number(url.searchParams.get('i'))];
      if (!item) return send(res, 404, { error: 'no such QR code' });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
      return res.end(qrSvg(wifiText(item)));
    }
    if (url.pathname === '/api/ferries') return send(res, 200, await ferries(url.searchParams.get('dir')));
    if (url.pathname === '/api/weather') return send(res, 200, await weather());
    if (url.pathname === '/api/calendar' && req.method === 'GET') return send(res, 200, await calendarMonth(url.searchParams.get('month')));
    if (url.pathname === '/api/calendar/choose' && req.method === 'POST') {
      await chooseCalendar(String((await readBody(req)).entity));
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/art') return albumArt(url.searchParams.get('entity'), res);
    if (url.pathname === '/api/printer/camera') return printerCamera(url.searchParams.get('entity'), res);
    if (url.pathname === '/api/printer/stream') return send(res, 200, await printerStream(url.searchParams.get('entity')));
    if (url.pathname.startsWith('/api/printer/hls/')) return printerHls(url.pathname.slice('/api/printer/hls/'.length), url.search, res);
    if (url.pathname === '/api/home' && req.method === 'GET') return send(res, 200, await homeState());
    if (url.pathname === '/api/music/browse' && req.method === 'GET') return send(res, 200, await musicBrowse(url.searchParams.get('q') || ''));
    if (url.pathname === '/api/music/play' && req.method === 'POST') {
      await musicPlay(await readBody(req));
      return send(res, 202, { ok: true });
    }
    if (url.pathname === '/api/music/group' && req.method === 'POST') {
      const { leader, entity, join } = await readBody(req);
      await groupAction(String(leader), String(entity), Boolean(join));
      return send(res, 200, await homeState());
    }
    if (url.pathname === '/api/music/queue' && req.method === 'GET') return send(res, 200, await musicQueue(url.searchParams.get('entity') || ''));
    if (url.pathname === '/api/music/start' && req.method === 'POST') {
      const { i } = await readBody(req);
      const b = musicStart[Number(i)];
      if (!b) throw new Error('No such music button');
      inBackground(() => startMusic(Number(i)));
      return send(res, 200, await homeState());
    }
    if (url.pathname === '/api/home/action' && req.method === 'POST') {
      const { entity, action, value } = await readBody(req);
      await homeAction(entity, action, value);
      return send(res, 200, await homeState());
    }
    // static files
    let file = path.normalize(path.join(ROOT, 'public', url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(path.join(ROOT, 'public'))) return send(res, 403, { error: 'forbidden' });
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  } catch (e) {
    console.error(url.pathname, e.message);
    send(res, 502, { error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`Dashboard on http://localhost:${PORT}  (config: ${CONFIG_PATH}, home: ${HA_LIVE ? 'Home Assistant' : 'demo'}${MOCK ? ', MOCK data' : ''})`);
});
