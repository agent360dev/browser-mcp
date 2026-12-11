// Hop på siden (Gustav 30/11-2026; samme regel og kode som detdanskefolk.dk og gustavlouv.com): kort indhold lander midt i det
// synlige felt under menuen, efter et klik på et #-link og ved indlæsning med #mål. Langt indhold beholder browserens eget hop
// (overskriften lige under menuen, scroll-padding-top). «Skip to content» (#main) er undtaget. Klikket stoppes ikke; intet ved
// modifier-taster, target, et link til en anden side, tilbage-knappen eller når læseren selv er begyndt at rulle.
(function () {
  // Indholdet: er målet en overskrift, så overskriften og alt synligt efter den til næste overskrift på samme eller højere niveau
  // i samme <section>, i dokumentets rækkefølge; ellers målet selv.
  var blok = function (el) {
    var r = el.getBoundingClientRect(), top = r.top, bund = r.bottom;
    if (/^H[1-6]$/.test(el.tagName)) {
      var lvl = +el.tagName[1], efter = false, alle = (el.closest('section') || document.body).querySelectorAll('*');
      for (var i = 0; i < alle.length; i++) {
        var n = alle[i];
        if (n === el) { efter = true; continue; }
        if (!efter || el.contains(n)) continue;
        if (/^H[1-6]$/.test(n.tagName) && +n.tagName[1] <= lvl) break;
        var syn = n.checkVisibility ? n.checkVisibility({ visibilityProperty: true }) : getComputedStyle(n).visibility !== 'hidden';
        var q = n.getBoundingClientRect();
        if (q.height && syn) { top = Math.min(top, q.top); bund = Math.max(bund, q.bottom); }
      }
    }
    return { top: top, h: bund - top };
  };
  var menu = function () {
    var h = document.querySelector('header');
    if (!h) return 0;
    var p = getComputedStyle(h).position;
    return (p === 'fixed' || p === 'sticky') ? Math.max(0, h.getBoundingClientRect().bottom) : 0;
  };
  // Hvor siden skal staa: indholdets midte i midten af feltet mellem menuen og skaermens bund. null = for langt (browserens hop).
  var maalY = function (rulletY, b, m, hoejde) {
    var synlig = hoejde - m;
    if (b.h > synlig) return null;
    return Math.max(0, rulletY + b.top - m - (synlig - b.h) / 2);
  };
  var hop = function (hash, glid) {
    if (!hash || hash.length < 2 || hash === '#main') return;
    var el;
    try { el = document.getElementById(decodeURIComponent(hash.slice(1))); } catch (e) { return; }
    if (!el) return;
    var y = maalY(scrollY, blok(el), menu(), innerHeight);
    if (y == null) return;
    // Et afsnit ved sidens slutning kan ikke rulles op til midten, naar siden ender for tidligt (maalt 30/11: det sidste afsnit
    // paa /docs/capability-matrix/ manglede 17 px). Saa faar siden et tomt, usynligt mellemrum under sidefoden - kun saa hoejt,
    // som der mangler, og kun naar et hop kraever det.
    var plads = document.getElementById('hop-plads');
    var mangler = Math.ceil(y - (document.documentElement.scrollHeight - (plads ? plads.offsetHeight : 0) - innerHeight));
    if (mangler > 0) {
      if (!plads) { plads = document.createElement('div'); plads.id = 'hop-plads'; plads.setAttribute('aria-hidden', 'true'); document.body.appendChild(plads); }
      plads.style.height = mangler + 'px';
    } else if (plads) plads.style.height = '0px';
    try { scrollTo({ top: y, behavior: glid && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' }); } catch (e) { scrollTo(0, y); }
  };
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href*="#"]');
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (a.target && a.target !== '_self')) return;
    var u = new URL(a.href, location.href);
    if (u.origin === location.origin && u.pathname === location.pathname && u.search === location.search && u.hash) {
      requestAnimationFrame(function () { if (!e.defaultPrevented) hop(u.hash, true); });
    }
  });
  // Ved indlaesning med #maal: med det samme og igen efter 350 ms (browseren kan selv hoppe bagefter) - men aldrig efter
  // tilbage-knappen, og aldrig naar laeseren selv er begyndt at rulle.
  var roert = false, ror = function () { roert = true; };
  ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (t) { addEventListener(t, ror, { passive: true }); });
  if (location.hash) {
    addEventListener('load', function () {
      var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      if (nav && nav.type === 'back_forward') return;
      setTimeout(function () { if (roert) return; hop(location.hash, false); setTimeout(function () { if (!roert) hop(location.hash, false); }, 350); }, 0);
    });
  }
  // Til proeverne (test/hop.test.mjs): de to rene beregninger.
  window.bmcpHop = { maalY: maalY, blok: blok, hop: hop };
})();
