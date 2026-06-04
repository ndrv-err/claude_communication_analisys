# TypeScript analysis toolchain for Claude Code communication logs.
# Host needs only Docker — Node/tsx live in the image.
FROM node:22-alpine

WORKDIR /work

# Install dependencies first so this layer is cached across source edits.
# (No lockfile is committed; npm install resolves devDeps at build time.)
COPY package.json ./
RUN npm install --no-audit --no-fund

ENV NODE_ENV=development

# Source is bind-mounted at /work at runtime via docker-compose.
# compose overrides this with `npm run sync|extract|analyze`.
CMD ["npm", "run", "analyze"]
