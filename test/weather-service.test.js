import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

import {
  clearWeatherCache,
  geocodeCity,
  getWeather,
} from '../src/weather-service.js';
import {
  jsonResponse,
  makeFetch,
  makeGeocodePayload,
  makeWeather,
} from '../test-support/weather-fixtures.js';

beforeEach(() => {
  clearWeatherCache();
});

test('retries geocoding without an administrative suffix', async () => {
  const requestedNames = [];
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    const name = url.searchParams.get('name');
    requestedNames.push(name);
    if (name === '南京市') return jsonResponse({ results: [] });
    return jsonResponse(makeGeocodePayload());
  };

  const location = await geocodeCity('南京市', { fetchImpl });
  assert.deepEqual(requestedNames, ['南京市', '南京']);
  assert.equal(location.name, '南京');
  assert.equal(location.admin1, '江苏');
  assert.equal(location.timezone, 'Asia/Shanghai');
});

test('caches geocoding results', async () => {
  const { place } = makeWeather();
  const fetchImpl = async () => jsonResponse(makeGeocodePayload());

  const first = await geocodeCity('南京', { fetchImpl });
  const second = await geocodeCity('南京', {
    fetchImpl: async () => {
      throw new Error('cache miss');
    },
  });

  assert.equal(first.name, place.name);
  assert.equal(second.name, '南京');
});

test('rejects invalid city queries and invalid coordinates', async () => {
  await assert.rejects(geocodeCity('南'), /2–80/);
  await assert.rejects(getWeather({ latitude: 999, longitude: 0 }), /坐标无效/);
});

test('normalizes forecast data and keeps air quality optional', async () => {
  const { place } = makeWeather();
  const weather = await getWeather(place, { fetchImpl: makeFetch({ airFails: true }) });

  assert.equal(weather.current.temperature, 16.9);
  assert.equal(weather.current.description, '晴');
  assert.equal(weather.current.icon, '🌙');
  assert.equal(weather.current.high, undefined);
  assert.equal(weather.daily.length, 7);
  assert.ok(weather.hourly.length > 0);
  assert.equal(weather.hourly[0].isDay, false);
  assert.equal(weather.hourly[0].icon, '🌙');
  assert.ok(weather.hourly.some((hour) => hour.isDay));
  assert.equal(weather.airQuality, null);
  assert.ok(weather.warnings.some((warning) => warning.code === 'AIR_QUALITY_UNAVAILABLE'));
});

test('caches forecast and air-quality responses', async () => {
  const { place } = makeWeather();
  let calls = 0;
  const fetchImpl = makeFetch({
    onRequest: () => {
      calls += 1;
    },
  });

  const first = await getWeather(place, { fetchImpl });
  const afterFirst = calls;
  const second = await getWeather(place, { fetchImpl });

  assert.equal(first.current.temperature, second.current.temperature);
  assert.ok(first.airQuality);
  assert.equal(calls, afterFirst);
});
