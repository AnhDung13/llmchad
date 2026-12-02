import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import type { Redis } from 'ioredis';
import { AppException } from '../common/app-exception.js';
import {
  normalizeEmail,
  randomCode,
  safeEqual,
  sha256,
} from '../common/crypto.js';
import { MessageKey } from '../common/message-key.js';
import { isUniqueViolation } from '../prisma/prisma-errors.js';
import { type Lang, MailService } from '../mail/mail.service.js';
import { REDIS } from '../redis/redis.module.js';
import type {
  LoginBody,
  LoginResponse,
  RegisterBody,
  TokenResponse,
  VerificationCodeResponse,
  VerifyEmailBody,
} from './auth.dto.js';
import { OAuthLoginService } from './oauth/oauth-login.service.js';
import { TokenService } from './token.service.js';
import { type User, UserService } from './user.service.js';

// pending_register:{email} → hash {passwordHash, displayName, codeHash, attempts, codeExpiresAt (epoch ms)}
// Cùng key và field với AuthService.java: đăng ký ở Spring rồi xác minh ở Nest vẫn được
const PENDING_KEY_PREFIX = 'pending_register:';
const PENDING_TTL_SECONDS = 15 * 60;
const CODE_TTL_SECONDS = 3 * 60;
const RESEND_COOLDOWN_KEY_PREFIX = 'resend_verification:';
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_VERIFY_ATTEMPTS = 5;
const VERIFY_CODE_LENGTH = 6;
/** Strength mặc định của BCryptPasswordEncoder */
export const BCRYPT_ROUNDS = 10;

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UserService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly oauthLogin: OAuthLoginService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Chưa tạo user: lưu bản đăng ký tạm vào Redis và gửi mã. Đăng ký lại cùng email thì ghi đè bản cũ */
  async register(
    payload: RegisterBody,
    lang: Lang,
  ): Promise<VerificationCodeResponse> {
    const email = normalizeEmail(payload.email);
    if (await this.users.existsEmail(email)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        MessageKey.EMAIL_ALREADY_EXISTS,
      );
    }
    await this.acquireResendCooldown(email);

    const pendingKey = PENDING_KEY_PREFIX + email;
    const code = randomCode(VERIFY_CODE_LENGTH);
    const passwordHash = await bcrypt.hash(payload.password, BCRYPT_ROUNDS);
    await this.redis
      .multi()
      .del(pendingKey)
      .hset(pendingKey, {
        passwordHash,
        displayName: payload.displayName,
        codeHash: sha256(code),
        attempts: '0',
        codeExpiresAt: codeExpiresAt(),
      })
      .expire(pendingKey, PENDING_TTL_SECONDS)
      .exec();
    await this.sendCode(email, code, lang);
    return codeSent();
  }

  async verifyEmail(payload: VerifyEmailBody): Promise<LoginResponse> {
    const email = normalizeEmail(payload.email);
    const pendingKey = PENDING_KEY_PREFIX + email;
    const pending = await this.redis.hgetall(pendingKey);
    const { passwordHash, displayName, codeHash, codeExpiresAt } = pending;

    if (!passwordHash || !displayName || !codeHash || !codeExpiresAt) {
      await this.redis.del(pendingKey);
      throw new AppException(
        HttpStatus.NOT_FOUND,
        MessageKey.VERIFICATION_EXPIRED,
      );
    }

    if (Date.now() > Number(codeExpiresAt)) {
      throw new AppException(HttpStatus.GONE, MessageKey.VERIFY_CODE_EXPIRED);
    }

    if (!safeEqual(sha256(payload.code), codeHash)) {
      const failedAttempts = await this.redis.hincrby(
        pendingKey,
        'attempts',
        1,
      );
      if (failedAttempts >= MAX_VERIFY_ATTEMPTS) {
        await this.redis.del(pendingKey);
        throw new AppException(
          HttpStatus.TOO_MANY_REQUESTS,
          MessageKey.VERIFY_ATTEMPTS_EXCEEDED,
        );
      }
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        MessageKey.INVALID_VERIFY_CODE,
      );
    }

    // Chỉ kiểm tra mật khẩu sau khi đúng mã, nên không dò được mật khẩu. Sai = bản đăng ký đã bị đăng ký đè
    if (!(await bcrypt.compare(payload.password, passwordHash))) {
      await this.redis.del(pendingKey);
      throw new AppException(
        HttpStatus.NOT_FOUND,
        MessageKey.VERIFICATION_EXPIRED,
      );
    }

    // Hai request đúng mã cùng lúc: chỉ request xoá được key mới tạo user
    if ((await this.redis.del(pendingKey)) !== 1) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        MessageKey.VERIFICATION_EXPIRED,
      );
    }
    let user: User;
    try {
      user = await this.users.insertUser(email, passwordHash, displayName);
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new AppException(
          HttpStatus.CONFLICT,
          MessageKey.EMAIL_ALREADY_EXISTS,
        );
      }
      throw e;
    }
    return this.issueTokens(user);
  }

  /** Gửi mail trước rồi mới thay mã: gửi lỗi thì mã cũ vẫn dùng được */
  async resendVerificationCode(
    rawEmail: string,
    lang: Lang,
  ): Promise<VerificationCodeResponse> {
    const email = normalizeEmail(rawEmail);
    const pendingKey = PENDING_KEY_PREFIX + email;
    if ((await this.redis.exists(pendingKey)) !== 1) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        MessageKey.VERIFICATION_EXPIRED,
      );
    }
    await this.acquireResendCooldown(email);

    const code = randomCode(VERIFY_CODE_LENGTH);
    await this.sendCode(email, code, lang);
    await this.redis
      .multi()
      .hset(pendingKey, {
        codeHash: sha256(code),
        attempts: '0',
        codeExpiresAt: codeExpiresAt(),
      })
      .expire(pendingKey, PENDING_TTL_SECONDS)
      .exec();
    return codeSent();
  }

  async refresh(refreshToken: string): Promise<TokenResponse> {
    const userId = await this.tokens.consumeRefreshToken(refreshToken);
    const user = await this.users.getUserById(userId);
    return {
      accessToken: await this.tokens.createAccessToken(user),
      tokenType: 'Bearer',
      expiresIn: this.tokens.accessTtlSeconds,
      refreshToken: await this.tokens.createRefreshToken(user.id),
    };
  }

  /** Sai email, sai mật khẩu, hoặc user chỉ đăng nhập bằng Google/GitHub: cùng một lỗi để không lộ email nào đã có */
  async login(payload: LoginBody): Promise<LoginResponse> {
    const credentials = await this.users.findCredentialsByEmail(
      normalizeEmail(payload.email),
    );
    if (
      !credentials?.passwordHash ||
      !(await bcrypt.compare(payload.password, credentials.passwordHash))
    ) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        MessageKey.INVALID_CREDENTIALS,
      );
    }
    return this.issueTokens(credentials.user);
  }

  logout(refreshToken: string): Promise<void> {
    return this.tokens.revokeRefreshToken(refreshToken);
  }

  /** Đổi mã dùng 1 lần (tạo sau khi đăng nhập Google/GitHub, sống 1 phút) lấy token, giống hệt /login */
  async loginWithOAuthCode(
    code: string,
    nonce: string | undefined,
  ): Promise<LoginResponse> {
    const userId = await this.oauthLogin.consumeLoginCode(code, nonce);
    if (!userId) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        MessageKey.INVALID_OAUTH_CODE,
      );
    }
    return this.issueTokens(await this.users.getUserById(userId));
  }

  private async issueTokens(user: User): Promise<LoginResponse> {
    return {
      accessToken: await this.tokens.createAccessToken(user),
      tokenType: 'Bearer',
      expiresIn: this.tokens.accessTtlSeconds,
      refreshToken: await this.tokens.createRefreshToken(user.id),
      user,
    };
  }

  /** Gửi mail lỗi thì bỏ thời gian chờ để người dùng thử lại được ngay */
  private async sendCode(email: string, code: string, lang: Lang) {
    try {
      await this.mail.sendVerificationCode(email, code, CODE_TTL_SECONDS, lang);
    } catch (e) {
      await this.redis.del(RESEND_COOLDOWN_KEY_PREFIX + email);
      throw e;
    }
  }

  private async acquireResendCooldown(email: string) {
    const acquired = await this.redis.set(
      RESEND_COOLDOWN_KEY_PREFIX + email,
      '1',
      'EX',
      RESEND_COOLDOWN_SECONDS,
      'NX',
    );
    if (acquired !== 'OK') {
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        MessageKey.TOO_MANY_REQUESTS,
      );
    }
  }
}

function codeExpiresAt(): string {
  return String(Date.now() + CODE_TTL_SECONDS * 1000);
}

function codeSent(): VerificationCodeResponse {
  return { expiresIn: CODE_TTL_SECONDS, resendAfter: RESEND_COOLDOWN_SECONDS };
}
