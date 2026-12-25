# ==============================================================================
# QAssistly Multi-Stage Production Dockerfile
# Targets:
#   - api-production (Node.js API with non-root user)
#   - web-production (Nginx SPA + Reverse Proxy)
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: Build Dependencies & Compile Assets
# ------------------------------------------------------------------------------
FROM node:22-alpine AS builder

WORKDIR /workspace

# Install native build tools for compiling argon2
RUN apk add --no-cache python3 make g++

# Copy package manifests for workspace caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

# Install full dependencies
RUN npm ci

# Copy source code
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY apps/web ./apps/web

# Build shared package first, then api and web
RUN npm run build --workspace packages/shared
RUN npm run build --workspace apps/api
RUN npm run build --workspace apps/web

# Prune dev dependencies in api for lean production image
WORKDIR /workspace/apps/api
RUN npm prune --omit=dev

# ------------------------------------------------------------------------------
# Stage 2: Production API Image
# ------------------------------------------------------------------------------
FROM node:22-alpine AS api-production

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000

# Security: run as non-root user 'node'
RUN chown -R node:node /app

# Copy production artifacts
COPY --chown=node:node --from=builder /workspace/package.json /workspace/package-lock.json /workspace/
COPY --chown=node:node --from=builder /workspace/packages/shared /workspace/packages/shared
COPY --chown=node:node --from=builder /workspace/apps/api/node_modules ./node_modules
COPY --chown=node:node --from=builder /workspace/apps/api/dist ./dist
COPY --chown=node:node --from=builder /workspace/apps/api/package.json ./

USER node

EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:4000/api/live || exit 1

CMD ["node", "dist/index.js"]

# ------------------------------------------------------------------------------
# Stage 3: Production Web Image (Nginx)
# ------------------------------------------------------------------------------
FROM nginx:1.27-alpine AS web-production

# Remove default nginx assets
RUN rm -rf /usr/share/nginx/html/*

# Copy compiled frontend from builder
COPY --from=builder /workspace/apps/web/dist /usr/share/nginx/html

# Copy custom production nginx configuration
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:80/nginx-health || exit 1

CMD ["nginx", "-g", "daemon off;"]
