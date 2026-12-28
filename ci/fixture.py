"""Exercise the pinned Chat UI wire contracts over real HTTP with synthetic data."""
import accounts
import base64
import hashlib
import io
import json
import mcp_fixture
from preview import PreviewSession
from questions import QuestionSession
import re
import sys
import threading
import time
import uuid
import zipfile
from copy import deepcopy
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

tmp = Path(sys.argv[1])
ids = [letter * 24 for letter in 'abcde']
models = ["local/base", "local/second"]
stopped = threading.Event()
stream_id = None
nonce = uuid.uuid4().hex[:8]
guest = 'guest=' + nonce
prompt = 'Answer in haiku'
prefix = "/fixture"
chats = {}
session_opened = False
settling = 0


def defaults():
    # Saving a prompt must not reset unrelated preferences or override keys
    # just because their model no longer appears in the catalog.
    archived = 'local/archived'
    return dict(activeModel=models[0], streamingMode='smooth', directPaste=True,
                hapticsEnabled=False, shareConversationsWithModelAuthors=False,
                customPrompts={archived: 'Keep this one'}, customPromptsEnabled={archived: False},
                hidePromptExamples={archived: True}, multimodalOverrides={archived: True},
                toolsOverrides={models[0]: False, models[1]: True},
                artifactsOverrides={archived: True}, providerOverrides={archived: 'cpu'},
                reasoningOverrides={archived: True}, reasoningEffortOverrides={archived: 'medium'})


download_accounts = {role: role + '=' + nonce for role in ['member', 'admin']}
history_account = 'history=' + nonce
search_account = 'search=' + nonce
preview_account = 'preview=' + nonce
preview_session = None
questions_account = 'questions=' + nonce
questions_session = None
models_account = 'models=' + nonce
replay_account = 'replay=' + nonce
share_accounts = {role: 'share_' + role + '=' + nonce for role in ['owner', 'reader']}
profiles = {cookie: defaults() for cookie in [guest, history_account, search_account, models_account, replay_account,
                                             *download_accounts.values(), *share_accounts.values()]}
settings_writes = 0


def chat(key, name, model, registry=None):
    root = str(uuid.uuid4())
    item = dict(id=key, title=name, model=model, rootMessageId=root, messages=[
        dict(id=root, content="", **{"from":"system"}, children=[], ancestors=[])
    ])
    if registry is None:
        registry = chats
    registry[key] = item
    return item


def add(item, parent, role, text):
    key = str(uuid.uuid4())
    base = next(m for m in item["messages"] if m["id"] == parent)
    base["children"].append(key)
    item["messages"].append(dict(id=key, content=text, **{"from":role},
                                  children=[], ancestors=base["ancestors"] + [parent]))
    if role == 'assistant':
        item["messages"][-1]["updates"] = [{"type": "turnState", "state": "done"}]
    return key


one = chat(ids[0], "Field notes", models[0])
question = add(one, one['rootMessageId'], 'user', 'Choose a route')
left = add(one, question, 'assistant', 'Forest path')
turn = add(one, left, 'user', 'Destination?')
add(one, turn, 'assistant', 'Observatory')
right = add(one, question, 'assistant', 'Coastal path')
two = chat(ids[1], 'Older notes', models[0])
add(two, two['rootMessageId'], 'user', 'Yesterday at the lighthouse')

# Two isolated sessions. Sharing copies the entire tree. The selected leaf
# travels in the public link only, never in either POST or the saved history.
share_histories = {cookie: {} for cookie in share_accounts.values()}
# The owner's older conversation is published once with a lost acknowledgement.
uncertain_source = chat('0' * 24, 'Signal notes', models[0], share_histories[share_accounts['owner']])
uncertain_source.update(shared=False, updatedAt='2026-01-15T12:00:00.000Z')
signal_question = add(uncertain_source, uncertain_source['rootMessageId'], 'user', 'Where is the signal?')
add(uncertain_source, signal_question, 'assistant', 'Beacon ' + nonce)
uncertain_id = 'X' + nonce[:6]
share_source = chat('3' * 24, 'Atlas notes', models[0], share_histories[share_accounts['owner']])
share_source.update(shared=False, preprompt='Answer briefly.', updatedAt='2026-02-01T12:00:00.000Z')
share_question = add(share_source, share_source['rootMessageId'], 'user', 'Choose a trail')
share_left = add(share_source, share_question, 'assistant', 'Forest ' + nonce)
share_right = add(share_source, share_question, 'assistant', 'Coast ' + nonce)
share_memo = chat('4' * 24, 'Private journal', models[0], share_histories[share_accounts['reader']])
share_memo.update(shared=False, updatedAt='2026-01-01T12:00:00.000Z')
add(share_memo, share_memo['rootMessageId'], 'user', 'Reader memo ' + nonce)
share_id = nonce[:7]
imported_id = '5' * 24
public_snapshots = {}
(tmp / 'share-leaf').write_text(share_left)


def share_call(action):
    with (tmp / 'sharing-calls').open('a') as stream:
        print(action, file=stream)


# The two download sessions use their own copy. The ordinary branch, tool and
# settings fixtures above keep their original messages and profile unchanged.
route = ('Coastal path · Казань 🐝\n' + nonce + '\n').encode()
route_hash = hashlib.sha256(route).hexdigest()
saved_chat = dict(one, messages=[dict(m) for m in one['messages']], preprompt='',
                  createdAt='2026-01-01T12:00:00.000Z', updatedAt='2026-01-01T12:01:00.000Z')
