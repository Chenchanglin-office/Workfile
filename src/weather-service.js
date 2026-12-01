import { LocationNotFoundError, ValidationError, WeatherUpstreamError } from './errors.js';
import {
  describeWeather,
  europeanAqiCategory,
  round,
  usAqiCategory,
  windDirectionText,
} from './weather-codes.js';

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const AIR_QUALITY_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const USER_AGENT = 'WeatherChat/1.0 (local weather chat app; https://open-meteo.com/)';

const CACHE_TTL = {
  geocode: 24 * 60 * 60 * 1_000,
  forecast: 5 * 60 * 1_000,
  air: 15 * 60 * 1_000,
};

const caches = {
  geocode: new Map(),
  forecast: new Map(),
  air: new Map(),
};

const CURRENT_FIELDS = [
  'temperature_2m',
  'relative_humidity_2m',
  'apparent_temperature',
  'is_day',
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'weather_code',
  'cloud_cover',
  'pressure_msl',
  'surface_pressure',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
].join(',');

const HOURLY_FIELDS = [
  'temperature_2m',
  'apparent_temperature',
  'relative_humidity_2m',
  'precipitation_probability',
  'precipitation',
  'weather_code',
  'is_day',
  'cloud_cover',
  'visibility',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'uv_index',
].join(',');

const DAILY_FIELDS = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'apparent_temperature_max',
  'apparent_temperature_min',
  'sunrise',
  'sunset',
  'uv_index_max',
  'precipitation_sum',
  'precipitation_probability_max',
  'wind_speed_10m_max',
  'wind_gusts_10m_max',
  'wind_direction_10m_dominant',
].join(',');

const AIR_FIELDS = [
  'european_aqi',
  'us_aqi',
  'pm10',
  'pm2_5',
  'carbon_monoxide',
  'nitrogen_dioxide',
  'sulphur_dioxide',
  'ozone',
].join(',');

function cacheGet(bucket, key) {
  const entry = caches[bucket].get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    caches[bucket].delete(key);
    return null;
  }
  // 刷新 LRU 顺序。
  caches[bucket].delete(key);
  caches[bucket].set(key, entry);
  return entry.value;
}

function cacheSet(bucket, key, value, ttl) {
  if (caches[bucket].size >= 300) {
    const oldestKey = caches[bucket].keys().next().value;
    caches[bucket].delete(oldestKey);
  }
  caches[bucket].set(key, { value, expiresAt: Date.now() + ttl });
}

export function clearWeatherCache() {
  for (const cache of Object.values(caches)) cache.clear();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const attempts = options.attempts ?? 2;
  const timeoutMs = options.timeoutMs ?? 12_000;
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          accept: 'application/json',
          'user-agent': USER_AGENT,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      const body = await response.text();
      let data;
      try {
        data = body ? JSON.parse(body) : {};
      } catch {
        throw new WeatherUpstreamError('天气服务返回了无法解析的数据，请稍后再试。', {
          code: 'UPSTREAM_INVALID_RESPONSE',
          cause: new Error(`Invalid JSON from ${url.hostname}`),
        });
      }

      if (!response.ok || data?.error) {
        const reason = typeof data?.reason === 'string' ? data.reason : `HTTP ${response.status}`;
        throw new WeatherUpstreamError(
          response.status === 429
            ? '天气服务请求过于频繁，请稍后再试。'
            : '天气服务暂时不可用，请稍后再试。',
          {
            code: response.status === 429 ? 'UPSTREAM_RATE_LIMITED' : 'UPSTREAM_HTTP_ERROR',
            status: response.status === 429 ? 503 : 502,
            retryable: response.status >= 500,
            cause: new Error(reason),
          },
        );
      }

      return data;
    } catch (error) {
      lastError = error;
      const normalized =
        error instanceof WeatherUpstreamError
          ? error
          : new WeatherUpstreamError('暂时连不上天气服务，请检查网络后再试。', {
              code: 'UPSTREAM_UNAVAILABLE',
              retryable: true,
              cause: error,
            });

      if (attempt >= attempts || normalized.code === 'UPSTREAM_RATE_LIMITED') {
        throw normalized;
      }

      await sleep(350 * attempt);
    }
  }

  throw lastError;
}

function normalizePlaceName(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/(?:特别行政区|自治区|自治州|地区|市|省)$/u, '');
}

