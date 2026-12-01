import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logDirectory = process.env.LOG_DIR
  ? path.resolve(process.env.LOG_DIR)
  : path.join(projectRoot, 'logs');

const MAX_RECENT_LOGS = 200;
const recent = [];
let writeQueue = Promise.resolve();
let directoryReady = false;

function ensureDirectory() {
  if (directoryReady) return Promise.resolve();
  directoryReady = mkdir(logDirectory, { recursive: true }).catch((error) => {
    directoryReady = false;
    console.error('无法创建日志目录：', error.message);
  });
  return directoryReady;
}

function dailyFile() {
  return path.join(logDirectory, `app-${new Date().toISOString().slice(0, 10)}.log`);
}

function serializeError(error) {
  if (!error) return null;
  if (typeof error === 'string') return { message: error };

  return {
    name: error.name ?? 'Error',
    message: error.message ?? String(error),
    code: error.code,
    stack: typeof error.stack === 'string' ? error.stack.slice(0, 8_000) : undefined,
    cause: error.cause
      ? {
          name: error.cause.name,
          message: error.cause.message,
          code: error.cause.code,
        }
      : undefined,
  };
}

function write(level, event, fields = {}) {
  const record = {
    time: new Date().toISOString(),
    level,
    event,
    ...fields,
  };

  if (level === 'warn' || level === 'error') {
    recent.push(record);
    if (recent.length > MAX_RECENT_LOGS) recent.shift();
  }

  const consoleLine = `[${record.time}] ${level.toUpperCase()} ${event}${fields.requestId ? ` (${fields.requestId})` : ''}`;
  if (level === 'error') {
    console.error(consoleLine, fields.error?.message ?? '');
  } else if (level === 'warn') {
    console.warn(consoleLine, fields.message ?? '');
  } else {
    console.log(consoleLine);
  }

  writeQueue = writeQueue
    .then(async () => {
      await ensureDirectory();
      await appendFile(dailyFile(), `${JSON.stringify(record)}\n`, 'utf8');
    })
    .catch((error) => {
      console.error('写入日志失败：', error.message);
    });

  return record;
}

export const logger = {
  info(event, fields) {
    return write('info', event, fields);
  },
  warn(event, fields) {
    return write('warn', event, fields);
  },
  error(event, fields) {
    return write('error', event, fields);
  },
  serializeError,
  getRecent(limit = 50) {
    return recent.slice(-Math.max(1, Math.min(limit, MAX_RECENT_LOGS))).reverse();
  },
  getLogFile() {
    return path.relative(projectRoot, dailyFile()).split(path.sep).join('/');
  },
  getDirectory() {
    return logDirectory;
  },
};
