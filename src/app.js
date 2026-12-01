import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AppError, ValidationError } from './errors.js';
import { logger } from './logger.js';
import { createChatReply } from './reply.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(projectRoot, 'public');
const MAX_BODY_BYTES = 16 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; " +
    "connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'permissions-policy': 'geolocation=(), microphone=(), camera=()',
  'cross-origin-opener-policy': 'same-origin',
};

function sendJson(response, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  response.end(body);
}

function sendEmpty(response, status, extraHeaders = {}) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  response.end();
}

function isLoopback(request) {
  const address = request.socket.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function methodNotAllowed(response, allow, requestId) {
  sendJson(
    response,
    405,
    {
      ok: false,
      error: {
        code: 'METHOD_NOT_ALLOWED',
        message: `只支持 ${allow} 请求。`,
        requestId,
      },
    },
    { allow },
  );
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];

    request.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        settled = true;
        reject(
          new AppError('请求内容太大了。', {
            code: 'PAYLOAD_TOO_LARGE',
            status: 413,
            expose: true,
          }),
        );
        return;
      }
      chunks.push(chunk);
    });

    request.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        reject(new ValidationError('请求内容不能为空。', 'EMPTY_BODY'));
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new ValidationError('请求格式不正确。', 'INVALID_BODY'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new ValidationError('请求内容不是合法的 JSON。', 'INVALID_JSON'));
      }
    });

    request.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function errorPayload(error, requestId) {
  const known = error instanceof AppError;
  const status = known ? error.status : 500;
  const message = known && error.expose ? error.message : '服务遇到了一个未预期的问题，请稍后重试。';
  return {
    status,
    body: {
      ok: false,
      error: {
        code: known ? error.code : 'INTERNAL_ERROR',
        message,
        requestId,
        retryable: known ? Boolean(error.retryable) : false,
      },
    },
  };
}

function logRequestError(error, details) {
  const { status } = errorPayload(error, details.requestId);
  const record = {
    ...details,
    status,
    code: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
    error: logger.serializeError(error),
  };

  if (status >= 500) logger.error('request_failed', record);
  else logger.warn('request_rejected', record);
}

async function handleChat(request, response, requestId) {
  const startedAt = performance.now();
  const contentType = String(request.headers['content-type'] ?? '');
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new AppError('请求需要 application/json 格式。', {
      code: 'UNSUPPORTED_MEDIA_TYPE',
      status: 415,
      expose: true,
    });
  }

  const body = await readJsonBody(request);
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const city = typeof body.city === 'string' ? body.city.trim() : '';

  if (!message) throw new ValidationError('请输入你想问的天气问题。', 'EMPTY_MESSAGE');
  if (message.length > 500) {
    throw new ValidationError('消息太长了，请控制在 500 字以内。', 'MESSAGE_TOO_LONG');
  }
  if (city.length > 80) {
    throw new ValidationError('城市名太长了。', 'INVALID_CITY');
  }

  try {
    const result = await createChatReply(message, { city });
    for (const warning of result.meta?.warnings ?? []) {
      logger.warn('weather_data_warning', {
        requestId,
        code: warning.code,
        message: warning.message,
        city: result.city,
      });
    }

    logger.info('chat_completed', {
      requestId,
      intent: result.meta?.intent ?? 'unknown',
      city: result.city ?? null,
      durationMs: Math.round(performance.now() - startedAt),
    });

    sendJson(response, 200, { ok: true, ...result, requestId });
  } catch (error) {
    error.requestContext = {
      requestId,
      city: city || null,
      messageLength: message.length,
    };
    throw error;
  }
}

async function handleDeveloperLogs(request, response) {
  if (!isLoopback(request)) {
    throw new AppError('开发者日志仅允许在本机访问。', {
      code: 'DEVELOPER_ONLY',
      status: 403,
      expose: true,
    });
  }

  const url = new URL(request.url, 'http://localhost');
  const requestedLimit = Number(url.searchParams.get('limit') ?? 50);
  const limit = Number.isInteger(requestedLimit)
    ? Math.max(1, Math.min(requestedLimit, 100))
    : 50;

  sendJson(response, 200, {
    ok: true,
    logs: logger.getRecent(limit),
    logFile: logger.getLogFile(),
    logDirectory: logger.getDirectory(),
    now: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
  });
}

