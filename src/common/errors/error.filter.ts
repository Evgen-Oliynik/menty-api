import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { ErrorResponse } from './error-response.dto.js';

/**
 * Turns everything thrown into an `ErrorResponse`. For a code of your own,
 * throw any `HttpException` with an object:
 * `new ConflictException({ code: 'quiz_incomplete', message, details })`.
 * Without one the code is the status name (`not_found`, `unauthorized`, ...).
 */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorFilter.name);

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.adapterHost;
    const response = host.switchToHttp().getResponse<unknown>();
    const body = toBody(exception);

    if (!(exception instanceof HttpException) && body.statusCode >= 500) {
      this.logger.error(exception);
    }
    // A stream that failed half-way: the status is gone, only close it.
    if (httpAdapter.isHeadersSent(response)) {
      httpAdapter.end(response);
      return;
    }
    httpAdapter.reply(response, body, body.statusCode);
  }
}

function toBody(exception: unknown): ErrorResponse {
  if (!(exception instanceof HttpException)) {
    return {
      statusCode: 500,
      code: 'internal_error',
      message: 'Internal server error',
    };
  }

  const statusCode = exception.getStatus();
  const thrown = exception.getResponse();
  const { code, details } = (
    typeof thrown === 'object' ? thrown : {}
  ) as Partial<ErrorResponse>;

  return {
    statusCode,
    code:
      typeof code === 'string'
        ? code
        : statusCode === 500
          ? 'internal_error'
          : (HttpStatus[statusCode]?.toLowerCase() ?? 'error'),
    message: exception.message,
    ...(details && { details }),
  };
}
