import { describeWeather } from '../src/weather-codes.js';

const DATES = [
  '2026-12-01',
  '2026-12-02',
  '2026-12-03',
  '2026-12-04',
  '2026-12-05',
  '2026-12-06',
  '2026-12-07',
];

const WEATHER_CODES = [0, 3, 61, 2, 0, 71, 95];
const MAX_TEMPERATURES = [21.5, 19.6, 15.2, 18.0, 20.1, 12.4, 14.8];
const MIN_TEMPERATURES = [9.2, 9.8, 7.1, 6.8, 8.4, 2.1, 4.0];
const RAIN_PROBABILITIES = [0, 9, 80, 20, 5, 65, 90];

export const FIXED_NOW = new Date('2026-12-01T09:00:00.000Z');

function hourlyTime(date, hour) {
  return `${date}T${String(hour).padStart(2, '0')}:00`;
}

function buildHourly() {
  const rows = [];
  for (let dayIndex = 0; dayIndex < DATES.length; dayIndex += 1) {
    const date = DATES[dayIndex];
    const min = MIN_TEMPERATURES[dayIndex];
    const max = MAX_TEMPERATURES[dayIndex];
    for (let hour = 0; hour < 24; hour += 1) {
      const curve = (1 - Math.cos((hour / 24) * Math.PI * 2)) / 2;
      const temperature = Number((min + (max - min) * curve).toFixed(1));
      const weather = describeWeather(WEATHER_CODES[dayIndex], true);
      rows.push({
        time: hourlyTime(date, hour),
        temperature,
        apparentTemperature: Number((temperature - 0.4).toFixed(1)),
        humidity: 73,
        precipitationProbability: RAIN_PROBABILITIES[dayIndex],
        precipitation: dayIndex === 2 ? 2.4 : 0,
        weatherCode: WEATHER_CODES[dayIndex],
        description: weather.label,
        icon: weather.icon,
        isDay: hour >= 7 && hour < 17 ? 1 : 0,
        cloudCover: dayIndex === 1 ? 78 : 15,
        visibilityKm: 15,
        windSpeed: 2.1,
        windGust: 3.7,
        windDirection: 72,
        uvIndex: Number((1.2 + hour * 0.08).toFixed(1)),
      });
    }
  }
  return rows;
}

export function makeDaily() {
  return DATES.map((date, index) => {
    const weather = describeWeather(WEATHER_CODES[index], true);
    return {
      date,
      weatherCode: WEATHER_CODES[index],
      description: weather.label,
      icon: weather.icon,
      temperatureMax: MAX_TEMPERATURES[index],
      temperatureMin: MIN_TEMPERATURES[index],
      apparentTemperatureMax: Number((MAX_TEMPERATURES[index] - 0.4).toFixed(1)),
      apparentTemperatureMin: Number((MIN_TEMPERATURES[index] - 0.4).toFixed(1)),
      sunrise: `${date}T06:47`,
      sunset: `${date}T17:00`,
      uvIndexMax: 2.7,
      precipitationSum: index === 2 ? 2.4 : 0,
      precipitationProbabilityMax: RAIN_PROBABILITIES[index],
      windSpeedMax: 3.2,
      windGustMax: 5.4,
      windDirectionDominant: 72,
    };
  });
}

export function makeWeather() {
  const daily = makeDaily();
  const hourly = buildHourly().filter((hour) => hour.time >= '2026-12-01T17:00').slice(0, 72);
  return {
    source: 'Open-Meteo',
    fetchedAt: '2026-12-01T09:00:00.000Z',
    place: {
      id: 1799962,
      name: '南京',
      admin1: '江苏',
      admin2: '南京',
      country: '中国',
      countryCode: 'CN',
      latitude: 32.06167,
      longitude: 118.77778,
      timezone: 'Asia/Shanghai',
      population: 9314685,
    },
    timezone: 'Asia/Shanghai',
    current: {
      time: '2026-12-01T17:00',
      temperature: 16.9,
      apparentTemperature: 16.5,
      humidity: 73,
      weatherCode: 0,
      description: '晴',
      icon: '🌙',
      isDay: false,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 15,
      pressure: 1022.9,
      windSpeed: 2.1,
      windGust: 3.7,
      windDirection: 72,
      windDirectionText: '东风',
      uvIndex: 1.2,
      visibilityKm: 15,
    },
    hourly,
    daily,
    airQuality: {
      time: '2026-12-01T17:00',
      europeanAqi: 82,
      usAqi: 168,
      europeanCategory: '中等',
      usCategory: '中度污染',
      pm10: 91,
      pm2_5: 88.9,
      carbonMonoxide: 450,
      nitrogenDioxide: 31,
      sulphurDioxide: 8,
      ozone: 21,
    },
    warnings: [],
  };
}

