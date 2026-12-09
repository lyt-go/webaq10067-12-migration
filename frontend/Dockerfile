# 多阶段：先做可复现静态生产发行，再用零依赖 Node 静态服务器送达。
FROM node:20-alpine AS build
WORKDIR /srv/web
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN node release/release-cli.mjs publish

FROM node:20-alpine
WORKDIR /srv/web
COPY --from=build /srv/web/releases ./releases
EXPOSE 8080
CMD ["node", "release/release-serve.mjs", "--host", "0.0.0.0", "--port", "8080"]
