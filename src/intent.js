const CJK = '\\u3400-\\u9fff';

const WEATHER_TERMS =
  /天气|气温|温度|体感|预报|气候|云量|气压|能见度|空气质量|空气|雾霾|霾|AQI|PM2\.?5|紫外线|防晒|湿度|潮湿|干燥|风力|风速|风向|阵风|下雨|降雨|降水|降雪|下雪|雨伞|带伞|雷暴|冰雹|日出|日落|天亮了|天黑了|冷不冷|热不热|多少度|几度|适合|跑步|运动|晾衣|洗车|爬山|骑行|穿什么|穿搭|一周|周末/i;

const HISTORICAL_RE = /历史天气|天气历史|昨天|前天|上周|前几周|过去(?:一|几)?天|去年/i;

const DATE_WEEK_RE = /未来(?:一|1|七|7|几)?天|未来一周|一周|这周|本周|下周|周末|七天|7天/;
const DATE_RELATIVE_RE = /大后天|后天|明天|明日|今天|今日|今晚|今夜|明晚|明早|现在|当前|目前|此刻/;
const PERIOD_RE = /凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|夜间|白天/;
const WEEKDAY_RE = /(?<!一)(下个?|这个?|本)?(?:周|星期|礼拜)([一二三四五六日天])(?!气)/;
const EXPLICIT_DATE_RE = /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]?/;

const PERIODS = {
  early: { label: '凌晨', start: 0, end: 5 },
  morning: { label: '上午', start: 5, end: 11 },
  noon: { label: '中午', start: 11, end: 13 },
  afternoon: { label: '下午', start: 13, end: 17 },
  evening: { label: '傍晚', start: 17, end: 20 },
  night: { label: '晚上', start: 20, end: 24 },
  day: { label: '白天', start: 8, end: 18 },
};

const WEEKDAY_INDEX = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 0,
  天: 0,
};

const STOP_WORDS = new Set([
  '你',
  '您好',
  '我',
  '我们',
  '这',
  '那',
  '这个',
  '那个',
  '这里',
  '那里',
  '哪里',
  '哪儿',
  '什么',
  '怎么',
  '怎样',
  '如何',
  '天气',
  '情况',
  '实况',
  '预报',
  '温度',
  '气温',
  '空气',
  '今天',
  '明天',
  '现在',
  '一周',
  '周末',
]);

