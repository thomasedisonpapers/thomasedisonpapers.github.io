"""The open-data files: correct dates, safe spreadsheets, valid XML, and nothing left behind by a withdrawal."""
import json
import xml.etree.ElementTree as ET

import pytest

import opendata

TEI = {"t": "http://www.tei-c.org/ns/1.0"}
SITE = "https://archive.example/site"
RECORD = {"id": "A1", "title": "Letter <b>", "date": "1885-1-5", "type": "Letter", "author": "Rau & Co", "recipient": "Insull, Samuel", "status": "draft",
          "transcription": "<script>alert(1)</script>", "folder": {"id": "F1", "title": "Folder"},
          "pages": [{"n": 1, "width": 30, "height": 40, "thumb": "local/A1/thumb/0001.jpg", "view": "local/A1/view/0001.jpg"}]}
FOLDER = {"id": "F1", "title": "Folder", "description": "One.", "count": 1}


def _write(tmp_path, records=(RECORD,), **options):
    return opendata.write_all(tmp_path, records=list(records), folders=[FOLDER], volumes=[], stylesheet="assets/x/css/site.css", built_at="2026-12-26T00:00:00+00:00",
                              **{"site_url": SITE, "dataset_url": "https://data.example/r/", **options})


@pytest.mark.parametrize("given, expected", [("1920-1-6", "1920-01-06"), ("1885-10-00", "1885-10"), ("1885-00-00", "1885"), ("1920", "1920"),
                                             ("about 1880", ""), ("", ""), ("1885-13-01", "1885")])
def test_a_catalogue_date_becomes_an_iso_date(given, expected):
    assert opendata.iso_date(given) == expected


def test_unpadded_dates_sort_by_day_not_by_digit():
    assert sorted(["1920-1-11", "1920-1-6"], key=lambda d: opendata.date_key({"date": d})) == ["1920-1-6", "1920-1-11"]


def test_a_cell_that_looks_like_a_formula_is_not_run_by_a_spreadsheet():
    assert opendata.csv_cell('=HYPERLINK("x")').startswith("'=")


def test_letter_metadata_is_valid_xml_naming_the_writer():
    root = ET.fromstring(opendata.correspondence_xml([RECORD], SITE, "2026-12-26"))
    assert root.find(".//t:correspAction[@type='sent']/t:persName", TEI).text == "Rau & Co"


def test_a_document_without_a_recipient_is_not_listed_as_a_letter():
    assert "correspDesc" not in opendata.correspondence_xml([{**RECORD, "recipient": ""}], SITE, "2026-12-26")


def test_a_control_character_does_not_break_the_letter_metadata():
    assert ET.fromstring(opendata.correspondence_xml([{**RECORD, "author": "Rau\x0c"}], SITE, "2026-12-26")) is not None


def test_a_manifest_paints_each_page_with_its_full_address():
    manifest = opendata.iiif_manifest(RECORD, SITE, "https://data.example/r/")
    assert manifest["items"][0]["items"][0]["items"][0]["body"]["id"] == "https://data.example/r/local/A1/view/0001.jpg"


def test_a_manifest_says_when_a_transcription_is_under_review():
    assert "Under review" in json.dumps(opendata.iiif_manifest(RECORD, SITE, "https://data.example/r/")["metadata"])


def test_a_document_without_scans_has_no_manifest():
    assert opendata.iiif_manifest({**RECORD, "pages": []}, SITE, "https://data.example/r/") is None


def test_a_plain_page_escapes_the_transcription():
    assert "<script>" not in opendata.plain_document(RECORD, "assets/x/css/site.css")


def test_a_withdrawn_documents_plain_page_is_gone_after_the_next_build(tmp_path):
    _write(tmp_path)
    _write(tmp_path, records=())
    assert not (tmp_path / "plain" / "A1.html").exists()


def test_a_withdrawn_documents_manifest_is_gone_after_the_next_build(tmp_path):
    _write(tmp_path)
    _write(tmp_path, records=())
    assert not (tmp_path / "iiif" / "A1").exists()


def test_the_sitemap_lists_every_plain_page(tmp_path):
    _write(tmp_path)
    assert f"<loc>{SITE}/plain/A1.html</loc>" in (tmp_path / "sitemap.xml").read_text("utf-8")


def test_a_build_without_an_address_offers_only_the_files_it_made(tmp_path):
    assert _write(tmp_path, site_url=None) == ["documents.csv", "volumes.csv"]


def test_on_this_day_leaves_out_documents_with_no_known_day():
    assert opendata.on_this_day([{"date": "1885-10-00"}, {"date": "1885-1-5"}]) == {"01-05": [1]}
