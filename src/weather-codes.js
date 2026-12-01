const WEATHER_CODES = {
  0: ['晴', '☀️', '🌙'],
  1: ['大部晴朗', '🌤️', '🌙'],
  2: ['多云', '⛅', '☁️'],
  3: ['阴', '☁️', '☁️'],
  45: ['有雾', '🌫️', '🌫️'],
  48: ['雾凇', '🌫️', '🌫️'],
  51: ['小毛毛雨', '🌦️', '🌦️'],
  53: ['毛毛雨', '🌦️', '🌦️'],
  55: ['大毛毛雨', '🌧️', '🌧️'],
  56: ['冻毛毛雨', '🌧️', '🌧️'],
  57: ['强冻毛毛雨', '🌧️', '🌧️'],
  61: ['小雨', '🌧️', '🌧️'],
  63: ['中雨', '🌧️', '🌧️'],
  65: ['大雨', '🌧️', '🌧️'],
  66: ['冻雨', '🌧️', '🌧️'],
  67: ['强冻雨', '🌧️', '🌧️'],
  71: ['小雪', '🌨️', '🌨️'],
  73: ['中雪', '🌨️', '🌨️'],
  75: ['大雪', '❄️', '❄️'],
  77: ['米雪', '🌨️', '🌨️'],
  80: ['小阵雨', '🌦️', '🌦️'],
  81: ['阵雨', '🌧️', '🌧️'],
  82: ['强阵雨', '⛈️', '⛈️'],
  85: ['小阵雪', '🌨️', '🌨️'],
  86: ['强阵雪', '❄️', '❄️'],
  95: ['雷暴', '⛈️', '⛈️'],
  96: ['雷暴伴小冰雹', '⛈️', '⛈️'],
  99: ['雷暴伴大冰雹', '⛈️', '⛈️'],
};

export function describeWeather(code, isDay = true) {
  const entry = WEATHER_CODES[Number(code)] ?? ['未知天气', '🌡️', '🌡️'];
  return {
    label: entry[0],
    icon: isDay ? entry[1] : entry[2],
  };
}

export function weatherTheme(code, isDay = true) {
  const value = Number(code);
  if (value === 0 || value === 1) return isDay ? 'clear' : 'night';
  if ([2, 3, 45, 48].includes(value)) return 'cloudy';
  if ([71, 73, 75, 77, 85, 86].includes(value)) return 'snow';
  if ([95, 96, 99].includes(value)) return 'storm';
  if (value >= 51) return 'rain';
  return isDay ? 'clear' : 'night';
}

const WIND_DIRECTIONS = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];

export function windDirectionText(degrees) {
  if (!Number.isFinite(degrees)) return '风向未知';
  const index = Math.round((((degrees % 360) + 360) % 360) / 45) % 8;
  return WIND_DIRECTIONS[index];
}

export function europeanAqiCategory(value) {
  if (!Number.isFinite(value)) return '未知';
  if (value <= 20) return '优';
  if (value <= 40) return '良';
  if (value <= 60) return '中等';
  if (value <= 80) return '较差';
  if (value <= 100) return '很差';
  return '极差';
}

export function usAqiCategory(value) {
  if (!Number.isFinite(value)) return '未知';
  if (value <= 50) return '优';
  if (value <= 100) return '良';
  if (value <= 150) return '轻度污染';
  if (value <= 200) return '中度污染';
  if (value <= 300) return '重度污染';
  return '严重污染';
}

export function aqiTone(value) {
  if (!Number.isFinite(value)) return 'unknown';
  if (value <= 50) return 'good';
  if (value <= 100) return 'fair';
  if (value <= 150) return 'poor';
  return 'bad';
}

export function uvCategory(value) {
  if (!Number.isFinite(value)) return '未知';
  if (value < 3) return '低';
  if (value < 6) return '中等';
  if (value < 8) return '高';
  if (value < 11) return '很高';
  return '极高';
}

export function round(value, digits = 1) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const factor = 10 ** digits;
  return Math.round(number * factor) / factor;
}

export function formatNumber(value, digits = 1, fallback = '—') {
  const rounded = round(value, digits);
  if (rounded === null) return fallback;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(digits);
}

export function formatTemperature(value, digits = 1) {
  const text = formatNumber(value, digits);
  return text === '—' ? text : `${text}℃`;
}

export function formatClock(isoTime) {
  if (typeof isoTime !== 'string') return '—';
  const match = isoTime.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : isoTime;
}

export function formatDateLabel(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateString));
  if (!match) return String(dateString ?? '—');

  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][
    new Date(`${dateString}T12:00:00Z`).getUTCDay()
  ];
  return `${Number(match[2])}月${Number(match[3])}日（${weekday}）`;
}

export function dayLength(sunrise, sunset) {
  if (!sunrise || !sunset) return null;
  const start = new Date(sunrise).getTime();
  const end = new Date(sunset).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const minutes = Math.round((end - start) / 60_000);
  return `${Math.floor(minutes / 60)}小时${minutes % 60}分`;
}
