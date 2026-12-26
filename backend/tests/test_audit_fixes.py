"""Regressions from the repo audit. Probes use invented tokens seeded here, and no test
lets a model decide whether the guard under test runs."""
from __future__ import annotations

from types import SimpleNamespace

import pytest

from tests.conftest import bearer, create_memory, fake_vector, make_user_token, seed_chat_and_message


def candidate(content, **over):
    return SimpleNamespace(**{
        "content": content, "evidence": content, "source_type": "stated", "status": "completed",
        "sensitivity": "low", "confidence": 0.95, "block": "work", "premises": [],
        "abstracted": None, **over,
    })


def link(db, parent, child, relation="derived_from"):
    db.execute(
        "insert into memory_edges (from_item_id, to_item_id, relation, state, origin)"
        " values (%s, %s, %s::edge_relation, 'confirmed', 'extraction')",
        (parent["id"], child["id"], relation),
    )


def row(db, item):
    return db.execute("select * from memory_items where id = %s", (item["id"],)).fetchone()


def test_chat_deleted_during_extraction_gets_no_memories(client, db, llm_calls, monkeypatch):
    from app.services import llm
    chat = client.post("/chats", json={"title": "t"}).json()

    def extract(turn, blocks):
        assert client.delete(f"/chats/{chat['id']}").status_code == 200
        return [candidate("zorvanex launch is done")]

    monkeypatch.setattr(llm, "extract_candidates", extract)
    r = client.post(f"/chats/{chat['id']}/message", json={"content": "zorvanex launch is done"})
    assert r.status_code == 200, r.text
    assert db.execute("select count(*) as n from memory_items").fetchone()["n"] == 0
    status = db.execute(
        "select extraction_status from messages where id = %s", (r.json()["user_message"]["id"],)
    ).fetchone()["extraction_status"]
    assert status == "skipped"


def test_keep_to_session_is_enforced_by_the_server(client, db, llm_calls):
    llm_calls.extract_result[:] = [candidate("zorvanex launch is done")]
    chat = client.post("/chats", json={"title": "a"}).json()
    r = client.post(f"/chats/{chat['id']}/message",
                    json={"content": "note this", "keep_to_session": True})
    assert r.status_code == 200, r.text
    item = db.execute("select scope, session_chat_id from memory_items").fetchone()
    assert item["scope"] == "session" and str(item["session_chat_id"]) == chat["id"]

    llm_calls.extract_result[:] = []
    other = client.post("/chats", json={"title": "b"}).json()
    client.post(f"/chats/{other['id']}/message", json={"content": "zorvanex launch is done"})
    assert llm_calls.chats[-1][1] == []


def _answered_turn(client, text):
    chat = client.post("/chats", json={"title": "t"}).json()
    turn = client.post(f"/chats/{chat['id']}/message", json={"content": text}).json()
    return chat, turn["assistant_message"]


def test_regenerating_a_guest_reply_keeps_the_guest_cap(client, llm_calls):
    _, msg = seed_chat_and_message(client)
    create_memory(client, msg, content="zorvanex dosage", sensitivity="high")
    chat, reply = _answered_turn(client, "zorvanex dosage")

    def prompt(guest):
        r = client.post(f"/chats/{chat['id']}/regenerate",
                        json={"message_id": reply["id"], "guest": guest})
        assert r.status_code == 200, r.text
        return [m["content"] for m in llm_calls.chats[-1][1]]

    assert prompt(False) == ["zorvanex dosage"]  # the probe is reachable without the cap
    assert prompt(True) == []


@pytest.mark.parametrize("how", ["revoke", "reject"])
def test_dropping_a_memory_unsettles_what_was_inferred_only_from_it(client, db, llm_calls, how):
    _, msg = seed_chat_and_message(client)
    root = create_memory(client, msg, content="zorvanex premise")
    other = create_memory(client, msg, content="quillobar premise")
    only = create_memory(client, msg, content="zorvanex inference")
    both = create_memory(client, msg, content="quillobar inference")
    link(db, root, only)
    link(db, root, both)
    link(db, other, both)
    chat, reply = _answered_turn(client, "zorvanex inference")
    assert [m["content"] for m in llm_calls.chats[-1][1]] == ["zorvanex inference"]

    if how == "revoke":
        r = client.post(f"/chats/{chat['id']}/regenerate",
                        json={"message_id": reply["id"], "revoke_item_ids": [root["id"]]})
    else:
        r = client.post(f"/memory/items/{root['id']}/reject")
        client.post(f"/chats/{chat['id']}/message", json={"content": "zorvanex inference"})
    assert r.status_code == 200, r.text
    assert llm_calls.chats[-1][1] == []

    assert row(db, only)["review_state"] == "pending" and row(db, only)["deleted_at"] is None
    assert row(db, both)["review_state"] == "accepted"


