# browser-mcp - MCP server for registry introspection (Glama and others)
#
# WHY THIS FILE EXISTS:
# browser-mcp bridges an MCP client (stdio) and a Chrome extension (WebSocket).
# Browser tool calls need a connected browser; without one, they fail. Registries
# such as Glama only need the server to start and answer introspection (tools/list),
# which does not access Chrome.
#
# Measured 2026-07-28: initialize + tools/list without a browser returned all 41 tools.
# That was sufficient for the registry check.
#
# What the image is NOT: a way to use browser-mcp. For real use the server has to run
# on the same machine as Chrome, so the extension can reach the WebSocket port (9876-9895).
# See the README for the right installation.

FROM node:20-alpine

WORKDIR /app

# Dependencies go in a separate layer, reused until the package files change.
# `npm ci` (not `install`) because the lockfile is the truth: the same input must give the same image,
# otherwise the registry checks something other than what we tested.
COPY mcp-server/package.json mcp-server/package-lock.json ./
RUN npm ci --omit=dev

COPY mcp-server/ ./

# stdio transport: no port to expose. The client talks to the process's stdin/stdout.
CMD ["node", "index.js"]
