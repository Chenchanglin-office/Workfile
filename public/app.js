(() => {
  'use strict';

  const LAST_CITY_KEY = 'weather-chat:last-city';
  const REQUEST_TIMEOUT_MS = 45_000;
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  const refs = {
    serviceStatus: document.getElementById('serviceStatus'),
    serviceStatusText: document.getElementById('serviceStatusText'),
    chatScroll: document.getElementById('chatScroll'),
    messages: document.getElementById('messages'),
    chatForm: document.getElementById('chatForm'),
    messageInput: document.getElementById('messageInput'),
    sendButton: document.getElementById('sendButton'),
    contextCard: document.getElementById('contextCard'),
    contextCity: document.getElementById('contextCity'),
    contextHint: document.getElementById('contextHint'),
    clearContext: document.getElementById('clearContext'),
    openDeveloperLogs: document.getElementById('openDeveloperLogs'),
    developerDialog: document.getElementById('developerDialog'),
    developerLogFile: document.getElementById('developerLogFile'),
    developerLogList: document.getElementById('developerLogList'),
    developerMeta: document.getElementById('developerMeta'),
    refreshDeveloperLogs: document.getElementById('refreshDeveloperLogs'),
    copyDeveloperLogs: document.getElementById('copyDeveloperLogs'),
    toast: document.getElementById('toast'),
  };

  const state = {
    busy: false,
    lastCity: readStoredCity(),
    logsPayload: null,
    toastTimer: null,
    reportedErrors: new Set(),
    offlineToastShown: false,
  };

  class ChatError extends Error {
    constructor(message, { code = 'CHAT_ERROR', requestId = null, retryable = false } = {}) {
      super(message);
      this.name = 'ChatError';
      this.code = code;
      this.requestId = requestId;
      this.retryable = retryable;
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function readStoredCity() {
    try {
      const value = window.localStorage.getItem(LAST_CITY_KEY);
      return typeof value === 'string' && value.length >= 2 && value.length <= 80 ? value : '';
    } catch {
      return '';
    }
  }

  function storeCity(city) {
    try {
      if (city) window.localStorage.setItem(LAST_CITY_KEY, city);
      else window.localStorage.removeItem(LAST_CITY_KEY);
    } catch {
      // 浏览器禁用存储时不阻塞对话。
    }
  }

  function isNumeric(value) {
    return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  }

  function formatNumber(value, digits = 1, fallback = '—') {
    if (!isNumeric(value)) return fallback;
    const number = Number(value);
    const factor = 10 ** digits;
    const rounded = Math.round(number * factor) / factor;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(digits);
  }

  function formatTemperature(value, digits = 1) {
    const text = formatNumber(value, digits);
    return text === '—' ? text : `${text}℃`;
  }

  function formatDegree(value, digits = 1) {
    const text = formatNumber(value, digits);
    return text === '—' ? text : `${text}°`;
  }

  function formatClock(isoTime) {
    if (typeof isoTime !== 'string') return '—';
    const match = isoTime.match(/T(\d{2}:\d{2})/);
    return match ? match[1] : isoTime;
  }

  function formatDateLabel(dateString) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString))) return String(dateString || '—');
    const date = new Date(`${dateString}T12:00:00`);
    if (Number.isNaN(date.getTime())) return dateString;
    return `${date.getMonth() + 1}月${date.getDate()}日（${WEEKDAYS[date.getDay()]}）`;
  }

  function formatWeekBlock(dateString) {
    const date = new Date(`${dateString}T12:00:00`);
    if (Number.isNaN(date.getTime())) return { main: dateString, sub: '' };
    return {
      main: `${date.getMonth() + 1}/${date.getDate()}`,
      sub: WEEKDAYS[date.getDay()],
    };
  }

  function formatLocalTime(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }

  function formatLogTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function uvCategory(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '未知';
    if (number < 3) return '低';
    if (number < 6) return '中等';
    if (number < 8) return '高';
    if (number < 11) return '很高';
    return '极高';
  }

  function aqiTone(value, standard) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 'unknown';
    if (String(standard).toUpperCase().includes('US')) {
      if (number <= 50) return 'good';
      if (number <= 100) return 'fair';
      if (number <= 150) return 'poor';
      return 'bad';
    }
    if (number <= 20) return 'good';
    if (number <= 40) return 'fair';
    if (number <= 80) return 'poor';
    return 'bad';
  }

  function windDirectionText(degrees) {
    if (!Number.isFinite(Number(degrees))) return '风向未知';
    const directions = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
    const index = Math.round((((Number(degrees) % 360) + 360) % 360) / 45) % 8;
    return directions[index];
  }

  function weatherTheme(code, isDay = true) {
    const value = Number(code);
    if (value === 0 || value === 1) return isDay ? 'clear' : 'night';
    if ([2, 3, 45, 48].includes(value)) return 'cloudy';
    if ([71, 73, 75, 77, 85, 86].includes(value)) return 'snow';
    if ([95, 96, 99].includes(value)) return 'storm';
    if (value >= 51) return 'rain';
    return isDay ? 'clear' : 'night';
  }

  function dayLength(sunrise, sunset) {
    if (!sunrise || !sunset) return '';
    const start = new Date(sunrise).getTime();
    const end = new Date(sunset).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '';
    const minutes = Math.round((end - start) / 60_000);
    return `${Math.floor(minutes / 60)}小时${minutes % 60}分`;
  }

  function scrollToBottom() {
    window.requestAnimationFrame(() => {
      refs.chatScroll.scrollTo({ top: refs.chatScroll.scrollHeight, behavior: 'smooth' });
    });
  }

  function appendTime(content) {
    content.append(element('span', 'message-time', formatLocalTime(new Date())));
  }

  function createMessageShell(type, avatarText) {
    const article = element('article', `message ${type}`);
    const avatar = element('div', 'avatar', avatarText);
    avatar.setAttribute('aria-hidden', 'true');
    const content = element('div', 'message-content');
    article.append(avatar, content);
    return { article, content };
  }

  function addUserMessage(text) {
    const { article, content } = createMessageShell('message-user', '你');
    const bubble = element('div', 'bubble', text);
    content.append(bubble);
    appendTime(content);
    refs.messages.append(article);
    scrollToBottom();
  }

  function addLoadingMessage() {
    const { article, content } = createMessageShell('message-assistant message-loading', '☁️');
    article.setAttribute('aria-label', '正在查询天气');
    const bubble = element('div', 'bubble');
    const dots = element('span', 'typing-dots');
    dots.setAttribute('aria-hidden', 'true');
    dots.append(element('i'), element('i'), element('i'));
    bubble.append(dots, element('span', '', '正在查天气，稍等一下…'));
    content.append(bubble);
    refs.messages.append(article);
    scrollToBottom();
    return article;
  }

  function addAssistantMessage(data) {
    const { article, content } = createMessageShell('message-assistant', '☁️');
    const bubble = element('div', 'bubble', data.reply || '天气数据已经取回来了。');
    content.append(bubble);

    if (data.card) content.append(renderWeatherCard(data.card));

    if (Array.isArray(data.suggestions) && data.suggestions.length) {
      const suggestions = element('div', 'suggestions');
      for (const suggestion of data.suggestions.slice(0, 4)) {
        const button = element('button', 'suggestion-button', suggestion);
        button.type = 'button';
        button.dataset.prompt = suggestion;
        suggestions.append(button);
      }
      content.append(suggestions);
    }

    appendTime(content);
    refs.messages.append(article);
    scrollToBottom();
  }

  function addErrorMessage(error, originalText) {
    const { article, content } = createMessageShell('message-assistant message-error', '!');
    const bubble = element('div', 'bubble');
    const head = element('div', 'error-head');
    head.append(element('span', '', '⚠'), element('span', '', '请求没有完成'));
    bubble.append(head, element('p', '', error.message));

    if (error.code) bubble.append(element('code', 'error-code', `错误代码：${error.code}`));
    if (error.requestId) {
      bubble.append(element('code', 'error-code', `错误编号：${error.requestId}`));
    }

    const actions = element('div', 'error-actions');
    const logsButton = element('button', '', '查看开发者日志');
    logsButton.type = 'button';
    logsButton.dataset.action = 'open-logs';
    actions.append(logsButton);

    if (error.requestId) {
      const copyButton = element('button', '', '复制错误编号');
      copyButton.type = 'button';
      copyButton.dataset.action = 'copy-request';
      copyButton.dataset.requestId = error.requestId;
      actions.append(copyButton);
    }

    if (originalText) {
      const editButton = element('button', '', '重新编辑');
      editButton.type = 'button';
      editButton.dataset.action = 'edit-message';
      editButton.dataset.message = originalText;
      actions.append(editButton);
    }

    bubble.append(actions);
    content.append(bubble);
    appendTime(content);
    refs.messages.append(article);
    scrollToBottom();
  }

  function addCardHead(card, subtitle) {
    const head = element('div', 'wc-head');
    const place = element('div', 'wc-place');
    place.append(
      element('span', 'wc-city', card.place?.name || '当地'),
      element('span', 'wc-updated', subtitle),
    );
    head.append(place, element('span', 'wc-source', 'OPEN-METEO'));
    return head;
  }

  function addStat(container, label, value) {
    const stat = element('div', 'wc-stat');
    stat.append(element('span', 'wc-stat-label', label), element('span', 'wc-stat-value', value));
    container.append(stat);
  }

  function renderAir(card, currentLabel = '空气质量') {
    if (!card.air) return null;
    const air = card.air;
    const tone = aqiTone(air.aqi, air.standard);
    const row = element('div', 'wc-air');
    row.append(element('span', 'wc-air-label', currentLabel));
    const value = element(
      'span',
      `wc-air-value tone-${tone}`,
      `${air.category || '未知'}${air.aqi !== null && air.aqi !== undefined ? ` · ${formatNumber(air.aqi, 0)}` : ''}`,
    );
    row.append(value);

    const details = [`${air.standard || 'AQI'}`];
    if (air.pm25 !== null && air.pm25 !== undefined) details.push(`PM2.5 ${formatNumber(air.pm25)} μg/m³`);
    if (air.pm10 !== null && air.pm10 !== undefined) details.push(`PM10 ${formatNumber(air.pm10)} μg/m³`);
    row.append(element('span', 'wc-air-detail', details.join(' · ')));
    return row;
  }

  function renderHourly(card) {
    const hours = Array.isArray(card.hourly) ? card.hourly.slice(0, 12) : [];
    if (!hours.length) return null;

    const section = element('div', 'wc-section');
    const head = element('div', 'wc-section-head');
    head.append(
      element(
        'span',
        'wc-section-title',
        card.period ? `${card.period.label}逐小时` : '未来 12 小时',
      ),
      element('span', 'wc-section-note', '降雨概率'),
    );
    section.append(head);

    const strip = element('div', 'wc-hourly');
    for (const hour of hours) {
      const item = element('div', 'wc-hour');
      item.append(element('span', 'wc-hour-time', formatClock(hour.time)));
      item.append(element('span', 'wc-hour-icon', hour.icon || '·'));
      item.append(element('span', 'wc-hour-temp', formatDegree(hour.temperature, 0)));
      if (hour.precipitationProbability !== null && hour.precipitationProbability !== undefined) {
        item.append(
          element('span', 'wc-hour-rain', `雨 ${formatNumber(hour.precipitationProbability, 0)}%`),
        );
      }
      strip.append(item);
    }
    section.append(strip);
    return section;
  }

  function renderWarnings(card) {
    if (!Array.isArray(card.warnings) || card.warnings.length === 0) return null;
    const fragment = document.createDocumentFragment();
    for (const warning of card.warnings) {
      if (warning?.message) fragment.append(element('div', 'wc-notice', warning.message));
    }
    return fragment;
  }

  function renderFoot(card) {
    const foot = element('div', 'wc-foot');
    const source = card.source || {
      name: 'Open-Meteo',
      url: 'https://open-meteo.com/',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    };

    const left = element('span');
    left.append('数据：');
    const sourceLink = element('a', '', source.name || 'Open-Meteo');
    sourceLink.href = source.url || 'https://open-meteo.com/';
    sourceLink.target = '_blank';
    sourceLink.rel = 'noopener noreferrer';
    left.append(sourceLink, ' · ');
    const licenseLink = element('a', '', source.license || 'CC BY 4.0');
    licenseLink.href = source.licenseUrl || 'https://creativecommons.org/licenses/by/4.0/';
    licenseLink.target = '_blank';
    licenseLink.rel = 'noopener noreferrer';
    left.append(licenseLink);

    let rightText = '';
    if (card.mode === 'current' && card.current?.time) {
      rightText = `观测 ${formatClock(card.current.time)}（当地时间）`;
    } else if (card.mode === 'day' && card.day?.date) {
      rightText = `预报 ${formatDateLabel(card.day.date)}`;
    } else if (card.mode === 'week') {
      rightText = '未来 7 天预报';
    }

    foot.append(left, element('span', '', rightText));
    return foot;
  }

  function renderCurrentCard(card) {
    const current = card.current || {};
    const hero = element('div', 'wc-hero');
    hero.append(element('div', 'wc-icon', current.icon || '🌡️'));

    const middle = element('div');
    const tempLine = element('div', 'wc-temp-line');
    tempLine.append(
      element('span', 'wc-temp', formatNumber(current.temperature)),
      element('span', 'wc-unit', '℃'),
    );
    middle.append(tempLine);
    const desc = element('div', 'wc-desc', current.description || '天气');
    if (current.isDay === false) desc.append(element('span', '', ' · 夜间'));
    middle.append(desc);
    hero.append(middle);

    const right = element('div', 'wc-hero-right');
    right.append(
      element('span', 'wc-range-label', '今日高 / 低'),
      element(
        'div',
        'wc-range',
        `${formatDegree(current.high)} / ${formatDegree(current.low)}`,
      ),
    );
    hero.append(right);

    const stats = element('div', 'wc-stats');
    addStat(stats, '体感', formatTemperature(current.apparentTemperature));
    addStat(stats, '湿度', `${formatNumber(current.humidity, 0)}%`);
    addStat(
      stats,
      '风',
      `${current.windDirectionText || windDirectionText(current.windDirection)} ${formatNumber(
        current.windSpeed,
      )} m/s`,
    );
    addStat(stats, '紫外线', `${formatNumber(current.uvIndex)} ${uvCategory(current.uvIndex)}`);
    addStat(stats, '能见度', `${formatNumber(current.visibilityKm)} km`);
    addStat(stats, '气压', `${formatNumber(current.pressure, 0)} hPa`);

    const fragment = document.createDocumentFragment();
    fragment.append(hero, stats);

    const air = renderAir(card);
    if (air) fragment.append(air);
    const hourly = renderHourly(card);
    if (hourly) fragment.append(hourly);
    return fragment;
  }

  function renderDayCard(card) {
    const day = card.day || {};
    const hero = element('div', 'wc-hero');
    hero.append(element('div', 'wc-icon', day.icon || '🌡️'));

    const middle = element('div');
    const tempLine = element('div', 'wc-temp-line');
    tempLine.append(
      element('span', 'wc-temp', formatNumber(day.temperatureMax)),
      element('span', 'wc-unit', '℃'),
    );
    middle.append(tempLine);
    middle.append(element('div', 'wc-desc', day.description || '天气'));
    if (card.period) {
      middle.append(
        element(
          'span',
          'wc-period',
          `${card.period.label} · ${card.period.timeRange || ''}`.trim(),
        ),
      );
    }
    hero.append(middle);

    const right = element('div', 'wc-hero-right');
    right.append(
      element('span', 'wc-range-label', '最低'),
      element('div', 'wc-range', formatDegree(day.temperatureMin)),
    );
    hero.append(right);

    const stats = element('div', 'wc-stats');
    addStat(
      stats,
      '体感',
      `${formatDegree(day.apparentTemperatureMin)} – ${formatDegree(day.apparentTemperatureMax)}`,
    );
    addStat(stats, '降雨概率', `${formatNumber(day.precipitationProbabilityMax, 0)}%`);
    addStat(stats, '降水量', `${formatNumber(day.precipitationSum)} mm`);
    addStat(stats, '紫外线', `${formatNumber(day.uvIndexMax)} ${uvCategory(day.uvIndexMax)}`);
    addStat(stats, '最大风速', `${formatNumber(day.windSpeedMax)} m/s`);
    addStat(stats, '主导风向', windDirectionText(day.windDirectionDominant));

    const details = element('div', 'wc-details');
    const sunrise = element('div', 'wc-detail');
    sunrise.append(element('span', '', '日出'), element('strong', '', formatClock(day.sunrise)));
    const sunset = element('div', 'wc-detail');
    sunset.append(element('span', '', '日落'), element('strong', '', formatClock(day.sunset)));
    const daylight = element('div', 'wc-detail');
    daylight.append(
      element('span', '', '白天时长'),
      element('strong', '', dayLength(day.sunrise, day.sunset) || '—'),
    );
    const gust = element('div', 'wc-detail');
    gust.append(
      element('span', '', '最大阵风'),
      element('strong', '', `${formatNumber(day.windGustMax)} m/s`),
    );
    details.append(sunrise, sunset, daylight, gust);

    const fragment = document.createDocumentFragment();
    fragment.append(hero, stats, details);

    const air = renderAir(card, '空气质量（当前）');
    if (air) fragment.append(air);
    const hourly = renderHourly(card);
    if (hourly) fragment.append(hourly);
    return fragment;
  }

  function renderWeekCard(card) {
    const days = Array.isArray(card.week) ? card.week : [];
    if (!days.length) return element('div', 'wc-empty', '暂时没有 7 天预报。');

    const temperatures = days
      .flatMap((day) => [day.temperatureMin, day.temperatureMax])
      .filter(isNumeric)
      .map(Number);
    const min = temperatures.length ? Math.min(...temperatures) : null;
    const max = temperatures.length ? Math.max(...temperatures) : null;

    const summary = element('div', 'wc-week-range');
    summary.append(
      element('span', '', '未来 7 天'),
      element('strong', '', `${formatDegree(min)} – ${formatDegree(max)}`),
    );

    const list = element('div', 'week-list');
    for (const day of days) {
      const row = element('div', 'week-row');
      const dateBlock = formatWeekBlock(day.date);
      const date = element('div', 'week-date');
      date.append(dateBlock.main, element('small', '', dateBlock.sub));

      const weather = element('div', 'week-weather');
      weather.append(element('span', 'week-icon', day.icon || '·'));
      weather.append(element('span', 'week-desc', day.description || '—'));

      const rain = element('div', 'week-rain');
      const probability = Number(day.precipitationProbabilityMax);
      if (isNumeric(day.precipitationProbabilityMax)) {
        const bar = element('span', 'week-rain-bar');
        const level = probability >= 75 ? 4 : probability >= 50 ? 3 : probability >= 25 ? 2 : 1;
        bar.append(element('i', `week-rain-fill rain-fill-${level}`));
        rain.append(bar, element('span', '', `${formatNumber(probability, 0)}%`));
      } else {
        rain.append(element('span', '', '—'));
      }

      const temp = element('div', 'week-temp');
      temp.append(
        `${formatDegree(day.temperatureMax)} `,
        element('span', '', `/ ${formatDegree(day.temperatureMin)}`),
      );

      row.append(date, weather, rain, temp);
      list.append(row);
    }

    const fragment = document.createDocumentFragment();
    fragment.append(summary, list);
    return fragment;
  }

  function renderWeatherCard(card) {
    const wrapper = element('div', 'weather-card');
    const themeSource =
      card.mode === 'current'
        ? { code: card.current?.weatherCode, isDay: card.current?.isDay }
        : { code: card.day?.weatherCode ?? card.week?.[0]?.weatherCode, isDay: true };
    wrapper.classList.add(`theme-${weatherTheme(themeSource.code, themeSource.isDay !== false)}`);

    const subtitle =
      card.mode === 'current'
        ? `观测 ${formatClock(card.current?.time)}`
        : card.mode === 'day'
          ? formatDateLabel(card.day?.date)
          : '未来 7 天';
    wrapper.append(addCardHead(card, subtitle));

    if (card.mode === 'week') {
      wrapper.append(renderWeekCard(card));
    } else if (card.mode === 'day') {
      wrapper.append(renderDayCard(card));
    } else {
      wrapper.append(renderCurrentCard(card));
    }

    const warnings = renderWarnings(card);
    if (warnings) wrapper.append(warnings);
    wrapper.append(renderFoot(card));
    return wrapper;
  }

  function autoGrow() {
    const input = refs.messageInput;
    const width = window.innerWidth < 620 ? 22 : 42;
    const lines = input.value.split('\n').length;
    const wrapped = Math.ceil(input.value.length / width);
    input.rows = Math.max(1, Math.min(6, lines, wrapped));
  }

  function updateComposer() {
    const hasText = refs.messageInput.value.trim().length > 0;
    refs.sendButton.disabled = state.busy || !hasText;
    refs.chatForm.setAttribute('aria-busy', String(state.busy));
    refs.messages.setAttribute('aria-busy', String(state.busy));
    refs.sendButton.title = state.busy ? '正在查天气，请稍候' : '发送消息';
  }

  function setServiceStatus(status, text) {
    refs.serviceStatus.dataset.state = status;
    refs.serviceStatusText.textContent = text;
  }

  async function checkService() {
    setServiceStatus('checking', '检查服务中');
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4_000);
    try {
      const response = await fetch('/api/health', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data?.ok) throw new Error('服务未就绪');
      setServiceStatus('online', '本地服务在线');
    } catch {
      setServiceStatus('offline', '本地服务离线');
      if (!state.offlineToastShown) {
        state.offlineToastShown = true;
        showToast('本地服务未连接。请确认已运行 node server.js。', 5_500);
      }
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function updateContext() {
    const hasCity = Boolean(state.lastCity);
    refs.contextCard.hidden = !hasCity;
    if (hasCity) {
      refs.contextCity.textContent = state.lastCity;
      refs.contextHint.textContent = `已记住 ${state.lastCity}，接着问“明天呢”就行。`;
    }
  }

  function clearContext() {
    state.lastCity = '';
    storeCity('');
    updateContext();
    showToast('已清除城市上下文。');
  }

  function normalizeError(error) {
    if (error instanceof ChatError) return error;
    if (error?.name === 'AbortError') {
      return new ChatError('请求等太久了，天气服务可能有点慢。稍后再试一次吧。', {
        code: 'REQUEST_TIMEOUT',
        retryable: true,
      });
    }
    if (error instanceof TypeError) {
      return new ChatError('没能连上本地服务。请确认 Weather Chat 服务还在运行。', {
        code: 'NETWORK_ERROR',
        retryable: true,
      });
    }
    return new ChatError('页面处理回复时出了点问题，错误已经记录到开发者日志。', {
      code: 'CLIENT_ERROR',
      retryable: true,
    });
  }

  async function sendMessage(rawText) {
    const message = String(rawText ?? '').trim();
    if (!message || state.busy) return;
    if (message.length > 500) {
      showToast('消息太长了，请控制在 500 字以内。');
      return;
    }

    state.busy = true;
    addUserMessage(message);
    refs.messageInput.value = '';
    autoGrow();
    updateComposer();
    const loading = addLoadingMessage();

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let reportUnexpected = false;

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          message,
          ...(state.lastCity ? { city: state.lastCity } : {}),
        }),
        signal: controller.signal,
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        const error = payload?.error;
        throw new ChatError(error?.message || `服务返回了异常状态（HTTP ${response.status}）。`, {
          code: error?.code || `HTTP_${response.status}`,
          requestId: error?.requestId || payload?.requestId || null,
          retryable: Boolean(error?.retryable),
        });
      }

      loading.remove();
      addAssistantMessage(payload);

      if (payload.city) {
        state.lastCity = payload.city;
        storeCity(payload.city);
        updateContext();
      }
    } catch (error) {
      if (loading.isConnected) loading.remove();
      const normalized = normalizeError(error);
      addErrorMessage(normalized, message);
      reportUnexpected =
        !(error instanceof ChatError) &&
        error?.name !== 'AbortError' &&
        !(error instanceof TypeError);
      if (reportUnexpected) reportClientError(error, 'chat');
    } finally {
      window.clearTimeout(timeout);
      state.busy = false;
      updateComposer();
      scrollToBottom();
      if (window.matchMedia('(min-width: 900px)').matches) {
        refs.messageInput.focus({ preventScroll: true });
      }
    }
  }

  function showToast(message, duration = 2_800) {
    window.clearTimeout(state.toastTimer);
    refs.toast.textContent = message;
    refs.toast.hidden = false;
    state.toastTimer = window.setTimeout(() => {
      refs.toast.hidden = true;
    }, duration);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const textarea = element('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.className = 'sr-only';
      document.body.append(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      textarea.remove();
      return copied;
    }
  }

  function reportClientError(error, source = 'runtime') {
    const message = String(error?.message || error || '未知前端错误').slice(0, 2_000);
    const stack = typeof error?.stack === 'string' ? error.stack.slice(0, 8_000) : '';
    const signature = `${message}|${source}`;
    if (state.reportedErrors.has(signature)) return;
    state.reportedErrors.add(signature);

    fetch('/api/developer/client-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message,
        stack,
        source,
        url: window.location.href,
        line: null,
        column: null,
      }),
      keepalive: true,
    }).catch(() => {});
  }

  function installErrorReporting() {
    window.addEventListener('error', (event) => {
      if (!event.error) return;
      reportClientError(event.error, event.filename || 'window');
    });

    window.addEventListener('unhandledrejection', (event) => {
      if (event.reason) reportClientError(event.reason, 'unhandledrejection');
    });
  }

  function renderDeveloperLogs(logs) {
    refs.developerLogList.replaceChildren();
    if (!logs.length) {
      refs.developerLogList.append(
        element('div', 'dev-empty', '暂时没有告警或错误。Weather Chat 运行得很稳。'),
      );
      return;
    }

    for (const record of logs) {
      const level = record.level === 'error' ? 'error' : 'warn';
      const item = element('article', `log-item level-${level}`);
      const head = element('div', 'log-head');
      head.append(
        element('span', 'log-level', level === 'error' ? 'error' : 'warn'),
        element('span', 'log-event', record.event || 'unknown'),
        element('span', 'log-time', formatLogTime(record.time)),
      );

      const detail = record.error || {};
      const message =
        record.message || detail.message || (record.event ? '没有附加说明。' : '未知错误。');
      item.append(head, element('p', 'log-message', message));

      const meta = element('div', 'log-meta');
      const metaPairs = [
        ['requestId', record.requestId],
        ['code', record.code || detail.code],
        ['city', record.city],
        ['status', record.status],
        ['durationMs', record.durationMs],
      ];
      for (const [key, value] of metaPairs) {
        if (value === null || value === undefined || value === '') continue;
        const span = element('span', '', `${key} `);
        span.append(element('code', '', String(value)));
        meta.append(span);
      }
      if (meta.childElementCount) item.append(meta);

      const stack = detail.stack || record.stack;
      if (stack) {
        const stackBody = element('details', 'log-stack');
        stackBody.append(element('summary', '', '查看堆栈'));
        stackBody.append(element('pre', '', stack));
        item.append(stackBody);
      }

      refs.developerLogList.append(item);
    }
  }

  async function loadDeveloperLogs() {
    refs.developerLogList.replaceChildren(element('div', 'dev-empty', '正在读取本机日志…'));
    try {
      const response = await fetch('/api/developer/logs?limit=50', { cache: 'no-store' });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error?.message || `HTTP ${response.status}`);
      }

      state.logsPayload = payload;
      refs.developerLogFile.textContent = payload.logFile || '—';
      refs.developerLogFile.title = payload.logDirectory || '';
      refs.developerMeta.textContent =
        `日志 ${payload.logs?.length ?? 0} 条 · 服务已运行 ${Math.round(
          Number(payload.uptimeSeconds) || 0,
        )} 秒 · 读取于 ${formatLocalTime(payload.now)}`;
      renderDeveloperLogs(Array.isArray(payload.logs) ? payload.logs : []);
    } catch (error) {
      refs.developerLogFile.textContent = '—';
      refs.developerMeta.textContent = '日志读取失败';
      refs.developerLogList.replaceChildren(
        element('div', 'dev-empty', `无法读取开发者日志：${error.message}`),
      );
    }
  }

  function openDeveloperLogs() {
    if (typeof refs.developerDialog.showModal === 'function') {
      if (!refs.developerDialog.open) refs.developerDialog.showModal();
    } else {
      refs.developerDialog.setAttribute('open', '');
    }
    loadDeveloperLogs();
  }

  function closeDeveloperLogs() {
    if (typeof refs.developerDialog.close === 'function') refs.developerDialog.close();
    else refs.developerDialog.removeAttribute('open');
  }

  async function copyDeveloperLogs() {
    if (!state.logsPayload) await loadDeveloperLogs();
    const payload = {
      generatedAt: new Date().toISOString(),
      page: window.location.href,
      userAgent: navigator.userAgent,
      logFile: state.logsPayload?.logFile ?? null,
      logDirectory: state.logsPayload?.logDirectory ?? null,
      logs: state.logsPayload?.logs ?? [],
    };
    const copied = await copyText(JSON.stringify(payload, null, 2));
    showToast(copied ? '诊断信息已复制，可以发给开发人员了。' : '复制失败，请手动查看日志文件。');
  }

  function bindEvents() {
    refs.chatForm.addEventListener('submit', (event) => {
      event.preventDefault();
      sendMessage(refs.messageInput.value);
    });

    refs.messageInput.addEventListener('input', () => {
      autoGrow();
      updateComposer();
    });

    refs.messageInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      refs.chatForm.requestSubmit();
    });

    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const prompt = target.closest('[data-prompt]');
      if (prompt) {
        event.preventDefault();
        sendMessage(prompt.dataset.prompt);
        return;
      }

      const action = target.closest('[data-action]');
      if (!action) return;

      if (action.dataset.action === 'open-logs') {
        openDeveloperLogs();
      } else if (action.dataset.action === 'copy-request') {
        copyText(action.dataset.requestId || '').then((copied) => {
          showToast(copied ? '错误编号已复制。' : '复制失败，请手动复制错误编号。');
        });
      } else if (action.dataset.action === 'edit-message') {
        refs.messageInput.value = action.dataset.message || '';
        autoGrow();
        updateComposer();
        refs.messageInput.focus();
      }
    });

    refs.clearContext.addEventListener('click', clearContext);
    refs.openDeveloperLogs.addEventListener('click', openDeveloperLogs);
    refs.refreshDeveloperLogs.addEventListener('click', loadDeveloperLogs);
    refs.copyDeveloperLogs.addEventListener('click', copyDeveloperLogs);

    document.querySelectorAll('[data-close-dialog]').forEach((button) => {
      button.addEventListener('click', closeDeveloperLogs);
    });

    refs.developerDialog.addEventListener('click', (event) => {
      if (event.target === refs.developerDialog) closeDeveloperLogs();
    });

    window.addEventListener('online', checkService);
    window.addEventListener('offline', () => setServiceStatus('offline', '网络已断开'));
    window.addEventListener('resize', autoGrow);
  }

  function init() {
    if (!refs.messages || !refs.chatForm) return;
    bindEvents();
    installErrorReporting();
    updateContext();
    updateComposer();
    autoGrow();
    checkService();

    if (window.matchMedia('(min-width: 900px)').matches) {
      refs.messageInput.focus({ preventScroll: true });
    }
  }

  init();
})();
