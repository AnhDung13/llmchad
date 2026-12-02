import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Cùng prefix với Spring: FE gọi /api/... và Vite proxy sang backend nào cũng được
  app.setGlobalPrefix('api');
  // Đọc cookie oauth_state, oauth_login_nonce (đăng nhập Google/GitHub)
  app.use(cookieParser());
  // Tin X-Forwarded-Host/Proto từ proxy trên máy/mạng nội bộ (Vite xfwd, Caddy), giống
  // server.forward-headers-strategy=framework: redirect URI của OAuth trỏ về đúng host trình duyệt thấy
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  // Đóng pool Postgres và Redis khi nhận SIGTERM/SIGINT
  app.enableShutdownHooks();
  // 8081 để chạy song song với Spring (8080)
  await app.listen(process.env.PORT ?? 8081);
}
await bootstrap();
