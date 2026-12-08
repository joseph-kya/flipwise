"""Round-trip synthetic scheduling data through the pinned Anki backend."""
import copy
import json
import os
import subprocess
import tempfile
import time
from datetime import date, datetime, timedelta
from pathlib import Path

from anki.collection import Collection
from anki.import_export_pb2 import (
    ExportAnkiPackageOptions,
    ImportAnkiPackageOptions,
    ImportAnkiPackageRequest,
)
from anki.scheduler.v3 import CardAnswer

SOURCE_CRT_ISO = "2024-10-20T04:00:00+02:00"
SOURCE_CREATION_OFFSET = -120


def timestamp(iso: str) -> int:
    return int(datetime.fromisoformat(iso).timestamp())


def collection_origin_date(col: Collection) -> date:
    crt = col.db.scalar("SELECT crt FROM col")
    offset = col.get_config("creationOffset")
    if offset is None:
        return datetime.fromtimestamp(crt).date()
    return date(1970, 1, 1) + timedelta(days=(crt - offset * 60) // 86400)


def snapshot(col: Collection):
    origin = collection_origin_date(col)
    cards = {}
    reviews = {}
    for guid, cid, kind, queue, due, ivl, flags, reps, lapses, raw in col.db.all("""
        SELECT n.guid, c.id, c.type, c.queue, c.due, c.ivl, c.flags, c.reps, c.lapses, c.data
        FROM cards c JOIN notes n ON n.id = c.nid ORDER BY n.guid
    """):
        if queue in (2, 3) or (queue < 0 and kind != 0 and due < 1_000_000_000):
            due_value = (origin + timedelta(days=due)).isoformat()
        else:
            due_value = due
        memory = json.loads(raw or "{}")
        cards[guid] = dict(
            type=kind,
            queue=queue,
            due=due_value,
            ivl=ivl,
            flags=flags,
            reps=reps,
            lapses=lapses,
            s=memory.get("s"),
            d=memory.get("d"),
        )
        reviews[guid] = [
            list(row)
            for row in col.db.all(
                """
                SELECT id, ease, ivl, lastIvl, factor, time, type
                FROM revlog WHERE cid = ? ORDER BY id
                """,
                cid,
            )
        ]
    return cards, reviews


def make_source(directory: Path):
    source_path = str(directory / "source.anki2")
    col = Collection(source_path)
    col.db.execute("UPDATE col SET crt = ?", timestamp(SOURCE_CRT_ISO))
    col.set_config("creationOffset", SOURCE_CREATION_OFFSET)
    col.close()

    col = Collection(source_path)
    col.set_config("fsrs", True)
    deck = col.decks.id("Synthetic::Scheduling")
    model = col.models.by_name("Basic")
    fixtures = {
        "review": [4, 3],
        "learning": [1],
        "relearning": [4, 1],
        "suspended": [4],
        "buried": [4],
        "flagged": [4],
        "new": [],
        "existing-continued": [4],
        "multiday": [],
        "rollover": [],
        "autumn-dst": [],
        "spring-dst": [],
    }
    for index, (guid, ratings) in enumerate(fixtures.items()):
        note = col.new_note(model)
        note.guid = guid
        note.fields = [guid, "Synthetic answer"]
        col.add_note(note, deck)
        cid = note.cards()[0].id
        for day, rating in enumerate(ratings):
            states = col._backend.get_scheduling_states(cid)
            # CardAnswer.Rating is 0-indexed (AGAIN=0, HARD=1, GOOD=2, EASY=3),
            # while revlog.ease is 1-indexed (1..4).
            answer = CardAnswer(
                card_id=cid,
                current_state=states.current,
                new_state=[states.again, states.hard, states.good, states.easy][rating - 1],
                rating=rating - 1,
                answered_at_millis=timestamp(f"2024-10-{20 + day}T12:00:00+02:00") * 1000 + index,
                milliseconds_taken=812,
            )
            col.sched.answer_card(answer)
        if guid == "suspended":
            col.sched.suspend_cards([cid])
        if guid == "buried":
            col.sched.bury_cards([cid], manual=True)
        if guid == "flagged":
            col.set_user_flag_for_cards(5, [cid])
        # Intraday due values from Anki's native clock are replaced with fixed
        # fixture times; relative review due dates are taken from the engine.
        col.db.execute(
            "UPDATE cards SET due = ? WHERE id = ? AND queue = 1",
            timestamp("2024-10-24T12:10:00+02:00"),
            cid,
        )
    expected = snapshot(col)
    col.export_anki_package(
        out_path=str(directory / "source.apkg"),
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True),
        limit=None,
    )
    col.close()
    return expected


