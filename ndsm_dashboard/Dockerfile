FROM node:22-alpine
WORKDIR /app
COPY server.js config.example.json ./
COPY vendor ./vendor
COPY public ./public
ENV NODE_ENV=production
CMD ["node", "server.js"]
