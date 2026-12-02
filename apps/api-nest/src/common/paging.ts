import { HttpStatus, PipeTransform } from '@nestjs/common';
import { AppException } from './app-exception.js';
import { MessageKey } from './message-key.js';

export interface Paging {
  size: number;
  page: number;
}

/** Query `?page=&size=` giống Paging.java: page đếm từ 1 (mặc định 1), size 1–999 (mặc định 20) */
export class PagingPipe implements PipeTransform {
  transform(query: Record<string, unknown>): Paging {
    const size = toInt(query.size, 20);
    const page = toInt(query.page, 1);
    if (size < 1 || size > 999) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        MessageKey.PAGE_SIZE_INVALID,
      );
    }
    if (page < 1) {
      throw new AppException(HttpStatus.BAD_REQUEST, MessageKey.PAGE_INVALID);
    }
    return { size, page };
  }
}

function toInt(value: unknown, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  if (typeof value !== 'string' || !/^[+-]?\d{1,9}$/.test(value.trim())) {
    throw new AppException(HttpStatus.BAD_REQUEST, MessageKey.TYPE_MISSMATCH);
  }
  return Number(value);
}
