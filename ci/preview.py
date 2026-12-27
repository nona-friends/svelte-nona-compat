"""Isolated GTK preview data. The server keeps the saved files in memory."""
from hashlib import sha256
from io import BytesIO
from uuid import uuid4


def picture(size, colors, fmt):
    # Only the preview scenario needs Pillow. Sample the two flat regions
    # at (20%, 20%) and (80%, 20%) of the displayed image, excluding padding.
    from PIL import Image, ImageDraw
    width, height = size
    image = Image.new('RGB', size, colors[0])
    draw = ImageDraw.Draw(image)
    draw.polygon([(width * 3 // 5, 0), (width, 0), (width, height),
                  (width * 2 // 5, height)], fill=colors[1])
    draw.polygon([(0, height), (width // 4, height * 2 // 3),
                  (width * 3 // 5, height)], fill='#292639')
    cx, cy = width // 2, height // 2
    radius = min(width, height) // 8
    draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill='#FFF4D9')
    data = BytesIO()
    if fmt == 'JPEG' and width < height:
        # A portrait encoded sideways. Orientation 6 rotates it back to
        # portrait for display. Check both the reported size and the pixels.
        exif = Image.Exif()
        exif[274] = 6
        image.transpose(Image.Transpose.ROTATE_90).save(data, format=fmt, quality=94, exif=exif)
    else:
        image.save(data, format=fmt, quality=94)
    return data.getvalue()


class PreviewSession:
    def __init__(self, tmp, prefix, nonce, settings):
        self.tmp = tmp
        self.api = prefix + '/api/v2/'
        self.model = dict(id='local/vision', name='local/vision', displayName='Local Vision',
                          multimodal=True, multimodalAcceptedMimetypes=['image/png', 'image/jpeg'],
                          supportsTools=False)
        self.settings = dict(settings, activeModel=self.model['id'])
        self.row = dict(id='7' * 24, title='Picture book', model=self.model['id'],
                        updatedAt='2026-03-25T12:00:00.000Z')
        first = 'Page one ' + nonce + '\n'
        first += ('A wide river flows past the harbor.\n' * 600)[:19999 - len(first)] + '\n'
        second = 'Page two ' + nonce + '\nКазань · Café 🐝\n'
        attachments = [
            ('text', 'notes.txt', 'text/plain', (first + second).encode()),
            ('png', 'landscape.png', 'image/png', picture((640, 400), ('#F6B132', '#164378'), 'PNG')),
            ('jpeg', 'portrait.jpg', 'image/jpeg', picture((400, 640), ('#06986A', '#823CCB'), 'JPEG')),
        ]
        files = []
        self.outputs = {}
        for label, name, mime, data in attachments:
            # src/lib/server/files/uploadFile.ts hashes await file.text().
            digest = sha256(data.decode('utf-8-sig', 'replace').encode()).hexdigest()
            files.append(dict(type='hash', name=name, mime=mime, value=digest))
            path = prefix + '/conversation/' + self.row['id'] + '/output/' + digest
            self.outputs[path] = (label, mime, data, digest[:8] + '.' + name.split('.')[-1])
        root, question = str(uuid4()), str(uuid4())
        self.chat = dict(self.row, shared=False, rootMessageId=root, messages=[
            {'id': root, 'from': 'system', 'content': '', 'children': [question], 'ancestors': []},
            {'id': question, 'from': 'user', 'content': 'Preview notes ' + nonce,
             'children': [], 'ancestors': [root], 'files': files}
        ])
        # The GTK file chooser selects these two real local inputs.
        (tmp / 'local.txt').write_text('Local snapshot ' + nonce, encoding='utf-8')
        local = picture((640, 400), ('#D63868', '#2F91DF'), 'JPEG')
        # A valid series of JPEG comment segments larger than a pipe buffer.
        comment = b'\xff\xfe' + (60002).to_bytes(2, 'big') + b'.' * 60000
        (tmp / 'local.jpg').write_bytes(local[:2] + comment * 3 + local[2:])

    def mark(self, action):
        with (self.tmp / 'preview-calls').open('a') as stream:
            print(action, file=stream)

    def get(self, handler, issue=None):
        path = handler.path
        if handler.headers.get('Authorization'):
            self.mark('unexpected')
            return handler.reply({}, 403)
        if path == self.api + 'conversations?p=0':
            listing = dict(conversations=[dict(self.row, _id=self.row['id'])], hasMore=False)
            return handler.reply(dict(json=listing), init=issue)
        if path == self.api + 'conversations/' + self.row['id']:
            return handler.reply(dict(json=self.chat))
        if path == self.api + 'models':
            return handler.reply(dict(json=[self.model]))
        if path == self.api + 'models/' + self.model['id']:
            return handler.reply(dict(json=dict(self.model, providers=[dict(provider='cpu')])))
        if path == self.api + 'user/settings':
            return handler.reply(dict(json=self.settings))
        if path == self.api + 'user':
            return handler.reply(dict(json=None))
        if path == self.api + 'public-config':
            return handler.reply(dict(json=dict(PUBLIC_APP_ASSETS='chatui', PUBLIC_APP_NAME='Picture book')))
        if path not in self.outputs:
            self.mark('unexpected')
            return handler.reply({}, 404)

        label, mime, data, name = self.outputs[path]
        if (handler.headers.get('Accept') != mime or handler.headers.get('Accept-Encoding') != 'identity'
                or handler.headers.get('Range') is not None):
            self.mark('unexpected')
            return handler.reply({}, 400)
        corrupt = self.tmp / 'corrupt-preview'
        delay = self.tmp / 'delay-preview'
        if label == 'text' and corrupt.exists():
            corrupt.unlink()
            data = b'X' + data[1:]
            label = 'corrupt'
        handler.send_response(200)
        handler.send_header('Content-Disposition', f'attachment; filename="{name}"')
        handler.send_header('Content-Type', mime)
        handler.send_header('Content-Length', str(len(data)))
        handler.end_headers()
        if delay.exists():
            delay.unlink()
            handler.wfile.write(data[:8])
            handler.wfile.flush()
            self.mark('delayed')
            handler.connection.settimeout(10)
            try:
                # A partial response must be abandoned when Cancel is pressed.
                self.mark('cancelled' if not handler.connection.recv(1) else 'unexpected')
            except ConnectionError:
                self.mark('cancelled')
            except TimeoutError:
                self.mark('timeout')
            finally:
                handler.close_connection = True
            return
        self.mark(label)
        handler.wfile.write(data)
