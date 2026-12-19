#!/usr/bin/env python3
"""Builds data/ingredients.json — the ingredient dictionary the app maps
recipe lines onto — from the Open Food Facts ingredients taxonomy.

    python3 scripts/build-ingredient-vocab.py

Standard library only. Run it again to pick up a newer taxonomy, then
commit the result.

Source: Open Food Facts (https://world.openfoodfacts.org), ingredients
taxonomy, published under the Open Database License (ODbL 1.0). The JSON
export carries ids, English names and the hierarchy but no synonyms; those
come from the taxonomy's source text file.

Output, kept small because the app downloads it:
    { "source": ..., "license": ..., "fetched": "YYYY-MM-DD",
      "items": { id: [name, [synonyms], [parent ids]] } }
Only entries with an English name are kept — the recipes are in English.
"""

import datetime
import json
import os
import urllib.request

JSON_URL = "https://static.openfoodfacts.org/data/taxonomies/ingredients.json"
TXT_URL = "https://raw.githubusercontent.com/openfoodfacts/openfoodfacts-server/main/taxonomies/food/ingredients.txt"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "ingredients.json")


def fetch(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read().decode("utf-8")


def english_synonyms(txt):
    """first English name (lower-cased) -> the other English names of that entry.

    The text file is a list of blocks separated by blank lines. In a block,
    "en: a, b, c" lists the English names, the first being the main one.
    """
    out = {}
    for block in txt.split("\n\n"):
        for line in block.splitlines():
            if line.startswith("en:") and not line.startswith("en:", 3):
                names = [n.strip() for n in line[3:].split(",") if n.strip()]
                if names:
                    out[names[0].lower()] = names[1:]
                break
    return out


def main():
    taxonomy = json.loads(fetch(JSON_URL))
    synonyms = english_synonyms(fetch(TXT_URL))

    items = {}
    for id_, entry in taxonomy.items():
        name = entry.get("name", {}).get("en")
        if not name:
            continue
        syns = [s for s in synonyms.get(name.lower(), []) if s.lower() != name.lower()]
        items[id_] = [name, syns, entry.get("parents", [])]
    # Parents without an English entry would be dead ends.
    for item in items.values():
        item[2] = [p for p in item[2] if p in items]

    out = {
        "source": "Open Food Facts ingredients taxonomy — https://world.openfoodfacts.org",
        "license": "Open Database License (ODbL) 1.0 — https://opendatacommons.org/licenses/odbl/1-0/",
        "fetched": datetime.date.today().isoformat(),
        "items": items,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    with_syns = sum(1 for i in items.values() if i[1])
    print(f"{len(items)} ingredients ({with_syns} with synonyms) -> {os.path.relpath(OUT)}")


if __name__ == "__main__":
    main()
