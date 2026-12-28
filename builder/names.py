"""The people and places indexes: who and where each document names, under one entry per name."""
from __future__ import annotations

import re
from collections import Counter, defaultdict

import textindex

SHARDS = 256
# Ledger pages name thousands of people once or twice, often misread, so a name seen only there must recur to be listed.
SCAN_MINIMUM = 3
MAX_CORRESPONDENTS = 24
MAX_ID = 80


def name_key(text: str) -> str:
    """A name with capitals, accents, quotes and punctuation set aside; different spellings are never merged."""
    return " ".join(re.findall(r"[a-z0-9]+", textindex.fold(text)))


def fnv1a(text: str) -> int:
    value = 2166136261
    for byte in text.encode():
        value = ((value ^ byte) * 16777619) & 0xFFFFFFFF
    return value


def name_id(text: str) -> str:
    """The name's address on the site; kept identical to nameId in web/js/names.js."""
    slug = name_key(text).replace(" ", "-")
    return slug if len(slug) <= MAX_ID else f"{slug[:MAX_ID - 9].rstrip('-')}-{fnv1a(slug):08x}"


def shard_of(entry_id: str) -> str:
    return f"{fnv1a(entry_id) % SHARDS:02x}"


def split_names(value) -> list[str]:
    """One name per entry: the catalogue joins several authors with semicolons."""
    values = value if isinstance(value, list) else [value]
    return [name for item in values for part in str(item or "").split(";") if (name := part.strip().strip("\"“”").strip())]


def is_person(key: str) -> bool:
    """A lone word ("Mary", "Father") names nobody in particular, so it gets no page."""
    return " " in key and any(len(word) > 1 and word.isalpha() for word in key.split())


def is_place(key: str) -> bool:
    return any(len(word) > 1 and word.isalpha() for word in key.split())


def _index(ordered: list[dict], scan_kinds, fields: dict[str, tuple[str, ...]], accept) -> dict[str, dict]:
    entries: dict[str, dict] = {}
    for ordinal, record in enumerate(ordered):
        scan = record.get("kind") in scan_kinds
        for role, names in fields.items():
            for name in (n for field in names for n in split_names(record.get(field))):
                key = name_key(name)
                if not accept(key):
                    continue
                entry = entries.setdefault(key, {"spellings": Counter(), "roles": defaultdict(set), "paper": False})
                entry["spellings"][name] += 1
                entry["roles"][role].add(ordinal)
                entry["paper"] = entry["paper"] or not scan
    out = {}
    for key, entry in entries.items():
        ordinals = sorted(set().union(*entry["roles"].values()))
        if entry["paper"] or len(ordinals) >= SCAN_MINIMUM:
            title = max(entry["spellings"].items(), key=lambda item: (item[1], item[0]))[0]
            out[key] = {"id": name_id(title), "title": title, "count": len(ordinals), "ordinals": ordinals,
                        "roles": {role: sorted(found) for role, found in entry["roles"].items()}}
    return out


def people_index(ordered: list[dict], scan_kinds=frozenset()) -> list[dict]:
    """Everyone the records name, with what they wrote, received and are mentioned in, and whom they corresponded with."""
    entries = _index(ordered, scan_kinds, {"wrote": ("author",), "received": ("recipient",), "mentioned": ("names", "mentioned")}, is_person)
    partners: dict[str, Counter] = defaultdict(Counter)
    for record in ordered:
        writers = {name_key(n) for n in split_names(record.get("author"))} & entries.keys()
        readers = {name_key(n) for n in split_names(record.get("recipient"))} & entries.keys()
        for writer in writers:
            for reader in readers - {writer}:
                partners[writer][reader] += 1
                partners[reader][writer] += 1
    for key, entry in entries.items():
        # "Mentioned" leaves out a letter's own writer and reader, who are named in it by definition.
        own = set(entry["roles"].get("wrote", [])) | set(entry["roles"].get("received", []))
        entry["roles"]["mentioned"] = [n for n in entry["roles"].get("mentioned", []) if n not in own]
        entry["roles"] = {role: found for role, found in entry["roles"].items() if found}
        ranked = sorted(partners[key].items(), key=lambda item: (-item[1], item[0]))[:MAX_CORRESPONDENTS]
        entry["with"] = [[entries[other]["id"], entries[other]["title"], count] for other, count in ranked]
    return sorted(entries.values(), key=lambda e: name_key(e["title"]))


def places_index(ordered: list[dict], scan_kinds=frozenset()) -> list[dict]:
    entries = _index(ordered, scan_kinds, {"named": ("place", "places")}, is_place)
    return sorted(({k: v for k, v in e.items() if k != "roles"} for e in entries.values()), key=lambda e: name_key(e["title"]))


def shards(entries: list[dict]) -> dict[str, dict[str, dict]]:
    out: dict[str, dict[str, dict]] = defaultdict(dict)
    for entry in entries:
        out[shard_of(entry["id"])][entry["id"]] = entry
    return out


def listing(entries: list[dict]) -> list[list]:
    """The browse page's list as [id, title, documents], small enough to download whole."""
    return [[e["id"], e["title"], e["count"]] for e in entries]
