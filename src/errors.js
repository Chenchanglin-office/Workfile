export class AppError extends Error {
  /**
   * @param {string} message 面向用户的错误说明
   * @param {object} [options]
   * @param {string} [options.code]
   * @param {number} [options.status]
   * @param {boolean} [options.expose]
   * @param {unknown} [options.cause]
   */
  constructor(message, options = {}) {
    super(message, { cause: options.cause });
    this.name = 'AppError';
    this.code = options.code ?? 'INTERNAL_ERROR';
    this.status = options.status ?? 500;
    this.expose = options.expose ?? true;
  }
}

export class WeatherUpstreamError extends AppError {
  constructor(message, options = {}) {
    super(message, {
      code: options.code ?? 'UPSTREAM_UNAVAILABLE',
      status: options.status ?? 502,
      expose: true,
      cause: options.cause,
    });
    this.name = 'WeatherUpstreamError';
    this.retryable = options.retryable ?? true;
  }
}

export class LocationNotFoundError extends AppError {
  /**
   * @param {string} query
   */
  constructor(query) {
    super(`没有找到「${query}」这个地点。`, {
      code: 'LOCATION_NOT_FOUND',
      status: 404,
      expose: true,
    });
    this.name = 'LocationNotFoundError';
    this.query = query;
  }
}

export class ValidationError extends AppError {
  constructor(message, code = 'INVALID_INPUT') {
    super(message, { code, status: 400, expose: true });
    this.name = 'ValidationError';
  }
}
