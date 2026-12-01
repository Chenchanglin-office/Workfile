import { ValidationError } from './errors.js';
import {
  analyzeMessage,
  getPeriodHours as getPeriodDefinition,
  periodLabel,
  resolveTargetDate,
} from './intent.js';
import {
  dayLength,
  describeWeather,
  formatClock,
  formatDateLabel,
  formatNumber,
  formatTemperature,
  uvCategory,
  windDirectionText,
} from './weather-codes.js';
import { geocodeCity, getWeather } from './weather-service.js';

const SOURCE = {
  name: 'Open-Meteo',
  url: 'https://open-meteo.com/',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
};

const WEATHER_KINDS = new Set([
  'air',
  'rain',
  'advice',
  'sun',
  'uv',
  'wind',
  'humidity',
  'temperature',
  'weather',
]);

const MAX_MESSAGE_LENGTH = 500;

function safeWarnings(warnings = []) {
  return warnings
    .filter((warning) => warning && typeof warning.code === 'string')
    .map((warning) => ({ code: warning.code, message: warning.message }));
}

function displayPlaceName(place, requestedCity) {
  const name = String(place.name ?? '当地');
  if (name.endsWith('市') || !/市$/u.test(String(requestedCity ?? ''))) return name;
  return `${name}市`;
}

function isNumeric(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value));
}

function formatRange(min, max) {
  if (!isNumeric(min) || !isNumeric(max)) return '—';
  return `${formatNumber(min)}–${formatNumber(max)}℃`;
}

function relativeDateLabel(date, today) {
  if (date === today) return '今天';
  const todayTime = new Date(`${today}T12:00:00Z`).getTime();
  const targetTime = new Date(`${date}T12:00:00Z`).getTime();
  if (!Number.isFinite(todayTime) || !Number.isFinite(targetTime)) return formatDateLabel(date);
  const diff = Math.round((targetTime - todayTime) / 86_400_000);
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  return formatDateLabel(date);
}

function airSummary(air) {
  if (!air) return null;
  const primaryAqi = isNumeric(air.usAqi) ? air.usAqi : air.europeanAqi;
  const category = isNumeric(air.usAqi) ? air.usCategory : air.europeanCategory;
  return {
    aqi: primaryAqi,
    category,
    standard: isNumeric(air.usAqi) ? 'US AQI' : 'European AQI',
    pm25: air.pm2_5,
    pm10: air.pm10,
    ozone: air.ozone,
    europeanAqi: air.europeanAqi,
    usAqi: air.usAqi,
  };
}

function baseCard(weather, displayName) {
  return {
    source: SOURCE,
    place: {
      name: displayName,
      canonicalName: weather.place.name,
      admin1: weather.place.admin1,
      admin2: weather.place.admin2,
      country: weather.place.country,
      latitude: weather.place.latitude,
      longitude: weather.place.longitude,
      timezone: weather.place.timezone,
    },
    timezone: weather.timezone,
    generatedAt: new Date().toISOString(),
    air: airSummary(weather.airQuality),
    warnings: safeWarnings(weather.warnings),
  };
}

function currentCard(weather, displayName, today) {
  const todayForecast = weather.daily.find((day) => day.date === today) ?? weather.daily[0] ?? null;
  return {
    ...baseCard(weather, displayName),
    mode: 'current',
    current: {
      ...weather.current,
      high: todayForecast?.temperatureMax ?? null,
      low: todayForecast?.temperatureMin ?? null,
    },
    today: todayForecast,
    hourly: weather.hourly.slice(0, 12),
  };
}

function dayCard(weather, displayName, day, period = null) {
  const hours =
    period?.hours ??
    weather.hourly.filter((hour) => hour.time.startsWith(day.date)).slice(0, 12);
  return {
    ...baseCard(weather, displayName),
    mode: 'day',
    day,
    period,
    hourly: hours,
  };
}

function weekCard(weather, displayName) {
  return {
    ...baseCard(weather, displayName),
    mode: 'week',
    week: weather.daily,
  };
}

