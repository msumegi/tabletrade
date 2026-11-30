# LearnHere Phase 1 + Phase 2 Production Image (Zero external npm dependencies)
FROM node:24-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    LEARNHERE_DB_PATH=/data/learnhere.sqlite \
    LEARNHERE_PRIVATE_DIR=/private \
    LEARNHERE_DEV_MODE=0

WORKDIR /app

COPY demos/range-path ./demos/range-path
COPY learnhere-server ./learnhere-server
COPY scripts/backup-sqlite.sh ./scripts/backup-sqlite.sh

RUN mkdir -p /data /private && \
    chmod +x /app/scripts/backup-sqlite.sh && \
    chown -R node:node /app /data

USER node
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e 'fetch("http://127.0.0.1:4173/api/health").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'

CMD ["node", "learnhere-server/server.mjs"]
