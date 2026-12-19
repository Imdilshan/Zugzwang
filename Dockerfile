FROM node:22-bookworm AS base
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY tsconfig.base.json ./

FROM base AS api
COPY apps/api apps/api
RUN npm run generate && npm run build -w apps/api
USER node
CMD ["sh", "-c", "npm run migrate -w apps/api && exec node apps/api/dist/main.js"]

FROM base AS web
COPY --chown=node:node apps/web apps/web
RUN npm run build -w apps/web
USER node
CMD ["npm", "exec", "-w", "apps/web", "--", "vite", "preview", "--configLoader", "native", "--mode", "docker", "--host", "0.0.0.0", "--strictPort"]
