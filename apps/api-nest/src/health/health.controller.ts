import { Controller, Get, Inject } from '@nestjs/common';
import { Redis } from 'ioredis';
import { Public } from '../auth/public.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { REDIS } from '../redis/redis.module.js';

// GET /api/health: kiểm tra kết nối Postgres và Redis. Không cần đăng nhập
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get()
  async check() {
    await this.prisma.$queryRaw`select 1`;
    await this.redis.ping();
    return { status: 'up' };
  }
}
