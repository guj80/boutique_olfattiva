#!/usr/bin/env python3
"""Test pacchetto prossimi 4x5000 v1.7: invarianti reali + fixture sintetica.

La fixture sintetica prova gli strumenti, non il catalogo. Negativi chiave:
micro-lotto alias autonomo (quarantena >5%) STOP senza CSV, overlap
esclusi STOP, svuotato reale STOP. Nessuna scrittura DB, nessuna promozione.
"""
import csv
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONCILIO = HERE.parent.parent / "concilio-2026-12-25"
REGIME = CONCILIO / "lotti-staging-regime-5000-v17"
HARM = CONCILIO / "espansione-v17/armonizza-lotto-v17.py"
TAX = CONCILIO / "espansione-v17/tassonomia_it_v17.json"
VALIDATORE = REGIME / "valida-lotti-v17.py"


def run(*args):
    r = subprocess.run([sys.executable, *args], capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


def export_sintetico(path, lotto, righe_strato, id_base):
    """righe_strato: lista (strato, n, (testa, cuore, fondo))."""
    righe, i = [], id_base
    for strato, n, note in righe_strato:
        for _ in range(n):
            i += 1
            righe.append({
                "posizione_lotto": len(righe) + 1, "lotto_atteso": lotto,
                "id": i, "brand": "Sintetica", "name": f"Prova {i}",
                "concentration": "", "release_year": "", "main_accords": "",
                "top_notes": note[0], "middle_notes": note[1],
                "base_notes": note[2], "url": "", "strato_pool": strato,
                "strato": strato, "quota_attesa": "", "selezionati_strato": "",
                "popolazione_strato_pool": "", "catalogo_righe": 59324,
                "gate_ok": "true"})
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(righe[0]))
        w.writeheader()
        w.writerows(righe)
    return len(righe)


def armonizza(td, exp, lotto, righe, quote, esclusi):
    out, rap = td / f"{lotto}.csv", td / f"{lotto}.json"
    code, _ = run(str(HARM), "--input", str(exp), "--tassonomia", str(TAX),
                  "--lotto", lotto, "--out", str(out), "--rapporto", str(rap),
                  "--righe-attese", str(righe), "--quote", quote,
                  "--esclusi", str(esclusi))
    return code, out, json.loads(rap.read_text()) if rap.exists() else {}


