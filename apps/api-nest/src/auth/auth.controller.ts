import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { success } from '../common/api-response.js';
import { MessageKey } from '../common/message-key.js';
import { ZodPipe } from '../common/validation.js';
import { langOf } from '../mail/mail.service.js';
import {
  EmailSchema,
  LoginSchema,
  OAuthExchangeSchema,
  RefreshTokenSchema,
  RegisterSchema,
  ResetPasswordSchema,
  ResetTokenSchema,
  VerifyEmailSchema,
} from './auth.dto.js';
import type { z } from 'zod';
import { AuthService } from './auth.service.js';
import {
  LOGIN_NONCE_COOKIE,
  LOGIN_NONCE_COOKIE_PATH,
} from './oauth/oauth-login.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { CurrentUser, Public } from './public.decorator.js';
import { UserService } from './user.service.js';

// Nest mặc định trả 201 cho POST; Spring trả 200 nên hầu hết endpoint đặt lại @HttpCode(200)
@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodPipe(LoginSchema)) body: z.output<typeof LoginSchema>,
  ) {
    return success(
      HttpStatus.OK,
      MessageKey.LOGIN_SUCCESS,
      await this.auth.login(body),
    );
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body(new ZodPipe(RegisterSchema)) body: z.output<typeof RegisterSchema>,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    return success(
      HttpStatus.CREATED,
      MessageKey.REGISTER_SUCCESS,
      await this.auth.register(body, langOf(acceptLanguage)),
    );
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body(new ZodPipe(RefreshTokenSchema))
    body: z.output<typeof RefreshTokenSchema>,
  ) {
    return success(
      HttpStatus.OK,
      null,
      await this.auth.refresh(body.refreshToken),
    );
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(
    @Body(new ZodPipe(VerifyEmailSchema))
    body: z.output<typeof VerifyEmailSchema>,
  ) {
    return success(
      HttpStatus.OK,
      MessageKey.EMAIL_VERIFIED,
      await this.auth.verifyEmail(body),
    );
  }

  /** Luôn 200 dù email có tồn tại hay không (không cho dò email). Gửi lại link = gọi lại endpoint này */
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(
    @Body(new ZodPipe(EmailSchema)) body: z.output<typeof EmailSchema>,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    return success(
      HttpStatus.OK,
      MessageKey.PASSWORD_RESET_SENT,
      await this.passwordReset.requestReset(body.email, langOf(acceptLanguage)),
    );
  }

  /** Link còn dùng được không. Không xoá token: trình quét link của Gmail/Outlook mở trước cũng không làm hỏng link */
  @Post('reset-password/validate')
  @HttpCode(HttpStatus.OK)
  async validateResetToken(
    @Body(new ZodPipe(ResetTokenSchema))
    body: z.output<typeof ResetTokenSchema>,
  ) {
    await this.passwordReset.validateToken(body.token);
    return success(HttpStatus.OK, null, null);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body(new ZodPipe(ResetPasswordSchema))
    body: z.output<typeof ResetPasswordSchema>,
  ) {
    await this.passwordReset.resetPassword(body.token, body.newPassword);
    return success(HttpStatus.OK, MessageKey.PASSWORD_RESET_SUCCESS, null);
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  async resendVerification(
    @Body(new ZodPipe(EmailSchema)) body: z.output<typeof EmailSchema>,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    return success(
      HttpStatus.OK,
      MessageKey.VERIFICATION_SENT,
      await this.auth.resendVerificationCode(
        body.email,
        langOf(acceptLanguage),
      ),
    );
  }

  @Post('oauth/exchange')
  @HttpCode(HttpStatus.OK)
  async exchangeOAuthCode(
    @Body(new ZodPipe(OAuthExchangeSchema))
    body: z.output<typeof OAuthExchangeSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Mã chỉ dùng 1 lần: xoá cookie dù đổi thành công hay không
    res.clearCookie(LOGIN_NONCE_COOKIE, { path: LOGIN_NONCE_COOKIE_PATH });
    const nonce = (req.cookies as Record<string, string | undefined>)[
      LOGIN_NONCE_COOKIE
    ];
    return success(
      HttpStatus.OK,
      MessageKey.LOGIN_SUCCESS,
      await this.auth.loginWithOAuthCode(body.code, nonce),
    );
  }

  /** 204 không body, như ResponseEntity.noContent() */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Body(new ZodPipe(RefreshTokenSchema))
    body: z.output<typeof RefreshTokenSchema>,
  ) {
    await this.auth.logout(body.refreshToken);
  }
}

@Controller('me')
export class UserController {
  constructor(private readonly users: UserService) {}

  @Get()
  async me(@CurrentUser() userId: string) {
    return success(HttpStatus.OK, null, await this.users.getUserById(userId));
  }
}
