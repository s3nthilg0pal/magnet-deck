FROM node:26-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json index.html style.css main.tsx magnet.d.mts magnet.mjs config.mjs server.mjs ./
RUN npm run build

FROM node:26-alpine AS runtime
LABEL org.opencontainers.image.source="https://github.com/s3nthilg0pal/magnet-deck"

WORKDIR /app
RUN mkdir -p /data && chown node:node /data && chmod 700 /data

COPY package.json index.html server.mjs config.mjs magnet.mjs ./
COPY --from=builder /app/dist ./dist

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3210 \
    CONFIG_PATH=/data/config.json

USER node
EXPOSE 3210

CMD ["node", "server.mjs"]
