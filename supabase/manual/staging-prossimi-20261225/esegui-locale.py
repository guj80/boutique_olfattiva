#!/usr/bin/env python3
"""Armonizzazione + validazione locale prossimi 4x5000 v1.7. Solo locale.

Input attesi in questa cartella (export reali dal browser autenticato,
SQL 01..04): export-lotto3-5000.csv ... export-lotto6-5000.csv.
Usa l'armonizzatore ufficiale v1.7 e il validatore incrociato regime,
con esclusi cumulativi nuovi (17.056) e quote esatte da quote.json.
Fail-closed: export mancante o un lotto STOP (exit 3, nessun CSV per
quel lotto) = STOP pacchetto, validatore incrociato NON eseguito,
nessun import. Import staging solo dopo 4/4 verdi + validatore verde,
un lotto alla volta con verifica SQL 05 dopo ognuno. Nessuna promozione.
"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONCILIO = HERE.parent.parent / "concilio-2026-12-25"
ARMONIZZATORE = CONCILIO / "espansione-v17/armonizza-lotto-v17.py"
TASSONOMIA = CONCILIO / "espansione-v17/tassonomia_it_v17.json"
VALIDATORE = CONCILIO / "lotti-staging-regime-5000-v17/valida-lotti-v17.py"
ESCLUSI = HERE / "id-esclusi-cumulativi.csv"


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    piano = json.loads((HERE / "quote.json").read_text(encoding="utf-8"))
    for strumento in (ARMONIZZATORE, TASSONOMIA, VALIDATORE, ESCLUSI):
        if not strumento.exists():
            print(f"STOP: manca {strumento}")
            return 3
    export = {}
    for lotto in piano["lotti"]:
        n = lotto["lotto"].split("-")[0].replace("lotto", "")
        path = HERE / f"export-lotto{n}-5000.csv"
        if not path.exists():
            print(f"STOP: export reale mancante {path.name} "
                  f"(selezione SQL sola lettura da eseguire nel browser)")
            return 3
        export[n] = path
        print(f"{path.name} sha256={sha256(path)}")
    csv_verdi = []
    for lotto in piano["lotti"]:
        n = lotto["lotto"].split("-")[0].replace("lotto", "")
        quote = ",".join(f"{k}={v}" for k, v in lotto["quote"].items())
        out = HERE / f"lotto{n}-5000.csv"
        rapporto = HERE / f"rapporto-lotto{n}.json"
        cmd = [sys.executable, str(ARMONIZZATORE),
               "--input", str(export[n]), "--tassonomia", str(TASSONOMIA),
               "--lotto", lotto["lotto"], "--out", str(out),
               "--rapporto", str(rapporto), "--righe-attese", "5000",
               "--quote", quote, "--esclusi", str(ESCLUSI)]
        r = subprocess.run(cmd, capture_output=True, text=True)
        print(r.stdout)
        if r.returncode != 0 or not out.exists():
            print(f"STOP lotto{n}: armonizzatore exit {r.returncode}, "
                  f"nessun import, validatore incrociato non eseguito.\n"
                  f"{r.stderr}")
            return 3
        print(f"lotto{n}-5000.csv sha256={sha256(out)}")
        csv_verdi.append(str(out))
    r = subprocess.run(
        [sys.executable, str(VALIDATORE), *csv_verdi,
         "--righe-attese", "5000", "--esclusi", str(ESCLUSI),
         "--out", str(HERE / "rapporto-prossimi.json")],
        capture_output=True, text=True)
    print(r.stdout)
    if r.returncode != 0:
        print(f"STOP validatore incrociato exit {r.returncode}: nessun import.")
        return 3
    print("LOTTI_STAGING_VERDI_NON_PROMUOVERE: import un lotto alla volta "
          "in public.boutique_note_staging (10 colonne), verifica SQL 05 "
          "dopo ognuno, totali attesi 21700/26700/31700/36700.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
