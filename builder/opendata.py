"""Files for other tools and for readers without JavaScript: catalogue CSV, letter metadata, IIIF manifests, plain pages, a sitemap."""
from __future__ import annotations

import csv
import html
import io
import json
import re
import shutil
import uuid
from pathlib import Path
from urllib.parse import quote
from xml.sax.saxutils import escape, quoteattr

from names import split_names

RIGHTS = "https://creativecommons.org/publicdomain/zero/1.0/"
SCAN_CREDIT = "Scans courtesy of Thomas Edison National Historical Park"
PUBLISHER = "The Edison Papers, Rutgers University"
STATUS_LABELS = {"approved": "Verified by an editor", "draft": "Under review: this transcription may contain mistakes",
                 "edition": "Transcribed for the Edison Papers digital edition", "none": "Not transcribed yet"}
_DATE = re.compile(r"^(1[5-9]\d\d|20\d\d)(?:-(\d{1,2}))?(?:-(\d{1,2}))?$")
# Control characters are not allowed in XML at all, even escaped.
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")
COLUMNS = ("id", "title", "date", "type", "author", "recipient", "place", "people", "places", "subjects", "collection_id", "collection",
           "status", "pages", "description")


def iso_date(text: str) -> str:
    """A catalogue date as YYYY, YYYY-MM or YYYY-MM-DD ("1920-1-6" is padded, "1885-10-00" loses its unknown day), else nothing."""
    match = _DATE.match((text or "").strip())
    if not match:
        return ""
    year, month, day = match.group(1), int(match.group(2) or 0), int(match.group(3) or 0)
    if not 1 <= month <= 12:
        return year
    return f"{year}-{month:02d}-{day:02d}" if 1 <= day <= 31 else f"{year}-{month:02d}"


def date_key(record: dict) -> str:
    """Sorts records by when they were written; text comparison put "1920-1-11" before "1920-1-6"."""
    return iso_date(record.get("date", "")) or record.get("date") or ""


def csv_cell(value) -> str:
    """A spreadsheet runs a cell that starts like a formula, so such text is quoted first."""
    text = "; ".join(str(v) for v in value if v) if isinstance(value, list) else str(value if value is not None else "")
    return f"'{text}" if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def catalogue_csv(records: list[dict]) -> str:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(COLUMNS)
    for r in records:
        folder = r.get("folder") or {}
        people = list(dict.fromkeys([*(r.get("names") or []), *(r.get("mentioned") or [])]))
        writer.writerow([csv_cell(v) for v in (r["id"], r.get("title"), iso_date(r.get("date", "")) or r.get("date"), r.get("type"), r.get("author"),
                                               r.get("recipient"), r.get("place"), people, r.get("places") or [], r.get("subjects") or [],
                                               folder.get("id"), folder.get("title"), r.get("status"), len(r.get("pages") or []), r.get("description"))])
    # The byte-order mark makes Excel read accented names correctly.
    return "\ufeff" + out.getvalue()


def volumes_csv(volumes: list[dict]) -> str:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(("id", "kind", "title", "date", "subjects", "scans", "verified_scans"))
    for v in volumes:
        writer.writerow([csv_cell(x) for x in (v["id"], "notebook" if v["collection"] == "notebooks" else "account book", v["title"], v["date"],
                                               v["subjects"], v["count"], v["approved"])])
    return "\ufeff" + out.getvalue()


def _xml(text) -> str:
    return escape(_CONTROL.sub("", str(text or "")))


def _attr(text) -> str:
    return quoteattr(_CONTROL.sub("", str(text or "")))


def document_url(site_url: str, document_id: str) -> str:
    return f"{site_url.rstrip('/')}/document.html?id={quote(document_id, safe='')}"


def correspondence_xml(records: list[dict], site_url: str, built_at: str) -> str:
    """Who wrote to whom and when, as CMIF, the TEI format correspSearch and other letter catalogues collect."""
    base = site_url.rstrip("/")
    source = f"src-{uuid.uuid5(uuid.NAMESPACE_URL, base)}"
    letters = []
    for r in records:
        senders, readers = split_names(r.get("author")), split_names(r.get("recipient"))
        if not senders or not readers:
            continue
        when = iso_date(r.get("date", ""))
        sent = "".join(f"<persName>{_xml(n)}</persName>" for n in senders)
        sent += f"<placeName>{_xml(r['place'])}</placeName>" if r.get("place") else ""
        sent += f"<date when={_attr(when)}/>" if when else ""
        received = "".join(f"<persName>{_xml(n)}</persName>" for n in readers)
        letters.append(f'<correspDesc ref={_attr(document_url(base, r["id"]))} source="#{source}">'
                       f'<correspAction type="sent">{sent}</correspAction><correspAction type="received">{received}</correspAction></correspDesc>')
    title = "Letters in The Edison Papers"
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc>'
            f"<titleStmt><title>{title}</title><editor>Thomas A. Edison Papers</editor></titleStmt>"
            f'<publicationStmt><publisher><ref target={_attr(base + "/")}>{_xml(PUBLISHER)}</ref></publisher>'
            f'<idno type="url">{_xml(base)}/downloads/letters.xml</idno><date when={_attr(built_at)}/>'
            f'<availability><licence target="{RIGHTS}">CC0 1.0</licence></availability></publicationStmt>'
            f'<sourceDesc><bibl type="online" xml:id="{source}">{_xml(PUBLISHER)}. <ref target={_attr(base + "/")}>{_xml(base)}/</ref></bibl></sourceDesc>'
            "</fileDesc><profileDesc>\n" + "\n".join(letters) + "\n</profileDesc></teiHeader><text><body><p/></body></text></TEI>\n")


