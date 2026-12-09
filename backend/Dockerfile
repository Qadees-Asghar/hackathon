# Adapted from vc-vishva/collab-doc-editor.
# ---------- build stage ----------
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---------- runtime stage ----------
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 4000
# Apply pending migrations, then start the API.
CMD ["sh", "-c", "npx typeorm migration:run -d dist/config/data-source.js && node dist/server.js"]
