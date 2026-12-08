FROM node:22-alpine AS build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY backend/club-settings.json /app/backend/
COPY backend/app/club_menu.json /app/backend/app/
ARG VITE_YANDEX_MAPS_KEY
ARG VITE_ORDERING_ENABLED=false
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist/ /usr/share/nginx/html/