function summarizePeriod(weather, date, period) {
  const definition = getPeriodDefinition(period);
  if (!definition) return null;

  const hours = weather.hourly.filter((hour) => {
    if (!hour.time.startsWith(date)) return false;
    const hourNumber = Number(hour.time.slice(11, 13));
    return hourNumber >= definition.start && hourNumber < definition.end;
  });

  if (hours.length === 0) return null;

  const temperatures = hours
    .map((hour) => Number(hour.temperature))
    .filter((value) => Number.isFinite(value));
  const probabilities = hours
    .map((hour) => Number(hour.precipitationProbability))
    .filter((value) => Number.isFinite(value));
  const representative =
    hours.reduce((best, hour) => {
      if (!best) return hour;
      return Number(hour.precipitationProbability ?? -1) > Number(best.precipitationProbability ?? -1)
        ? hour
        : best;
    }, null) ?? hours[0];

  return {
    label: definition.label,
    start: definition.start,
    end: definition.end,
    timeRange: `${String(definition.start).padStart(2, '0')}:00–${String(definition.end).padStart(2, '0')}:00`,
    temperatureMin: temperatures.length ? Math.min(...temperatures) : null,
    temperatureMax: temperatures.length ? Math.max(...temperatures) : null,
    precipitationProbabilityMax: probabilities.length ? Math.max(...probabilities) : null,
    description: representative.description,
    icon: representative.icon,
    hours,
  };
}

function findDay(weather, targetDate) {
  return weather.daily.find((day) => day.date === targetDate) ?? null;
}

function pickTargetDay(weather, targetDate) {
  const day = findDay(weather, targetDate);
  if (day) return day;
  return null;
}

function currentReply(weather, displayName, today) {
  const current = weather.current;
  const todayForecast = findDay(weather, today);
  const parts = [
    `现在${displayName} ${formatTemperature(current.temperature)}，${current.description}${
      current.isDay ? '' : '（夜间）'
    }，体感 ${formatTemperature(current.apparentTemperature)}。`,
  ];

  if (todayForecast) {
    parts.push(
      `今天气温 ${formatRange(todayForecast.temperatureMin, todayForecast.temperatureMax)}，` +
        `降雨概率 ${formatNumber(todayForecast.precipitationProbabilityMax, 0, '—')}%。`,
    );
  }

  parts.push(
    `湿度 ${formatNumber(current.humidity, 0, '—')}%，` +
      `${current.windDirectionText} ${formatNumber(current.windSpeed)} m/s。`,
  );

  if (Number(current.precipitation) > 0) {
    parts.push(`外面正在降水，出门记得带伞。`);
  }

  return {
    reply: parts.join(''),
    card: currentCard(weather, displayName, today),
    suggestions: ['明天天气怎么样？', '未来一周天气', '空气质量怎么样？'],
  };
}

function dayReply(weather, displayName, day, today) {
  const label = relativeDateLabel(day.date, today);
  const parts = [
    `${label}${displayName}${day.description}，气温 ${formatRange(day.temperatureMin, day.temperatureMax)}`,
  ];

  if (isNumeric(day.precipitationProbabilityMax)) {
    parts.push(`，降雨概率 ${formatNumber(day.precipitationProbabilityMax, 0)}%`);
  }
  if (isNumeric(day.precipitationSum) && Number(day.precipitationSum) > 0) {
    parts.push(`，预计降水 ${formatNumber(day.precipitationSum)} mm`);
  }
  if (day.sunrise && day.sunset) {
    parts.push(`，日出 ${formatClock(day.sunrise)}、日落 ${formatClock(day.sunset)}`);
  }
  parts.push('。');

  if (isNumeric(day.precipitationProbabilityMax) && Number(day.precipitationProbabilityMax) >= 50) {
    parts.push('降水可能性较高，出门记得带伞。');
  }

  return {
    reply: parts.join(''),
    card: dayCard(weather, displayName, day),
    suggestions: ['未来一周天气', '今天空气质量怎么样？', '适合穿什么？'],
  };
}

function periodReply(weather, displayName, day, period, today) {
  const label = relativeDateLabel(day.date, today);
  const parts = [
    `${label}${period.label}${displayName}${period.description}，` +
      `气温 ${formatRange(period.temperatureMin, period.temperatureMax)}`,
  ];

  if (isNumeric(period.precipitationProbabilityMax)) {
    parts.push(`，降雨概率最高 ${formatNumber(period.precipitationProbabilityMax, 0)}%`);
  }
  parts.push('。');

  if (
    isNumeric(period.precipitationProbabilityMax) &&
    Number(period.precipitationProbabilityMax) >= 50
  ) {
    parts.push('这个时段容易下雨，出门带把伞更稳妥。');
  }

  return {
    reply: parts.join(''),
    card: dayCard(weather, displayName, day, period),
    suggestions: ['明天天气怎么样？', '未来一周天气', '现在空气质量怎么样？'],
  };
}

