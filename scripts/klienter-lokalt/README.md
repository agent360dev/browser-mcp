# Lokale klientkørsler for Browser MCP

Kør én scene for én klient på Mac, når modelkørslen og browserarbejdet er frigivet. Runneren bruger klientens eksisterende model-, MCP- og tilladelsesindstillinger. Runnerens processer deler en arbejdsmappe, som starter tom. Runneren opretter arbejdsområdet i systemets standardmappe for midlertidige filer eller under en gyldig `TMPDIR`. Runneren fjerner arbejdsområdet efter kørslen. Klientens normale globale konfiguration, login og eventuelle egne log- eller sessionsindstillinger gælder fortsat. Brug den aftalte syntetiske browserprofil med tomme private faner og uden brugerdata. Kontroller, at klientens eksisterende tilladelser passer til den valgte scene.

`scripts/klienter-lokalt.sh --help` og valg uden `--run` starter ingen klient. Efter klargøring og observation af kandidaten leveres én JSON-linje til standardoutput. Eksempel for operatøren med værdier for den faktiske kandidat:

```sh
scripts/klienter-lokalt.sh codex --scene screenshot --run --existing-connection \
  --candidate-sha "$candidate_sha" --server-version "$server_version" \
  --extension-version "$extension_version" > "$run_log"
```

`--existing-connection` er operatørens bekræftelse på installeret klient, eksisterende modeladgang og eksisterende Browser MCP-konfiguration. Par efter den godkendte E5-procedure før en parret scene. Scenen `pairing-needed` kræver en bevidst uparret browserprofil og eksisterende klientkonfiguration. Ved SHA-signoff forbereder operatøren lokalt `npm pack` fra den eksakte SHA, kontrollerer hvilken server- og udvidelsesversion der faktisk er i brug og angiver dem. Runneren mærker SHA og versionsparret som operatøroplysninger. Mac-versionen, klokkeslættet og klientens `--version` registreres af runneren selv.

| Id | Modelindgang | Kompatibilitetsprøve ved frigivet kørsel |
| --- | --- | --- |
| `claude` | `claude -p PROMPT` | `--help` viser print-indgangen |
| `codex` | `codex exec --skip-git-repo-check PROMPT` | `exec --help` viser støtte for arbejde uden for et repo |
| `gemini` | `gemini -p PROMPT` | `--help` viser prompt-parameteren |
| `qwen` | `qwen -p PROMPT` | `--help` viser prompt-parameteren |
| `copilot` | `copilot -p PROMPT` | `--help` viser prompt-parameteren |
| `cline` | `cline --acp` | 7.4 bruger denne ACP-indgang. Runneren kræver ACP v1 og sender én `session/prompt` i en ny session. Den videresender ingen MCP-serverkonfiguration. Global Browser MCP-konfiguration skal derfor være synlig i den installerede Cline-versions ACP-session. |
| `opencode` | `opencode run PROMPT` | `run --help` viser en positionel besked |
| `goose` | `goose run --text PROMPT` | `run --help` viser tekstparameteren |
| `cursor` | `agent -p PROMPT` | `--help` viser print-indgangen. Mangler den, planlægges GUI-prøven med Gustav. |

Cline-afprøvning med attrapper verificerer RPC-formen og lukning ved uforenelig version eller afvist session. Cline-værktøjer, der kræver en interaktiv godkendelse fra ACP-klienten, kan ikke gennemføres gennem denne runner. Der kræves en eksisterende passende konfiguration. Runneren svarer med afvist klientoperation, når en ACP-tilladelse efterspørges.

Text-mode client stdout and stderr share a 128 KiB in-memory limit and are never written as raw logs. Only stdout supplies the version, help and model-response signals; stderr is drained and discarded. Cline’s ACP stream has its own 128 KiB limit; its stderr is discarded. Runneren læser ingen brugerhistorik, konfigurationsfiler eller legitimationsoplysninger. Et dokumentationssignal kan komme fra et klientstyret transcript og kræver menneskelig kontrol. En tidsfrist gælder hver opstartsprøve og modelprocessen med en modelstandard på 240 sekunder. En ikke-nul modelproces, tidsudløb eller output over loftet giver `failed` og exit 1. Intet kompatibelt eller forbundet program, ingen modelkørsel eller ingen vurderet evidens giver `Last run: not yet`. Exit 0 betyder, at runneren kunne skrive sin observation.

## Evidens til E5

Gem JSON-linjen per scene med observerede udfald, en separat scenariolog og den syntetiske evidens under planens aftalte sti. Knyt beviset til klientversion, Mac-version, tidspunkt, pakkens SHA og de observerede versioner. Gør dette for hver klient, før samleren vurderer det og opdaterer installationsteksten.

- `screenshot` åbner example.com og beder om et Browser MCP-skærmbillede. Notér kold installation og parring, Browser MCP-værktøjskaldets resultat, det faktiske fanegruppenavn og gem et renset billede fra det syntetiske mål eller klientens rapporterede artefakt, mens det er tilgængeligt. Expect 51 tools in Cursor and document the observed count.
- `docs` stiller E5-spørgsmålet om den installerede Browser MCP og dens dokumentation. Bevar en afgrænset observation af svaret, herunder om svaret peger på `browsermcp.dev`.
- `2fa` opretter kortvarigt en lokal testformular med en fast dummyværdi. Runneren skriver den syntetiske værdi til operatøren på stderr. Svar kun i testens `browser_ask_user`-dialog. Log den viste anmodning, browserens accepterede udfald og signalet `synthetic_form_accepted`. Brug ingen virkelige login, beskeder eller engangskoder.
- `pairing-needed` findes kun, efter at parringen er fjernet med «Remove» i udvidelsens popup: ellers parrer udvidelsen og serveren selv, og kaldet lykkes. Tryk «Remove», før scenen køres. Dokumentér værktøjets faktiske signal, den viste besked og at browseren forblev uparret.
- `ask-user-90s` køres for Codex under den aftalte frist og profil. Svar efter 90 sekunder. Registrér start- og svartid, gældende værktøjsfrist og det observerede udfald i scenariologgen.
- Planens samtidighedsscenarie måles særskilt med de to autoriserede klientejere på samme aftalte Chrome og deres scenariologge. GUI-forløb, 10-gangsbevis, workflow og installationssider følger planens øvrige ejere og porte.

Vurdér scenariologge og faktiske artefakter samlet. Runneren kan aldrig gøre en klient grøn eller udlede en publicerbar Last run-linje ud fra sit eget CLI-output.

## Syntetiske prøver

Offlinegruppen bruger klientattrapper til at kontrollere alle ni argv-ruter, versioner, forudsætninger, fejl, arbejdsmapper samt signaler for dokumentation og parring.

```sh
python3 -I -B test/klienter-lokalt.test.py FixtureTests
python3 -I -B test/klienter-lokalt.test.py --mutations
```

Den syntetiske 2FA-integration bruger en HTTP-port på loopback og kan vælges særskilt.

```sh
python3 -I -B test/klienter-lokalt.test.py HTTPIntegrationTests.test_2fa_loopback_http_form
```

Kør testfilen uden testvalg for at køre begge grupper.
