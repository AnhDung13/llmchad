import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../common/app-exception.js';
import { type AuthedRequest, IS_PUBLIC } from './public.decorator.js';
import { TokenService } from './token.service.js';

/**
 * Guard toàn cục (APP_GUARD): mọi endpoint cần `Authorization: Bearer <accessToken>`, trừ endpoint có @Public().
 * Thiếu token, sai chữ ký hoặc hết hạn → 401 (frontend gọi /auth/refresh rồi gửi lại).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
        ctx.getHandler(),
        ctx.getClass(),
      ])
    ) {
      return true;
    }
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    const userId = match ? await this.tokens.verifyAccessToken(match[1]) : null;
    if (!userId) {
      // Giống resource server của Spring: 401 không kèm message key
      throw new AppException(HttpStatus.UNAUTHORIZED, null);
    }
    req.userId = userId;
    return true;
  }
}
