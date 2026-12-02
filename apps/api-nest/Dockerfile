# Build từ thư mục gốc repo (lockfile của npm workspaces nằm ở root):
#   docker build -f apps/api-nest/Dockerfile -t llmchad-api-nest .
# File bỏ qua khi build: apps/api-nest/Dockerfile.dockerignore (BuildKit tự đọc file cùng tên với Dockerfile)

FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
# Chỉ copy package.json trước để layer `npm ci` được cache khi chỉ sửa code.
# npm ci kiểm tra lockfile với mọi workspace, nên cần cả package.json của apps/web
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/api-nest/package.json apps/api-nest/
# --ignore-scripts: postinstall (prisma generate) cần schema chưa copy vào; chạy riêng ở dưới
RUN npm ci --workspace=api-nest --ignore-scripts
COPY apps/api-nest apps/api-nest
WORKDIR /app/apps/api-nest
# Client Prisma sinh vào src/generated rồi được tsc biên dịch cùng app
RUN npx prisma generate && npm run build

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api-nest/package.json apps/api-nest/
# `npm ci --workspace` vẫn cài cả cây của mọi workspace (react-dom của web...). Bỏ apps/web khỏi workspaces rồi
# `npm install`: lockfile vẫn ghim version, chỉ còn dependency chạy thật của api-nest.
# --omit=optional: prisma CLI (kèm Studio/React/PGlite, ~250MB) vừa là devDependency vừa là optional peer của
# @prisma/client (lockfile ghi "devOptional"), chỉ --omit=dev thì npm vẫn cài. Runtime không cần CLI
RUN npm pkg set workspaces='["apps/api-nest"]' --json \
  && npm install --workspace=api-nest --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
  && npm cache clean --force

FROM node:24-alpine
ENV NODE_ENV=production PORT=8081
WORKDIR /app
# npm workspaces hoist package lên /app/node_modules, phần còn lại nằm ở apps/api-nest/node_modules
COPY --from=deps --chown=node:node /app/node_modules node_modules
COPY --from=deps --chown=node:node /app/apps/api-nest/node_modules* apps/api-nest/node_modules/
COPY --from=build --chown=node:node /app/apps/api-nest/dist apps/api-nest/dist
COPY --chown=node:node apps/api-nest/package.json apps/api-nest/
WORKDIR /app/apps/api-nest
USER node
EXPOSE 8081
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1
# node là PID 1 và tự xử lý SIGTERM: enableShutdownHooks() đóng Postgres/Redis trước khi thoát
CMD ["node", "dist/main.js"]
