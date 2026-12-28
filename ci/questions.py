"""Disposable Chat UI turns for the native input-request scenario."""
import json
import threading
import time
from email.parser import BytesParser
from email.policy import default
from urllib.parse import parse_qs, urlsplit
from uuid import UUID, uuid4


def key():
    return str(uuid4())


def now():
    return int(time.time() * 1000)


def encoded(data):
    return json.dumps(data, ensure_ascii=False).encode()


def state(status):
    return dict(type='turnState', state=status, serverNow=now())


def append(chat, role, content):
    messages = chat['messages']
    item = {'id': key(), 'from': role, 'content': content, 'children': [], 'ancestors': []}
    if messages:
        parent = messages[-1]
        parent['children'].append(item['id'])
        item['ancestors'] = [*parent['ancestors'], parent['id']]
    messages.append(item)
    return item


def snapshot(chat, status):
    turn = chat['messages'][-1]
    chat['turnState'] = dict(messageId=turn['id'], status=status, serverNow=now())


def prompt(server, message, fields=None, url=None, assistant=False, blocking=False):
    request = dict(elicitationId=key(), mode='url' if url else 'form', message=message, server=server)
    if url:
        request['url'] = url
    else:
        request['fields'] = fields
    if assistant:
        request['source'] = 'assistant'
    event = dict(type='elicitation', subtype='request', request=request, toolUuid=key())
    if blocking:
        event['expiresAt'] = now() + 120000
    return event


def options(*labels):
    return [dict(label=label, value=label) for label in labels]


def start_stream(handler, content_type):
    handler.protocol_version = 'HTTP/1.1'
    handler.close_connection = True
    handler.send_response(200)
    handler.send_header('Content-Type', content_type)
    handler.send_header('Cache-Control', 'no-store')
    handler.send_header('Connection', 'close')
    handler.send_header('Transfer-Encoding', 'chunked')
    handler.end_headers()

    def write(data):
        handler.wfile.write(f'{len(data):x}\r\n'.encode() + data + b'\r\n')
        handler.wfile.flush()

    return write


