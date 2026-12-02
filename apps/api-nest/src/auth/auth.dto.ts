import { z } from 'zod';
import { MessageKey } from '../common/message-key.js';
import { email, notBlank } from '../common/validation.js';
import type { User } from './user.service.js';

// Cùng luật với các record DTO có @NotBlank/@Email/@Size bên Spring. Thứ tự field = thứ tự báo lỗi

export const LoginSchema = z.object({
  email: email(),
  password: notBlank(),
});
export type LoginBody = z.output<typeof LoginSchema>;

const password = () =>
  notBlank().refine((s) => s.length >= 8, {
    error: MessageKey.PASSWORD_TOO_SHORT,
  });

export const RegisterSchema = z.object({
  email: email(),
  password: password(),
  displayName: notBlank().refine((s) => s.length <= 256, {
    error: MessageKey.DISPLAY_NAME_TOO_LONG,
  }),
});
export type RegisterBody = z.output<typeof RegisterSchema>;

export const VerifyEmailSchema = z.object({
  email: email(),
  // Mật khẩu vừa nhập ở form đăng ký: phải khớp bản đăng ký đang chờ (chống bị đăng ký đè, xem AuthService)
  password: notBlank(),
  code: notBlank().refine((s) => s.length === 6, {
    error: MessageKey.INVALID_VERIFY_CODE,
  }),
});
export type VerifyEmailBody = z.output<typeof VerifyEmailSchema>;

export const EmailSchema = z.object({ email: email() });

export const RefreshTokenSchema = z.object({ refreshToken: notBlank() });

export const OAuthExchangeSchema = z.object({ code: notBlank() });

export const ResetTokenSchema = z.object({ token: notBlank() });

export const ResetPasswordSchema = z.object({
  token: notBlank(),
  newPassword: password(),
});

/** Gửi mã xác minh xong (register, resend-verification): số giây mã còn hiệu lực, số giây phải chờ để gửi lại */
export interface VerificationCodeResponse {
  expiresIn: number;
  resendAfter: number;
}

/** Gửi link đặt lại mật khẩu xong: link sống bao lâu, bao lâu nữa mới được gửi lại (giây) */
export type ResetLinkSentResponse = VerificationCodeResponse;

export interface TokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  refreshToken: string;
}

export interface LoginResponse extends TokenResponse {
  user: User;
}
