# ==============================================================================
# Dockerfile for ITSM Helpdesk Web Application
# Stable, production-grade Node.js container (glibc / Debian slim)
# ==============================================================================

FROM node:20-slim

# Set timezone environment variable (handled natively by Node.js ICU)
ENV TZ=Asia/Jakarta
ENV NODE_ENV=production

# Set working directory
WORKDIR /app

# Copy package manifests first for efficient Docker layer caching
COPY package*.json ./

# Install only production dependencies
RUN npm ci --omit=dev

# Copy application source code
COPY . .

# Ensure upload directory exists
RUN mkdir -p public/uploads

# Expose port (default 3001)
EXPOSE 3001

# Native Node.js Healthcheck (no curl/wget needed)
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3001/', (r) => {if (r.statusCode >= 400) process.exit(1)}).on('error', () => process.exit(1))"

# Start server
CMD ["node", "server/index.js"]
