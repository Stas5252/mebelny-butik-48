import base64
import json
import os
import socket
import subprocess
import tempfile
import time
import unittest
import uuid
from email import policy
from email.parser import BytesParser
from pathlib import Path
from urllib.request import Request, urlopen


class RequestEmailTests(unittest.TestCase):
    def test_php_mail_with_local_capture(self):
        api = Path(__file__).resolve().parents[1] / 'api'
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            endpoint = (api / 'request.php').read_text()
            (root / 'request.php').write_text(endpoint.replace("'accept_requests'=>false", "'accept_requests'=>true"))
            for file in ['request-lib.php', 'consent-2026-11-03-2.txt']:
                (root / file).write_bytes((api / file).read_bytes())
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                address = '127.0.0.1:' + str(sock.getsockname()[1])
            with subprocess.Popen([
                'php', '-d', 'sendmail_path=/bin/cat > capture.eml',
                '-d', 'sys_temp_dir='+folder, '-S', address
            ], cwd=root, env={**os.environ, 'MB48_MAIL_FROM':'orders@salon.example'}, stderr=subprocess.DEVNULL) as server:
                try:
                    for _ in range(50):
                        try:
                            with socket.create_connection(('127.0.0.1', int(address.split(':')[1])), timeout=1):
                                break
                        except OSError:
                            time.sleep(.05)
                    code = base64.urlsafe_b64encode(b'["line",3600,3000,2700,{},"1,base,back,0,go",null,[]]').decode().rstrip('=')
                    for furniture, channel, extra in [
                        ('Мебель под лестницу', 'Звонок', {}),
                        ('Кухня', 'MAX', {'quiz':'Подбор кухни:\n• Форма: Угловая'}),
                        ('Кухня', 'MAX, Звонок', {'project':{'overview':'Модулей: 1', 'code':code, 'details':'Тумба 600 мм'}})
                    ]:
                        payload = dict(requestId=str(uuid.uuid4()), name='Тест', phone='+79000000000',
                                       comment='Рама <b> & зеркало', furniture=furniture, channel=channel,
                                       consent=True, consentVersion='2026-11-03-2', **extra)
                        request = Request('http://'+address+'/request.php', json.dumps(payload).encode(), {
                            'Content-Type':'application/json', 'Host':'salon.example', 'Origin':'http://salon.example'
                        })
                        with urlopen(request, timeout=5) as response:
                            self.assertTrue(json.load(response)['ok'])
                        message = BytesParser(policy=policy.default).parsebytes((root / 'capture.eml').read_bytes())
                        self.assertEqual(message['Subject'], f'Заявка: {furniture} — {channel}')
                        self.assertEqual(message['To'], 'mebelbutik.48@yandex.ru')
                        self.assertFalse(any(part.defects for part in message.walk()))
                        text = message.get_body(['plain']).get_content()
                        html = message.get_body(['html']).get_content()
                        self.assertIn(payload['comment'], text)
                        self.assertIn('Рама &lt;b&gt; &amp; зеркало', html)
                        for body in (text, html):
                            self.assertNotIn('SHA-256', body)
                            self.assertNotIn(payload['requestId'], body)
                            self.assertNotIn('Согласие', body)
                            self.assertEqual(f'Телефон для связи в MAX: {payload["phone"]}' in body, 'MAX' in channel)
                        files = {a.get_filename():a.get_content() for a in message.iter_attachments()}
                        self.assertEqual(set(files), {'kitchen.txt'} if 'project' in extra else set())
                        if 'quiz' in extra:
                            self.assertIn('Угловая', html)
                        if 'project' in extra:
                            self.assertIn('Тумба 600 мм', files['kitchen.txt'])
                            self.assertIn('Модулей: 1', html)
                            self.assertIn(f'href="https://mebelbutik-48.online/kitchen-3d.html#project={code}"', html)
                finally:
                    server.terminate()
