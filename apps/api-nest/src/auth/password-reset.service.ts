import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import bcrypt from 'bcryptjs';
import type { Redis } from 'ioredis';
import { AppException } from '../common/app-exception.js';
import { normalizeEmail, randomCode, sha256 } from '../common/crypto.js';
import { MessageKey } from '../common/message-key.js';
import { type Lang, MailService } from '../mail/mail.service.js';
import { REDIS } from '../redis/redis.module.js';
import type { ResetLinkSentResponse } from './auth.dto.js';
import { BCRYPT_ROUNDS } from './auth.service.js';
import { TokenService } from './token.service.js';
import { UserService } from './user.service.js';

// Redis (chỉ lưu hash của token, không lưu token gốc), cùng key với PasswordResetService.java:
//   reset_token:<sha256(token)>  → userId   (link hợp lệ)
//   reset_token_user:<userId>    → sha256    (token mới nhất của user, để huỷ link cũ khi gửi link mới)
// Token 32 ký tự ngẫu nhiên không đoán được nên không cần đếm số lần thử như mã 6 ký tự.
const TOKEN_KEY_PREFIX = 'reset_token:';
const USER_TOKEN_KEY_PREFIX = 'reset_token_user:';
const COOLDOWN_KEY_PREFIX = 'forgot_password:';
const TOKEN_TTL_SECONDS = 15 * 60;
const COOLDOWN_SECONDS = 60;
const TOKEN_LENGTH = 32;
const RESET_PATH = '/reset-password?token=';

@Injectable()
export class PasswordResetService {
  // Link trong mail lấy từ config, KHÔNG lấy từ Host của request: kẻ gian gửi Host: evil.com thì
  // mail thật của mình sẽ chứa link trỏ về evil.com và token rơi vào tay họ
  private readonly frontendUrl: string;

  constructor(
    private readonly users: UserService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    @Inject(REDIS) private readonly redis: Redis,
    config: ConfigService,
  ) {
    this.frontendUrl = config.get('FRONTEND_URL') || 'http://localhost:5173';
  }

  /**
   * Email không tồn tại vẫn trả như thành công: không cho người ngoài dò email nào đã đăng ký.
   * Gửi lại link = gọi lại hàm này (có cooldown); link cũ bị huỷ, chỉ link mới nhất dùng được.
   */
  async requestReset(
    rawEmail: string,
    lang: Lang,
  ): Promise<ResetLinkSentResponse> {
    const email = normalizeEmail(rawEmail);
    const cooldownKey = COOLDOWN_KEY_PREFIX + email;
    const acquired = await this.redis.set(
      cooldownKey,
      '1',
      'EX',
      COOLDOWN_SECONDS,
      'NX',
    );
    if (acquired !== 'OK') {
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        MessageKey.TOO_MANY_REQUESTS,
      );
    }

    // Tài khoản chỉ đăng nhập bằng Google/GitHub (chưa có mật khẩu) vẫn được đặt mật khẩu: họ chứng minh
    // sở hữu email bằng cách bấm link
    const credentials = await this.users.findCredentialsByEmail(email);
    if (credentials) {
      const token = await this.createToken(credentials.user.id);
      try {
        await this.mail.sendPasswordResetLink(
          email,
          this.frontendUrl + RESET_PATH + token,
          TOKEN_TTL_SECONDS,
          lang,
        );
      } catch (e) {
        // Gửi mail lỗi: cho thử lại ngay, không bắt chờ hết cooldown
        await this.redis.del(cooldownKey);
        throw e;
      }
    }
    return { expiresIn: TOKEN_TTL_SECONDS, resendAfter: COOLDOWN_SECONDS };
  }

  /** Trang đặt lại mật khẩu gọi khi vừa mở để báo sớm link hỏng. Chỉ đọc, không xoá token. */
  async validateToken(token: string): Promise<void> {
    if ((await this.redis.exists(tokenKey(token))) !== 1) {
      throw new AppException(HttpStatus.GONE, MessageKey.RESET_TOKEN_INVALID);
    }
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    // GETDEL: lấy và xoá trong một lệnh → hai request cùng token thì chỉ một cái thành công
    const userId = await this.redis.getdel(tokenKey(token));
    if (userId === null) {
      throw new AppException(HttpStatus.GONE, MessageKey.RESET_TOKEN_INVALID);
    }
    await this.redis.del(USER_TOKEN_KEY_PREFIX + userId);

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    if (!(await this.users.updatePassword(userId, passwordHash))) {
      // User đã bị xoá sau khi gửi link
      throw new AppException(HttpStatus.GONE, MessageKey.RESET_TOKEN_INVALID);
    }
    // Người quên/nghi lộ mật khẩu: đăng xuất mọi thiết bị đang đăng nhập
    await this.tokens.revokeAllRefreshTokens(userId);
  }

  private async createToken(userId: string): Promise<string> {
    const userTokenKey = USER_TOKEN_KEY_PREFIX + userId;
    const previousHash = await this.redis.get(userTokenKey);
    if (previousHash !== null) {
      await this.redis.del(TOKEN_KEY_PREFIX + previousHash);
    }
    const token = randomCode(TOKEN_LENGTH);
    const hash = sha256(token);
    await this.redis
      .multi()
      .set(TOKEN_KEY_PREFIX + hash, userId, 'EX', TOKEN_TTL_SECONDS)
      .set(userTokenKey, hash, 'EX', TOKEN_TTL_SECONDS)
      .exec();
    return token;
  }
}

function tokenKey(token: string): string {
  return TOKEN_KEY_PREFIX + sha256(token);
}