def compare(expected, actual):
    expected_cards, expected_reviews = expected
    cards, reviews = actual
    assert cards.keys() == expected_cards.keys(), (cards.keys(), expected_cards.keys())
    for guid, fields in expected_cards.items():
        for field, want in fields.items():
            got = cards[guid][field]
            # Anki stores FSRS memory in f32 and serializes card data to 3-4 decimals.
            if field in ("s", "d") and got is not None and want is not None:
                assert abs(got - want) <= 0.000501, f"{guid}.{field}: {got} != {want}"
            else:
                assert got == want, f"{guid}.{field}: {got} != {want}"
        assert len(reviews[guid]) == len(expected_reviews[guid]), f"{guid}: revlog count"
        for index, (got, want) in enumerate(zip(reviews[guid], expected_reviews[guid])):
            assert list(got) == list(want), f"{guid} revlog row {index}: {got} != {want}"


def assert_mutation_rejected(expected, actual, prefix: str, mutate):
    mutated = copy.deepcopy(actual)
    mutate(mutated)
    try:
        compare(expected, mutated)
    except AssertionError as error:
        assert str(error).startswith(prefix), f"Expected prefix {prefix!r}, got: {error}"
    else:
        raise AssertionError(f"Comparator accepted corrupted state for {prefix!r}")


def main():
    os.environ["TZ"] = "Europe/Vienna"
    time.tzset()
    with tempfile.TemporaryDirectory(prefix="anki-roundtrip-", dir=".") as temp:
        directory = Path(temp).resolve()
        cards, reviews = make_source(directory)
        subprocess.run(
            [
                "npm",
                "exec",
                "--",
                "vitest",
                "run",
                "--config",
                "scripts/anki-roundtrip.config.ts",
            ],
            env=dict(os.environ, ANKI_ROUNDTRIP_DIR=str(directory), TZ="Europe/Vienna"),
            check=True,
        )
        local_cards, local_reviews = json.loads((directory / "local.json").read_text())
        col = Collection(str(directory / "returned.anki2"))
        col.import_anki_package(
            ImportAnkiPackageRequest(
                package_path=str(directory / "returned.apkg"),
                options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True),
            )
        )
        actual = snapshot(col)
        col.close()

        cards.update(local_cards)
        reviews.update(local_reviews)
        expected = (cards, reviews)
        compare(expected, actual)

        # Adversarial self-review: confirm lossy conversions fail comparison.
        assert_mutation_rejected(
            expected,
            actual,
            "autumn-dst.due:",
            lambda a: a[0]["autumn-dst"].__setitem__("due", "2024-11-02"),
        )
        assert_mutation_rejected(
            expected,
            actual,
            "multiday revlog row 2:",
            lambda a: a[1]["multiday"][2].__setitem__(2, a[1]["multiday"][2][2] + 1),
        )
        assert_mutation_rejected(
            expected,
            actual,
            "review.s:",
            lambda a: a[0]["review"].__setitem__("s", a[0]["review"]["s"] + 0.01),
        )
        assert_mutation_rejected(
            expected,
            actual,
            "flagged.flags:",
            lambda a: a[0]["flagged"].__setitem__("flags", a[0]["flagged"]["flags"] ^ 1),
        )
        assert_mutation_rejected(
            expected,
            actual,
            "suspended.queue:",
            lambda a: a[0]["suspended"].__setitem__("queue", 2),
        )

        print(
            f"Anki round trip verified {len(cards)} cards and "
            f"{sum(map(len, reviews.values()))} revlog rows. "
            "Adversarial mutations (due, revlog ivl, FSRS s, flag, queue) rejected."
        )


if __name__ == "__main__":
    main()
