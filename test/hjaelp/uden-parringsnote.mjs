/**
 * #188 (del 2a): en gammel udvidelse (en falsk, der hilser uden `pairing`) faar en advarsel i HVERT agentsvar. Proever, der ikke
 * handler om parringen, men afgoer noget paa selve vaerktoejssvaret (hvilke dele det har, hvad det sidste svar er), ser svaret uden den.
 * Parringens egne proever (parring-server.test.mjs) ser advarslen.
 */
export const GAMMEL_NOTE = /older than this server and cannot pair yet/;

export function udenParringsnote(result) {
  if (!result || !Array.isArray(result.content)) return result;
  return { ...result, content: result.content.filter((c) => !(c && c.type === 'text' && GAMMEL_NOTE.test(c.text))) };
}
