import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { jwtVerify, SignJWT } from 'jose';
import { randomBytes } from 'node:crypto';
import { AppException } from '../common/app-exception.js';
import { sha256 } from '../common/crypto.js';
import { MessageKey } from '../common/message-key.js';
import { REDIS } from '../redis/redis.module.js';
import type { User } from './user.service.js';

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_SECONDS = 14 * 24 * 60 * 60;

// refresh_token:<sha256(token)> → userId
// refresh_tokens_of:<userId>     → Set các sha256 còn hiệu lực của user, để đăng xuất mọi thiết bị
// Cùng format key với TokenService.java: refresh token Spring cấp thì Nest đổi được và ngược lại
const TOKEN_KEY_PREFIX = 'refresh_token:';
const USER_TOKENS_KEY_PREFIX = 'refresh_tokens_of:';

@Injectable()
export class TokenService {
  /** Spring decode Base64 JWT_SECRET rồi mới dùng làm khoá HS256, nên ở đây cũng vậy */
  private readonly key: Uint8Array;

  constructor(
    config: ConfigService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {
    this.key = Buffer.from(config.getOrThrow<string>('JWT_SECRET'), 'base64');
  }

  get accessTtlSeconds(): number {
    return ACCESS_TTL_SECONDS;
  }

  createAccessToken(user: User): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ name: user.displayName })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuedAt(now)
      .setExpirationTime(now + ACCESS_TTL_SECONDS)
      .sign(this.key);
  }

  /** userId (claim `sub`) nếu token đúng chữ ký và còn hạn; null nếu không */
  async verifyAccessToken(token: string): Promise<string | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
      });
      return payload.sub ?? null;
    } catch {
      return null;
    }
  }

  async createRefreshToken(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const hash = sha256(token);
    const userTokensKey = USER_TOKENS_KEY_PREFIX + userId;
    await this.redis
      .multi()
      .set(TOKEN_KEY_PREFIX + hash, userId, 'EX', REFRESH_TTL_SECONDS)
      .sadd(userTokensKey, hash)
      // Set sống bằng token mới nhất; token trong Set có thể đã hết hạn trước, xoá thừa key không tồn tại không sao
      .expire(userTokensKey, REFRESH_TTL_SECONDS)
      .exec();
    return token;
  }

  /** Lấy userId và thu hồi token (GETDEL: hai request cùng token thì chỉ một cái thành công) */
  async consumeRefreshToken(token: string): Promise<string> {
    const hash = sha256(token);
    const userId = await this.redis.getdel(TOKEN_KEY_PREFIX + hash);
    if (userId === null) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        MessageKey.INVALID_REFRESH_TOKEN,
      );
    }
    // Mỗi lần refresh sinh token mới: bỏ token cũ khỏi Set để Set không phình mãi
    await this.redis.srem(USER_TOKENS_KEY_PREFIX + userId, hash);
    return userId;
  }

  async revokeRefreshToken(token: string): Promise<void> {
    const hash = sha256(token);
    const userId = await this.redis.getdel(TOKEN_KEY_PREFIX + hash);
    if (userId !== null) {
      await this.redis.srem(USER_TOKENS_KEY_PREFIX + userId, hash);
    }
  }

  /** Đăng xuất mọi thiết bị (vd sau khi đặt lại mật khẩu). Access token đang có vẫn sống tới khi hết hạn. */
  async revokeAllRefreshTokens(userId: string): Promise<void> {
    const userTokensKey = USER_TOKENS_KEY_PREFIX + userId;
    const hashes = await this.redis.smembers(userTokensKey);
    await this.redis.del(
      ...hashes.map((hash) => TOKEN_KEY_PREFIX + hash),
      userTokensKey,
    );
  }
}
