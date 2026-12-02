import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * SHA-256 cho token/mã ngẫu nhiên trước khi lưu (refresh token, mã xác minh, mã OAuth...), giống HashUtils.java:
 * Base64 URL-safe không padding (43 ký tự). Không dùng cho mật khẩu (mật khẩu dùng BCrypt).
 */
export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

/** So sánh thời gian hằng (như MessageDigest.isEqual) để không dò được mã qua thời gian phản hồi */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

const ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Chuỗi ngẫu nhiên [0-9A-Za-z] từ CSPRNG, giống RandomCode.java */
export function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/**
 * Gmail, Outlook... không phân biệt hoa thường. Mọi chỗ nhận email (đăng ký, đăng nhập, OAuth) phải gọi hàm này,
 * nếu không cùng một người sẽ thành hai tài khoản.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
