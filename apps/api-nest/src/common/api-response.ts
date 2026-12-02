import { HttpStatus } from '@nestjs/common';

/** Envelope chung cho mọi response JSON, giống ApiResponse.java: `status` trùng HTTP status, `message` là message key */
export interface ApiResponse<T> {
  status: number;
  message: string | null;
  data: T | null;
}

export function success<T>(
  status: HttpStatus,
  message: string | null,
  data: T,
): ApiResponse<T> {
  return { status, message, data };
}

export function failure(
  status: number,
  message: string | null,
): ApiResponse<null> {
  return { status, message, data: null };
}
