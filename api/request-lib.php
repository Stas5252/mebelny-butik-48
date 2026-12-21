<?php
declare(strict_types=1);
namespace MB48Requests;

const CONSENT_VERSION = '2026-11-03-2';
const FURNITURE = ['Кухня','Шкаф','Гардеробная','Спальня','Детская','Прихожая','Мебель под лестницу','Мебель для ванной','Другое'];

function request_message(array $lead): array {
    $project = $lead['project'];
    $source = $project ? '3D-конструктор' : ($lead['quiz'] !== '' ? 'Подбор кухни' : 'Главная страница');
    $subject = "Заявка: {$lead['furniture']} — {$lead['channel']}";
    $maxPhone = in_array($lead['channel'], ['MAX','MAX, Звонок'], true) ? "\nТелефон для связи в MAX: {$lead['phone']}" : '';
    $body = "Вид мебели: {$lead['furniture']}\nИмя: {$lead['name']}\nТелефон: {$lead['phone']}\nСпособ связи: {$lead['channel']}{$maxPhone}\nИсточник: {$source}";
    if ($lead['comment'] !== '') $body .= "\n\nКомментарий клиента:\n".$lead['comment'];
    if ($lead['quiz'] !== '') $body .= "\n\n".$lead['quiz'];
    $attachments = [];
    $link = '';
    if ($project) {
        $body .= "\n\nПроект кухни\n".$project['overview'];
        $link = 'https://mebelbutik-48.online/kitchen-3d.html#project='.$project['code'];
        $attachments['kitchen.txt'] = $project['details']."\n\nСсылка на проект: ".$link;
    }
    return compact('subject','body','link','attachments');
}

function encoded_header(string $value): string {
    $words = [];
    $chunk = '';
    foreach (preg_split('//u', $value, -1, PREG_SPLIT_NO_EMPTY) as $char) {
        if (strlen($chunk.$char) > 42) {
            $words[] = '=?UTF-8?B?'.base64_encode($chunk).'?=';
            $chunk = '';
        }
        $chunk .= $char;
    }
    $words[] = '=?UTF-8?B?'.base64_encode($chunk).'?=';
    return implode(' ', $words);
}

function mime_message(string $body, string $link, array $attachments): array {
    $mixed = 'mixed-'.bin2hex(random_bytes(16));
    $alt = 'alt-'.bin2hex(random_bytes(16));
    $part = static function(string $type, string $text, string $filename = ''): string {
        $disposition = $filename ? "Content-Disposition: attachment; filename=\"$filename\"\r\n" : '';
        return "Content-Type: text/$type; charset=UTF-8\r\n".$disposition."Content-Transfer-Encoding: base64\r\n\r\n".
            chunk_split(base64_encode($text),76,"\r\n");
    };
    $html = '<div style="font:16px/1.5 Arial,sans-serif;color:#211e19">'.nl2br(htmlspecialchars($body, ENT_QUOTES, 'UTF-8'));
    if ($link) {
        $body .= "\n\nОткрыть проект: ".$link;
        $html .= '<p><a href="'.htmlspecialchars($link, ENT_QUOTES, 'UTF-8').'">Открыть проект кухни в 3D</a></p>';
    }
    $message = "--$mixed\r\nContent-Type: multipart/alternative; boundary=\"$alt\"\r\n\r\n".
        "--$alt\r\n".$part('plain',$body)."--$alt\r\n".$part('html',$html.'</div>')."--$alt--\r\n";
    foreach ($attachments as $name=>$content) $message .= "--$mixed\r\n".$part('plain',$content,$name);
    return ["multipart/mixed; boundary=\"$mixed\"", $message."--$mixed--\r\n"];
}