export function normalizeText(input) {
  return String(input ?? '')
    .trim()
    .replace(/[，。！？、,.!?；;：:（）()【】[\]“”"'~～]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPoliteness(text) {
  let value = text;
  for (let i = 0; i < 3; i += 1) {
    const next = value
      .replace(
        /^(?:你好|您好|嗨|哈喽|hello|hi|早上好|下午好|晚上好|早安|晚安)[\s,，!！。~～]*/i,
        '',
      )
      .replace(
        /^(?:麻烦|请问|请帮我|帮我|帮忙|我想知道|我想问一下|我想问|我想查|想问|想查|查一下|查询|查查|看看|告诉我|问一下|给我|请|麻烦你)+/,
        '',
      )
      .trim();
    if (next === value) break;
    value = next;
  }
  return value;
}

function stripNonCityTokens(text) {
  return text
    .replace(/我(?:本人)?(?:所)?在(?:的)?/g, ' ')
    .replace(/位于|坐标|这边|这里|当地|本地|本市|所在城市|城市|地区|里面|这儿/g, ' ')
    .replace(/(?<!一)(?:下个?|这个?|本)?(?:周|星期|礼拜)[一二三四五六日天](?!气)/g, ' ')
    .replace(
      /未来(?:[一二三四五六七八九十\d]+)?天|未来(?:一|1|七|7|几)?周|未来|一周|这周|本周|下周|下周末|这周末|本周末|周末|七天|7天/g,
      ' ',
    )
    .replace(/大前天|前天|昨天|昨日|前日|大后天|后天|明天|明日|今天|今日|今晚|今夜|明晚|明早|现在|当前|目前|此刻/g, ' ')
    .replace(/(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]?/g, ' ')
    .replace(/凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|夜间|白天/g, ' ')
    .replace(
      /最高|最低|平均|空气质量指数|空气质量|可吸入颗粒物|雾霾|空气|AQI|PM2\.?5|紫外线|防晒|日出|日落|天气|气候|预报|实况|情况|云量|气压|能见度|体感|气温|温度|湿度|潮湿|干燥|风力|风速|风向|阵风|风大|风小|有风|刮风|大风|降水概率|降雨概率|降水|降雨|降雪|下雨|下雪|雨伞|带伞|雷暴|冰雹|降雨量|降水量|概率|几率|冷不冷|热不热|多少度|几度|多少|暖和|凉快|降温|升温/g,
      ' ',
    )
    .replace(
      /穿什么|穿搭|适合|跑步|运动|晾衣服|晾衣|洗车|爬山|骑行|出门|带什么|要不要带|需要带|怎么样|如何|哪里|哪儿|什么时候|几点|外面|户外|最近|这几天/g,
      ' ',
    )
    .replace(/^(?:查|看|问|说|讲)/, ' ')
    .replace(/[^\p{Script=Han}A-Za-z·.\-\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s的了吗呢啊呀吧哦嘛哈会要能有下在是风冷热雨雪大小强弱]+$/u, '')
    .trim();
}

/**
 * 从中文自然语言里提取城市/地点名。
 * @param {string} input
 * @returns {string|null}
 */
export function extractCityQuery(input) {
  const normalized = normalizeText(input);
  if (!normalized) return null;

  const source = stripNonCityTokens(stripPoliteness(normalized));
  if (!source) return null;

  const cleanCityPrefix = (value) =>
    value
      .replace(/^(?:那个|那(?!曲))/u, '')
      .replace(/^[的地]/, '')
      .trim();

  const suffixMatch = source.match(
    new RegExp(`([${CJK}]{2,16}?(?:自治州|地区|市|区|县|省|盟|旗))`),
  );
  if (suffixMatch) {
    const candidate = cleanCityPrefix(
      suffixMatch[1].replace(
        /^(?:我(?:本人)?(?:所)?在(?:的)?|本人(?:所)?在(?:的)?|位于|身在)/,
        '',
      ),
    );
    if (isValidPlace(candidate)) return candidate;
  }

  const candidate = cleanCityPrefix(source).replace(/[的地]$/g, '').trim();
  return isValidPlace(candidate) ? candidate : null;
}

function isValidPlace(value) {
  if (!value || value.length < 2 || value.length > 32) return false;
  if (STOP_WORDS.has(value)) return false;
  if (!/^[\p{Script=Han}A-Za-z·.\-\s]+$/u.test(value)) return false;
  return /[\p{Script=Han}A-Za-z]/u.test(value);
}

function detectPeriod(text) {
  if (/凌晨/.test(text)) return 'early';
  if (/明早|早上|早晨|上午/.test(text)) return 'morning';
  if (/中午/.test(text)) return 'noon';
  if (/下午/.test(text)) return 'afternoon';
  if (/傍晚/.test(text)) return 'evening';
  if (/明晚|今晚|今夜|晚上|夜里|夜间/.test(text)) return 'night';
  if (/白天/.test(text)) return 'day';
  return null;
}

function parseDateInfo(text) {
  const weekdayMatch = text.match(WEEKDAY_RE);
  if (weekdayMatch) {
    const relationText = weekdayMatch[1] ?? '';
    const weekday = WEEKDAY_INDEX[weekdayMatch[2]];
    if (weekday !== undefined) {
      return {
        dateScope: 'weekday',
        weekday,
        weekRelation: /下/.test(relationText)
          ? 'next'
          : /这|本/.test(relationText)
            ? 'this'
            : 'nearest',
      };
    }
  }

  if (DATE_WEEK_RE.test(text) || /这周末|本周末|下周末/.test(text)) {
    return { dateScope: 'week' };
  }

  const explicitDate = text.match(EXPLICIT_DATE_RE);
  if (explicitDate) {
    return {
      dateScope: 'date',
      explicitYear: explicitDate[1] ? Number(explicitDate[1]) : null,
      month: Number(explicitDate[2]),
      day: Number(explicitDate[3]),
    };
  }

  if (/大后天/.test(text)) return { dateScope: 'in3Days' };
  if (/后天/.test(text)) return { dateScope: 'dayAfter' };
  if (/明天|明日|明晚|明早/.test(text)) return { dateScope: 'tomorrow' };
  if (/今天|今日|今晚|今夜/.test(text)) return { dateScope: 'today' };
  if (/现在|当前|目前|此刻/.test(text)) return { dateScope: 'now' };

  return null;
}

function detectKind(text) {
  if (HISTORICAL_RE.test(text)) return 'unsupported';

  if (/空气质量|可吸入颗粒物|雾霾|霾|AQI|PM2\.?5|臭氧|空气污染/i.test(text)) return 'air';
  if (
    /(?:下|降|有|会|要|可能|正在|停止?|带|拿).{0,3}(?:雨|雪)|降雨|降水|降雪|雨伞|带伞|雷暴|冰雹|(?:雨|雪)(?:天|大|小|停)/i.test(
      text,
    )
  ) {
    return 'rain';
  }
  if (
    /穿(?:什么|搭|衣|多|少)|穿搭|适合.{0,8}(?:出门|跑步|运动|晾|洗车|爬山|骑行)|能(?:跑步|运动|晾|洗车)|要不要带|需要带|带什么|出门|跑步|运动|晾衣|洗车|爬山|骑行/i.test(
      text,
    )
  ) {
    return 'advice';
  }
  if (/日出|日落|天亮|天黑|日照时长|日照时间/.test(text)) return 'sun';
  if (/紫外线|防晒|晒伤|晒黑|SPF/i.test(text)) return 'uv';
  if (/风力|风速|风向|大风|阵风|刮风|风大|风小|有风/.test(text)) return 'wind';
  if (/湿度|潮湿|干燥|回南天/.test(text)) return 'humidity';
  if (/气温|温度|体感|多少度|几度|冷不冷|热不热|冷|热|暖和|凉快|降温|升温/.test(text)) {
    return 'temperature';
  }
  if (
    WEATHER_TERMS.test(text) ||
    PERIOD_RE.test(text) ||
    /明天呢|今天呢|后天呢|现在呢|那呢/.test(text)
  ) {
    return 'weather';
  }
  return 'unknown';
}

/**
 * 解析用户消息。纯函数，不发起网络请求。
 * @param {string} rawText
 */
export function analyzeMessage(rawText) {
  const text = normalizeText(rawText);
  const lower = text.toLowerCase();
  const cityQuery = extractCityQuery(text);
  const dateInfo = parseDateInfo(text) ?? {};
  const period = detectPeriod(text);
  const kind = detectKind(text);

  if (
    /^(?:你好|您好|嗨|哈喽|hello|hi|早上好|下午好|晚上好|早安|晚安|在吗)(?:呀|啊|哦|哈|喵|~|！|!|。|\.|,|，|\s)*$/i.test(
      lower,
    )
  ) {
    return { kind: 'greeting', cityQuery: null, period: null, text: rawText };
  }

  if (/帮助|怎么用|如何使用|能做什么|你会什么|介绍一下你|你是谁|你叫什么/.test(lower)) {
    return { kind: 'help', cityQuery, period: null, text: rawText };
  }

  if (/^(?:谢谢|感谢|多谢|thanks|thank you|thx)(?:你|啦|呀|！|!|。|\.|\s)*$/i.test(lower)) {
    return { kind: 'gratitude', cityQuery: null, period: null, text: rawText };
  }

  return {
    kind,
    cityQuery,
    period,
    text: rawText,
    ...dateInfo,
  };
}

export function periodLabel(period) {
  return PERIODS[period]?.label ?? '';
}

export function getPeriodHours(period) {
  return PERIODS[period] ?? null;
}

/**
 * 把相对日期解析成 YYYY-MM-DD。week 类型返回 null。
 * @param {ReturnType<typeof analyzeMessage>} analysis
 * @param {string} todayISO
 * @returns {string|null}
 */
export function resolveTargetDate(analysis, todayISO) {
  if (!todayISO || !/^\d{4}-\d{2}-\d{2}$/.test(todayISO)) return null;

  const today = new Date(`${todayISO}T12:00:00Z`);
  if (Number.isNaN(today.getTime())) return null;

  const addDays = (days) => {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };

  switch (analysis.dateScope) {
    case 'now':
    case 'today':
      return todayISO;
    case 'tomorrow':
      return addDays(1);
    case 'dayAfter':
      return addDays(2);
    case 'in3Days':
      return addDays(3);
    case 'week':
      return null;
    case 'weekday': {
      if (!Number.isInteger(analysis.weekday)) return null;
      if (analysis.weekRelation === 'next') {
        const mondayOffset = (today.getUTCDay() + 6) % 7;
        const thisMonday = new Date(today);
        thisMonday.setUTCDate(today.getUTCDate() - mondayOffset);
        const target = new Date(thisMonday);
        target.setUTCDate(thisMonday.getUTCDate() + 7 + ((analysis.weekday + 6) % 7));
        return target.toISOString().slice(0, 10);
      }

      const currentWeekday = today.getUTCDay();
      if (analysis.weekRelation === 'this') {
        return addDays(analysis.weekday - currentWeekday);
      }
      let offset = (analysis.weekday - currentWeekday + 7) % 7;
      return addDays(offset);
    }
    case 'date': {
      if (
        !Number.isInteger(analysis.month) ||
        !Number.isInteger(analysis.day) ||
        analysis.month < 1 ||
        analysis.month > 12 ||
        analysis.day < 1 ||
        analysis.day > 31
      ) {
        return null;
      }

      const year = analysis.explicitYear ?? today.getUTCFullYear();
      const makeDate = (y) => {
        const date = new Date(Date.UTC(y, analysis.month - 1, analysis.day, 12));
        if (
          date.getUTCMonth() !== analysis.month - 1 ||
          date.getUTCDate() !== analysis.day
        ) {
          return null;
        }
        return date;
      };

      let date = makeDate(year);
      if (!date) return null;

      const yesterday = new Date(today);
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      if (!analysis.explicitYear && date < yesterday) {
        date = makeDate(year + 1);
      }
      return date ? date.toISOString().slice(0, 10) : null;
    }
    default:
      return todayISO;
  }
}

export function isHistoricalRequest(text) {
  return HISTORICAL_RE.test(text);
}
