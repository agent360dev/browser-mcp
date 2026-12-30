/**
 * Jura-ordlyden er laast til Gustavs godkendte tekst (8/12-2026, B3b paa chattens overbliksside, «Godkend» kl. 09.48).
 *
 * J1 staar ved tilmeldingen (content/follow-form.html, og dermed i hver genereret kopi af formularen), JP1 er afsnittet
 * «Email sign-up» paa privatlivssiden (formularens link «Privacy» peger paa #sign-up), og J2 er README-linjen paa GitHub og npm.
 * Pladsholderen i JP1 («[kontaktadressen, som agent360.dk selv udgiver]») er udfyldt med kontakt@agent360.dk, maalt paa
 * agent360.dk's forside og /kontakt 8/12 10.1x.
 *
 * Aendres en af teksterne, skal Gustav sige ja til den nye ordlyd (CLAUDE.md, jura-afsnittet), og saa rettes konstanten her
 * i samme commit. Proeven beviser, at teksten staar ordret, ikke at den er rigtig jura.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (f) => readFileSync(join(rod, f), 'utf8');

const J1 = 'Yes, email me about Browser MCP, Computer MCP, other free tools and news from Agent360. Unsubscribe in any email.';
const J1_FRIVILLIG = 'Also email me about building together with Agent360, including projects where we both earn money.';
const JP1 = 'If you sign up on this website, Agent360 Group ApS keeps your email address in its own system, with our hosting provider, and with our '
  + 'newsletter provider, only to send you the emails you ticked. The legal basis is your consent (GDPR article 6(1)(a)). Signing up is optional. '
  + 'We keep the address until you unsubscribe or withdraw your consent. You can see, correct or delete it, restrict or object to its use, get a copy, '
  + 'or withdraw your consent at any time: unsubscribe in any email, or write to kontakt@agent360.dk. '
  + 'You can complain to Datatilsynet, the Danish data protection authority (datatilsynet.dk).';
const J2 = '- **The software collects nothing.** No identifiers';

const tekst = (htmlStykke) => htmlStykke.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
// Al synlig tekst i formularen (samlet review N1, 8/12): en ny saetning et andet sted i formularen, fx foer knappen, er ogsaa en tekst ved
// tilmeldingen og skal have Gustavs ja. Feltnavnet, knappen og linket er ikke jura, men staar her, saa intet kan sniges ind ved siden af.
const FORM_TEKST = `Email ${J1} ${J1_FRIVILLIG} Follow along Privacy`;

function alleHtml(mappe) {
  const ud = [];
  for (const navn of readdirSync(mappe)) {
    const sti = join(mappe, navn);
    if (statSync(sti).isDirectory()) ud.push(...alleHtml(sti));
    else if (navn.endsWith('.html')) ud.push(sti);
  }
  return ud;
}

test('J1: kilden til formularen har netop de to godkendte afkrydsninger, den kraevede foerst', () => {
  const form = laes('content/follow-form.html');
  const felter = [...form.matchAll(/<label class="f-ck"><input type="checkbox" name="([a-z]+)" value="1"( required)?><span>([^<]*)<\/span><\/label>/g)]
    .map((m) => [m[1], Boolean(m[2]), m[3]]);
  assert.deepEqual(felter, [['releases', true, J1], ['freelance', false, J1_FRIVILLIG]]);
  assert.equal(tekst(form), FORM_TEKST, 'formularen har synlig tekst ud over de godkendte linjer, feltnavnet, knappen og linket');
});

test('J1: hver genereret formular paa browsermcp.dev baerer samme ordlyd, og ingen side har en J1-pladsholder tilbage', () => {
  let formularer = 0;
  for (const f of alleHtml(join(rod, 'docs'))) {
    const h = readFileSync(f, 'utf8');
    assert.ok(!h.includes('[J1'), `${relative(rod, f)} har stadig en J1-pladsholder`);
    for (const m of h.matchAll(/<form class="follow"[\s\S]*?<\/form>/g)) {
      formularer++;
      assert.ok(m[0].includes(`<span>${J1}</span>`), `${relative(rod, f)}: formularen har ikke J1 ordret`);
      assert.ok(m[0].includes(`<span>${J1_FRIVILLIG}</span>`), `${relative(rod, f)}: formularen har ikke den frivillige J1 ordret`);
      assert.equal(tekst(m[0]), FORM_TEKST, `${relative(rod, f)}: formularen har anden synlig tekst end skabelonen`);
    }
  }
  // 1.1b: the form stays out of every page until its recipient (M09) exists; scripts/generate-docs.py FOLLOW_FORM_ENABLED switches it.
  const slaaetTil = /^FOLLOW_FORM_ENABLED\s*=\s*True\b/m.test(laes('scripts/generate-docs.py'));
  if (slaaetTil) assert.ok(formularer >= 40, `kun ${formularer} formularer fundet - er generatoren holdt op med at saette dem ind?`);
  else assert.equal(formularer, 0, `${formularer} formularer paa siderne, men FOLLOW_FORM_ENABLED er slaaet fra`);
});

// 20/12-2026: JP1 staar kun paa privatlivssiden, naar formularen er slaaet til. Planen (IMPL linje 735, godkendt 17/12): «Ingen ny
// jura-tekst uden formular. Naar den kommer paa, faar privatlivssiden JP1 og SendGrid-saetningen ordret». Gustav trykkede Godkend paa
// kortet BMCP-137-PRIVATLIV-EMAIL 20/12 kl. 19.30 (fjern afsnittet fra 1.37). Konstanten JP1 er stadig den godkendte ordlyd.
test('JP1: privatlivssiden har «Email sign-up» ordret, naar formularen er slaaet til, og ellers slet ikke', () => {
  const side = laes('docs/privacy.html');
  const slaaetTil = /^FOLLOW_FORM_ENABLED\s*=\s*True\b/m.test(laes('scripts/generate-docs.py'));
  const m = side.match(/<h2 id="sign-up">Email sign-up<\/h2>\s*<p>([\s\S]*?)<\/p>/);
  if (slaaetTil) {
    assert.ok(m, 'formularen er slaaet til, men afsnittet <h2 id="sign-up">Email sign-up</h2> med et afsnit efter findes ikke');
    assert.equal(tekst(m[1]), JP1);
    assert.match(m[1], /<a href="mailto:kontakt@agent360\.dk">kontakt@agent360\.dk<\/a>/, 'kontaktadressen er ikke et mailto-link');
  } else {
    assert.doesNotMatch(side, /id="sign-up"|Email sign-up|If you sign up on this website/, 'formularen er slaaet fra, men privatlivssiden beskriver stadig en tilmelding');
  }
  assert.equal(laes('content/follow-form.html').includes('href="/privacy.html#sign-up"'), true, 'formularens Privacy-link peger ikke paa #sign-up');
});

test('J2: README paa GitHub og npm siger «The software collects nothing», ikke «We collect nothing»', () => {
  for (const f of ['README.md', 'mcp-server/README.md']) {
    const r = laes(f);
    assert.ok(r.includes(J2), `${f} mangler J2 ordret`);
    assert.doesNotMatch(r, /we collect nothing/i, `${f} siger stadig «We collect nothing»`);
  }
});
