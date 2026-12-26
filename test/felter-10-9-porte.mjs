import './felter-10-9-kopier.mjs';
// Test loader only: keep the existing regression suite inside this part's ports.
// node --import ./test/felter-10-9-porte.mjs --test test/batch.test.mjs
import { registerHooks } from 'node:module';
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (url.endsWith('/test/hjaelp/ledigt-spaend.mjs')) {
      const source = String(result.source);
      if (!source.includes('const START = 27000;') || !source.includes('const SLUT = 64000;')) {
        throw new Error('Port helper changed; cannot isolate this test safely');
      }
      return { ...result, source: source.replace('const START = 27000;', 'const START = 22080;').replace('const SLUT = 64000;', 'const SLUT = 22090;') };
    }
    if (url.endsWith('/test/upload-symlink.test.mjs')) {
      return { ...result, source: String(result.source).replaceAll("'19960'", "'22080'").replaceAll("'19964'", "'22084'") };
    }
    if (url.endsWith('/test/download-maaling.test.mjs')) {
      // Six simultaneous five-port servers cannot fit in ten ports. Keep assertions unchanged.
      return { ...result, source: String(result.source).replace('{ concurrency: 6 }', '{ concurrency: 1 }') };
    }
    if (url.endsWith('/test/batch.test.mjs')) {
      // Four servers can coexist; two ports per server still exercise partitions.
      return { ...result, source: String(result.source).replaceAll('ledigtSpaend(5)', 'ledigtSpaend(2)')
        .replace(/base([ABCD]) \+ 4/g, 'base$1 + 1') };
    }
    return result;
  },
});
