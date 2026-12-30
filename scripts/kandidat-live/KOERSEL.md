# Kandidatprøven for 5.2

`node koer.mjs frisk --plan`, `node koer.mjs reload --plan` og `node koer.mjs cli --plan` viser prøveplanen uden at tilgå net, åbne Chrome eller starte serveren. Kørsel uden et eksplicit scenarie og valg stopper med exit 2.

## Forudsætninger for live

Brug det særskilt godkendte browser- og datavindue og det eksklusive Browser MCP-portspænd 9876–9895. Luk real Chrome og andre Browser MCP-klienter før vinduet. Prøven afviser en allerede kørende Google Chrome eller en optaget port. Installeret Google Chrome bruger samme manuelle **Indlæs udpakket** som i 4.11 og kun driverens nye profil. Velkomstprøven åbner produktets normale `https://browsermcp.dev/welcome/` gennem kandidatens egen installationshændelse. Det godkendte vindue skal dække den adgang og de allerede gældende browser- og netværksporte.

Værdierne kommer fra den frosne 1.38.0-kandidat og den præcise indsendelsesfil. `BASE_SHA` er den fulde commit af den isolerede 1.35.1-basis. Begge commits skal findes i kandidatens lokale Git-objekter. Kør driveren fra den gennemgåede workflow-commit, som også indeholder zipverifieren og CDP-hjælperne. For hver server bruges dens allerede klargjorte, godkendte `node_modules` fra den tilsvarende låsefil. Driveren kopierer disse afhængigheder til prøvens private mappe, kontrollerer låste pakkeversioner og starter de sporede serverfiler fra Git-committen. Den installerer ingen afhængigheder.

Kør i rækkefølge og gem én log pr. scenarie. Brug Node med indbygget WebSocket, som i 4.11.

```bash
set -o pipefail
candidate=(
  --live-vindue "$GODKENDT_VINDUE_ID"
  --repo "$KANDIDAT_REPO" --source-sha "$KILDE_SHA"
  --zip "$INDSENDELSES_ZIP" --sha256 "$ZIP_SHA256" --artifact "$ARTEFAKT_ID"
  --node-modules "$KANDIDAT_MODULER"
)
baseline=(--base-sha "$BASE_SHA" --base-node-modules "$BASE_MODULER")
node koer.mjs frisk "${candidate[@]}" 2>&1 | tee "frisk-$(date -u +%Y%m%dT%H%M%SZ).log"
node koer.mjs reload "${candidate[@]}" "${baseline[@]}" 2>&1 | tee "reload-$(date -u +%Y%m%dT%H%M%SZ).log"
node koer.mjs cli "${candidate[@]}" "${baseline[@]}" 2>&1 | tee "cli-$(date -u +%Y%m%dT%H%M%SZ).log"
```

- **Frisk**. Vælg den nøjagtige mappe fra `indlæs` på `chrome://extensions/`. Lad velkomstfanen åbne og stå synlig, og behold udvidelsessiden. Driveren binder Chromes register til udpakningen og læser versionen fra den indlæste worker. Den starter kandidatens server, kræver, at de to parrer selv uden en kode, og at popuppen viser præcis den ene parrede server, og verificerer, at det første kald indlæser den syntetiske lokale side.
- **Reload**. Load the specified 1.35.1 folder. That version and its server pair by themselves, without a code. Save the name `Kandidat-52` in the popup under **This Chrome profile**. Wait for the `reload` log step, then click **Reload** on that extension. The driver replaces the loaded folder contents with the verified ZIP files and checks the same profile name, the same synthetic tab ID/URL, no new welcome tab and the first call from the 1.38 server. CDP follows tab creation and URL changes through Reload, including tabs closed before the final lookup. A brief debugger attachment to the restarted worker reads `detaljer.reason` in the paused `onInstalled` callback and resumes immediately. The measured value must be `update`. If Chrome does not provide a usable attachment or breakpoint, the event is recorded as UMÅLT and the scenario exits with code 3.
- **CLI**. Indlæs 1.35.1 fra den angivne mappe under prøvens HOME, og gem igen `Kandidat-52`. Driveren holder to selvstændige 1.35.1-servere på port 9876 og 9877 kørende. Kandidatens `bin/cli.js` starter på 9878 og udløser sin egen Reload. Driveren binder disk- og workerversionen til kandidatens ZIP og måler første kald efter Reload. Den anden klients PID, port og oprindelige fane sammenlignes før og efter i sessionslageret, Chrome og via klientens eget kald. Sessionslager og Chrome aflæses efter den anden klients kald. Et vellykket svar uden den oprindelige fane og et sessionslager uden fanen måler tab. Kaldet og lageret skal stemme overens. Timeout, forsvundet klient og modstridende observationer giver UMÅLT.

