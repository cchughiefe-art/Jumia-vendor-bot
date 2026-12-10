FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --package-lock-only --ignore-scripts && npm ci --omit=dev && mkdir -p /app/data && chown -R node:node /app
COPY --chown=node:node src ./src
COPY --chown=node:node start.mjs ./
USER node
ENV DATA_DIR=/app/data
VOLUME /app/data
CMD ["node", "start.mjs"]
