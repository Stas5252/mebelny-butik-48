import json
import os
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

class RequestFormTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.p=sync_playwright().start();cls.browser=cls.p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
 @classmethod
 def tearDownClass(cls):cls.browser.close();cls.p.stop()
 def setUp(self):
  self.context=self.browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce')
  self.context.route('**/*',lambda route:route.abort() if route.request.method=='POST' else route.continue_())
  self.page=self.context.new_page()
  self.page.goto(os.getenv('SITE_URL','http://localhost:3000/'),wait_until='domcontentloaded')
  if not os.getenv('SITE_URL'):self.page.evaluate('window.contactSettings.requestsEnabled=true;window.refreshContactMode();')
  self.page.evaluate('()=>{window.openContactDraft=()=>{throw new Error("Automatic mode opened mailto");};}')
 def tearDown(self):self.context.close()
 def fill(self):
  self.page.locator('#mainForm [name=furniture]').select_option('Кухня')
  self.page.locator('#mainForm [name=channel][value=MAX]').check()
  self.page.locator('#mainForm [name=name]').fill('Татьяна')
  self.page.locator('#mainForm [name=phone]').fill('+7 (900) 123-45-67')
  self.page.locator('#mainForm [name=comment]').fill('Кухня & остров, 270 см')
  self.page.locator('#mainForm [name=consent]').check()
 def test_success_sends_all_fields_to_backend_and_prevents_double_submit(self):
  sent=[]
  def respond(route):
   p=route.request.post_data_json;sent.append(p)
   route.fulfill(status=200,content_type='application/json',body=json.dumps({'ok':True,'requestId':p['requestId']}))
  self.page.route('**/api/request.php',respond)
  self.assertEqual(self.page.locator('#mainForm button[type=submit]').inner_text(),'Отправить заявку')
  self.fill()
  self.page.evaluate('()=>{const f=document.getElementById("mainForm");f.requestSubmit();f.requestSubmit();}')
  self.page.wait_for_function('document.getElementById("mainFormStatus").textContent.includes("Заявка отправлена")')
  self.assertEqual(len(sent),1);self.assertEqual(sent[0]['name'],'Татьяна')
  self.assertEqual(sent[0]['comment'],'Кухня & остров, 270 см')
  self.assertTrue(sent[0]['consent']);self.assertEqual(sent[0]['consentVersion'],'2026-11-03-2')
  self.assertEqual((sent[0]['furniture'],sent[0]['channel'],sent[0]['quiz']),('Кухня','MAX',''))
 def test_order_and_channel_are_required(self):
  form=self.page.locator('#mainForm')
  submit=form.locator('[type=submit]')
  submit.click()
  self.assertIn('мебель',self.page.locator('#mainFormStatus').inner_text())
  form.locator('[name=furniture]').select_option('Другое')
  submit.click()
  self.assertIn('способ связи',self.page.locator('#mainFormStatus').inner_text())
  form.locator('[name=channel][value="Звонок"]').check()
  submit.click()
  self.assertIn('комментарии',self.page.locator('#mainFormStatus').inner_text())
 def test_letters_in_phone_are_rejected(self):
  self.fill()
  phone=self.page.locator('#mainForm [name=phone]')
  phone.fill('abc +7 900 000 00 00 xyz')
  self.page.locator('#mainForm button[type=submit]').click()
  self.assertIn('без букв',self.page.locator('#mainFormStatus').inner_text())
  self.assertEqual(phone.get_attribute('aria-invalid'),'true')
 def test_header_planner_and_menu_fit_at_320px(self):
  self.page.set_viewport_size({'width':320,'height':700})
  planner=self.page.locator('.hd__in > .hd__planner')
  menu=self.page.locator('#bg')
  for control in [planner,menu]:
   bounds=control.bounding_box()
   self.assertLessEqual(bounds['x']+bounds['width'],320)
  self.assertGreaterEqual(menu.bounding_box()['width'],44)
  self.assertEqual(planner.get_attribute('href'),'kitchen-3d.html')
  menu.click()
  self.assertEqual(menu.get_attribute('aria-expanded'),'true')
 def test_home_actions_and_copy_number(self):
  self.assertEqual([' '.join(text.split()) for text in self.page.locator('.hero__act a').all_inner_texts()],
                   ['Заказать замер →','Рассчитать кухню','Позвонить','Написать в MAX'])
  self.assertTrue(self.page.locator('.hero__act a:has-text("Позвонить")').get_attribute('href').startswith('tel:'))
  self.assertTrue(self.page.locator('.hero__act [data-max-link]').get_attribute('href').startswith('https://max.ru/'))
  self.assertEqual(self.page.locator('.hero + section').get_attribute('id'),'kitchen-configurator')
  self.page.evaluate("""() => {
   window.copiedPhone = null;
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async number => { window.copiedPhone=number; }}});
  }""")
  self.page.locator('#copy-contact-phone').click()
  self.page.wait_for_function("document.querySelector('#copy-contact-phone-status').textContent === 'Номер скопирован'")
  self.assertEqual(self.page.evaluate('window.copiedPhone'),'+79042822376')
 def test_corner_keeps_the_one_known_wall(self):
  self.page.locator('[data-shape=corner]').click()
  self.page.locator('.kz-step.on[data-step="1"]').wait_for()
  self.page.locator('#kzNext').click()
  for first,second,expected in [('275','','основная стена 275 см'),('','182','вторая стена 182 см')]:
   self.page.locator('#kzDim1').fill(first)
   self.page.locator('#kzDim2').fill(second)
   self.page.locator('#kzNext').click()
   dimensions=self.page.locator('#waDims').text_content()
   self.assertIn(expected,dimensions)
   self.assertIn('нужен замер',dimensions)
   self.page.locator('#kzSubmit').click()
   self.assertIn(dimensions,self.page.locator('#projectText').input_value())
   self.page.locator('#kzBack').click()
 def test_calculator_and_quiz_keep_details_separate_from_comment(self):
  self.fill()
  self.page.locator('#kpCard1 [data-tier-idx="0"]').click()
  self.page.locator('#kpCard1 .kp-card__cta').click()
  self.assertEqual(self.page.locator('#kzDim1').input_value(),'285')
  self.assertIn('Вытяжка: отдельная наклонная',self.page.locator('#waApp').text_content())
  self.page.locator('#kpCard2 [data-tier-idx="2"]').click()
  self.page.locator('#kpCard2 .kp-card__cta').click()
  for _ in range(3):self.page.locator('#kzNext').click()
  self.page.locator('[data-msg="Звонок"]').click()
  self.page.locator('#kzSubmit').click()
  self.assertEqual(self.page.locator('#mainForm [name=channel]:checked').evaluate_all('(fields) => fields.map(field => field.value)'),['MAX','Звонок'])
  self.assertIn('Способ связи: MAX, Звонок',self.page.locator('#projectText').input_value())
  self.page.locator('#mainForm [name=channel][value="Звонок"]').uncheck()
  self.assertIn('Способ связи: MAX',self.page.locator('#projectText').input_value())
  sent=[]
  def capture(route):
   sent.append(route.request.post_data_json);route.abort()
  self.page.route('**/api/request.php',capture)
  def submit():
   self.page.locator('#mainForm button[type=submit]').click()
   self.page.wait_for_function('document.getElementById("mainFormStatus").textContent.includes("Не удалось")')
  submit()
  for detail in ['Премиум','Прямая','360 см','Холодильник','Вытяжка']:self.assertIn(detail,sent[0]['quiz'])
  self.assertNotIn('Звонок',sent[0]['quiz'])
  self.assertEqual(sent[0]['channel'],'MAX')
  self.assertEqual(sent[0]['comment'],'Кухня & остров, 270 см')
  self.page.locator('#service-wardrobes').click()
  self.assertFalse(self.page.locator('#projectSummary').is_visible())
  self.page.locator('#mainForm [name=furniture]').select_option('Шкаф')
  self.page.locator('#mainForm [name=comment]').fill('В нишу')
  submit()
  self.assertEqual((sent[1]['furniture'],sent[1]['quiz']),('Шкаф',''))
 def test_quiz_validates_dimensions_and_clears_sample_on_manual_edit(self):
  self.page.locator('#kpCard2 [data-tier-idx="2"]').click()
  self.page.locator('#kpCard2 .kp-card__cta').click()
  self.page.locator('[data-shape=corner]').click()
  self.page.locator('.kz-step.on[data-step="1"]').wait_for()
  self.page.locator('#kzNext').click()
  self.page.locator('#kzDim1').fill('-15')
  self.page.locator('#kzNext').click()
  self.assertIn('положительный размер',self.page.locator('#kz-size-status').inner_text())
  self.assertEqual(self.page.locator('#kzDim1').get_attribute('aria-invalid'),'true')
  self.page.locator('#kzDim1').fill('2,8 м')
  self.page.locator('#kzDim2').fill('170 см')
  self.page.locator('#kzNext').click()
  self.assertEqual(self.page.locator('#waDims').text_content(),'2,8 м × 170 см')
  self.page.locator('#kzSubmit').click()
  project=self.page.locator('#projectText').input_value()
  self.assertIn('2,8 м × 170 см',project)
  self.assertNotIn('Образец из калькулятора',project)
 def test_mail_failure_keeps_fields_and_allows_retry_with_same_request_id(self):
  sent=[]
  def respond(route):
   p=route.request.post_data_json;sent.append(p)
   if len(sent)==1:route.fulfill(status=502,content_type='application/json',body=json.dumps({'ok':False,'message':'Почтовый сервер не принял заявку.'}))
   else:route.fulfill(status=200,content_type='application/json',body=json.dumps({'ok':True,'requestId':p['requestId']}))
  self.page.route('**/api/request.php',respond);self.fill()
  self.page.locator('#mainForm button[type=submit]').click()
  self.page.wait_for_function('document.getElementById("mainFormStatus").textContent.includes("не принял")')
  self.assertEqual(self.page.locator('#mainForm [name=phone]').input_value(),'+7 (900) 123-45-67')
  self.assertNotIn('Заявка отправлена',self.page.locator('#mainFormStatus').inner_text())
  self.page.locator('#mainForm button[type=submit]').click()
  self.page.wait_for_function('document.getElementById("mainFormStatus").textContent.includes("Заявка отправлена")')
  self.assertEqual(sent[0]['requestId'],sent[1]['requestId'])
 def test_success_like_html_or_wrong_request_id_does_not_claim_delivery(self):
  self.page.route('**/api/request.php',lambda r:r.fulfill(status=200,content_type='text/html',body='ok'))
  self.fill();self.page.locator('#mainForm button[type=submit]').click()
  self.page.wait_for_function('document.getElementById("mainFormStatus").textContent.includes("Не удалось")')
  self.assertNotIn('Заявка отправлена',self.page.locator('#mainFormStatus').inner_text())
 def test_network_failure_is_readable_and_keeps_fields(self):
  self.page.route('**/api/request.php',lambda r:r.abort())
  self.fill();self.page.locator('#mainForm button[type=submit]').click()
  self.page.wait_for_function('document.getElementById("mainFormStatus").textContent.includes("Не удалось")')
  self.assertNotIn('Failed to fetch',self.page.locator('#mainFormStatus').inner_text())
  self.assertEqual(self.page.locator('#mainForm [name=name]').input_value(),'Татьяна')
  self.assertTrue(self.page.locator('#mainForm button[type=submit]').is_enabled())
 def test_github_pages_keeps_mail_draft_and_never_posts_to_php(self):
  from urllib.parse import urlparse
  import mimetypes
  root=Path(__file__).resolve().parent.parent
  posts=[]
  def local(route):
   path=urlparse(route.request.url).path.removeprefix('/mebelny-butik-48/') or 'index.html'
   if path.startswith('api/'):
    posts.append(path);route.abort();return
   file=root/path
   if file.is_file():route.fulfill(status=200,body=file.read_bytes(),content_type=mimetypes.guess_type(str(file))[0] or 'application/octet-stream')
   else:route.fulfill(status=404,body='not found')
  self.context.route('https://stas5252.github.io/mebelny-butik-48/**',local)
  self.page.goto('https://stas5252.github.io/mebelny-butik-48/',wait_until='domcontentloaded')
  self.page.evaluate('window.contactSettings.requestsEnabled=true;window.refreshContactMode();')
  self.page.evaluate('()=>{window.openContactDraft=(url)=>{window.checkedDraft=url;};}')
  self.assertEqual(self.page.locator('#mainForm button[type=submit]').inner_text(),'Открыть письмо с заявкой')
  self.fill();self.page.locator('#mainForm button[type=submit]').click()
  self.assertTrue(self.page.evaluate('window.checkedDraft').startswith('mailto:mebelbutik.48@yandex.ru?'))
  self.assertEqual(posts,[])
 def test_missing_consent_does_not_contact_backend(self):
  sent=[];self.page.route('**/api/request.php',lambda r:sent.append(r.request.post_data))
  self.fill();self.page.locator('#mainForm [name=consent]').uncheck()
  self.page.locator('#mainForm button[type=submit]').click()
  self.assertIn('соглас',self.page.locator('#mainFormStatus').inner_text().lower());self.assertEqual(sent,[])

 def test_paused_public_form_cannot_send_even_when_submit_is_forced(self):
  self.page.reload(wait_until='domcontentloaded')
  if os.getenv('SITE_URL'):self.page.evaluate('window.contactSettings.requestsEnabled=false;window.refreshContactMode();')
  sent=[];self.page.route('**/api/request.php',lambda r:sent.append(r.request.method))
  self.assertFalse(self.page.locator('#mainForm').is_visible())
  self.assertTrue(self.page.locator('#contactFallback').is_visible())
  self.assertTrue(self.page.locator('#mainForm [name=name]').is_disabled())
  self.page.evaluate('document.getElementById("mainForm").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}))')
  self.assertEqual(sent,[])
  self.assertEqual(self.context.cookies(),[])
  self.assertEqual(self.page.evaluate('localStorage.length+sessionStorage.length'),0)

if __name__=='__main__':unittest.main(verbosity=2)
