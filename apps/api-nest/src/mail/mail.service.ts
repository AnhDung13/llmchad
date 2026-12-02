import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'node:fs';
import nodemailer, { type Transporter } from 'nodemailer';
import { AppException } from '../common/app-exception.js';
import { MessageKey } from '../common/message-key.js';

const LOGO_URL = 'https://llmchad.site/apple-touch-icon.png';

const VERIFICATION_TEXTS = {
  vi: {
    subject: 'Xác minh email của bạn trên LLM Chad',
    preheader: (code: string, min: number) =>
      `Mã xác minh của bạn là ${code}, có hiệu lực trong ${min} phút.`,
    title: 'Mã xác minh của bạn',
    intro:
      'Bạn nhận được email này vì vừa đăng ký tài khoản LLM Chad. Nhập mã bên dưới để hoàn tất.',
    ignore: 'Nếu bạn không đăng ký, hãy bỏ qua email này.',
    expires: (min: number) => `Mã có hiệu lực trong ${min} phút.`,
  },
  en: {
    subject: 'Verify your email for LLM Chad',
    preheader: (code: string, min: number) =>
      `Your verification code is ${code}. It expires in ${min} minutes.`,
    title: 'Your verification code',
    intro:
      "You're receiving this email because you just signed up for LLM Chad. Enter the code below to finish.",
    ignore: "If you didn't sign up, you can safely ignore this email.",
    expires: (min: number) => `The code expires in ${min} minutes.`,
  },
};

const RESET_TEXTS = {
  vi: {
    subject: 'Đặt lại mật khẩu LLM Chad',
    preheader: (min: number) =>
      `Bấm vào link để đặt mật khẩu mới, link có hiệu lực trong ${min} phút.`,
    title: 'Đặt lại mật khẩu',
    intro:
      'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản LLM Chad của bạn. Bấm nút bên dưới để tạo mật khẩu mới.',
    buttonLabel: 'Đặt lại mật khẩu',
    fallback: 'Nút không hoạt động? Sao chép link này vào trình duyệt:',
    ignore:
      'Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn sẽ không thay đổi.',
    expires: (min: number) =>
      `Link có hiệu lực trong ${min} phút và chỉ dùng được một lần.`,
  },
  en: {
    subject: 'Reset your LLM Chad password',
    preheader: (min: number) =>
      `Use the link to set a new password. It expires in ${min} minutes.`,
    title: 'Reset your password',
    intro:
      'We received a request to reset the password for your LLM Chad account. Click the button below to choose a new one.',
    buttonLabel: 'Reset password',
    fallback: 'Button not working? Copy this link into your browser:',
    ignore:
      "If you didn't request this, you can ignore this email. Your password won't change.",
    expires: (min: number) =>
      `The link expires in ${min} minutes and can only be used once.`,
  },
};

export type Lang = 'vi' | 'en';

/** Ngôn ngữ của mail theo header Accept-Language (frontend gửi ngôn ngữ đang chọn), mặc định tiếng Việt */
export function langOf(acceptLanguage: string | undefined): Lang {
  return acceptLanguage?.trim().toLowerCase().startsWith('en') ? 'en' : 'vi';
}

/** Gửi mail qua Gmail SMTP, giống EmailService.java (cùng template HTML) */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly from: string;
  private readonly verificationTemplate = readTemplate('verification-code');
  private readonly resetPasswordTemplate = readTemplate('password-reset');

  constructor(config: ConfigService) {
    const user = config.get<string>('VALIDATION_MAIL') ?? '';
    this.from = `LLM Chad <${user}>`;
    // VALIDATION_PWD là App Password 16 ký tự, không phải mật khẩu Gmail
    this.transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user, pass: config.get<string>('VALIDATION_PWD') ?? '' },
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 5000,
    });
  }

  async sendVerificationCode(
    to: string,
    code: string,
    validForSeconds: number,
    lang: Lang,
  ): Promise<void> {
    const t = VERIFICATION_TEXTS[lang];
    const minutes = Math.floor(validForSeconds / 60);
    const expires = t.expires(minutes);
    const html = fill(this.verificationTemplate, {
      lang,
      title: t.title,
      preheader: t.preheader(code, minutes),
      logoUrl: LOGO_URL,
      intro: t.intro,
      code,
      ignore: t.ignore,
      expires,
      footer: footer(),
    });
    const text = `${t.title}: ${code}\n\n${t.ignore} ${expires}`;
    await this.send(to, t.subject, text, html, 'xác minh');
  }

  async sendPasswordResetLink(
    to: string,
    url: string,
    validForSeconds: number,
    lang: Lang,
  ): Promise<void> {
    const t = RESET_TEXTS[lang];
    const minutes = Math.floor(validForSeconds / 60);
    const expires = t.expires(minutes);
    const html = fill(this.resetPasswordTemplate, {
      lang,
      title: t.title,
      preheader: t.preheader(minutes),
      logoUrl: LOGO_URL,
      intro: t.intro,
      buttonLabel: t.buttonLabel,
      fallback: t.fallback,
      resetUrl: url,
      ignore: t.ignore,
      expires,
      footer: footer(),
    });
    const text = `${t.title}: ${url}\n\n${t.ignore} ${expires}`;
    await this.send(to, t.subject, text, html, 'đặt lại mật khẩu');
  }

  private async send(
    to: string,
    subject: string,
    text: string,
    html: string,
    purpose: string,
  ): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: this.from,
        to,
        subject,
        text,
        html,
      });
    } catch (e) {
      this.logger.error(`Gửi mail ${purpose} tới ${to} thất bại`, e as Error);
      throw new AppException(
        HttpStatus.BAD_GATEWAY,
        MessageKey.SEND_MAIL_FAILED,
      );
    }
  }
}

function footer(): string {
  return `© ${new Date().getFullYear()} LLM Chad`;
}

function fill(template: string, values: Record<string, string>): string {
  let result = template;
  for (const [key, value] of Object.entries(values)) {
    result = result.replaceAll(`{{${key}}}`, value);
  }
  return result;
}

// nest-cli.json copy src/mail/templates sang dist/mail/templates (assets), nên đường dẫn tương đối giữ nguyên
function readTemplate(name: string): string {
  return readFileSync(
    new URL(`./templates/${name}.html`, import.meta.url),
    'utf8',
  );
}
