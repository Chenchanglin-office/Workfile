import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

import { clearWeatherCache } from '../src/weather-service.js';
import { analyzeMessage } from '../src/intent.js';
import { composeReply, createChatReply } from '../src/reply.js';
import { FIXED_NOW, makeFetch, makeWeather } from '../test-support/weather-fixtures.js';

beforeEach(() => {
  clearWeatherCache();
});

test('composes a current-conditions reply and card', () => {
  const result = composeReply({
    analysis: analyzeMessage('南京市现在多少度？'),
    weather: makeWeather(),
    requestedCity: '南京市',
    now: FIXED_NOW,
  });

  assert.match(result.reply, /16\.9℃/);
  assert.match(result.reply, /16\.5℃/);
  assert.equal(result.card.mode, 'current');
  assert.equal(result.card.place.name, '南京市');
  assert.equal(result.card.current.high, 21.5);
  assert.equal(result.card.current.low, 9.2);
  assert.equal(result.card.air.standard, 'US AQI');
  assert.equal(result.card.air.aqi, 168);
  assert.equal(result.card.hourly.length, 12);
});

test('composes a seven-day reply', () => {
  const result = composeReply({
    analysis: analyzeMessage('南京未来一周天气'),
    weather: makeWeather(),
    requestedCity: '南京',
    now: FIXED_NOW,
  });

  assert.match(result.reply, /未来 7 天/);
  assert.equal(result.card.mode, 'week');
  assert.equal(result.card.week.length, 7);
  assert.equal(result.card.source.license, 'CC BY 4.0');
});

test('composes tomorrow rain, air quality and period advice replies', () => {
  const weather = makeWeather();

  const rain = composeReply({
    analysis: analyzeMessage('南京明天会下雨吗？'),
    weather,
    requestedCity: '南京',
    now: FIXED_NOW,
  });
  assert.equal(rain.card.mode, 'day');
  assert.equal(rain.card.day.date, '2026-12-02');
  assert.match(rain.reply, /降雨概率 9%/);

  const air = composeReply({
    analysis: analyzeMessage('南京空气质量怎么样？'),
    weather,
    requestedCity: '南京',
    now: FIXED_NOW,
  });
  assert.equal(air.card.mode, 'current');
  assert.match(air.reply, /168/);
  assert.match(air.reply, /PM2\.5 88\.9/);

  const advice = composeReply({
    analysis: analyzeMessage('南京明天下午适合跑步吗？'),
    weather,
    requestedCity: '南京',
    now: FIXED_NOW,
  });
  assert.equal(advice.card.mode, 'day');
  assert.equal(advice.card.period.label, '下午');
  assert.ok(advice.card.hourly.length > 0);
});

test('rejects impossible dates without inventing data', () => {
  const result = composeReply({
    analysis: analyzeMessage('南京2月30日天气'),
    weather: makeWeather(),
    requestedCity: '南京',
    now: FIXED_NOW,
  });

  assert.equal(result.card, null);
  assert.match(result.reply, /没看懂/);
});

test('handles greetings, missing cities and historical requests without network calls', async () => {
  const forbiddenFetch = async () => {
    throw new Error('fetch should not be called');
  };

  const greeting = await createChatReply('你好', { fetchImpl: forbiddenFetch });
  assert.equal(greeting.card, null);
  assert.match(greeting.reply, /Weather Chat/);

  const missingCity = await createChatReply('明天天气怎么样？', { fetchImpl: forbiddenFetch });
  assert.equal(missingCity.card, null);
  assert.equal(missingCity.meta.needsCity, true);

  const historical = await createChatReply('南京昨天天气', { fetchImpl: forbiddenFetch });
  assert.equal(historical.card, null);
  assert.match(historical.reply, /历史天气/);
});

test('uses the remembered city for a follow-up question', async () => {
  const result = await createChatReply('明天呢', {
    city: '南京',
    now: FIXED_NOW,
    fetchImpl: makeFetch(),
  });

  assert.equal(result.card.mode, 'day');
  assert.equal(result.card.day.date, '2026-12-02');
  assert.equal(result.meta.intent, 'weather');
  assert.equal(result.meta.targetDate, '2026-12-02');
});

test('returns the full weather result through the chat pipeline', async () => {
  const result = await createChatReply('南京市现在多少度？', {
    now: FIXED_NOW,
    fetchImpl: makeFetch(),
  });

  assert.equal(result.card.mode, 'current');
  assert.equal(result.city, '南京');
  assert.equal(result.meta.source, 'Open-Meteo');
  assert.equal(result.meta.city, '南京');
  assert.match(result.reply, /南京市/);
});

test('degrades gracefully when air quality is unavailable', async () => {
  const result = await createChatReply('南京天气', {
    now: FIXED_NOW,
    fetchImpl: makeFetch({ airFails: true }),
  });

  assert.equal(result.card.air, null);
  assert.ok(result.card.warnings.some((warning) => warning.code === 'AIR_QUALITY_UNAVAILABLE'));
  assert.match(result.reply, /16\.9℃/);
});

test('validates empty and oversized messages', async () => {
  await assert.rejects(createChatReply('   '), /请输入/);
  await assert.rejects(createChatReply('啊'.repeat(501)), /消息太长/);
});