function rainReply(weather, displayName, day, period, today) {
  if (period) return periodReply(weather, displayName, day, period, today);

  const label = relativeDateLabel(day.date, today);
  const probability = isNumeric(day.precipitationProbabilityMax)
    ? Number(day.precipitationProbabilityMax)
    : null;
  const amount = isNumeric(day.precipitationSum) ? Number(day.precipitationSum) : null;
  const parts = [
    `${label}${displayName}${day.description}，降雨概率 ${formatNumber(probability, 0, '—')}%`,
  ];

  if (amount !== null && amount > 0) {
    parts.push(`，预计降水量约 ${formatNumber(amount)} mm`);
  }
  parts.push('。');

  if (probability === null) {
    parts.push('降水概率数据暂时缺失，出门前可以再确认一下。');
  } else if (probability >= 50) {
    parts.push('下雨的可能性比较大，出门记得带伞。');
  } else if (probability >= 20) {
    parts.push('有零星降水的可能，带把折叠伞会更安心。');
  } else {
    parts.push('降水可能性不高，基本不用带伞。');
  }

  return {
    reply: parts.join(''),
    card: dayReply(weather, displayName, day, today).card,
    suggestions: ['今天空气质量怎么样？', '明天多少度？', '未来一周天气'],
  };
}

function airReply(weather, displayName, today) {
  const air = weather.airQuality;

  if (!air) {
    return {
      reply: `空气质量数据暂时拿不到，不过${currentReply(weather, displayName, today).reply}`,
      card: currentCard(weather, displayName, today),
      suggestions: ['现在多少度？', '明天天气怎么样？', '未来一周天气'],
    };
  }

  const aqi = isNumeric(air.usAqi) ? air.usAqi : air.europeanAqi;
  const category = isNumeric(air.usAqi) ? air.usCategory : air.europeanCategory;
  const standard = isNumeric(air.usAqi) ? '美国 AQI' : '欧洲 AQI';
  const parts = [
    `${displayName}当前空气质量为${category}（${standard} ${formatNumber(aqi, 0)}）`,
    `，PM2.5 ${formatNumber(air.pm2_5)} μg/m³`,
    `，PM10 ${formatNumber(air.pm10)} μg/m³。`,
  ];

  if (isNumeric(aqi) && Number(aqi) > 100) {
    parts.push('空气质量不太理想，敏感人群可以适当减少长时间户外活动。');
  } else {
    parts.push('空气质量还可以，正常安排户外活动即可。');
  }

  return {
    reply: parts.join(''),
    card: currentCard(weather, displayName, today),
    suggestions: ['现在多少度？', '明天会下雨吗？', '未来一周天气'],
  };
}

function adviceReply(weather, displayName, day, today) {
  const current = weather.current;
  const isToday = day.date === today;
  const apparent = isToday
    ? current.apparentTemperature
    : (Number(day.apparentTemperatureMin) + Number(day.apparentTemperatureMax)) / 2;
  const numericApparent = isNumeric(apparent) ? Number(apparent) : null;
  let outfit = '穿轻薄透气的衣服';
  if (numericApparent !== null) {
    if (numericApparent < 5) outfit = '穿厚外套或羽绒服';
    else if (numericApparent < 12) outfit = '穿外套加毛衣';
    else if (numericApparent < 18) outfit = '穿薄外套或长袖';
    else if (numericApparent < 26) outfit = '穿长袖或薄衬衫';
    else outfit = '穿短袖等轻薄衣物';
  }

  const probability = isNumeric(day.precipitationProbabilityMax)
    ? Number(day.precipitationProbabilityMax)
    : null;
  const umbrella =
    probability === null
      ? '降水概率暂时不清楚，带把折叠伞更稳妥'
      : probability >= 40
        ? '降雨概率不低，记得带伞'
        : '降水可能性不高，可以不带伞';
  const label = relativeDateLabel(day.date, today);
  const parts = [
    isToday
      ? `现在${displayName} ${formatTemperature(current.temperature)}，体感 ${formatTemperature(current.apparentTemperature)}。`
      : `${label}${displayName}${day.description}，气温 ${formatRange(
          day.temperatureMin,
          day.temperatureMax,
        )}，体感 ${formatRange(day.apparentTemperatureMin, day.apparentTemperatureMax)}。`,
    `${isToday ? '今天' : label}降雨概率 ${formatNumber(probability, 0, '—')}%，建议${outfit}，${umbrella}`,
  ];

  if (isNumeric(day.uvIndexMax) && Number(day.uvIndexMax) >= 6) {
    parts.push('，紫外线较强，注意防晒');
  }
  if (isToday && isNumeric(current.windGust) && Number(current.windGust) >= 10) {
    parts.push('，阵风较大，注意防风');
  }
  parts.push('。');

  return {
    reply: parts.join(''),
    card: isToday ? currentCard(weather, displayName, today) : dayCard(weather, displayName, day),
    suggestions: ['明天天气怎么样？', '空气质量怎么样？', '未来一周天气'],
  };
}

