"""Compare CPU output, Chat UI snapshots, the MongoDB turn log and three GTK processes."""
import hashlib
import json
from check_replay import get, matches, prompt, request, root

note = (root / "note.txt").read_bytes()
digest = hashlib.sha256(note).hexdigest()
expected = b'<document name="note.txt" type="text/plain">\n' + note + b'\n</document>\n\n' + prompt.encode()
assert (root / "model-input.txt").read_bytes() == expected, "Wrong model input or attachment"
answer = (root / "answer.txt").read_text().strip()
assert answer, "No generated model text"


items = get("?p=0")["conversations"]
assert len(items) == 1, "Expected exactly one conversation"
chat_id = items[0]["_id"]
chat = get("/" + chat_id)
assert chat["model"] == "HuggingFaceTB/SmolLM2-135M-Instruct"
messages = [m for m in chat["messages"] if m["from"] != "system"]
turns = [(m["from"], m["content"].strip()) for m in messages]
assert turns == [("user", prompt), ("assistant", answer)], "Chat UI did not persist the model output"
assistant = messages[1]
assert chat["turnState"]["status"] == "done" and chat["turnState"]["messageId"] == assistant["id"]
assert not assistant.get("interrupted"), "Window close interrupted the generation"
assert len((root / "cpu-requests.txt").read_text().splitlines()) == 1, "Repeated CPU request"
journal = json.loads((root / "cpu-journal.txt").read_text())
[run] = journal["runs"]
events = journal["events"]
assert run["status"] == "completed" and run["seq"] == assistant["materializedSeq"] == len(events)
assert all(row["generationId"] == assistant["generationId"] and row["messageId"] == assistant["id"]
           for row in [run, *events]), "Different producer or message after resume"
assert [row["seq"] for row in events] == list(range(1, len(events) + 1)), "Turn log gaps or duplicates"


def accumulated(cursor):
    updates = (row["event"] for row in events[:cursor])
    return "".join(e["token"] for e in updates if e["type"] == "stream").strip()


cursor, previous = 0, ""
for number in [1, 2]:
    point = json.loads((root / f"cpu-turn-{number}.txt").read_text())
    assert (point["chat"], point["message"], point["run"]) == (chat_id, assistant["id"], assistant["generationId"])
    assert cursor < point["seq"] < run["seq"]
    cursor = point["seq"]
    prefix = (root / f"cpu-prefix-{number}.txt").read_text().strip()
    assert accumulated(cursor) == prefix, "MongoDB cursor did not match streamed text"
    assert prefix.startswith(previous) and len(previous) < len(prefix) < len(answer) and answer.startswith(prefix)
    previous = prefix
assert accumulated(run["seq"]) == answer, "Streamed text did not match the independent token decode"
for stage in ["initial", "reattached", "advanced"]:
    assert matches((root / f"{stage}.txt").read_text(), stage), "Wrong GTK prefix at " + stage
print("PASS one running CPU turn resumed in another GTK process, verified against two cursors and MongoDB")

assert messages[0]["files"] == [
    {"type": "hash", "name": "note.txt", "mime": "text/plain", "value": digest}
], "Wrong attachment metadata in Chat UI history"
with request(f"/conversation/{chat_id}/output/{digest}") as reply:
    assert reply.headers.get("Content-Type") == "text/plain", "Wrong stored MIME type"
    assert reply.read() == note, "Downloaded attachment differs from the selected file"
downloads = root / "downloads"
assert (downloads / "note.txt").read_bytes() == note
trace = json.loads((downloads / "trace.json").read_bytes())
assert trace["format"] == "chat-ui-conversation-trace" and trace["version"] == 1
saved = trace["conversation"]
assert saved["id"] == chat_id and saved["model"] == chat["model"]
trace_turns = [m for m in saved["messages"] if m["from"] != "system"]
assert [(m["from"], m["content"].strip()) for m in trace_turns] == turns
assert trace_turns[0]["files"] == messages[0]["files"]
for downloaded in downloads.iterdir():
    assert downloaded.is_file() and (downloaded.stat().st_mode & 0o777) == 0o600
print("PASS native JSON trace and exact saved attachment from the upstream server")

partial = False
for sample in (root / "frames").glob("*.txt"):
    content = sample.read_text().partition("\nAssistant\n")[2].strip()
    if content and len(content) < len(answer) and answer.startswith(content):
        partial = True
        break
assert partial, "No partial reply copied from GTK during inference"
for launch in ["generated", "restarted"]:
    text = (root / (launch + ".txt")).read_text().strip()
    question, separator, response = text.partition("\n\nAssistant\n")
    assert separator and question == f"You\n{prompt}\nAttachment · note.txt" and response.strip() == answer, launch
print("PASS upstream Chat UI, UTF-8 attachment in model input and GridFS, incremental model output and GTK restart")
