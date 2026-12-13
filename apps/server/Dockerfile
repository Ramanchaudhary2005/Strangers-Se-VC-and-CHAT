FROM node:20-alpine AS base

FROM base AS build

WORKDIR /workspace
COPY apps/server/package.json apps/server/package-lock.json ./apps/server/
COPY packages/shared ./packages/shared
WORKDIR /workspace/apps/server
RUN npm ci
COPY apps/server/tsconfig.json ./tsconfig.json
COPY apps/server/tsconfig.prisma.json ./tsconfig.prisma.json
COPY apps/server/prisma.config.ts ./prisma.config.ts
COPY apps/server/src ./src
COPY apps/server/prisma ./prisma
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /workspace
COPY apps/server/package.json apps/server/package-lock.json ./apps/server/
COPY packages/shared ./packages/shared
WORKDIR /workspace/apps/server
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /workspace/apps/server/dist ./dist
COPY --from=build /workspace/apps/server/prisma ./prisma
COPY --from=build /workspace/apps/server/prisma.config.ts ./prisma.config.ts
USER node
EXPOSE 4000
CMD ["npm", "run", "start:prod"]