saved_chat['messages'][1]['files'] = [
    dict(type='hash', name='route.txt', mime='text/plain', value=route_hash)
]
trace = dict(format='chat-ui-conversation-trace', version=1, exportedAt='2026-01-02T03:04:05.000Z',
             conversation=saved_chat, services=[], artefacts=[], agentRuns=[], agentCalls=[],
             sources=[], files=[], toolImages=[])

# A disposable history with two distinct conversations named "Expedition".
# The last row of page one also occurs on page two, as can happen when a
# conversation moves in the upstream updatedAt order during pagination.
history = {}
for index in range(9):
    key = f'{1000 + index:024x}'
    title = 'Expedition' if index in (0, 6) else 'Journal ' + str(index)
    root = str(uuid.uuid4())
    record = dict(id=key, title=title, model=models[0], rootMessageId=root,
                  updatedAt=f"2026-02-{21 - index:02d}T13:30:00.000Z",
                  messages=[dict(id=root, content="", **{"from": "system"}, children=[], ancestors=[])])
    add(record, root, 'user', 'Expedition entry ' + str(index) + ' ' + nonce)
    history[key] = record
history_ids = list(history)


# The v2 index has titles, not messages. Use short overlapping pages like
# the history fixture and keep the only branched conversation on page two.
search_chats = {}
for index in range(9):
    title = {0: 'Starting point', 7: 'Viewpoints', 8: 'Amber reference'}.get(index, f'Worksheet {index}')
    row = chat(f'{2000 + index:024x}', title, models[0], search_chats)
    row.update(shared=False, updatedAt=f'2026-03-{21 - index:02d}T12:00:00.000Z')
    parent = row['rootMessageId']
    if index == 0:
        add(row, parent, 'user', 'Notebook ' + nonce)
    elif index < 7:
        sample = 'Amber sample 1, pure amber' if index == 1 else f'Amber sample {index}'
        sent = add(row, parent, 'user', sample if index % 2 else 'Which pigment?')
        padding = 'Quiet ' * 2500 if index == 2 else ''
        add(row, sent, 'assistant', 'Dry overnight' if index % 2 else padding + f'Amber sample {index}')
    elif index == 7:
        sent = add(row, parent, 'user', 'Pick a viewpoint.')
        hidden = add(row, sent, 'assistant', 'Amber orchard ' + nonce)
        next_turn = add(row, hidden, 'user', 'Where exactly?')
        add(row, next_turn, 'assistant', 'River bend ' + nonce)
        add(row, sent, 'assistant', 'Main ridge ' + nonce)
    else:
        # None of these three mentions belong to user/assistant content.
        row['messages'][0]['content'] = 'Amber instructions'
        add(row, parent, 'user', 'See the attached file')
        row['messages'][-1]['files'] = [dict(type='hash', name='Amber.txt', mime='text/plain', value='a' * 64)]
search_ids = list(search_chats)


# A separate disposable profile exercises the catalog without adding any
# models, settings or history to the original generation fixture.
retired = 'lab/retired'
ocean = 'studio/ocean'
hill = 'team/hill'
model_chats = {}
archive_chat = chat('6' * 24, 'Archive model', retired, model_chats)
old_question = add(archive_chat, archive_chat['rootMessageId'], 'user', 'Which model answered?')
add(archive_chat, old_question, 'assistant', 'Archive answer ' + nonce)
catalog = [dict(id=key, name=key, displayName=label, unlisted=False, isRouter=False,
                supportsTools=key in (models[0], ocean), supportsReasoning=key == hill,
                supportsArtifacts=key == ocean, multimodal=key == ocean)
           for key, label in [(models[0], 'Local Base'), (models[1], 'Local Second'),
                              ('lab/river', 'River Reader'), ('lab/forest', 'Forest Chat'),
                              (ocean, 'Ocean Writer'), (hill, 'Hill Coder')]]


# Turns started by a different client. The first snapshot advances once
# before restart, then stays behind the live cursor through a disconnect.
replays = {}
resume_chat = chat('8' * 24, 'Replay session', models[0], replays)
stop_chat = chat('9' * 24, 'Remote session', models[0], replays)
replay_paths = {prefix + '/conversation/' + key: item for key, item in replays.items()}


def snapshot(item, seq, text, done=False, interrupted=False):
    message = item['messages'][-1]
    state = 'done' if done else 'running'
    now = int(time.time() * 1000)
    item['turnState'] = dict(messageId=message['id'], status=state, serverNow=now)
    message.update(materializedSeq=seq, content=text, interrupted=interrupted,
                   updates=[dict(type='turnState', state=state, serverNow=now)])


for item in replays.values():
    parent = item['rootMessageId']
    if item is resume_chat:
        sent = add(item, parent, 'user', 'First question')
        parent = add(item, sent, 'assistant', 'Previous answer')
    sent = add(item, parent, 'user', 'Map a course' if item is resume_chat else 'Pause the music')
    add(item, sent, 'assistant', '')
    item['messages'][-1]['generationId'] = str(uuid.uuid4())
    snapshot(item, 4 if item is resume_chat else 2, ('Route ' if item is resume_chat else 'Music ') + nonce)


def replay_call(action):
    with (tmp / 'replay-calls').open('a') as stream:
        print(action, file=stream)


def replay_wait(marker):
    deadline = time.monotonic() + 15
    while not (tmp / marker).exists():
        if time.monotonic() > deadline:
            raise TimeoutError('GTK did not acknowledge ' + marker)
        time.sleep(.05)


def model_attempt(kind, value):
    with (tmp / ('model-' + kind)).open('a') as stream:
        print(value, file=stream)


