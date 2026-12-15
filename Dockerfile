FROM node:22-bookworm-slim AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY . .
RUN npm run validate && npm test && npm run package && npm run check:package

FROM node:22-bookworm-slim
WORKDIR /srv/beezers
COPY --from=build --chown=node:node /build/artifacts/Beezers/ ./
RUN mkdir -p /var/lib/beezers && chown node:node /var/lib/beezers
ENV HOST=0.0.0.0 PORT=4173 NODE_ENV=production
USER node
EXPOSE 4173
HEALTHCHECK --interval=15s --start-interval=1s --timeout=5s --start-period=8s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "Beezers.mjs"]