function result(int $status, string $message, bool $ok = false, string $id = ''): array {
    return ['status'=>$status, 'body'=>['ok'=>$ok, 'message'=>$message, 'requestId'=>$id]];
}
function valid_text($value, int $max): bool {
    return is_string($value) && preg_match('//u', $value) === 1 && preg_match_all('/./us', $value) <= $max;
}
function valid_project_code($code): bool {
    if (!is_string($code) || !preg_match('/\A[A-Za-z0-9_-]{1,9999}\z/', $code)) return false;
    $encoded = strtr($code, '-_', '+/');
    $json = base64_decode($encoded, true);
    if ($json === false || rtrim(base64_encode($json), '=') !== $encoded) return false;
    $data = json_decode($json, false, 32);
    $poses = null;
    if (is_array($data)) {
        [$layout,$width,$depth,$height,$finish,$modules] = array_pad($data,6,null);
        if (!($finish instanceof \stdClass)) return false;
        $poses = $data[18] ?? null;
        if ($poses !== null && !($poses instanceof \stdClass)) return false;
    } elseif ($data instanceof \stdClass) {
        $layout = $data->layout ?? null;
        $width = $data->width ?? null;
        $depth = $data->depth ?? null;
        $height = $data->height ?? null;
        $modules = $data->modules ?? null;
        if (!is_array($modules)) return false;
    } else return false;
    if (!in_array($layout,['line','corner','u','island'],true) ||
        !is_int($width) || $width < 1800 || $width > 9000 ||
        !is_int($depth) || $depth < 1800 || $depth > 9000 ||
        !is_int($height) || $height < 2200 || $height > 4000 ||
        ($layout === 'island' && ($width < 2400 || $depth < 2700))) return false;
    $types = ['base','drawers','sink','oven','dishwasher','cabinet','hood','fridge','freeFridge','tall','bottle',
        'drying','shelves','bar','appliance','ovenTower','duoTower','microwave','wine','wineBase','wineUpper',
        'drawers2','drawers4','openBase','glassBase','glassUpper','lift','glassTall','openTall','hob','ovenOnly',
        'niche','radius','cornerUpper','stool','table'];
    $compact = is_string($modules);
    $parts = $compact ? ($modules === '' ? [] : explode(';', $modules)) : $modules;
    if (!is_array($parts) || count($parts) > 48) return false;
    $ids = [];
    $usedPoses = 0;
    foreach ($parts as $part) {
        if ($compact) {
            if (!preg_match('/\A([0-9a-z]+),([A-Za-z]+[0-9]*),(back|left|right|island|furniture|free),([0-9a-z]+),([0-9a-z]+)(?:,([0-9a-z]+),([0-9a-z]+)(?:,-?[0-9],[01])?)?\z/', $part, $fields)) return false;
            [,$id,$type,$row,$start,$size] = $fields;
            [$id,$start,$size] = array_map(static fn($v) => (int)base_convert($v,36,10), [$id,$start,$size]);
        } elseif (is_array($part)) {
            [$id,$type,$row,$start,$size] = array_pad($part,5,null);
        } elseif ($part instanceof \stdClass) {
            [$id,$type,$row,$start,$size] = [$part->id ?? null,$part->type ?? null,$part->row ?? null,$part->start ?? null,$part->width ?? null];
        } else return false;
        if (!is_int($id) || $id < 1 || $id > 1000000 || isset($ids[$id]) ||
            !in_array($type,$types,true) ||
            !in_array($row,['back','left','right','island','furniture','free'],true) ||
            ($row === 'left' && !in_array($layout,['corner','u'],true)) ||
            ($row === 'right' && $layout !== 'u') || ($row === 'island' && $layout !== 'island') ||
            !is_int($start) || $start < 0 || !is_int($size) || $size < 1 ||
            $start + $size > (in_array($row,['left','right'],true) ? $depth : $width)) return false;
        if ($row === 'free') {
            $pose = $poses->{(string)$id} ?? null;
            if (!$compact || $start !== 0 || !is_array($pose) || count($pose) !== 3) return false;
            [$x,$z,$angle] = $pose;
            if (!is_int($x) || !is_int($z) || !is_int($angle) || $angle < 0 || $angle > 359 ||
                isset($data[13]->{(string)$id}) || isset($data[14]->{(string)$id})) return false;
            $upper = in_array($type,['cabinet','hood','drying','shelves','wineUpper','glassUpper','lift','radius','cornerUpper','microwave'],true);
            $moduleDepth = isset($fields[7]) ? (int)base_convert($fields[7],36,10) :
                ($type === 'table' ? 750 : ($type === 'stool' ? 475 : ($upper && $type !== 'cornerUpper' ? 340 : 600)));
            if ($moduleDepth < 1 || $moduleDepth > 750) return false;
            $r = deg2rad($angle);
            $halfX = (abs(cos($r))*$size+abs(sin($r))*$moduleDepth)/2;
            $halfZ = (abs(sin($r))*$size+abs(cos($r))*$moduleDepth)/2;
            if ($x-$halfX < -.001 || $x+$halfX > $width+.001 ||
                $z-$halfZ < -.001 || $z+$halfZ > $depth+.001) return false;
            $usedPoses++;
        }
        $ids[$id] = true;
    }
    if ($poses !== null && $usedPoses !== count(get_object_vars($poses))) return false;
    return true;
}
function handle_request(array $server, string $input, array $config, callable $send): array {
    if (($server['REQUEST_METHOD'] ?? '') !== 'POST') return result(405, 'Используйте форму заявки.');
    if (($config['accept_requests'] ?? false) !== true) return result(503, 'Онлайн-заявки временно недоступны. Позвоните в салон: +7 (904) 282-23-76.');
    if (!is_string($config['consent_text'] ?? null) || !trim($config['consent_text'])) return result(503, 'Отправка временно недоступна. Позвоните в салон.');
    $origin = parse_url($server['HTTP_ORIGIN'] ?? '');
    $host = strtolower($server['HTTP_HOST'] ?? '');
    $originHost = is_array($origin) ? strtolower($origin['host'] ?? '') . (isset($origin['port']) ? ':'.$origin['port'] : '') : '';
    if (!$host || $originHost !== $host || !in_array($origin['scheme'] ?? '', ['http','https'], true)) return result(403, 'Откройте форму на сайте салона.');
    if (strpos(strtolower($server['CONTENT_TYPE'] ?? ''), 'application/json') !== 0) return result(415, 'Неверный формат заявки.');
    if (strlen($input) > 32768) return result(413, 'Описание проекта слишком длинное.');
    try { $data = json_decode($input, true, 16, JSON_THROW_ON_ERROR); }
    catch (\Throwable $e) { return result(400, 'Не удалось прочитать заявку.'); }
    if (!is_array($data)) return result(400, 'Не удалось прочитать заявку.');
    $id = $data['requestId'] ?? '';
    if (!is_string($id) || !preg_match('/\A[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\z/i', $id)) return result(422, 'Обновите страницу и повторите отправку.');
    if (!valid_text($data['name'] ?? null, 100) || !trim($data['name']) || preg_match('/[\x00-\x1f\x7f]/', $data['name'])) return result(422, 'Укажите имя.');
    if (!is_string($data['phone'] ?? null) || strlen($data['phone']) > 40) return result(422, 'Укажите телефон РФ.');
    $phone = preg_replace('/\D/', '', $data['phone']);
    if (!preg_match('/\A\+?[0-9 ()\x{00a0}\x{202f}-]+\z/u', trim($data['phone'])) || !preg_match('/\A[78][0-9]{10}\z/', $phone)) {
        return result(422, 'Укажите телефон РФ без букв: 11 цифр, начиная с +7 или 8.');
    }
    if (!valid_text($data['comment'] ?? '', 4000)) return result(422, 'Описание проекта слишком длинное.');
    if (($data['consent'] ?? false) !== true) return result(422, 'Подтвердите согласие на обработку данных.');
    if (($data['consentVersion'] ?? '') !== CONSENT_VERSION) return result(422, 'Обновите страницу и подтвердите актуальную редакцию согласия.');
    $furniture = $data['furniture'] ?? '';
    $channel = $data['channel'] ?? '';
    if (!in_array($furniture,FURNITURE,true) || !in_array($channel,['MAX','Звонок','MAX, Звонок'],true)) {
        return result(422, 'Обновите страницу и выберите мебель и способ связи.');
    }
    $comment = trim($data['comment'] ?? '');
    if ($furniture === 'Другое' && $comment === '') return result(422, 'Укажите, какая мебель нужна.');
    $quiz = $data['quiz'] ?? '';
    $project = $data['project'] ?? null;
    if (!valid_text($quiz,4000) || (($quiz !== '' || $project !== null) && $furniture !== 'Кухня')) {
        return result(422, 'Проверьте параметры кухни.');
    }
    if ($project !== null) {
        if ($quiz !== '' || !is_array($project) || !valid_project_code($project['code'] ?? null) ||
            !valid_text($project['overview'] ?? null,1000) || !trim($project['overview']) ||
            !valid_text($project['details'] ?? null,6000) || !trim($project['details'])) {
            return result(422, 'Проверьте проект кухни.');
        }
        $project = ['overview'=>$project['overview'], 'details'=>$project['details'], 'code'=>$project['code']];
    }
    if (!is_string($data['website'] ?? '') || ($data['website'] ?? '') !== '') return result(422, 'Не удалось отправить заявку.');
    $from = $config['mail_from'] ?? '';
    if (!filter_var($from, FILTER_VALIDATE_EMAIL) || preg_match('/[\r\n]/', $from)) return result(503, 'Отправка временно недоступна. Позвоните в салон.');
    $clean = compact('furniture','channel','comment','quiz','project') + ['name'=>trim($data['name']), 'phone'=>'+7'.substr($phone,1),
        'consentVersion'=>CONSENT_VERSION,'consentHash'=>hash('sha256',$config['consent_text'])];
    $fingerprint = hash('sha256', json_encode($clean, JSON_UNESCAPED_UNICODE));
    $file = $config['state_file'];
    $directory = dirname($file);
    if (!is_dir($directory) && !@mkdir($directory, 0700, true)) return result(503, 'Отправка временно недоступна.');
    if (is_link($file)) return result(503, 'Отправка временно недоступна.');
    $lock = @fopen($file, 'c+');
    if (!$lock) return result(503, 'Отправка временно недоступна.');
    @chmod($file, 0600);
    try {
        if (!flock($lock, LOCK_EX)) return result(503, 'Отправка временно недоступна.');
        $state = json_decode(stream_get_contents($lock), true) ?: ['requests'=>[], 'limits'=>[]];
        $now = time(); $cutoff = $now - ($config['rate_seconds'] ?? 3600);
        $state['requests'] = array_filter($state['requests'] ?? [], fn($r)=>$r['time'] > $cutoff);
        $state['limits'] = array_map(fn($t)=>array_values(array_filter($t, fn($v)=>$v > $cutoff)), $state['limits'] ?? []);
        $state['limits'] = array_filter($state['limits']);
        $key = hash('sha256', $id);
        if (isset($state['requests'][$key])) {
            if ($state['requests'][$key]['hash'] !== $fingerprint) return result(409, 'Изменённую заявку отправьте заново.');
            return result(200, 'Заявка отправлена. Мы свяжемся с вами.', true, $id);
        }
        $ip = hash('sha256', $server['REMOTE_ADDR'] ?? 'unknown');
        $attempts = $state['limits'][$ip] ?? [];
        if (count($attempts) >= ($config['rate_limit'] ?? 5)) return result(429, 'Слишком много попыток. Попробуйте позже или позвоните в салон.');
        if (count($state['requests']) >= 2000 || (count($state['limits']) >= 2000 && !isset($state['limits'][$ip]))) return result(503, 'Отправка временно недоступна. Позвоните в салон.');
        $attempts[] = $now; $state['limits'][$ip] = $attempts;
        $mail = request_message($clean);
        try { $accepted = $send('mebelbutik.48@yandex.ru', $mail['subject'], $mail['body'], $from, $mail['link'], $mail['attachments']) === true; }
        catch (\Throwable $e) { $accepted = false; }
        if ($accepted) $state['requests'][$key] = ['hash'=>$fingerprint, 'time'=>$now];
        $encoded = json_encode($state);
        rewind($lock); ftruncate($lock,0);
        $written = fwrite($lock, $encoded); fflush($lock);
        if ($written !== strlen($encoded)) return result(503, 'Не удалось подтвердить отправку. Позвоните в салон.');
        return $accepted ? result(200, 'Заявка отправлена. Мы свяжемся с вами.', true, $id) : result(502, 'Почтовый сервер не принял заявку. Попробуйте позже или позвоните в салон.');
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}