def test_deleting_a_chat_unsettles_what_was_inferred_only_from_its_memories(client, db):
    chat, msg = seed_chat_and_message(client)
    roots = [create_memory(client, msg, content=f"zorvanex premise {n}", scope="session",
                           session_chat_id=chat["id"]) for n in (1, 2)]
    elsewhere = create_memory(client, msg, content="quillobar premise")
    only = create_memory(client, msg, content="zorvanex inference")
    both = create_memory(client, msg, content="quillobar inference")
    for r in roots:
        link(db, r, only)
    link(db, roots[0], both)
    link(db, elsewhere, both)

    assert client.delete(f"/chats/{chat['id']}").status_code == 200

    assert all(row(db, r)["deleted_at"] for r in roots)
    assert row(db, only)["review_state"] == "pending" and row(db, only)["deleted_at"] is None
    assert row(db, both)["review_state"] == "accepted"


def test_revoking_someone_elses_memory_changes_nothing(client, db, llm_calls, auth_on):
    alice, bob = bearer(make_user_token()[0]), bearer(make_user_token()[0])
    _, msg = seed_chat_and_message(client, alice)
    root = create_memory(client, msg, alice, content="zorvanex premise")
    child = create_memory(client, msg, alice, content="zorvanex inference")
    link(db, root, child)

    chat = client.post("/chats", json={"title": "t"}, headers=bob).json()
    turn = client.post(f"/chats/{chat['id']}/message", json={"content": "hi"}, headers=bob).json()
    r = client.post(f"/chats/{chat['id']}/regenerate", headers=bob,
                    json={"message_id": turn["assistant_message"]["id"], "revoke_item_ids": [root["id"]]})
    assert r.status_code == 200 and r.json()["revoked"] == []
    assert row(db, root)["deleted_at"] is None and row(db, child)["review_state"] == "accepted"


def test_private_memories_do_not_crowd_out_allowed_ones(client, db, llm_calls):
    _, msg = seed_chat_and_message(client)
    for _ in range(16):
        create_memory(client, msg, content="zorvanex plan", block_name="health")
    allowed = create_memory(client, msg, content="zorvanex plan", block_name="work")
    db.execute("update blocks set private = true where name = 'health'")
    # A touch farther than the private ones, so they really do rank ahead of it.
    vec = fake_vector("zorvanex plan")
    vec[0] += 0.2
    db.execute("update memory_items set embedding = %s where id = %s", (str(vec), allowed["id"]))
    _answered_turn(client, "zorvanex plan")
    assert [str(m["id"]) for m in llm_calls.chats[-1][1]] == [allowed["id"]]


@pytest.mark.parametrize("how", ["delete", "reject", "revoke", "chat"])
def test_every_way_of_deleting_a_memory_drops_its_embedding(client, db, llm_calls, how):
    chat, msg = seed_chat_and_message(client)
    scope = {"scope": "session", "session_chat_id": chat["id"]} if how == "chat" else {}
    item = create_memory(client, msg, content="zorvanex plan", **scope)
    assert row(db, item)["embedding"] is not None
    if how == "delete":
        r = client.delete(f"/memory/items/{item['id']}")
    elif how == "reject":
        r = client.post(f"/memory/items/{item['id']}/reject")
    elif how == "chat":
        r = client.delete(f"/chats/{chat['id']}")
    else:
        c, reply = _answered_turn(client, "hi")
        r = client.post(f"/chats/{c['id']}/regenerate",
                        json={"message_id": reply["id"], "revoke_item_ids": [item["id"]]})
    assert r.status_code == 200, r.text
    after = row(db, item)
    assert after["deleted_at"] is not None and after["embedding"] is None


def test_the_memory_list_can_be_paged_to_the_end(client, db):
    _, msg = seed_chat_and_message(client)
    made = {create_memory(client, msg, content=f"zorvanex {i}")["id"] for i in range(5)}
    db.execute("update memory_items set created_at = now()")  # one turn, one timestamp
    seen = [i["id"] for o in (0, 2, 4)
            for i in client.get("/memory/items", params={"limit": 2, "offset": o}).json()]
    assert len(seen) == 5 and set(seen) == made


def test_export_covers_flow_rules_attributions_and_wording(client, db, llm_calls, auth_on):
    alice, bob = bearer(make_user_token()[0]), bearer(make_user_token()[0])
    for who, text in ((alice, "zorvanex plan"), (bob, "quillobar plan")):
        chat, msg = seed_chat_and_message(client, who)
        create_memory(client, msg, who, content=text)
        client.post(f"/chats/{chat['id']}/message", json={"content": text}, headers=who)
    out = client.get("/me/export", headers=alice).json()
    assert all(isinstance(b["denied_destinations"], list) for b in out["blocks"])
    assert out["memory_items"][0]["content_origin"] and "abstracted" in out["memory_items"][0]
    assert [a["memory_item_id"] for a in out["attributions"]] == [out["memory_items"][0]["id"]]
    assert "quillobar" not in str(out)
