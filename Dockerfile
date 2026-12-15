FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json vite.config.ts index.html ./
COPY scripts ./scripts
COPY src ./src
COPY server ./server
COPY lib ./lib
COPY public ./public
RUN npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV TESSDATA_PATH=/app/tesseract
ENV VISION_MODEL_PATH=/app/vision-assets/clip-vit-base-patch32-vision-quantized.onnx
WORKDIR /app
# onnxruntime-node (recherche visuelle) nécessite une base glibc, d'où Debian slim.
RUN groupadd --system vinora && useradd --system --gid vinora --home-dir /home/vinora --create-home --shell /usr/sbin/nologin vinora \
  && mkdir -p /data /uploads /backups \
  && chown -R vinora:vinora /data /uploads /backups
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build --chown=vinora:vinora /app/dist ./dist
COPY --from=build --chown=vinora:vinora /app/public/tesseract ./tesseract
COPY --from=build --chown=vinora:vinora /app/vision-assets ./vision-assets
COPY --from=build --chown=vinora:vinora /app/src/aura ./src/aura
# Les migrations sont lues depuis le répertoire de travail (/app), pas depuis dist.
COPY --from=build --chown=vinora:vinora /app/server/db/migrations ./server/db/migrations
COPY scripts/docker-entrypoint.sh /usr/local/bin/vinora-entrypoint
RUN sed -i 's/\r$//' /usr/local/bin/vinora-entrypoint && chmod 755 /usr/local/bin/vinora-entrypoint
# L'entrypoint démarre en root pour corriger la propriété des volumes
# persistants (changement d'UID entre Alpine et Debian), puis relance le
# serveur sous l'utilisateur vinora.
ENTRYPOINT ["/usr/local/bin/vinora-entrypoint"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server/index.js"]