def _absolute(path: str, dataset_url: str) -> str:
    return path if path.startswith(("http://", "https://")) else dataset_url.rstrip("/") + "/" + path


def iiif_manifest(record: dict, site_url: str, dataset_url: str) -> dict | None:
    """The document's scans as IIIF Presentation 3.0, so Mirador, Universal Viewer and Tropy can open them."""
    pages = [p for p in record.get("pages") or [] if p.get("width") and p.get("height") and p.get("view")]
    if not pages:
        return None
    root = f"{site_url.rstrip('/')}/iiif/{record['id']}"
    english = lambda text: {"en": [str(text)]}  # noqa: E731
    folder = record.get("folder") or {}
    facts = [("Date", record.get("date")), ("Type", record.get("type")), ("Author", record.get("author")), ("Recipient", record.get("recipient")),
             ("Collection", folder.get("title")), ("Document ID", record["id"]),
             ("Transcription", STATUS_LABELS.get(record.get("status"), STATUS_LABELS["none"]))]
    items = []
    for page in pages:
        canvas = f"{root}/canvas/{page['n']}"
        items.append({"id": canvas, "type": "Canvas", "label": english(f"Page {page['n']}"), "width": page["width"], "height": page["height"],
                      "thumbnail": [{"id": _absolute(page["thumb"], dataset_url), "type": "Image", "format": "image/jpeg"}],
                      "items": [{"id": f"{canvas}/page", "type": "AnnotationPage", "items": [
                          {"id": f"{canvas}/image", "type": "Annotation", "motivation": "painting", "target": canvas,
                           "body": {"id": _absolute(page["view"], dataset_url), "type": "Image", "format": "image/jpeg",
                                    "width": page["width"], "height": page["height"]}}]}]})
    return {"@context": "http://iiif.io/api/presentation/3/context.json", "id": f"{root}/manifest.json", "type": "Manifest",
            "label": english(record.get("title") or record["id"]),
            "metadata": [{"label": english(label), "value": english(value)} for label, value in facts if value],
            "requiredStatement": {"label": english("Credit"), "value": english(f"{PUBLISHER}. {SCAN_CREDIT}.")},
            "homepage": [{"id": document_url(site_url, record["id"]), "type": "Text", "label": english("Read beside its transcription"), "format": "text/html"}],
            "items": items}


def _page(title: str, description: str, body: str, *, stylesheet: str, canonical: str = "") -> str:
    link = f'<link rel="canonical" href="{html.escape(canonical)}">\n' if canonical else ""
    return ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'\">\n"
            f'<title>{html.escape(title)} · The Edison Papers</title>\n<meta name="description" content="{html.escape(description[:300])}">\n{link}'
            f'<link rel="stylesheet" href="../{html.escape(stylesheet)}">\n</head>\n<body><main class="wrap plain">\n'
            f'<p><a href="index.html">The Edison Papers: plain list</a></p>\n{body}\n</main></body>\n</html>\n')


def plain_document(record: dict, stylesheet: str) -> str:
    folder = record.get("folder") or {}
    facts = [("Date", record.get("date")), ("Type", record.get("type")), ("Author", record.get("author")), ("Recipient", record.get("recipient")),
             ("Document ID", record["id"])]
    rows = "".join(f"<dt>{label}</dt><dd>{html.escape(str(value))}</dd>" for label, value in facts if value)
    if folder.get("id"):
        rows += f'<dt>Collection</dt><dd><a href="{quote(folder["id"], safe="")}.html">{html.escape(folder.get("title") or folder["id"])}</a></dd>'
    title = record.get("title") or record["id"]
    text = record.get("transcription") or ""
    body = (f"<h1>{html.escape(title)}</h1>\n<dl class=\"about-table\">{rows}</dl>\n"
            f"<p><strong>{html.escape(STATUS_LABELS.get(record.get('status'), STATUS_LABELS['none']))}.</strong> "
            f'<a href="../document.html?id={quote(record["id"], safe="")}">Read beside the original scan</a></p>\n'
            + (f'<div class="plain-text">{html.escape(text)}</div>' if text else ""))
    return _page(title, record.get("description") or title, body, stylesheet=stylesheet)


