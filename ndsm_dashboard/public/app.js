// iPad dashboard front end. Plain JS, no build step.
(function () {
  const $ = (id) => document.getElementById(id);
  const TZ = 'Europe/Amsterdam';
  const fmtTime = (d) => new Date(d).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
  let cfg = { ferry: { lines: [] }, location: {} };
  let ferryData = null;
  let weatherData = null;
  let rainSummary = null;
  let homeAlerts = [];
  let homeRunning = [];
  const offlineSince = {}; // entity -> { at, name } while Home Assistant reports it unavailable // appliances running right now, for the screensaver: { name, state, end }
  const errors = {};

  // ------------------------------------------------------------ util
  async function api(path, opts) {
    const r = await fetch(path, { cache: 'no-store', ...opts });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.status);
    return j;
  }
  function setError(key, msg) {
    if (msg) errors[key] = msg; else delete errors[key];
    const parts = Object.entries(errors).map(([k, v]) => `<div class="err">${k}: ${esc(v)}</div>`);
    $('status').innerHTML = parts.join('') || '';
  }
  // Line icons (Lucide). Config "icon" may be an icon name ("lightbulb") or one of the emoji below.
  function icon(name, cls = '') {
    const p = (window.ICONS || {})[name];
    return p ? `<svg class="i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>` : '';
  }
  const EMOJI = { '💡': 'lightbulb', '🛋️': 'lamp-floor', '🪟': 'blinds', '🎬': 'clapperboard', '☕': 'coffee', '🛏️': 'bed-double',
    '🫧': 'washing-machine', '🌡️': 'thermometer', '🔒': 'lock', '🌙': 'moon', '🌿': 'leaf', '🔊': 'speaker', '🎛️': 'speaker',
    '🛁': 'bath', '▶': 'play', '📻': 'radio', '📺': 'tv', '🔌': 'power', '✨': 'sparkles' };
  const DOMAIN_ICON = { light: 'lightbulb', switch: 'power', fan: 'wind', input_boolean: 'power', scene: 'sparkles', script: 'sparkles',
    climate: 'thermometer', cover: 'blinds', lock: 'lock', sensor: 'thermometer', media_player: 'speaker' };
  function itemIcon(t) {
    const v = t.icon;
    if (v && window.ICONS && window.ICONS[v]) return icon(v);
    if (v && EMOJI[v]) return icon(EMOJI[v]);
    if (v) return `<span class="emoji">${esc(v)}</span>`;
    return icon(t.kind === 'appliance' ? 'washing-machine' : DOMAIN_ICON[String(t.entity).split('.')[0]] || 'sparkles');
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  // ------------------------------------------------------------ clock
  function tickClock() {
    const now = new Date();
    $('clock').textContent = fmtTime(now);
    $('date').textContent = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
  }

  // ------------------------------------------------------------ weather
  // WMO weather codes -> [text, day icon, night icon]
  const WMO = {
    0: ['Clear', 'sun', 'moon'], 1: ['Mostly clear', 'cloud-sun', 'cloud-moon'], 2: ['Partly cloudy', 'cloud-sun', 'cloud-moon'], 3: ['Overcast', 'cloud'],
    45: ['Fog', 'cloud-fog'], 48: ['Freezing fog', 'cloud-fog'],
    51: ['Light drizzle', 'cloud-drizzle'], 53: ['Drizzle', 'cloud-drizzle'], 55: ['Heavy drizzle', 'cloud-drizzle'], 56: ['Freezing drizzle', 'cloud-drizzle'], 57: ['Freezing drizzle', 'cloud-drizzle'],
    61: ['Light rain', 'cloud-rain'], 63: ['Rain', 'cloud-rain'], 65: ['Heavy rain', 'cloud-rain'], 66: ['Freezing rain', 'cloud-rain'], 67: ['Freezing rain', 'cloud-rain'],
    71: ['Light snow', 'cloud-snow'], 73: ['Snow', 'cloud-snow'], 75: ['Heavy snow', 'snowflake'], 77: ['Snow grains', 'cloud-snow'],
    80: ['Showers', 'cloud-rain'], 81: ['Showers', 'cloud-rain'], 82: ['Violent showers', 'cloud-lightning'], 85: ['Snow showers', 'cloud-snow'], 86: ['Snow showers', 'snowflake'],
    95: ['Thunderstorm', 'cloud-lightning'], 96: ['Thunderstorm, hail', 'cloud-lightning'], 99: ['Thunderstorm, hail', 'cloud-lightning'],
  };
  const wmo = (code, isDay = 1) => { const w = WMO[code] || ['—', 'cloud']; return { text: w[0], icon: icon((!isDay && w[2]) || w[1]) }; };
  // arrow pointing the way the wind blows (a south-westerly points north-east); the title still says where it comes from
  const windArrow = (deg) => `<span class="wind-arrow" style="transform:rotate(${(deg + 180) % 360}deg)" title="from ${compass(deg)}">${icon('arrow-up')}</span>`;
  const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];

  async function loadWeather() {
    try {
      const w = await api('/api/weather');
      const c = w.current;
      const now = wmo(c.weather_code, c.is_day);
      $('w-icon').innerHTML = now.icon;
      $('w-temp').textContent = Math.round(c.temperature_2m) + '°';
      $('w-desc').textContent = `${now.text}, feels ${Math.round(c.apparent_temperature)}°`;
      $('w-details').innerHTML =
        `${windArrow(c.wind_direction_10m)}<b>${Math.round(c.wind_speed_10m)}</b> km/h · today <b>${Math.round(w.today.min)}–${Math.round(w.today.max)}°</b><br>` +
        `<span class="sun"><span class="sun-t">${icon('sunrise')}<b>${fmtTime(w.today.sunrise)}</b></span><span class="sun-t">${icon('sunset')}<b>${fmtTime(w.today.sunset)}</b></span></span>`;
      weatherData = w;
      renderRain(w.rain);
      // chance of rain for every hour; under 20% it's dimmed
      const hours = w.hourly.slice(1, 13);
      $('hourly').innerHTML = hours.map((h, i) => {
        const x = wmo(h.code, h.isDay);
        return `<div class="hour${i >= 6 ? ' more' : ''}"><div class="muted">${fmtTime(h.time).slice(0, 2)}h</div><div class="ic">${x.icon}</div>
          <div class="t">${Math.round(h.temp)}°</div><div class="p${h.pop >= 20 ? '' : ' low'}">${h.pop == null ? '–' : h.pop + '%'}</div></div>`;
      }).join('');
      $('week').innerHTML = weekRowsHTML();
      setError('Weather', w.mock ? 'mock data' : null);
    } catch (e) { setError('Weather', e.message); }
  }

  function renderRain(rain) {
    const now = Date.now();
    // Skip forecast points that have already passed (e.g. after a long network outage).
    const pts = rain.points.filter((p) => new Date(p.time) > now - 5 * 60e3);
    const WET = 0.1;
    const firstWet = pts.find((p) => p.mmh >= WET);
    const wetNow = pts[0] && pts[0].mmh >= WET;
    const mins = (p) => Math.max(0, Math.round((new Date(p.time) - now) / 60e3));
    let text;
    if (!pts.length) text = 'Rain forecast out of date';
    else if (!firstWet) text = 'Dry for the next 2 hours';
    else if (wetNow) {
      const dry = pts.find((p) => p.mmh < WET);
      text = dry ? `Raining now · dry in ~${mins(dry)} min (${fmtTime(dry.time)})` : 'Raining for the next 2 hours';
    } else {
      const peak = Math.max(...pts.map((p) => p.mmh));
      const kind = peak < 1 ? 'Light rain' : peak < 4 ? 'Rain' : 'Heavy rain';
      text = `${kind} in ~${mins(firstWet)} min (${fmtTime(firstWet.time)})`;
    }
    const peakAll = pts.length ? Math.max(...pts.map((p) => p.mmh)) : 0;
    rainSummary = { text, wet: Boolean(firstWet),
      // when rain is coming but not falling yet: the screensaver shows a warning for it
      startsAt: firstWet && !wetNow ? firstWet.time : null,
      kind: peakAll < 1 ? 'Light rain' : peakAll < 4 ? 'Rain' : 'Heavy rain' };
    $('rain-summary').textContent = text;
    $('rain-summary').className = 'rain-summary' + (firstWet ? ' wet' : '');

    // bar chart; log-ish scale so drizzle is still visible
    const W = 300, H = 90, n = pts.length, bw = W / n;
    $('rain-chart').setAttribute('viewBox', `0 0 ${W} ${H}`); // bars are drawn on a 90-high canvas
    const scale = (mm) => mm <= 0 ? 0 : Math.min(1, Math.log10(1 + mm * 3) / Math.log10(1 + 10 * 3));
    const bars = pts.map((p, i) => {
      const h = Math.max(scale(p.mmh) * (H - 8), p.mmh > 0 ? 3 : 0);
      return `<rect x="${i * bw + 1}" y="${H - h}" width="${bw - 2}" height="${h}" rx="2" style="fill:var(--blue)" opacity="${0.45 + scale(p.mmh) * 0.55}"/>`;
    }).join('');
    // dashed lines every 30 minutes (the 1 hour one a little stronger) instead of clock labels
    const t0 = new Date(pts[0].time).getTime(), step = (rain.stepMinutes || 5) * 60e3, span = n * step;
    const marks = [30, 60, 90].map((m) => {
      const x = ((now + m * 60e3 - t0) / span) * W;
      return x > 2 && x < W - 2 ? `<line x1="${x}" x2="${x}" y1="0" y2="${H}" stroke="rgba(239,232,220,${m === 60 ? .28 : .14})" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>` : '';
    }).join('');
    $('rain-chart').innerHTML = marks + bars;
  }

  // ------------------------------------------------------------ ferries
  // On a phone the ferries can show the way home instead: boats to NDSM from Centraal and Pontsteiger.
  // ferryData is always the boats leaving NDSM (the screensaver and alerts use it); ferryHome is the way back.
  let ferryHome = null;
  let ferryDir = localStorage.getItem('ferryDir') === 'home' ? 'home' : 'away';
  const showingHome = () => ferryDir === 'home' && isPhone();
  const shownFerries = () => (showingHome() ? ferryHome : ferryData);
  async function loadFerries() {
    try {
      const [away, home] = await Promise.all([api('/api/ferries'), showingHome() ? api('/api/ferries?dir=home') : null]);
      ferryData = away;
      if (home) ferryHome = home;
      renderFerries();
      setError('Ferries', ferryData.mock ? 'mock data' : null);
    } catch (e) { setError('Ferries', e.message); }
  }
  function setFerryDir(dir) {
    ferryDir = dir;
    localStorage.setItem('ferryDir', dir);
    renderFerryDir();
    if (dir === 'home' && !ferryHome) $('ferries').innerHTML = '<div class="empty">Loading…</div>';
    renderFerries(); loadFerries();
  }
  function renderFerryDir() {
    for (const b of document.querySelectorAll('#ferry-dir button')) b.classList.toggle('active', b.dataset.dir === ferryDir);
  }
  $('ferry-dir').addEventListener('click', (e) => { const b = e.target.closest('button[data-dir]'); if (b) setFerryDir(b.dataset.dir); });
  renderFerryDir();

  function renderFerries() {
    const fd = shownFerries();
    if (!fd) return;
    $('ferry-alerts').innerHTML = (fd.alerts || []).map((a) =>
      `<div class="f-alert ${a.level}"><span>${icon(a.level === 'warn' ? 'triangle-alert' : 'info')}</span><span>${esc(a.text)}${a.source ? `<span class="src">${esc(a.source)} service message</span>` : ''}</span></div>`).join('');
    renderAlerts();
    const now = Date.now();
    const deps = fd.departures.filter((d) => new Date(d.expected) > now - 30e3);
    // group by line + destination; order by the configured line order, then by next departure
    const groups = new Map();
    for (const d of deps) {
      const k = d.line + '|' + d.destination;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(d);
    }
    const order = cfg.ferry.lines || [];
    const sorted = [...groups.values()].sort((a, b) => {
      const ia = order.indexOf(a[0].line), ib = order.indexOf(b[0].line);
      if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      return a[0].expected.localeCompare(b[0].expected);
    });
    if (!sorted.length) { $('ferries').innerHTML = '<div class="empty">No departures in the feed right now.</div>'; return; }

    $('ferries').innerHTML = sorted.map((list) => {
      const minsTo = (d) => Math.round((new Date(d.expected) - now) / 60e3);
      const delay = (d) => Math.round((new Date(d.expected) - new Date(d.planned)) / 60e3);
      // the next boat that's running (whether to run for it is up to you)
      const catchable = list.filter((d) => !d.cancelled && minsTo(d) >= 0);
      const next = catchable[0] || list[0];
      const m = minsTo(next);
      const lateTag = (d) => delay(d) >= 1 ? `<span class="late">+${delay(d)}</span>` : '';
      // the boat after that one, so you can see whether it's worth rushing
      const second = catchable.find((d) => d !== next && new Date(d.expected) > new Date(next.expected));
      const m2 = second ? minsTo(second) : null;
      const also = second ? `<span class="also">also in ${m2} min</span>` : '';
      return `<button class="line-card" data-line="${esc(next.line)}" data-dest="${esc(next.destination)}">
        <div class="lc-top"><span class="line-badge ${esc(next.line)}">${esc(next.line)}</span><span class="dest">${esc(ferryLabel(next))}</span>
          <span class="mins">${m <= 0 ? 'now' : m}${m > 0 ? '<small>min</small>' : ''}</span></div>
        <div class="lc-sub"><span>${fmtTime(next.expected)}${lateTag(next)}${next.realtime ? '<span class="live-dot" title="live"></span>' : ''}</span>${also}</div>
      </button>`;
    }).join('');
    $('ferry-updated').textContent = 'updated ' + fmtTime(fd.updated);
    if (infoLine && !$('info-sheet').hidden) $('info-card').innerHTML = ferrySheetHTML(infoLine.line, infoLine.dest);
  }

  // ------------------------------------------------------------ info sheets: ferry timetable, 7-day forecast
  // A ferry "night" runs until 04:00: after midnight still counts as tonight.
  const localEpoch = (date, hhmm) => { // "2026-12-08", "04:00" in Amsterdam -> ms
    const guess = Date.parse(`${date}T${hhmm}:00Z`);
    return guess + (guess - Date.parse(new Date(guess).toLocaleString('sv-SE', { timeZone: TZ }).replace(' ', 'T') + 'Z'));
  };
  function nightEnd(now = new Date()) {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));
    const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now) + 'T12:00:00Z');
    if (hour >= 4) d.setUTCDate(d.getUTCDate() + 1);
    return localEpoch(d.toISOString().slice(0, 10), '04:00');
  }
  function openInfo(html) { alertsOpen = false; $('info-card').classList.remove('wide'); $('info-card').innerHTML = html; $('info-sheet').hidden = false; $('info-card').scrollTop = 0; }
  function closeInfo() { $('info-sheet').hidden = true; infoLine = null; scenesRoom = null; alertsOpen = false; inputsFor = null; }
  let infoLine = null; // which ferry line the open timetable shows, so it can refresh
  $('info-sheet').addEventListener('click', (e) => { if (e.target.id === 'info-sheet') closeInfo(); });

  // the way home reads "from Centraal Station"; boats leaving NDSM show where they go
  const ferryLabel = (d) => (d.from ? `from ${d.from}` : d.destination);
  function ferrySheetHTML(line, dest) {
    const now = Date.now(), end = nightEnd();
    const ferryData = shownFerries(); // the direction on screen (the outer ferryData is always from NDSM)
    const all = ferryData.departures.filter((d) => d.line === line && d.destination === dest);
    const tonight = all.filter((d) => new Date(d.expected) > now - 30e3 && new Date(d.planned) < end);
    const running = tonight.filter((d) => !d.cancelled);
    const last = running[running.length - 1];
    // Is the last one really the last boat? Only if the feed clearly reaches past it: a later departure
    // (any line, or tomorrow morning) at least 45 min after it. Otherwise GVB hasn't published that far yet.
    const horizon = Math.max(...ferryData.departures.map((d) => new Date(d.expected).getTime()));
    const sure = last && (horizon - new Date(last.expected).getTime() >= 45 * 60e3 || all.some((d) => new Date(d.planned) >= end));
    const delay = (d) => Math.round((new Date(d.expected) - new Date(d.planned)) / 60e3);
    const nextIdx = running.findIndex((d) => new Date(d.expected) >= now);
    const cells = tonight.map((d) => {
      const cls = [d.cancelled ? 'cancel' : '', d === last && sure ? 'last' : '', d === running[nextIdx] ? 'next' : ''].join(' ');
      return `<span class="tt ${cls}">${fmtTime(d.expected)}${delay(d) >= 1 && !d.cancelled ? `<small>+${delay(d)}</small>` : ''}${d === last && sure ? '<em>last boat</em>' : ''}</span>`;
    }).join('');
    // just the timetable: the last boat is marked once it's certain, the next one is outlined
    return `<div class="is-head"><div class="is-title"><span class="line-badge ${esc(line)}">${esc(line)}</span>${esc(all[0] ? ferryLabel(all[0]) : dest)}</div></div>
      ${cells ? `<div class="tt-grid">${cells}</div>` : '<div class="empty">No more boats in the feed tonight.</div>'}`;
  }
  $('ferries').addEventListener('click', (e) => {
    const c = e.target.closest('.line-card'); if (!c || !shownFerries()) return;
    infoLine = { line: c.dataset.line, dest: c.dataset.dest };
    openInfo(ferrySheetHTML(infoLine.line, infoLine.dest));
  });

  function weatherSheetHTML() {
    return `<div class="is-head"><div class="is-title">Next 7 days</div></div>
      <div class="wk">${weekRowsHTML()}</div>`;
  }
  function weekRowsHTML() {
    const days = weatherData.days || [];
    const lo = Math.min(...days.map((d) => d.min)), hi = Math.max(...days.map((d) => d.max)), span = Math.max(1, hi - lo);
    const rows = days.map((d, i) => {
      const x = wmo(d.code, 1);
      const name = i === 0 ? 'Today' : new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
      const left = ((d.min - lo) / span) * 100, width = ((d.max - d.min) / span) * 100;
      return `<div class="wk-row">
        <div class="wk-day">${name}</div>
        <div class="wk-ic">${x.icon}</div>
        <div class="wk-txt">${esc(x.text)}<span>${d.pop >= 10 ? `<i class="wk-rain">${d.pop}%${d.rain >= 0.1 ? ` · ${d.rain.toFixed(1)} mm` : ''}</i> · ` : ''}<b class="wk-wind">${windArrow(d.windDir)}${Math.round(d.wind)} km/h</b></span></div>
        <div class="wk-t lo">${Math.round(d.min)}°</div>
        <div class="wk-bar"><i style="left:${left}%;width:${Math.max(width, 4)}%"></i></div>
        <div class="wk-t">${Math.round(d.max)}°</div>
      </div>`;
    }).join('');
    return rows || '<div class="empty">No forecast yet.</div>';
  }
  // on a phone the 7 days are already on the Now tab, under the ferries
  $('weather-panel').addEventListener('click', () => { if (weatherData && !isPhone()) { infoLine = null; openInfo(weatherSheetHTML()); } });

  // ------------------------------------------------------------ smart home
  let homeBusy = false;
  const armed = {};

  async function loadHome() {
    if (homeBusy) return;
    try { renderHome(await api('/api/home')); }
    catch (e) { setError('Home', e.message); }
  }

  function tileKind(t) {
    if (t.kind) return t.kind;
    const d = t.entity.split('.')[0];
    if (['light', 'switch', 'fan', 'input_boolean'].includes(d)) return 'toggle';
    if (d === 'scene' || d === 'script') return 'scene';
    return d; // climate, cover, lock, sensor ...
  }

  // remaining time may be minutes, hours, seconds, "1:05:00" or a finish timestamp
  function remainingMinutes(r) {
    if (!r || r.state == null || r.state === 'unknown' || r.state === 'unavailable') return null;
    const v = String(r.state);
    if (/^\d+(\.\d+)?$/.test(v)) {
      const n = Number(v);
      return Math.round(r.unit === 'h' ? n * 60 : r.unit === 's' ? n / 60 : n);
    }
    if (/^\d+:\d{2}(:\d{2})?$/.test(v)) { const [h, m] = v.split(':').map(Number); return h * 60 + m; }
    const t = Date.parse(v);
    return isNaN(t) ? null : Math.max(0, Math.round((t - Date.now()) / 60e3));
  }

  const dismissed = JSON.parse(localStorage.getItem('dismissed') || '{}');
  // Which finish this is: "end" while the status says so, else the time of the appliance's "complete"
  // event (the LG washer only shows "end" for a moment before powering off). Null when not finished.
  let washPick = null; // appliance whose "Ready by" times are open
  // finish time in ms: a timestamp sensor as is; minutes-left sensors are pinned on first sight so the
  // countdown doesn't jump back each refresh
  const washEnds = {};
  function washEnd(t, left) {
    const v = t.remaining && Date.parse(t.remaining.state);
    if (v && !/^\d+(\.\d+)?$/.test(String(t.remaining.state))) return v;
    if (left == null) return null;
    const guess = Date.now() + left * 60e3, prev = washEnds[t.entity];
    washEnds[t.entity] = prev && Math.abs(prev - guess) < 90e3 ? prev : guess;
    return washEnds[t.entity];
  }
  const fmtLeft = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')} left`;
  };
  function tickWash() {
    for (const el of document.querySelectorAll('.cd[data-end]')) el.textContent = fmtLeft(Number(el.dataset.end) - Date.now());
    for (const el of document.querySelectorAll('.wash-prog i[data-end]')) {
      const end = Number(el.dataset.end), total = Number(el.dataset.total);
      el.style.width = Math.min(100, Math.max(0, (1 - (end - Date.now()) / total) * 100)) + '%';
    }
  }
  setInterval(tickWash, 1000);
  function finishKey(t) {
    if ((t.doneStates || ['end']).includes(t.state) || (t.failStates || []).includes(t.state)) return 'end';
    const idle = (t.idleStates || ['power_off', 'off']).includes(t.state);
    const at = t.finished && Date.parse(t.finished.at);
    // a finish shows for 1 hour, then the tile goes back to idle
    return idle && at && Date.now() - at < 3600e3 ? t.finished.at : null;
  }
  // the tile's own icon (a printer, say) where it's one of ours, else the washing machine
  const applianceIcon = (t) => (t.icon && window.ICONS && window.ICONS[t.icon] ? t.icon : 'washing-machine');
  function applianceTile(t, base) {
    const key = finishKey(t), done = key != null;
    const idle = (t.idleStates || ['power_off', 'off']).includes(t.state);
    if (!done && dismissed[t.entity]) { delete dismissed[t.entity]; localStorage.setItem('dismissed', JSON.stringify(dismissed)); }
    if (done && dismissed[t.entity] && dismissed[t.entity] !== key && dismissed[t.entity] !== true) { delete dismissed[t.entity]; localStorage.setItem('dismissed', JSON.stringify(dismissed)); }
    const left = remainingMinutes(t.remaining);
    const pretty = (s) => String(s).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    let label, cls = '';
    const when = key && key !== 'end' ? ' at ' + fmtTime(Date.parse(key)) : '';
    const c = t.controls, e = esc(t.entity);
    // washer controls: only what LG will accept right now (it needs Remote Start pressed on the machine)
    let ctlHTML = '', pickHTML = '', hint = '';
    if (c) {
      const btn = (label, attrs, main) => `<button class="wash-btn${main ? ' main' : ''}" ${attrs} data-e="${e}">${label}</button>`;
      if (t.state === 'reserved') ctlHTML = btn('Cancel', 'data-wash="stop"');
      else if (t.state === 'pause') ctlHTML = c.remoteStart ? btn(icon('play') + ' Resume', 'data-wash="start"', true) : '';
      else if (!idle && !done) ctlHTML = c.remoteStart ? btn(icon('pause') + ' Pause', 'data-wash="stop"') : '';
      else if (c.remoteStart) ctlHTML = btn(icon('play') + ' Start', 'data-wash="start"', true) + btn('Ready by…', 'data-wash-pick');
      else if (t.state !== 'power_off' && t.state !== 'off' && t.state !== 'unavailable') hint = 'Press Remote Start on the machine to start it from here';
      if (c.remoteStart && washPick === t.entity && (idle || done)) {
        const max = (c.delay && c.delay.max) || 19;
        const hours = [3, 4, 5, 6, 7, 8, 9, 10, 12, 14].filter((h) => h <= max);
        pickHTML = `<div class="wash-pick">${hours.map((h) => `<button class="wash-h" data-wash-h="${h}" data-e="${e}">${fmtTime(Date.now() + h * 3600e3)}<small>in ${h} h</small></button>`).join('')}</div>`;
      }
    }
    const failed = (t.failStates || []).includes(t.state);
    if (done) { const word = failed ? 'Failed' : 'Finished'; label = dismissed[t.entity] ? `${word}${when}` : `${word}${when} · tap to clear`; cls = dismissed[t.entity] ? '' : ' done'; }
    else if (t.state === 'reserved') label = 'Starts later' + (c && c.readyAt ? ` · ready ${fmtTime(Date.parse(c.readyAt))}` : '');
    else if (idle) label = hint || 'Off';
    let live = '', running = null, saverState = null;
    if (!done && !idle && t.state !== 'reserved') {
      cls = ' on';
      label = (t.stateLabels || {})[t.state] || pretty(t.state);
      // a 3D printer: percent done and layer x of y (the screensaver shows a progress bar instead)
      saverState = label;
      const pct = Number.isFinite(t.progress) ? Math.round(t.progress) : null;
      if (pct != null) label += ` · ${pct}%`;
      if (t.layers && t.layers.every(Number.isFinite) && t.layers[1] > 0) label += ` · layer ${t.layers[0]} of ${t.layers[1]}`;
      // live countdown to the finish time (LG reports it as a timestamp), ticking every second
      const end = washEnd(t, left);
      const totalMin = remainingMinutes(t.total);
      running = { name: t.name, state: saverState || label, end, icon: applianceIcon(t), pct, totalMs: totalMin ? totalMin * 60e3 : null };
      if (end) {
        const total = remainingMinutes(t.total);
        live = ` · <span class="cd" data-end="${end}"></span> · ready ${fmtTime(end)}` +
          (total ? `<div class="wash-prog"><i data-end="${end}" data-total="${total * 60e3}"></i></div>` : '');
      }
      if (Number.isFinite(t.progress)) live += `<div class="wash-prog"><i style="width:${Math.min(100, Math.max(0, t.progress))}%"></i></div>`;
    }
    // a 3D printer: a problem or low filament shows on the tile and the screensaver; press and hold for details
    const pr = t.printer, extra = [];
    if (pr && pr.errors.length && t.state !== 'unavailable') {
      cls += ' warn'; label = 'Needs attention · ' + pr.errors[0];
      extra.push({ name: t.name, icon: applianceIcon(t), warn: `${t.name} needs attention`, sub: pr.errors[0] });
    } else if (pr && pr.low) {
      cls += ' warn'; label += ` · ${pr.low.type || 'filament'} low (${pr.low.remain}%)`;
      extra.push({ name: t.name, icon: applianceIcon(t), warn: `${t.name}: ${pr.low.type || 'filament'} running low`, sub: `${pr.low.remain}% left${pr.low.slot !== 'External' ? ' in slot ' + pr.low.slot : ''}` });
    }
    if (pr) cls += ' adjustable';
    const tag = ctlHTML ? 'div' : 'button'; // controls are buttons, so the tile itself can't be one
    return { html: `<${tag} class="tile wide-row${cls}${ctlHTML ? ' has-ctl' : ''}" ${base}${tag === 'div' ? ' role="button"' : ''}><div class="ic">${itemIcon(t)}</div>
      <div><div class="nm">${esc(t.name)}</div><div class="st">${esc(label)}${live}</div></div>${ctlHTML ? `<div class="wash-ctl">${ctlHTML}</div>` : ''}${pickHTML}</${tag}>`,
      alert: done && !dismissed[t.entity] ? { name: t.name, failed, icon: applianceIcon(t) } : null, extra, running };
  }

  // Air purifier: tap to turn on/off, press and hold for its modes.
  // Philips allergen index: 1-3 good, 4-6 fair, 7-9 poor, 10-12 very poor.
  const PRESET_LABEL = { auto: 'Auto', sleep: 'Sleep', medium: 'Medium', turbo: 'Turbo', allergen: 'Allergen', pollution: 'Pollution' };
  const iaiLevel = (n) => (n <= 3 ? 'good' : n <= 6 ? 'fair' : n <= 9 ? 'poor' : 'very poor');
  const purNum = (x) => (x && Number.isFinite(parseFloat(x.state)) ? parseFloat(x.state) : null);
  function purMode(t) {
    const a = t.attributes;
    return t.state === 'on' ? PRESET_LABEL[a.preset_mode] || (a.preset_mode ? String(a.preset_mode).replace(/^./, (c) => c.toUpperCase()) : 'On')
      : t.state === 'unavailable' ? 'Unavailable' : 'Off';
  }
  // full width, with the air readings; the modes are under press and hold
  function purifierTile(t, base) {
    const on = t.state === 'on', r = t.readings || {}, pm = purNum(r.pm25), iai = purNum(r.allergen);
    const label = [purMode(t), pm != null ? `PM2.5 ${pm} ${r.pm25.unit || 'µg/m³'}` : '', iai != null ? `Allergen ${iai} · ${iaiLevel(iai)}` : ''].filter(Boolean).join(' · ');
    return `<button class="tile wide-row adjustable${on ? ' on' : ''}${t.state === 'unavailable' ? ' unavailable' : ''}" ${base}>
      <div class="ic">${itemIcon(t)}</div><div><div class="nm">${esc(t.name)}</div><div class="st">${esc(label)}</div></div></button>`;
  }
  function openPurifier(t) {
    sheetEntity = t.entity;
    $('ls-card').innerHTML = `
      <div class="ls-head"><div><div class="ls-name">${esc(t.name)}</div><div class="ls-state" id="ls-state"></div></div>
        <button class="ls-power" id="ls-power" aria-label="On or off">${icon('power')}</button></div>
      <div class="pur-read" id="pur-read"></div>
      ${(t.attributes.preset_modes || []).length ? `<div class="ls-label">Mode</div><div class="ls-effects" id="pur-modes"></div>` : ''}`;
    updateSheetHead();
    $('light-sheet').hidden = false;
  }
  function purifierHead(t) {
    const on = t.state === 'on', r = t.readings || {}, pm = purNum(r.pm25), iai = purNum(r.allergen);
    $('ls-state').textContent = purMode(t);
    $('ls-power').classList.toggle('on', on);
    $('pur-read').innerHTML = [pm != null ? `<div><b>${pm}</b><span>PM2.5 ${esc(r.pm25.unit || 'µg/m³')}</span></div>` : '',
      iai != null ? `<div><b>${iai}</b><span>Allergen index · ${iaiLevel(iai)}</span></div>` : ''].join('');
    if ($('pur-modes')) $('pur-modes').innerHTML = (t.attributes.preset_modes || []).map((m) =>
      `<button class="${on && t.attributes.preset_mode === m ? 'on' : ''}" data-preset="${esc(m)}">${esc(PRESET_LABEL[m] || m)}</button>`).join('');
  }

  // ------------------------------------------------------------ TV / projector window (press and hold its tile)
  // Volume, inputs and a power button (off only: the Freestyle can't be switched on over the network).
  function openMedia(t) {
    sheetEntity = t.entity;
    const vol = Math.round((t.attributes.volume_level ?? 0) * 100), srcs = t.attributes.source_list || [];
    $('ls-card').innerHTML = `
      <div class="ls-head"><div><div class="ls-name">${esc(t.name)}</div><div class="ls-state" id="ls-state"></div></div>
        <button class="ls-power on" id="md-power" aria-label="Turn off">${icon('power')}</button></div>
      <div class="ls-label">Volume <span id="md-vol-v">${vol}</span></div>
      <input type="range" class="ls-range ls-bri" id="md-vol" min="0" max="100" value="${vol}">
      ${srcs.length > 1 ? `<div class="ls-label">Input</div><div class="ls-effects" id="md-src">${srcs.map((x) =>
        `<button data-md-src="${esc(x)}" class="${x === t.attributes.source ? 'on' : ''}">${esc(srcLabel(x))}</button>`).join('')}</div>` : ''}`;
    updateSheetHead();
    $('light-sheet').hidden = false;
  }
  function mediaHead(t) {
    const st = t.state, src = t.attributes.source;
    $('ls-state').textContent = st === 'playing' ? 'Playing' : st === 'paused' ? 'Paused' : ['off', 'standby'].includes(st) ? 'Off' : st === 'unavailable' ? 'Unavailable' : 'On';
    if ($('md-src')) for (const b of $('md-src').querySelectorAll('[data-md-src]')) b.classList.toggle('on', b.dataset.mdSrc === src);
  }
  $('light-sheet').addEventListener('input', (ev) => { if (ev.target.id === 'md-vol') $('md-vol-v').textContent = ev.target.value; });
  $('light-sheet').addEventListener('change', (ev) => { if (ev.target.id === 'md-vol') act(sheetEntity, 'volume', Number(ev.target.value) / 100, null); });
  $('light-sheet').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-md-src]');
    if (b) { for (const x of $('md-src').querySelectorAll('[data-md-src]')) x.classList.toggle('on', x === b); return act(sheetEntity, 'source', b.dataset.mdSrc, b); }
    if (ev.target.closest('#md-power')) { const e = sheetEntity; closeSheet(); return act(e, 'toggle', null, null); }
  });

  // ------------------------------------------------------------ 3D printer window (press and hold the tile)
  // The print and its preview, temperatures, the AMS spools and any problem. The chamber light is the button.
  function openPrinter(t) {
    sheetEntity = t.entity;
    $('ls-card').classList.add('pr-card');
    $('ls-card').innerHTML = `
      <div class="ls-head"><div><div class="ls-name">${esc(t.name)}</div><div class="ls-state" id="ls-state"></div></div>
        <button class="ls-power" id="pr-light" aria-label="Chamber light">${icon('lightbulb')}</button></div>
      <div class="pr-cols"><div class="pr-cam" id="pr-cam-box"${t.printer.camera ? '' : ' hidden'}><video id="pr-video" muted playsinline autoplay hidden></video><img id="pr-cam" alt="Printer camera" hidden><span id="pr-cam-note">Connecting to the camera…</span></div>
      <div id="pr-body"></div></div>`;
    $('ls-card').classList.toggle('pr-wide', Boolean(t.printer.camera));
    updateSheetHead();
    $('light-sheet').hidden = false;
    if (t.printer.camera) startCam(t.entity);
  }
  // live view: video (about 13 frames a second, a few seconds behind) where the browser plays HLS, as the
  // iPad does; otherwise, or if the video fails, a still once a minute. Only while the window is open.
  let camTimer = null;
  async function startCam(entity, retried) {
    const v = $('pr-video'), note = $('pr-cam-note');
    // Safari (and every browser on the iPad) plays Home Assistant's HLS well; Chrome's own HLS player
    // can't read the first segment of a fresh stream, so other browsers get stills
    const ua = navigator.userAgent, webkit = /iPad|iPhone|iPod/.test(ua) || (/Safari\//.test(ua) && !/Chrome\/|Chromium|Edg\//.test(ua)) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
    if (webkit && v.canPlayType('application/vnd.apple.mpegurl')) {
      // the video takes several seconds to start: show a still meanwhile
      if (!retried) showStill(entity);
      try {
        const r = await api('/api/printer/stream?entity=' + encodeURIComponent(entity));
        if (sheetEntity !== entity) return;
        v.onplaying = () => { note.hidden = true; v.hidden = false; $('pr-cam').hidden = true; };
        // a dropped stream gets one fresh start, then stills
        v.onerror = () => { v.hidden = true; if (!retried && sheetEntity === entity) startCam(entity, true); else stillLoop(entity); };
        v.src = r.url;
        v.play().catch(() => {});
        return;
      } catch { /* no stream: stills instead */ }
    }
    stillLoop(entity);
  }
  function showStill(entity) {
    const img = $('pr-cam'), note = $('pr-cam-note');
    if (!img || sheetEntity !== entity || $('light-sheet').hidden) return false;
    img.onload = () => { note.hidden = true; if ($('pr-video').hidden) img.hidden = false; };
    img.onerror = () => { if ($('pr-video').hidden) { note.hidden = false; note.textContent = 'Camera not answering'; } };
    img.src = '/api/printer/camera?entity=' + encodeURIComponent(entity) + '&t=' + Date.now();
    return true;
  }
  function stillLoop(entity) {
    if (!showStill(entity)) return;
    clearTimeout(camTimer);
    camTimer = setTimeout(() => stillLoop(entity), 60e3);
  }
  function stopCam() {
    clearTimeout(camTimer);
    const v = $('pr-video');
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
  }
  const minsLeft = (end) => {
    const m = Math.max(0, Math.ceil((end - Date.now()) / 60e3));
    return (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`) + ' left';
  };
  function printerHead(t) {
    const pr = t.printer, deg = (v) => (v == null ? '–' : Math.round(v) + '°');
    const pct = Number.isFinite(t.progress) ? Math.round(t.progress) : null;
    const end = t.remaining && Date.parse(t.remaining.state);
    const busy = !(t.idleStates || []).includes(t.state) && !finishKey(t);
    const status = (t.stateLabels || {})[t.state] || String(t.state).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    $('ls-state').textContent = (t.failStates || []).includes(t.state) ? 'Failed' : (t.doneStates || []).includes(t.state) ? 'Finished' : status;
    $('pr-light').classList.toggle('on', pr.light === 'on');
    const spool = (x) => `<div class="pr-tray${x.active ? ' on' : ''}${x.empty ? ' empty' : ''}">
      <i style="background:${x.color && /^#[0-9a-f]{6,8}$/i.test(x.color) ? x.color : 'transparent'}"></i>
      <b>${esc(x.empty ? 'Empty' : x.type || '')}</b><span>${esc(x.empty ? '' : x.name || '')}</span>
      <div class="pr-left">${x.remain != null ? `<em style="width:${x.remain}%"></em>` : ''}</div><small>${x.remain != null ? x.remain + '%' : x.empty ? '' : '–'}</small></div>`;
    $('pr-body').innerHTML = `
      ${pr.errors.length ? `<div class="pr-err">${icon('triangle-alert')}<div>${pr.errors.map(esc).join('<br>')}</div></div>` : ''}
      ${busy || pr.task ? `<div class="pr-job">${pr.cover ? `<img src="${esc(pr.cover)}" alt="">` : ''}<div>
        <div class="pr-task">${esc(pr.task || '')}</div>
        <div class="pr-sub">${[pct != null ? pct + '%' : '', t.layers && t.layers[1] ? `layer ${t.layers[0]} of ${t.layers[1]}` : '',
          busy && end ? `${minsLeft(end)} · ready ${fmtTime(end)}` : ''].filter(Boolean).join(' · ')}</div>
        ${pct != null ? `<div class="wash-prog"><i style="width:${pct}%"></i></div>` : ''}</div></div>` : ''}
      <div class="pr-temps">
        <div><b>${deg(pr.nozzle[0])}</b><span>Nozzle${pr.nozzle[1] ? ' · to ' + deg(pr.nozzle[1]) : ''}</span></div>
        <div><b>${deg(pr.bed[0])}</b><span>Bed${pr.bed[1] ? ' · to ' + deg(pr.bed[1]) : ''}</span></div>
        <div><b>${deg(pr.chamber)}</b><span>Chamber</span></div></div>
      ${pr.trays.length ? `<div class="ls-label">AMS${pr.humidity != null ? ` <span>Humidity ${Math.round(pr.humidity)}%</span>` : ''}</div>
        <div class="pr-ams">${pr.trays.map(spool).join('')}</div>` : ''}
      ${pr.external ? `<div class="ls-label">External spool</div><div class="pr-ams">${spool(pr.external)}</div>` : ''}`;
  }

  // Taps show their result straight away; Home Assistant can take a second or two to report the new
  // state, so until it does (or 6 s pass) the tile keeps showing what you asked for.
  const expect = {}; // entity -> { state, until }
  let lastHome = null;
  const reached = (want, st) => st === want || (want === 'open' && st === 'opening') || (want === 'closed' && st === 'closing');
  function expectState(t, state) { expect[t.entity] = { state, until: Date.now() + 6000 }; }
  // brightness and white or colour asked for, as Home Assistant reports them, so the tile shows them now
  function lightAttrs(v) {
    const a = {};
    if (v.brightness_pct) a.brightness = Math.round(v.brightness_pct * 2.55);
    if (v.color_temp_kelvin) Object.assign(a, { color_mode: 'color_temp', color_temp_kelvin: v.color_temp_kelvin });
    if (v.hs_color) Object.assign(a, { color_mode: 'hs', hs_color: v.hs_color });
    return Object.keys(a).length ? a : null;
  }
  function attrsReached(want, got) {
    if (!want) return true;
    if (want.brightness != null && Math.abs((got.brightness || 0) - want.brightness) > 12) return false;
    if (want.color_temp_kelvin != null && Math.abs((got.color_temp_kelvin || 0) - want.color_temp_kelvin) > 150) return false;
    return true;
  }
  let sceneExpect = null;

  function renderHome(h) {
    lastHome = h;
    for (const t of h.tiles) {
      const x = expect[t.entity];
      if (!x) continue;
      if ((reached(x.state, t.state) && attrsReached(x.attrs, t.attributes)) || Date.now() > x.until) delete expect[t.entity];
      else { t.state = x.state; if (x.attrs) t.attributes = { ...t.attributes, ...x.attrs }; }
    }
    // a scene just picked shows as the one on until the lights report it (or 6 s pass)
    if (sceneExpect && h.scenes && h.scenes[sceneExpect.room]) {
      const list = h.scenes[sceneExpect.room];
      if (list[sceneExpect.i]?.active || Date.now() > sceneExpect.until) sceneExpect = null;
      else list.forEach((sc, i) => { sc.active = i === sceneExpect.i; });
    }
    const alerts = [], running = [];
    // not connected to Home Assistant: say so in the status line, like mock weather and ferries
    setError('Home', h.mode === 'live' ? null : 'demo data');
    const tileHTML = (t) => {
      const kind = tileKind(t);
      const st = t.state;
      const unavailable = st === 'unavailable' ? ' unavailable' : '';
      const base = `data-entity="${esc(t.entity)}" data-kind="${kind}"`;
      if (kind === 'appliance') { const a = applianceTile(t, base); if (a.alert) alerts.push(a.alert); alerts.push(...(a.extra || [])); if (a.running) running.push(a.running); return a.html; }
      if (kind === 'purifier') return purifierTile(t, base);
      if (kind === 'climate') {
        const target = t.attributes.temperature ?? '--';
        const cur = t.attributes.current_temperature;
        return `<div class="tile wide${unavailable}" ${base}>
          <div class="nm"><span class="ic-inline">${itemIcon(t)}</span>${esc(t.name)} <span class="st">${cur != null ? 'now ' + cur + '°' : ''} · ${esc(st)}</span></div>
          <div class="climate"><button data-step="-0.5" aria-label="Lower">${icon('minus')}</button><div class="target">${target}°</div><button data-step="0.5" aria-label="Higher">${icon('plus')}</button></div>
        </div>`;
      }
      let label = st, on = false, adjustable = '';
      if (kind === 'toggle') {
        on = st === 'on'; label = on ? 'On' : 'Off';
        const pct = brightnessPct(t);
        if (on && pct != null) label += ` · ${pct}%`;
        if (lightCaps(t).dim) adjustable = ' adjustable';
      }
      if (kind === 'scene') label = 'Tap to run';
      if (kind === 'cover') {
        on = st === 'open'; label = st[0].toUpperCase() + st.slice(1);
        const pos = t.attributes.current_position;
        if (st === 'open' && pos != null && pos > 0 && pos < 100 && !t.parts) label += ` · ${pos}%`;
        if (coverCanSet(t)) adjustable = ' adjustable';
      }
      // group tiles: say when only some of them are on/open
      if (t.count && t.count.on < t.count.live && (st === 'on' || st === 'open')) label += ` · ${t.count.on} of ${t.count.live}`;
      if (kind === 'lock') { on = st === 'unlocked'; label = armed[t.entity] ? 'Tap again to unlock' : st[0].toUpperCase() + st.slice(1); }
      if (kind === 'sensor') label = `${st}${t.attributes.unit_of_measurement || t.unit || ''}`;
      // a TV or projector: Off, On (with its input), Playing or Paused; tap turns it off, press and hold for volume and inputs
      if (kind === 'media_player') {
        on = !['off', 'standby', 'unavailable'].includes(st);
        const src = t.attributes.source ? ' · ' + srcLabel(t.attributes.source) : '';
        label = st === 'playing' ? 'Playing' + src : st === 'paused' ? 'Paused' + src : on ? 'On' + src : st === 'unavailable' ? 'Unavailable' : 'Off';
        if (on) adjustable = ' adjustable';
      }
      return `<button class="tile${on ? ' on' : ''}${adjustable}${armed[t.entity] ? ' armed' : ''}${unavailable}" ${base}>
        <div class="ic">${itemIcon(t)}</div><div><div class="nm">${esc(t.name)}</div><div class="st">${esc(label)}</div></div></button>`;
    };
    // group by room: config roomOrder first, then in order of appearance; "Other" last
    const rooms = [];
    for (const t of h.tiles) if (!rooms.includes(t.room)) rooms.push(t.room);
    const order = h.roomOrder || [];
    rooms.sort((a, b) => {
      const rank = (r) => (order.indexOf(r) >= 0 ? order.indexOf(r) : r === 'Other' ? 999 : 500);
      return rank(a) - rank(b);
    });
    $('tiles').innerHTML = rooms.map((r) =>
      roomHead(r, h.tiles.filter((t) => t.room === r), (h.scenes || {})[r]) + h.tiles.filter((t) => t.room === r).map(tileHTML).join('')).join('');
    $('tiles').dataset.json = JSON.stringify(h.tiles);
    // indoor temperature (HomePods' sensors) next to "Home"; with several, the average, each room on hold
    const indoor = h.indoor;
    $('indoor').hidden = !indoor;
    if (indoor) {
      $('indoor').innerHTML = `${icon('thermometer')}${indoor.temp.toFixed(1)}°`;
      $('indoor').title = indoor.rooms.map((r) => `${r.name}: ${r.temp.toFixed(1)}°`).join('\n');
    }
    tickWash();
    homeAlerts = alerts; homeRunning = running;
    const offNow = new Set();
    for (const x of [...(h.tiles || []), ...(h.music || [])]) {
      // "notifyOffline": false (e.g. a projector that's switched off at the wall): the tile still says so, no notification
      if (x.state !== 'unavailable' || x.notifyOffline === false) continue;
      offNow.add(x.entity);
      // "Bulb in Anh's office": tile names are short, so say which room
      offlineSince[x.entity] = offlineSince[x.entity] || { at: Date.now(), name: x.room && x.room !== 'Other' ? `${x.name} in ${x.room}` : x.name };
    }
    for (const id of Object.keys(offlineSince)) if (!offNow.has(id)) delete offlineSince[id];
    renderAlerts();
    renderMusic(h.music || []);
    if (h.musicError) setError('Music', h.musicError);
    if (sheetEntity) updateSheetHead();
    refreshScenes();
  }

  // room name, with one button for all its lights: "All off" while any is on, else "All on".
  // A room with scenes also gets a "Scenes" button (lit while one is on) that opens the scenes window.
  function roomHead(room, list, scenes) {
    const all = list.filter((t) => t.entity.startsWith('light.'));
    if (!all.length) return `<div class="room-h">${esc(room)}</div>`;
    const lights = all.filter((t) => t.state !== 'unavailable');
    const anyOn = lights.some((t) => t.state === 'on');
    const sceneBtn = scenes && scenes.length ? `<button class="room-all${scenes.some((x) => x.active) ? ' on' : ''}" data-scenes="${esc(room)}" aria-label="Scenes">${icon('sparkles')}<span>Scenes</span></button>` : '';
    return `<div class="room-h"><span>${esc(room)}</span><div class="room-btns">${sceneBtn}<button class="room-all${anyOn ? ' on' : ''}" data-room="${esc(room)}" data-on="${anyOn ? 0 : 1}" aria-label="${anyOn ? 'All off' : 'All on'}"${lights.length ? '' : ' disabled'}>${icon('power')}<span>${anyOn ? 'All off' : 'All on'}</span></button></div></div>`;
  }

  async function act(entity, action, value, el) {
    // show the result now
    const list = lastHome ? lastHome.tiles : [];
    const t = list.find((x) => x.entity === entity);
    if (t && action === 'toggle') expectState(t, t.state === 'on' ? 'off' : 'on');
    if (t && (action === 'open' || action === 'close')) expectState(t, action === 'open' ? 'open' : 'closed');
    if (action === 'scene') {
      const sc = ((lastHome?.scenes || {})[value.room] || [])[value.i];
      if (sc) {
        sceneExpect = { room: value.room, i: value.i, until: Date.now() + 6000 };
        for (const [e, v] of Object.entries(sc.targets || {})) {
          const x = list.find((y) => y.entity === e);
          if (x && x.state !== 'unavailable') expect[e] = { state: v.on ? 'on' : 'off', attrs: v.on ? lightAttrs(v) : null, until: Date.now() + 6000 };
        }
      }
    }
    if (action === 'lights_adjust') for (const x of list) {
      if (!(value.entities || []).includes(x.entity) || x.state === 'unavailable') continue;
      const c = lightCaps(x), v = {};
      if (value.brightness_pct && c.dim) v.brightness_pct = value.brightness_pct;
      if (value.color_temp_kelvin && c.temp) v.color_temp_kelvin = value.color_temp_kelvin;
      if (value.hs_color && c.colour) v.hs_color = value.hs_color;
      if (Object.keys(v).length) expect[x.entity] = { state: 'on', attrs: lightAttrs(v), until: Date.now() + 6000 };
    }
    if (action === 'room_lights') for (const x of list) if (x.room === value.room && x.entity.startsWith('light.') && x.state !== 'unavailable') expectState(x, value.on ? 'on' : 'off');
    const quick = (Object.keys(expect).length || sceneExpect) && ['toggle', 'open', 'close', 'room_lights', 'scene', 'lights_adjust'].includes(action);
    if (quick && lastHome) renderHome(lastHome);
    if (quick && action !== 'lights_adjust') [900, 2000, 4000].forEach((ms) => setTimeout(loadHome, ms)); // the colour wheel sends often: it asks for its own
    homeBusy = true;
    if (el) el.classList.add('busy');
    try { renderHome(await api('/api/home/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity, action, value }) })); }
    catch (e) { setError('Home', e.message); }
    finally { homeBusy = false; if (el) el.classList.remove('busy'); }
  }

  // ------------------------------------------------------------ lights: press and hold for brightness and colour
  const COLOUR_MODES = ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'];
  function lightCaps(t) {
    if (!t.entity.startsWith('light.')) return {};
    const m = t.attributes.supported_color_modes || [];
    return { dim: m.some((x) => x !== 'onoff'), temp: m.includes('color_temp'), colour: m.some((x) => COLOUR_MODES.includes(x)) };
  }
  function brightnessPct(t) {
    const b = t.attributes.brightness;
    return b == null ? null : Math.max(1, Math.round(b / 2.55));
  }
  const tileByEntity = (entity) => JSON.parse($('tiles').dataset.json || '[]').find((x) => x.entity === entity);

  let sheetEntity = null, pressTimer = null, pressAt = null, longPressed = false;
  const tilesEl = $('tiles');
  tilesEl.addEventListener('pointerdown', (ev) => {
    const tile = ev.target.closest('.tile.adjustable');
    if (!tile) return;
    longPressed = false;
    pressAt = { x: ev.clientX, y: ev.clientY };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { pressTimer = null; longPressed = true; openSheet(tile.dataset.entity); }, 450);
  });
  tilesEl.addEventListener('pointermove', (ev) => {
    if (pressTimer && pressAt && Math.hypot(ev.clientX - pressAt.x, ev.clientY - pressAt.y) > 10) { clearTimeout(pressTimer); pressTimer = null; }
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((e) => tilesEl.addEventListener(e, () => { clearTimeout(pressTimer); pressTimer = null; }));
  tilesEl.addEventListener('contextmenu', (ev) => { if (ev.target.closest('.tile.adjustable')) ev.preventDefault(); });

  const SWATCHES = [
    { label: 'Warm', k: 2700, css: '#ffc07a' }, { label: 'Daylight', k: 5000, css: '#fff4e0' },
    { label: 'Red', hs: [0, 90] }, { label: 'Orange', hs: [25, 95] }, { label: 'Yellow', hs: [50, 90] }, { label: 'Green', hs: [120, 80] },
    { label: 'Teal', hs: [175, 80] }, { label: 'Blue', hs: [230, 85] }, { label: 'Purple', hs: [275, 75] }, { label: 'Pink', hs: [320, 65] },
  ];
  const hsCss = ([h, s]) => `hsl(${h}, ${s}%, 60%)`;

  function openSheet(entity) {
    const t = tileByEntity(entity);
    if (!t) return;
    if (t.entity.startsWith('cover.')) return openBlinds(t);
    if (t.kind === 'purifier') return openPurifier(t);
    if (t.printer) return openPrinter(t);
    if (tileKind(t) === 'media_player') return openMedia(t);
    sheetEntity = entity;
    const caps = lightCaps(t), a = t.attributes;
    const bri = brightnessPct(t) ?? 100;
    const minK = a.min_color_temp_kelvin || 2000, maxK = a.max_color_temp_kelvin || 6500;
    const k = a.color_temp_kelvin || 2700, hue = Math.round(a.hs_color?.[0] ?? 30);
    const swatches = SWATCHES.filter((s) => (s.k ? caps.temp : caps.colour));
    const effects = (a.effect_list || []).filter((fx) => fx && fx !== 'off' && fx !== 'None');
    $('ls-card').innerHTML = `
      <div class="ls-head"><div><div class="ls-name">${esc(t.name)}</div><div class="ls-state" id="ls-state"></div></div>
        <button class="ls-power" id="ls-power" aria-label="On or off">${icon('power')}</button></div>
      ${caps.dim ? `<div class="ls-label">Brightness <span id="ls-bri-v">${bri}%</span></div>
        <input type="range" class="ls-range ls-bri" id="ls-bri" min="1" max="100" value="${bri}">` : ''}
      ${caps.temp ? `<div class="ls-label">White</div>
        <input type="range" class="ls-range ls-temp" id="ls-temp" min="${minK}" max="${maxK}" step="50" value="${Math.min(maxK, Math.max(minK, k))}">` : ''}
      ${caps.colour ? `<div class="ls-label">Colour</div>
        <div class="ls-wheel" id="ls-wheel"><i id="ls-dot"></i></div>` : ''}
      ${effects.length ? `<div class="ls-label">Effects</div><div class="ls-effects">${['off', ...effects].map((fx) =>
        `<button data-fx="${esc(fx)}" class="${(a.effect || 'off') === fx ? 'on' : ''}">${esc(fx === 'off' ? 'None' : fx[0].toUpperCase() + fx.slice(1))}</button>`).join('')}</div>` : ''}
      ${swatches.length ? `<div class="ls-swatches">${swatches.map((s, i) =>
        `<button class="ls-swatch" data-sw="${i}" style="background:${s.css || hsCss(s.hs)}" aria-label="${s.label}"></button>`).join('')}</div>` : ''}
`;
    $('ls-card').dataset.swatches = JSON.stringify(swatches);
    if (caps.colour) placeDot(a.hs_color ? a.hs_color[0] : hue, a.hs_color ? a.hs_color[1] : 0);
    updateSheetHead();
    $('light-sheet').hidden = false;
  }
  // colour wheel: angle is the hue, distance from the middle is how strong the colour is
  function placeDot(h, sat) {
    const dot = $('ls-dot'); if (!dot) return;
    const r = (Math.min(100, Math.max(0, sat)) / 100) * 50, rad = (h * Math.PI) / 180;
    dot.style.left = 50 + Math.sin(rad) * r + '%'; dot.style.top = 50 - Math.cos(rad) * r + '%';
    dot.style.background = `hsl(${h}, 100%, ${100 - sat / 2}%)`;
  }
  let wheelDrag = false;
  function wheelPick(ev) {
    const w = $('ls-wheel').getBoundingClientRect();
    const dx = ev.clientX - (w.left + w.width / 2), dy = ev.clientY - (w.top + w.height / 2);
    const h = Math.round(((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360);
    const sat = Math.round(Math.min(1, Math.hypot(dx, dy) / (w.width / 2)) * 100);
    placeDot(h, sat);
    sendLight({ hs_color: [h, sat] });
  }
  $('light-sheet').addEventListener('pointerdown', (ev) => {
    if (!ev.target.closest('#ls-wheel')) return;
    wheelDrag = true; wheelPick(ev);
    try { $('ls-wheel').setPointerCapture(ev.pointerId); } catch { /* keep picking without capture */ }
  });
  $('light-sheet').addEventListener('pointermove', (ev) => { if (wheelDrag) wheelPick(ev); });
  const endWheel = () => { wheelDrag = false; };
  $('light-sheet').addEventListener('pointerup', endWheel);
  $('light-sheet').addEventListener('pointercancel', endWheel);

  // the Home heading's fade shows only while tiles are scrolled under it
  $('home-panel').addEventListener('scroll', (e) => e.currentTarget.classList.toggle('scrolled', e.currentTarget.scrollTop > 2), { passive: true });
  function closeSheet() { stopCam(); sheetEntity = null; $('light-sheet').hidden = true; $('ls-card').classList.remove('pr-card', 'pr-wide'); }

  // ------------------------------------------------------------ blinds: press and hold for a position
  // One slider for a single blind. A group gets a slider for all of them and one per blind.
  // A slider moves the blinds when you let go (not while dragging), so the motors aren't sent a stream of commands.
  function coverCanSet(t) {
    const a = t.attributes || {};
    return t.entity.startsWith('cover.') && (a.current_position != null || ((a.supported_features || 0) & 4) !== 0);
  }
  // "Living room blinds left" + "Living room blinds right" -> "Left", "Right"
  function shortNames(names) {
    if (names.length < 2) return names;
    const words = names.map((n) => n.split(' '));
    let i = 0;
    while (words.every((w) => w.length > i + 1 && w[i].toLowerCase() === words[0][i].toLowerCase())) i++;
    return words.map((w) => { const r = w.slice(i).join(' '); return r[0].toUpperCase() + r.slice(1); });
  }
  const posOf = (x) => (x.position != null ? x.position : x.state === 'closed' ? 0 : 100);
  function blindRow(id, label, pos, single) {
    return `<div class="ls-label">${esc(label)} <span id="bl-v-${id}">${pos}%</span></div>
      <input type="range" class="ls-range bl-range" data-bl="${esc(id)}" data-single="${single ? 1 : 0}" min="0" max="100" step="5" value="${pos}">`;
  }
  function openBlinds(t) {
    sheetEntity = t.entity;
    const parts = t.parts || [];
    const names = shortNames(parts.map((p) => p.name));
    const all = parts.length ? Math.round(parts.reduce((a, p) => a + posOf(p), 0) / parts.length) : posOf({ position: t.attributes.current_position, state: t.state });
    $('ls-card').innerHTML = `
      <div class="ls-head"><div><div class="ls-name">${esc(t.name)}</div><div class="ls-state" id="ls-state"></div></div></div>
      ${blindRow(t.entity, parts.length ? 'All blinds' : 'Open', all, false)}
      ${parts.map((p, i) => blindRow(p.entity, names[i], posOf(p), true)).join('')}
      <div class="bl-btns"><button data-bl-go="close">${icon('chevron-down')} Close</button><button data-bl-go="open">${icon('chevron-up')} Open</button></div>`;
    updateSheetHead();
    $('light-sheet').hidden = false;
  }
  $('light-sheet').addEventListener('input', (ev) => {
    const r = ev.target.closest('.bl-range'); if (!r) return;
    $('bl-v-' + r.dataset.bl).textContent = r.value + '%';
    // moving "All blinds" moves each blind's slider with it
    if (r.dataset.single === '0') for (const x of $('ls-card').querySelectorAll('.bl-range[data-single="1"]')) { x.value = r.value; $('bl-v-' + x.dataset.bl).textContent = r.value + '%'; }
  });
  $('light-sheet').addEventListener('change', (ev) => {
    const r = ev.target.closest('.bl-range'); if (!r) return;
    act(r.dataset.single === '1' ? r.dataset.bl : sheetEntity, 'position', { position: Number(r.value), single: r.dataset.single === '1' }, null);
  });
  function updateSheetHead() {
    const t = tileByEntity(sheetEntity);
    if (t && t.entity.startsWith('cover.')) {
      if (!$('ls-state')) return;
      const parts = t.parts || [];
      const open = parts.length ? parts.filter((p) => p.state === 'open').length : null;
      $('ls-state').textContent = t.state === 'unavailable' ? 'Unavailable'
        : parts.length ? (open === parts.length ? 'All open' : open ? `${open} of ${parts.length} open` : 'All closed')
        : t.state[0].toUpperCase() + t.state.slice(1);
      return;
    }
    if (!t || !$('ls-state')) return;
    if (t.kind === 'purifier') return purifierHead(t);
    if (t.printer) return printerHead(t);
    if (tileKind(t) === 'media_player') return mediaHead(t);
    const on = t.state === 'on', pct = brightnessPct(t);
    $('ls-state').textContent = t.state === 'unavailable' ? 'Unavailable' : on ? `On${pct != null ? ' · ' + pct + '%' : ''}` : 'Off';
    $('ls-power').classList.toggle('on', on);
  }

  // Sliders send while you drag, at most one request at a time; the latest values win.
  let pending = null, inflight = false;
  function sendLight(settings) {
    pending = { ...(pending || {}), ...settings };
    if (settings.hs_color) delete pending.color_temp_kelvin;
    if (settings.color_temp_kelvin) delete pending.hs_color;
    if (!inflight) flushLight();
  }
  async function flushLight() {
    if (!pending || !sheetEntity) { pending = null; return; }
    const s = pending; pending = null; inflight = true;
    try { await act(sheetEntity, 'light', s, null); } finally { inflight = false; }
    if (pending) flushLight();
  }
  $('light-sheet').addEventListener('input', (ev) => {
    const id = ev.target.id, v = Number(ev.target.value);
    if (id === 'ls-bri') { $('ls-bri-v').textContent = v + '%'; sendLight({ brightness_pct: v }); }
    if (id === 'ls-temp') sendLight({ color_temp_kelvin: v });
  });
  $('light-sheet').addEventListener('click', (ev) => {
    if (ev.target.id === 'light-sheet') return closeSheet();
    const go = ev.target.closest('[data-bl-go]');
    if (go) {
      const v = go.dataset.blGo === 'open' ? 100 : 0;
      for (const x of $('ls-card').querySelectorAll('.bl-range')) { x.value = v; $('bl-v-' + x.dataset.bl).textContent = v + '%'; }
      return act(sheetEntity, go.dataset.blGo, null, go);
    }
    const pm = ev.target.closest('[data-preset]');
    if (pm) {
      for (const b of $('ls-card').querySelectorAll('[data-preset]')) b.classList.toggle('on', b === pm);
      return act(sheetEntity, 'preset', pm.dataset.preset, pm);
    }
    if (ev.target.closest('#pr-light')) {
      const t = tileByEntity(sheetEntity);
      if (t && t.printer) { ev.target.closest('#pr-light').classList.toggle('on'); return act(t.printer.lightEntity, 'toggle', null, null); }
    }
    if (ev.target.closest('#ls-power') && tileByEntity(sheetEntity)?.kind === 'purifier') return act(sheetEntity, 'toggle', null, null);
    if (ev.target.closest('#ls-power')) {
      const t = tileByEntity(sheetEntity);
      return sendLight(t && t.state === 'on' ? { on: false } : { on: true });
    }
    const fx = ev.target.closest('[data-fx]');
    if (fx) {
      for (const b of $('ls-card').querySelectorAll('[data-fx]')) b.classList.toggle('on', b === fx);
      return sendLight({ effect: fx.dataset.fx });
    }
    const sw = ev.target.closest('[data-sw]');
    if (sw) {
      const s = JSON.parse($('ls-card').dataset.swatches)[Number(sw.dataset.sw)];
      if (s.k) { if ($('ls-temp')) $('ls-temp').value = s.k; sendLight({ color_temp_kelvin: s.k }); }
      else { placeDot(s.hs[0], s.hs[1]); sendLight({ hs_color: s.hs }); }
    }
  });

  tilesEl.addEventListener('click', (ev) => {
    if (longPressed) { longPressed = false; return; } // the press-and-hold opened the light panel
    const sb = ev.target.closest('[data-scenes]');
    if (sb) return openScenes(sb.dataset.scenes);
    const rb = ev.target.closest('[data-room]');
    if (rb) return act(null, 'room_lights', { room: rb.dataset.room, on: rb.dataset.on === '1' }, rb);
    const tile = ev.target.closest('[data-entity]');
    if (!tile) return;
    const entity = tile.dataset.entity, kind = tile.dataset.kind;
    const tiles = JSON.parse($('tiles').dataset.json || '[]');
    const t = tiles.find((x) => x.entity === entity);
    if (!t) return;
    if (kind === 'climate') {
      const step = ev.target.dataset.step;
      if (!step) return;
      const target = Number(t.attributes.temperature || 20) + Number(step);
      return act(entity, 'set_temperature', target, tile);
    }
    if (kind === 'purifier') return act(entity, 'toggle', null, tile);
    if (kind === 'appliance') {
      if (ev.target.closest('[data-wash-pick]')) { washPick = washPick === entity ? null : entity; return renderHome(lastHome); }
      const w = ev.target.closest('[data-wash], [data-wash-h]');
      if (w) {
        washPick = null;
        const hours = Number(w.dataset.washH || 0);
        return act(entity, 'appliance', { op: w.dataset.wash || 'start', hours }, w);
      }
      if (finishKey(t) && !(dismissed[entity] === finishKey(t))) { dismissed[entity] = finishKey(t); localStorage.setItem('dismissed', JSON.stringify(dismissed)); return loadHome(); }
      if (t.printer) return openPrinter(t);
      return;
    }
    if (kind === 'toggle') return act(entity, 'toggle', null, tile);
    if (kind === 'scene') return act(entity, 'activate', null, tile);
    if (kind === 'cover') return act(entity, t.state === 'open' ? 'close' : 'open', null, tile);
    if (kind === 'media_player') return ['off', 'standby', 'unavailable'].includes(t.state) ? undefined : act(entity, 'toggle', null, tile); // it can't be switched on from here
    if (kind === 'lock') {
      if (t.state !== 'locked') return act(entity, 'lock', null, tile);
      // unlocking needs a second tap within 3 s
      if (armed[entity]) { delete armed[entity]; return act(entity, 'unlock', null, tile); }
      armed[entity] = setTimeout(() => { delete armed[entity]; loadHome(); }, 3000);
      return loadHome();
    }
  });

  // ------------------------------------------------------------ alerts (washer; ferry disruption on the screensaver only,
  // since on the dashboard the message already shows in the ferries tile)
  // Screensaver notifications, beside the clock. Most important first: a finished washer, rain
  // that's about to start, ferry disruption, the washer's progress, then anything that's stopped working.
  function alertsHTML() { return alertItems().map((x) => x.html).join(''); }
  function alertItems() {
    const card = (cls, ic, title, sub, frac) => ({ cls, html: `<div class="alert ${cls}">${icon(ic)}<div class="a-txt"><div class="a-t">${title}</div>${sub ? `<div class="a-s">${sub}</div>` : ''}${
      frac != null ? `<div class="a-bar"><i style="width:${Math.round(Math.min(1, Math.max(0, frac)) * 100)}%"></i></div>` : ''}</div></div>` });
    const out = homeAlerts.map((a) => a.warn ? card('warn', a.icon, esc(a.warn), esc(a.sub || '')) : a.failed ? card('warn', a.icon, `${esc(a.name)} failed`, '') : card('done', 'circle-check', `${esc(a.name)} is finished`, ''));
    const soon = rainSoon();
    if (soon) out.push(card('rain', 'umbrella', soon.title, soon.sub));
    const warn = ferryData && (ferryData.alerts || []).find((a) => a.level === 'warn');
    if (warn) out.push(card('warn', 'triangle-alert', 'Ferry disruption', esc(warn.text)));
    // a running washer: whole minutes, as the screensaver redraws every 15 s
    for (const r of homeRunning) {
      const mins = r.end ? Math.max(0, Math.ceil((r.end - Date.now()) / 60e3)) : null;
      const st = r.state === 'Pause' ? 'Paused' : r.state;
      const left = mins == null ? null : `${mins < 60 ? mins + ' min' : Math.floor(mins / 60) + ' h ' + String(mins % 60).padStart(2, '0') + ' min'} left`;
      const sub = [st !== 'Running' || !left ? st : '', left, r.end && 'ready ' + fmtTime(r.end)].filter(Boolean).join(' · ');
      // how far along: the printer's own percent, else the washer's time elapsed out of its programme length
      const frac = r.pct != null ? r.pct / 100 : r.end && r.totalMs ? 1 - (r.end - Date.now()) / r.totalMs : null;
      out.push(card('running', r.icon || 'washing-machine', esc(r.name), esc(sub), frac));
    }
    // devices Home Assistant can't reach, once they've been gone 2 minutes (a quick reconnect isn't news)
    const off = Object.values(offlineSince).filter((o) => Date.now() - o.at >= 120e3).map((o) => o.name);
    if (off.length) out.push(card('offline', 'wifi-off', off.length === 1 ? `${esc(off[0])} is offline` : `${off.length} devices offline`,
      off.length === 1 ? 'Not responding in Home Assistant' : esc(off.join(', '))));
    const FEEDS = { Home: "Can't reach Home Assistant", Weather: "Weather isn't updating", Ferries: "Ferry times aren't updating" };
    for (const [k, label] of Object.entries(FEEDS)) if (errors[k] && !/mock|demo/.test(errors[k])) out.push(card('offline', 'wifi-off', label, esc(errors[k])));
    return out;
  }
  // The clock panel's warning button: only while something is wrong (ferry disruption, a device offline,
  // a printer problem, a feed down). Tap for the list of just those; progress and news stay on the screensaver.
  let alertsOpen = false;
  function updateAlertBtn() {
    const warnings = alertItems().filter((x) => x.cls === 'warn' || x.cls === 'offline'), btn = $('alert-btn');
    btn.hidden = !warnings.length;
    btn.classList.add('bad');
    btn.innerHTML = icon('triangle-alert') + (warnings.length > 1 ? `<b>${warnings.length}</b>` : '');
    if (alertsOpen && !$('info-sheet').hidden) $('alerts-list').innerHTML = warnings.map((x) => x.html).join('') || '<div class="muted">All clear</div>';
  }
  $('alert-btn').addEventListener('click', () => {
    infoLine = null;
    openInfo('<div class="is-head"><div class="is-title">Warnings</div></div><div class="s-alerts sheet-alerts" id="alerts-list"></div>');
    alertsOpen = true;
    updateAlertBtn();
  });
  setInterval(updateAlertBtn, 5000);
  // rain within the next 30 minutes (screensaver only): { title: "Rain in 8 min", sub: "from 18:20" }
  const RAIN_WARN_MIN = 30;
  function rainSoon() {
    if (!rainSummary || !rainSummary.startsAt) return null;
    const mins = Math.round((new Date(rainSummary.startsAt) - Date.now()) / 60e3);
    if (mins > RAIN_WARN_MIN || mins < -5) return null;
    return mins <= 0 ? { title: `${rainSummary.kind} starting now`, sub: '' } : { title: `${rainSummary.kind} in ${mins} min`, sub: 'from ' + fmtTime(rainSummary.startsAt) };
  }
  // On the dashboard the washer tile itself shows "Finished", so the banner is only on the screensaver.
  function renderAlerts() { $('alerts').innerHTML = ''; renderSaver(); updateAlertBtn(); }

  // ------------------------------------------------------------ music (HomePods, KEF via Home Assistant)
  let dragging = false;
  let musicData = [];
  // Speakers are shown in config order (main speaker first). Speakers playing the same track
  // (e.g. KEF + Bathroom over AirPlay) merge into one card: one set of controls, one volume
  // slider per speaker. "secondary" speakers (the Siri HomePod) stay a slim row unless playing.
  const srcLabel = (src) => {
    const map = cfg.sourceLabels || {};
    const k = Object.keys(map).find((x) => x.toLowerCase() === String(src).toLowerCase());
    return k ? map[k] : String(src).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  };
  const STATUS = { playing: 'Playing', paused: 'Paused', idle: 'Idle', off: 'Off', standby: 'Standby', unavailable: 'Unavailable', on: 'On' };
  const isActive = (p) => (p.state === 'playing' || p.state === 'paused') && p.title;
  const onInput = (p) => p.source && !/^(wifi|wi-fi|airplay|spotify|network)$/i.test(p.source) && !isActive(p) && !['off', 'standby', 'unavailable'].includes(p.state);

  function volRow(p, status) {
    const vol = Math.round((p.volume ?? 0) * 100);
    const label = status != null ? `<span class="vs-name">${itemIcon(p)}<b>${esc(p.name)}</b><em>${esc(status)}</em></span>` : '';
    return `<div class="vol"><button data-ma="mute" data-e="${esc(p.entity)}">${icon(p.muted ? 'volume-x' : 'volume-1')}</button>
      <div class="vs${p.state === 'unavailable' || p.state === 'off' ? ' off' : ''}" data-e="${esc(p.entity)}" data-v="${vol}"><div class="vs-fill" style="width:${vol}%"></div>${label}<span class="vs-val">${vol}</span></div></div>`;
  }
  function srcRow(p) {
    if (!p.sources || p.sources.length < 2) return '';
    return `<div class="sources">${p.sources.map((src) => `<button data-src="${esc(src)}" data-e="${esc(p.entity)}" class="${src === p.source ? 'active' : ''}">${esc(srcLabel(src))}</button>`).join('')}</div>`;
  }
  // a speaker's inputs (Wi-Fi, Bluetooth, TV, Record player...): press and hold its volume slider
  let inputsFor = null;
  function openInputs(entity) {
    const p = musicData.find((x) => x.entity === entity);
    if (!p || !p.sources || p.sources.length < 2) return;
    infoLine = null;
    // a speaker that can't be woken over the network (the Freestyle): the button only turns it off
    const noWake = p.canPowerOn === false && p.power !== 'on';
    const power = p.power !== undefined ? `<button class="ls-power${p.power === 'on' ? ' on' : ''}" id="spk-power" aria-label="On or off"${noWake ? ' disabled' : ''}>${icon('power')}</button>` : '';
    openInfo(`<div class="is-head spk-head"><div class="is-title">${esc(p.name)}</div>${power}</div><div class="is-sub" id="spk-state">${p.power === 'on' ? 'On' : p.power ? (noWake ? 'Off · switch it on with its remote' : 'Off') : 'Input'}</div><div id="inputs-list" class="inputs-list">${srcRow(p)}</div>`);
    inputsFor = entity;
  }
  let powerAsked = 0; // just tapped: keep showing what was asked until the speaker reports it (or 8 s pass)
  function refreshInputs() {
    const p = inputsFor && !$('info-sheet').hidden && $('inputs-list') && musicData.find((x) => x.entity === inputsFor);
    if (!p) return;
    if (!inputBusy) $('inputs-list').innerHTML = srcRow(p);
    if ($('spk-power') && Date.now() - powerAsked > 8000) {
      $('spk-power').classList.toggle('on', p.power === 'on');
      $('spk-state').textContent = p.power === 'on' ? 'On' : 'Off';
    }
  }
  let inputBusy = false;
  $('info-card').addEventListener('click', async (ev) => {
    const pw = ev.target.closest('#spk-power');
    if (pw && inputsFor) {
      const on = !pw.classList.contains('on');
      pw.classList.toggle('on', on); $('spk-state').textContent = on ? 'On' : 'Off';
      powerAsked = Date.now();
      [2000, 5000, 9000].forEach((ms) => setTimeout(loadHome, ms));
      return act(inputsFor, 'power', on, null);
    }
    const b = ev.target.closest('#inputs-list [data-src]');
    if (!b) return;
    for (const x of $('inputs-list').querySelectorAll('[data-src]')) x.classList.toggle('active', x === b);
    inputBusy = true;
    try { await act(b.dataset.e, 'source', b.dataset.src, b); } finally { inputBusy = false; }
  });
  // Now playing: big artwork, title, progress, controls, up next, and the speakers in the group
  // (tap a speaker to add it to or take it out of the group).
  const queueInfo = {}; // leader entity -> { current, next, items } from Music Assistant
  const fmtDur = (s) => (s == null || !isFinite(s) ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
  const barPos = (dur, pos, at, playing) => Math.min(dur, Math.max(0, pos + (playing && at ? (Date.now() - at) / 1000 : 0)));
  function nowPlayingCard(members, opt = {}) {
    const p = members[0]; // commands go to the leader (first speaker of the group)
    const q = opt.starting ? null : queueInfo[p.entity];
    const artUrl = opt.image || (q && q.current && q.current.name === p.title && q.current.image) || p.art;
    const art = `<div class="np-art">${icon('music')}${artUrl ? `<img src="${esc(artUrl)}" alt="" onerror="this.remove()">` : ''}</div>`;
    const status = opt.starting ? 'Starting…' : STATUS[p.state] || p.state;
    const inGroup = new Set(members.map((m) => m.entity));
    const chips = musicData.map((m) => {
      const on = inGroup.has(m.entity), lead = m.entity === p.entity;
      return `<button class="np-chip${on ? ' on' : ''}${lead ? ' lead' : ''}" ${opt.starting ? 'disabled' : ''} data-group="${on ? 'leave' : 'join'}" data-lead="${esc(p.entity)}" data-e="${esc(m.entity)}">${on ? icon('speaker') : '+'} ${esc(m.name)}</button>`;
    }).join('');
    const progress = !opt.starting && p.duration ? `<div class="np-prog"><div class="np-bar" data-dur="${p.duration}" data-pos="${p.position ?? 0}" data-at="${esc(p.positionAt || '')}" data-playing="${p.state === 'playing' ? 1 : 0}"><i style="width:${(barPos(p.duration, p.position ?? 0, Date.parse(p.positionAt || ''), p.state === 'playing') / p.duration) * 100}%"></i></div>
        <div class="np-times"><span class="np-el"></span><span>${fmtDur(p.duration)}</span></div></div>` : '';
    const upNext = q && q.next ? `<div class="np-next"><span>Up next</span> ${esc(q.next.name)}${q.next.artist ? ' · ' + esc(q.next.artist) : ''}</div>` : '';
    return `<div class="player np2${p.state === 'playing' || opt.starting ? ' playing' : ''}${opt.starting ? ' starting' : ''}">
      <div class="np-top">${art}<div class="np-main">
        <div class="np-status">${esc(status)} · ${esc(members.map((m) => m.name).join(' + '))}</div>
        <div class="title">${esc(p.title || '')}</div><div class="artist">${esc([p.artist, p.album, p.via && 'via ' + p.via].filter(Boolean).join(' · '))}</div>
        ${progress}</div></div>
      <div class="controls">
        <button data-ma="previous" data-e="${esc(p.entity)}" aria-label="Previous" ${opt.starting ? 'disabled' : ''}>${icon('skip-back')}</button>
        <button class="main" data-ma="play_pause" data-e="${esc(p.entity)}" aria-label="Play or pause" ${opt.starting ? 'disabled' : ''}>${opt.starting ? '<span class="spin"></span>' : icon(p.state === 'playing' ? 'pause' : 'play')}</button>
        <button data-ma="next" data-e="${esc(p.entity)}" aria-label="Next" ${opt.starting ? 'disabled' : ''}>${icon('skip-forward')}</button>
      </div>
      ${upNext}
      <div class="np-chips">${chips}</div></div>`;
  }
  // progress bars tick locally between refreshes
  function tickBars() {
    for (const b of document.querySelectorAll('.np-bar')) {
      const dur = Number(b.dataset.dur);
      const pos = barPos(dur, Number(b.dataset.pos), Date.parse(b.dataset.at), b.dataset.playing === '1');
      b.firstElementChild.style.width = (dur ? (pos / dur) * 100 : 0) + '%';
      const el = b.parentElement.querySelector('.np-el'); if (el) el.textContent = fmtDur(pos);
    }
  }
  setInterval(tickBars, 1000);
  // Up next comes from Music Assistant's queue; fetched for each playing group, refreshed when the song changes.
  const queueFetched = {};
  async function refreshQueue(leader, title) {
    const key = leader + '|' + title;
    if (queueFetched[leader] === key) return;
    queueFetched[leader] = key;
    try { queueInfo[leader] = await api('/api/music/queue?entity=' + encodeURIComponent(leader)); renderMusic(musicData); }
    catch { delete queueFetched[leader]; }
  }

  // Tapping play in Browse shows the card straight away; the real state takes over once the speakers report it.
  let pendingPlay = null;
  // every speaker at the bottom: volume, and the KEF's inputs (Wi-Fi, TV, optical...)
  let groupedNow = new Set();
  function speakerRow(p) {
    // a real input (the KEF on TV, optical...) shows its name; otherwise just the state, never "Music Assistant Queue"
    const realInput = onInput(p) && (p.sources || []).includes(p.source) && !/music assistant/i.test(p.source);
    const inGroup = musicData.some((m) => m.group && m.group.length > 1 && m.group.includes(p.entity) && isActive(m));
    // the KEF (it has its own power state): just Off, On, Playing or Paused, and the input when on one.
    // Music Assistant alone says "Idle" whether the speaker is on or in standby.
    const kefStatus = () => {
      if (p.state === 'unavailable' && !p.power) return 'Unavailable';
      if (isActive(p) || inGroup) return p.state === 'paused' ? 'Paused' : 'Playing';
      if (['off', 'standby'].includes(p.power)) return 'Off';
      return realInput ? 'On · ' + srcLabel(p.source) : 'On';
    };
    const status = p.power !== undefined ? kefStatus() : realInput ? srcLabel(p.source) : inGroup && !isActive(p) ? 'In group' : STATUS[p.state] || p.state;
    return `<div class="spk${realInput ? ' on-input' : ''}${groupedNow.has(p.entity) ? ' grouped' : ''}">${volRow(p, status)}</div>`; // inputs: press and hold the slider
  }
  // update the panel in place: only cards that changed are replaced, so art and progress don't flicker
  const sansLive = (h) => h.replace(/ data-(pos|at)="[^"]*"/g, '').replace(/<i style="width:[^"]*">/g, '<i>').replace(/<span class="np-el">[^<]*</g, '<span class="np-el"><');
  function morph(box, html) {
    const t = document.createElement('div'); t.innerHTML = html;
    const next = [...t.children];
    next.forEach((n, i) => {
      const o = box.children[i];
      if (!o) return box.appendChild(n);
      if (sansLive(o.outerHTML) === sansLive(n.outerHTML)) {
        const ob = o.querySelector('.np-bar'), nb = n.querySelector('.np-bar');
        if (ob && nb) { ob.dataset.pos = nb.dataset.pos; ob.dataset.at = nb.dataset.at; }
      } else box.replaceChild(n, o);
    });
    while (box.children.length > next.length) box.lastElementChild.remove();
    tickBars();
  }

  function renderMusic(players) {
    musicData = players;
    renderSaver();
    refreshInputs();
    if (dragging) return; // don't yank the slider out from under a finger
    if (!players.length) { morph($('music'), '<div class="empty">Add speakers under "music" in config.json.</div>'); return; }
    const byId = Object.fromEntries(players.map((p) => [p.entity, p]));
    const done = new Set();
    const cards = [];
    // a play that's still starting: show it right away on the chosen speakers
    if (pendingPlay) {
      const lead = byId[pendingPlay.players[0]];
      const started = lead && lead.state === 'playing' && lead.title && (lead.title !== pendingPlay.prevTitle || lead.title === pendingPlay.item.name);
      if (started || Date.now() > pendingPlay.until) pendingPlay = null;
      else {
        const members = pendingPlay.players.map((e) => byId[e]).filter(Boolean)
          .map((m, i) => (i === 0 ? { ...m, title: pendingPlay.item.name, artist: pendingPlay.item.sub, album: '' } : m));
        members.forEach((m) => done.add(m.entity));
        cards.push(nowPlayingCard(members, { starting: true, image: pendingPlay.item.image }));
      }
    }
    // groups: Music Assistant's group_members (leader first); otherwise speakers playing the same song
    const groupOf = (p) => {
      if (p.group && p.group.length > 1 && p.group.includes(p.entity)) return p.group.map((e) => byId[e]).filter((m) => m && !done.has(m.entity));
      return players.filter((x) => !done.has(x.entity) && isActive(x) && x.title === p.title && (x.artist || '') === (p.artist || '') && !(x.group && x.group.length > 1));
    };
    for (const p of players) {
      if (done.has(p.entity)) continue;
      if (isActive(p)) {
        const members = groupOf(p);
        if (!members.length) members.push(p);
        members.forEach((m) => done.add(m.entity));
        cards.push(nowPlayingCard(members));
        refreshQueue(members[0].entity, members[0].title);
      }
    }
    // nothing playing: keep the player's shape; the empty cover and the text both open the search
    if (!cards.length) cards.push(`<div class="player np2 idle">
      <div class="np-top"><button class="np-art np-pick" data-browse aria-label="Pick something to play">${icon('search')}</button><div class="np-main np-pick-text" data-browse role="button">
        <div class="np-status">Nothing playing</div>
        <div class="title">Pick something to play</div><div class="artist">Tap to search</div></div></div>
      <div class="controls">
        <button aria-label="Previous" disabled>${icon('skip-back')}</button>
        <button class="main" data-browse aria-label="Pick something to play">${icon('play')}</button>
        <button aria-label="Next" disabled>${icon('skip-forward')}</button>
      </div></div>`);
    groupedNow = done; // speakers in a now-playing card get an orange volume bar
    morph($('music'), startRow() + cards.join('') + `<div class="spk-list"><div class="spk-h">Speakers</div>${players.map(speakerRow).join('')}</div>`);
  }

  // Start music: run an iPad Shortcut (plays a playlist on chosen speakers) or open Apple Music.
  function startRow() {
    const items = [];
    items.push(...(cfg.musicStart || []).map((m, i) =>
      `<button class="start" data-start="${i}">${itemIcon({ icon: m.icon || 'play', entity: 'script.x' })} ${esc(m.name)}</button>`));
    items.push(...(cfg.musicShortcuts || []).map((m) =>
      `<a class="start" href="shortcuts://run-shortcut?name=${encodeURIComponent(m.shortcut || m.name)}">${itemIcon({ icon: m.icon || 'play', entity: 'script.x' })} ${esc(m.name)}</a>`));
    // looks like a search bar; tapping it opens the search sheet with the keyboard up
    const search = `<button class="m-search" data-browse>${icon('search')}<span>Search music</span></button>`;
    return search + (items.length ? `<div class="starts">${items.join('')}</div>` : '');
  }
  // ------------------------------------------------------------ music browse: search Music Assistant, recently played
  const TYPE_LABEL = { artist: 'Artist', album: 'Album', playlist: 'Playlist', track: 'Song', radio: 'Radio' };
  let browseTimer = null, browseSeq = 0;
  // speakers to play on; remembered on this iPad. Default: the first two (KEF + Bathroom).
  const chosenSpeakers = () => {
    const all = musicData.map((m) => m.entity);
    const saved = JSON.parse(localStorage.getItem('browseSpeakers') || 'null');
    const pick = (saved || all.slice(0, 2)).filter((e) => all.includes(e));
    return pick.length ? pick : all.slice(0, 1);
  };
  function openBrowse() {
    const chosen = chosenSpeakers();
    $('mb-speakers').innerHTML = musicData.map((m) =>
      `<button class="mb-chip${chosen.includes(m.entity) ? ' on' : ''}" data-sp="${esc(m.entity)}">${esc(m.name)}</button>`).join('');
    $('mb-q').value = '';
    $('music-browse').hidden = false;
    document.documentElement.classList.add('modal-open');
    fitBrowse();
    $('mb-q').focus(); // still inside the tap, so iPadOS brings the keyboard up
    loadBrowse('');
  }
  function closeBrowse() {
    $('music-browse').hidden = true; $('mb-q').blur();
    document.documentElement.classList.remove('modal-open');
    window.scrollTo(0, 0);
  }
  // With the keyboard up, iPadOS shrinks only the visible area and lets the page
  // underneath scroll. Keep the popup inside the visible area, keep the page still,
  // and only let the results list scroll.
  function fitBrowse() {
    const vv = window.visualViewport;
    const el = $('music-browse');
    if (!vv || el.hidden) return;
    el.style.top = `${vv.offsetTop}px`;
    el.style.height = `${vv.height}px`;
    el.style.bottom = 'auto';
  }
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', fitBrowse);
    visualViewport.addEventListener('scroll', fitBrowse);
  }
  window.addEventListener('scroll', () => {
    if (!$('music-browse').hidden && window.scrollY) window.scrollTo(0, 0);
  });
  // Dragging the results hides the keyboard (as in the Music app): with the keyboard up, iPadOS
  // can pan the whole screen. Inside the results, scrolling is left to the browser, so the list
  // goes up and down and each shelf goes sideways. Drags anywhere else in the popup do nothing.
  $('music-browse').addEventListener('touchmove', (e) => {
    if (e.target.closest('.mb-results')) {
      if (document.activeElement === $('mb-q')) $('mb-q').blur();
      return;
    }
    e.preventDefault();
  }, { passive: false });
  async function loadBrowse(q) {
    const seq = ++browseSeq;
    $('mb-results').classList.add('loading');
    try {
      const r = await api('/api/music/browse?q=' + encodeURIComponent(q));
      if (seq !== browseSeq) return; // a newer search is on its way
      const tile = (it) => `<button class="mb-tile" data-item="${esc(JSON.stringify(it))}">
          ${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy">` : `<span class="mb-noart">${icon(it.label === 'Station' ? 'radio' : 'disc-3')}</span>`}
          <span class="mb-name">${esc(it.name)}</span><span class="mb-sub">${esc(it.label || it.sub || TYPE_LABEL[it.type] || '')}</span></button>`;
      $('mb-results').innerHTML = r.sections.length ? r.sections.map((s) => s.shelf
        ? `<div class="mb-h">${esc(s.title)}</div><div class="mb-shelf">${s.items.map(tile).join('')}</div>` :
        `<div class="mb-h">${esc(s.title)}</div>` + s.items.map((it) =>
          `<button class="mb-item" data-item="${esc(JSON.stringify(it))}">
            ${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy">` : `<span class="mb-noart">${icon(it.type === 'artist' ? 'music' : 'disc-3')}</span>`}
            <span class="mb-txt"><span class="mb-name">${esc(it.name)}</span><span class="mb-sub">${esc([it.label || TYPE_LABEL[it.type], it.sub].filter(Boolean).join(' · '))}</span></span>
            <span class="mb-add" data-queue role="button" aria-label="Add to queue">+</span>
            <span class="mb-play">${icon('play')}</span></button>`).join('')).join('')
        : `<div class="empty">${q ? 'Nothing found for “' + esc(q) + '”' : 'Search for an artist, album, playlist or song'}</div>`;
    } catch (e) {
      if (seq === browseSeq) $('mb-results').innerHTML = `<div class="empty">Couldn't load music: ${esc(e.message)}</div>`;
    } finally { if (seq === browseSeq) $('mb-results').classList.remove('loading'); }
  }
  $('mb-q').addEventListener('input', () => {
    clearTimeout(browseTimer);
    const q = $('mb-q').value.trim();
    browseTimer = setTimeout(() => loadBrowse(q.length >= 2 ? q : ''), 400);
  });
  $('mb-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(browseTimer); $('mb-q').blur(); loadBrowse($('mb-q').value.trim()); } });
  $('music-browse').addEventListener('click', async (e) => {
    if (e.target.id === 'music-browse') return closeBrowse();
    const chip = e.target.closest('[data-sp]');
    if (chip) {
      chip.classList.toggle('on');
      const on = [...$('mb-speakers').querySelectorAll('.mb-chip.on')].map((c) => c.dataset.sp);
      localStorage.setItem('browseSpeakers', JSON.stringify(on));
      return;
    }
    const row = e.target.closest('[data-item]');
    if (!row) return;
    const item = JSON.parse(row.dataset.item);
    const chosen = [...$('mb-speakers').querySelectorAll('.mb-chip.on')].map((c) => c.dataset.sp);
    if (e.target.closest('[data-queue]')) {
      // add to the queue of whatever is playing on the chosen speakers (else the first chosen speaker)
      const playing = musicData.find((m) => chosen.includes(m.entity) && isActive(m));
      const lead = playing ? (playing.group && playing.group.length > 1 ? playing.group[0] : playing.entity) : chosen[0];
      if (!lead) return toast('Pick a speaker first');
      toast(`Added “${item.name}” to the queue`);
      postMusic({ ...item, players: [lead], enqueue: 'add' }).then(() => { delete queueFetched[lead]; loadHome(); });
      return;
    }
    if (!chosen.length) return toast('Pick a speaker first');
    // show it as playing right away; the request runs in the background
    const lead = musicData.find((m) => m.entity === chosen[0]);
    pendingPlay = { item, players: chosen, prevTitle: lead && lead.title, until: Date.now() + 25000 };
    closeBrowse();
    renderMusic(musicData);
    postMusic({ ...item, players: chosen }).then(() => { [1500, 4000, 8000].forEach((ms) => setTimeout(loadHome, ms)); });
  });
  async function postMusic(body) {
    try {
      const r = await fetch('/api/music/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      setError('Music', null);
    } catch (err) { pendingPlay = null; setError('Music', err.message); renderMusic(musicData); }
  }
  let toastTimer = null;
  function toast(text) {
    $('toast').textContent = text; $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2500);
  }

  $('music').addEventListener('click', async (e) => {
    if (e.target.closest('[data-browse]')) return openBrowse();
    const g = e.target.closest('[data-group]');
    if (g) {
      // add a speaker to this group, or take it out; the chip flips straight away
      const join = g.dataset.group === 'join';
      g.classList.toggle('on', join); g.classList.add('busy');
      try {
        renderMusic((await api('/api/music/group', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ leader: g.dataset.lead, entity: g.dataset.e, join }) })).music);
        setError('Music', null);
        setTimeout(loadHome, 2500);
      } catch (err) { setError('Music', err.message); loadHome(); }
      return;
    }
    const st = e.target.closest('[data-start]');
    if (st) {
      st.classList.add('busy');
      try {
        const r = await fetch('/api/music/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ i: Number(st.dataset.start) }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || r.status);
        setError('Music', null);
        renderMusic(j.music);
        // grouping and starting carry on in the background, so look again as they land
        [1500, 4000, 8000, 15000].forEach((ms) => setTimeout(loadHome, ms));
      } catch (err) { setError('Music', err.message); }
      setTimeout(() => st.classList.remove('busy'), 1500);
      return;
    }
    const b = e.target.closest('[data-ma]');
    if (!b) return;
    const p = musicData.find((x) => x.entity === b.dataset.e);
    const value = b.dataset.ma === 'mute' ? !(p && p.muted) : b.dataset.ma === 'source' ? b.dataset.src : null;
    act(b.dataset.e, b.dataset.ma, value, b);
  });
  let slide = null; // { el, start, v, sentAt, moved }
  const slideVal = (el, x) => { const r = el.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (x - r.left) / r.width)) * 100); };
  const showVol = (el, v) => { el.dataset.v = v; el.firstElementChild.style.width = v + '%'; el.lastElementChild.textContent = v; };
  const sendVol = (entity, v) => fetch('/api/home/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity, action: 'volume', value: v / 100 }) }).catch(() => {});
  $('music').addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.vs');
    if (!el || el.classList.contains('off')) return;
    dragging = true;
    try { el.setPointerCapture(e.pointerId); } catch { /* keep sliding without capture */ }
    el.classList.add('active');
    // nothing moves yet: a tap sets the volume when the finger lifts, a drag once it travels, a hold opens the inputs
    slide = { el, start: Number(el.dataset.v), v: Number(el.dataset.v), tapV: slideVal(el, e.clientX), sentAt: 0, moved: false, x0: e.clientX, y0: e.clientY };
    // held still for half a second: leave the volume as it was and open the inputs instead
    const p = musicData.find((x) => x.entity === el.dataset.e);
    if (p && p.sources && p.sources.length > 1) slide.hold = setTimeout(() => { if (slide && slide.el === el) { endSlide(true); openInputs(el.dataset.e); } }, 500);
  });
  $('music').addEventListener('pointermove', (e) => {
    if (!slide) return;
    if (!slide.moved && Math.hypot(e.clientX - slide.x0, e.clientY - slide.y0) < 8) return; // still deciding: tap, hold or slide
    clearTimeout(slide.hold); slide.hold = null;
    slide.v = slideVal(slide.el, e.clientX); slide.moved = true;
    showVol(slide.el, slide.v);
    if (Date.now() - slide.sentAt > 300) { slide.sentAt = Date.now(); sendVol(slide.el.dataset.e, slide.v); }
  });
  const endSlide = (cancel) => {
    if (!slide) return;
    clearTimeout(slide.hold);
    if (!cancel && !slide.moved) { slide.v = slide.tapV; showVol(slide.el, slide.v); } // a tap: jump to where it landed
    const { el, v, start } = slide; slide = null; dragging = false;
    el.classList.remove('active');
    if (cancel) return showVol(el, start); // finger went to scroll the page instead
    act(el.dataset.e, 'volume', v / 100);
  };
  $('music').addEventListener('pointerup', () => endSlide(false));
  $('music').addEventListener('pointercancel', () => endSlide(true));

  // ------------------------------------------------------------ screensaver: one look, day and night
  // iPadOS doesn't let a web page change the backlight, so the screensaver dims by going
  // near-black. For a truly dark screen at night, see the Shortcuts tip in the README.
  // The idle clock survives a reload (after an add-on update or the 6-hourly refresh), so reloads don't keep
  // pushing the screensaver back; if it was on before the reload, it comes straight back on.
  let lastTouch = Number(sessionStorage.getItem('lastTouch')) || Date.now();
  if (lastTouch > Date.now()) lastTouch = Date.now();
  setInterval(() => sessionStorage.setItem('lastTouch', String(lastTouch)), 5e3);
  addEventListener('pagehide', () => sessionStorage.setItem('lastTouch', String(lastTouch)));
  let saverMode = null; // null | 'on'
  function showSaver() {
    // waking up should land on the main screen, not on whatever window was left open
    closeShare(); closeInfo(); closeSheet(); closeBrowse(); closeCalendar();
    if (washPick) { washPick = null; loadHome(); }
    saverMode = 'on';
    $('saver').hidden = false;
    renderSaver();
  }
  function hideSaver() { saverMode = null; $('saver').hidden = true; lastTouch = Date.now(); sessionStorage.setItem('lastTouch', String(lastTouch)); }
  function checkIdle() {
    if (saverMode || isPhone()) return; // a phone has its own screen lock
    // screensaver.idleSeconds, default 30. The old idleMinutes (10 in earlier example configs) is ignored.
    const sc = cfg.screensaver || {};
    let limit = sc.idleSeconds != null ? Number(sc.idleSeconds) : 30;
    if (limit > 0 && !$('calendar').hidden) limit = Math.max(limit, 120); // time to read the calendar
    if (limit > 0 && Date.now() - lastTouch >= limit * 1e3) showSaver();
  }
  function renderSaver() {
    if (!saverMode) return;
    const now = new Date();
    $('s-clock').textContent = fmtTime(now);
    $('s-date').textContent = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
    // three quiet columns under the clock: weather, ferry, now playing. Each has a small label,
    // one big line and small lines under it, and is left out when it has nothing to say.
    if (weatherData) {
      const c = weatherData.current, x = wmo(c.weather_code, c.is_day), t = weatherData.today || {};
      const sub = [];
      if (t.max != null && t.min != null) sub.push(`<div class="s-sub">${Math.round(t.min)}–${Math.round(t.max)}° today</div>`);
      // the rain warning has its own line above when it's close; otherwise the forecast goes here
      if (rainSummary && !rainSoon()) sub.push(`<div class="s-sub${rainSummary.wet ? ' rain' : ''}">${esc(rainSummary.text)}</div>`);
      // in the last hour before sunset, when the light over the IJ is best
      const sunset = t.sunset && new Date(t.sunset), toSunset = sunset ? (sunset - now) / 60e3 : -1;
      if (toSunset > 0 && toSunset <= 60) sub.push(`<div class="s-sub s-sunset">${icon('sunset')} Sunset ${fmtTime(sunset)}</div>`);
      $('s-info').innerHTML = `<div class="s-label">Outside</div><div class="s-big">${x.icon}${Math.round(c.temperature_2m)}°</div>${sub.join('')}`;
    }
    if (ferryData) {
      const nowMs = Date.now(), seen = new Set(), items = [];
      for (const d of ferryData.departures) {
        const mins = Math.round((new Date(d.expected) - nowMs) / 60e3);
        if (d.cancelled || mins < 0 || seen.has(d.line)) continue;
        seen.add(d.line);
        items.push(`<div class="s-fl"><span class="s-line ${esc(d.line)}">${esc(d.line)}</span><span class="s-min">${mins <= 0 ? 'now' : mins + ' min'}</span><span class="s-at">${fmtTime(d.expected)}</span></div>`);
      }
      $('s-ferries').innerHTML = items.length ? `<div class="s-label">Ferry</div>${items.join('')}` : '';
    }
    const notes = alertsHTML();
    $('s-alerts').innerHTML = notes;
    $('saver-inner').classList.toggle('has-notes', !!notes);
    renderSaverMusic();
  }
  // now playing on the screensaver: one line per song that's actually playing (grouped speakers
  // share a line), with a small dimmed cover. Paused music and idle speakers are left out.
  function renderSaverMusic() {
    const playing = musicData.filter((m) => m.state === 'playing' && m.title);
    const seen = new Set(), lines = [];
    for (const p of playing) {
      if (seen.has(p.entity)) continue;
      const members = playing.filter((x) => !seen.has(x.entity) &&
        ((p.group && p.group.length > 1 && p.group.includes(x.entity)) || (x.title === p.title && (x.artist || '') === (p.artist || ''))));
      members.forEach((m) => seen.add(m.entity));
      const art = members.map((m) => m.art).find(Boolean);
      lines.push(`<div class="s-np">${art ? `<img src="${esc(art)}" alt="" onerror="this.remove()">` : ''}<div class="s-np-txt">` +
        `<div class="s-np-title">${esc(p.title)}</div>${p.artist ? `<div class="s-np-artist">${esc(p.artist)}</div>` : ''}` +
        `<div class="s-np-where">${icon('music')} ${esc(members.map((m) => m.name).join(' + '))}</div></div></div>`);
    }
    const box = $('s-music'), html = lines.length ? `<div class="s-label">Playing</div>${lines.join('')}` : '';
    if (box.innerHTML !== html) box.innerHTML = html; // don't reload the cover every 15 seconds
  }
  // nudge the content around a little every minute so nothing sits in one place all night
  setInterval(() => {
    if (!saverMode) return;
    const dx = Math.round((Math.random() - 0.5) * 120), dy = Math.round((Math.random() - 0.5) * 80);
    $('saver-inner').style.transform = `translate(${dx}px, ${dy}px)`;
  }, 60e3);
  ['pointerdown', 'touchstart', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { if (!saverMode) lastTouch = Date.now(); }, { passive: true }));
  $('saver').addEventListener('pointerup', (e) => { e.preventDefault(); e.stopPropagation(); setTimeout(hideSaver, 50); });

  // ------------------------------------------------------------ scenes: a window per room (config.scenes)
  // Scene buttons, then the room's lights to pick from (all to start with), and brightness, white
  // and colour for the picked ones. White and colour go to each picked light that has them, all to
  // the same value, so the colour bulbs match each other.
  let scenesRoom = null, scenesSel = new Set(), scTouched = 0;
  const roomLightTiles = (room) => (lastHome?.tiles || []).filter((t) => t.room === room && t.entity.startsWith('light.'));
  const scPicked = () => roomLightTiles(scenesRoom).filter((t) => scenesSel.has(t.entity) && t.state !== 'unavailable');
  function scenesGridHTML(room) {
    return ((lastHome?.scenes || {})[room] || []).map((sc, i) => `<button class="sc-btn${sc.active ? ' on' : ''}" data-sc="${i}">
      <span class="sc-ic">${icon(sc.icon || 'sparkles')}</span><span class="sc-nm">${esc(sc.name)}</span></button>`).join('');
  }
  function scValues() {
    const on = scPicked().filter((t) => t.state === 'on');
    const bris = on.map(brightnessPct).filter((b) => b != null);
    const warm = on.find((t) => t.attributes.color_mode === 'color_temp' && t.attributes.color_temp_kelvin);
    return { bri: bris.length ? Math.round(bris.reduce((a, b) => a + b, 0) / bris.length) : null, k: warm ? warm.attributes.color_temp_kelvin : null };
  }
  function scLightsHTML() {
    return roomLightTiles(scenesRoom).map((t) => `<button class="sc-light${scenesSel.has(t.entity) ? ' sel' : ''}${t.state === 'on' ? ' lit' : ''}" data-scl="${esc(t.entity)}"
      ${t.state === 'unavailable' ? 'disabled' : ''}><i></i>${esc(t.name)}</button>`).join('');
  }
  // Brightness, white and colour are always there (if any light in the room has them), greyed out
  // while none of the picked lights can do it, so the window doesn't change size as you pick.
  function scControlsHTML() {
    const all = roomLightTiles(scenesRoom).map(lightCaps), v = scValues();
    return `<div class="sc-ctl"><div class="sc-sliders">
      ${all.some((c) => c.dim) ? `<div class="ls-label">Brightness <span id="sc-bri-v">${v.bri != null ? v.bri + '%' : 'Off'}</span></div>
      <input type="range" class="ls-range ls-bri" id="sc-bri" min="1" max="100" value="${v.bri ?? 100}">` : ''}
      ${all.some((c) => c.temp) ? `<div class="ls-label">White</div>
      <input type="range" class="ls-range ls-temp" id="sc-temp" min="2000" max="6500" step="50" value="${Math.min(6500, Math.max(2000, v.k ?? 2700))}">` : ''}
      </div>${all.some((c) => c.colour) ? `<div class="sc-colour"><div class="ls-label">Colour</div>
      <div class="ls-wheel sc-wheel" id="sc-wheel"><i id="sc-dot"></i></div></div>` : ''}</div>`;
  }
  // grey out what none of the picked lights can do
  function scEnable() {
    const caps = scPicked().map(lightCaps);
    const set = (id, ok) => { const el = $(id); if (!el) return; el.classList.toggle('sc-dis', !ok); if ('disabled' in el) el.disabled = !ok; };
    set('sc-bri', caps.some((c) => c.dim)); set('sc-temp', caps.some((c) => c.temp)); set('sc-wheel', caps.some((c) => c.colour));
    const col = scPicked().find((t) => t.state === 'on' && lightCaps(t).colour && t.attributes.color_mode !== 'color_temp' && t.attributes.hs_color);
    scDot(col ? col.attributes.hs_color[0] : 0, col ? col.attributes.hs_color[1] : 0);
  }
  function scDot(h, sat) {
    const dot = $('sc-dot'); if (!dot) return;
    const r = (Math.min(100, Math.max(0, sat)) / 100) * 50, rad = (h * Math.PI) / 180;
    dot.style.left = 50 + Math.sin(rad) * r + '%'; dot.style.top = 50 - Math.cos(rad) * r + '%';
    dot.style.background = `hsl(${h}, 100%, ${100 - sat / 2}%)`;
  }
  function openScenes(room) {
    scenesRoom = room; infoLine = null;
    scenesSel = new Set(roomLightTiles(room).map((t) => t.entity));
    openInfo(`<div class="is-head"><div class="is-title">${esc(room)}</div></div><div class="is-sub">Scenes</div>
      <div class="sc-grid" id="sc-grid">${scenesGridHTML(room)}</div>
      <div class="ls-label">Lights</div><div class="sc-lights" id="sc-lights">${scLightsHTML()}</div>
      ${scControlsHTML()}
      <button class="sc-off" id="sc-off">${icon('power')} All off</button>`);
    $('info-card').classList.add('wide');
    scEnable();
  }
  // new state from Home Assistant: scene buttons, which lights are on, and the sliders (unless just moved)
  function refreshScenes() {
    if (!scenesRoom || $('info-sheet').hidden || !$('sc-grid')) return;
    $('sc-grid').innerHTML = scenesGridHTML(scenesRoom);
    $('sc-lights').innerHTML = scLightsHTML();
    if (Date.now() - scTouched < 4000) return;
    const v = scValues();
    if ($('sc-bri') && v.bri != null) { $('sc-bri').value = v.bri; $('sc-bri-v').textContent = v.bri + '%'; }
    if ($('sc-bri') && v.bri == null) $('sc-bri-v').textContent = 'Off';
    if ($('sc-temp') && v.k != null) $('sc-temp').value = v.k;
    if (!scWheelDrag) scEnable();
  }
  const scSend = (value) => {
    scTouched = Date.now();
    [1500, 3500].forEach((ms) => setTimeout(loadHome, ms)); // lights fade over a second
    return act(null, 'lights_adjust', { room: scenesRoom, entities: [...scenesSel], ...value });
  };
  $('info-card').addEventListener('click', (ev) => {
    if (!scenesRoom) return;
    const b = ev.target.closest('[data-sc]');
    if (b) {
      $('sc-grid').querySelectorAll('.sc-btn').forEach((x) => x.classList.toggle('on', x === b));
      scTouched = 0;
      return act(null, 'scene', { room: scenesRoom, i: Number(b.dataset.sc) }, null);
    }
    const l = ev.target.closest('[data-scl]');
    if (l) {
      if (scenesSel.has(l.dataset.scl)) scenesSel.delete(l.dataset.scl); else scenesSel.add(l.dataset.scl);
      $('sc-lights').innerHTML = scLightsHTML(); scEnable();
      return;
    }
    if (ev.target.closest('#sc-off')) {
      $('sc-grid').querySelectorAll('.sc-btn').forEach((x) => x.classList.remove('on'));
      return act(null, 'room_lights', { room: scenesRoom, on: false }, ev.target.closest('#sc-off'));
    }
  });
  // colour wheel, as in the light panel: sends while dragging, one change at a time
  let scWheelDrag = false, scPending = null, scInflight = false;
  async function scFlush() {
    if (!scPending || !scenesRoom) { scPending = null; return; }
    const v = scPending; scPending = null; scInflight = true;
    try { await scSend(v); } finally { scInflight = false; }
    if (scPending) scFlush();
  }
  function scWheelPick(ev) {
    const w = $('sc-wheel').getBoundingClientRect();
    const dx = ev.clientX - (w.left + w.width / 2), dy = ev.clientY - (w.top + w.height / 2);
    const h = Math.round(((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360);
    const sat = Math.round(Math.min(1, Math.hypot(dx, dy) / (w.width / 2)) * 100);
    scDot(h, sat);
    scPending = { hs_color: [h, sat] };
    if (!scInflight) scFlush();
  }
  $('info-card').addEventListener('pointerdown', (ev) => {
    const w = ev.target.closest('#sc-wheel');
    if (!w || w.classList.contains('sc-dis')) return;
    scWheelDrag = true; scWheelPick(ev);
    try { w.setPointerCapture(ev.pointerId); } catch { /* keep picking without capture */ }
  });
  $('info-card').addEventListener('pointermove', (ev) => { if (scWheelDrag) scWheelPick(ev); });
  ['pointerup', 'pointercancel'].forEach((e) => $('info-card').addEventListener(e, () => { scWheelDrag = false; }));
  $('info-card').addEventListener('input', (ev) => {
    if (ev.target.id === 'sc-bri') { scTouched = Date.now(); $('sc-bri-v').textContent = ev.target.value + '%'; }
    if (ev.target.id === 'sc-temp') scTouched = Date.now();
  });
  $('info-card').addEventListener('change', (ev) => {
    if (ev.target.id === 'sc-bri') scSend({ brightness_pct: Number(ev.target.value) });
    if (ev.target.id === 'sc-temp') scSend({ color_temp_kelvin: Number(ev.target.value) });
  });

  // ------------------------------------------------------------ switch guide: what each wall switch does
  // config.switchGuide: [{ name, room, buttons: [{ button, press, double, hold }] }]
  function setupGuide() { $('guide-btn').hidden = !(cfg.switchGuide || []).length; }
  function guideSheetHTML() {
    const kinds = [['press', 'Press'], ['double', 'Double press'], ['hold', 'Hold']];
    const cards = (cfg.switchGuide || []).map((sw) => `<div class="sg-sw">
      <div class="sg-name">${esc(sw.name)}${sw.room ? ` <span>${esc(sw.room)}</span>` : ''}</div>
      ${(sw.buttons || []).map((b) => `<div class="sg-row"><div class="sg-btn">${esc(b.button)}</div><div class="sg-acts">${
        kinds.filter(([k]) => b[k]).map(([k, label]) => `<div><b>${label}</b>${esc(b[k])}</div>`).join('')}</div></div>`).join('')}
    </div>`).join('');
    return `<div class="is-head"><div class="is-title">Switches</div></div><div class="is-sub">What each button does</div>${cards}`;
  }
  $('guide-btn').addEventListener('click', () => { infoLine = null; openInfo(guideSheetHTML()); $('info-card').classList.add('wide'); });

  // ------------------------------------------------------------ sharing: Wi-Fi and link QR codes
  let shareTimer = null;
  function setupShare() {
    const items = cfg.share || [];
    $('share-btn').hidden = !items.length;
    $('share-cards').innerHTML = items.map((it) => `<div class="share-card">
      <img src="/api/qr?i=${it.i}" alt="QR code">
      <div class="t">${esc(it.title)}</div>
      ${it.subtitle ? `<div class="sub">${esc(it.subtitle)}</div>` : ''}
      ${it.type === 'wifi' ? `<div class="cred"><div><span>Network</span><b>${esc(it.ssid)}</b></div>${it.password ? `<div><span>Password</span><b class="pw">${esc(it.password)}</b></div>` : ''}</div>` : ''}
    </div>`).join('');
  }
  function closeShare() { $('share').hidden = true; clearTimeout(shareTimer); }
  $('share-btn').addEventListener('click', () => {
    $('share').hidden = false;
    clearTimeout(shareTimer);
    shareTimer = setTimeout(closeShare, 3 * 60e3); // don't leave the password up all evening
  });
  $('share').addEventListener('click', (e) => { if (!e.target.closest('.cred')) closeShare(); });

  // ------------------------------------------------------------ shared calendar
  // Days are "2026-12-22" strings in Amsterdam time throughout; an event covers its first to last day.
  const dayOf = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(t));
  const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const fmtDay = (day, opts) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...opts });
  let calMonth = null, calDay = null, calEvents = null, calTimer = null, calSeq = 0;
  $('cal-dows').innerHTML = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div>${d}</div>`).join('');

  function openCalendar() {
    const today = dayOf(Date.now());
    calMonth = today.slice(0, 7); calDay = today; calEvents = null;
    $('cal-name').textContent = '';
    $('calendar').hidden = false;
    renderCalendar(); loadCalendar();
    clearInterval(calTimer);
    calTimer = setInterval(loadCalendar, 60e3);
  }
  function closeCalendar() { $('calendar').hidden = true; clearInterval(calTimer); calSeq++; }
  function calMessage(html) { $('cal-msg').innerHTML = html || ''; $('cal-msg').hidden = !html; $('cal-body').hidden = Boolean(html); document.querySelector('.cal-nav').hidden = Boolean(html); $('cal-month').hidden = Boolean(html); }
  async function loadCalendar() {
    const seq = ++calSeq; // a slow answer for a month you've already left is dropped
    try {
      const r = await api('/api/calendar?month=' + calMonth);
      if (seq !== calSeq) return;
      if (r.choose) return calMessage(calChooseHTML(r.choose));
      calEvents = r.events.map((e) => {
        const first = e.allDay ? e.start : dayOf(e.start);
        const last = e.allDay ? addDays(e.end, -1) : dayOf(Math.max(new Date(e.start).getTime(), new Date(e.end).getTime() - 1));
        return { ...e, first, last: last < first ? first : last };
      }).sort((a, b) => a.first.localeCompare(b.first) || b.allDay - a.allDay || new Date(a.start) - new Date(b.start));
      $('cal-name').textContent = r.name + (r.demo ? ' (demo)' : '');
      calMessage(''); renderCalendar();
    } catch (e) {
      if (seq === calSeq && !calEvents) calMessage(`<b>The calendar didn't load</b><p>${esc(e.message)}</p>`);
    }
  }
  function calChooseHTML(list) {
    return list.length
      ? `<b>Which calendar should this show?</b><div class="cal-pick">${list.map((c) => `<button data-cal="${esc(c.entity)}">${esc(c.name)}</button>`).join('')}</div>
        <p>You choose once. Anyone on your Wi-Fi who opens the dashboard can see it.</p>`
      : `<b>No calendar in Home Assistant yet</b><p>Add yours there with the Remote Calendar integration, using the calendar's secret iCal address from Google Calendar's settings. Then open this again.</p>`;
  }
  const calWhen = (e, day) => {
    if (e.allDay) return 'All day';
    if (e.first === e.last) return `${fmtTime(e.start)} – ${fmtTime(e.end)}`;
    return day === e.first ? `From ${fmtTime(e.start)}` : day === e.last ? `Until ${fmtTime(e.end)}` : 'All day';
  };
  function renderCalendar() {
    const today = dayOf(Date.now()), events = calEvents || [];
    const first = calMonth + '-01';
    $('cal-month').textContent = fmtDay(first, { month: isPhone() ? 'short' : 'long', year: 'numeric' });
    const start = addDays(first, -((new Date(first + 'T12:00:00Z').getUTCDay() + 6) % 7)); // weeks start on Monday
    const weeks = [];
    for (let d = start; d.slice(0, 7) <= calMonth; d = addDays(d, 7)) weeks.push(d);
    // how many event bars fit in a day (a phone shows dots instead)
    const grid = $('cal-grid');
    grid.style.gridTemplateRows = `repeat(${weeks.length}, minmax(0, 1fr))`;
    const fit = Math.max(1, Math.floor((grid.clientHeight / weeks.length - 44) / 25));
    grid.innerHTML = weeks.map((mon) => {
      const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
      // each event keeps one line for the whole week, so a multi-day event reads as one bar
      const lanes = [];
      const order = events.filter((e) => e.first <= days[6] && e.last >= mon)
        .sort((a, b) => (b.first !== b.last) - (a.first !== a.last));
      for (const e of order) {
        let l = 0;
        while (days.some((d) => d >= e.first && d <= e.last && lanes[l]?.[d])) l++;
        lanes[l] = lanes[l] || {};
        for (const d of days) if (d >= e.first && d <= e.last) lanes[l][d] = e;
      }
      return days.map((d) => {
        const all = lanes.map((l) => l[d]), n = all.filter(Boolean).length;
        const lastUsed = all.reduce((m, e, i) => (e ? i : m), -1);
        const show = lastUsed < fit ? lastUsed + 1 : fit - 1;
        const shown = all.slice(0, show);
        const more = n - shown.filter(Boolean).length;
        const bars = shown.map((e) => {
          if (!e) return '<i class="cal-ev gap"></i>';
          const multi = e.first !== e.last, begins = d === e.first || d === mon;
          const cls = [multi || e.allDay ? 'solid' : '', multi && d !== e.first ? 'from' : '', multi && d !== e.last ? 'to' : ''].join(' ');
          return `<i class="cal-ev ${cls}">${begins ? `${!e.allDay && !multi ? `<b>${fmtTime(e.start)}</b> ` : ''}${esc(e.title)}` : '&nbsp;'}</i>`;
        }).join('');
        const cls = [d.slice(0, 7) !== calMonth ? 'out' : '', d === today ? 'today' : '', d === calDay ? 'sel' : ''].join(' ');
        return `<button class="cal-day ${cls}" data-day="${d}" aria-label="${fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' })}, ${n} ${n === 1 ? 'event' : 'events'}">
          <span class="cal-num">${Number(d.slice(8))}</span>${bars}${more ? `<i class="cal-more">+${more} more</i>` : ''}
          <span class="cal-dots">${'<i></i>'.repeat(Math.min(3, n))}</span></button>`;
      }).join('');
    }).join('');

    // the list: the day you picked, then the days after it that have something on
    if (!calEvents) { $('cal-list').innerHTML = '<div class="empty">Loading…</div>'; return; }
    const end = addDays(first, 74), rows = [];
    for (let d = calDay; d <= end && rows.length < 15; d = addDays(d, 1)) {
      const on = events.filter((e) => e.first <= d && e.last >= d && (d === calDay || e.first === d)); // a long event is listed once
      if (!on.length && d !== calDay) continue;
      const name = d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : fmtDay(d, { weekday: 'long' });
      rows.push(`<div class="cal-group"><div class="cal-gh">${name} <span>${fmtDay(d, { day: 'numeric', month: 'long' })}</span></div>
        ${on.map((e) => `<div class="cal-item${e.allDay ? ' solid' : ''}"><div class="cal-t">${esc(e.title)}</div>
          <div class="cal-s">${calWhen(e, d)}${e.first !== e.last && d !== e.last ? ` · until ${fmtDay(e.last, { weekday: 'short', day: 'numeric', month: 'short' })}` : ''}${e.location ? ` · ${esc(e.location)}` : ''}</div></div>`).join('')
          || '<div class="cal-none">Nothing planned</div>'}</div>`);
    }
    $('cal-list').innerHTML = rows.join('');
  }
  function calGo(month, day) {
    if (month !== calMonth) { calMonth = month; calEvents = null; }
    calDay = day; $('cal-list').scrollTop = 0;
    renderCalendar(); if (!calEvents) loadCalendar();
  }
  function calStep(n) {
    const d = new Date(calMonth + '-15T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n);
    const m = d.toISOString().slice(0, 7), today = dayOf(Date.now());
    calGo(m, m === today.slice(0, 7) ? today : m + '-01');
  }
  $('cal-btn').addEventListener('click', openCalendar);
  $('cal-prev').addEventListener('click', () => calStep(-1));
  $('cal-next').addEventListener('click', () => calStep(1));
  $('cal-today').addEventListener('click', () => { const t = dayOf(Date.now()); calGo(t.slice(0, 7), t); });
  $('cal-grid').addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b) calGo(b.dataset.day.slice(0, 7), b.dataset.day); });
  $('cal-msg').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cal]'); if (!b) return;
    try {
      await api('/api/calendar/choose', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity: b.dataset.cal }) });
      loadCalendar();
    } catch (err) { calMessage(`<b>That didn't work</b><p>${esc(err.message)}</p>`); }
  });
  addEventListener('resize', () => { if (!$('calendar').hidden) renderCalendar(); });

  // ------------------------------------------------------------ keep the screen awake (iPadOS 16.4+)
  let wakeLock = null;
  async function keepAwake() {
    try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => (wakeLock = null)); } } catch {}
  }
  document.addEventListener('touchend', keepAwake, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { keepAwake(); loadAll(); }
  });

  // ------------------------------------------------------------ updates
  // The server sends a fingerprint of its files. When an add-on update changes it, reload,
  // but not in the middle of a search or an open popup: then wait until it's closed.
  let updatePending = false;
  async function checkUpdate() {
    if (!updatePending) {
      try { const r = await api('/api/build'); updatePending = Boolean(cfg.build && r.build && r.build !== cfg.build); } catch { return; }
    }
    const busy = ['music-browse', 'info-sheet', 'light-sheet', 'share', 'calendar'].some((id) => $(id) && !$(id).hidden);
    if (updatePending && !busy) location.reload();
  }

  // ------------------------------------------------------------ phone: one panel at a time, tabs at the bottom
  // The same page as the iPad; below 700px wide the CSS shows only the panel for body[data-tab].
  const phoneQuery = matchMedia('(max-width: 699px)');
  // iOS home-screen apps can report a viewport shorter than the screen (a gap under the tab bar).
  // Full screen there is the screen itself, so size the app to that.
  function fitScreen() {
    if (!navigator.standalone) return;
    const portrait = matchMedia('(orientation: portrait)').matches;
    const h = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
    document.documentElement.style.setProperty('--app-h', h + 'px');
  }
  fitScreen(); addEventListener('resize', fitScreen); addEventListener('orientationchange', () => setTimeout(fitScreen, 300));
  function isPhone() { return phoneQuery.matches; }
  function setTab(tab) {
    if (!['home', 'music', 'now'].includes(tab)) tab = 'home';
    document.body.dataset.tab = tab;
    for (const b of document.querySelectorAll('#tabbar button')) b.classList.toggle('active', b.dataset.tab === tab);
    localStorage.setItem('phoneTab', tab);
    document.querySelector('main').scrollTop = 0;
  }
  for (const b of document.querySelectorAll('#tabbar button')) {
    b.querySelector('.tb-ic').innerHTML = icon(b.querySelector('.tb-ic').dataset.icon);
    b.addEventListener('click', () => setTab(b.dataset.tab));
  }
  setTab(localStorage.getItem('phoneTab'));
  // back from the background (phone unlocked, app reopened): fresh data straight away, not on the next timer
  document.addEventListener('visibilitychange', () => { if (!document.hidden && isPhone()) loadAll(); });

  // ------------------------------------------------------------ close buttons
  // Every popup gets an × at the top right. The sheets' contents are redrawn often, so the × is added to
  // their heading (beside any power button) whenever they change; search and the QR codes have one in the HTML.
  function addCloser(card) {
    const put = () => {
      if (card.querySelector(':scope > .x-close, .is-head > .x-close, .ls-head > .x-close')) return;
      const b = document.createElement('button');
      b.className = 'x-close'; b.setAttribute('aria-label', 'Close'); b.innerHTML = icon('plus');
      const head = card.querySelector(':scope > .is-head, :scope > .ls-head');
      if (head) head.append(b); else { b.classList.add('floating'); card.prepend(b); }
    };
    new MutationObserver(put).observe(card, { childList: true });
    put();
  }
  addCloser($('info-card')); addCloser($('ls-card'));
  for (const b of document.querySelectorAll('.x-close')) b.innerHTML = icon('plus');
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.x-close')) return;
    e.stopPropagation();
    if (!$('light-sheet').hidden) closeSheet();
    else if (!$('info-sheet').hidden) closeInfo();
    else if (!$('music-browse').hidden) closeBrowse();
    else if (!$('share').hidden) closeShare();
    else if (!$('calendar').hidden) closeCalendar();
  }, true);

  // ------------------------------------------------------------ start
  $('share-btn').innerHTML = icon('qr-code');
  $('cal-btn').innerHTML = icon('calendar-days');
  $('cal-prev').innerHTML = $('cal-next').innerHTML = icon('chevron-down');
  $('guide-btn').innerHTML = icon('info');
  function loadAll() { loadWeather(); loadFerries(); loadHome(); }
  (async () => {
    try { cfg = await api('/api/config'); } catch {}
    setupShare(); setupGuide();
    tickClock(); loadAll();
    setInterval(tickClock, 1000);
    setInterval(checkIdle, 5e3);  // a short idle time needs a quick check
    setInterval(renderSaver, 15e3);
    setTimeout(checkIdle, 2000); // after a reload, back to the screensaver straight away if it was idle
    setInterval(renderFerries, 15e3);   // countdowns
    setInterval(loadFerries, 30e3);
    setInterval(loadHome, 10e3);
    setInterval(loadWeather, 5 * 60e3);
    setInterval(() => location.reload(), 6 * 3600e3); // clears any leaks
    setInterval(checkUpdate, 60e3);
  })();
})();