def main():
    esiti = []
    piano = json.loads((HERE / "quote.json").read_text(encoding="utf-8"))
    esclusi = list(csv.DictReader(
        (HERE / "id-esclusi-cumulativi.csv").open(encoding="utf-8-sig")))
    ids_esclusi = [int(r["perfume_id"]) for r in esclusi]
    esiti.append(("esclusi cumulativi 17056 unici",
                  len(ids_esclusi) == len(set(ids_esclusi)) == 17056))
    regime_ids = set()
    for k in (1, 2):
        regime_ids |= {int(r["perfume_id"]) for r in csv.DictReader(
            (REGIME / f"regime{k}-5000.csv").open(encoding="utf-8-sig"))}
    esiti.append(("regime 10000 dentro esclusi, fonti lotto1/2_5000_v17",
                  len(regime_ids) == 10000 and regime_ids <= set(ids_esclusi)))
    esiti.append(("quote 4x5000, alias totale 120, identita attesa 0",
                  all(sum(l["quote"].values()) == 5000 for l in piano["lotti"])
                  and sum(l["quote"]["alias_sensibili"]
                          for l in piano["lotti"]) == 120
                  and piano["pool_residui_attesi"]
                  ["identita_ambigue_parziali"] == 0))
    esiti.append(("pool residui sommano a 42268 = 59324-17056",
                  sum(piano["pool_residui_attesi"].values()) == 42268))
    esiti.append(("dopo 4 lotti: staging 36700, residuo 22268 senza note",
                  piano["dopo_i_4_lotti"]["staging_totale"] == 36700
                  and piano["dopo_i_4_lotti"]["residuo_catalogo_atteso"]
                  == 22268))
    sql_lettura = sorted((HERE / "sql").glob("0[0-5]-*.sql"))
    ok_lettura = len(sql_lettura) == 6
    for path in sql_lettura:
        testo = path.read_text(encoding="utf-8")
        senza_commenti = "\n".join(
            r for r in testo.splitlines() if not r.strip().startswith("--"))
        ok_lettura &= "begin transaction read only" in testo
        ok_lettura &= not re.search(
            r"\b(insert|update|delete|drop|alter|truncate)\b",
            senza_commenti, re.I)
    esiti.append(("SQL 00-05 sola lettura, nessuna scrittura", bool(ok_lettura)))
    rollback = (HERE / "sql/06-rollback-prossimi-staging.sql").read_text(
        encoding="utf-8")
    esiti.append(("rollback delete solo commentate, 4 lotti",
                  rollback.count("-- delete from public.boutique_note_staging")
                  == 4
                  and not re.search(r"^delete\b", rollback, re.M | re.I)))
    for idx, lotto in enumerate(piano["lotti"]):
        n = 3 + idx
        testo = (HERE / f"sql/0{idx + 1}-selezione-lotto{n}-5000-readonly.sql"
                 ).read_text(encoding="utf-8")
        esiti.append((f"selezione lotto{n}: lotto_atteso e gate popolazioni",
                      f"'{lotto['lotto']}' as lotto_atteso" in testo
                      and "popolazione_strato_pool=popolazione_attesa" in testo
                      and "catalogo_righe=59324" in testo))

    note_ok = ("Bergamot, Lemon", "Jasmine, Rose", "Musk, Cedarwood")
    note_alias = ("Pepper, Bergamot, Lemon", "Jasmine, Rose", "Musk, Cedarwood")
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        escl = td / "esclusi.csv"
        escl.write_text("perfume_id,fonti\n1,test\n", encoding="utf-8")
        # positivo: alias diluito 1 su 10 righe note -> quarantena bassa
        exp = td / "exp-ok.csv"
        righe = export_sintetico(exp, "lotto3-5000-v17-20261225", [
            ("standard", 8, note_ok), ("alias_sensibili", 1, note_alias),
            ("senza_note_null", 1, ("", "", ""))], 900000)
        code, out, rap = armonizza(
            td, exp, "lotto3-5000-v17-20261225", righe,
            "standard=8,alias_sensibili=1,senza_note_null=1", escl)
        esiti.append(("sintetico alias diluito verde, svuotati_reali=0",
                      code == 0 and out.exists()
                      and rap.get("svuotati_reali") == 0
                      and rap.get("quarantena_pct", 99) <= 5))
        code, _ = run(str(VALIDATORE), str(out), "--righe-attese", "10",
                      "--esclusi", str(escl))
        esiti.append(("validatore incrociato sintetico verde", code == 0))
        # negativo: micro-lotto alias autonomo -> quarantena >5% STOP
        exp = td / "exp-micro.csv"
        righe = export_sintetico(exp, "micro-alias-v17", [
            ("alias_sensibili", 10, note_alias)], 910000)
        code, out, rap = armonizza(td, exp, "micro-alias-v17", righe,
                                   "alias_sensibili=10", escl)
        esiti.append(("negativo micro-lotto alias STOP senza CSV (gate 5%)",
                      code == 3 and not out.exists()
                      and rap.get("quarantena_pct", 0) > 5))
        # negativo: overlap esclusi
        escl2 = td / "esclusi2.csv"
        escl2.write_text("perfume_id,fonti\n900001,test\n", encoding="utf-8")
        exp = td / "exp-ok2.csv"
        righe = export_sintetico(exp, "neg-overlap-v17", [
            ("standard", 8, note_ok), ("alias_sensibili", 1, note_alias),
            ("senza_note_null", 1, ("", "", ""))], 900000)
        code, out, rap = armonizza(
            td, exp, "neg-overlap-v17", righe,
            "standard=8,alias_sensibili=1,senza_note_null=1", escl2)
        esiti.append(("negativo overlap esclusi STOP senza CSV",
                      code == 3 and not out.exists()
                      and rap.get("overlap_esclusi") == 1))
        # negativo: svuotato reale (tutta quarantena, dopo vuoto)
        exp = td / "exp-svuotato.csv"
        righe = export_sintetico(exp, "neg-svuotato-v17", [
            ("standard", 9, note_ok),
            ("standard", 1, ("Plonktar", "Grebzor", "Zarquon"))], 920000)
        code, out, rap = armonizza(td, exp, "neg-svuotato-v17",
                                   righe, "standard=10", escl)
        esiti.append(("negativo svuotato reale STOP senza CSV",
                      code == 3 and not out.exists()
                      and rap.get("svuotati_reali") == 1))
    for nome, ok in esiti:
        print(("PASS " if ok else "FAIL ") + nome)
    print(f"{sum(ok for _, ok in esiti)}/{len(esiti)}")
    return 0 if all(ok for _, ok in esiti) else 1


if __name__ == "__main__":
    sys.exit(main())