export function makeGeocodePayload() {
  return {
    results: [
      {
        id: 1799962,
        name: '南京',
        latitude: 32.06167,
        longitude: 118.77778,
        country: '中国',
        country_code: 'CN',
        admin1: '江苏',
        admin2: '南京',
        timezone: 'Asia/Shanghai',
        population: 9314685,
        feature_code: 'PPLA',
      },
      {
        id: 1799963,
        name: '南京',
        latitude: 25.1,
        longitude: 100.2,
        country: '中国',
        country_code: 'CN',
        admin1: '云南',
        timezone: 'Asia/Shanghai',
        population: 1200,
        feature_code: 'PPL',
      },
    ],
  };
}

export function makeForecastPayload() {
  const hourly = buildHourly();
  return {
    latitude: 32.06167,
    longitude: 118.77778,
    timezone: 'Asia/Shanghai',
    current: {
      time: '2026-12-01T17:00',
      temperature_2m: 16.9,
      relative_humidity_2m: 73,
      apparent_temperature: 16.5,
      is_day: 0,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      weather_code: 0,
      cloud_cover: 15,
      pressure_msl: 1022.9,
      surface_pressure: 1015.4,
      wind_speed_10m: 2.1,
      wind_direction_10m: 72,
      wind_gusts_10m: 3.7,
    },
    hourly: {
      time: hourly.map((hour) => hour.time),
      temperature_2m: hourly.map((hour) => hour.temperature),
      relative_humidity_2m: hourly.map((hour) => hour.humidity),
      apparent_temperature: hourly.map((hour) => hour.apparentTemperature),
      precipitation_probability: hourly.map((hour) => hour.precipitationProbability),
      precipitation: hourly.map((hour) => hour.precipitation),
      weather_code: hourly.map((hour) => hour.weatherCode),
      is_day: hourly.map((hour) => hour.isDay),
      cloud_cover: hourly.map((hour) => hour.cloudCover),
      visibility: hourly.map((hour) => hour.visibilityKm * 1000),
      wind_speed_10m: hourly.map((hour) => hour.windSpeed),
      wind_gusts_10m: hourly.map((hour) => hour.windGust),
      wind_direction_10m: hourly.map((hour) => hour.windDirection),
      uv_index: hourly.map((hour) => hour.uvIndex),
    },
    daily: {
      time: DATES,
      weather_code: WEATHER_CODES,
      temperature_2m_max: MAX_TEMPERATURES,
      temperature_2m_min: MIN_TEMPERATURES,
      apparent_temperature_max: MAX_TEMPERATURES.map((value) => value - 0.4),
      apparent_temperature_min: MIN_TEMPERATURES.map((value) => value - 0.4),
      sunrise: DATES.map((date) => `${date}T06:47`),
      sunset: DATES.map((date) => `${date}T17:00`),
      uv_index_max: DATES.map(() => 2.7),
      precipitation_sum: DATES.map((_, index) => (index === 2 ? 2.4 : 0)),
      precipitation_probability_max: RAIN_PROBABILITIES,
      wind_speed_10m_max: DATES.map(() => 3.2),
      wind_gusts_10m_max: DATES.map(() => 5.4),
      wind_direction_10m_dominant: DATES.map(() => 72),
    },
  };
}

export function makeAirQualityPayload() {
  return {
    latitude: 32.06167,
    longitude: 118.77778,
    timezone: 'Asia/Shanghai',
    current: {
      time: '2026-12-01T17:00',
      european_aqi: 82,
      us_aqi: 168,
      pm10: 91,
      pm2_5: 88.9,
      carbon_monoxide: 450,
      nitrogen_dioxide: 31,
      sulphur_dioxide: 8,
      ozone: 21,
    },
  };
}

export function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(data);
    },
  };
}

/**
 * Routes Open-Meteo requests to fixtures. Pass `airFails` to simulate
 * a degraded air-quality service.
 */
export function makeFetch({ airFails = false, onRequest } = {}) {
  return async (input) => {
    const url = new URL(String(input));
    onRequest?.(url);
    if (url.hostname === 'geocoding-api.open-meteo.com') {
      return jsonResponse(makeGeocodePayload());
    }
    if (url.hostname === 'api.open-meteo.com') {
      return jsonResponse(makeForecastPayload());
    }
    if (url.hostname === 'air-quality-api.open-meteo.com') {
      if (airFails) {
        return {
          ok: false,
          status: 503,
          async text() {
            return 'air quality unavailable';
          },
        };
      }
      return jsonResponse(makeAirQualityPayload());
    }
    throw new Error(`Unexpected URL: ${url.href}`);
  };
}
