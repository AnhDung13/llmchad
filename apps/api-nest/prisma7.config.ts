import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Đọc DATABASE_URL từ .env (Node 21+ có sẵn process.loadEnvFile, không cần dotenv)
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    // `prisma generate` không cần DB, nên không bắt buộc có biến này
    url: process.env.DATABASE_URL ?? '',
  },
});
