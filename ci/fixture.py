"""Exercise the pinned Chat UI wire contracts over real HTTP with synthetic data."""
import base64
import hashlib
import io
import json
import mcp_fixture
import re
import sys
import threading
import time
import uuid
import zipfile
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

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
models_account = 'models=' + nonce
profiles = {cookie: defaults() for cookie in [guest, history_account, models_account, *download_accounts.values()]}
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

    def do_GET(self):
        global session_opened, settling
        path = self.path
        cookie = self.headers.get('Cookie')
        listing = prefix + '/api/v2/conversations'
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
                                                 isAdmin=cookie == download_accounts['admin'])))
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
        cookie = self.headers.get('Cookie')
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
