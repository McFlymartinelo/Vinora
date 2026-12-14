FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json vite.config.ts index.html ./
COPY scripts ./scripts
COPY src ./src
COPY server ./server
COPY public ./public
RUN npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
ENV TESSDATA_PATH=/app/tesseract
WORKDIR /app
RUN addgroup -S vinora && adduser -S -G vinora vinora \
  && mkdir -p /data /uploads /backups \
  && chown -R vinora:vinora /data /uploads /backups
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build --chown=vinora:vinora /app/dist ./dist
COPY --from=build --chown=vinora:vinora /app/public/tesseract ./tesseract
COPY --from=build --chown=vinora:vinora /app/src/aura ./src/aura
# Les migrations sont lues depuis le répertoire de travail (/app), pas depuis dist.
COPY --from=build --chown=vinora:vinora /app/server/db/migrations ./server/db/migrations
USER vinora
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server/index.js"]
