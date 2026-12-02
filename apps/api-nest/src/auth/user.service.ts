import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app-exception.js';
import { MessageKey } from '../common/message-key.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** User trả cho frontend (không có password_hash) */
export interface User {
  id: string;
  email: string;
  displayName: string;
  createdAt: Date;
}

export interface UserCredentials {
  user: User;
  passwordHash: string | null;
}

const USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  createdAt: true,
} as const;

/** Gộp UserService + UserRepository của Spring */
@Injectable()
export class UserService {
  constructor(private readonly prisma: PrismaService) {}

  /** Token hợp lệ nhưng user đã bị xoá → 401 auth.unauthorized */
  async getUserById(userId: string): Promise<User> {
    const user = await this.findById(userId);
    if (!user) {
      throw new AppException(HttpStatus.UNAUTHORIZED, MessageKey.UNAUTHORIZED);
    }
    return user;
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id }, select: USER_SELECT });
  }

  async existsEmail(email: string): Promise<boolean> {
    const found = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    return found !== null;
  }

  async findCredentialsByEmail(email: string): Promise<UserCredentials | null> {
    const row = await this.prisma.user.findUnique({
      where: { email },
      select: { ...USER_SELECT, passwordHash: true },
    });
    if (!row) return null;
    const { passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  /** email_verified_at để DB tự lấy now() (mọi user mới đều đã xác minh email hoặc đăng nhập qua provider) */
  insertUser(
    email: string,
    passwordHash: string | null,
    displayName: string,
  ): Promise<User> {
    return this.prisma.user.create({
      data: { email, passwordHash, displayName },
      select: USER_SELECT,
    });
  }

  /**
   * Google/GitHub vừa xác nhận người này là chủ email → đánh dấu user đã xác minh.
   * Nếu trước đó user CHƯA từng xác minh (tài khoản tạo trước khi có bước xác minh email), mật khẩu có thể do
   * kẻ gian đặt khi đăng ký bằng email của người khác → xoá mật khẩu. Đã xác minh rồi thì giữ nguyên mật khẩu.
   * Một câu UPDATE: CASE đọc giá trị email_verified_at CŨ (trước khi câu lệnh này đổi nó).
   */
  async markEmailVerifiedByProvider(userId: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE users
      SET password_hash = CASE WHEN email_verified_at IS NULL THEN NULL ELSE password_hash END,
          email_verified_at = COALESCE(email_verified_at, now())
      WHERE id = ${userId}::uuid`;
  }

  /**
   * Đặt lại mật khẩu qua link trong mail = vừa chứng minh sở hữu email → đánh dấu đã xác minh luôn.
   * false = không có user này (đã bị xoá)
   */
  async updatePassword(userId: string, passwordHash: string): Promise<boolean> {
    const count = await this.prisma.$executeRaw`
      UPDATE users
      SET password_hash = ${passwordHash},
          email_verified_at = COALESCE(email_verified_at, now())
      WHERE id = ${userId}::uuid`;
    return count === 1;
  }
}
