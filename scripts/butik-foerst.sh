#!/usr/bin/env bash
# Butikken foerst (regel 10, Gustav 18/11-2026) - til udgivelsens trin, der lover den nye version offentligt.
#
# Findes fordi (maalt 18/11-2026): serveren 1.31.0 kom paa npm 29/10, Chrome Web Store afviste udvidelsen samme dag, ingen
# sendte den ind igen, og i 20 dage udleverede butikken 1.30.3, mens npm og siden lovede 1.31. Reglen: GitHub-udgivelsen,
# npm og MCP-registret gaar foerst ud, naar butikkens EGEN opdateringsadresse udleverer samme version - maalt der, ikke paa
# konsollen (en indsendelse i PENDING_REVIEW er ikke en udvidelse, brugerne faar).
#
# Samme maaling som vagten scripts/butik-npm.py (grenen vagt/butik-npm): opdateringsadressen svarer med en omdirigering til
# crx-filen, og filnavnet baerer versionen («…_1_33_0_0.crx» -> 1.33.0). Et svar, der ikke kom eller ikke kan laeses, er
# ALDRIG et ja.
#
# Sources af runbrowsermcpupdate.sh og scripts/registry-udgiv.sh. Proeverne: test/butik-foerst.test.mjs (en falsk curl som
# shell-funktion, saa intet net bruges).

BUTIK_UDVIDELSE_ID='jdehgalffmffhfhmmhaokfbfnafnmgcl'
# prodversion=141.0: faar manifestet en minimum_chrome_version over 141, udleverer Google ikke den nye version til denne
# adresse, og maalingen siger «ikke godkendt endnu» for evigt (scripts-review F16). Hæv tallet sammen med manifestet.
BUTIK_OPDATERING="https://clients2.google.com/service/update2/crx?response=redirect&prodversion=141.0&acceptformat=crx2,crx3&x=id%3D${BUTIK_UDVIDELSE_ID}%26uc"

# butik_version_fra_adresse <adresse> - versionen i crx-filnavnet paa stdout; ukendt form -> intet og return 1.
# Forespoergsel og fragment fjernes foerst; en fjerde del, der ikke er 0, beholdes («_1_33_0_5» -> 1.33.0.5, aldrig 1.33.0).
# (ERE har ingen ikke-graadig .*: en valgfri fjerde del efter en graadig .* blev slugt - «_1_33_0_0» gav 33.0.0. Derfor to
# moenstre, de fire sidste tal foerst, saa de tre.)
butik_version_fra_adresse() {
  local a="${1%%[?#]*}" fil v
  local fire='^.*_([0-9]+)_([0-9]+)_([0-9]+)_([0-9]+)\.crx$' tre='^.*_([0-9]+)_([0-9]+)_([0-9]+)\.crx$'
  fil="${a##*/}"
  if [[ "$fil" =~ $fire ]]; then
    v="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.${BASH_REMATCH[3]}"
    [[ "${BASH_REMATCH[4]}" == 0 ]] || v="$v.${BASH_REMATCH[4]}"
  elif [[ "$fil" =~ $tre ]]; then
    v="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.${BASH_REMATCH[3]}"
  else
    return 1
  fi
  printf '%s\n' "$v"
}

# butik_version - den version, butikkens opdateringsadresse udleverer, paa stdout. return 1 = ikke maalt (intet svar, ingen
# omdirigering, ukendt filnavn - tre forsoeg). Omdirigeringen foelges ikke: dens adresse ER maalingen.
butik_version() {
  local svar kode adr v forsoeg
  for forsoeg in 1 2 3; do
    if svar="$(curl -sS -o /dev/null --max-time 30 -A 'browsermcp-butik-foerst' -w '%{http_code} %{redirect_url}' "$BUTIK_OPDATERING" 2>/dev/null)"; then
      kode="${svar%% *}"
      adr="${svar#* }"
      [[ "$adr" == "$svar" ]] && adr=''
      case "$kode" in
        301|302|303|307|308)
          if v="$(butik_version_fra_adresse "$adr")"; then printf '%s\n' "$v"; return 0; fi ;;
      esac
    fi
  done
  return 1
}

# butik_foerst <version> - 0: butikken udleverer praecis <version>. 1: den udleverer en anden (i BUTIK_SVAR). 2: ikke maalt.
butik_foerst() {
  local v
  BUTIK_SVAR=''
  v="$(butik_version)" || return 2
  BUTIK_SVAR="$v"
  [[ "$v" == "$1" ]] || return 1
  return 0
}
