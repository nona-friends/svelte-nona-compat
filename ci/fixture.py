"""Exercise the pinned Chat UI wire contracts over real HTTP with synthetic data."""
import base64
import hashlib
import json
import mcp_fixture
import re
import sys
import threading
import time
import uuid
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


profiles = {guest: defaults()}
settings_writes = 0


def chat(key, name, model):
    root = str(uuid.uuid4())
    item = dict(id=key, title=name, model=model, rootMessageId=root, messages=[
        dict(id=root, content="", **{"from":"system"}, children=[], ancestors=[])
    ])
    chats[key] = item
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


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(self.command, self.path, fmt % args)

    def reply(self, obj, status=200, init=False):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        if init:
            self.send_header('Set-Cookie', guest + '; Path=/; HttpOnly')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        global session_opened, settling
        path = self.path
        cookie = self.headers.get('Cookie')
        if path == prefix + '/api/v2/conversations?p=0':
            # Trace starts intentionally ignore CLI credentials. Only a single
            # marked bootstrap may reissue the synthetic cookie after a restart.
            issue = tmp / 'issue-settings-cookie'
            if not cookie and issue.exists():
                issue.unlink()
                print('PASS reissued settings guest cookie')
            elif cookie != guest and (session_opened or cookie):
                return self.reply({}, 401)
            if cookie == guest and (tmp / 'restart').exists():
                print('PASS supplied session on restart')
            if cookie == guest and ids[3] in chats and settings_writes == 1:
                print('PASS persisted prompt chat in history')
            session_opened = True
            rows = [dict(id=key, _id=key, title=item['title'], model=item['model'])
                    for key, item in chats.items()]
            return self.reply(dict(json=dict(conversations=rows, hasMore=False),
                                   meta=dict(values={'conversations.0._id': [['custom','ObjectId']]}, v=1)), init=True)
        if cookie not in profiles:
            return self.reply({}, 401)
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

    def do_PATCH(self):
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
        if cookie not in profiles or self.headers.get('Origin') != origin:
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