function sunReply(weather, displayName, day, today) {
  const label = relativeDateLabel(day.date, today);
  const length = dayLength(day.sunrise, day.sunset);
  return {
    reply:
      `${label}${displayName}日出 ${formatClock(day.sunrise)}，日落 ${formatClock(day.sunset)}` +
      `${length ? `，白天约 ${length}` : ''}。`,
    card: dayCard(weather, displayName, day),
    suggestions: ['明天天气怎么样？', '紫外线强吗？', '现在多少度？'],
  };
}

function uvReply(weather, displayName, day, today) {
  const isToday = day.date === today;
  const currentUv = isNumeric(weather.current.uvIndex) ? Number(weather.current.uvIndex) : null;
  const maxUv = isNumeric(day.uvIndexMax) ? Number(day.uvIndexMax) : null;
  const parts = [];

  if (isToday && currentUv !== null) {
    parts.push(
      `${displayName}当前紫外线指数 ${formatNumber(currentUv)}（${uvCategory(currentUv)}）`,
    );
  }
  const label = relativeDateLabel(day.date, today);
  if (maxUv !== null) {
    parts.push(
      `${parts.length ? '，' : `${label}${displayName}`}${isToday ? '今天' : ''}最高 ${formatNumber(maxUv)}（${uvCategory(maxUv)}）`,
    );
  } else if (parts.length === 0) {
    parts.push(`${label}${displayName}暂时没有紫外线数据`);
  }
  parts.push('。');

  if (maxUv !== null && maxUv >= 3) {
    parts.push('紫外线不算弱，外出建议涂防晒霜、戴帽子。');
  } else {
    parts.push('紫外线较弱，日常防晒即可。');
  }

  return {
    reply: parts.join(''),
    card: dayCard(weather, displayName, day),
    suggestions: ['现在多少度？', '明天天气怎么样？', '适合穿什么？'],
  };
}

function windReply(weather, displayName, day, today) {
  const current = weather.current;
  const isToday = day.date === today;
  const label = relativeDateLabel(day.date, today);
  const parts = [];

  if (isToday) {
    parts.push(
      `现在${displayName}${current.windDirectionText} ${formatNumber(current.windSpeed)} m/s，` +
        `阵风 ${formatNumber(current.windGust)} m/s`,
    );
    if (isNumeric(day.windSpeedMax)) {
      parts.push(`；今天最大风速 ${formatNumber(day.windSpeedMax)} m/s`);
    }
  } else {
    const direction = windDirectionText(day.windDirectionDominant);
    parts.push(
      `${label}${displayName}${direction}，最大风速 ${formatNumber(day.windSpeedMax)} m/s，` +
        `阵风最高 ${formatNumber(day.windGustMax)} m/s`,
    );
  }
  parts.push('。');

  if (isToday && isNumeric(current.windGust) && Number(current.windGust) >= 10) {
    parts.push('阵风比较明显，阳台物品记得收好。');
  }
  if (!isToday && isNumeric(day.windGustMax) && Number(day.windGustMax) >= 10) {
    parts.push('风力比较明显，出门注意防风。');
  }

  return {
    reply: parts.join(''),
    card: isToday ? currentCard(weather, displayName, today) : dayCard(weather, displayName, day),
    suggestions: ['明天天气怎么样？', '会下雨吗？', '未来一周天气'],
  };
}

function humidityReply(weather, displayName, today) {
  const current = weather.current;
  const humidity = isNumeric(current.humidity) ? Number(current.humidity) : null;
  let feeling = '湿度适中';
  if (humidity !== null) {
    if (humidity >= 80) feeling = '体感比较潮湿';
    else if (humidity < 35) feeling = '空气比较干燥';
  }

  return {
    reply:
      `${displayName}当前湿度 ${formatNumber(humidity, 0, '—')}%，${feeling}，` +
      `体感温度 ${formatTemperature(current.apparentTemperature)}。`,
    card: currentCard(weather, displayName, today),
    suggestions: ['现在多少度？', '明天会下雨吗？', '空气质量怎么样？'],
  };
}

