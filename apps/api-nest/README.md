# api-nest

Bản viết lại `apps/api` (Spring Boot) bằng NestJS 12, theo cùng contract [docs/api-contract.md](../../docs/api-contract.md).
Dùng chung Postgres, Redis và `JWT_SECRET` với Spring, nên frontend đổi qua lại hai backend mà không phải đăng nhập lại.

| | Spring (`apps/api`) | Nest (`apps/api-nest`) |
|---|---|---|
| Cổng | 8080 | 8081 |
| Truy cập DB | `JdbcClient` | Prisma 7 (`PrismaService`, adapter `pg`) |
| Schema | Flyway (nguồn gốc) | `prisma db pull` từ DB đã migrate |
| Redis | `StringRedisTemplate` | `ioredis` (inject bằng token `REDIS`) |
| Validation | `@Valid` + Jakarta | Zod (`ZodPipe`, trả key của trường lỗi đầu tiên) |
| JWT, mật khẩu | Nimbus (HS256), BCrypt | `jose` (HS256), `bcryptjs` |
| Đăng nhập Google/GitHub | `oauth2Login()` | tự viết ([oauth.controller.ts](src/auth/oauth/oauth.controller.ts)), `state` giữ trong cookie |
| Mail | `JavaMailSender` | `nodemailer` (cùng template HTML) |
| SSE | `SseEmitter` + Redis Streams | ghi thẳng `text/event-stream` + Redis Streams (`XREAD BLOCK` trên connection riêng) |

Đã port đủ mọi endpoint của Spring. Các key Redis (`refresh_token:*`, `pending_register:*`, `reset_token:*`,
`oauth_code:*`, `chat:stream:*`...) giống hệt, nên đăng ký ở backend này rồi xác minh ở backend kia vẫn được.

## Cấu trúc

```
src/
  common/   envelope, AppException, AllExceptionsFilter, ZodPipe, PagingPipe, sha256/randomCode
  auth/     register, verify-email, login, refresh, logout, quên mật khẩu, /me, JwtAuthGuard (global, @Public để bỏ qua)
  auth/oauth/  /api/oauth2/authorization/:provider, /api/login/oauth2/code/:provider, mã dùng 1 lần
  chat/     conversations, messages, stream SSE, web search (Tavily/TinyFish), tự đặt tiêu đề
  mail/     MailService + template (copy sang dist qua assets của nest-cli)
```

Khác Spring một chút: Spring giữ `state` của OAuth trong session, Nest giữ trong cookie HttpOnly
(`Path=/api/login/oauth2`); bấm Dừng thì Nest huỷ luôn request tới LLM (Spring chỉ ngừng đọc).

## Chạy

```bash
cp .env.example .env          # hoặc copy giá trị từ apps/api/.env
npm run dev:nest              # ở thư mục gốc repo
curl localhost:8081/api/health
```

Cổng 5432/6379 đang bị project khác chiếm thì tắt nó rồi `docker compose up -d` ở thư mục gốc.

Cho frontend gọi Nest thay vì Spring: đặt `VITE_API_URL=http://localhost:8081` trong `apps/web/.env.local` rồi chạy lại `npm run dev:web`.

## Docker

Build từ thư mục gốc repo (Dockerfile cần `package-lock.json` của npm workspaces ở root):

```bash
docker build -f apps/api-nest/Dockerfile -t llmchad-api-nest .
docker run --rm -p 8081:8081 --env-file apps/api-nest/.env \
  -e DATABASE_URL=postgres://llmchad:llmchad@host.docker.internal:5432/llmchad \
  -e REDIS_HOST=host.docker.internal llmchad-api-nest
```

- 3 stage: build (`prisma generate` + `nest build`), deps (chỉ dependency production), runtime (`node:24-alpine`, user `node`).
- Stage deps bỏ `apps/web` khỏi workspaces và cài `--omit=dev --omit=optional`. Thiếu `--omit=optional` thì npm vẫn
  cài prisma CLI (kèm Studio, React, PGlite), vì lockfile ghi nó là `devOptional` (optional peer của `@prisma/client`).
- File bỏ qua khi build: [Dockerfile.dockerignore](Dockerfile.dockerignore) (BuildKit đọc file cùng tên với Dockerfile),
  nên không ảnh hưởng `.dockerignore` của `apps/api`.
- Có `HEALTHCHECK` gọi `/api/health`.

## CI

Job `api-nest` trong [.github/workflows/pr-check.yml](../../.github/workflows/pr-check.yml) chạy khi PR đụng
`apps/api-nest/**` hoặc lockfile: lint, build (tsc), unit test, e2e (Postgres + Redis service), build image (không push).
Chưa có workflow deploy vì Nest mới chạy ở local.

## Schema

Spring chạy Flyway trước (khởi động `apps/api` một lần), sau đó:

```bash
npm run db:pull               # đọc lại prisma/schema.prisma từ DB rồi prisma generate
```

Không dùng `prisma migrate` ở đây. Tên model/field đã đổi sang PascalCase/camelCase bằng `@@map`/`@map`; `db pull` giữ nguyên các tên này.
Client sinh ra ở `src/generated/prisma` (không commit), `npm install` tự chạy `prisma generate`.

Cài Prisma đúng major 7: tag `latest` trên npm đang là bản 8 pre-release.

## Test

```bash
npm test                      # unit (Vitest)
npm run test:e2e              # e2e, cần Postgres + Redis (đọc .env)
```