function textField(value, maxLength) {
  return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

async function handleClientError(request, response, requestId) {
  if (!isLoopback(request)) {
    throw new AppError('开发者日志仅允许在本机访问。', {
      code: 'DEVELOPER_ONLY',
      status: 403,
      expose: true,
    });
  }

  const contentType = String(request.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw new AppError('请求需要 application/json 格式。', {
      code: 'UNSUPPORTED_MEDIA_TYPE',
      status: 415,
      expose: true,
    });
  }

  const body = await readJsonBody(request);
  const message = textField(body.message, 2_000).trim() || '前端未提供错误信息';
  logger.error('client_error', {
    requestId,
    message,
    stack: textField(body.stack, 8_000),
    source: textField(body.source, 500),
    line: Number.isInteger(body.line) ? body.line : null,
    column: Number.isInteger(body.column) ? body.column : null,
    url: textField(body.url, 500),
  });

  sendJson(response, 202, { ok: true, requestId });
}

function resolveStaticPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const filePath = path.resolve(publicRoot, relative);
  if (filePath !== publicRoot && !filePath.startsWith(`${publicRoot}${path.sep}`)) return null;

  const extension = path.extname(filePath).toLowerCase();
  if (!MIME_TYPES[extension]) return null;
  return filePath;
}

async function serveStatic(request, response, pathname, requestId) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    methodNotAllowed(response, 'GET, HEAD', requestId);
    return;
  }

  const filePath = resolveStaticPath(pathname);
  if (!filePath) {
    sendEmpty(response, 404);
    return;
  }

  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    sendEmpty(response, 404);
    return;
  }

  if (!fileStat.isFile()) {
    sendEmpty(response, 404);
    return;
  }

  const body = await readFile(filePath);
  response.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': MIME_TYPES[path.extname(filePath).toLowerCase()],
    'content-length': body.length,
    'cache-control': 'no-cache',
  });

  if (request.method === 'HEAD') response.end();
  else response.end(body);
}

/**
 * Weather Chat 的 HTTP 入口。静态文件与 API 同源，避免浏览器跨域。
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
export async function handleRequest(request, response) {
  const requestId = randomUUID();
  const url = new URL(request.url ?? '/', 'http://localhost');
  const pathname = url.pathname;

  try {
    if (pathname === '/api/health') {
      if (request.method !== 'GET') {
        methodNotAllowed(response, 'GET', requestId);
        return;
      }
      sendJson(response, 200, {
        ok: true,
        status: 'ok',
        service: 'Weather Chat',
        time: new Date().toISOString(),
        source: 'Open-Meteo',
      });
      return;
    }

    if (pathname === '/api/chat') {
      if (request.method !== 'POST') {
        methodNotAllowed(response, 'POST', requestId);
        return;
      }
      await handleChat(request, response, requestId);
      return;
    }

    if (pathname === '/api/developer/logs') {
      if (request.method !== 'GET') {
        methodNotAllowed(response, 'GET', requestId);
        return;
      }
      await handleDeveloperLogs(request, response);
      return;
    }

    if (pathname === '/api/developer/client-error') {
      if (request.method !== 'POST') {
        methodNotAllowed(response, 'POST', requestId);
        return;
      }
      await handleClientError(request, response, requestId);
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(response, 404, {
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: '没有这个接口。',
          requestId,
        },
      });
      return;
    }

    await serveStatic(request, response, pathname, requestId);
  } catch (error) {
    const context = error?.requestContext ?? {};
    logRequestError(error, {
      requestId,
      method: request.method,
      path: pathname,
      ...context,
    });
    if (response.headersSent || response.writableEnded) return;

    const { status, body } = errorPayload(error, requestId);
    sendJson(response, status, body);
  }
}

// 便于在测试中直接创建实例；正式启动仍走 server.js。
export function createWeatherChatServer() {
  return createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      const requestId = randomUUID();
      logger.error('uncaught_request_error', {
        requestId,
        method: request.method,
        url: request.url,
        error: logger.serializeError(error),
      });
      if (!response.headersSent) {
        sendJson(response, 500, {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: '服务遇到了一个未预期的问题，请稍后重试。',
            requestId,
            retryable: false,
          },
        });
      } else if (!response.writableEnded) {
        response.end();
      }
    });
  });
}