function weekReply(weather, displayName) {
  const days = weather.daily;
  const temperatures = days
    .flatMap((day) => [day.temperatureMin, day.temperatureMax])
    .filter(Number.isFinite);
  const wettest = days.reduce((best, day) => {
    if (!isNumeric(day.precipitationProbabilityMax)) return best;
    if (!best) return day;
    return Number(day.precipitationProbabilityMax) > Number(best.precipitationProbabilityMax)
      ? day
      : best;
  }, null);

  const min = temperatures.length ? Math.min(...temperatures) : null;
  const max = temperatures.length ? Math.max(...temperatures) : null;
  const parts = [`未来 7 天，${displayName}气温在 ${formatRange(min, max)} 之间`];

  if (wettest && Number(wettest.precipitationProbabilityMax) >= 20) {
    parts.push(
      `；${formatDateLabel(wettest.date)}降雨概率最高，为 ${formatNumber(
        wettest.precipitationProbabilityMax,
        0,
      )}%`,
    );
  } else {
    parts.push('；降水可能性整体不高');
  }
  parts.push('。具体可以看下面的 7 天预报卡片。');

  return {
    reply: parts.join(''),
    card: weekCard(weather, displayName),
    suggestions: ['今天空气质量怎么样？', '明天多少度？', '适合穿什么？'],
  };
}

function outOfRangeReply(weather, displayName, targetDate) {
  const lastDate = weather.daily.at(-1)?.date;
  return {
    reply:
      `目前只能提供未来 7 天的预报（到 ${lastDate ? formatDateLabel(lastDate) : '最近一周'}）。` +
      `${formatDateLabel(targetDate)} 还查不到，换个近一点的日期吧。`,
    card: weekCard(weather, displayName),
    suggestions: ['明天天气怎么样？', '未来一周天气', '现在多少度？'],
  };
}

function invalidDateReply() {
  return {
    reply: '这个日期我没看懂，可以换个说法，比如“明天下午”“12月5日”或“未来一周”。',
    card: null,
    suggestions: ['明天天气怎么样？', '未来一周天气', '现在多少度？'],
    meta: { needsCity: false },
  };
}

function historicalReply(displayName) {
  return {
    reply: `Open-Meteo 的免费接口主要提供实况和未来 7 天预报，暂时查不了过去的历史天气。要不要看看${displayName ? `${displayName}未来一周` : '未来一周'}的预报？`,
    card: null,
    suggestions: ['未来一周天气', '明天会下雨吗？', '现在多少度？'],
    meta: { needsCity: false },
  };
}

/**
 * 用已经取回的天气数据生成对话回复和卡片。纯函数，便于测试。
 */
export function composeReply({ analysis, weather, requestedCity, now = new Date() }) {
  const today = weather.current?.time?.slice(0, 10) || now.toISOString().slice(0, 10);
  const displayName = displayPlaceName(weather.place, requestedCity);
  const kind = analysis.kind === 'unknown' && analysis.cityQuery ? 'weather' : analysis.kind;

  if (analysis.dateScope === 'week' && kind !== 'air') {
    return weekReply(weather, displayName);
  }

  const resolvedDate = resolveTargetDate(analysis, today);
  if ((analysis.dateScope === 'date' || analysis.dateScope === 'weekday') && !resolvedDate) {
    return invalidDateReply();
  }
  const targetDate = resolvedDate ?? today;

  if (targetDate < today) {
    return historicalReply(displayName);
  }

  const day = pickTargetDay(weather, targetDate);
  if (!day) {
    return outOfRangeReply(weather, displayName, targetDate);
  }

  const period = analysis.period ? summarizePeriod(weather, targetDate, analysis.period) : null;
  if (analysis.period && !period && targetDate === today) {
    return dayReply(weather, displayName, day, today);
  }

  if (kind === 'air') {
    return airReply(weather, displayName, today);
  }
  if (kind === 'rain') {
    return rainReply(weather, displayName, day, period, today);
  }
  if (kind === 'advice') {
    if (period) return periodReply(weather, displayName, day, period, today);
    return adviceReply(weather, displayName, day, today);
  }
  if (kind === 'sun') {
    return sunReply(weather, displayName, day, today);
  }
  if (kind === 'uv') {
    return uvReply(weather, displayName, day, today);
  }
  if (kind === 'wind') {
    return windReply(weather, displayName, day, today);
  }
  if (kind === 'humidity') {
    return humidityReply(weather, displayName, today);
  }
  if (period) {
    return periodReply(weather, displayName, day, period, today);
  }
  if (day.date !== today) {
    return dayReply(weather, displayName, day, today);
  }

  return currentReply(weather, displayName, today);
}