function geocodingCandidates(query) {
  const cleaned = String(query ?? '').trim();
  const candidates = [cleaned];

  const withoutSuffix = cleaned.replace(/(?:特别行政区|自治区|自治州|地区|市|省)$/u, '');
  if (withoutSuffix && withoutSuffix !== cleaned) candidates.push(withoutSuffix);

  const withoutDistrict = cleaned.replace(/[区县旗]$/u, '');
  if (withoutDistrict && withoutDistrict !== cleaned && !candidates.includes(withoutDistrict)) {
    candidates.push(withoutDistrict);
  }

  return [...new Set(candidates)].filter((item) => item.length >= 2 && item.length <= 80);
}

function pickBestGeocodeResult(results, query) {
  const target = normalizePlaceName(query);
  const scored = results
    .filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude))
    .map((item) => {
      const name = normalizePlaceName(item.name);
      let score = 0;

      if (name === target) score += 100;
      else if (name.startsWith(target) || target.startsWith(name)) score += 25;

      if (/^PPLA|^PPLC|^PPLA2/u.test(item.feature_code ?? '')) score += 15;
      if (item.country_code === 'CN') score += 3;
      if (Number.isFinite(item.population) && item.population > 0) {
        score += Math.log10(item.population) * 2;
      }

      return { item, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored[0]?.item ?? null;
}

function toLocation(result) {
  const countryCode = result.country_code ?? '';
  return {
    id: result.id ?? null,
    name: result.name,
    admin1: result.admin1 ?? '',
    admin2: result.admin2 ?? '',
    country:
      result.country ||
      (countryCode === 'HK' ? '中国香港' : countryCode === 'MO' ? '中国澳门' : countryCode),
    countryCode,
    latitude: Number(result.latitude),
    longitude: Number(result.longitude),
    timezone: result.timezone ?? 'auto',
    population: result.population ?? null,
  };
}

async function searchLocation(query, options) {
  const cacheKey = `geo:${query.toLowerCase()}`;
  const cached = cacheGet('geocode', cacheKey);
  if (cached) return cached;

  const url = new URL(GEOCODING_URL);
  url.search = new URLSearchParams({
    name: query,
    count: '10',
    language: 'zh',
    format: 'json',
  }).toString();

  const data = await fetchJson(url, options);
  const results = Array.isArray(data.results) ? data.results : [];
  if (results.length === 0) return null;

  const best = pickBestGeocodeResult(results, query);
  if (!best) return null;

  const location = toLocation(best);
  cacheSet('geocode', cacheKey, location, CACHE_TTL.geocode);
  return location;
}

/**
 * 查询地点。先查原文，再去掉行政后缀重试。
 * @param {string} query
 * @param {{fetchImpl?: typeof fetch}} [options]
 */
export async function geocodeCity(query, options = {}) {
  const cleaned = String(query ?? '').trim();
  if (cleaned.length < 2 || cleaned.length > 80) {
    throw new ValidationError('请提供 2–80 个字符的城市名。', 'INVALID_CITY');
  }

  const candidates = geocodingCandidates(cleaned);
  for (const candidate of candidates) {
    const location = await searchLocation(candidate, options);
    if (location) return location;
  }

  throw new LocationNotFoundError(cleaned);
}

function buildForecastUrl(location) {
  const url = new URL(FORECAST_URL);
  url.search = new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    current: CURRENT_FIELDS,
    hourly: HOURLY_FIELDS,
    daily: DAILY_FIELDS,
    timezone: 'auto',
    forecast_days: '7',
    temperature_unit: 'celsius',
    wind_speed_unit: 'ms',
    precipitation_unit: 'mm',
  }).toString();
  return url;
}

function buildAirQualityUrl(location) {
  const url = new URL(AIR_QUALITY_URL);
  url.search = new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    current: AIR_FIELDS,
    timezone: 'auto',
  }).toString();
  return url;
}

function valueAt(object, key, index) {
  const value = object?.[key];
  return Array.isArray(value) ? value[index] : undefined;
}

