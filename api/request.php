<?php
declare(strict_types=1);
require __DIR__ . '/request-lib.php';
header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
$host = strtolower((string)parse_url('http://'.($_SERVER['SERVER_NAME'] ?? ''), PHP_URL_HOST));
$from = getenv('MB48_MAIL_FROM') ?: (strpos($host,'.') !== false && !filter_var($host,FILTER_VALIDATE_IP) ? 'no-reply@'.preg_replace('/^www\./','',$host) : '');
$config = [
    'accept_requests'=>false,
    'consent_text'=>@file_get_contents(__DIR__.'/consent-2026-11-03-2.txt') ?: '',
    'mail_from'=>$from,
    'state_file'=>rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR).'/mb48-'.substr(hash('sha256',__DIR__),0,16).'/requests.json',
    'rate_limit'=>5,
    'rate_seconds'=>3600
];
$sender = function(string $to, string $subject, string $body, string $from, string $link, array $attachments): bool {
    if (!function_exists('mail')) return false;
    [$type,$message] = \MB48Requests\mime_message($body,$link,$attachments);
    $headers = [
        'MIME-Version'=>'1.0',
        'Content-Type'=>$type,
        'From'=>'=?UTF-8?B?'.base64_encode('Мебельный Бутик 48').'?= <'.$from.'>'
    ];
    return @mail($to, \MB48Requests\encoded_header($subject), $message, $headers);
};
try {
    // Do not read submitted contact details while public collection is paused.
    $input = $config['accept_requests'] ? file_get_contents('php://input', false, null, 0, 32769) : '';
    $response = \MB48Requests\handle_request($_SERVER, $input === false ? '' : $input, $config, $sender);
} catch (Throwable $e) { $response = \MB48Requests\result(503, 'Отправка временно недоступна. Позвоните в салон.'); }
http_response_code($response['status']);
if ($response['status']===405) header('Allow: POST');
if ($response['status']===429) header('Retry-After: 3600');
echo json_encode($response['body'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
