"""Disposable Chat UI account profiles for local GTK checks."""

from uuid import UUID


def serve(handler, tmp, prefix, origin, nonce, settings):
    # Log only fixed action labels. Never log credentials or submitted data.
    def mark(label):
        with (tmp / 'account-calls').open('a') as stream:
            print(label, file=stream)

    def reject(status=400, label='invalid:request'):
        mark(label)
        return handler.reply({}, status)

    listing = prefix + '/api/v2/conversations'
    cookie = handler.headers.get('Cookie')
    authorization = handler.headers.get('Authorization')
    signed_out = tmp / 'signed-out'
    issue_cookie = tmp / 'issue-account-cookie'
    issue = (handler.command == 'GET' and handler.path == listing + '?p=0'
             and not cookie and not authorization and issue_cookie.exists())
    if issue:
        issue_cookie.unlink()
        cookie = 'team=alice'
    if cookie is None and authorization is None:
        role = 'guest'
    elif cookie is None and authorization == 'Bearer demo-' + nonce:
        role = 'token'
    elif authorization is None and cookie == 'team=alice' and not signed_out.exists():
        role = 'cookie'
    else:
        return reject(500 if authorization else 401, 'invalid:credentials')

    if handler.command == 'POST' and handler.path == prefix + '/logout':
        if (role != 'cookie' or handler.headers.get('Origin') != origin
                or handler.headers.get_content_type() != 'application/x-www-form-urlencoded'
                or handler.headers.get('Content-Length', '0') != '0'
                or handler.headers.get('Transfer-Encoding')):
            return reject(403)
        for marker, status, label in [('refuse-signout', 403, 'denied'), ('uncertain-signout', 503, 'uncertain')]:
            pending = tmp / marker
            if pending.exists():
                pending.unlink()
                return reject(status, 'cookie:logout-' + label)
        signed_out.touch()
        mark('cookie:logout-ok')
        handler.send_response(302)
        handler.send_header('Set-Cookie', 'team=; Max-Age=0; Path=/; HttpOnly')
        handler.send_header('Location', prefix + '/')
        handler.send_header('Content-Length', '0')
        handler.end_headers()
        return

    if handler.command != 'GET' or not handler.path.startswith(prefix + '/api/v2/'):
        return reject()

    def send(action, value):
        mark(role + ':' + action)
        handler.reply(dict(json=value), init=cookie if issue else None)

    endpoint = handler.path[len(prefix + '/api/v2/'):]
    admin = role == 'cookie'
    if endpoint == 'public-config':
        return send('config', dict(PUBLIC_APP_NAME='Harbor Chat', PUBLIC_APP_ASSETS='chatui',
                                   PUBLIC_APP_DESCRIPTION='A local deployment',
                                   PUBLIC_CAVEAT='Synthetic conversations only'))
    if endpoint == 'feature-flags':
        return send('flags', dict(enableAssistants=False, loginEnabled=True, isAdmin=admin,
                                  transcriptionEnabled=True, taskModelId='local/base',
                                  mlAssistantModels=[], slackMcpSync=None, traceDatasetPush=False))
    if endpoint == 'user':
        expired = tmp / 'expire-account'
        if role == 'cookie' and expired.exists():
            expired.unlink()
            return send('expired', None)
        if role == 'guest':
            return send('user', None)
        name = 'Alice' if admin else 'Robin'
        return send('user', dict(id=('a' if admin else 'b') * 24, username=name,
                                 email=name.lower() + '@example.invalid',
                                 isAdmin=admin, isEarlyAccess=False, outOfCredits=None))
    if endpoint == 'models':
        return send('models', [dict(id='local/base', supportsTools=False)])
    if endpoint == 'models/local/base':
        return send('model', dict(id='local/base', providers=[dict(provider='cpu')]))
    if endpoint == 'user/settings':
        return send('settings', settings)

    # Reuse the same ID on purpose. Switching identities must not transfer
    # unsent drafts, selected branches or messages between the two profiles.
    key = 'd' * 24
    owner = 'Alice' if admin else 'Token'
    row = dict(id=key, _id=key, title=owner + ' notes', model='local/base',
               updatedAt='2026-03-15T12:00:00.000Z')
    if endpoint == 'conversations?p=0':
        return send('list', dict(conversations=[] if role == 'guest' else [row], hasMore=False))
    if endpoint == 'conversations/' + key and role != 'guest':
        root, question = (str(UUID(int=index, version=4)) for index in (1, 2))
        return send('chat', dict(row, shared=False, rootMessageId=root, messages=[
            {'id': root, 'from': 'system', 'content': '', 'children': [question], 'ancestors': []},
            {'id': question, 'from': 'user', 'content': owner + ' diary ' + nonce,
             'children': [], 'ancestors': [root]}
        ]))
    return reject(404)
