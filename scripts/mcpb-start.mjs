/**
 * The start command of the .mcpb bundle. Claude Desktop on a Mac starts it in «/», a root limits nothing, and every file call
 * is refused. So choose a folder before the server is loaded. Everywhere else the server starts where it was started.
 */
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

if (process.platform === 'darwin' && process.cwd() === '/') {
  const mappe = join(homedir(), 'browser-mcp-files');
  // If the folder cannot be made, start in «/» anyway: file calls are then refused with the reason.
  try {
    mkdirSync(mappe, { recursive: true });
    process.chdir(mappe);
  } catch {}
}
await import('./index.js');
