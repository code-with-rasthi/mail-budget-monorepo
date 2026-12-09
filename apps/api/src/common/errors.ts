import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  type StandardSchemaValidationPipeOptions,
} from '@nestjs/common';
import type { Response } from 'express';

/**
 * Every error response has the same shape:
 *   { code: "not_found", message: "Human readable", fieldErrors?: [{ path, message }] }
 * `code` is stable for the web app to branch on; `message` can be shown to people.
 */
export interface ErrorBody {
  code: string;
  message: string;
  fieldErrors?: FieldError[];
  /** Extra data for the client, e.g. the latest post on a version conflict. */
  details?: Record<string, unknown>;
}

export interface FieldError {
  path: string;
  message: string;
}

const DEFAULT_CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  409: 'conflict',
  410: 'gone',
  412: 'precondition_failed',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  422: 'unprocessable_entity',
  429: 'rate_limited',
};

/** Throw with a specific code: `throw apiError(409, 'slug_taken', 'That URL is taken')`. */
export function apiError(
  status: number,
  code: string,
  message: string,
  fieldErrors?: FieldError[],
  details?: Record<string, unknown>,
) {
  return new HttpException(
    {
      code,
      message,
      ...(fieldErrors ? { fieldErrors } : {}),
      ...(details ? { details } : {}),
    },
    status,
  );
}

@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpError');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      res
        .status(status)
        .json(toBody(status, exception.getResponse(), exception.message));
      return;
    }

    // Unknown errors never leak details to the client.
    this.logger.error(
      exception instanceof Error
        ? (exception.stack ?? exception.message)
        : String(exception),
    );
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: 'internal_error',
      message: 'Something went wrong',
    } satisfies ErrorBody);
  }
}

function toBody(
  status: number,
  response: string | object,
  fallback: string,
): ErrorBody {
  const obj = (
    typeof response === 'string' ? { message: response } : response
  ) as Record<string, unknown>;
  const message = Array.isArray(obj.message)
    ? obj.message.join('; ')
    : typeof obj.message === 'string'
      ? obj.message
      : fallback;
  return {
    code:
      typeof obj.code === 'string'
        ? obj.code
        : (DEFAULT_CODES[status] ??
          (status >= 500 ? 'internal_error' : 'error')),
    message,
    ...(Array.isArray(obj.fieldErrors)
      ? { fieldErrors: obj.fieldErrors as FieldError[] }
      : {}),
    ...(obj.details !== null && typeof obj.details === 'object'
      ? { details: obj.details as Record<string, unknown> }
      : {}),
  };
}

/** Turns schema validation issues into a 400 with one entry per field. */
type Issues = Parameters<
  NonNullable<StandardSchemaValidationPipeOptions['exceptionFactory']>
>[0];

export function validationException(issues: Issues) {
  const fieldErrors = issues.map((issue) => ({
    path: (issue.path ?? [])
      .map((p) => String(typeof p === 'object' && p !== null ? p.key : p))
      .join('.'),
    message: issue.message,
  }));
  return new BadRequestException({
    code: 'validation_failed',
    message:
      fieldErrors.length === 1
        ? fieldErrors[0].message
        : 'Some fields are invalid',
    fieldErrors,
  });
}
