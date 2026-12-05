/* =========================================================
 * 天氣儀表板 — 資料來源 Open-Meteo（免 API 金鑰，支援 CORS）
 * ========================================================= */

const API = {
  forecast: 'https://api.open-meteo.com/v1/forecast',
  air: 'https://air-quality-api.open-meteo.com/v1/air-quality',
  geocode: 'https://geocoding-api.open-meteo.com/v1/search',
  nominatim: 'https://nominatim.openstreetmap.org/search',
  reverse: 'https://api.bigdatacloud.net/data/reverse-geocode-client',
};

const REFRESH_MS = 10 * 60 * 1000; // 每 10 分鐘自動更新
const STORE_KEY = 'weather-dashboard:v1';

const QUICK_CITIES = [
  { name: '台北', country: '台灣', latitude: 25.0330, longitude: 121.5654 },
  { name: '台中', country: '台灣', latitude: 24.1477, longitude: 120.6736 },
  { name: '台南', country: '台灣', latitude: 22.9999, longitude: 120.2270 },
  { name: '高雄', country: '台灣', latitude: 22.6273, longitude: 120.3014 },
  { name: '花蓮', country: '台灣', latitude: 23.9910, longitude: 121.6114 },
  { name: '東京', country: '日本', latitude: 35.6762, longitude: 139.6503 },
  { name: '首爾', country: '韓國', latitude: 37.5665, longitude: 126.9780 },
  { name: '紐約', country: '美國', latitude: 40.7128, longitude: -74.0060 },
  { name: '倫敦', country: '英國', latitude: 51.5072, longitude: -0.1276 },
];

// WMO 天氣代碼 → [描述, 白天圖示, 夜晚圖示, 主題]
const WMO = {
  0: ['晴朗', '☀️', '🌙', 'clear'],
  1: ['大致晴朗', '🌤️', '🌙', 'clear'],
  2: ['局部多雲', '⛅', '☁️', 'cloudy'],
  3: ['陰天', '☁️', '☁️', 'cloudy'],
  45: ['起霧', '🌫️', '🌫️', 'fog'],
  48: ['霧凇', '🌫️', '🌫️', 'fog'],
  51: ['輕微毛毛雨', '🌦️', '🌧️', 'rain'],
  53: ['毛毛雨', '🌦️', '🌧️', 'rain'],
  55: ['濃毛毛雨', '🌧️', '🌧️', 'rain'],
  56: ['凍毛毛雨', '🌧️', '🌧️', 'rain'],
  57: ['強凍毛毛雨', '🌧️', '🌧️', 'rain'],
  61: ['小雨', '🌦️', '🌧️', 'rain'],
  63: ['中雨', '🌧️', '🌧️', 'rain'],
  65: ['大雨', '🌧️', '🌧️', 'rain'],
  66: ['凍雨', '🌧️', '🌧️', 'rain'],
  67: ['強凍雨', '🌧️', '🌧️', 'rain'],
  71: ['小雪', '🌨️', '🌨️', 'snow'],
  73: ['中雪', '🌨️', '🌨️', 'snow'],
  75: ['大雪', '❄️', '❄️', 'snow'],
  77: ['雪粒', '🌨️', '🌨️', 'snow'],
  80: ['陣雨', '🌦️', '🌧️', 'rain'],
  81: ['較強陣雨', '🌧️', '🌧️', 'rain'],
  82: ['豪大雨', '⛈️', '⛈️', 'storm'],
  85: ['陣雪', '🌨️', '🌨️', 'snow'],
  86: ['強陣雪', '❄️', '❄️', 'snow'],
  95: ['雷雨', '⛈️', '⛈️', 'storm'],
  96: ['雷雨伴冰雹', '⛈️', '⛈️', 'storm'],
  99: ['強雷雨伴冰雹', '⛈️', '⛈️', 'storm'],
};
const wmo = (code) => WMO[code] || ['未知', '❔', '❔', 'cloudy'];
const icon = (code, isDay = 1) => wmo(code)[isDay ? 1 : 2];

/* ---------------- 狀態 ---------------- */
const state = {
  place: QUICK_CITIES[0],
  unit: 'celsius',
  timer: null,
};

