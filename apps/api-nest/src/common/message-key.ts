// Message key trả về trong field `message` của envelope (thay cho câu chữ viết cứng), giống MessageKey.java.
// Frontend dịch key → câu theo ngôn ngữ người dùng: apps/web/src/locales/{vi,en}/server.json
export const MessageKey = {
  // Xác thực
  LOGIN_SUCCESS: 'auth.loginSuccess',
  REGISTER_SUCCESS: 'auth.registerSuccess',
  LOGOUT_SUCCESS: 'auth.logoutSuccess',
  EMAIL_ALREADY_EXISTS: 'auth.emailAlreadyExists',
  INVALID_CREDENTIALS: 'auth.invalidCredentials',
  INVALID_REFRESH_TOKEN: 'auth.invalidRefreshToken',
  UNAUTHORIZED: 'auth.unauthorized',

  // Xác minh email
  EMAIL_VERIFIED: 'auth.emailVerified',
  VERIFICATION_SENT: 'auth.verificationSent',
  INVALID_VERIFY_CODE: 'auth.invalidVerifyCode',
  VERIFICATION_EXPIRED: 'auth.verificationExpired',
  VERIFY_CODE_EXPIRED: 'auth.verifyCodeExpired',
  VERIFY_ATTEMPTS_EXCEEDED: 'auth.verifyAttemptsExceeded',
  TOO_MANY_REQUESTS: 'auth.tooManyRequests',
  SEND_MAIL_FAILED: 'auth.sendMailFailed',

  // Quên mật khẩu
  PASSWORD_RESET_SENT: 'auth.passwordResetSent',
  PASSWORD_RESET_SUCCESS: 'auth.passwordResetSuccess',
  RESET_TOKEN_INVALID: 'auth.resetTokenInvalid',

  // OAuth (Google, GitHub)
  INVALID_OAUTH_CODE: 'auth.invalidOAuthCode',
  OAUTH_FAILED: 'auth.oauthFailed',
  OAUTH_EMAIL_UNVERIFIED: 'auth.oauthEmailUnverified',

  // Validation
  VALIDATION_FAILED: 'validation.failed',
  FIELD_REQUIRED: 'validation.required',
  EMAIL_INVALID: 'validation.emailInvalid',
  PASSWORD_TOO_SHORT: 'validation.passwordTooShort',
  DISPLAY_NAME_TOO_LONG: 'validation.displayNameTooLong',
  MALFORMED_JSON: 'validation.malformedJson',
  TYPE_MISSMATCH: 'validation.argumentTypeMismatch',
  TITLE_TOO_LONG: 'validation.titleTooLong',
  PAGE_INVALID: 'validation.pageInvalid',
  PAGE_SIZE_INVALID: 'validation.pageSizeInvalid',

  // Hội thoại, LLM
  CONVERSATION_NOT_FOUND: 'conversation.notFound',
  LLM_FAILED: 'llm.failed',

  // Lỗi chung
  NOT_FOUND: 'error.notFound',
  METHOD_NOT_ALLOWED: 'error.methodNotAllowed',
  INTERNAL_ERROR: 'error.internal',
} as const;
