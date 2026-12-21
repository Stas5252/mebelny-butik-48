(function () {
  'use strict';
  var settings=window.contactSettings;
  var form=document.getElementById('mainForm');
  var fallback=document.getElementById('contactFallback');
  var description='';
  var contactDraft='';
  var sending=false;
  var requestId='';
  var emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function contactEmail(){
    var email=settings && String(settings.email || '').trim();
    return emailPattern.test(email) && !/@(?:[^@]+\.)?invalid$/i.test(email) ? email : '';
  }
  function requestEndpoint(){
    if(!settings || settings.requestsEnabled !== true) return '';
    if(location.protocol==='http:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return '';
    if(!contactEmail() || !settings.requestEndpoint || /(^|\.)github\.io$/i.test(location.hostname) || !/^https?:$/.test(location.protocol)) return '';
    try{var url=new URL(settings.requestEndpoint,location.href);return url.origin===location.origin?url.href:'';}catch(error){return '';}
  }
  function newRequestId(){
    if(crypto.randomUUID) return crypto.randomUUID();
    var bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
    var hex=Array.from(bytes,function(n){return n.toString(16).padStart(2,'0');}).join('');
    return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
  }
  function saveText(text,filename){
    var blob=new Blob([text],{type:'text/plain;charset=utf-8'});
    var url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();
    setTimeout(function(){URL.revokeObjectURL(url);},1000);
  }
  function scrollToContact(){
    var target=document.getElementById('cta');
    if(target) target.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  window.openContactDraft=function(url){ window.location.href=url; };
  function resizeProjectSummary(){
    var box=document.getElementById('projectSummary');
    var field=document.getElementById('projectText');
    if(!box || box.hidden || !field) return;
    field.style.height='auto';
    field.style.height=(field.scrollHeight+2)+'px';
  }
  window.addEventListener('resize',resizeProjectSummary);
  const channels = form ? Array.from(form.querySelectorAll('[name="channel"]')) : [];
  function contactChannels(){
    return channels.filter(field=>field.checked).map(field=>field.value).join(', ');
  }
  function projectText(){
    return description ? description+(contactChannels()?'\n• Способ связи: '+contactChannels():'') : '';
  }
  function updateFurniture(){
    var other=form.elements.furniture.value==='Другое';
    form.elements.comment.required=other;
    form.elements.comment.placeholder=other?'Укажите, какая мебель нужна':'Размеры, сроки, пожелания (необязательно)';
    if(form.elements.furniture.value!=='Кухня'){
      description='';
      document.getElementById('projectSummary').hidden=true;
      document.getElementById('projectText').value='';
    }
  }
  window.prepareContactProject=function(text,channel){
    if(sending){scrollToContact();return;}
    requestId='';
    description=String(text).slice(0,4000);
    contactDraft='';
    document.getElementById('downloadContactDraft').hidden=true;
    document.getElementById('mainFormStatus').textContent='';
    form.elements.furniture.value='Кухня';
    if(channel) channels.forEach(field=>{field.checked=channel.split(', ').includes(field.value);});
    updateFurniture();
    var box=document.getElementById('projectSummary');
    var field=document.getElementById('projectText');
    if(field) field.value=projectText();
    if(box) box.hidden=false;
    resizeProjectSummary();
    scrollToContact();
  };
  function refreshContactMode(){
    var email=contactEmail(),enabled=!!email;
    var emailLink=document.getElementById('contactEmailLink');
    if(emailLink){
      emailLink.hidden=!enabled;
      emailLink.textContent=email;
      emailLink.href=enabled?'mailto:'+email:'';
    }
    document.querySelectorAll('[data-max-link]').forEach(function(link){
      try{
        var url=new URL(settings.maxUrl);
        if(url.protocol==='https:' && url.hostname==='max.ru') link.href=url.href;
      }catch(error){}
    });
    if(form){
      form.hidden=settings.requestsEnabled !== true;
      Array.from(form.elements).forEach(function(field){field.disabled=settings.requestsEnabled !== true;});
      form.querySelector('[type="submit"]').textContent=requestEndpoint()?'Отправить заявку':enabled?'Открыть письмо с заявкой':'Подготовить заявку';
    }
    if(fallback) fallback.hidden=settings.requestsEnabled === true && enabled;
    document.getElementById('contactConsentIntro').textContent=enabled?'Даю ':'Ознакомился с ';
    document.getElementById('contactConsentLink').textContent=enabled?'согласие на обработку персональных данных':'проектом согласия на обработку персональных данных';
    document.getElementById('contactConsentPurpose').textContent=enabled?' для ответа на моё обращение.':'. Сейчас данные не отправляются.';
    var help=document.getElementById('contactEmailHelp');
    if(help) help.textContent=requestEndpoint()?
      'Заявка будет отправлена на '+email+'. Если отправить не получится, данные останутся в форме — можно повторить попытку или позвонить нам.':enabled?
      'Откроется ваше почтовое приложение с заполненным письмом на '+email+'. Чтобы направить заявку, нажмите «Отправить» в почте. Если приложение не открылось, сохраните черновик и отправьте его на этот адрес через свою почту.':
      'Приём заявок по email пока не настроен. Здесь можно подготовить и сохранить черновик на своё устройство. Сайт не отправляет введённые данные. Для заказа замера позвоните нам.';
  }
  window.refreshContactMode=refreshContactMode;
  refreshContactMode();
  if(form){
    document.querySelectorAll('[data-furniture]').forEach(function(link){
      link.addEventListener('click',function(){
        if(sending) return;
        form.elements.furniture.value=link.dataset.furniture;
        form.elements.furniture.dispatchEvent(new Event('input',{bubbles:true}));
      });
    });
    form.addEventListener('submit',async function(event){
      event.preventDefault();
      if(settings.requestsEnabled !== true) return;
      if(sending) return;
      var status=document.getElementById('mainFormStatus');
      function error(text,field){status.textContent=text;if(field){field.setAttribute('aria-invalid','true');field.focus();}}
      status.textContent='';
      contactDraft='';
      document.getElementById('downloadContactDraft').hidden=true;
      var name=form.elements.name,phone=form.elements.phone,consent=form.elements.consent;
      var furniture=form.elements.furniture,channel=contactChannels(),comment=form.elements.comment;
      [furniture,...channels,name,phone,comment,consent].forEach(function(field){field.removeAttribute('aria-invalid');});
      if(!furniture.value){error('Выберите, какая мебель нужна.',furniture);return;}
      if(!channel){error('Выберите хотя бы один способ связи: MAX или звонок.',channels[0]);return;}
      if(furniture.value==='Другое' && !comment.value.trim()){error('Напишите в комментарии, какая мебель нужна.',comment);return;}
      if(!name.value.trim()){error('Укажите имя.',name);return;}
      if(!/^\+?[0-9 ()\u00a0\u202f-]+$/.test(phone.value.trim()) || !/^[78]\d{10}$/.test(phone.value.replace(/\D/g,''))){error('Укажите телефон РФ без букв: 11 цифр, начиная с +7 или 8.',phone);return;}
      if(!consent.checked){error(contactEmail()?'Подтвердите отдельное согласие на обработку данных.':'Ознакомьтесь с проектом согласия и отметьте галочку для подготовки локального черновика.',consent);return;}
      var email=contactEmail();
      var subject='Заявка: '+furniture.value+' — '+channel;
      var quiz=description;
      var body='Мебель: '+furniture.value+'\nСпособ связи: '+channel+'\nИмя: '+name.value.trim()+'\nТелефон: '+phone.value.trim()+
        (comment.value.trim()?'\n\nКомментарий: '+comment.value.trim():'')+(quiz?'\n\n'+quiz:'')+
        (email?'':'\n\nЛокальный черновик. Получатель не настроен; временные документы необходимо дополнить. Ознакомление с проектом согласия: отмечено.');
      contactDraft=(email?'Кому: '+email+'\nТема: '+subject+'\n\n':'')+body;
      document.getElementById('downloadContactDraft').hidden=false;
      if(!email){
        status.textContent='Черновик подготовлен на вашем устройстве. Заявка не отправлена: email получателя пока не настроен. Сохраните черновик или позвоните нам.';
        return;
      }
      var endpoint=requestEndpoint();
      if(endpoint){
        if(!requestId) requestId=newRequestId();
        var payload={requestId:requestId,name:name.value.trim(),phone:phone.value.trim(),comment:comment.value.trim(),
          furniture:furniture.value,channel:channel,quiz:quiz,
          consent:consent.checked,consentVersion:settings.consentVersion,website:form.elements.website?form.elements.website.value:''};
        sending=true;form.setAttribute('aria-busy','true');
        var fields=Array.from(form.elements),disabled=fields.map(function(field){return field.disabled;});
        fields.forEach(function(field){field.disabled=true;});
        var submit=form.querySelector('[type="submit"]');submit.textContent='Отправляем…';
        status.textContent='Отправляем заявку…';
        var controller=new AbortController(),timer=setTimeout(function(){controller.abort();},20000);
        try{
          var response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal,body:JSON.stringify(payload)});
          var answer=await response.json();
          if(!response.ok) throw new Error(answer.message || 'Не удалось отправить заявку. Попробуйте позже или позвоните нам.');
          if(answer.ok!==true || answer.requestId!==payload.requestId) throw new Error('Не удалось подтвердить отправку. Попробуйте ещё раз или позвоните нам.');
          status.textContent='Заявка отправлена на '+email+'. Мы свяжемся с вами.';
        }catch(error){
          status.textContent=error.name==='AbortError'?'Не удалось подтвердить отправку. Данные сохранены в форме; попробуйте ещё раз или позвоните нам.':(error instanceof SyntaxError || error instanceof TypeError)?'Не удалось отправить заявку. Данные сохранены в форме; попробуйте позже или позвоните нам.':error.message || 'Не удалось отправить заявку. Попробуйте позже или позвоните нам.';
        }finally{
          clearTimeout(timer);sending=false;form.removeAttribute('aria-busy');
          fields.forEach(function(field,i){field.disabled=disabled[i];});refreshContactMode();
        }
        return;
      }
      var url='mailto:'+email+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
      window.openContactDraft(url);
      status.textContent='Письмо подготовлено. Отправьте его в вашем почтовом приложении. Если приложение не открылось, сохраните черновик и отправьте его на '+email+' через свою почту.';
    });
    form.addEventListener('input',function(event){
      if(sending) return;
      if(event.target===form.elements.furniture) updateFurniture();
      if(channels.includes(event.target) && description){
        channels.forEach(field=>field.removeAttribute('aria-invalid'));
        document.getElementById('projectText').value=projectText();
        resizeProjectSummary();
      }
      requestId='';
      event.target.removeAttribute('aria-invalid');
      contactDraft='';
      document.getElementById('downloadContactDraft').hidden=true;
      document.getElementById('mainFormStatus').textContent='';
    });
  }
  var download=document.getElementById('downloadProject');
  if(download) download.addEventListener('click',function(){
    if(!description) return;
    saveText(projectText(),'mebelny-butik-48-project.txt');
  });
  var copyPhone=document.getElementById('copy-contact-phone');
  var copyStatus=document.getElementById('copy-contact-phone-status');
  var phoneLink=copyPhone?.previousElementSibling;
  if(copyStatus && phoneLink?.protocol==='tel:'){
    copyPhone.hidden=false;
    copyPhone.addEventListener('click',async function(){
      var number=phoneLink.pathname;
      try {
        await navigator.clipboard.writeText(number);
        copyStatus.textContent='Номер скопирован';
      } catch {
        copyStatus.textContent='Номер для звонка: '+number;
      }
    });
  }
  var draftDownload=document.getElementById('downloadContactDraft');
  if(draftDownload) draftDownload.addEventListener('click',function(){
    if(contactDraft) saveText(contactDraft,'mebelny-butik-48-request.txt');
  });
  var mapButton=document.getElementById('loadMap');
  var mapOff=document.getElementById('unloadMap');
  var mapPlaceholder=document.getElementById('mapPlaceholder');
  if(mapButton) mapButton.addEventListener('click',function(){
    var map=document.getElementById('map');
    if(map.querySelector('iframe')) return;
    var frame=document.createElement('iframe');
    frame.src='https://yandex.ru/map-widget/v1/?ll=39.531049%2C52.615507&z=17&mode=search&oid=193848899924&ol=biz';
    frame.title='Карта проезда: Липецк, Универсальный проезд, 9а';
    frame.allowFullscreen=true;frame.referrerPolicy='strict-origin-when-cross-origin';
    mapPlaceholder.hidden=true;
    map.appendChild(frame);
    if(mapOff) mapOff.hidden=false;
  });
  if(mapOff) mapOff.addEventListener('click',function(){
    document.querySelectorAll('#map iframe').forEach(function(frame){frame.remove();});
    mapPlaceholder.hidden=false;
    mapOff.hidden=true;
    mapButton.focus();
  });
  if(location.hash.indexOf('#project=')===0){
    try{
      var project=decodeURIComponent(location.hash.slice(9));
      history.replaceState(null,'',location.pathname+location.search+'#cta');
      window.prepareContactProject(project);
    }catch(error){history.replaceState(null,'',location.pathname+location.search+'#cta');}
  }
})();
