import assert from 'node:assert/strict';
import test from 'node:test';

import {
  analyzeMessage,
  extractCityQuery,
  getPeriodHours,
  isHistoricalRequest,
  resolveTargetDate,
} from '../src/intent.js';

test('parses a current-temperature question with an administrative city name', () => {
  const analysis = analyzeMessage('你好，请问我所在的南京市现在多少度？');
  assert.equal(analysis.kind, 'temperature');
  assert.equal(analysis.cityQuery, '南京市');
  assert.equal(analysis.dateScope, 'now');
  assert.equal(resolveTargetDate(analysis, '2026-12-01'), '2026-12-01');
});

test('extracts city names without swallowing polite or place words', () => {
  assert.equal(extractCityQuery('你好，请问我所在的南京市现在多少度？'), '南京市');
  assert.equal(extractCityQuery('明天上海会下雨吗？'), '上海');
  assert.equal(extractCityQuery('那上海呢'), '上海');
  assert.equal(extractCityQuery('那曲天气怎么样？'), '那曲');
  assert.equal(extractCityQuery('今天适合穿什么？'), null);
});

test('distinguishes a whole week from a weekday', () => {
  for (const question of ['南京未来一周天气', '南京这周天气', '南京下周天气', '南京周末天气']) {
    const analysis = analyzeMessage(question);
    assert.equal(analysis.dateScope, 'week', question);
    assert.equal(analysis.cityQuery, '南京', question);
    assert.equal(resolveTargetDate(analysis, '2026-12-01'), null, question);
  }

  const nextMonday = analyzeMessage('南京下周一天气');
  assert.equal(nextMonday.dateScope, 'weekday');
  assert.equal(nextMonday.weekday, 1);
  assert.equal(nextMonday.weekRelation, 'next');
  assert.equal(resolveTargetDate(nextMonday, '2026-12-01'), '2026-12-07');

  const thisMonday = analyzeMessage('南京这周一天气');
  assert.equal(thisMonday.dateScope, 'weekday');
  assert.equal(thisMonday.weekRelation, 'this');
  assert.equal(resolveTargetDate(thisMonday, '2026-12-01'), '2026-11-30');
});

test('resolves relative dates, explicit dates and invalid dates', () => {
  assert.equal(resolveTargetDate(analyzeMessage('明天呢'), '2026-12-01'), '2026-12-02');
  assert.equal(resolveTargetDate(analyzeMessage('大后天天气'), '2026-12-01'), '2026-12-04');
  assert.equal(resolveTargetDate(analyzeMessage('12月5日天气'), '2026-12-01'), '2026-12-05');
  assert.equal(resolveTargetDate(analyzeMessage('2026年2月30日天气'), '2026-12-01'), null);
  assert.equal(resolveTargetDate(analyzeMessage('南京2月30日天气'), '2026-12-01'), null);
});

test('detects rain periods and historical requests', () => {
  const analysis = analyzeMessage('南京明天下午会下雨吗？');
  assert.equal(analysis.kind, 'rain');
  assert.equal(analysis.period, 'afternoon');
  assert.deepEqual(getPeriodHours('afternoon'), { label: '下午', start: 13, end: 17 });
  assert.equal(isHistoricalRequest('南京昨天天气'), true);
  assert.equal(isHistoricalRequest('南京明天天气'), false);
});