function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    if (s.place && typeof s.place.latitude === 'number') state.place = s.place;
    if (s.unit === 'fahrenheit' || s.unit === 'celsius') state.unit = s.unit;
  } catch { /* 隱私模式或資料毀損時忽略 */ }
}
function saveStore() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ place: state.place, unit: state.unit })); } catch { }
}

/* ---------------- 工具 ---------------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round = (n) => (n == null || Number.isNaN(n) ? '--' : Math.round(n));
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const hhmm = (iso) => iso.slice(11, 16);

function windDir(deg) {
  const dirs = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
  return dirs[Math.round(deg / 45) % 8] + '風';
}

async function getJSON(url, params) {
  const u = new URL(url);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await fetch(u);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function showStatus(msg) {
  const el = $('status');
  el.textContent = msg || '';
  el.hidden = !msg;
}

/* ---------------- 抓取資料 ---------------- */
async function fetchWeather(place) {
  const { latitude, longitude } = place;
  const [wx, air] = await Promise.all([
    getJSON(API.forecast, {
      latitude, longitude,
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m',
      hourly: 'temperature_2m,precipitation_probability,weather_code,is_day,visibility,uv_index',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: 7,
      temperature_unit: state.unit,
      wind_speed_unit: 'kmh',
    }),
    getJSON(API.air, {
      latitude, longitude,
      current: 'us_aqi,pm2_5,pm10',
      timezone: 'auto',
    }).catch(() => null), // 空品失敗不影響主畫面
  ]);
  return { wx, air };
}

async function refresh() {
  const btn = $('refreshBtn');
  btn.classList.add('spin');
  try {
    const data = await fetchWeather(state.place);
    render(data);
    showStatus('');
  } catch (err) {
    console.error(err);
    showStatus(`⚠️ 無法取得天氣資料（${err.message}），請檢查網路連線後再試一次。`);
  } finally {
    btn.classList.remove('spin');
  }
}

function startAutoRefresh() {
  clearInterval(state.timer);
  state.timer = setInterval(refresh, REFRESH_MS);
}

function selectPlace(place) {
  state.place = place;
  saveStore();
  renderChips();
  refresh();
  startAutoRefresh();
}