function normalizeDaily(daily) {
  if (!Array.isArray(daily?.time)) {
    throw new WeatherUpstreamError('天气服务返回的预报数据不完整，请稍后再试。', {
      code: 'UPSTREAM_INVALID_RESPONSE',
      retryable: false,
    });
  }

  return daily.time.map((date, index) => {
    const weatherCode = valueAt(daily, 'weather_code', index);
    const description = describeWeather(weatherCode, true);
    return {
      date,
      weatherCode,
      description: description.label,
      icon: description.icon,
      temperatureMax: round(valueAt(daily, 'temperature_2m_max', index)),
      temperatureMin: round(valueAt(daily, 'temperature_2m_min', index)),
      apparentTemperatureMax: round(valueAt(daily, 'apparent_temperature_max', index)),
      apparentTemperatureMin: round(valueAt(daily, 'apparent_temperature_min', index)),
      sunrise: valueAt(daily, 'sunrise', index),
      sunset: valueAt(daily, 'sunset', index),
      uvIndexMax: round(valueAt(daily, 'uv_index_max', index)),
      precipitationSum: round(valueAt(daily, 'precipitation_sum', index)),
      precipitationProbabilityMax: round(
        valueAt(daily, 'precipitation_probability_max', index),
        0,
      ),
      windSpeedMax: round(valueAt(daily, 'wind_speed_10m_max', index)),
      windGustMax: round(valueAt(daily, 'wind_gusts_10m_max', index)),
      windDirectionDominant: round(valueAt(daily, 'wind_direction_10m_dominant', index), 0),
    };
  });
}

function findCurrentHourIndex(hourlyTimes, currentTime) {
  if (!Array.isArray(hourlyTimes) || !currentTime) return 0;
  let index = 0;
  for (let i = 0; i < hourlyTimes.length; i += 1) {
    if (hourlyTimes[i] <= currentTime) index = i;
    else break;
  }
  return index;
}

function normalizeHourly(hourly, startIndex, currentIsDay) {
  if (!Array.isArray(hourly?.time)) return [];

  return hourly.time.map((time, index) => {
    const weatherCode = valueAt(hourly, 'weather_code', index);
    const isDayValue = valueAt(hourly, 'is_day', index);
    const isDay =
      index === startIndex && typeof currentIsDay === 'boolean'
        ? currentIsDay
        : isDayValue === undefined
          ? true
          : Boolean(Number(isDayValue));
    const description = describeWeather(weatherCode, isDay);
    return {
      time,
      temperature: round(valueAt(hourly, 'temperature_2m', index)),
      apparentTemperature: round(valueAt(hourly, 'apparent_temperature', index)),
      humidity: round(valueAt(hourly, 'relative_humidity_2m', index), 0),
      precipitationProbability: round(valueAt(hourly, 'precipitation_probability', index), 0),
      precipitation: round(valueAt(hourly, 'precipitation', index)),
      weatherCode,
      description: description.label,
      icon: description.icon,
      isDay,
      cloudCover: round(valueAt(hourly, 'cloud_cover', index), 0),
      visibilityKm: round(Number(valueAt(hourly, 'visibility', index)) / 1_000, 1),
      windSpeed: round(valueAt(hourly, 'wind_speed_10m', index)),
      windGust: round(valueAt(hourly, 'wind_gusts_10m', index)),
      windDirection: round(valueAt(hourly, 'wind_direction_10m', index), 0),
      uvIndex: round(valueAt(hourly, 'uv_index', index)),
    };
  }).slice(startIndex, startIndex + 72);
}

function normalizeWeather(payload, location) {
  if (!payload?.current || !Array.isArray(payload?.daily?.time)) {
    throw new WeatherUpstreamError('天气服务返回的实况数据不完整，请稍后再试。', {
      code: 'UPSTREAM_INVALID_RESPONSE',
      retryable: false,
    });
  }

  const hourlyTimes = payload.hourly?.time ?? [];
  const currentHourIndex = findCurrentHourIndex(hourlyTimes, payload.current.time);
  const currentUv = valueAt(payload.hourly, 'uv_index', currentHourIndex);
  const currentVisibility = valueAt(payload.hourly, 'visibility', currentHourIndex);
  const currentCode = Number(payload.current.weather_code);
  const isDay = Boolean(Number(payload.current.is_day));
  const description = describeWeather(currentCode, isDay);
  const daily = normalizeDaily(payload.daily);
  const windDirection = round(payload.current.wind_direction_10m, 0);

  return {
    source: 'Open-Meteo',
    fetchedAt: new Date().toISOString(),
    place: {
      ...location,
      timezone: payload.timezone ?? location.timezone ?? 'auto',
    },
    timezone: payload.timezone ?? location.timezone ?? 'auto',
    current: {
      time: payload.current.time,
      temperature: round(payload.current.temperature_2m),
      apparentTemperature: round(payload.current.apparent_temperature),
      humidity: round(payload.current.relative_humidity_2m, 0),
      weatherCode: currentCode,
      description: description.label,
      icon: description.icon,
      isDay,
      precipitation: round(payload.current.precipitation),
      rain: round(payload.current.rain),
      showers: round(payload.current.showers),
      snowfall: round(payload.current.snowfall),
      cloudCover: round(payload.current.cloud_cover, 0),
      pressure: round(payload.current.pressure_msl),
      windSpeed: round(payload.current.wind_speed_10m),
      windGust: round(payload.current.wind_gusts_10m),
      windDirection,
      windDirectionText: windDirectionText(windDirection),
      uvIndex: round(currentUv),
      visibilityKm: Number.isFinite(Number(currentVisibility))
        ? round(Number(currentVisibility) / 1_000, 1)
        : null,
    },
    hourly: normalizeHourly(payload.hourly, currentHourIndex, isDay),
    daily,
    airQuality: null,
    warnings: [],
  };
}

