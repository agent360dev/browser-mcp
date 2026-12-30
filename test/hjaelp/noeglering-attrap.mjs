/**
 * Row 9.5 («Gem i nøglering»): a stand-in for `security -i`. Nothing in the tests starts `security`: mcp-server/noeglering.js has one runner, and the tests
 * give it this one through saetKoerer. The stand-in keeps a keychain in memory (items with a creator code and the password as hex), answers the commands
 * the module sends (find-generic-password, add-generic-password with -U and -X), and RECORDS every standard input it was given, as text,
 * so a test can say exactly what the program would have been told.
 *
 * Round 2 (14/12): CALIBRATED against the real `/usr/bin/security -i` measured on this Mac (fund/6-9.5-security-maaling.md, table rows 1-4). A stand-in
 * that is kinder than the program makes every test green against a program that does not exist. What it now does as the real program does:
 *  - `find-generic-password -c XXXX` does NOT select on the creator code: any item with that service and account answers (row 3). The answer lists the
 *    attributes, among them `"crtr"<uint32>="ABCD"` (`<NULL>` for an item without a creator code); nothing prints the value.
 *  - `add-generic-password -U` overwrites an item of that name WHATEVER its creator code, and gives it the creator code of the command (row 4). Without
 *    -U an item that is there is refused with «already exists».
 *  - A standard input is read in pieces of at most READ_MAKS (4095) characters, a piece ending at a line break. A line of 4094 characters (and its break)
 *    is read whole; a line of 4095 is run whole and its break becomes an EMPTY command; a longer line is cut, the first part is run without the rest
 *    and the rest is run as a command of its own («unknown command»). The exit code is the one of the LAST command, so an empty command last
 *    makes it 0 whatever the command before it did (row 1).
 *  - `-X` with an odd number of hex digits is NOT refused: exit 0, nothing said, and the item holds another value than the one meant (row 2b; the real
 *    program stored 0ad0 for abc, here some other bytes: what the tests rely on is that it is not the intended value).
 * Round 3 (14/12, fund/6-9.5-security-maaling-3.md): the words are the real ones. A command the program does not know gives `unknown command "<text>"` and then
 * `<first word>: returned 1` (a cut line, row 1); `add` without -U against an item that is there gives exit 45 and
 * `... (<keychain>): The specified item already exists in the keychain.` + `add-generic-password: returned -25299` (measurement 3, row 3); an item made without
 * -c is listed as `"crtr"<uint32>=<NULL>` (row 4); one with 1950 bytes, the longest names and -U (4084 characters) is run whole and read back as it was.
 * What it still does not know (and the module treats as «unclear», never as «written»): any other text of the real program.
 *
 * Options:
 *  - items        a Map "service\0account" -> { creator, hex } to start from (an item of another program has another creator)
 *  - skrivIkke    add answers «fine» (exit 0, nothing said) but stores nothing: the case the module must not report as saved
 *  - onAendring   called with the items after every stored item (the preload uses it to keep the keychain in a file)
 *  - onLinje      called with every standard input as text
 */
export const noegle = (service, account) => `${service}\u0000${account}`;
export const KEDEL_STI = '/Users/test/Library/Keychains/login.keychain-db';   // the program names the keychain in this text (measurement 3, row 3)
export const READ_MAKS = 4095;   // the characters `security -i` reads at a time, the line break included (measured)

export function lavAttrap({ items = new Map(), skrivIkke = false, onAendring = null, onLinje = null } = {}) {
  const linjer = [];       // every standard input as it was given to the program, as text, in order
  const kommandoer = [];   // what the program RAN, after it had cut the input into reads (a cut line is more than one)
  const kald = [];         // the commands that were run, parsed: { cmd, s, a, c, U, A, T, X }
  const parse = (tekst) => {
    const dele = tekst.split(' ');
    const o = { cmd: dele[0], flag: [] };
    for (let i = 1; i < dele.length; i++) {
      const f = dele[i];
      if (['-s', '-a', '-c', '-X'].includes(f)) { o[f.slice(1)] = dele[++i]; o.flag.push(f); } else { o[f.slice(1)] = true; o.flag.push(f); }
    }
    return o;
  };
  /** One command, as `security -i` runs it: { status, ud, tekst }. */
  const koerEn = (tekst) => {
    kommandoer.push(tekst);
    if (tekst === '') return { status: 0, ud: '', tekst: '' };   // an empty command is fine
    const o = parse(tekst);
    kald.push(o);
    const k = noegle(o.s, o.a);
    if (o.cmd === 'find-generic-password') {
      const it = items.get(k);   // -c does not filter: any item of that name answers
      if (it) {
        const crtr = it.creator ? `"${it.creator}"` : '<NULL>';
        return { status: 0, ud: `keychain: "/Users/test/Library/Keychains/login.keychain-db"\nversion: 512\nclass: "genp"\nattributes:\n    0x00000007 <blob>="${o.s}"\n    "acct"<blob>="${o.a}"\n    "cdat"<timedate>=0x32303236313231343135303030305A00  "20261214150000Z\\000"\n    "crtr"<uint32>=${crtr}\n    "svce"<blob>="${o.s}"\n`, tekst: '' };
      }
      return { status: 44, ud: '', tekst: 'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\nfind-generic-password: returned -25300\n' };
    }
    if (o.cmd === 'add-generic-password') {
      if (items.has(k) && !o.U) return { status: 45, ud: '', tekst: `security: SecKeychainItemCreateFromContent (${KEDEL_STI}): The specified item already exists in the keychain.\nadd-generic-password: returned -25299\n` };
      if (!skrivIkke) {
        // -U replaces whatever is there, also an item of another program, and the creator code becomes the command's (row 4).
        let hex = o.X || '';
        if (hex.length % 2 === 1) hex = '0' + hex.slice(0, -1) + 'd0';   // an odd hex is not refused: some other value is stored (row 2b)
        items.set(k, { creator: o.c || '', hex });
        onAendring?.(items);
      }
      return { status: 0, ud: '', tekst: '' };
    }
    // Round 3 (measurement 1 and 3): the program names the whole text it did not know, and then ends the command with «<first word>: returned 1»
    // (a line cut at 4096 characters gave `unknown command "b"` and `b: returned 1`).
    return { status: 1, ud: '', tekst: `security: unknown command "${tekst}"\n${tekst.split(' ')[0]}: returned 1\n` };
  };
  const koerer = async (stdin) => {
    const hel = Buffer.from(stdin).toString('utf8');   // a copy: the module overwrites its own buffer when it is done
    linjer.push(hel);
    onLinje?.(hel);
    let rest = hel, ud = '', fejlTekst = '', status = 0;
    while (rest.length > 0) {
      const nl = rest.indexOf('\n');
      let del;
      if (nl !== -1 && nl + 1 <= READ_MAKS) { del = rest.slice(0, nl); rest = rest.slice(nl + 1); }
      else { del = rest.slice(0, READ_MAKS); rest = rest.slice(READ_MAKS); }
      const r = koerEn(del);
      ud += r.ud; fejlTekst += r.tekst; status = r.status;   // the exit code is the last command's
    }
    return { status, ud, tekst: fejlTekst, fejl: '' };
  };
  return { koerer, linjer, kommandoer, kald, items,
    /** The lines that wrote something. */
    tilfoej: () => linjer.filter((l) => l.startsWith('add-generic-password')),
  };
}

/** The value as the attrap stored it (hex -> text), or null. */
export const gemtVaerdi = (attrap, service, account) => {
  const it = attrap.items.get(noegle(service, account));
  return it && it.hex ? Buffer.from(it.hex, 'hex').toString('utf8') : null;
};