/* ---------------- 繪製畫面 ---------------- */
function render({ wx, air }) {
  const c = wx.current;
  const d = wx.daily;
  const h = wx.hourly;
  const [desc, , , theme] = wmo(c.weather_code);

  // 主題背景
  const night = !c.is_day;
  let cls = theme;
  if (theme === 'clear') cls = night ? 'clear-night' : 'clear-day';
  if (theme === 'cloudy' && night) cls = 'cloudy-night';
  document.body.className = `theme-${cls}`;

  // 地點與時間
  const p = state.place;
  $('cityName').textContent = p.name;
  $('cityMeta').textContent = [p.admin1, p.country].filter(Boolean).join('，') +
    `　${Math.abs(p.latitude).toFixed(2)}°${p.latitude >= 0 ? 'N' : 'S'} ${Math.abs(p.longitude).toFixed(2)}°${p.longitude >= 0 ? 'E' : 'W'}`;
  const local = new Date(Date.now() + wx.utc_offset_seconds * 1000);
  const lt = `${local.getUTCMonth() + 1}/${local.getUTCDate()}（${WEEK[local.getUTCDay()]}）${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
  $('localTime').textContent = `🕒 當地 ${lt}`;
  $('updatedAt').textContent = `資料時間 ${c.time.replace('T', ' ')}（當地）· 最後更新 ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`;

  // 目前天氣
  const sym = state.unit === 'celsius' ? '°C' : '°F';
  $('heroIcon').textContent = icon(c.weather_code, c.is_day);
  $('curTemp').textContent = round(c.temperature_2m);
  $('curDesc').textContent = desc;
  $('curRange').textContent = `最高 ${round(d.temperature_2m_max[0])}° · 最低 ${round(d.temperature_2m_min[0])}°`;
  document.title = `${round(c.temperature_2m)}${sym} ${p.name} · 天氣儀表板`;

  // 逐時資料中「現在」的索引
  const nowHour = c.time.slice(0, 13) + ':00';
  let idx = h.time.findIndex((t) => t >= nowHour);
  if (idx < 0) idx = 0;

  // 指標
  $('mFeels').textContent = `${round(c.apparent_temperature)}${sym}`;
  $('mHumidity').textContent = `${round(c.relative_humidity_2m)}%`;
  $('mWind').textContent = `${round(c.wind_speed_10m)} km/h · ${windDir(c.wind_direction_10m)}`;
  $('mPressure').textContent = `${round(c.pressure_msl)} hPa`;
  $('mRain').textContent = `${round(h.precipitation_probability[idx])}%`;
  const uv = h.uv_index[idx];
  $('mUV').textContent = `${uv == null ? '--' : uv.toFixed(1)} ${uvLevel(d.uv_index_max[0])}`;
  const vis = h.visibility[idx];
  $('mVis').textContent = vis == null ? '--' : `${(vis / 1000).toFixed(vis >= 10000 ? 0 : 1)} km`;
  $('mCloud').textContent = `${round(c.cloud_cover)}%`;

  renderAir(air);
  renderSun(d.sunrise[0], d.sunset[0], c.time);
  renderHourly(h, idx);
  renderDaily(d);
}

function uvLevel(v) {
  if (v == null) return '';
  if (v < 3) return '（低）';
  if (v < 6) return '（中）';
  if (v < 8) return '（高）';
  if (v < 11) return '（過量）';
  return '（危險）';
}

function renderAir(air) {
  const cur = air?.current;
  const aqi = cur?.us_aqi;
  const levels = [
    [50, '良好', '#4ade80'],
    [100, '普通', '#facc15'],
    [150, '對敏感族群不健康', '#fb923c'],
    [200, '不健康', '#f87171'],
    [300, '非常不健康', '#c084fc'],
    [Infinity, '危害', '#9f1239'],
  ];
  const arc = $('aqiArc');
  if (aqi == null) {
    $('aqiValue').textContent = '--';
    $('aqiLevel').textContent = '暫無資料';
    arc.style.strokeDashoffset = 314;
  } else {
    const [, label, color] = levels.find(([max]) => aqi <= max);
    $('aqiValue').textContent = Math.round(aqi);
    $('aqiLevel').textContent = label;
    $('aqiLevel').style.color = color;
    arc.style.stroke = color;
    arc.style.strokeDashoffset = 314 * (1 - Math.min(aqi, 300) / 300);
  }
  $('pm25').textContent = cur?.pm2_5 != null ? cur.pm2_5.toFixed(1) : '--';
  $('pm10').textContent = cur?.pm10 != null ? cur.pm10.toFixed(1) : '--';
}

function renderSun(rise, set, now) {
  $('sunrise').textContent = hhmm(rise);
  $('sunset').textContent = hhmm(set);
  const toMin = (iso) => +iso.slice(11, 13) * 60 + +iso.slice(14, 16);
  const pct = (toMin(now) - toMin(rise)) / (toMin(set) - toMin(rise));
  $('sunDot').style.left = `${Math.max(0, Math.min(1, pct)) * 100}%`;
  $('sunDot').style.opacity = pct < 0 || pct > 1 ? 0.35 : 1;
}

function renderHourly(h, start) {
  const N = 24;
  const slice = (arr) => arr.slice(start, start + N);
  const temps = slice(h.temperature_2m);
  const codes = slice(h.weather_code);
  const days = slice(h.is_day);
  const probs = slice(h.precipitation_probability);
  const times = slice(h.time);

  const step = 64, padX = 32, W = padX * 2 + step * (temps.length - 1), H = 200;
  const top = 40, bottom = 110;
  const min = Math.min(...temps), max = Math.max(...temps);
  const y = (t) => (max === min ? (top + bottom) / 2 : bottom - ((t - min) / (max - min)) * (bottom - top));
  const pts = temps.map((t, i) => [padX + i * step, y(t)]);

  // 平滑曲線（Catmull-Rom → Bézier）
  let line = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    line += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  const area = `${line} L${pts.at(-1)[0]},${bottom + 14} L${pts[0][0]},${bottom + 14} Z`;

  const cols = pts.map(([x, py], i) => `
    ${probs[i] > 0 ? `<rect x="${x - 10}" y="${bottom + 14 - probs[i] * 0.12}" width="20" height="${probs[i] * 0.12}" rx="3" fill="rgba(125,211,252,.35)"/>` : ''}
    <circle cx="${x}" cy="${py}" r="${i === 0 ? 5 : 3.5}" fill="#fff" stroke="var(--accent)" stroke-width="2"/>
    <text x="${x}" y="${py - 12}" text-anchor="middle" class="t-label">${round(temps[i])}°</text>
    <text x="${x}" y="${bottom + 44}" text-anchor="middle" font-size="22">${icon(codes[i], days[i])}</text>
    <text x="${x}" y="${bottom + 66}" text-anchor="middle" class="p-label">${probs[i] != null ? probs[i] + '%' : ''}</text>
    <text x="${x}" y="${bottom + 84}" text-anchor="middle" class="h-label">${i === 0 ? '現在' : hhmm(times[i])}</text>`).join('');

  $('hourlyChart').innerHTML = `
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <defs>
        <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity=".45"/>
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="${area}" fill="url(#areaGrad)"/>
      <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round"/>
      ${cols}
    </svg>`;
}

function renderDaily(d) {
  const lo = Math.min(...d.temperature_2m_min), hi = Math.max(...d.temperature_2m_max);
  const span = hi - lo || 1;
  $('dailyList').innerHTML = d.time.map((t, i) => {
    const date = new Date(t + 'T00:00:00');
    const left = ((d.temperature_2m_min[i] - lo) / span) * 100;
    const width = ((d.temperature_2m_max[i] - d.temperature_2m_min[i]) / span) * 100;
    return `
      <li class="${i === 0 ? 'today' : ''}">
        <span class="d-day">${i === 0 ? '今天' : '週' + WEEK[date.getDay()]}</span>
        <span class="d-date">${date.getMonth() + 1}/${date.getDate()}</span>
        <span class="d-icon">${icon(d.weather_code[i])}</span>
        <span class="d-desc">${wmo(d.weather_code[i])[0]}</span>
        <span class="d-temps"><b>${round(d.temperature_2m_max[i])}°</b><span class="lo">${round(d.temperature_2m_min[i])}°</span></span>
        <div class="d-bar"><span style="left:${left}%;width:${Math.max(width, 4)}%"></span></div>
        <span class="d-rain">☂️ ${round(d.precipitation_probability_max[i])}%</span>
      </li>`;
  }).join('');
}

function renderChips() {
  $('quickCities').innerHTML = QUICK_CITIES.map((c, i) =>
    `<button class="chip ${c.name === state.place.name ? 'active' : ''}" data-i="${i}">${esc(c.name)}</button>`
  ).join('');
}

/* ---------------- 搜尋 / 自動完成 ---------------- */
let searchTimer = null;
let results = [];
let activeIdx = -1;

// Open-Meteo 地理編碼（英文地名很準，中文地名收錄較少）
async function searchOpenMeteo(q, language) {
  const data = await getJSON(API.geocode, { name: q, count: 8, language, format: 'json' });
  return (data.results || []).map((r) => ({
    name: r.name, admin1: r.admin1, country: r.country, latitude: r.latitude, longitude: r.longitude,
  }));
}

// OpenStreetMap Nominatim（中文地名支援較好，作為補充）
async function searchNominatim(q) {
  const data = await getJSON(API.nominatim, {
    q, format: 'jsonv2', limit: 8, addressdetails: 1, 'accept-language': 'zh-TW',
  });
  return data.map((r) => {
    const a = r.address || {};
    return {
      name: r.name || r.display_name.split(',')[0],
      admin1: a.city || a.county || a.state || '',
      country: a.country || '',
      latitude: +r.lat,
      longitude: +r.lon,
    };
  });
}

async function searchPlaces(q) {
  const hasCJK = /[぀-ヿ㐀-鿿가-힯]/.test(q);
  const tasks = hasCJK
    ? [searchOpenMeteo(q, 'zh'), searchNominatim(q)]
    : [searchOpenMeteo(q, 'zh')];
  let list = (await Promise.all(tasks.map((t) => t.catch(() => [])))).flat();
  if (!list.length && !hasCJK) list = await searchNominatim(q).catch(() => []);

  // 去除重複（名稱相同且座標相近）
  const seen = [];
  return list.filter((p) => {
    const dup = seen.some((s) => s.name === p.name && Math.abs(s.latitude - p.latitude) < 0.1 && Math.abs(s.longitude - p.longitude) < 0.1);
    if (!dup) seen.push(p);
    return !dup;
  }).slice(0, 8);
}

function renderSuggestions() {
  const ul = $('suggestions');
  if (!results.length) {
    ul.innerHTML = `<li><span class="muted">找不到符合的地區，試試其他寫法或英文名稱（例如 Hualien）</span></li>`;
    ul.hidden = false;
    return;
  }
  ul.innerHTML = results.map((r, i) => `
    <li data-i="${i}" class="${i === activeIdx ? 'active' : ''}">
      <span>${esc(r.name)}</span>
      <small>${esc([r.admin1, r.country].filter(Boolean).join('，'))}</small>
    </li>`).join('');
  ul.hidden = false;
}

function hideSuggestions() {
  $('suggestions').hidden = true;
  activeIdx = -1;
}

function choose(r) {
  if (!r) return;
  hideSuggestions();
  $('searchInput').value = '';
  $('searchInput').blur();
  selectPlace({ name: r.name, admin1: r.admin1, country: r.country, latitude: r.latitude, longitude: r.longitude });
}

function bindSearch() {
  const input = $('searchInput');
  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = input.value.trim();
    if (q.length < 1) return hideSuggestions();
    searchTimer = setTimeout(async () => {
      try {
        results = await searchPlaces(q);
        activeIdx = results.length ? 0 : -1;
        if (input.value.trim() === q) renderSuggestions();
      } catch {
        showStatus('⚠️ 地區搜尋失敗，請稍後再試。');
      }
    }, 450);
  });

  input.addEventListener('keydown', (e) => {
    if ($('suggestions').hidden) return;
    if (e.key === 'ArrowDown') { activeIdx = Math.min(activeIdx + 1, results.length - 1); renderSuggestions(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { activeIdx = Math.max(activeIdx - 1, 0); renderSuggestions(); e.preventDefault(); }
    else if (e.key === 'Enter') { choose(results[activeIdx]); e.preventDefault(); }
    else if (e.key === 'Escape') hideSuggestions();
  });

  $('suggestions').addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) choose(results[+li.dataset.i]);
  });
  input.addEventListener('blur', () => setTimeout(hideSuggestions, 150));
}

/* ---------------- 定位 ---------------- */
function useGeolocation() {
  if (!navigator.geolocation) return showStatus('⚠️ 此瀏覽器不支援定位功能。');
  const btn = $('geoBtn');
  btn.classList.add('spin');
  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    let name = '目前位置', admin1 = '', country = '';
    try {
      const r = await getJSON(API.reverse, { latitude: coords.latitude, longitude: coords.longitude, localityLanguage: 'zh' });
      name = r.city || r.locality || name;
      admin1 = r.principalSubdivision || '';
      country = r.countryName || '';
    } catch { /* 反查地名失敗就用預設名稱 */ }
    btn.classList.remove('spin');
    selectPlace({ name, admin1, country, latitude: coords.latitude, longitude: coords.longitude });
  }, (err) => {
    btn.classList.remove('spin');
    showStatus(`⚠️ 無法取得目前位置（${err.message}）。`);
  }, { timeout: 10000 });
}

/* ---------------- 初始化 ---------------- */
function init() {
  loadStore();
  renderChips();
  bindSearch();

  $('quickCities').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (b) selectPlace(QUICK_CITIES[+b.dataset.i]);
  });
  $('refreshBtn').addEventListener('click', refresh);
  $('geoBtn').addEventListener('click', useGeolocation);

  document.querySelectorAll('.unit-toggle button').forEach((b) => {
    b.classList.toggle('active', b.dataset.unit === state.unit);
    b.addEventListener('click', () => {
      state.unit = b.dataset.unit;
      document.querySelectorAll('.unit-toggle button').forEach((x) => x.classList.toggle('active', x === b));
      saveStore();
      refresh();
    });
  });

  // 分頁切回來時，若資料超過 10 分鐘就更新
  let lastVisible = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastVisible > REFRESH_MS) refresh();
    lastVisible = Date.now();
  });

  refresh();
  startAutoRefresh();
}

init();
