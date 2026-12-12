"""Independent .apkg reader used by the E2E test: prints notes, deck, note type and media as JSON.

python -I scripts/inspect_apkg.py file.apkg
"""
import hashlib
import json
import sqlite3
import sys
import tempfile
import zipfile
from pathlib import Path

path = sys.argv[1]
with zipfile.ZipFile(path) as z, tempfile.TemporaryDirectory() as tmp:
    media_map = json.loads(z.read("media"))
    col = Path(tmp) / "collection.anki2"
    col.write_bytes(z.read("collection.anki2"))
    db = sqlite3.connect(col)
    models = json.loads(db.execute("select models from col").fetchone()[0])
    decks = json.loads(db.execute("select decks from col").fetchone()[0])
    notes = []
    for mid, flds, tags in db.execute("select mid, flds, tags from notes"):
        m = models[str(mid)]
        names = [f["name"] for f in sorted(m["flds"], key=lambda f: f["ord"])]
        notes.append({"model": m["name"], "fields": dict(zip(names, flds.split("\x1f"))), "tags": tags.split()})
    card_decks = {did for (did,) in db.execute("select did from cards")}
    db.close()
    media = []
    for num, name in media_map.items():
        data = z.read(num)
        media.append({"file": num, "name": name, "bytes": len(data), "sha1": hashlib.sha1(data).hexdigest(), "jpeg": data[:2] == b"\xff\xd8"})

deck_names = [decks[str(d)]["name"] for d in card_decks]
print(json.dumps({
    "deck": deck_names[0] if len(deck_names) == 1 else deck_names,
    "model": notes[0]["model"] if notes else None,
    "notes": notes,
    "media": media,
}))