def _links(rows: list[tuple[str, str, str]]) -> str:
    return "<ul>" + "".join(f'<li><a href="{html.escape(href)}">{html.escape(title)}</a>{" · " + html.escape(note) if note else ""}</li>' for href, title, note in rows) + "</ul>"


def write_plain_pages(out: Path, records: list[dict], folders: list[dict], volumes: list[dict], stylesheet: str) -> list[str]:
    """One plain page per document and collection plus an index; returns their paths for the sitemap."""
    # Rewritten whole every build, so a withdrawn document's text never lingers here.
    target = out / "plain"
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    by_folder: dict[str, list[dict]] = {}
    for record in records:
        by_folder.setdefault((record.get("folder") or {}).get("id", ""), []).append(record)
    taken = {"index"}
    paths = ["plain/index.html"]

    def write(name: str, text: str) -> None:
        # File names ignore capitals on some disks, and a collection could share a document's ID.
        if name.lower() in taken:
            return
        taken.add(name.lower())
        (target / f"{name}.html").write_text(text, "utf-8")
        paths.append(f"plain/{name}.html")

    for folder in folders:
        rows = [(f"{r['id']}.html", r.get("title") or r["id"], r.get("date", "")) for r in by_folder.get(folder["id"], [])]
        write(folder["id"], _page(folder["title"], folder["description"], f"<h1>{html.escape(folder['title'])}</h1>\n<p>{html.escape(folder['description'])}</p>\n{_links(rows)}",
                                  stylesheet=stylesheet))
    for record in records:
        write(record["id"], plain_document(record, stylesheet))
    readers = {"notebooks": "notebook.html", "accounts": "account.html"}
    body = ("<h1>Everything in the archive</h1>\n<h2>Collections</h2>" + _links([(f"{f['id']}.html", f["title"], f"{f['count']:,} documents") for f in folders])
            + "<h2>Documents outside a collection</h2>" * bool(by_folder.get(""))
            + (_links([(f"{r['id']}.html", r.get("title") or r["id"], r.get("date", "")) for r in by_folder[""]]) if by_folder.get("") else "")
            + ("<h2>Account books and notebooks</h2><p>These open in the site's reader, which needs JavaScript.</p>"
               + _links([(f"../{readers.get(v['collection'], 'account.html')}?id={quote(v['id'], safe='')}", v["title"], v["id"]) for v in volumes]) if volumes else ""))
    (target / "index.html").write_text(_page("Everything in the archive", "Every collection and document, as plain pages.", body, stylesheet=stylesheet), "utf-8")
    return paths


def sitemap(site_url: str, paths: list[str]) -> str:
    base = site_url.rstrip("/")
    urls = "".join(f"<url><loc>{_xml(f'{base}/{path}')}</loc></url>\n" for path in paths)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n'


def on_this_day(ordered: list[dict], scan_kinds=frozenset()) -> dict[str, list[int]]:
    """Fully dated documents by month and day, for the landing page."""
    days: dict[str, list[int]] = {}
    for ordinal, record in enumerate(ordered):
        when = iso_date(record.get("date", ""))
        if len(when) == 10 and record.get("kind") not in scan_kinds:
            days.setdefault(when[5:], []).append(ordinal)
    return dict(sorted(days.items()))


def write_all(out: Path, *, records: list[dict], folders: list[dict], volumes: list[dict], stylesheet: str, built_at: str,
              site_url: str | None, dataset_url: str | None) -> list[str]:
    """Writes every open-data file and returns the names of the ones made, so the site links only to files that exist."""
    downloads = out / "downloads"
    if downloads.exists():
        shutil.rmtree(downloads)
    downloads.mkdir(parents=True)
    (downloads / "documents.csv").write_text(catalogue_csv(records), "utf-8", newline="")
    (downloads / "volumes.csv").write_text(volumes_csv(volumes), "utf-8", newline="")
    made = ["documents.csv", "volumes.csv"]
    paths = write_plain_pages(out, records, folders, volumes, stylesheet)
    manifests = out / "iiif"
    if manifests.exists():
        shutil.rmtree(manifests)
    # These formats need full addresses, so a local build without one leaves them out.
    if site_url:
        (downloads / "letters.xml").write_text(correspondence_xml(records, site_url, built_at), "utf-8")
        pages = ["index.html", "topics.html", "people.html", "places.html", "collections.html", "search.html", "about.html"]
        (out / "sitemap.xml").write_text(sitemap(site_url, pages + paths), "utf-8")
        made.append("letters.xml")
        if dataset_url:
            for record in records:
                manifest = iiif_manifest(record, site_url, dataset_url)
                if manifest:
                    path = manifests / record["id"] / "manifest.json"
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), "utf-8")
            made.append("iiif")
    return made
