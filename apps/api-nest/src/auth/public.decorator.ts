import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';

export const IS_PUBLIC = 'isPublic';

/** Endpoint không cần header Authorization (như permitAll() trong SecurityConfig.java) */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export type AuthedRequest = Request & { userId?: string };

/** id của user đang đăng nhập (claim `sub` của JWT), JwtAuthGuard gắn vào request */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): string =>
    ctx.switchToHttp().getRequest<AuthedRequest>().userId!,
);
