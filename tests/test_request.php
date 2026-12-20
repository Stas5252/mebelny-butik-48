<?php
$lib = __DIR__ . '/../api/request-lib.php';
if (!is_file($lib)) { fwrite(STDERR, "FAIL: request handler is missing\n"); exit(1); }
require $lib;
function check($condition, $message) { if (!$condition) throw new RuntimeException($message); }
function payload($id = '11111111-1111-4111-8111-111111111111') {
    return ['requestId'=>$id, 'name'=>'Татьяна', 'phone'=>'+7 (900) 123-45-67', 'comment'=>'Кухня & остров, 270 см', 'furniture'=>'Кухня', 'channel'=>'MAX', 'consent'=>true, 'consentVersion'=>'2026-11-03-2', 'website'=>''];
}
$server = ['REQUEST_METHOD'=>'POST','CONTENT_TYPE'=>'application/json','HTTP_HOST'=>'example.test','HTTP_ORIGIN'=>'https://example.test','HTTPS'=>'on','REMOTE_ADDR'=>'192.0.2.5'];
$state = sys_get_temp_dir() . '/mb48-test-' . bin2hex(random_bytes(8)) . '.json';
$config = ['accept_requests'=>true,'state_file'=>$state,'mail_from'=>'site@example.test','rate_limit'=>3,'rate_seconds'=>3600];
$config['consent_text']=file_get_contents(__DIR__.'/../api/consent-2026-11-03-2.txt');
$sent=[];
$mailer=function($to,$subject,$body,$from,$link,$attachments) use (&$sent) { $sent[]=compact('to','subject','body','from','link','attachments'); return true; };
function run_case($data, $server, $config, $mailer) { return \MB48Requests\handle_request($server, json_encode($data, JSON_UNESCAPED_UNICODE), $config, $mailer); }
try {
    $paused=$config;$paused['accept_requests']=false;
    check(run_case(payload(),$server,$paused,$mailer)['status']===503,'paused endpoint accepted contact data');
    check(count($sent)===0 && !is_file($state),'paused endpoint sent mail or wrote request state');
    $missing=$config;unset($missing['accept_requests']);
    check(run_case(payload(),$server,$missing,$mailer)['status']===503,'missing explicit enable accepted a request');
    $missing=$config;unset($missing['consent_text']);
    check(run_case(payload(),$server,$missing,$mailer)['status']===503,'missing consent text');
    foreach ([['channel'=>''],['furniture'=>''],['furniture'=>'Другое','comment'=>'  '],['channel'=>'WhatsApp'],
              ['furniture'=>'Шкаф','quiz'=>'Кухня'],['project'=>[]],['project'=>['code'=>'https://example.test','overview'=>'x','details'=>'y']]] as $bad) {
        check(run_case($bad+payload(),$server,$config,$mailer)['status']===422,'invalid order accepted');
    }
    $bad=payload();$bad['consent']=false;
    check(run_case($bad,$server,$config,$mailer)['status']===422,'missing consent accepted');
    $bad=payload();$bad['phone']='123';
    check(run_case($bad,$server,$config,$mailer)['status']===422,'invalid phone accepted');
    $bad['phone']='abc +7 900 000 00 00 xyz';
    check(run_case($bad,$server,$config,$mailer)['status']===422,'phone with letters accepted');
    $bad=payload();$bad['website']='spam';
    check(run_case($bad,$server,$config,$mailer)['status']===422,'honeypot accepted');
    $bad=payload();$bad['consentVersion']='old';
    check(run_case($bad,$server,$config,$mailer)['status']===422,'stale consent accepted');
    $other=$server;$other['HTTP_ORIGIN']='https://other.test';
    check(run_case(payload(),$other,$config,$mailer)['status']===403,'foreign origin accepted');
    $other=$server;$other['REQUEST_METHOD']='GET';
    check(run_case(payload(),$other,$config,$mailer)['status']===405,'GET accepted');
    check(count($sent)===0,'invalid submissions sent mail');
    $good=payload();$good['to']='attacker@example.test';
    $result=run_case($good,$server,$config,$mailer);
    check($result['status']===200 && $result['body']['ok']===true,'valid request failed');
    check($sent[0]['to']==='mebelbutik.48@yandex.ru','recipient was changed by input');
    check(str_contains($sent[0]['body'],'Татьяна') && str_contains($sent[0]['body'],'Кухня & остров'),'data missing from email');
    $mail=$sent[0];
    check($mail['subject']==='Заявка: Кухня — MAX','unclear subject');
    check(str_starts_with($mail['body'],"Вид мебели: Кухня\nИмя: Татьяна\nТелефон: +79001234567\nСпособ связи: MAX\nТелефон для связи в MAX: +79001234567\nИсточник: Главная страница"),'contact details missing');
    check(!preg_match('/Согласие|SHA-256|2026-11-03|WhatsApp|11111111/u',$mail['body']),'unexpected details in message');
    check($mail['attachments']===[],'non-project lead has unexpected attachments');
    check(run_case($good,$server,$config,$mailer)['body']['ok']===true && count($sent)===1,'duplicate sent twice');
    $changed=$good;$changed['comment']='Другой проект';
    check(run_case($changed,$server,$config,$mailer)['status']===409,'changed request reused token');
    check(run_case(['channel'=>'Звонок']+$good,$server,$config,$mailer)['status']===409,'changed channel reused token');
    $failed=payload('22222222-2222-4222-8222-222222222222');
    $result=run_case($failed,$server,$config,fn()=>false);
    check($result['status']===502 && $result['body']['ok']===false,'mail failure claimed success');
    check(run_case($failed,$server,$config,$mailer)['body']['ok']===true,'failed request could not be retried');
    check(run_case(payload('33333333-3333-4333-8333-333333333333'),$server,$config,$mailer)['status']===429,'rate limit not enforced');
    $server['REMOTE_ADDR']='192.0.2.6';
    $quiz=payload('44444444-4444-4444-8444-444444444444');
    $quiz['channel']='MAX, Звонок';
    $quiz['quiz']="Подбор кухни:\n• Форма: Прямая\n• Размеры кухни: 270 см";
    check(run_case($quiz,$server,$config,$mailer)['status']===200 && str_contains($sent[2]['body'],$quiz['quiz']),'quiz missing');
    check($sent[2]['subject']==='Заявка: Кухня — MAX, Звонок' && str_contains($sent[2]['body'],"Способ связи: MAX, Звонок\nТелефон для связи в MAX: +79001234567"),'missing combined channels');
    $project=payload('55555555-5555-4555-8555-555555555555');
    $code = rtrim(strtr(base64_encode('["line",3600,3000,2700,{},"1,base,back,0,go",null,[]]'), '+/', '-_'), '=');
    $project['project']=['code'=>$code,'details'=>'Шкаф 600 мм','overview'=>'Ориентир: 120 000 ₽'];
    foreach (['a','dGVzdA',rtrim(base64_encode('["line",3600,3000,2700,{},"1,unknown,back,0,go"]'),'=')] as $badCode) {
        $invalid=$project;$invalid['project']['code']=$badCode;
        check(run_case($invalid,$server,$config,$mailer)['status']===422 && count($sent)===3,'invalid project link accepted');
    }
    $freeCode = static function ($poses, $modules = '1,base,free,0,go') {
        $data = array_pad(['line',3600,3000,2700,(object)[],$modules],18,null);
        $data[] = $poses;
        return rtrim(strtr(base64_encode(json_encode($data)),'+/','-_'),'=');
    };
    check(\MB48Requests\valid_project_code($freeCode((object)['1'=>[1400,1500,45]])), 'valid free pose rejected');
    check(\MB48Requests\valid_project_code($freeCode((object)['1'=>[1300,170,0]],'1,radius,free,0,8c')), 'valid upper wall pose rejected');
    foreach ([null, [[1400,1500,0]], (object)['1'=>[1400,1500,360]], (object)['1'=>[1400,1500,0.5]],
              (object)['1'=>['1400',1500,0]], (object)['1'=>[300,300,45]],
              (object)['1'=>[1400,1500,0],'2'=>[2400,1500,0]]] as $badPose) {
        check(!\MB48Requests\valid_project_code($freeCode($badPose)), 'invalid free pose accepted');
    }
    check(!\MB48Requests\valid_project_code($freeCode((object)['1'=>[1400,1500,0]],'1,base,back,0,go')), 'row accepted a free pose');
    check(run_case($project,$server,$config,$mailer)['status']===200,'planner submission failed');
    $mail=$sent[3];
    check(str_contains($mail['body'],'3D-конструктор') && str_contains($mail['body'],'Ориентир: 120 000 ₽'),'planner summary missing');
    check($mail['link']==='https://mebelbutik-48.online/kitchen-3d.html#project='.$code && array_keys($mail['attachments'])===['kitchen.txt'] && str_contains($mail['attachments']['kitchen.txt'],'Шкаф 600 мм'),'planner details or attachments incorrect');
    $stored=file_get_contents($state);
    check(!str_contains($stored,'Татьяна') && !str_contains($stored,'Кухня') && !str_contains($stored,'192.0.2.5'),'contact data persisted in limiter');
    echo "PASS: validation, consent, origin, recipient, duplicate prevention, failures, retry and rate limit\n";
} finally { if (is_file($state)) unlink($state); }
