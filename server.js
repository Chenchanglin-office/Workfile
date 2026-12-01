import { createWeatherChatServer } from './src/app.js';
import { logger } from './src/logger.js';

const DEFAULT_PORT = 3000;

function readPort(value) {
  const port = Number(value ?? DEFAULT_PORT);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : DEFAULT_PORT;
}

const host = process.env.HOST?.trim() || '127.0.0.1';
const port = readPort(process.env.PORT);

const server = createWeatherChatServer();

server.on('error', (error) => {
  logger.error('server_error', { error: logger.serializeError(error) });
  process.exitCode = 1;
});

server.listen(port, host, () => {
  const shownHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  logger.info('server_started', { host, port, url: `http://${shownHost}:${port}` });
  console.log(`\n  Weather Chat 已启动：http://${shownHost}:${port}\n`);
});

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info('server_stopping', { signal });
  server.close(() => {
    logger.info('server_stopped', { signal });
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (error) => {
  logger.error('unhandled_rejection', { error: logger.serializeError(error) });
});

process.on('uncaughtException', (error) => {
  logger.error('uncaught_exception', { error: logger.serializeError(error) });
  shutdown('uncaughtException');
});
