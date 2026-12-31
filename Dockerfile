FROM node:24-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY server/package*.json ./server/
COPY web/package*.json ./web/

RUN npm install && npm --prefix server install && npm --prefix web install

COPY server ./server
COPY web ./web

RUN npm run build

FROM node:24-alpine
WORKDIR /app

RUN apk add --no-cache rclone

COPY --from=builder /app/server/package*.json ./server/
COPY --from=builder /app/server/node_modules ./server/node_modules
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist

WORKDIR /app/server
EXPOSE 3001
ENV PORT=3001

CMD ["node", "dist/index.js"]