class QuestionSession:
    def __init__(self, tmp, prefix, origin, nonce, settings):
        self.log = tmp / 'questions-calls'
        self.api = prefix + '/api/v2/'
        self.base = prefix + '/conversation/'
        self.origin = origin
        self.forbidden = prefix + '/no-navigation'
        self.nonce = nonce
        self.lock = threading.Lock()
        self.model = dict(id='local/questions', name='local/questions', displayName='Local Questions',
                          supportsTools=True, multimodal=False)
        self.settings = dict(settings, activeModel=self.model['id'])
        self.prompts = {
            # Exercise the generic form's Other control as well as its
            # required string and explicitly touched optional checkbox.
            'parked': prompt('Trails', 'Plan a short route.', [
                dict(name='city', title='Destination', kind='string', required=True, maxLength=40),
                dict(name='route', title='Route', kind='select', required=True, multiple=False,
                     options=options('Forest', 'Coast'), allowOther=True),
                dict(name='guide', title='Guide', kind='boolean', required=False)
            ]),
            'ask': prompt('', 'Which direction?', [
                dict(name='q1', title='Direction', description='Which direction?', kind='select',
                     required=True, multiple=False, options=options('North', 'South'), allowOther=True)
            ], assistant=True),
            'url': prompt('Calendar', 'Review the calendar.', url=origin + self.forbidden, blocking=True),
            'recovery': prompt('Archive', 'Include the route map?', [
                dict(name='map', title='Include map', kind='boolean', required=True)
            ])
        }
        self.chats = {}
        self.listing = []
        self.routes = {}
        for index, (kind, title, text) in enumerate([
            ('parked', 'Parked routes', 'Route request '),
            ('ask', 'Assistant planning', 'Planning request '),
            ('url', 'Calendar check', 'Calendar request '),
            ('recovery', 'Recover a saved answer', 'Archive request ')
        ]):
            chat_id = uuid4().hex[:24]
            row = dict(id=chat_id, title=title, model=self.model['id'],
                       updatedAt=f'2026-04-{15 - index:02d}T12:00:00.000Z')
            self.listing.append(dict(row, _id=chat_id))
            chat = dict(row, shared=False, messages=[])
            chat['rootMessageId'] = append(chat, 'system', '')['id']
            append(chat, 'user', text + nonce)
            turn = append(chat, 'assistant', '')
            phase = 'awaiting_input' if kind in ('parked', 'recovery') else 'running'
            updates = [state(phase)]
            # The assistant's question only exists in the later SSE update.
            if kind != 'ask':
                updates.insert(0, self.prompts[kind])
            turn.update(updates=updates, materializedSeq=len(updates))
            # The recovery case has no live writer or replay subscription.
            if kind != 'recovery':
                turn['generationId'] = key()
            snapshot(chat, phase)
            self.chats[kind] = chat
            self.routes[chat_id] = kind
        self.following = set()
        self.answered = {kind: threading.Event() for kind in ('parked', 'ask', 'url', 'live')}
        self.resumed = threading.Event()
        self.live = False
        self.recovery = 'pending'
        self.saved_answer = None
        self.failed_run = None

    def mark(self, event):
        # Fixed action names only. Never log cookies, URLs, prompts or answers.
        with self.log.open('a') as stream:
            print(event, file=stream)

    def owns(self, path):
        path = path.partition('?')[0]
        return (path == self.forbidden or
                any(path.startswith(self.base + chat_id) or path == self.api + 'conversations/' + chat_id
                    for chat_id in self.routes))

    def serve(self, handler, cookie, issue=False):
        try:
            assert not handler.headers.get('Authorization')
            assert handler.headers.get('Cookie') == (None if issue else cookie)
            if handler.command == 'GET':
                return self.get(handler, cookie if issue else None)
            assert handler.command == 'POST' and handler.headers.get('Origin') == self.origin
            return self.post(handler)
        except (AssertionError, ValueError, TypeError, KeyError, OSError):
            self.mark('unexpected')
            handler.close_connection = True
            if handler.protocol_version != 'HTTP/1.1':
                handler.reply({}, 400)

    def get(self, handler, issue):
        path = handler.path
        if path == self.api + 'conversations?p=0':
            if issue:
                self.mark('connect')
            return handler.reply(dict(json=dict(conversations=self.listing, hasMore=False)), init=issue)
        if path == self.api + 'models':
            return handler.reply(dict(json=[self.model]))
        if path == self.api + 'models/' + self.model['id']:
            return handler.reply(dict(json=dict(self.model, providers=[dict(provider='cpu')])))
        if path == self.api + 'user/settings':
            return handler.reply(dict(json=self.settings))
        if path == self.api + 'user':
            return handler.reply(dict(json=None))
        if path == self.api + 'public-config':
            return handler.reply(dict(json=dict(PUBLIC_APP_ASSETS='chatui', PUBLIC_APP_NAME='Questions')))
        if path.startswith(self.api + 'conversations/'):
            kind = self.routes[path.removeprefix(self.api + 'conversations/')]
            if kind == 'recovery':
                with self.lock:
                    if self.recovery == 'failed':
                        self.recovery = 'refreshed'
                        self.mark('recovery-refresh')
            return handler.reply(dict(json=self.chats[kind]))
        parts = urlsplit(path)
        assert parts.path.startswith(self.base) and parts.path.endswith('/stream')
        kind = self.routes[parts.path.removeprefix(self.base).removesuffix('/stream')]
        return self.follow(handler, kind, parse_qs(parts.query, keep_blank_values=True))

    def finish(self, chat, kind, action, answer, content=None):
        turn = chat['messages'][-1]
        request = self.prompts[kind]['request']
        resolved = dict(type='elicitation', subtype='resolved', elicitationId=request['elicitationId'],
                        action=action, resolution='user')
        if content is not None:
            resolved['content'] = content
        text = answer + ' ' + self.nonce
        updates = [resolved, dict(type='stream', token=text),
                   dict(type='finalAnswer', text=text, interrupted=False), state('done')]
        if kind in ('parked', 'ask', 'recovery'):
            updates.insert(0, state('running'))
        turn['content'] = text
        turn['updates'].extend(event for event in updates if event['type'] != 'stream')
        turn['materializedSeq'] += len(updates)
        snapshot(chat, 'done')
        return updates

    def follow(self, handler, kind, query):
        chat = self.chats[kind]
        turn = chat['messages'][-1]
        seq = turn['materializedSeq']
        assert query == dict(messageId=[turn['id']], fromSeq=[str(seq)])
        assert handler.headers.get('Accept') == 'text/event-stream'
        with self.lock:
            assert kind not in self.following
            self.following.add(kind)
            self.mark(kind + '-follow')
        write = start_stream(handler, 'text/event-stream')

        def event(update):
            nonlocal seq
            seq += 1
            write(f'id: {seq}\nevent: update\ndata: '.encode() + encoded(update) + b'\n\n')

        if kind == 'ask':
            for update in [self.prompts[kind], state('awaiting_input')]:
                turn['updates'].append(update)
                turn['materializedSeq'] += 1
                event(update)
            snapshot(chat, 'awaiting_input')
        write(b'event: caughtUp\ndata:\n\n')
        deadline = time.monotonic() + 40
        while not self.answered[kind].wait(1):
            if time.monotonic() > deadline:
                raise TimeoutError()
            write(b'event: heartbeat\ndata: {}\n\n')
        if kind == 'parked':
            # The reader detaches when the client takes its one continuation.
            # Ending the GET before then could trigger an unwanted reconnect.
            assert self.resumed.wait(10)
            return
        if kind == 'ask':
            updates = self.finish(chat, kind, 'decline', 'Planning declined')
        else:
            updates = self.finish(chat, kind, 'cancel', 'Link dismissed')
        self.mark(kind + '-finished')
        for update in updates:
            event(update)
        write(b'event: end\ndata: {"status":"completed"}\n\n')
        write(b'')

    def answer(self, handler, kind, body):
        assert handler.headers.get('Accept') == 'application/json'
        assert handler.headers.get_content_type() == 'application/json'
        data = json.loads(body)
        turn = self.chats[kind]['messages'][-1]
        with self.lock:
            if kind == 'recovery':
                request_id = self.prompts[kind]['request']['elicitationId']
                assert data == dict(elicitationId=request_id, action='accept', content=dict(map=True))
                assert data['content']['map'] is True
                if self.recovery == 'pending':
                    self.saved_answer = data['content']
                    self.recovery = 'accepted'
                    self.mark('recovery-accept')
                    return handler.reply(dict(ok=True, resume=True, messageId=turn['id']))
                assert self.recovery == 'refreshed'
                self.recovery = 'conflict'
                self.mark('recovery-conflict')
                receipt = dict(action='accept', resume=True, messageId=turn['id'])
                return handler.reply(dict(ok=False, answered=receipt), 409)
            if kind == 'url' and self.live:
                kind = 'live'
            assert kind in self.following and not self.answered[kind].is_set()
            request = self.prompts[kind]
            if 'expiresAt' in request:
                assert request['expiresAt'] > now()
            expected = dict(elicitationId=request['request']['elicitationId'])
            if kind == 'parked':
                expected.update(action='accept', content=dict(city='Lisbon', route='River', guide=True))
                assert data['content']['guide'] is True
                reply = dict(ok=False, message='Already answered. Continuing with that answer.',
                             answered=dict(action='accept', resume=True, messageId=turn['id']))
            elif kind == 'ask':
                expected.update(action='decline', selectedMcpServerNames=[], selectedMcpServers=[])
                reply = dict(ok=True, resume=False, messageId=turn['id'])
            elif kind == 'url':
                expected.update(action='cancel')
                reply = dict(ok=True, resume=False)
            else:
                expected.update(action='accept', content=dict(ready=True))
                assert data['content']['ready'] is True
                reply = dict(ok=True, resume=False)
            assert data == expected
            self.mark(dict(parked='accept', ask='decline', url='dismiss', live='confirm')[kind])
            handler.reply(reply, 409 if kind == 'parked' else 200)
            self.answered[kind].set()

    def post(self, handler):
        path = handler.path
        assert path.startswith(self.base)
        tail = path.removeprefix(self.base)
        kind = self.routes[tail.removesuffix('/elicitation')]
        size = int(handler.headers['Content-Length'])
        assert 0 < size < 65536
        body = handler.rfile.read(size)
        if tail.endswith('/elicitation'):
            return self.answer(handler, kind, body)
        assert handler.headers.get_content_type() == 'multipart/form-data'
        assert handler.headers.get('Accept') == 'application/jsonl, application/json'
        header = 'Content-Type: ' + handler.headers['Content-Type'] + '\r\n\r\n'
        form = BytesParser(policy=default).parsebytes(header.encode() + body)
        [part] = list(form.iter_parts())
        assert part.get_param('name', header='content-disposition') == 'data'
        data = json.loads(part.get_payload(decode=True))
        chat = self.chats[kind]
        with self.lock:
            turn = chat['messages'][-1]
            run = data['generationId']
            assert str(UUID(run)) == run and run != turn.get('generationId')
            expected = dict(id=turn['id'], generationId=run, is_retry=False, is_continue=False,
                            selectedMcpServerNames=[], selectedMcpServers=[])
            assert data['is_retry'] is False and data['is_continue'] is False
            if kind == 'recovery':
                expected.update(resumeElicitationId=self.prompts[kind]['request']['elicitationId'])
                assert data == expected and chat['turnState']['status'] == 'awaiting_input'
                if self.recovery == 'accepted':
                    # The answer is durable but the first continuation never started.
                    self.failed_run = run
                    self.recovery = 'failed'
                    self.mark('recovery-503')
                    return handler.reply({}, 503)
                assert self.recovery == 'conflict' and run != self.failed_run
                self.recovery = 'done'
                turn['generationId'] = run
                updates = self.finish(chat, kind, 'accept', 'Map archived', self.saved_answer)
                self.mark('recovery-resumed')
                return self.complete(handler, updates)
            assert self.answered[kind].is_set()
            if kind == 'parked':
                assert not self.resumed.is_set() and chat['turnState']['status'] == 'awaiting_input'
                expected.update(resumeElicitationId=self.prompts[kind]['request']['elicitationId'])
                assert data == expected
                self.mark('resume')
                turn['generationId'] = run
                self.resumed.set()
                # This app's attempted answer differs from the earlier,
                # already accepted one. Only the latter may be persisted.
                updates = self.finish(chat, kind, 'accept', 'Route saved',
                                      dict(city='Porto', route='Coast', guide=False))
                return self.complete(handler, updates)
            assert kind == 'url' and not self.live and chat['turnState']['status'] == 'done'
            expected.update(inputs='Ask again')
            assert data == expected
            self.live = True
            self.following.add('live')
            self.mark('live')

        # Keep the original POST open until the second connection supplies
        # the answer. There is no need for a separate continuation here.
        append(chat, 'user', data['inputs'])
        turn = append(chat, 'assistant', '')
        event = prompt('Calendar', 'Continue this check?', [
            dict(kind='boolean', required=True, name='ready', title='Ready')
        ], blocking=True)
        self.prompts['live'] = event
        turn.update(generationId=run, materializedSeq=2, updates=[state('running'), event])
        snapshot(chat, 'running')
        write = start_stream(handler, 'application/jsonl')
        for update in turn['updates']:
            write(encoded(update) + b'\n')
        assert self.answered['live'].wait(30)
        updates = self.finish(chat, 'live', 'accept', 'Live accepted', dict(ready=True))
        self.mark('live-finished')
        for update in updates:
            write(encoded(update) + b'\n')
        write(b'')

    def complete(self, handler, updates):
        write = start_stream(handler, 'application/jsonl')
        for update in updates:
            write(encoded(update) + b'\n')
        write(b'')
