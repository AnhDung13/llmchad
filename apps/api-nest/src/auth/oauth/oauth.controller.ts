import {
  Controller,
  Get,
  Logger,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { safeEqual } from '../../common/crypto.js';
import { MessageKey } from '../../common/message-key.js';
import { isUniqueViolation } from '../../prisma/prisma-errors.js';
import { Public } from '../public.decorator.js';
import {
  LOGIN_CODE_TTL_SECONDS,
  LOGIN_NONCE_COOKIE,
  LOGIN_NONCE_COOKIE_PATH,
  OAuthLoginService,
} from './oauth-login.service.js';
import { OAuthProviders, type ProviderProfile } from './oauth-providers.js';

// Đường dẫn tương đối: trình duyệt đang ở localhost:5173 (dev, qua Vite) hoặc llmchad.site (prod)
const CALLBACK_PATH = '/oauth/callback?code=';
const LOGIN_ERROR_PATH = '/login?oauthError=';
// `state` chống CSRF giữa lúc đi và lúc về. Spring giữ trong session; ở đây giữ trong cookie HttpOnly
const STATE_COOKIE = 'oauth_state';
const STATE_COOKIE_PATH = '/api/login/oauth2';
const STATE_TTL_MS = 10 * 60 * 1000;

/**
 * Đăng nhập Google/GitHub, cùng đường dẫn với oauth2Login() của Spring (OAuthSecurityConfig.java):
 *   GET /api/oauth2/authorization/{google|github}  → redirect sang trang đồng ý của provider
 *   GET /api/login/oauth2/code/{google|github}     → provider gọi về, đổi code lấy thông tin user
 * Xong thì về frontend kèm mã dùng 1 lần; frontend đổi mã lấy token qua POST /api/auth/oauth/exchange.
 * Không đặt token lên URL: URL nằm lại trong lịch sử trình duyệt và log của proxy.
 */
@Public()
@Controller()
export class OAuthController {
  private readonly logger = new Logger(OAuthController.name);

  constructor(
    private readonly providers: OAuthProviders,
    private readonly oauthLogin: OAuthLoginService,
  ) {}

  @Get('oauth2/authorization/:provider')
  authorize(
    @Param('provider') provider: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!this.providers.isSupported(provider)) {
      return res.redirect(LOGIN_ERROR_PATH + MessageKey.OAUTH_FAILED);
    }
    const state = randomBytes(32).toString('base64url');
    res.cookie(STATE_COOKIE, state, {
      ...cookieBase(req),
      path: STATE_COOKIE_PATH,
      maxAge: STATE_TTL_MS,
    });
    res.redirect(
      this.providers.authorizationUrl(
        provider,
        redirectUri(req, provider),
        state,
      ),
    );
  }

  @Get('login/oauth2/code/:provider')
  async callback(
    @Param('provider') provider: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const expectedState = (req.cookies as Record<string, string | undefined>)[
      STATE_COOKIE
    ];
    res.clearCookie(STATE_COOKIE, { path: STATE_COOKIE_PATH });

    // Người dùng bấm Huỷ ở trang đồng ý, `state` không khớp...
    if (
      error ||
      !code ||
      !state ||
      !expectedState ||
      !safeEqual(state, expectedState) ||
      !this.providers.isSupported(provider)
    ) {
      // warn chứ không error: bấm Huỷ là chuyện bình thường
      this.logger.warn(
        `OAuth login failed: ${error ?? 'invalid state or code'}`,
      );
      return res.redirect(LOGIN_ERROR_PATH + MessageKey.OAUTH_FAILED);
    }

    let profile: ProviderProfile | null;
    try {
      profile = await this.providers.exchange(
        provider,
        code,
        redirectUri(req, provider),
      );
    } catch (e) {
      this.logger.warn(`OAuth login failed: ${(e as Error).message}`);
      return res.redirect(LOGIN_ERROR_PATH + MessageKey.OAUTH_FAILED);
    }
    // Không có id thì không biết là ai: không được tạo/liên kết tài khoản
    if (!profile) {
      return res.redirect(LOGIN_ERROR_PATH + MessageKey.OAUTH_FAILED);
    }
    // Chỉ tin email provider đã xác minh, nếu không ai cũng liên kết được vào tài khoản người khác
    if (!profile.email || !profile.emailVerified) {
      return res.redirect(LOGIN_ERROR_PATH + MessageKey.OAUTH_EMAIL_UNVERIFIED);
    }

    let loginCode;
    try {
      const user = await this.findOrCreateUser(
        provider,
        profile,
        profile.email,
      );
      loginCode = await this.oauthLogin.createLoginCode(user.id);
    } catch (e) {
      // DB/Redis lỗi: đưa về trang đăng nhập có thông báo thay vì trang lỗi 500 trắng
      this.logger.error(
        `OAuth login with ${provider} failed after provider confirmed the user`,
        e as Error,
      );
      return res.redirect(LOGIN_ERROR_PATH + MessageKey.OAUTH_FAILED);
    }
    // Nửa nonce chỉ nằm trong cookie của trình duyệt này (xem OAuthLoginService)
    res.cookie(LOGIN_NONCE_COOKIE, loginCode.nonce, {
      ...cookieBase(req),
      path: LOGIN_NONCE_COOKIE_PATH,
      maxAge: LOGIN_CODE_TTL_SECONDS * 1000,
    });
    res.redirect(CALLBACK_PATH + loginCode.code);
  }

  /** Hai lần đăng nhập cùng lúc: lần thua vi phạm UNIQUE, thử lại một lần (lúc này đã thấy dòng của lần thắng) */
  private async findOrCreateUser(
    provider: string,
    profile: ProviderProfile,
    email: string,
  ) {
    const run = () =>
      this.oauthLogin.findOrCreateUser(
        provider,
        profile.providerUserId,
        email,
        profile.displayName,
      );
    try {
      return await run();
    } catch (e) {
      if (isUniqueViolation(e)) return run();
      throw e;
    }
  }
}

/**
 * Trình duyệt quay về đúng host nó đang thấy: Vite (xfwd) và Caddy gửi X-Forwarded-Host/Proto, main.ts bật
 * `trust proxy` để req.protocol/req.host đọc các header đó (như server.forward-headers-strategy=framework).
 * Phải khớp redirect URI đăng ký ở Google/GitHub.
 */
function redirectUri(req: Request, provider: string): string {
  return `${req.protocol}://${req.host}/api/login/oauth2/code/${provider}`;
}

/** Prod chạy sau Caddy (HTTPS) nên `secure`; dev là http://localhost */
function cookieBase(req: Request): CookieOptions {
  return { httpOnly: true, secure: req.secure, sameSite: 'lax' };
}