function simpleReply(kind, city) {
  if (kind === 'greeting') {
    return {
      reply:
        '你好呀！我是 Weather Chat 天气助手，可以查实况、逐小时和未来 7 天预报，也能看空气质量和紫外线。' +
        '想查哪个城市？比如：“南京市现在多少度？”',
      card: null,
      suggestions: ['南京市现在多少度？', '明天上海会下雨吗？', '未来一周天气'],
      meta: { needsCity: true },
    };
  }
  if (kind === 'help') {
    return {
      reply:
        '你可以直接用人话问我，比如：\n' +
        '· 南京市现在多少度？\n' +
        '· 明天上海会下雨吗？\n' +
        '· 未来一周北京天气怎么样？\n' +
        '· 今天空气质量怎么样？\n' +
        '· 明天下午适合跑步吗？\n' +
        '我会记住你上次查询的城市，接着问“明天呢”也可以。',
      card: null,
      suggestions: ['南京市现在多少度？', '明天会下雨吗？', '未来一周天气'],
      meta: { needsCity: false },
    };
  }
  if (kind === 'gratitude') {
    return {
      reply: '不客气，随时来问天气。',
      card: null,
      suggestions: ['明天天气怎么样？', '未来一周天气'],
      meta: { needsCity: false },
    };
  }
  if (kind === 'unsupported') {
    return historicalReply(city);
  }
  return null;
}

/**
 * 对话主入口：解析意图、查城市、取天气、生成回复。
 * @param {string} rawMessage
 * @param {{city?: string, now?: Date, fetchImpl?: typeof fetch}} [options]
 */
export async function createChatReply(rawMessage, options = {}) {
  const message = String(rawMessage ?? '').trim();
  if (!message) throw new ValidationError('请输入你想问的天气问题。', 'EMPTY_MESSAGE');
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new ValidationError(`消息太长了，请控制在 ${MAX_MESSAGE_LENGTH} 字以内。`, 'MESSAGE_TOO_LONG');
  }

  const analysis = analyzeMessage(message);
  const contextCity =
    typeof options.city === 'string' && options.city.trim().length >= 2
      ? options.city.trim().slice(0, 80)
      : null;

  const simple = simpleReply(analysis.kind, contextCity ?? analysis.cityQuery);
  if (simple) return simple;

  const cityQuery = analysis.cityQuery || contextCity;
  const isWeatherIntent =
    WEATHER_KINDS.has(analysis.kind) ||
    (analysis.kind === 'unknown' &&
      (Boolean(analysis.cityQuery) ||
        (Boolean(contextCity) && Boolean(analysis.dateScope || analysis.period))));

  if (!isWeatherIntent) {
    return {
      reply:
        '我主要帮你查天气。你可以问：“南京市现在多少度？”“明天会下雨吗？”“未来一周天气怎么样？”',
      card: null,
      suggestions: ['南京市现在多少度？', '明天会下雨吗？', '未来一周天气'],
      meta: { needsCity: true },
    };
  }

  if (!cityQuery) {
    return {
      reply: '可以呀，不过得先告诉我想查哪个城市。比如：“南京市现在多少度？”',
      card: null,
      suggestions: ['南京市现在多少度？', '明天上海会下雨吗？', '未来一周北京天气'],
      meta: { needsCity: true, intent: analysis.kind },
    };
  }

  const location = await geocodeCity(cityQuery, { fetchImpl: options.fetchImpl });
  const weather = await getWeather(location, { fetchImpl: options.fetchImpl });
  const composed = composeReply({
    analysis,
    weather,
    requestedCity: cityQuery,
    now: options.now ?? new Date(),
  });

  return {
    ...composed,
    city: weather.place.name,
    meta: {
      ...composed.meta,
      intent: analysis.kind,
      city: weather.place.name,
      targetDate: resolveTargetDate(analysis, weather.current.time.slice(0, 10)) ?? null,
      warnings: safeWarnings(weather.warnings),
      fetchedAt: weather.fetchedAt,
      source: SOURCE.name,
    },
  };
}