Exit 0 kræver, at de faktiske observerede kriterier er opfyldt. Exit 3 betyder, at en nødvendig måling mangler. Andre ikke-nul koder er afvisninger eller fejl. Hver loglinje binder tidsstempel og scenarie til samme zipdigest. Driveren lukker de startede procesgrupper og rydder sin midlertidige arbejdsmappe ved afslutning.

## Frister

Ét svar fra Chrome har 10.000 ms (før 2.500, og 2.000 for `onInstalled`). Et trin, der venter på en tilstand, prøver igen efter et fejlet eller for sent svar inden for sin egen, uændrede grænse, og går fejlen ikke over, står den i `stop` efter trinnets navn. Et svar, der afgør sagen, fx to udvidelser fra samme kildesti, stopper straks.

Flere trin gælder kortere end summen af deres frister. Der er tre frister i ét forsøg (liste, forbindelse, svar), altså op til 30 s. Registreringen har 15 s, den syntetiske side, sessionslageret og popuppens navn 10 s, og ventetiden på `onInstalled` efter første kald 5 s. Derfor afkortes fristen for et svar til resten af trinnet, dog aldrig under de gamle 2.500 ms. Summen af alle grænser i et forløb er også større end jobbets 20 minutter for tre forløb. Rammer mange trin deres grænse, stopper jobbet først.

`reload-onInstalled` med UMÅLT har feltet `cause`: den debuggerkommando, der fejlede, eller at ingen fejl blev set.

## Nøglefri CI på kandidatgrenen

I et godkendt GitHub Actions-vindue bruges `udgivelse` med kandidatens version, `kun_kandidat=true` og `ship=false`. `kandidat-live` bruger kandidatens testede commit, indsendelsesartefaktets id og SHA-256 fra `zip-kontrol`. Arkivet kan reproduceres med samme SHA-256 fra samme kildecommit, fordi pakningen bruger sortering og faste ZIP-metadata. Jobbet kører på `macos-latest` med `contents: read`, friske hjemmemapper, en engangsprofil pr. scenarie og Chromes mock-keychain. Produktets velkomstfane bruger den normale offentlige URL, og første kald bruger en syntetisk side på loopback. `udgiv` og dets efterfølgere springes over i kandidatkørslen.

Installeret Google Chrome bruger browserens loopback-DevTools-port, som kun aktiveres for engangsprofilen. `Extensions.loadUnpacked` skal blive accepteret af den installerede version, og buildnummeret skal fremgå af hver scenarielog. Chromium åbnede kommandoen for betroede WebSocket-klienter i april 2026. Jobbet bruger Chromes almindelige sandbox og den samme proces gennem Reload. Reload benytter kaldet bag Chromes Reload-knap på `chrome://extensions/`. [Chromiums WebSocket-ændring](https://chromium.googlesource.com/chromium/src/+/dddf05b0e69f88da95c3d6d4698521b775f20c2a) · [Reload i Chromium](https://chromium.googlesource.com/chromium/src/+/4c400b5eade7/chrome/browser/resources/extensions/service.ts#258) · [Installeret Chrome på runnerne](https://github.com/actions/runner-images/blob/main/images/macos/macos-15-Readme.md) · [Chromes profilkrav](https://developer.chrome.com/blog/remote-debugging-port)

Kør kontrollen fra den gennemgåede workflowrevision, og angiv dens commit som `KONTROL_SHA`. Brug id og forsøg fra de faktiske ZIP- og liveproducentjobs. `RUN_ATTEMPT` er forsøget, der kontrolleres. Ved delvis genkørsel kan ZIP og live komme fra tidligere forsøg i samme run. Den samme frosne kilde, arkiv-id og digest skal være bundet til livebeviset. Kommandoen kontrollerer officielle job- og trinresultater, producenterne i begge arkiver, GitHubs artefaktdigests og indsendelsesfilens SHA-256.

```bash
bash scripts/kandidat-live/prove-ci.sh "$REPO_SLUG" "$RUN_ID" "$RUN_ATTEMPT" "$KONTROL_SHA" \
  "$KILDE_SHA" "$ZIP_SHA256" "$ZIP_ATTEMPT" "$ZIP_ARTEFAKT_ID" \
  "$LIVE_ATTEMPT" "$LIVE_ARTEFAKT_ID" "$VERSION"
```

Undtagelsen for et målt tab af anden session gælder kun 1.36.0, som aldrig udgives; fra 1.37.0 vælter tabet prøven. Kandidatversion, første kald, ZIP-paritet og et faktisk sessionsudfald kræves stadig. Gem liveprøven og vis dens målinger sammen med den samme indsendelses-ZIP før Gustavs Indsend.
