#!/usr/bin/env python3
"""Divide export unico lotti3-6 (20000 righe) in export-lottoN-5000.csv.

Fail-closed: STOP (exit 3, nessun file scritto) se righe != 20000,
gate_ok non tutti true, lotti != 4x5000, id duplicati, overlap con
esclusi cumulativi, posizioni non 1..5000 per lotto.
Solo locale, nessuna scrittura DB.
"""
import csv
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEST = HERE.parent / "staging-prossimi"
ESCLUSI = DEST / "id-esclusi-cumulativi.csv"
LOTTI = [f"lotto{n}-5000-v17-20261225" for n in (3, 4, 5, 6)]


def main():
    if len(sys.argv) != 2:
        print("uso: dividi-export.py export-lotti3-6-20000.csv")
        return 3
    src = Path(sys.argv[1])
    with src.open(newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        campi = reader.fieldnames
        righe = list(reader)
    if len(righe) != 20000:
        print(f"STOP: righe {len(righe)} != 20000")
        return 3
    if any(r["gate_ok"].strip().lower() != "true" for r in righe):
        print("STOP: gate_ok non tutti true")
        return 3
    ids = [int(r["id"]) for r in righe]
    if len(set(ids)) != 20000:
        print("STOP: id duplicati")
        return 3
    with ESCLUSI.open(newline="", encoding="utf-8") as f:
        esclusi = {int(r["perfume_id"]) for r in csv.DictReader(f)}
    if set(ids) & esclusi:
        print("STOP: overlap con esclusi cumulativi")
        return 3
    per_lotto = {lotto: [r for r in righe if r["lotto_atteso"] == lotto]
                 for lotto in LOTTI}
    for lotto, gruppo in per_lotto.items():
        if len(gruppo) != 5000:
            print(f"STOP: {lotto} righe {len(gruppo)} != 5000")
            return 3
        posizioni = sorted(int(r["posizione_lotto"]) for r in gruppo)
        if posizioni != list(range(1, 5001)):
            print(f"STOP: {lotto} posizioni non 1..5000")
            return 3
    for lotto, gruppo in per_lotto.items():
        n = lotto.split("-")[0].replace("lotto", "")
        out = DEST / f"export-lotto{n}-5000.csv"
        gruppo.sort(key=lambda r: int(r["posizione_lotto"]))
        with out.open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=campi)
            w.writeheader()
            w.writerows(gruppo)
        print(f"{out.name}: 5000 righe")
    print("DIVISIONE_OK: eseguire esegui-locale.py in staging-prossimi/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