function normalizeAirQuality(payload) {
  const current = payload?.current;
  if (!current) return null;

  const europeanAqi = round(current.european_aqi, 0);
  const usAqi = round(current.us_aqi, 0);
  return {
    time: current.time,
    europeanAqi,
    usAqi,
    europeanCategory: europeanAqiCategory(europeanAqi),
    usCategory: usAqiCategory(usAqi),
    pm10: round(current.pm10),
    pm2_5: round(current.pm2_5),
    carbonMonoxide: round(current.carbon_monoxide),
    nitrogenDioxide: round(current.nitrogen_dioxide),
    sulphurDioxide: round(current.sulphur_dioxide),
    ozone: round(current.ozone),
  };
}

function validateLocation(location) {
  if (
    !location ||
    typeof location !== 'object' ||
    !Number.isFinite(Number(location.latitude)) ||
    !Number.isFinite(Number(location.longitude)) ||
    Math.abs(Number(location.latitude)) > 90 ||
    Math.abs(Number(location.longitude)) > 180
  ) {
    throw new ValidationError('地点坐标无效，请重新指定城市。', 'INVALID_LOCATION');
  }
}

/**
 * 获取实况、逐小时、7 天预报和空气质量。空气质量失败不影响主预报。
 * @param {object} location
 * @param {{fetchImpl?: typeof fetch}} [options]
 */
export async function getWeather(location, options = {}) {
  validateLocation(location);
  const latitude = Number(location.latitude).toFixed(4);
  const longitude = Number(location.longitude).toFixed(4);
  const forecastKey = `forecast:${latitude}:${longitude}`;
  const airKey = `air:${latitude}:${longitude}`;

  const cachedForecast = cacheGet('forecast', forecastKey);
  const cachedAir = cacheGet('air', airKey);

  const forecastPromise = cachedForecast
    ? Promise.resolve(cachedForecast)
    : fetchJson(buildForecastUrl(location), options);
  const airPromise = cachedAir
    ? Promise.resolve(cachedAir)
    : fetchJson(buildAirQualityUrl(location), options).catch((error) => ({
        __error: error,
      }));

  const [forecastResult, airResult] = await Promise.allSettled([forecastPromise, airPromise]);

  if (forecastResult.status === 'rejected') {
    throw forecastResult.reason;
  }

  const weather = normalizeWeather(forecastResult.value, location);

  if (!cachedForecast) {
    cacheSet('forecast', forecastKey, forecastResult.value, CACHE_TTL.forecast);
  }

  if (airResult.status === 'fulfilled') {
    if (airResult.value?.__error) {
      weather.warnings.push({
        code: 'AIR_QUALITY_UNAVAILABLE',
        message: '空气质量数据暂时不可用。',
        cause: airResult.value.__error,
      });
    } else {
      weather.airQuality = normalizeAirQuality(airResult.value);
      if (!weather.airQuality) {
        weather.warnings.push({
          code: 'AIR_QUALITY_UNAVAILABLE',
          message: '空气质量数据暂时不可用。',
        });
      } else if (!cachedAir) {
        cacheSet('air', airKey, airResult.value, CACHE_TTL.air);
      }
    }
  } else {
    weather.warnings.push({
      code: 'AIR_QUALITY_UNAVAILABLE',
      message: '空气质量数据暂时不可用。',
      cause: airResult.reason,
    });
  }

  return weather;
}
