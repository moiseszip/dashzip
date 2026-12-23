# Dash.zip num container só (API + painel). Contexto do build: a raiz do repositório.
FROM node:22-slim AS base
WORKDIR /app

FROM base AS geo
COPY deploy/vps/baixar-geo.mjs ./
RUN node baixar-geo.mjs geo.mmdb

FROM base AS manifests
COPY package.json package-lock.json ./
COPY packages/backend/package.json packages/backend/
COPY packages/frontend/package.json packages/frontend/

FROM manifests AS build
RUN npm ci --no-audit --no-fund
COPY . .
# Só o que o painel embute no navegador: URL e chave anon do Supabase e os textos da política de privacidade.
ARG SUPABASE_URL
ARG SUPABASE_ANON_KEY
ARG VITE_PRIVACY_CONTROLLER
ARG VITE_PRIVACY_CONTACT_EMAIL
ARG VITE_PRIVACY_META_APP
ARG VITE_PRIVACY_INSTAGRAM_ACCOUNT
ARG VITE_PRIVACY_HOSTING
RUN test -n "$SUPABASE_URL" && test -n "$SUPABASE_ANON_KEY" && npm run build

FROM manifests AS deps
RUN npm ci --omit=dev --no-audit --no-fund -w @dashzip/backend
COPY deploy/vps/package.json deploy/vps/package-lock.json deploy/vps/
RUN npm ci --omit=dev --no-audit --no-fund --prefix deploy/vps

FROM base
ENV NODE_ENV=production PORT=3000
COPY --from=deps /app ./
COPY --from=build /app/packages/backend/dist packages/backend/dist
COPY --from=build /app/packages/frontend/dist packages/frontend/dist
COPY --from=geo /app/geo.mmdb deploy/vps/geo.mmdb
COPY deploy/vps/*.cjs deploy/vps/
COPY vercel.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "deploy/vps/server.cjs"]
