import { HttpStatus } from '@nestjs/common';

/** Lỗi nghiệp vụ do mình chủ động ném ra; AllExceptionsFilter đổi thành envelope `{status, message, data: null}` */
export class AppException extends Error {
  constructor(
    readonly status: HttpStatus,
    readonly key: string | null,
  ) {
    super(key ?? `HTTP ${status}`);
  }
}
