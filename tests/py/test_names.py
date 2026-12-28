"""The people and places indexes: one entry per spelling, honest counts, and the same addresses the site works out."""
import json
from pathlib import Path

import pytest

import names

FIXTURE = json.loads((Path(__file__).resolve().parents[1] / "fixtures" / "names.json").read_text("utf-8"))


def _letter(author="Rau, Louis", recipient="Insull, Samuel", **fields):
    return {"author": author, "recipient": recipient, **fields}


def _person(records, title, **options):
    return next((e for e in names.people_index(records, **options) if e["title"] == title), None)


@pytest.mark.parametrize("case", FIXTURE, ids=[c["name"][:30] for c in FIXTURE])
def test_a_name_has_the_address_the_fixture_records(case):
    assert [names.name_id(case["name"]), names.shard_of(names.name_id(case["name"]))] == [case["id"], case["shard"]]


def test_spellings_that_differ_only_in_punctuation_share_an_entry():
    assert _person([_letter("Rau, L."), _letter("Rau, L")], "Rau, L.")["count"] == 2


def test_an_initial_is_never_merged_with_a_full_name():
    assert _person([_letter("Edison, Thomas A."), _letter("Edison, Thomas Alva")], "Edison, Thomas A.")["count"] == 1


def test_joint_authors_each_have_an_entry():
    assert _person([_letter("Rau, Louis; Upton, Francis")], "Upton, Francis")["roles"]["wrote"] == [0]


def test_a_lone_first_name_has_no_page():
    assert _person([{"names": ["Mother"]}], "Mother") is None


def test_a_letters_own_writer_is_not_also_counted_as_mentioned():
    assert "mentioned" not in _person([_letter(names=["Rau, Louis"])], "Rau, Louis")["roles"]


def test_correspondents_are_counted_in_both_directions():
    records = [_letter(), _letter("Insull, Samuel", "Rau, Louis")]
    assert _person(records, "Rau, Louis")["with"] == [["insull-samuel", "Insull, Samuel", 2]]


def test_a_name_read_on_one_ledger_scan_is_left_out():
    assert _person([{"kind": "account", "names": ["Smyth, Jno"]}], "Smyth, Jno", scan_kinds={"account"}) is None


def test_a_name_that_recurs_across_scans_is_listed():
    records = [{"kind": "account", "names": ["Ott, John"]}] * names.SCAN_MINIMUM
    assert _person(records, "Ott, John", scan_kinds={"account"})["count"] == names.SCAN_MINIMUM


def test_a_place_of_one_word_is_listed():
    assert [e["id"] for e in names.places_index([{"places": ["Florida"]}])] == ["florida"]
