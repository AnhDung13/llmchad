import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { normalizeEmail, randomCode, sha256 } from '../../common/crypto.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { REDIS } from '../../redis/redis.module.js';
import type { User } from '../user.service.js';

// Mã dùng 1 lần đưa về frontend qua URL (/oauth/callback?code=...). Dài vì nằm trên URL, ai cũng đoán thử được.
const LOGIN_CODE_KEY_PREFIX = 'oauth_code:';
// Cookie giữ nửa "nonce" của mã. Path hẹp: trình duyệt chỉ gửi nó kèm đúng request /api/auth/oauth/exchange
export const LOGIN_NONCE_COOKIE = 'oauth_login_nonce';
export const LOGIN_NONCE_COOKIE_PATH = '/api/auth/oauth';
export const LOGIN_CODE_TTL_SECONDS = 60;
const LOGIN_CODE_LENGTH = 32;
// Khớp cột users.display_name VARCHAR(256)
const MAX_DISPLAY_NAME_LENGTH = 256;

const USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  createdAt: true,
} as const;

/**
 * Mã đăng nhập dùng 1 lần, gồm 2 nửa:
 * - code: đi trên URL (/oauth/callback?code=...), frontend gửi lại trong body của /auth/oauth/exchange
 * - nonce: chỉ nằm trong cookie HttpOnly đặt cho đúng trình duyệt vừa đăng nhập Google/GitHub
 * Redis chỉ có key từ CẢ HAI nửa. Ai đó dụ người khác mở link /oauth/callback?code=<mã của hắn> (login CSRF)
 * thì trình duyệt nạn nhân không có cookie → không đổi được mã.
 */
export interface LoginCode {
  code: string;
  nonce: string;
}

@Injectable()
export class OAuthLoginService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /**
   * Tìm user đã liên kết với tài khoản Google/GitHub này, hoặc liên kết/tạo mới theo email.
   * `email` phải là email provider đã xác minh (controller kiểm tra trước khi gọi).
   *
   * Hai lần đăng nhập cùng lúc có thể làm insert identity vi phạm UNIQUE. Postgres huỷ cả transaction khi một câu
   * lệnh lỗi, nên không thử lại trong hàm này được: nơi gọi bắt lỗi rồi gọi lại (transaction mới).
   */
  findOrCreateUser(
    provider: string,
    providerUserId: string,
    email: string,
    displayName: string | null,
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      // 1. Đã từng đăng nhập bằng tài khoản Google/GitHub này
      const identity = await tx.userIdentity.findUnique({
        where: { provider_providerUserId: { provider, providerUserId } },
        select: { user: { select: USER_SELECT } },
      });
      if (identity) return identity.user;

      // 2. Đã có tài khoản cùng email (đăng ký bằng mật khẩu, hoặc provider còn lại) → liên kết vào
      const normalizedEmail = normalizeEmail(email);
      const existing = await tx.user.findUnique({
        where: { email: normalizedEmail },
        select: USER_SELECT,
      });
      if (existing) {
        // Provider đã xác nhận chủ email → đánh dấu đã xác minh. Tài khoản cũ chưa từng xác minh thì bị xoá mật
        // khẩu (có thể kẻ gian đăng ký trước bằng email này); đã xác minh thì vẫn đăng nhập bằng mật khẩu được.
        await tx.$executeRaw`
          UPDATE users
          SET password_hash = CASE WHEN email_verified_at IS NULL THEN NULL ELSE password_hash END,
              email_verified_at = COALESCE(email_verified_at, now())
          WHERE id = ${existing.id}::uuid`;
        await tx.userIdentity.create({
          data: { userId: existing.id, provider, providerUserId },
        });
        return existing;
      }

      // 3. Người mới: tạo user không có mật khẩu
      const created = await tx.user.create({
        data: {
          email: normalizedEmail,
          passwordHash: null,
          displayName: toDisplayName(displayName, normalizedEmail),
        },
        select: USER_SELECT,
      });
      await tx.userIdentity.create({
        data: { userId: created.id, provider, providerUserId },
      });
      return created;
    });
  }

  async createLoginCode(userId: string): Promise<LoginCode> {
    const loginCode = {
      code: randomCode(LOGIN_CODE_LENGTH),
      nonce: randomCode(LOGIN_CODE_LENGTH),
    };
    await this.redis.set(
      loginCodeKey(loginCode.code, loginCode.nonce),
      userId,
      'EX',
      LOGIN_CODE_TTL_SECONDS,
    );
    return loginCode;
  }

  /** Đổi mã lấy userId; null nếu sai, hết hạn, đã dùng, hoặc cookie không khớp. GETDEL: chỉ dùng được 1 lần */
  async consumeLoginCode(
    code: string,
    nonce: string | undefined,
  ): Promise<string | null> {
    if (!code || !nonce) return null;
    return this.redis.getdel(loginCodeKey(code, nonce));
  }
}

function loginCodeKey(code: string, nonce: string): string {
  return LOGIN_CODE_KEY_PREFIX + sha256(`${code}:${nonce}`);
}

/** Tên trống thì lấy phần trước @ của email; dài quá 256 ký tự thì cắt bớt (theo code point, không cắt đôi emoji) */
export function toDisplayName(
  displayName: string | null | undefined,
  email: string,
): string {
  const name =
    !displayName || displayName.trim() === ''
      ? email.substring(0, email.indexOf('@'))
      : displayName.trim();
  const codePoints = Array.from(name);
  if (codePoints.length <= MAX_DISPLAY_NAME_LENGTH) return name;
  return codePoints.slice(0, MAX_DISPLAY_NAME_LENGTH).join('').trim();
}
