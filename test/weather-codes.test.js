import assert from 'node:assert/strict';
import test from 'node:test';

import {
  aqiTone,
  dayLength,
  describeWeather,
  europeanAqiCategory,
  formatClock,
  formatDateLabel,
  formatNumber,
  formatTemperature,
  round,
  usAqiCategory,
  uvCategory,
  weatherTheme,
  windDirectionText,
} from '../src/weather-codes.js';

test('describes WMO weather codes with day and night icons', () => {
  assert.deepEqual(describeWeather(0, true), { label: '晴', icon: '☀️' });
  assert.deepEqual(describeWeather(0, false), { label: '晴', icon: '🌙' });
  assert.equal(describeWeather(61).label, '小雨');
  assert.equal(describeWeather(999).label, '未知天气');
  assert.equal(weatherTheme(0, true), 'clear');
  assert.equal(weatherTheme(0, false), 'night');
  assert.equal(weatherTheme(61), 'rain');
  assert.equal(weatherTheme(71), 'snow');
  assert.equal(weatherTheme(95), 'storm');
});

test('turns wind degrees into Chinese directions', () => {
  assert.equal(windDirectionText(0), '北风');
  assert.equal(windDirectionText(45), '东北风');
  assert.equal(windDirectionText(90), '东风');
  assert.equal(windDirectionText(359), '北风');
  assert.equal(windDirectionText(null), '风向未知');
});

test('categorizes AQI and UV values', () => {
  assert.equal(europeanAqiCategory(15), '优');
  assert.equal(europeanAqiCategory(82), '很差');
  assert.equal(usAqiCategory(168), '中度污染');
  assert.equal(usAqiCategory(320), '严重污染');
  assert.equal(aqiTone(30), 'good');
  assert.equal(aqiTone(168), 'bad');
  assert.equal(uvCategory(2.7), '低');
  assert.equal(uvCategory(7), '高');
});

test('formats numbers without turning null into zero', () => {
  assert.equal(round(null), null);
  assert.equal(round(undefined), null);
  assert.equal(round(''), null);
  assert.equal(round(''), null);
  assert.equal(round('16.94'), 16.9);
  assert.equal(formatNumber(null), '—');
  assert.equal(formatNumber(16.9), '16.9');
  assert.equal(formatNumber(17, 1), '17');
  assert.equal(formatTemperature(16.9), '16.9℃');
  assert.equal(formatTemperature(null), '—');
});

test('formats clocks, dates and daylight length', () => {
  assert.equal(formatClock('2026-12-01T17:00'), '17:00');
  assert.equal(formatClock('bad'), 'bad');
  assert.equal(formatDateLabel('2026-12-01'), '12月1日（周二）');
  assert.equal(dayLength('2026-12-01T06:47', '2026-12-01T17:00'), '10小时13分');
  assert.equal(dayLength(null, null), null);
});
