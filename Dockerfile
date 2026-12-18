# Stage 1: Build workspace (core + demo)
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/core/package.json ./packages/core/
COPY apps/demo/package.json ./apps/demo/
RUN npm ci

COPY tsconfig.base.json ./
COPY packages/core ./packages/core
COPY apps/demo ./apps/demo

RUN npm run build:core && npm run build:demo

# Stage 2: Production static runtime with Nginx (matches personal-website pattern)
FROM nginx:alpine AS runtime

RUN rm /etc/nginx/conf.d/default.conf
COPY apps/demo/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/demo/dist /usr/share/nginx/html

# Create non-root user
RUN addgroup -g 1001 -S appgroup && \
    adduser -u 1001 -S appuser -G appgroup && \
    chown -R appuser:appgroup /usr/share/nginx/html && \
    chown -R appuser:appgroup /var/cache/nginx && \
    chown -R appuser:appgroup /var/log/nginx && \
    touch /var/run/nginx.pid && \
    chown -R appuser:appgroup /var/run/nginx.pid

USER appuser

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD wget -q --spider http://127.0.0.1:3000/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
