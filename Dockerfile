# browser-mcp - MCP server for registry introspection (Glama and others)
#
# WHY THIS FILE EXISTS:
# browser-mcp is a bridge between an MCP client (stdio) and a Chrome extension (WebSocket).
# That sounds like something that cannot run in a container - and tool CALLS cannot:
# without a browser on the other end they fail. But registries such as Glama only require that
# the server STARTS and answers introspection (tools/list), and that path never touches Chrome.
#
# Measured 2026-07-28: an initialize + tools/list against `node index.js` without any browser
# returned all 41 tools. That is why this is enough to pass the check and get a score.
#
# What the image is NOT: a way to use browser-mcp. For real use the server has to run
# on the same machine as Chrome, so the extension can reach the WebSocket port (9876-9895).
# See the README for the right installation.

FROM node:20-alpine

WORKDIR /app

# Dependencies first - a separate layer, so they are only reinstalled when the manifest changes.
# `npm ci` (not `install`) because the lockfile is the truth: the same input must give the same image,
# otherwise the registry checks something other than what we tested.
COPY mcp-server/package.json mcp-server/package-lock.json ./
RUN npm ci --omit=dev

COPY mcp-server/ ./

# stdio transport: no port to expose. The client talks to the process's stdin/stdout.
CMD ["node", "index.js"]