def archive():
    output = io.BytesIO()
    filename = f'file-{ids[0]}-{route_hash[:8]}.txt'
    # The pinned account route exports a legacy message shape and a separate
    # list of assistants, with the original file bytes in their own member.
    messages = [dict({k: v for k, v in m.items() if k != 'updates'}, files=[filename])
                for m in saved_chat['messages']]
    conversation = dict(saved_chat, messages=messages)
    conversation['_id'] = conversation.pop('id')
    with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED) as data:
        data.writestr(filename, route)
        data.writestr('conversations.json', json.dumps([conversation], indent=2))
        data.writestr('assistants.json', '[]')
    return output.getvalue()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if ((tmp / 'start-account').exists() or
                getattr(self, 'headers', {}).get('Cookie') in (preview_account, questions_account)):
            return
        print(self.command, self.path, fmt % args)

    def reply(self, obj, status=200, init=None):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        if init:
            self.send_header('Set-Cookie', init + '; Path=/; HttpOnly')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def download(self, label, filename, mime, data):
        assert self.headers.get('Accept-Encoding') == 'identity'
        assert self.headers.get('Range') is None
        (tmp / ('expected-' + label)).write_bytes(data)
        print('PASS download', label, len(data))
        self.send_response(200)
        self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
        self.send_header('Content-Type', mime)
        if label != 'archive':
            self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def search_get(self, listing, issue):
        if self.path in (listing + '?p=0', listing + '?p=1'):
            first = self.path.endswith('0')
            group = search_ids[:5] if first else search_ids[4:]
            rows = [dict(_id=key, id=key, model=models[0], modelId=models[0],
                         title=search_chats[key]['title'], updatedAt=search_chats[key]['updatedAt'])
                    for key in group]
            tags = {f'conversations.{i}.updatedAt': ['Date'] for i in range(len(rows))}
            print('PASS search index page', self.path[-1])
            return self.reply(dict(json=dict(conversations=rows, hasMore=first), meta=dict(values=tags, v=1)),
                              init=search_account if issue else None)
        key = self.path.rsplit('/', 1)[-1]
        if self.path != listing + '/' + key or key not in search_chats:
            (tmp / 'search-unexpected').touch()
            return self.reply({}, 400)
        index = search_ids.index(key)
        with (tmp / 'search-reads').open('a') as stream:
            print(index, file=stream)
        if index == 1 and (tmp / 'search-hold').exists():
            (tmp / 'search-hold').unlink()
            self.connection.settimeout(15)
            (tmp / 'search-waiting').touch()
            try:
                assert not self.connection.recv(1)
            except ConnectionResetError:
                pass
            (tmp / 'search-cancelled').touch()
            print('PASS search cancelled outstanding GET')
            return
        if index == 2 and (tmp / 'search-reject').exists():
            (tmp / 'search-reject').unlink()
            print('PASS search interrupted after first match')
            return self.reply({}, 503)
        item = search_chats[key]
        if index == 7 and (tmp / 'search-changed').exists():
            # The chat still matches on a sibling, but the selected message
            # no longer matches. Opening a different reply is not a fallback.
            (tmp / 'search-changed').unlink()
            item = deepcopy(item)
            next(m for m in item['messages'] if m['id'] == hidden)['content'] = 'New location'
            item['messages'][-1]['content'] = 'Amber ridge ' + nonce
            print('PASS search result changed before open')
        return self.reply(dict(json=item))

    def sharing_get(self, cookie, issue):
        listing = prefix + '/api/v2/conversations'
        records = share_histories[cookie]
        if self.path == listing + '?p=0':
            rows = [dict(id=r['id'], _id=r['id'], title=r['title'], model=r['model'], updatedAt=r['updatedAt'])
                    for r in reversed(list(records.values()))]
            if issue and imported_id in records:
                assert cookie == share_accounts['reader']
                assert [row['id'] for row in rows] == [imported_id, share_memo['id']]
                assert records[imported_id]['messages'] == public_snapshots[share_id]['messages']
                print('PASS restored imported history')
            return self.reply(dict(json=dict(conversations=rows, hasMore=False)), init=cookie if issue else None)
        key = self.path.rsplit('/', 1)[-1]
        if self.path != listing + '/' + key:
            return self.reply({}, 404)
        if key in public_snapshots:
            if cookie == share_accounts['reader']:
                print('PASS opened public snapshot')
            return self.reply(dict(json=public_snapshots[key]))
        if key not in records:
            return self.reply({}, 404)
        item = records[key]
        if item is share_source:
            # Only the owned GET generates this fresh server clock sample.
            state = dict(messageId=share_right, status='done', serverNow=int(time.time() * 1000))
            item = dict(item, turnState=state)
        return self.reply(dict(json=item))

    def sharing_post(self, cookie):
        if self.headers.get('Origin') != origin or self.headers.get('Authorization'):
            return self.reply({}, 403)
        assert self.headers.get_content_type() == 'application/json'
        length = int(self.headers.get('Content-Length', 0))
        if self.path == prefix + '/conversation/' + uncertain_source['id'] + '/share':
            assert cookie == share_accounts['owner']
            assert not length and not self.headers.get('Transfer-Encoding')
            share_call('publish uncertain')
            if uncertain_id in public_snapshots:
                return self.reply(dict(shareId=uncertain_id))
            # The pinned route inserts the public document before copying
            # files. A later server failure does not roll that insert back.
            public_snapshots[uncertain_id] = dict(deepcopy(uncertain_source), id=uncertain_id, shared=True)
            print('PASS public snapshot committed before HTTP 500')
            return self.reply({}, 500)
        if self.path == prefix + '/conversation/' + share_source['id'] + '/share':
            assert cookie == share_accounts['owner']
            assert not length and not self.headers.get('Transfer-Encoding')
            share_call('publish')
            if share_id not in public_snapshots:
                public_snapshots[share_id] = dict(deepcopy(share_source), id=share_id, shared=True)
                assert public_snapshots[share_id]['messages'][1]['children'] == [share_left, share_right]
                print('PASS shared both branches')
            return self.reply(dict(shareId=share_id))
        assert self.path == prefix + '/api/v2/conversations/import-share'
        assert cookie == share_accounts['reader']
        assert json.loads(self.rfile.read(length)) == dict(shareId=share_id)
        assert share_id in public_snapshots
        records = share_histories[cookie]
        denied = tmp / 'share-denied'
        if not denied.exists():
            assert list(records) == [share_memo['id']]
            denied.touch()
            share_call('import denied')
            print('PASS import denied')
            return self.reply({}, 403)
        if imported_id in records:
            share_call('reuse')
        else:
            share_call('import')
            records[imported_id] = dict(deepcopy(public_snapshots[share_id]), id=imported_id, shared=False,
                                        updatedAt='2026-02-03T12:00:00.000Z')
            assert records[imported_id]['messages'][1]['children'] == [share_left, share_right]
            print('PASS imported both branches')
        return self.reply(dict(json=dict(conversationId=imported_id)))

    def replay(self, item, query):
        # Match conversation/[id]/stream at d5bc26d. The cursor is scoped to
        # the assistant message. An ordinary EOF is not a terminal end event.
        message = item['messages'][-1]
        cursor = int(query.get('fromSeq', ['-1'])[0])
        replay_call('GET ' + item['title'] + ' ' + str(cursor))
        assert query == dict(messageId=[message['id']], fromSeq=[str(cursor)])
        assert self.headers.get('Accept') == 'text/event-stream'
        assert item['turnState']['status'] == 'running'
        if item is stop_chat and not (tmp / 'replay-authorized').exists():
            return self.reply({}, 403)
        self.protocol_version = 'HTTP/1.1'
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Cache-Control', 'no-cache, no-transform')
        self.send_header('Transfer-Encoding', 'chunked')
        self.send_header('Connection', 'close')
        self.end_headers()

        def chunk(data):
            self.wfile.write(f'{len(data):x}\r\n'.encode() + data + b'\r\n')
            self.wfile.flush()

        def update(seq, **event):
            payload = json.dumps(event, ensure_ascii=False)
            data = f'id: {seq}\nevent: update\ndata: {payload}\n\n'.encode()
            if '🐝' in payload:
                split = data.index('🐝'.encode()) + 2
                chunk(data[:split])
                time.sleep(.06)
                data = data[split:]
            chunk(data)

        def finish(seq, answer):
            snapshot(item, seq + 1, answer, done=True)
            update(seq, type='finalAnswer', text=answer, interrupted=False)
            update(seq + 1, **message['updates'][-1])
            chunk(b'event: end\ndata: {"status":"completed"}\n\n')
            chunk(b'')

        def disconnect(marker):
            self.connection.settimeout(15)
            try:
                assert not self.connection.recv(1)
            except ConnectionResetError:
                pass
            (tmp / marker).touch()

        caught_up = b'event: caughtUp\ndata:\n\nevent: heartbeat\ndata: {}\n\n'
        if item is stop_chat:
            if message['content'] == 'Pier':
                assert cursor == 1
                update(2, type='stream', token=' recovered')
                chunk(caught_up)
                replay_wait('replay-post-finish')
                return finish(3, 'Pier recovered ' + nonce)
            assert cursor == 2
            chunk(caught_up)
            update(3, type='stream', token=' playing')
            return disconnect('replay-stopped')
        if cursor == 4:
            assert message['materializedSeq'] == 4
            snapshot(item, 5, message['content'] + ' coastline')
            update(5, type='stream', token=' coastline')
            chunk(caught_up)
            return disconnect('replay-detached')
        assert message['materializedSeq'] == 5
        if cursor == 5:
            update(6, type='stream', token=' · 🐝')
            chunk(caught_up)
            replay_wait('replay-drop')
            return chunk(b'')
        assert cursor == 6 and (tmp / 'replay-drop').exists()
        chunk(caught_up)
        update(7, type='stream', token=' onward')
        replay_wait('replay-finish')
        finish(8, message['content'] + ' · 🐝 onward · saved')

    def do_GET(self):
        global session_opened, settling, preview_session, questions_session
        if (tmp / 'start-account').exists():
            return accounts.serve(self, tmp, prefix, origin, nonce, defaults())
        path = self.path
        cookie = self.headers.get('Cookie')
        listing = prefix + '/api/v2/conversations'
        start_search = tmp / 'start-search'
        if path == prefix + '/api/v2/feature-flags':
            return self.reply(dict(json=dict(loginEnabled=False, isAdmin=cookie == download_accounts['admin'],
                                             enableAssistants=False, transcriptionEnabled=False,
                                             taskModelId=None, mlAssistantModels=[], slackMcpSync=None,
                                             traceDatasetPush=False)))
        start_questions = tmp / 'start-questions'
        if not cookie and path == listing + '?p=0' and start_questions.exists():
            start_questions.unlink()
            if questions_session is None:
                questions_session = QuestionSession(tmp, prefix, origin, nonce, defaults())
            return questions_session.serve(self, questions_account, issue=True)
        if questions_session and (cookie == questions_account or questions_session.owns(path)):
            return questions_session.serve(self, questions_account)
        start_preview = tmp / 'start-preview'
        if not cookie and path == listing + '?p=0' and start_preview.exists():
            start_preview.unlink()
            preview_session = PreviewSession(tmp, prefix, nonce, defaults())
            return preview_session.get(self, preview_account)
        if cookie == preview_account and preview_session is not None:
            return preview_session.get(self)
        if not cookie and path == listing + '?p=0' and start_search.exists():
            start_search.unlink()
            return self.search_get(listing, True)
        if cookie == search_account and path.startswith(listing):
            return self.search_get(listing, False)
        if not cookie and path == listing + '?p=0':
            for role, account in share_accounts.items():
                marker = tmp / ('start-share-' + role)
                if marker.exists():
                    marker.unlink()
                    return self.sharing_get(account, True)
        if cookie in share_histories and path.startswith(listing):
            return self.sharing_get(cookie, False)
        start_replay = tmp / 'start-replay'
        issue_replay = not cookie and path == listing + '?p=0' and start_replay.exists()
        if issue_replay:
            start_replay.unlink()
            cookie = replay_account
        if cookie == replay_account:
            if path == listing + '?p=0':
                rows = [dict(id=r['id'], _id=r['id'], title=r['title'], model=r['model']) for r in replays.values()]
                return self.reply(dict(json=dict(conversations=rows, hasMore=False)),
                                  init=cookie if issue_replay else None)
            if path.startswith(listing):
                key = path.split('/')[-1]
                if path != listing + '/' + key or key not in replays:
                    return self.reply({}, 404)
                item = replays[key]
                if item['turnState']['status'] == 'done':
                    # The turn record can finish before the new assistant
                    # is persisted. Serve its initial placeholder exactly once.
                    pending = tmp / 'replay-pending'
                    if item is resume_chat and not pending.exists():
                        pending.touch()
                        partial = dict(item['messages'][-1], content='')
                        partial.pop('updates')
                        partial.pop('materializedSeq')
                        return self.reply(dict(json=dict(item, messages=item['messages'][:-1] + [partial])))
                    print('PASS replay readback', item['title'], item['messages'][-1]['materializedSeq'])
                return self.reply(dict(json=item))
            stream = urlsplit(path)
            if stream.path.endswith('/stream'):
                item = replay_paths[stream.path.removesuffix('/stream')]
                return self.replay(item, parse_qs(stream.query, keep_blank_values=True))
        start_models = tmp / 'start-models'
        issue_models = not cookie and path == listing + '?p=0' and start_models.exists()
        if issue_models:
            start_models.unlink()
            cookie = models_account
        if cookie == models_account:
            if path == listing + '?p=0':
                if issue_models and archive_chat['model'] == ocean:
                    assert profiles[cookie] == dict(defaults(), activeModel=ocean)
                    assert archive_chat['messages'][-1]['routerMetadata']['model'] == retired
                    print('PASS restored model', ocean)
                rows = [dict(id=r['id'], _id=r['id'], title=r['title'], model=r['model'], modelId=r['model'])
                        for r in reversed(list(model_chats.values()))]
                return self.reply(dict(json=dict(conversations=rows, hasMore=False)),
                                  init=cookie if issue_models else None)
            if path.startswith(listing):
                key = path.split('/')[-1]
                if path == listing + '/' + key and key in model_chats:
                    return self.reply(dict(json=model_chats[key]))
                return self.reply({}, 404)
            model_path = prefix + '/api/v2/models'
            if path == model_path:
                return self.reply(dict(json=catalog))
            if path.startswith(model_path + '/'):
                for row in catalog:
                    if path != model_path + '/' + row['id']:
                        continue
                    print('PASS model details', row['id'])
                    label = row['displayName'].split()[0]
                    return self.reply(dict(json=dict(row, description=label + ' notes ' + nonce,
                                                     providers=[dict(provider='cpu'), dict(provider='gpu')],
                                                     parameters=dict(max_tokens=4096, temperature=0.4))))
                if path == model_path + '/' + retired:
                    print('PASS unavailable model', retired)
                return self.reply({}, 404)
        start_history = tmp / 'start-history'
        issue_history = not cookie and path == listing + '?p=0' and start_history.exists()
        if issue_history:
            start_history.unlink()
            cookie = history_account
        if cookie == history_account and path.startswith(listing):
            if path in (listing + '?p=0', listing + '?p=1'):
                first = path.endswith('0')
                group = list(history.values())[:5] if first else list(history.values())[4:]
                rows = [dict(id=r['id'], _id=r['id'], title=r['title'], model=r['model'],
                             updatedAt=r['updatedAt']) for r in group]
                meta = {f'conversations.{i}.updatedAt': ['Date'] for i in range(len(rows))}
                more = first and len(history) > 5
                print('PASS history page', path[-1], len(rows), 'of', len(history))
                return self.reply(dict(json=dict(conversations=rows, hasMore=more), meta=dict(values=meta, v=1)),
                                  init=cookie if issue_history else None)
            key = path.split('/')[-1]
            if path == listing + '/' + key and key in history:
                return self.reply(dict(json=history[key]))
            return self.reply({}, 404)
        if path == prefix + '/api/v2/conversations?p=0':
            # Trace starts intentionally ignore CLI credentials. Only a single
            # marked bootstrap may reissue the synthetic cookie after a restart.
            issue = tmp / 'issue-settings-cookie'
            account = tmp / 'issue-download-cookie'
            if not cookie and account.exists():
                cookie = download_accounts[account.read_text().strip()]
                account.unlink()
            elif not cookie and issue.exists():
                issue.unlink()
                print('PASS reissued settings guest cookie')
            elif cookie not in profiles and (session_opened or cookie):
                return self.reply({}, 401)
            if cookie == guest and (tmp / 'restart').exists():
                print('PASS supplied session on restart')
            if cookie == guest and ids[3] in chats and settings_writes == 1:
                print('PASS persisted prompt chat in history')
            session_opened = True
            visible = [saved_chat] if cookie in download_accounts.values() else chats.values()
            rows = [dict(id=item['id'], _id=item['id'], title=item['title'], model=item['model'])
                    for item in visible]
            return self.reply(dict(json=dict(conversations=rows, hasMore=False),
                                   meta=dict(values={'conversations.0._id': [['custom','ObjectId']]}, v=1)),
                              init=cookie or guest)
        if cookie not in profiles:
            return self.reply({}, 401)
        if path == prefix + '/api/v2/export':
            if cookie == guest:
                return self.reply({}, 401)
            if cookie != download_accounts['admin']:
                print('PASS non-admin archive denied')
                return self.reply({}, 403)
            if (tmp / 'expected-archive').exists():
                return self.reply({}, 429)
            return self.download('archive', 'export.zip', 'application/zip', archive())
        if cookie in download_accounts.values():
            if path == prefix + '/api/v2/user':
                return self.reply(dict(json=dict(id='f' * 24, username='Reader',
                                                 isAdmin=cookie == download_accounts['admin'], isEarlyAccess=False)))
            if path == prefix + '/api/v2/conversations/' + ids[0]:
                return self.reply(dict(json=saved_chat))
            if path == prefix + '/api/v2/conversations/' + ids[0] + '/export':
                return self.download('trace', ids[0] + '-field-notes.json', 'application/json; charset=utf-8',
                                     json.dumps(trace, indent=2, ensure_ascii=False).encode())
            if path == prefix + '/conversation/' + ids[0] + '/output/' + route_hash:
                return self.download('attachment', route_hash[:8] + '.txt', 'text/plain', route)
        if path == prefix + '/api/v2/models':
            return self.reply(dict(json=[dict(id=m, supportsTools=m == models[0]) for m in models]))
        for model in models:
            if path == prefix + '/api/v2/models/' + model:
                return self.reply(dict(json=dict(id=model, providers=[dict(provider='cpu'), dict(provider='gpu')])))
        if path == prefix + '/api/v2/user':
            return self.reply(dict(json=None))
        if path == prefix + '/api/v2/public-config':
            return self.reply(dict(json=dict(PUBLIC_APP_ASSETS='chatui', PUBLIC_APP_NAME='Local Chat')))
        if path == prefix + '/api/v2/user/settings':
            return self.reply(dict(json=dict(**profiles[cookie], welcomeModalSeen=False,
                                             welcomeModalSeenAt=None, mlInternOnboardingSeen=False)))
        if path == prefix + '/api/mcp/servers':
            return self.reply([dict(id='base-weather', name='weather', type='base', url=mcp.url, isLocked=False),
                               dict(id='base-closed', name='closed', type='base', url=mcp.url, isLocked=True)])
        key = path.split('/')[-1]
        if path == prefix + '/api/v2/conversations/' + key and key in chats:
            if key == ids[2] and settling:
                settling -= 1
                if settling:
                    return self.reply(dict(json={**chats[key], "turnState": {"status": "running"}}))
                print("PASS stop settled after refresh")
            return self.reply(dict(json=chats[key]))
        return self.reply({}, 404)

    def do_DELETE(self):
        if (tmp / 'start-account').exists():
            return accounts.serve(self, tmp, prefix, origin, nonce, defaults())
        if self.headers.get('Cookie') != history_account or self.headers.get('Origin') != origin:
            return self.reply({}, 403)
        assert int(self.headers.get('Content-Length', 0)) == 0
        listing = prefix + '/api/v2/conversations'
        with (tmp / 'history-calls').open('a') as stream:
            print(self.path, file=stream)
        if self.path == listing:
            # This endpoint must clear the complete account, even if the
            # native list was filtered upon opening the confirmation.
            assert len(history) == 7 and history_ids[6] not in history and history_ids[1] not in history
            count = len(history)
            history.clear()
            print('PASS cleared disposable history', count)
            return self.reply(dict(json=count))
        if self.path == listing + '/' + history_ids[1] and history_ids[1] in history:
            # MongoDB deletion can precede a failing awaited cleanup call.
            del history[history_ids[1]]
            print('PASS committed before error')
            return self.reply({}, 500)
        if self.path != listing + '/' + history_ids[6] or history_ids[6] not in history:
            return self.reply({}, 404)
        if not (tmp / 'denied-once').exists():
            (tmp / 'denied-once').touch()
            print('PASS history delete refused')
            return self.reply({}, 503)
        del history[history_ids[6]]
        assert history_ids[0] in history
        print('PASS removed second Expedition')
        return self.reply(dict(json=dict(success=True)))

    def do_PATCH(self):
        if (tmp / 'start-account').exists():
            return accounts.serve(self, tmp, prefix, origin, nonce, defaults())
        if self.headers.get('Cookie') == models_account:
            if self.headers.get('Origin') != origin:
                return self.reply({}, 403)
            assert self.path == prefix + '/api/v2/conversations/' + archive_chat['id']
            assert self.headers.get_content_type() == 'application/json'
            patch = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            model_attempt('replacements', patch.get('model'))
            assert patch == dict(model=ocean)
            assert archive_chat['model'] == retired
            marker = tmp / 'refuse-replace'
            if marker.exists():
                marker.unlink()
                print('PASS refused model replacement')
                return self.reply({}, 503)
            # applyConversationSettings backfills the original producer on
            # preexisting replies, including when the old model is retired.
            for message in archive_chat['messages']:
                if message['from'] == 'assistant' and not message.get('routerMetadata', {}).get('model'):
                    message['routerMetadata'] = dict(route='', model=archive_chat['model'])
            archive_chat.update(patch)
            print('PASS replaced model', retired, 'with', ocean)
            return self.reply(dict(json=dict(success=True)))
        if self.headers.get('Cookie') != guest or self.headers.get('Origin') != origin:
            return self.reply({}, 403)
        assert self.path == prefix + '/api/v2/conversations/' + ids[2]
        patch = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert patch == {'title': 'Travel notes'}
        chats[ids[2]].update(patch)
        print('PASS rename')
        return self.reply(dict(json=dict(success=True)))

    def do_POST(self):
        global stream_id, settling, settings_writes
        if (tmp / 'start-account').exists():
            return accounts.serve(self, tmp, prefix, origin, nonce, defaults())
        cookie = self.headers.get('Cookie')
        if questions_session and (cookie == questions_account or questions_session.owns(self.path)):
            return questions_session.serve(self, questions_account)
        if cookie in share_histories:
            return self.sharing_post(cookie)
        if cookie == replay_account or self.path.startswith(tuple(replay_paths)):
            target = prefix + '/conversation/' + stop_chat['id']
            replay_call('POST ' + ('generation' if self.path == target else self.path.rsplit('/', 1)[-1]))
            assert cookie == replay_account and self.headers.get('Origin') == origin
            if self.path == target:
                # Commit the server-owned message IDs but cut the JSONL
                # response before finalAnswer. The client must not resubmit.
                previous = stop_chat['messages'][-1]
                assert previous.get('interrupted') and previous['content'] == 'Music ' + nonce + ' paused'
                body = self.rfile.read(int(self.headers['Content-Length']))
                kind = self.headers['Content-Type']
                form = BytesParser(policy=default).parsebytes(('Content-Type: ' + kind + '\r\n\r\n').encode() + body)
                [part] = list(form.iter_parts())
                assert part.get_param('name', header='content-disposition') == 'data'
                data = json.loads(part.get_payload(decode=True))
                assert data['inputs'] == 'Find the quay' and data['id'] == previous['id'] and not data['is_retry']
                run = data['generationId']
                assert str(uuid.UUID(run)) == run and run != previous['generationId']
                sent = add(stop_chat, previous['id'], 'user', data['inputs'])
                add(stop_chat, sent, 'assistant', '')
                stop_chat['messages'][-1]['generationId'] = run
                snapshot(stop_chat, 1, 'Pier')
                self.send_response(200)
                self.send_header('Content-Type', 'application/jsonl')
                self.end_headers()
                self.wfile.write(b'{"type":"stream","token":"Pier"}\n')
                self.wfile.flush()
                replay_wait('replay-post-drop')
                return
            assert self.path == target + '/stop-generating'
            # No client-owned generationId or speculative seenContentLength.
            assert not int(self.headers.get('Content-Length', 0)) and not self.headers.get('Transfer-Encoding')
            assert stop_chat['turnState']['status'] == 'running'
            snapshot(stop_chat, 6, 'Music ' + nonce + ' paused', done=True, interrupted=True)
            print('PASS replay stop without generation body')
            return self.reply(dict(cancelledQueuedInputs=[]))
        if cookie == models_account:
            if self.headers.get('Origin') != origin:
                return self.reply({}, 403)
            length = int(self.headers.get('Content-Length', 0))
            if self.path == prefix + '/api/v2/models/' + ocean + '/subscribe':
                model_attempt('subscriptions', ocean)
                assert length == 0 and not self.headers.get('Transfer-Encoding')
                marker = tmp / 'refuse-subscribe'
                if marker.exists():
                    marker.unlink()
                    print('PASS refused model subscription')
                    return self.reply({}, 503)
                profiles[cookie]['activeModel'] = ocean
                print('PASS subscribed model', ocean)
                self.send_response(200)
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            assert self.path == prefix + '/conversation'
            assert self.headers.get_content_type() == 'application/json'
            data = json.loads(self.rfile.read(length))
            model_attempt('creations', data.get('model'))
            assert data == dict(model=hill) and len(model_chats) == 1
            assert profiles[cookie] == dict(defaults(), activeModel=ocean)
            item = chat('7' * 24, 'Hill conversation', hill, model_chats)
            print('PASS one-off chat', hill, 'default', ocean)
            return self.reply(dict(conversationId=item['id'], conversation=json.dumps(dict(json=item))))
        if cookie != guest or self.headers.get('Origin') != origin:
            return self.reply({}, 403)
        length = int(self.headers['Content-Length'])
        body = self.rfile.read(length)
        if self.path == prefix + '/api/v2/user/settings':
            assert self.headers.get_content_type() == 'application/json'
            assert settings_writes < 2
            expected = defaults()
            expected['activeModel'] = models[1]
            expected['streamingMode'] = 'raw'
            if settings_writes == 0:
                expected['customPrompts'][models[1]] = prompt
                expected['customPromptsEnabled'][models[1]] = True
            else:
                assert ids[3] in chats
            data = json.loads(body)
            assert data == expected, 'Incomplete settings or unrelated preferences changed'
            profiles[cookie] = data
            settings_writes += 1
            print('PASS preserved full settings snapshot', settings_writes)
            # Pinned Chat UI returns an empty 200, then the client reads back.
            self.send_response(200)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if self.path == prefix + '/conversation':
            expected = {'model': models[1]}
            if settings_writes == 1:
                expected['preprompt'] = prompt
            assert json.loads(body) == expected
            key = ids[2 + settings_writes]
            assert key not in chats
            title = ['Fresh thread', 'Persisted prompt', 'Model defaults'][settings_writes]
            item = chat(key, title, models[1])
            if settings_writes:
                assert profiles[cookie]['activeModel'] == item['model']
                item['preprompt'] = expected.get('preprompt', 'Model default')
                item['messages'][0]['content'] = item['preprompt']
                print('PASS new chat', title)
            return self.reply(dict(conversationId=item['id'], conversation=json.dumps(dict(json=item))))
        path = prefix + '/conversation/' + ids[2]
        if self.path == path + '/stop-generating':
            point = json.loads(body)
            assert stream_id and point == dict(generationId=stream_id, seenContentLength=len('Halfway'))
            stopped.set()
            settling = 2
            print('PASS stop signal')
            return self.reply(dict(cancelledQueuedInputs=[]))
        assert self.path == path
        kind = self.headers['Content-Type']
        form = BytesParser(policy=default).parsebytes(('Content-Type: ' + kind + '\r\n\r\n').encode() + body)
        fields = {p.get_param('name', header='content-disposition'): p.get_payload(decode=True)
                  for p in form.iter_parts()}
        data = json.loads(fields['data'])
        using_tools = data.get('inputs') == 'Hello server'
        assert data['selectedMcpServerNames'] == (['weather'] if using_tools else [])
        # A custom record with the same name would overwrite base credentials.
        assert data['selectedMcpServers'] == []
        if not using_tools:
            print('PASS tools disabled on next turn')
        files = [part for part in form.iter_parts() if part.get_param('name', header='content-disposition') == 'files']
        note = 'Small document · Казань 🐝'.encode()
        digest = hashlib.sha256(note).hexdigest()
        saved = [dict(type='hash', name='note.txt', mime='text/plain', value=digest)]
        if data.get('inputs') in ('Hello server', 'Edited question'):
            assert len(files) == 1 and files[0].get_content_type() == 'text/plain'
            if data['is_retry']:
                assert files[0].get_filename() == 'hash;note.txt'
                assert files[0].get_payload(decode=True) == digest.encode()
                print('PASS saved attachment reference')
            else:
                assert files[0].get_filename() == 'base64;note.txt'
                assert base64.b64decode(files[0].get_payload(decode=True), validate=True) == note
                print('PASS attachment snapshot')
        else:
            assert not files
        current = chats[ids[2]]
        assert str(uuid.UUID(data['generationId'])) == data['generationId']
        if data.get('inputs') == 'Fail here':
            return self.reply({}, 503)
        self.send_response(200)
        self.send_header('Content-Type', 'application/jsonl')
        self.end_headers()
        if data['is_retry']:
            original = current['messages'][1]
            if 'inputs' not in data:
                assert data['id'] == current['messages'][2]['id']
                parent = original['id']
                answer = 'Second reply ' + nonce
                print('PASS retry selected assistant')
            else:
                assert data['id'] == original['id'] and data['inputs'] == 'Edited question'
                parent = add(current, current['rootMessageId'], 'user', data['inputs'])
                current['messages'][-1]['files'] = saved
                answer = 'Branch reply ' + nonce
                print('PASS edit selected user')
            add(current, parent, 'assistant', answer)
            self.wfile.write(json.dumps(dict(type='finalAnswer', text=answer, interrupted=False)).encode() + b'\n')
            return
        assert data['id'] == current['messages'][-1]['id']
        if data['inputs'] == 'Pause here':
            stream_id = data['generationId']
            self.wfile.write(b'{"type":"stream","token":"Halfway"}\n')
            self.wfile.flush()
            stopped.wait(8)
            return
        assert data['inputs'] == 'Hello server'
        call = dict(name='weather', parameters={'city': 'Paris'})
        tool = dict(type='tool', uuid=str(uuid.uuid4()))
        start = dict(**tool, subtype='call', call=call)
        for record in [start, dict(**tool, subtype='progress', progress=1, total=2)]:
            self.wfile.write(json.dumps(record).encode() + b'\n')
        self.wfile.flush()
        deadline = time.monotonic() + 12
        while not (tmp / 'progress-visible').exists():
            if time.monotonic() >= deadline:
                raise TimeoutError('GTK did not show tool progress')
            time.sleep(.05)
        weather = mcp.call('Paris')
        (tmp / 'weather').write_text(weather, encoding='utf-8')
        tool_result = dict(**tool, subtype='result', result=dict(status='success', call=call,
                           outputs=[dict(text=weather)], display=True))
        self.wfile.write(json.dumps(tool_result).encode() + b'\n')
        first = json.dumps(dict(type='stream', token='Café 🐝'), ensure_ascii=False).encode()
        split = first.index('🐝'.encode()) + 2
        self.wfile.write(first[:split])
        self.wfile.flush()
        time.sleep(.1)
        self.wfile.write(first[split:] + b'\n')
        self.wfile.flush()
        deadline = time.monotonic() + 12
        while not (tmp / 'stream-visible').exists():
            if time.monotonic() >= deadline:
                raise TimeoutError('GTK did not render the partial reply')
            time.sleep(.05)
        answer = 'Café 🐝 from ' + nonce
        sent = add(current, data['id'], 'user', data['inputs'])
        current['messages'][-1]['files'] = saved
        add(current, sent, 'assistant', answer)
        current['messages'][-1]['updates'][:0] = [start, tool_result]
        self.wfile.write(json.dumps(dict(type='finalAnswer', text=answer, interrupted=False),
                                    ensure_ascii=False).encode() + b'\n')
        self.wfile.write(b'{"type":"status","status":"finished"}\n')
        print('PASS multipart and persisted turn')


httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
mcp = mcp_fixture.start()
origin = 'http://127.0.0.1:' + str(httpd.server_port)
(tmp / 'nonce').write_text(nonce)
(tmp / 'url').write_text(origin + prefix)
try:
    httpd.serve_forever()
finally:
    mcp.close()
