import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { failure } from './api-response.js';
import { AppException } from './app-exception.js';
import { MessageKey } from './message-key.js';

/** Giống GlobalExceptionHandler.java: mọi lỗi đều trả envelope, HTTP status đúng mã lỗi */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, message } = this.resolve(exception);
    // Lỗi sau khi stream SSE đã bắt đầu: không đổi được status nữa, chỉ đóng kết nối
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    if (status === HttpStatus.UNAUTHORIZED) {
      res.setHeader('WWW-Authenticate', 'Bearer');
    }
    res.status(status).json(failure(status, message));
  }

  private resolve(exception: unknown): {
    status: number;
    message: string | null;
  } {
    if (exception instanceof AppException) {
      return { status: exception.status, message: exception.key };
    }
    // Body không phải JSON hợp lệ (lỗi của body-parser, có `type`)
    if (isBodyParserError(exception)) {
      return exception.type === 'entity.parse.failed'
        ? { status: HttpStatus.BAD_REQUEST, message: MessageKey.MALFORMED_JSON }
        : { status: exception.status, message: null };
    }
    // Lỗi Nest tự ném ra đã mang sẵn HTTP status (404 sai đường dẫn...)
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const message =
        status === 404
          ? MessageKey.NOT_FOUND
          : status === 405
            ? MessageKey.METHOD_NOT_ALLOWED
            : status === 400
              ? MessageKey.MALFORMED_JSON
              : null; // frontend hiện câu mặc định theo HTTP status
      return { status, message };
    }
    // Lỗi không lường trước: ghi log đầy đủ, nhưng không lộ chi tiết cho client
    this.logger.error('Unhandled exception', exception as Error);
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message: MessageKey.INTERNAL_ERROR,
    };
  }
}

function isBodyParserError(e: unknown): e is { type: string; status: number } {
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof (e as { type?: unknown }).type === 'string' &&
    typeof (e as { status?: unknown }).status === 'number' &&
    (e as { type: string }).type.startsWith('entity.')
  );
}
