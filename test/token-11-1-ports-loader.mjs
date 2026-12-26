// Test infrastructure only: all dynamically allocated neighbour spans stay in this round's ports.
export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (url.endsWith('/test/hjaelp/ledigt-spaend.mjs')) {
    result.source = String(result.source)
      .replace('const START = 27000;', 'const START = 22150;')
      .replace('const SLUT = 64000;', 'const SLUT = 22160;');
  }
  if (url.endsWith('/test/batch.test.mjs')) {
    // Four live servers: two disjoint ports each; A still has a separate partition port.
    result.source = String(result.source).replaceAll('ledigtSpaend(5)', 'ledigtSpaend(2)')
      .replace(/base([ABCD]) \+ 4/g, 'base$1 + 1');
  }
  return result;
}
