# ---------- Stage 1: Build ----------
FROM node:20-alpine AS build
 
WORKDIR /app
 
# Dependency files age copy kore cache use korbo
COPY package*.json ./
RUN npm ci
 
# Baki source code copy
COPY . .
 
# Vite production build (default output: dist/)
RUN npm run build
 
# ---------- Stage 2: Serve with Nginx ----------
FROM nginx:alpine
 
# Custom nginx config (SPA routing er jonno)
COPY nginx.conf /etc/nginx/conf.d/default.conf
 
# Build stage theke static files copy
COPY --from=build /app/dist /usr/share/nginx/html
 
EXPOSE 80
 
CMD ["nginx", "-g", "daemon off;"]