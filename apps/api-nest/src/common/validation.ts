import { HttpStatus, ParseUUIDPipe, PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from './app-exception.js';
import { MessageKey } from './message-key.js';

/**
 * Kiểm tra body bằng Zod, lỗi thì trả key của trường lỗi đầu tiên (giống @Valid + GlobalExceptionHandler).
 * Dùng: `@Body(new ZodPipe(LoginSchema)) body: LoginBody`
 */
export class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    // Thiếu body, hoặc body là mảng/chuỗi thay vì object
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new AppException(HttpStatus.BAD_REQUEST, MessageKey.MALFORMED_JSON);
    }
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        result.error.issues[0]?.message ?? MessageKey.VALIDATION_FAILED,
      );
    }
    return result.data;
  }
}

/** Chuỗi bắt buộc. Thiếu/null → validation.required; sai kiểu (số, mảng...) → validation.malformedJson như Jackson */
export const str = () =>
  z.string({
    error: (issue) =>
      issue.input === undefined || issue.input === null
        ? MessageKey.FIELD_REQUIRED
        : MessageKey.MALFORMED_JSON,
  });

/** Giống @NotBlank: có ít nhất một ký tự không phải khoảng trắng. Dừng ở đây nếu lỗi (không báo thêm lỗi định dạng) */
export const notBlank = () =>
  str().refine((s) => s.trim().length > 0, {
    error: MessageKey.FIELD_REQUIRED,
    abort: true,
  });

// Dễ dãi như @Email của Hibernate Validator: chỉ cần dạng x@y, không bắt có tên miền cấp cao
const EMAIL = /^[^\s@]+@[^\s@]+$/;
export const email = () =>
  notBlank().refine((s) => EMAIL.test(s), { error: MessageKey.EMAIL_INVALID });

/** Path variable UUID sai định dạng → 400 validation.argumentTypeMismatch (như MethodArgumentTypeMismatchException) */
export const UuidPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new AppException(HttpStatus.BAD_REQUEST, MessageKey.TYPE_MISSMATCH),
});
