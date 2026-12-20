import base64
import json
import os
import re
import struct
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class KitchenPlannerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def guarded_page(self, context):
        context.route('**/*', lambda route: route.abort() if route.request.method == 'POST' else route.fallback())
        return context.new_page()

    def open_planner(self, context, first_visit=False):
        page = self.guarded_page(context)
        if not first_visit:
            page.add_init_script("sessionStorage.setItem('mb48-kitchen-project-v1-opened','1')")
        # Only the local development configuration needs requests enabled.
        def settings(route):
            response = route.fetch()
            route.fulfill(
                response=response,
                body=response.text().replace('requestsEnabled: false', 'requestsEnabled: true'),
            )
        if not os.getenv('PLANNER_URL'):
            page.route('**/js/contact-settings.js*', settings)
        page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'))
        expect(page.locator('#plan [data-module]')).to_have_count(12)
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
        return page

    def load_project(self, page, modules, layout='line', width=3600, features=None, depth=3000):
        project = dict(layout=layout, width=width, depth=depth, height=2700, modules=modules, features=features or [])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url.split("?")[0]}?project={code}')

    def test_free_pose_drag_rotation_and_round_trip(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960}, accept_downloads=True)
        self.addCleanup(context.close)
        page = self.open_planner(context, first_visit=True)
        page.get_by_role('button', name='Как начать', exact=True).click()
        page.once('dialog', lambda dialog: dialog.accept())
        page.locator('#guide-empty').click()
        expect(page.locator('#plan [data-module]')).to_have_count(0)
        self.load_project(page, [dict(id=1,type='dishwasher',row='back',start=600,width=450)])
        def point(x, z):
            return page.locator('#plan').evaluate("""(svg,[x,z]) => {
                const p = new DOMPoint(x,z).matrixTransform(svg.getScreenCTM());
                return [p.x,p.y];
            }""", [x,z])
        stored = 'JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules'
        page.mouse.move(*point(825,300))
        page.mouse.down()
        page.mouse.move(*point(1425,1550), steps=7)
        expect(page.locator('#plan [data-placement-preview]')).to_be_visible()
        page.mouse.up()
        self.assertEqual(page.evaluate(stored+'[0].row'), 'free')
        pose = page.evaluate(stored+'[0].pose')
        self.assertAlmostEqual(pose['x'], 1425, delta=8)
        self.assertAlmostEqual(pose['z'], 1550, delta=8)
        page.locator('#quick-turn').click()
        self.assertEqual(page.evaluate(stored+'[0].pose.angle'), 90)
        page.locator('#quick-size').click()
        expect(page.locator('#footprint-size')).to_contain_text('600 × 450')
        page.locator('#module-angle').fill('35')
        page.locator('#module-angle').press('Tab')
        self.assertEqual(page.evaluate(stored+'[0].pose.angle'), 35)
        page.locator('#undo').click()
        self.assertEqual(page.evaluate(stored+'[0].pose.angle'), 90)
        page.evaluate("Object.defineProperty(navigator, 'clipboard', {value: undefined})")
        page.locator('#share').click()
        expect(page.locator('#share-url')).to_be_visible()
        link = page.locator('#share-url').input_value()
        other = self.guarded_page(context)
        other.goto(link)
        expect(other.locator('#plan [data-module="1"] rect[transform]')).to_have_attribute('transform', re.compile(r'rotate\(-90 '))
        self.assertEqual(other.evaluate(stored+'[0].pose'), {**pose, 'angle':90})
        other.close()
        with page.expect_download() as saved:
            page.locator('#save-file').click()
        with page.expect_download() as spec:
            page.locator('#spec-file').click()
        self.assertIn(f'X {pose["x"]} · Z {pose["z"]} мм · 90°', spec.value.path().read_text(encoding='utf-8-sig'))
        page.locator('[data-action=empty]').first.evaluate('b => {window.confirm = () => true; b.click()}')
        page.locator('#project-file').set_input_files(saved.value.path())
        expect(page.locator('#plan [data-module="1"]')).to_be_visible()
        self.assertEqual(page.evaluate(stored+'[0].pose'), {**pose, 'angle':90})

    def test_clicked_module_position_survives_mouse_hover_until_install(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [])
        page.locator('#view2d').click()
        page.locator('[data-tab=modules]').click()
        page.locator('#search').fill('ПММ')
        page.locator('#place-manually').check()
        page.locator('[data-add=dishwasher]').click()
        points = page.locator('#plan').evaluate("""svg => [1250,2400].map(x => {
            const p = new DOMPoint(x,1500).matrixTransform(svg.getScreenCTM());
            return [p.x,p.y];
        })""")
        page.mouse.click(*points[0])
        expect(page.locator('#placement-name')).to_contain_text('X 1250')
        page.mouse.move(*points[1])
        page.locator('#confirm-placement').click()
        project = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertAlmostEqual(project['modules'][0]['pose']['x'],1250,delta=5)

    def test_room_resize_keeps_automatic_opening_size_and_names_blockers(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='free',start=0,width=900,pose=dict(x=3500,z=1300,angle=0)),
            dict(id=2,type='sink',row='free',start=0,width=900,pose=dict(x=1900,z=1300,angle=0)),
        ],width=4000,depth=3200,features=[dict(type='window',wall='left',start=1920,width=1080,
                                    height=1120,sill=1060,depth=0,automatic=True)])
        page.locator('[data-tab=room]').click()
        page.locator('.room-details summary').click()
        page.locator('#room-depth').fill('2800')
        page.locator('#room-depth').press('Tab')
        expect(page.locator('#feature-0-width')).to_have_value('1080')
        expect(page.locator('#feature-0-start')).to_have_value('1720')
        expect(page.locator('#editor-message')).to_contain_text('Окно')
        page.locator('#room-width').fill('2400')
        page.locator('#room-width').press('Tab')
        expect(page.locator('#room-width')).to_have_value('4000')
        expect(page.locator('#editor-message')).to_contain_text('Тумба')
        expect(page.locator('#editor-message')).to_contain_text('мешает')
        page.locator('#room-width').fill('3300')
        page.locator('#room-width').press('Tab')
        project = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(project['modules'][0]['pose']['x'],2850)
        expect(page.locator('#editor-message')).to_contain_text('перемещено модулей: 1')

    def test_new_kitchen_resets_the_project_and_undo_restores_it(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        stored = "JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))"
        code = base64.urlsafe_b64encode(json.dumps(dict(
            layout='u',width=4200,depth=3500,height=2900,finish={'color':'blue'},notes=['Сохранить'],
            modules=[dict(id=1,type='base',row='back',start=600,width=600)],
            features=[dict(type='door',wall='front',start=500,width=800,height=2000,sill=0,depth=0)],
            utilities=[dict(type='water',wall='back',start=550,height=500)],
        )).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        before = page.evaluate(stored)
        self.assertEqual(before['notes'],['Сохранить'])
        page.locator('#view3d').click()
        page.once('dialog', lambda dialog: dialog.dismiss())
        page.locator('#empty').click()
        self.assertEqual(page.evaluate(stored),before)
        page.once('dialog', lambda dialog: dialog.accept())
        page.locator('#empty').click()
        expect(page.locator('#view2d')).to_have_attribute('aria-pressed','true')
        empty = page.evaluate(stored)
        self.assertEqual([empty[k] for k in ['layout','width','depth','height','modules']],['line',3000,3000,2700,[]])
        self.assertNotEqual(empty['finish']['color'],before['finish']['color'])
        self.assertEqual([f['type'] for f in empty['features']],['window','door'])
        for field in ('notes','utilities','sample','walls'):
            self.assertFalse(empty.get(field))
        page.locator('#undo').click()
        self.assertEqual(page.evaluate(stored),before)
        page.get_by_role('button',name='Как начать',exact=True).click()
        page.once('dialog', lambda dialog: dialog.accept())
        page.locator('#guide-empty').click()
        self.assertEqual(page.evaluate(stored),empty)

    def test_drag_free_base_to_back_wall_reattaches_only_when_aligned(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='free',start=0,width=600,pose=dict(x=1300,z=1300,angle=0)),
        ])
        page.locator('#view2d').click()
        stored = "JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules[0]"
        def drag(x,z):
            m = page.evaluate(stored)
            a,b = page.locator('#plan').evaluate("""(svg,points) => points.map(([x,z]) => {
                const p = new DOMPoint(x,z).matrixTransform(svg.getScreenCTM());
                return [p.x,p.y];
            })""", [[m['pose']['x'],m['pose']['z']],[x,z]])
            page.mouse.move(*a)
            page.mouse.down()
            page.mouse.move(*b,steps=7)
            page.mouse.up()
        drag(1300,800)
        self.assertEqual(page.evaluate(stored)['row'],'free')
        drag(1300,375)
        part = page.evaluate(stored)
        self.assertEqual(part['row'],'back')
        self.assertNotIn('pose',part)
        self.assertAlmostEqual(part['start'],1000,delta=8)

    def test_catalog_row_add_skips_free_module_at_first_slot(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='free',start=0,width=600,pose=dict(x=350,z=305,angle=0)),
        ])
        page.locator('[data-tab=modules]').click()
        page.locator('#search').fill('ПММ')
        page.locator('[data-add=dishwasher]').click()
        project = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(len(project['modules']),2)
        self.assertGreaterEqual(project['modules'][1]['start'],650)
        expect(page.locator('#notice')).to_contain_text('Добавлено:')
        expect(page.locator('#viewport #move-hint')).to_contain_text('Перетащите модуль')
        expect(page.locator('#viewport #move-hint')).to_be_visible()
        expect(page.locator('#viewport #move-hint')).to_be_hidden(timeout=6000)

    def test_wall_snap_stays_free_when_attachment_would_block_a_corner(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page,[
            dict(id=1,type='base',row='back',start=600,width=600),
            dict(id=2,type='base',row='free',start=0,width=450,pose=dict(x=250,z=300,angle=0)),
            dict(id=3,type='base',row='free',start=0,width=600,pose=dict(x=1400,z=900,angle=90)),
        ],layout='corner')
        page.locator('#view2d').click()
        page.locator('#plan [data-module="3"]').press('Enter')
        a,b = page.locator('#plan').evaluate("""svg => [[1400,900],[300,900]].map(([x,z]) => {
            const p = new DOMPoint(x,z).matrixTransform(svg.getScreenCTM()); return [p.x,p.y];
        })""")
        page.mouse.move(*a)
        page.mouse.down()
        page.mouse.move(*b,steps=8)
        page.mouse.up()
        expect(page.locator('#plan [data-corner-unit]')).to_have_count(0)
        part = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules.find(m=>m.id===3)")
        self.assertEqual(part['row'],'free')
        self.assertAlmostEqual(part['pose']['x'],300,delta=5)

    def test_catalog_add_finds_island_slot_clear_of_worktop_overhang(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page,[
            *[dict(id=i+1,type='base',row='back',start=i*900,width=900) for i in range(4)],
            dict(id=5,type='base',row='free',start=0,width=600,pose=dict(x=900,z=2440,angle=0)),
        ],layout='island')
        page.locator('[data-tab=modules]').click()
        page.locator('#search').fill('ПММ')
        page.locator('[data-add=dishwasher]').click()
        project = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(len(project['modules']),6)
        self.assertEqual(project['modules'][-1]['row'],'island')
        island_origin = (project['width'] - min(2400,project['width']-1400)) / 2
        self.assertGreaterEqual(island_origin + project['modules'][-1]['start'] - 20,1200)

    def test_free_bases_snap_and_block_overlap_but_allow_upper_above(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='sink',row='free',start=0,width=600,pose=dict(x=1300,z=1500,angle=0)),
            dict(id=2,type='base',row='free',start=0,width=600,pose=dict(x=2200,z=1500,angle=0)),
            dict(id=3,type='cabinet',row='free',start=0,width=600,pose=dict(x=1300,z=1500,angle=30)),
        ])
        expect(page.locator('#plan [data-free-worktop]')).to_have_count(0)
        start, end = page.locator('#plan').evaluate("""svg => [2200,1980].map(x => {
            const p = new DOMPoint(x,1500).matrixTransform(svg.getScreenCTM());
            return [p.x,p.y];
        })""")
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(*end, steps=7)
        expect(page.locator('#drag-feedback')).to_contain_text('Привязка к краю')
        page.mouse.up()
        expect(page.locator('#plan [data-free-worktop]')).to_have_count(1)
        page.locator('#plan [data-module="3"]').press('Enter')
        expect(page.locator('#mounting-warning')).to_contain_text('нужна опора')
        page.locator('#plan [data-module="2"]').press('Enter')
        page.locator('#module-angle').fill('45')
        page.locator('#module-angle').press('Tab')
        expect(page.locator('#notice')).to_contain_text('мешает')
        expect(page.locator('#plan [data-free-worktop]')).to_have_count(1)

    def test_home_and_phone_available_without_javascript(self):
        context = self.browser.new_context(java_script_enabled=False, viewport={'width': 360, 'height': 640})
        self.addCleanup(context.close)
        page = self.guarded_page(context)
        page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'))
        expect(page.locator('#startup noscript p')).to_be_visible()
        expect(page.locator('#startup span')).to_be_hidden()
        page.locator('#startup a[href="./"]').click(trial=True, timeout=3000)
        page.locator('footer a[href="tel:+79042822376"]').click(trial=True, timeout=3000)

    def test_lock_new_cabinet_depth_and_handle_orientation(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=600,width=600),
            dict(id=2,type='drawers',row='back',start=1800,width=600)
        ])
        page.locator('#dismiss-hint').click()
        stored = 'JSON.parse(localStorage.getItem("mb48-kitchen-project-v1"))'
        page.locator('#plan [data-module="1"]').click()
        page.locator('#lock-module').click()
        self.assertEqual(page.locator('#lock-module').inner_text(),'Открепить')
        a = page.locator('#plan [data-module="1"]').bounding_box()
        page.mouse.move(a['x']+a['width']/2,a['y']+a['height']/2)
        page.mouse.down()
        page.mouse.move(a['x']+a['width']*3,a['y']+a['height']/2,steps=8)
        page.mouse.up()
        page.locator('#move-next').click()
        page.locator('#remove').click()
        self.assertIn('закреплён',page.locator('#editor-message').inner_text())
        locked = page.evaluate(stored+'.modules.find(m=>m.id===1)')
        self.assertEqual((locked['start'],locked['locked']),(600,True))
        # The lock survives a project link.
        page.locator('#share').click()
        expect(page.locator('#share-url')).to_be_visible()
        link = page.locator('#share-url').input_value()
        other = self.guarded_page(context)
        other.goto(link)
        other.wait_for_function(stored+'?.modules.some(m=>m.id===1&&m.locked)')
        other.close()
        page.locator('#lock-module').click()
        page.locator('#move-next').click()
        self.assertEqual(page.evaluate(stored+'.modules.find(m=>m.id===1).start'),650)

        page.locator('#lowerDepth').select_option('500',force=True)
        page.locator('#grip').select_option('vertical',force=True)
        page.locator('#corpus').select_option('white',force=True)
        page.locator('#plinthHeight').select_option('150',force=True)
        page.locator('#topThickness').select_option('60',force=True)
        self.assertEqual(page.evaluate(stored+'.finish.plinthHeight'),'150')
        page.locator('#edge').select_option('light',force=True)
        self.assertEqual(page.evaluate(stored+'.finish.edge'),'light')
        self.assertEqual(page.evaluate(stored+'.finish.corpus'),'white')
        count = page.evaluate(stored+'.modules.length')
        page.evaluate("document.querySelector('[data-add=\"base\"]').click()")
        page.wait_for_function(stored+'.modules.length==='+str(count+1))
        added = page.evaluate(stored+'.modules.at(-1)')
        self.assertEqual(added['depth'],500)
        self.assertEqual(page.evaluate(stored+'.modules.find(m=>m.id===2).depth'),None)
        self.assertEqual(page.evaluate(stored+'.finish.grip'),'vertical')
        errors = []
        page.on('pageerror',errors.append)
        page.locator('#view3d').click()
        page.wait_for_function("document.querySelector('#view3d').getAttribute('aria-pressed')==='true'")
        page.wait_for_timeout(500)
        self.assertEqual(errors,[])

    def test_view_menus_materials_spec_notes_and_model_export(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=0,width=600),
            dict(id=2,type='cabinet',row='back',start=0,width=600)
        ])
        page.locator('#dismiss-hint').click()
        page.wait_for_selector('#view3d:not([disabled])', timeout=60000)
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth'), 1440)
        page.locator('#menu-view summary').click()
        page.locator('[data-display=numbers]').check()
        page.locator('[data-display=contour][value=ghost]').check()
        page.locator('[data-display=dims][value=all]').check()
        expect(page.locator('#measures [data-number]')).to_have_count(2)
        expect(page.locator('#measures [data-measure=depth]')).to_have_count(2)
        page.locator('[data-display=dims][value=none]').check()
        expect(page.locator('#measures [data-measure]')).to_have_count(0)
        page.locator('#menu-filter summary').click()
        page.locator('[data-hide=upper]').uncheck()
        expect(page.locator('#measures [data-number]')).to_have_count(1)
        page.locator('#menu-projection summary').click()
        page.locator('#menu-projection [data-camera=wall-left]').click()
        expect(page.locator('#menu-projection [data-camera=wall-left]')).to_have_attribute('aria-pressed', 'true')
        page.locator('#menu-more summary').click()
        page.locator('#menu-more [data-info=materials]').click()
        expect(page.locator('#info')).to_contain_text('Столешница')
        expect(page.locator('#info')).to_contain_text('0,6 п. м')
        page.keyboard.press('Escape')
        page.locator('#menu-more summary').click()
        page.locator('#menu-more [data-info=spec]').click()
        expect(page.locator('#info tr')).to_have_count(3)
        expect(page.locator('#info td svg')).to_have_count(2)
        page.keyboard.press('Escape')
        page.locator('#menu-more summary').click()
        page.locator('#menu-more [data-info=notes]').click()
        page.locator('#note-text').fill('Розетка под вытяжку')
        page.locator('#info .primary').click()
        expect(page.locator('#note-list li')).to_have_count(1)
        page.locator('#note-text').fill('100%20\n=1+1')
        page.locator('#info .primary').click()
        expect(page.locator('#note-list li')).to_have_count(2)
        page.locator('#note-text').fill('50%')
        page.locator('#info .primary').click()
        expect(page.locator('#note-list li')).to_have_count(3)
        for _ in range(12):
            page.locator('#note-text').fill('я'*300)
            page.locator('#info .primary').click()
        count = page.locator('#note-list li').count()
        self.assertGreater(count, 6)
        self.assertLess(count, 3 + 12)
        page.keyboard.press('Escape')
        with page.expect_download() as saved:
            page.locator('#save-file').click()
        code = json.loads(Path(saved.value.path()).read_text())['project']
        saved_notes = json.loads(base64.urlsafe_b64decode(code + '==='))[15]
        self.assertEqual(saved_notes[:3], ['Розетка под вытяжку', '100%20 =1+1', '50%'])
        for kind, head in (('obj', b'# '), ('glb', b'glTF'), ('gltf', b'{'), ('dae', b'<?xml')):
            page.locator('#menu-more summary').click()
            with page.expect_download() as model:
                page.locator(f'#menu-more [data-model={kind}]').click()
            data = Path(model.value.path()).read_bytes()
            self.assertTrue(data.startswith(head))
            self.assertGreater(len(data), 20000)
        page.locator('#menu-view summary').click()
        page.locator('[data-display=review]').check()
        page.keyboard.press('Escape')
        page.locator('#view2d').click()
        page.locator('#plan [data-module="2"]').click()
        expect(page.locator('#quick-edit')).to_be_hidden()
        start = "JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules.find(m=>m.id===2).start"
        before = page.evaluate(start)
        box = page.locator('#plan [data-module="2"]').bounding_box()
        page.mouse.move(box['x']+box['width']/2, box['y']+box['height']/2)
        page.mouse.down()
        page.mouse.move(box['x']+box['width']/2+200, box['y']+box['height']/2, steps=5)
        page.mouse.up()
        self.assertEqual(page.evaluate(start), before)
        other = context.new_page()
        other.goto(page.url.split('#')[0]+'#project='+code)
        other.locator('#estimate [data-info=notes]').click()
        expect(other.locator('#note-list li').first).to_have_text(re.compile('Розетка под вытяжку'))
        expect(other.locator('#note-list li').nth(1)).to_contain_text('100%20 =1+1')
        expect(other.locator('#note-list li').nth(2)).to_contain_text('50%')
        expect(other.locator('#note-list li')).to_have_count(count)
        self.assertEqual(errors, [])

    def test_blender_collection_in_scene_and_shared_project(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.watch_scene(page)
        page.wait_for_function("kitchenScene.getObjectByName('herbs') && kitchenScene.getObjectByName('tap_steel')")
        page.locator('[data-tab=objects]').click()
        expect(page.locator('#object-grid button')).to_have_count(15)
        page.locator('#object-module').select_option('1')
        page.locator('[data-object=espresso]').click()
        for family, option in [('basin','double'), ('tap','flex'), ('handles','wood'), ('pendant','opal')]:
            page.locator('#object-family').select_option(family)
            page.locator(f'[data-object={option}]').click()
        page.wait_for_function("['espresso','double','tap_flex','wood','opal'].every(k => kitchenScene.getObjectByName(k))")
        with page.expect_download() as saved:
            page.locator('#save-file').click()
        code = json.loads(Path(saved.value.path()).read_text())['project']
        other = self.guarded_page(context)
        other.goto(page.url.split('#')[0]+'#project='+code)
        other.locator('[data-tab=objects]').click()
        other.locator('#object-module').select_option('1')
        expect(other.locator('[data-object=espresso]')).to_have_attribute('aria-pressed','true')
        expect(other.locator('#basin')).to_have_value('double')
        other.locator('#object-remove').click()
        expect(other.locator('[data-object=espresso]')).to_have_attribute('aria-pressed','false')
        page.locator('#view2d').click()
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').first.click()
        page.locator('#quick-type').select_option('sink')
        page.wait_for_function("""() => {
            const m = JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules.find(m => m.id===1);
            return m.type === 'sink' && !m.prop;
        }""")

    def test_missing_blender_file_keeps_3d_available(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        context.route('**/kitchen-models.glb*', lambda route: route.abort())
        page = self.open_planner(context)
        self.watch_scene(page)
        expect(page.locator('#object-status')).to_contain_text('упрощённая кухня')
        expect(page.locator('#scene canvas')).to_be_visible()

    def test_import_legacy_uri_notes_before_applying_length_limit(self):
        from urllib.parse import quote
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        note = 'Замер окна и стены. ' * 10
        ascii_note = 'Oak and ash ' * 24 + 'end'
        self.assertGreater(len(quote(ascii_note)), 300)
        notes = [quote(note), '100%20', '50%', 'oak%20finish', quote(ascii_note)]
        data = ['line', 3600, 3000, 2700, {}, ''] + [None]*9 + [notes]
        code = base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip('=')
        page.goto(page.url.split('#')[0]+'#project='+code)
        page.locator('#estimate [data-info=notes]').click()
        expect(page.locator('#note-list li').first).to_contain_text(note.strip())
        expect(page.locator('#note-list li').nth(1)).to_contain_text('100%20')
        expect(page.locator('#note-list li').nth(2)).to_contain_text('50%')
        expect(page.locator('#note-list li').nth(3)).to_contain_text('oak%20finish')
        expect(page.locator('#note-list li').nth(4)).to_contain_text(ascii_note)

    def test_cabinet_turns_in_place_keeps_price_and_survives_share_link(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=0,width=600),
            dict(id=2,type='base',row='back',start=1200,width=800),
            dict(id=3,type='cabinet',row='back',start=0,width=600)
        ])
        cabinet = "JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules.find(m=>m.id===2)"
        before = page.locator('#top-total').inner_text()
        page.locator('#dismiss-hint').click()
        page.locator('#plan [data-module="3"]').click()
        expect(page.locator('#turn-module')).to_be_visible()
        page.locator('#plan [data-module="2"]').click()
        page.locator('#turn-module').click()
        page.wait_for_function(cabinet+'.turn===90')
        turned = page.evaluate(cabinet)
        self.assertEqual((turned['width'],turned['depth'],turned['start']),(600,800,1200))
        self.assertEqual(page.locator('#top-total').inner_text(),before)
        self.assertEqual(page.locator('#module-width').input_value(),'800')
        self.assertEqual(page.locator('#plan [data-module="2"] [data-front]').count(),1)
        page.locator('#share').click()
        expect(page.locator('#share-url')).to_be_visible()
        other = self.guarded_page(context)
        other.goto(page.locator('#share-url').input_value())
        other.wait_for_function(cabinet+'?.turn===90')
        other.close()
        errors = []
        page.on('pageerror',errors.append)
        page.locator('#view3d').click()
        page.wait_for_function("document.querySelector('#view3d').getAttribute('aria-pressed')==='true'")
        page.wait_for_timeout(500)
        self.assertEqual(errors,[])
        page.locator('#view2d').click()
        for turn in (180,270):
            page.locator('#turn-module').click()
            page.wait_for_function(cabinet+'.turn==='+str(turn))
        page.locator('#turn-module').click()
        page.wait_for_function('!'+cabinet+'.turn')
        self.assertEqual(page.evaluate(cabinet),dict(id=2,type='base',row='back',start=1200,width=800))

    def test_upper_and_island_turns_keep_dimensions_and_rotate_sink_cutout(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        modules = [
            dict(id=1,type='cabinet',row='back',start=1200,width=800,depth=400,height=840),
            dict(id=2,type='sink',row='island',start=400,width=800),
            dict(id=3,type='base',row='island',start=1300,width=600),
            dict(id=4,type='base',row='back',start=1200,width=800),
        ]
        self.load_project(page,modules,layout='island')
        page.locator('#dismiss-hint').click()
        stored = "JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules"
        before = page.locator('#top-total').inner_text()
        top = page.locator('#plan [data-island-worktop]')
        turn = page.locator('#turn-module')
        page.locator('#plan [data-module="1"]').click()
        turn.click()
        self.assertEqual(page.locator('#top-total').inner_text(),before)
        expect(page.locator('#quick-dimensions')).to_have_text('800 × 840 × 400 мм')
        front = page.locator('#plan [data-module="1"] [data-front]')
        expect(front).to_have_attribute('x','1552')
        expect(front).to_have_attribute('height','720')
        page.locator('#plan [data-module="2"]').click()
        turn.click()
        expect(page.locator('#plan [data-module="2"] [data-front]')).to_have_attribute('x','1116')
        expect(top).to_have_attribute('height','1070')
        expect(top).to_have_attribute('width','1540')
        expect(page.locator('#quick-dimensions')).to_have_text('800 × 888 × 600 мм')
        rotated = [dict(modules[0],width=400,depth=800,turn=90),
                   dict(modules[1],width=600,depth=800,turn=90),*modules[2:]]
        self.assertEqual(page.evaluate(stored),rotated)
        page.locator('#share').click()
        expect(page.locator('#share-url')).to_be_visible()
        fresh = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(fresh.close)
        other = self.guarded_page(fresh)
        other.add_init_script("sessionStorage.setItem('mb48-kitchen-project-v1-opened','1')")
        other.goto(page.locator('#share-url').input_value())
        expect(other.locator('#plan [data-island-worktop]')).to_have_attribute('height','1070')
        self.assertEqual(other.evaluate(stored),rotated)
        other.reload()
        self.watch_scene(other)
        self.assertTrue(other.evaluate("""() => {
            const solid = (x,y,z) => blocks.some(b => b.containsPoint(new THREE.Vector3(x,y,z)));
            return solid(1.21,1.85,.73) && !solid(1.9,1.85,.1) &&
                solid(2.4,.87,2.38) && solid(1.62,.87,1.75) && !solid(1.4,.87,1.97);
        }"""))
        for module in modules[:2]:
            page.locator(f'#plan [data-module="{module["id"]}"]').locator('rect').first.click()
            for angle in (180,270,0):
                turn.click()
                saved = page.evaluate(stored)[module['id']-1]
                self.assertEqual(saved.get('turn',0),angle)
                self.assertEqual(saved['start'],module['start'])
        expect(top).to_have_attribute('height','870')
        self.assertEqual(page.evaluate(stored),modules)

    def test_turn_in_place_rejects_corner_overhang_and_rotated_tap_collisions(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.locator('#dismiss-hint').click()
        stored = "JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules"
        for layout,modules,features in [
            ('corner',[
                dict(id=1,type='cabinet',row='back',start=600,width=800),
                dict(id=2,type='cabinet',row='left',start=600,width=340,depth=800,turn=90)
            ],[]),
            ('island',[
                dict(id=1,type='base',row='island',start=0,width=900),
                dict(id=2,type='base',row='island',start=1300,width=600),
                dict(id=3,type='stool',row='furniture',start=2100,width=450)
            ],[]),
            ('island',[dict(id=1,type='sink',row='island',start=0,width=900)],
             [dict(type='duct',wall='front',start=1210,width=100,sill=950,height=300,depth=1200)]),
        ]:
            with self.subTest(layout=layout,modules=modules):
                self.load_project(page,modules,layout=layout,features=features)
                self.assertEqual(page.evaluate(stored),modules)
                page.locator('#plan [data-module="1"]').click()
                page.locator('#turn-module').click()
                expect(page.locator('#editor-message')).to_contain_text('Для поворота')
                self.assertEqual(page.evaluate(stored),modules)

    def test_free_table_angle_floating_bases_board_and_light_rail(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=0,width=600),
            dict(id=2,type='cabinet',row='back',start=0,width=600),
            dict(id=3,type='table',row='furniture',start=1200,width=1200)
        ])
        stored = "JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))"
        table = stored+'.modules.find(m=>m.id===3)'
        before = page.locator('#top-total').inner_text()
        page.locator('#dismiss-hint').click()
        page.locator('#plan [data-module="3"]').click()
        page.locator('#module-angle').fill('30')
        page.locator('#module-angle').dispatch_event('change')
        page.wait_for_function(table+'.angle===30')
        turned = page.evaluate(table)
        self.assertEqual((turned['length'],turned['width'],turned['depth']),(1200,1414,1250))
        self.assertEqual(page.locator('#top-total').inner_text(),before)
        page.locator('#module-width').select_option('800',force=True)
        page.wait_for_function(table+'.length===800')
        page.locator('#share').click()
        expect(page.locator('#share-url')).to_be_visible()
        link = page.locator('#share-url').input_value()
        other = self.guarded_page(context)
        other.goto(link)
        other.wait_for_function(table+'?.angle===30')
        other.close()
        page.locator('#turn-module').click()
        page.wait_for_function(table+'.angle===120')
        page.locator('#module-angle').fill('180')
        page.locator('#module-angle').dispatch_event('change')
        page.wait_for_function('!'+table+'.angle')
        self.assertEqual(page.evaluate(table+'.width'),800)

        page.locator('#plinth').select_option('float',force=True)
        page.locator('#board').select_option('16',force=True)
        page.locator('#lightRail').select_option('trim',force=True)
        self.assertEqual(page.evaluate(stored+'.finish.board'),'16')
        errors = []
        page.on('pageerror',errors.append)
        page.locator('#view3d').click()
        page.wait_for_function("document.querySelector('#view3d').getAttribute('aria-pressed')==='true'")
        page.wait_for_timeout(500)
        self.assertEqual(errors,[])

    def test_dragging_a_cabinet_to_another_wall_moves_it_there(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=1200,width=600),
            dict(id=2,type='drawers',row='left',start=600,width=600)
        ], layout='corner')
        page.locator('#dismiss-hint').click()
        stored = 'JSON.parse(localStorage.getItem("mb48-kitchen-project-v1"))'
        a = page.locator('#plan [data-module="1"]').bounding_box()
        b = page.locator('#plan [data-module="2"]').bounding_box()
        page.mouse.move(a['x']+a['width']/2,a['y']+a['height']/2)
        page.mouse.down()
        page.mouse.move(b['x']+b['width']/2,b['y']+b['height']*2,steps=10)
        page.mouse.up()
        moved = page.evaluate(stored+'.modules.find(m=>m.id===1)')
        self.assertEqual(moved['row'],'left')
        self.assertGreaterEqual(moved['start'],1200)
        page.locator('#undo').click()
        self.assertEqual(page.evaluate(stored+'.modules.find(m=>m.id===1).row'),'back')
        page.evaluate("""() => {
          const Renderer = THREE.WebGLRenderer;
          THREE.WebGLRenderer = function(...args) {
            const renderer = new Renderer(...args), render = renderer.render;
            renderer.render = function(scene,camera) {
              if (camera.isPerspectiveCamera && scene.environment) {
                window.testPoint = (x,y,z) => {
                  const box = renderer.domElement.getBoundingClientRect();
                  const p = new THREE.Vector3(x,y,z).project(camera);
                  return [box.x+(p.x+1)*box.width/2,box.y+(1-p.y)*box.height/2];
                };
              }
              return render.call(renderer,scene,camera);
            };
            return renderer;
          };
        }""")
        page.locator('#view3d').click()
        page.wait_for_function('window.testPoint')
        start, end = page.evaluate('[testPoint(1.5,.45,.6),testPoint(.3,.45,2.2)]')
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(*end,steps=10)
        page.mouse.up()
        moved = page.evaluate(stored+'.modules.find(m=>m.id===1)')
        self.assertEqual(moved['row'],'left')
        self.assertGreaterEqual(moved['start'],1200)

    def test_embedded_model_textures_and_collada_materials(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960}, accept_downloads=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.locator('#dismiss-hint').click()
        page.locator('#menu-view summary').click()
        page.locator('[data-display=contour][value=solid]').check()
        page.keyboard.press('Escape')

        def download(kind):
            with page.expect_download() as model:
                page.locator(f'#estimate [data-model={kind}]').click()
            self.assertEqual(model.value.suggested_filename, 'kuhnya-mb48.' + kind)
            return model.value.path().read_bytes()

        glb = download('glb')
        magic, version, length, size, kind = struct.unpack_from('<4sIII4s', glb)
        self.assertEqual((magic, version, length, kind), (b'glTF', 2, len(glb), b'JSON'))
        model = json.loads(glb[20:20+size])
        binary = glb[28+size:]
        self.assertEqual(struct.unpack_from('<I4s', glb, 20+size), (len(binary), b'BIN\0'))
        self.assertEqual(model['buffers'], [{'byteLength': len(binary)}])

        def view(index):
            info = model['bufferViews'][index]
            start = info['byteOffset']
            self.assertEqual(start % 4, 0)
            return binary[start:start+info['byteLength']]

        gltf = json.loads(download('gltf'))
        self.assertEqual(gltf['meshes'], model['meshes'])
        self.assertEqual(gltf['materials'], model['materials'])
        geometry = base64.b64decode(gltf['buffers'][0]['uri'].split(',', 1)[1], validate=True)
        self.assertEqual(geometry, binary[:len(geometry)])
        self.assertGreater(len(model['images']), 1)
        self.assertEqual(len(gltf['images']), len(model['images']))
        for image, embedded in zip(model['images'], gltf['images']):
            png = view(image['bufferView'])
            self.assertTrue(png.startswith(b'\x89PNG\r\n\x1a\n'))
            self.assertTrue(embedded['uri'].startswith('data:image/png;base64,'))
            self.assertEqual(base64.b64decode(embedded['uri'].split(',', 1)[1], validate=True), png)

        triangles = 0
        coords = []
        for primitive in model['meshes'][0]['primitives']:
            triangles += model['accessors'][primitive['indices']]['count'] // 3
            material = model['materials'][primitive['material']]['pbrMetallicRoughness']
            if 'baseColorTexture' in material:
                texture = model['textures'][material['baseColorTexture']['index']]
                self.assertLess(texture['source'], len(model['images']))
                attrs = primitive['attributes']
                uv = model['accessors'][attrs['TEXCOORD_0']]
                self.assertEqual(uv['count'], model['accessors'][attrs['POSITION']]['count'])
                if model['samplers'][texture['sampler']]['wrapS'] == 10497:
                    coords.extend(struct.iter_unpack('<ff', view(uv['bufferView'])))
        # Parquet repeats across the room. V runs down from 1 after the Three.js Y flip.
        self.assertGreater(max(u for u, v in coords), 1)
        self.assertLess(min(v for u, v in coords), 0)
        self.assertEqual(max(v for u, v in coords), 1)

        dae = ET.fromstring(download('dae'))
        self.assertEqual(dae.find('{*}asset/{*}unit').get('meter'), '1')
        self.assertEqual(dae.findtext('{*}asset/{*}up_axis'), 'Y_UP')
        self.assertEqual(sum(int(t.get('count')) for t in dae.iterfind('.//{*}triangles')), triangles)
        materials = {'#' + m.get('id') for m in dae.iterfind('.//{*}material')}
        self.assertEqual(len(materials), len(model['materials']))
        self.assertEqual({m.get('target') for m in dae.iterfind('.//{*}instance_material')}, materials)

    def test_project_file_specification_and_3d_image_downloads(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960}, accept_downloads=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=0,width=450),
            dict(id=2,type='dishwasher',row='back',start=450,width=600,front=dict(profile='lattice',facade='film',color='blue')),
            dict(id=3,type='freeFridge',row='back',start=1200,width=600)
        ], layout='line')
        stored = 'JSON.parse(localStorage.getItem("mb48-kitchen-project-v1"))'
        with page.expect_download() as saved:
            page.locator('#save-file').click()
        path = saved.value.path()
        self.assertEqual(saved.value.suggested_filename,'kuhnya-mb48.json')
        with page.expect_download() as spec:
            page.locator('#spec-file').click()
        text = spec.value.path().read_text(encoding='utf-8-sig')
        self.assertIn('"Тумба под посудомойку";"600"',text)
        self.assertIn('Ориентир',text)
        rows = [line.split(';') for line in text.splitlines()]
        self.assertEqual([row[-1] != '""' for row in rows[1:4]],[True,True,False])
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
        with page.expect_download() as shot:
            page.locator('#scene-shot').click()
        self.assertEqual(shot.value.path().read_bytes()[:8],b'\x89PNG\r\n\x1a\n')
        page.locator('[data-action=empty]').first.evaluate('b => {window.confirm = () => true; b.click()}')
        self.assertEqual(page.evaluate(stored+'.modules.length'),0)
        page.locator('#project-file').set_input_files(path)
        expect(page.locator('#plan [data-module]')).to_have_count(3)
        self.assertEqual(page.evaluate(stored+'.modules.map(m=>[m.type,m.width,m.front?.profile??null])'),
                         [['base',450,None],['dishwasher',600,'lattice'],['freeFridge',600,None]])
        page.locator('#project-file').set_input_files(
            files=[dict(name='x.json',mimeType='application/json',buffer=b'{"app":"other","project":"zzz"}')])
        expect(page.locator('#project-status')).to_contain_text('Не удалось открыть файл')
        expect(page.locator('#plan [data-module]')).to_have_count(3)

    def test_scene_placement_swap_and_individual_fronts_survive_share(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=0,width=600),
            dict(id=2,type='drawers',row='back',start=600,width=600)
        ], layout='line')
        page.locator('#dismiss-hint').click()
        page.locator('[data-tab=modules]').click()
        stored = 'JSON.parse(localStorage.getItem("mb48-kitchen-project-v1"))'
        a = page.locator('#plan [data-module="1"]').bounding_box()
        b = page.locator('#plan [data-module="2"]').bounding_box()
        page.mouse.move(a['x']+a['width']/2,a['y']+a['height']/2)
        page.mouse.down()
        page.mouse.move(b['x']+b['width']/2+3,b['y']+b['height']/2,steps=8)
        page.mouse.up()
        self.assertEqual(page.evaluate(stored+'.modules.map(m=>m.start)'),[600,0])
        page.locator('#quick-front').click()
        page.locator('#cabinet-profile').select_option('lattice')
        page.locator('#cabinet-facade').select_option('film')
        page.locator('[data-cabinet-color=blue]').click()
        self.assertEqual(page.evaluate(stored+'.modules.map(m=>m.front??null)'),
                         [{'profile':'lattice','facade':'film','color':'blue'},None])
        page.evaluate("""() => {
          const Renderer = THREE.WebGLRenderer;
          THREE.WebGLRenderer = function(...args) {
            const renderer = new Renderer(...args), render = renderer.render;
            renderer.render = function(scene,camera) {
              if (camera.isPerspectiveCamera && scene.environment) {
                window.testPoint = (x,y,z) => {
                  const box = renderer.domElement.getBoundingClientRect();
                  const p = new THREE.Vector3(x,y,z).project(camera);
                  return [box.x+(p.x+1)*box.width/2,box.y+(1-p.y)*box.height/2];
                };
              }
              return render.call(renderer,scene,camera);
            };
            return renderer;
          };
        }""")
        page.locator('#view3d').click()
        page.wait_for_function('window.testPoint')
        canvas = page.locator('#scene canvas')
        p = page.evaluate('testPoint(2.1,.5,.35)')
        bounds = canvas.bounding_box()
        page.locator('[data-add=dishwasher]').evaluate("""button => {
          button.addEventListener('dragstart',() => {
            window.dragSceneHeight = document.querySelector('#scene canvas').getBoundingClientRect().height;
          },{once:true});
        }""")
        page.locator('[data-add=dishwasher]').drag_to(
            canvas,target_position={'x':p[0]-bounds['x'],'y':p[1]-bounds['y']})
        self.assertEqual(page.evaluate('dragSceneHeight'),bounds['height'])
        expect(page.locator('#placement')).to_be_hidden()
        self.assertEqual(page.evaluate(stored+'.modules.at(-1).type'),'dishwasher')
        self.assertEqual(page.evaluate(stored+'.modules.at(-1).start'),1800)
        start, end = page.evaluate('[testPoint(.9,.45,.6),testPoint(.3,.45,.6)]')
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(end[0]-3,end[1],steps=8)
        page.mouse.up()
        self.assertEqual(page.evaluate(stored+'.modules.slice(0,2).map(m=>m.start)'),[0,600])
        self.save_screenshot(page,'desktop-scene-facade.png')
        page.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText: async () => {throw new Error('No clipboard');}}})")
        page.locator('button[data-action=share]').first.click()
        expect(page.locator('#share-url')).to_be_visible()
        share = page.locator('#share-url').input_value()
        shared = self.guarded_page(context)
        shared.goto(share)
        page = shared
        expect(page.locator('#plan [data-module]')).to_have_count(3)
        self.assertEqual(page.evaluate(stored+'.modules[0].front.color'),'blue')
        page.locator('#view2d').click()
        page.locator('#plan [data-module="1"]').press('Enter')
        page.locator('#quick-front').click()
        page.locator('#cabinet-apply-all').click()
        self.assertEqual(page.evaluate(stored+'.modules.map(m=>m.front??null)'),[None,None,None])
        self.assertEqual(page.evaluate(stored+'.finish.profile'),'lattice')

    def test_phone_guide_and_touch_to_place(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine is not self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [], layout='line')
        page.get_by_role('button',name='Как начать').tap()
        expect(page.locator('#guide-title')).to_have_text('О конструкторе')
        page.locator('#guide-next').tap()
        expect(page.locator('#guide-title')).to_have_text('Поставьте шкаф')
        expect(page.locator('#guide-text')).to_contain_text('«Указать место на плане или в 3D»')
        self.save_screenshot(page,'phone-guide.png')
        page.locator('#guide-close').tap()
        page.locator('#dismiss-hint').tap()
        page.get_by_role('button',name='О конструкторе').tap()
        expect(page.locator('#guide-count')).to_have_text('Шаг 1 из 5')
        page.locator('#guide-next').tap()
        expect(page.locator('#guide-text')).to_contain_text('«Указать место на плане или в 3D»')
        page.locator('#guide-close').tap()
        page.locator('#open-editor').tap()
        page.locator('[data-tab=modules]').tap()
        for query in ['ПММ','посудомоечная']:
            page.locator('#search').fill(query)
            expect(page.locator('#catalog button')).to_have_count(1)
            expect(page.locator('[data-add=dishwasher]')).to_be_visible()
        page.locator('[data-catalog-width=dishwasher]').select_option('450')
        page.get_by_role('checkbox',name='Указать место на плане или в 3D',exact=True).check()
        page.locator('[data-add=dishwasher]').tap()
        expect(page.locator('#editor')).to_be_hidden()
        expect(page.locator('#placement-name')).to_have_text('Тумба под посудомойку: нажмите на место установки')
        self.save_screenshot(page,'phone-scene-placement.png')
        p = page.locator('#plan').evaluate("""svg => {
          const pt = new DOMPoint(1400,420).matrixTransform(svg.getScreenCTM());
          return [pt.x,pt.y];
        }""")
        page.touchscreen.tap(*p)
        expect(page.locator('#plan [data-placement-preview]')).to_be_visible()
        expect(page.locator('#plan [data-module]')).to_have_count(0)
        page.locator('#confirm-placement').tap()
        expect(page.locator('#plan [data-module]')).to_have_count(1)
        expect(page.locator('#quick-name')).to_contain_text('Тумба под посудомойку')
        expect(page.locator('#quick-dimensions')).to_contain_text('450 ×')

    def test_explicit_swap_move_and_resize_warning(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=600,width=600),
            dict(id=2,type='drawers',row='back',start=1200,width=600),
            dict(id=3,type='base',row='back',start=3000,width=600),
        ], layout='corner')
        stored = 'JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules'
        page.locator('#plan [data-module="1"]').press('Enter')
        page.locator('#swap-target').select_option('2')
        page.locator('#swap-modules').press('Enter')
        self.assertEqual(page.evaluate(stored+'.map(m=>m.start)'),[1200,600,3000])
        page.locator('#module-wall').select_option('left')
        self.assertEqual(page.evaluate(stored+'[0].row'),'left')
        page.locator('[data-tab=room]').click()
        page.locator('#room-width').fill('3300')
        page.locator('#room-width').press('Tab')
        expect(page.locator('#notice')).to_contain_text('перемещено модулей: 1')
        self.assertEqual(page.evaluate(stored+'[2].start'),2700)
        page.locator('#undo').click()
        self.assertEqual(page.evaluate(stored+'[2].start'),3000)

    def test_swap_unequal_cabinets_across_middle_cabinet(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='base',row='back',start=0,width=900),
            dict(id=2,type='drawers',row='back',start=900,width=600),
            dict(id=3,type='base',row='back',start=1500,width=600),
        ])
        page.locator('#plan [data-module="1"]').press('Enter')
        page.locator('#swap-target').select_option('3')
        page.locator('#swap-modules').press('Enter')
        self.assertEqual(page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules.map(m=>m.start)'),
                         [1500,900,0])

    def test_plan_measurement_and_utilities_survive_share(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [], layout='line')
        page.locator('#dismiss-hint').click()
        page.get_by_text('Коммуникации',exact=True).click()
        for kind in ['water','drain','gas','socket']:
            page.locator('#utility-type').select_option(kind)
            page.locator('#add-utility').click()
            expect(page.locator(f'#plan [data-utility={kind}]')).to_be_visible()
        page.locator('[data-utility-wall="0"]').select_option('left')
        page.locator('[data-utility-start="0"]').fill('925')
        page.locator('[data-utility-start="0"]').press('Tab')
        page.locator('#measure-plan').click()
        for x,y in [(900,900),(1200,1300)]:
            point = page.locator('#plan').evaluate("""(svg,[x,y]) => {
                const p = new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
                return [p.x,p.y];
            }""",[x,y])
            page.mouse.click(*point)
        expect(page.locator('#measure-result')).to_contain_text('500 мм')
        expect(page.locator('#plan [data-measurement] line')).to_be_visible()
        self.save_screenshot(page,'desktop-utilities-measurement.png')
        page.locator('#cancel-measure').click()
        page.evaluate('Object.defineProperty(navigator,"clipboard",{value:undefined})')
        page.locator('[data-action=share]').click()
        expect(page.locator('#share-url')).to_be_visible()
        shared = self.guarded_page(context)
        shared.goto(page.locator('#share-url').input_value())
        expect(shared.locator('#plan [data-utility]')).to_have_count(4)
        expect(shared.locator('#plan [data-utility=water] title')).to_contain_text('Левая стена: 925 мм')
        expect(shared.locator('#plan [data-measurement]')).to_have_count(0)

    def test_utilities_at_same_wall_offset_are_visible_in_plan_and_print(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [])
        page.get_by_text('Коммуникации',exact=True).click()
        for index,kind in enumerate(['water','drain','gas','socket']):
            page.locator('#utility-type').select_option(kind)
            page.locator('#add-utility').click()
            position = page.locator(f'[data-utility-start="{index}"]')
            position.fill('900')
            position.press('Tab')
        def marks(selector):
            return page.locator(selector+' [data-utility] circle').evaluate_all(
                'items => items.map(c => [c.cx.baseVal.value,c.cy.baseVal.value])')
        points = marks('#plan')
        self.assertEqual(len(points),4)
        self.assertEqual(len(set(map(tuple,points))),4)
        page.evaluate("dispatchEvent(new Event('beforeprint'))")
        self.assertEqual(marks('#print-plan'),points)

    def test_utilities_at_adjacent_walls_do_not_overlap(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [])
        page.get_by_text('Коммуникации',exact=True).click()
        for index,(kind,wall,start) in enumerate([('water','back',0),('drain','back',0),('socket','left',150)]):
            page.locator('#utility-type').select_option(kind)
            page.locator('#add-utility').click()
            page.locator(f'[data-utility-wall="{index}"]').select_option(wall)
            position = page.locator(f'[data-utility-start="{index}"]')
            position.fill(str(start))
            position.press('Tab')
        for selector in ['#plan','#print-plan']:
            if selector == '#print-plan':
                page.evaluate("dispatchEvent(new Event('beforeprint'))")
            points = page.locator(selector+' [data-utility] circle').evaluate_all(
                'items => items.map(c => [c.cx.baseVal.value,c.cy.baseVal.value])')
            self.assertEqual(len(points),3)
            for i,(x,y) in enumerate(points):
                for other_x,other_y in points[:i]:
                    self.assertGreaterEqual((x-other_x)**2+(y-other_y)**2,143**2)

    def test_tape_measure_keyboard_does_not_move_cabinets(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page,[dict(id=1,type='base',row='back',start=600,width=600)])
        page.locator('#measure-plan').press('Enter')
        expect(page.locator('#plan')).to_be_focused()
        page.keyboard.press('Enter')
        page.keyboard.press('ArrowRight')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Space')
        expect(page.locator('#measure-result')).to_contain_text('71 мм')
        expect(page.locator('#plan [data-measurement] line')).to_be_visible()
        self.assertEqual(page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules[0].start'),600)
        page.keyboard.press('Escape')
        expect(page.locator('#measure-plan')).to_be_focused()
        expect(page.locator('#plan [data-measurement]')).to_have_count(0)

    def test_short_viewport_measure_guide_does_not_cover_keyboard_cursor(self):
        context = self.browser.new_context(viewport={'width':568,'height':320},has_touch=True,is_mobile=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [])
        page.locator('#measure-plan').press('Enter')
        for _ in range(30):
            page.keyboard.press('ArrowUp')
        cursor = page.locator('#plan [data-measurement] path').bounding_box()
        guide = page.locator('#measure-guide').bounding_box()
        self.assertLessEqual(cursor['y']+cursor['height'],guide['y'])
        expect(page.locator('#notice')).to_be_hidden()
        self.save_screenshot(page,'phone-keyboard-measure.png')

    def test_phone_3d_touch_previews_before_confirming(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine is not self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [], layout='line')
        page.locator('#dismiss-hint').tap()
        page.evaluate("""() => {
            const Controls = THREE.OrbitControls;
            THREE.OrbitControls = class extends Controls {
                constructor(...args) { super(...args); window.placementCamera = this.object; }
            };
        }""")
        page.locator('#view3d').tap()
        page.locator('#open-modules').tap()
        page.locator('#place-manually').check()
        page.locator('[data-add=dishwasher]').tap()
        point = page.locator('#scene canvas').evaluate("""canvas => {
            const b = canvas.getBoundingClientRect();
            placementCamera.updateMatrixWorld();
            const p = new THREE.Vector3(1.4,.5,.42).project(placementCamera);
            return [b.x+(p.x+1)*b.width/2,b.y+(1-p.y)*b.height/2];
        }""")
        page.touchscreen.tap(*point)
        expect(page.locator('#placement-name')).to_contain_text('Основная стена · 600 мм')
        expect(page.locator('#plan [data-module]')).to_have_count(0)
        self.save_screenshot(page,'phone-3d-placement-preview.png')
        page.locator('#confirm-placement').tap()
        expect(page.locator('#placement')).to_be_hidden()
        expect(page.locator('#quick-name')).to_contain_text('Тумба под посудомойку')

    def test_short_landscape_catalog_and_back_wall_tools(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine is not self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(viewport={'width':568,'height':320},has_touch=True,is_mobile=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [dict(id=i,type='base',row='back',start=x,width=600)
                                 for i,x in enumerate((600,1200,3000),1)], layout='corner')
        page.locator('#dismiss-hint').tap()

        def tap_plan(x,y):
            point = page.locator('#plan').evaluate("""(svg,[x,y]) => {
                const p = new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
                return [p.x,p.y];
            }""",[x,y])
            page.touchscreen.tap(*point)

        def assert_label_fits(selector):
            sizes = page.locator(selector).evaluate("""el => {
                const style = getComputedStyle(el);
                const ctx = document.createElement('canvas').getContext('2d');
                ctx.font = style.font;
                const label = el.selectedOptions?.[0].text ?? el.placeholder;
                return [ctx.measureText(label).width, el.clientWidth -
                    parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) -
                    (style.appearance === 'none' ? 0 : 20)];
            }""")
            self.assertLessEqual(*sizes,selector)

        page.locator('#open-modules').tap()
        expect(page.locator('#add-wall').locator('..')).not_to_have_css('font-size','0px')
        assert_label_fits('#add-wall')
        assert_label_fits('#category')
        assert_label_fits('#search')
        self.save_screenshot(page,'phone-landscape-catalog.png')
        page.locator('#search').fill('ПММ')
        page.locator('[data-catalog-width=dishwasher]').select_option('450')
        page.locator('#place-manually').check()
        page.locator('[data-add=dishwasher]').tap()
        tap_plan(2100,420)
        expect(page.locator('#plan [data-placement-preview]')).to_have_count(1)
        self.save_screenshot(page,'phone-landscape-back-wall-preview.png')
        page.locator('#confirm-placement').tap()
        expect(page.locator('#notice')).to_contain_text('Добавлено:')
        self.assertTrue(page.locator('#notice').evaluate("""notice => {
            const quick = document.querySelector('#quick-edit').getBoundingClientRect();
            const hint = notice.getBoundingClientRect();
            return hint.bottom <= quick.top || quick.bottom <= hint.top;
        }"""))
        page.locator('#quick-front').tap()
        page.locator('#cabinet-facade').select_option('film')
        assert_label_fits('#cabinet-profile')
        assert_label_fits('#cabinet-facade')
        self.save_screenshot(page,'phone-landscape-cabinet-facade.png')

        page.locator('#measure-plan').tap()
        tap_plan(1800,420)
        expect(page.locator('#measure-result')).to_contain_text('вторую точку')

    def test_scene_supports_cached_controller_without_individual_fronts(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)

        def legacy_controller(route):
            response = route.fetch()
            body = response.text().replace('placing:() =>', 'unusedPlacement:() =>').replace(
                'scene.build({...s', 'parts.forEach(m => delete m.front); scene.build({...s')
            route.fulfill(response=response, body=body)

        context.route('**/js/kitchen-3d.js*', legacy_controller)
        page = self.open_planner(context)
        page.locator('#dismiss-hint').click()
        page.locator('#view3d').click()
        canvas = page.locator('#scene canvas')
        expect(canvas).to_be_visible(timeout=30000)
        expect(page.locator('#view3d')).to_have_attribute('aria-pressed','true')
        for path in ('kitchen-3d.css', 'kitchen-3d.js', 'kitchen-scene.js', 'OrbitControls.js'):
            urls = page.locator(f'[href*="{path}"],[src*="{path}"]').evaluate_all(
                'nodes => nodes.map(node => node.href || node.src)')
            self.assertTrue(urls)
            for url in urls:
                self.assertIn('?v=studio51', url)

    def test_plan_ready_while_engine_and_settings_are_pending(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.guarded_page(context)
        pending = []
        page.route('**/js/three.min.js', pending.append)
        page.route('**/js/contact-settings.js*', pending.append)
        page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'), wait_until='commit')
        expect(page.locator('#plan [data-module]')).to_have_count(12, timeout=15000)
        expect(page.locator('#view3d')).to_be_disabled()
        expect(page.locator('#lead-submit')).to_be_disabled()
        expect(page.locator('#scene-loading')).to_be_visible()
        expect(page.locator('#plan-tip')).to_be_hidden()
        page.locator('[data-tab=room]').click()
        page.locator('[data-layout=island]').click()
        total = page.locator('#top-total').inner_text()
        page.evaluate("() => window.addEventListener('beforeprint', () => { window.printed = true; })")
        page.locator('[data-action=print]').click()
        page.wait_for_function('window.printed', timeout=6000)
        expect(page.locator('#print-plan svg')).to_have_count(1)
        expect(page.locator('#print-plan img')).to_have_count(0)
        self.assertEqual(len(pending), 2)
        for route in pending:
            route.continue_()
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
        expect(page.locator('#plan')).to_be_visible()
        expect(page.locator('#plan [data-island-worktop]')).to_have_count(1)
        page.locator('#view3d').click()
        expect(page.locator('#scene canvas')).to_be_visible()
        expect(page.locator('#top-total')).to_have_text(total)

    def test_late_engine_does_not_replace_plan_without_consent(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.guarded_page(context)
        page.clock.install()
        pending = []
        page.route('**/js/three.min.js',pending.append)
        page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'),wait_until='domcontentloaded')
        expect(page.locator('#scene-loading')).to_be_visible()
        page.clock.fast_forward(8100)
        expect(page.locator('#scene-loading')).to_contain_text('ещё загружается')
        for route in pending:
            route.continue_()
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
        expect(page.locator('#plan')).to_be_visible()
        expect(page.locator('#plan-tip')).to_contain_text('3D готово')

    def test_slow_explicit_3d_retry_respects_subsequent_plan_edits(self):
        for edit in (False,True):
            with self.subTest(edit=edit):
                context = self.browser.new_context()
                self.addCleanup(context.close)
                page = self.guarded_page(context)
                page.clock.install()
                engine = '**/js/three.min.js'
                page.route(engine,lambda route: route.abort())
                page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'))
                expect(page.locator('#retry-scene')).to_be_visible()
                page.unroute(engine)
                pending = []
                page.route(engine,pending.append)
                with page.expect_request(engine):
                    page.locator('#retry-scene').click()
                page.clock.fast_forward(8100)
                if edit:
                    page.locator('[data-tab=room]').click()
                    page.locator('[data-layout=island]').click()
                for route in pending:
                    route.continue_()
                expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
                if edit:
                    expect(page.locator('#plan')).to_be_visible()
                    expect(page.locator('#plan [data-island-worktop]')).to_have_count(1)
                else:
                    expect(page.locator('#scene canvas')).to_be_visible()

    def test_failed_engine_keeps_plan_and_print_available(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.guarded_page(context)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route('**/js/three.min.js', lambda route: route.abort())
        page.route('**/js/contact-settings.js*', lambda route: route.abort())
        page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'))
        expect(page.locator('#scene-loading')).to_be_hidden()
        expect(page.locator('#notice')).to_be_hidden()
        expect(page.locator('#plan-tip')).to_be_visible()
        expect(page.locator('#plan-tip')).to_contain_text('Не удалось загрузить 3D')
        page.locator('#menu-view summary').click()
        page.locator('[data-display=conflicts]').check()
        page.keyboard.press('Escape')
        expect(page.locator('#plan [data-conflict]').first).to_be_visible()
        expect(page.locator('#view3d')).to_be_disabled()
        expect(page.locator('#plan [data-module]')).to_have_count(12)
        expect(page.locator('#lead-submit')).to_be_disabled()
        expect(page.locator('#lead-status')).to_contain_text('Позвоните')
        page.evaluate("() => window.addEventListener('beforeprint', () => { window.printed = true; })")
        page.locator('[data-action=print]').click()
        page.wait_for_function('window.printed')
        expect(page.locator('#print-plan svg')).to_have_count(1)
        expect(page.locator('#print-plan [data-conflict]')).to_have_count(0)
        expect(page.locator('#retry-scene')).to_be_visible()
        page.locator('[data-tab=room]').click()
        page.locator('[data-layout=island]').click()
        total = page.locator('#top-total').inner_text()
        page.unroute('**/js/three.min.js')
        page.locator('#retry-scene').click()
        expect(page.locator('#scene canvas')).to_be_visible(timeout=30000)
        expect(page.locator('#retry-scene')).to_be_hidden()
        expect(page.locator('#plan [data-island-worktop]')).to_have_count(1)
        expect(page.locator('#top-total')).to_have_text(total)
        expect(page.locator('#undo')).to_be_enabled()
        self.assertEqual(errors, [])

    def test_retry_settings_preserves_form_and_does_not_submit(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.guarded_page(context)
        attempts = []
        page.on('request', lambda r: attempts.append(r.method) if r.method == 'POST' else None)
        settings = '**/js/contact-settings.js*'
        page.route(settings, lambda r: r.abort())
        page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'))
        expect(page.locator('#lead-submit')).to_be_disabled()
        retry = page.locator('#retry-settings')
        expect(retry).to_be_visible()
        page.locator('[name=name]').fill('Анна')
        page.locator('[name=comment]').fill('Остров')
        page.locator('[name=consent]').check()
        page.unroute(settings)
        page.route(settings, lambda r: r.fulfill(content_type='application/javascript',body="""
            window.contactSettings = {requestsEnabled:true, requestEndpoint:'api/request.php', consentVersion:'test'};
        """))
        retry.tap()
        expect(page.locator('#lead-submit')).to_be_enabled()
        expect(retry).to_be_hidden()
        expect(page.locator('[name=name]')).to_have_value('Анна')
        expect(page.locator('[name=comment]')).to_have_value('Остров')
        expect(page.locator('[name=consent]')).to_be_checked()
        self.assertFalse(attempts)

    def test_settings_retry_respects_disabled_requests(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.guarded_page(context)
        settings = '**/js/contact-settings.js*'
        page.route(settings, lambda r: r.abort())
        page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'))
        expect(page.locator('#retry-settings')).to_be_visible()
        page.unroute(settings)
        page.route(settings, lambda r: r.fulfill(content_type='application/javascript',
                                               body='window.contactSettings = {requestsEnabled:false}'))
        page.locator('#retry-settings').click()
        expect(page.locator('#lead-status')).to_contain_text('Онлайн-заявки недоступны')
        expect(page.locator('#retry-settings')).to_be_hidden()
        expect(page.locator('#lead-submit')).to_be_disabled()

    def test_slow_texture_does_not_block_printing(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.guarded_page(context)
        pending = []
        page.route('**/images/kitchen-parquet.webp', pending.append)
        page.goto(os.getenv('PLANNER_URL', 'http://localhost:3000/kitchen-3d.html'), wait_until='commit')
        expect(page.locator('#scene canvas')).to_be_visible(timeout=30000)
        page.wait_for_load_state('load', timeout=10000)
        self.assertTrue(pending)
        page.evaluate("""() => {
            window.print = () => {
                window.printed = {
                    textureLoaded: document.querySelector('#material-parquet').naturalWidth > 0,
                    snapshotReady: document.querySelector('#print-plan img')?.naturalWidth > 0
                };
            };
        }""")
        page.locator('[data-action=print]').click()
        page.wait_for_function('window.printed')
        self.assertEqual(page.evaluate('window.printed'),{'textureLoaded':False,'snapshotReady':True})
        expect(page.locator('#print-plan img')).to_have_count(1)
        expect(page.locator('#print-plan svg')).to_have_count(1)
        for route in pending:
            route.abort()

    def test_no_added_bases_on_island_without_sink(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        self.load_project(page, [dict(id=i+1, type='base', width=600, row='back', start=i*600) for i in range(2)])
        total = page.locator('#top-total').inner_text()
        for _ in range(3):
            page.locator('[data-layout=island]').click()
            expect(page.locator('#plan [data-island-worktop]')).to_have_count(1)
            expect(page.locator('#plan [data-module]')).to_have_count(2)
            page.locator('[data-layout=line]').click()
            expect(page.locator('#top-total')).to_have_text(total)
        context.close()

    def test_compact_two_cabinets_on_line(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        self.load_project(page, [dict(id=i+1, type='base', width=900, row=row, start=600)
                                 for i,row in enumerate(['back','left'])], 'corner', 1800)
        page.locator('[data-layout=line]').click()
        saved = page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1"))')
        self.assertEqual(saved['layout'], 'line')
        self.assertEqual([m['start'] for m in saved['modules']], [0,900])
        context.close()

    def test_same_tab_project_link_updates_plan_and_keeps_old_draft(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(viewport={'width':320,'height':568},has_touch=True,is_mobile=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page,[dict(id=1,type='drawers',row='back',start=0,width=600)],width=4100)
        total = page.locator('#dock-total').inner_text()
        page.locator('[name=name]').fill('Только в форме')
        page.evaluate('window.samePage = true')
        project = dict(layout='line',width=3800,depth=3000,height=2700,features=[],modules=[
            dict(id=i+1,type='base',row='back',start=i*600,width=600) for i in range(2)])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.evaluate('code => location.hash = "project="+code',code)
        modules = page.locator('#plan [data-module]')
        expect(modules).to_have_count(2)
        self.assertTrue(page.evaluate('window.samePage'))
        self.assertNotIn('project=',page.url)
        expect(page.locator('[name=name]')).to_have_value('Только в форме')
        page.locator('#undo').tap()
        expect(modules).to_have_count(1)
        page.locator('#redo').tap()
        expect(modules).to_have_count(2)
        page.evaluate('location.hash = "project=broken"')
        expect(page.locator('#project-status')).to_contain_text('не изменён')
        expect(modules).to_have_count(2)
        self.assertNotIn('Только в форме',page.evaluate('JSON.stringify(localStorage)'))
        page.reload()
        expect(modules).to_have_count(2)
        page.locator('#recent summary').tap()
        previous = page.locator('#recent-list button')
        expect(previous).to_have_count(1)
        expect(previous).to_contain_text('4100')
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        previous.tap()
        expect(modules).to_have_count(1)
        expect(page.locator('#dock-total')).to_have_text(total)
        expect(previous).to_contain_text('3800')
        page.reload()
        expect(modules).to_have_count(1)
        expect(page.locator('#dock-total')).to_have_text(total)

    def test_recent_projects_keep_five_distinct_drafts_across_tabs(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        for width in (3500,3600,3700,3800,3900,4000,4100,4100):
            self.load_project(page,[],width=width)
        recent = page.locator('#recent-list button')
        expect(recent).to_have_count(5)
        for i,width in enumerate(range(4000,3500,-100)):
            expect(recent.nth(i)).to_contain_text(str(width))
        other = self.guarded_page(context)
        other.goto(page.url)
        self.load_project(other,[],width=4200)
        page.locator('#room-width').fill('4300')
        page.locator('#room-width').press('Tab')
        expect(recent.first).to_contain_text('4200')
        page.reload()
        expect(page.locator('#room-width')).to_have_value('4300')
        expect(recent.first).to_contain_text('4200')

    def test_failed_archive_keeps_old_draft_and_new_link(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page,[],width=4000)
        page.add_init_script("""(() => {
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function(k,v) {
                if (k.endsWith('-recent')) throw new Error('Full');
                set.call(this,k,v);
            };
        })()""")
        self.load_project(page,[],width=4500)
        expect(page.locator('#project-status')).to_contain_text('ссылк')
        self.assertIn('#project=',page.url)
        page.reload()
        expect(page.locator('#room-width')).to_have_value('4500')
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).width"),4000)

    def test_recent_project_survives_failed_draft_write_without_recovery_link(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        url = page.url
        self.load_project(page,[dict(id=1,type='base',row='back',start=0,width=600)],width=3900)
        self.load_project(page,[],width=4100)
        page.evaluate("""() => {
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function(k,v) {
                if (k === 'mb48-kitchen-project-v1') throw new DOMException('Full','QuotaExceededError');
                set.call(this,k,v);
            };
        }""")
        page.locator('#recent summary').click()
        page.locator('#recent-list button').click()
        expect(page.locator('#project-status')).to_contain_text('Автосохранение недоступно')
        fresh = self.guarded_page(context)
        fresh.goto(url)
        expect(fresh.locator('#room-width')).to_have_value('4100')
        expect(fresh.locator('#recent-list button')).to_contain_text('3900',timeout=2000)
        fresh.locator('#recent summary').click()
        fresh.locator('#recent-list button').click()
        expect(fresh.locator('#plan [data-module]')).to_have_count(1)

    def test_reset_with_full_archive_protects_saved_kitchen_on_subsequent_edits(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page,[dict(id=1,type='base',row='back',start=0,width=600)])
        page.evaluate("""() => {
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function(k,v) {
                if (k.endsWith('-recent')) throw new Error('Full');
                set.call(this,k,v);
            };
            window.restoreWrites = () => { Storage.prototype.setItem = set; };
        }""")
        page.once('dialog', lambda dialog: dialog.accept())
        page.locator('#empty').click()
        expect(page.locator('#plan [data-module]')).to_have_count(0)
        page.locator('[data-add=drawers]').click()
        self.assertIn('#project=',page.url)
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules[0].type"),'base')
        page.evaluate('restoreWrites()')
        page.locator('[data-add=drawers]').click()
        self.assertNotIn('project=',page.url)
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(2)
        page.locator('#recent summary').click()
        page.locator('#recent-list button').click()
        expect(page.locator('#plan [data-module]')).to_have_count(1)
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules[0].type"),'base')

    def test_storage_outage_reloads_latest_edit_not_original_link(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.add_init_script("""(() => {
            const set = Storage.prototype.setItem;
            window.restoreWrites = () => { Storage.prototype.setItem = set; };
            Storage.prototype.setItem = function(k,v) {
                if (k === 'mb48-kitchen-project-v1') throw new DOMException('Full', 'QuotaExceededError');
                set.call(this,k,v);
            };
        })()""")
        self.load_project(page, [dict(id=1,type='base',row='back',start=0,width=600)])
        page.locator('#next-modules').click()
        page.locator('[data-add=base]').click()
        total = page.locator('#top-total').inner_text()
        expect(page.locator('#plan [data-module]')).to_have_count(2)
        page.locator('#lead-form [name=name]').fill('Только для формы')
        page.locator('#top-total').click()
        page.locator('.back-to-studio').click()
        self.assertIn('#project=', page.url)
        self.assertNotIn('?project=', page.url)
        code = page.url.split('#project=')[1]
        self.assertNotIn('Только для формы', str(json.loads(base64.urlsafe_b64decode(code+'==='))))
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(2)
        expect(page.locator('#top-total')).to_have_text(total)
        expect(page.locator('#project-status')).to_contain_text('ссылк')
        page.evaluate('restoreWrites()')
        page.locator('#next-modules').click()
        page.locator('[data-add=base]').click()
        self.assertNotIn('project=', page.url)
        expect(page.locator('#project-status')).not_to_contain_text('Не удалось')
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(3)

    def test_storage_outage_mobile_estimate_preserves_recovery_link(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.evaluate("""() => {
            Storage.prototype.setItem = () => {throw new Error('Disabled')};
        }""")
        page.locator('#open-editor').tap()
        page.locator('[data-layout=island]').tap()
        recovery = page.url
        self.assertIn('#project=', recovery)
        page.locator('#dock-total').tap()
        expect(page.locator('#estimate')).to_be_in_viewport()
        self.assertEqual(page.url, recovery)
        page.reload()
        expect(page.locator('#plan [data-island-worktop]')).to_have_count(1)
        self.assertNotIn('project=', page.url)

    def test_lost_webgl_keeps_editable_plan_and_estimate(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context, first_visit=True)
        canvas = page.locator('#scene canvas')
        expect(canvas).to_be_visible()
        total = page.locator('#top-total').inner_text()
        canvas.evaluate("el => el.dispatchEvent(new Event('webglcontextlost',{cancelable:true}))")
        expect(page.locator('#view3d')).to_be_disabled()
        expect(page.locator('#plan')).to_be_visible()
        expect(page.locator('#top-total')).to_have_text(total)
        page.locator('#dismiss-hint').click()
        page.locator('[data-tab=room]').click()
        page.locator('[data-layout=island]').click()
        expect(page.locator('#plan [data-island-worktop]')).to_have_count(1)
        page.locator('#undo').click()
        expect(page.locator('#top-total')).to_have_text(total)
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(12)
        expect(page.locator('#top-total')).to_have_text(total)

    def test_save_retry_and_manual_link_follow_edits(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        page.add_init_script("""(() => {
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function(k,v) {
                if (k === 'mb48-kitchen-project-v1') {
                    Storage.prototype.setItem = set;
                    throw new Error('Temporary storage failure');
                }
                set.call(this,k,v);
            };
            Object.defineProperty(navigator, 'clipboard', {value:undefined});
        })()""")
        self.load_project(page, [dict(id=1,type='base',row='back',start=0,width=600)])
        self.assertIn('project=', page.url)
        page.locator('#share').click()
        field = page.locator('#share-url')
        expect(field).to_be_visible()
        original = field.input_value()
        page.locator('#next-modules').click()
        page.locator('[data-add=base]').click()
        self.assertNotIn('project=', page.url)
        updated = field.input_value()
        self.assertNotEqual(updated,original)
        page.locator('#undo').click()
        expect(field).to_have_value(original)
        page.locator('#redo').click()
        expect(field).to_have_value(updated)
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(2)
        context.close()

    def test_mobile_catalog_leaves_scene_visible(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        context = engine.new_context(viewport={'width':390,'height':674},has_touch=True,is_mobile=True)
        page = self.open_planner(context, first_visit=True)
        page.locator('#dismiss-hint').tap()
        page.locator('#estimate').scroll_into_view_if_needed()
        page.locator('#open-modules').tap()
        expect(page.locator('#editor')).to_be_visible()
        for width,height in [(390,674),(664,390),(844,390),(932,430),(320,568),(568,320)]:
            page.set_viewport_size(dict(width=width,height=height))
            if width == 844:
                page.locator('#close-editor').tap()
                page.locator('#open-modules').tap()
            page.wait_for_function("""() => {
                const a = document.querySelector('#viewport').getBoundingClientRect();
                const b = document.querySelector('#editor').getBoundingClientRect();
                const card = document.querySelector('#catalog button').getBoundingClientRect();
                return a.top >= 0 && b.bottom <= innerHeight-59 && a.height >= 135
                    && card.height > 0 && card.bottom <= b.bottom+1
                    && (a.bottom <= b.top+1 || a.right <= b.left+1)
                    && document.documentElement.scrollWidth <= innerWidth;
            }""",timeout=5000)
            self.assertTrue(page.locator('#catalog button').evaluate_all(
                'cards => cards.every(card => card.scrollWidth <= card.clientWidth + 1)'))
            self.save_screenshot(page, f'catalog-{width}.png')
        context.close()
        if engine != self.browser:
            engine.close()

    def test_phone_view_menus_and_conflict_overlay(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.locator('#dismiss-hint').tap()
        page.locator('#view3d').tap()
        for width,height in [(320,568),(568,320),(844,390),(821,650),(1000,768),(390,844)]:
            page.set_viewport_size(dict(width=width,height=height))
            for name in ('view','projection','filter','more'):
                menu = page.locator('#menu-'+name)
                menu.locator('summary').tap()
                expect(page.locator('.menu[open]')).to_have_count(1)
                panel = menu.locator('.menu-list')
                expect(panel).to_be_in_viewport(ratio=1)
                self.assertTrue(panel.evaluate("""(el,width) => {
                    const dock = document.querySelector('.dock').getBoundingClientRect();
                    return el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= width &&
                        (!dock.height || el.getBoundingClientRect().bottom <= dock.top);
                }""",width),(width,name))
                panel.locator('label,button').last.tap(trial=True)
            page.locator('#menu-more summary').tap()
        page.locator('#view2d').tap()
        page.locator('#menu-view summary').tap()
        toggle = page.locator('[data-display=conflicts]')
        expect(toggle).not_to_be_checked()
        toggle.tap()
        expect(page.locator('#plan')).to_be_visible()
        count = page.locator('#plan [data-conflict]').count()
        self.assertGreater(count,0)
        page.locator('#menu-view summary').tap()
        page.locator('#menu-view [data-openings]').tap()
        expect(page.locator('#check-result')).to_have_attribute('data-risk','true')
        page.locator('#check-close').tap()
        self.save_screenshot(page,'conflicts-plan.png')
        page.locator('#menu-projection summary').tap()
        page.locator('#menu-projection [data-camera=aerial]').tap()
        expect(page.locator('#measures [data-conflict]')).to_have_count(count)
        page.locator('#dimensions').tap()
        expect(page.locator('#measures [data-measure]')).to_have_count(0)
        expect(page.locator('#measures [data-conflict] path').first).to_be_visible()
        self.save_screenshot(page,'conflicts-scene.png')
        page.locator('#menu-filter summary').tap()
        page.locator('[data-hide=lower]').tap()
        page.locator('[data-hide=upper]').tap()
        expect(page.locator('#measures [data-conflict]')).to_have_count(0)
        page.locator('#menu-view summary').tap()
        toggle.tap()
        expect(page.locator('#measures')).to_be_hidden()
        expect(page.locator('#plan [data-conflict]')).to_have_count(0)
        page.locator('#menu-more summary').tap()
        page.locator('#menu-more [data-info=spec]').tap()
        expect(page.locator('#info')).to_be_visible()

    def test_opening_check_drawers_meet_corner_handles_on_both_sides(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        for side,start in [('left',600),('right',2400)]:
            self.load_project(page,[dict(id=1,type='drawers',row='back',start=start,width=600),
                                    dict(id=2,type='base',row=side,start=600,width=600)],'u')
            total = page.locator('#top-total').inner_text()
            page.locator('#room [data-openings]').click()
            expect(page.locator('#check-result')).to_contain_text('Ручка: Тумба')
            expect(page.locator('#check-plan [data-opening="1"]')).to_have_count(1)
            page.locator('#check-next').click()
            expect(page.locator('#check-result')).to_contain_text('Ручка: Тумба с ящиками')
            page.locator('#check-prev').click()
            page.locator('#check-edit').click()
            expect(page.locator('#selected-name')).to_contain_text('Тумба с ящиками')
            expect(page.locator('#top-total')).to_have_text(total)
            expect(page.locator('#undo')).to_be_disabled()
            page.locator('[data-tab=finish]').click()
            page.locator('#handles').select_option('push')
            expect(page.locator('#room [data-openings]')).to_have_attribute('data-risk','false')
            page.locator('#undo').click()
            expect(page.locator('#room [data-openings]')).to_have_attribute('data-risk','true')

    def test_opening_check_sweep_height_island_and_open_shelves(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        trigger = page.locator('#room [data-openings]')
        obstacle = dict(type='partition',wall='front',start=1030,width=100,height=1100,sill=0,depth=2100)
        for module,layout,feature,risk in [
            (dict(type='base',row='back',start=1000,width=500),'line',obstacle,True),
            (dict(type='base',row='back',start=1000,width=500),'line',dict(obstacle,start=1410),False),
            (dict(type='cabinet',row='back',start=1000,width=500),'line',dict(obstacle,depth=2400),False),
            (dict(type='cabinet',row='back',start=1000,width=500),'line',dict(obstacle,depth=2400,height=1700),True),
            (dict(type='drawers4',row='island',start=0,width=600),'island',
             dict(obstacle,wall='left',start=1100,depth=1050),True),
        ]:
            self.load_project(page,[dict(module,id=1)],layout,features=[feature])
            expect(trigger).to_have_attribute('data-risk',str(risk).lower())
            trigger.click()
            expect(page.locator('#check-result')).to_contain_text('Перегородка' if risk else 'помех не найдено')
            expect(page.locator('#check-prev')).to_be_disabled()
            page.keyboard.press('Escape')
        self.load_project(page,[dict(id=1,type='openBase',row='back',start=0,width=600)])
        expect(trigger).to_be_hidden()
        expect(page.locator('.receipt [data-openings]')).to_be_hidden()

    def test_opening_check_shallow_base_next_to_corner(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        for depth,risk in [(350,True),(600,False)]:
            self.load_project(page,[dict(id=1,type='base',row='back',width=300,start=600,depth=depth),
                                    dict(id=2,type='openBase',row='left',width=450,start=600,depth=350)],'corner')
            page.locator('#room [data-openings]').click()
            expect(page.locator('#check-result')).to_contain_text('Угловой модуль' if risk else 'помех не найдено')
            page.keyboard.press('Escape')

    def test_opening_check_sill_protrusion_and_height(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        for start,sill,risk in [(40,1650,True),(90,1650,False),(40,1350,False)]:
            self.load_project(page,[dict(id=1,type='cabinet',row='back',width=450,start=start)],
                              features=[dict(type='window',wall='left',start=400,width=800,height=800,sill=sill,depth=0)])
            page.locator('#room [data-openings]').click()
            expect(page.locator('#check-result')).to_contain_text('Подоконник' if risk else 'помех не найдено')
            page.keyboard.press('Escape')

    def test_opening_check_niche_doors_exclude_open_middle(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        for sill,risk in [(500,True),(1100,False),(1700,True)]:
            self.load_project(page,[dict(id=1,type='niche',row='back',width=600,start=1000)],
                              features=[dict(type='duct',wall='left',start=1000,width=100,height=120,sill=sill,depth=1150)])
            page.locator('#room [data-openings]').click()
            expect(page.locator('#check-result')).to_contain_text('Дверцы над и под нишей')
            expect(page.locator('#check-result')).to_contain_text('Короб' if risk else 'помех не найдено')
            page.keyboard.press('Escape')

    def test_opening_check_wall_clearance_and_split_glass(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        for name,width,leaves,wall in [
            ('glassUpper',600,2,'Правая стена'),('glassTall',450,1,None),
            ('tall',600,2,'Правая стена'),('cornerUpper',600,1,None),
            ('drawers2',600,0,None),('bottle',200,0,None)
        ]:
            layout = 'u' if name == 'cornerUpper' else 'line'
            self.load_project(page,[dict(id=1,type=name,row='back',start=3600-width,width=width)],layout)
            page.locator('#room [data-openings]').click()
            expect(page.locator('#check-plan [data-opening="1"] path')).to_have_count(leaves)
            expect(page.locator('#check-result')).to_contain_text(wall or 'помех не найдено')
            page.locator('#check-close').click()

    def test_phone_review_opening_from_estimate(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context,first_visit=True)
        page.locator('#dismiss-hint').tap()
        page.locator('#dock-total').tap()
        page.locator('.receipt [data-openings]').tap()
        expect(page.locator('#check-result')).to_have_attribute('data-risk','true')
        self.save_screenshot(page,'opening-phone.png')
        for width,height in [(320,568),(844,390),(390,844)]:
            page.set_viewport_size(dict(width=width,height=height))
            page.locator('#check-next').tap()
            self.assertTrue(page.locator('#opening-check').evaluate('el=>el.scrollWidth<=el.clientWidth'))
        page.locator('#check-edit').tap()
        expect(page.locator('#selected')).to_be_visible()
        page.locator('#check-module').tap()
        page.locator('#check-close').tap()
        expect(page.locator('#editor')).to_be_visible()
        expect(page.locator('#scene canvas')).to_be_visible()

    def test_hood_and_hob_move_together_around_window(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        self.load_project(page, [dict(id=1,type='hood',width=900,row='left',start=600),
                                 dict(id=2,type='hob',width=600,row='left',start=750)], 'corner',
                          features=[dict(type='window',wall='back',start=600,width=900,
                                         height=800,depth=0,sill=1050)])
        page.locator('[data-layout=line]').click()
        project = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(project['layout'], 'line')
        hood,hob = project['modules']
        self.assertGreaterEqual(hood['start'],1500)
        self.assertEqual(hob['start'],hood['start']+150)
        context.close()

    def test_duct_above_sink_and_clear_of_tap(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        self.load_project(page,[dict(id=1,type='sink',row='back',start=0,width=600)],
                          features=[dict(type='duct',wall='back',start=50,width=400,height=400,depth=300,sill=1300)])
        page.locator('.room-details summary').click()
        page.locator('#feature-0-sill').fill('900')
        page.locator('#feature-0-sill').press('Tab')
        saved = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(saved['features'][0]['sill'],900)
        self.assertGreaterEqual(saved['modules'][0]['start']+300-55,450)
        context.close()

    def test_free_sink_warns_for_duct_over_rotated_tap_until_clear(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [
            dict(id=1,type='sink',row='free',start=0,width=600,pose=dict(x=1300,z=1400,angle=90)),
        ], features=[dict(type='duct',wall='left',start=1330,width=140,height=500,depth=1100,sill=900)])
        page.locator('#view2d').click()
        expect(page.locator('#clearance-warning')).to_contain_text('пересекает смеситель')
        expect(page.locator('#clearance-warning')).to_be_visible()
        page.locator('#plan [data-module="1"]').press('Enter')
        page.locator('#module-angle').fill('270')
        page.locator('#module-angle').press('Tab')
        expect(page.locator('#clearance-warning')).to_be_hidden()
        page.locator('#module-angle').fill('90')
        page.locator('#module-angle').press('Tab')
        expect(page.locator('#editor-message')).to_contain_text('пересекает смеситель')
        expect(page.locator('#module-angle')).to_have_value('270')

    def open_saved_free_sink_conflict(self, page):
        sink = dict(id=1,type='sink',row='free',start=0,width=600,pose=dict(x=1300,z=1400,angle=90))
        duct = dict(type='duct',wall='left',start=1330,width=140,height=500,depth=1100,sill=900)
        self.load_project(page,[sink],features=[duct])
        expect(page.locator('#clearance-warning')).to_be_visible()
        return sink

    def test_recent_draft_recovers_saved_free_sink_conflict(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        sink = self.open_saved_free_sink_conflict(page)
        page.once('dialog', lambda d: d.accept())
        page.locator('#empty').click()
        page.locator('#recent summary').click()
        page.locator('#recent-list button').first.click()
        expect(page.locator('#project-status')).to_contain_text('Открыт предыдущий проект')
        expect(page.locator('#clearance-warning')).to_be_visible()
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules"),[sink])

    def test_room_resize_preserves_an_unchanged_free_sink_warning(self):
        context = self.browser.new_context(viewport={'width':1440,'height':960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        sink = self.open_saved_free_sink_conflict(page)
        page.locator('[data-tab=room]').click()
        page.locator('#room-width').fill('4000')
        page.locator('#room-width').press('Tab')
        expect(page.locator('#room-width')).to_have_value('4000')
        expect(page.locator('#clearance-warning')).to_be_visible()
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules"),[sink])

    def test_restore_duct_over_tap_preserves_both_and_warns_until_moved(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        sink = dict(id=1,type='sink',row='back',start=0,width=600)
        duct = dict(type='duct',wall='back',start=50,width=400,height=400,depth=300,sill=900)
        self.load_project(page,[sink],features=[duct])
        warning = page.locator('#clearance-warning')
        for _ in range(2):
            saved = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
            self.assertEqual(saved['features'],[duct])
            self.assertEqual(saved['modules'],[sink])
            expect(warning).to_be_visible()
            page.reload()
        page.locator('#menu-view summary').click()
        page.locator('[data-display=conflicts]').check()
        page.keyboard.press('Escape')
        mark = page.locator('#plan [data-conflict="1"]')
        expect(mark).to_have_count(1)
        page.locator('#next-modules').click()
        page.locator('#module-list button').first.click()
        page.locator('#quick-size').click()
        page.locator('#exact-start').fill('205')
        page.locator('#size-form button').click()
        expect(warning).to_be_hidden()
        expect(mark).to_have_count(0)
        saved = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(saved['features'],[duct])
        self.assertGreaterEqual(saved['modules'][0]['start'],205)
        page.locator('#undo').click()
        expect(warning).to_be_visible()
        expect(mark).to_have_count(1)
        context.close()

    def watch_scene(self,page):
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
        page.evaluate("""() => {
            const Renderer = THREE.WebGLRenderer;
            THREE.WebGLRenderer = class extends Renderer {
                constructor(...args) {
                    super(...args);
                    const render = this.render;
                    this.render = function(scene,camera) {
                        const result = render.call(this,scene,camera);
                        if (scene.environment && camera.isPerspectiveCamera) {
                            window.kitchenScene=scene;
                            window.kitchenCamera=camera;
                            window.blocks=[];
                            scene.traverse(o=>{
                                if(!o.isInstancedMesh) return;
                                const mat=new THREE.Matrix4();
                                for(let i=0;i<o.count;i++){
                                    o.getMatrixAt(i,mat);
                                    const b=new THREE.Box3().setFromCenterAndSize(
                                        new THREE.Vector3(),new THREE.Vector3(1,1,1));
                                    blocks.push(b.applyMatrix4(mat.premultiply(o.matrixWorld)));
                                }
                            });
                        }
                        return result;
                    };
                }
            }
        }""")
        page.locator('#dismiss-hint').click()
        page.locator('#view3d').click()
        page.wait_for_function('window.blocks?.length>0')

    def test_corner_fronts_and_worktops_stay_in_bounds(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        self.watch_scene(page)
        self.assertTrue(page.evaluate("""() => [.5,.87].every(y=>
            blocks.filter(b=>b.containsPoint(new THREE.Vector3(.61,y,.61))).length<=1)"""))
        context.close()

    def test_window_above_counter_is_not_painted_over(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        self.load_project(page,[dict(id=1,type='base',row='back',start=1500,width=600)],
                          features=[dict(type='window',wall='back',start=1500,width=600,height=400,depth=0,sill=950)])
        self.watch_scene(page)
        self.assertTrue(page.evaluate("""() => {
            const splashAt = y => blocks.some(b=>b.containsPoint(new THREE.Vector3(1.7,y,.022)));
            return splashAt(.9) && !splashAt(1.15) && splashAt(1.4);
        }"""))
        self.save_screenshot(page,'window-above.png')
        context.close()

    def test_wall_projection_keeps_wall_in_view_when_zooming(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 1050})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.locator('#room-width').fill('9000')
        page.locator('#room-width').press('Tab')
        self.watch_scene(page)
        page.locator('#menu-projection summary').click()
        page.locator('#menu-projection [data-camera=wall-back]').click()
        page.wait_for_function('kitchenCamera.fov === 9 && kitchenCamera.near > 1')
        initial = page.evaluate('kitchenCamera.position.z')
        for _ in range(5):
            page.locator('#camera-tools [data-motion=in]').click()
        page.wait_for_function('z => kitchenCamera.position.z < z - 20', arg=initial)
        page.wait_for_function('kitchenCamera.near < kitchenCamera.position.z - 0.6', timeout=5000)
        self.assertTrue(page.evaluate('kitchenCamera.position.z < kitchenCamera.far'))
        page.locator('#camera-tools [data-camera=studio]').click()
        page.wait_for_function('kitchenCamera.near === .08 && kitchenCamera.far === 80')

    def test_aerial_camera_resize_and_wall_focus_with_island(self):
        context = self.browser.new_context(viewport={'width':1440,'height':900})
        page = self.open_planner(context)
        self.watch_scene(page)
        page.locator('#camera-tools [data-camera=aerial]').click()
        page.set_viewport_size({'width':390,'height':844})
        page.wait_for_function('kitchenCamera.aspect < .65')
        self.assertTrue(page.evaluate("""() => {
            kitchenCamera.updateMatrixWorld();
            return [3,3.6].every(x=>[1.455,2.175].every(y=>
                Math.abs(new THREE.Vector3(x,y,0).project(kitchenCamera).x)<.98));
        }"""))
        self.save_screenshot(page, 'aerial-resize.png')
        page.set_viewport_size({'width':1440,'height':900})
        page.locator('[data-layout=island]').click()
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').nth(2).click()
        page.locator('#focus-module').click()
        self.assertTrue(page.evaluate('kitchenCamera.position.z > .6 && kitchenCamera.position.z < 1.33'))
        self.save_screenshot(page,'island-wall-focus.png')
        context.close()

    def test_wall_projection_reframes_when_room_is_widened(self):
        context = self.browser.new_context(viewport={'width':1440,'height':900})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.watch_scene(page)
        page.locator('#menu-projection summary').click()
        page.locator('[data-camera=wall-back]').click()
        page.wait_for_function('window.kitchenCamera?.fov === 9')
        page.locator('[data-tab=room]').click()
        page.locator('#room-width').fill('8000')
        page.locator('#room-width').press('Tab')
        expect(page.locator('#room-width')).to_have_value('8000')
        page.wait_for_function("""() => {
            kitchenCamera.updateMatrixWorld();
            return [0,8].every(x => Math.abs(new THREE.Vector3(x,1.35,0).project(kitchenCamera).x) < 1);
        }""", timeout=4000)

    def save_screenshot(self, page, name):
        if directory := os.getenv('PLANNER_SCREENSHOTS'):
            page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))')
            page.screenshot(path=Path(directory) / name, animations='disabled', timeout=60000)

    def test_automatic_partition_finds_only_gap_between_windows(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        url = page.url
        for offset in (850, 853):
            openings = [('front', 0, offset), ('front', offset+100, 1700-offset),
                        ('back', 0, 1800), ('left', 0, 1800), ('right', 0, 1800)]
            project = dict(layout='line', width=1800, depth=1800, height=2700, modules=[],
                           features=[dict(type='window', wall=wall, start=start, width=width,
                                          height=900, sill=1050, depth=0) for wall, start, width in openings])
            code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
            page.goto(f'{url}?project={code}')
            page.locator('#draw-wall').press('Enter')
            page.locator('#auto-wall').press('Enter')
            expect(page.locator('#feature-5-start')).to_have_value(str(offset))
        context.close()

    def test_keyboard_partition_creation(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = dict(layout='corner', width=3600, depth=3000, height=2700, features=[],
                       modules=[dict(id=1, type='base', row='left', start=2400, width=600)])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('#draw-wall').press('Enter')
        expect(page.locator('#auto-wall')).to_be_focused()
        page.keyboard.press('Enter')
        expect(page.locator('#feature-0-wall')).to_be_focused()
        expect(page.locator('#feature-0-depth')).to_have_value('900')
        saved = page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1"))')
        self.assertEqual(saved['modules'], project['modules'])
        self.assertEqual(saved['features'][0]['start'], 600)
        expect(page.locator('#wall-guide')).to_be_hidden()
        context.close()

    def test_studio_catalog_and_drawn_partition(self):
        context = self.browser.new_context(viewport={'width': 1366, 'height': 800})
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        page.locator('#dismiss-hint').click()
        page.locator('[data-tab=modules]').click()
        page.locator('[data-kind=equipment]').click()
        expect(page.locator('[data-add=hood]')).to_be_visible()
        page.locator('#search').fill('стул')
        expect(page.locator('#catalog button')).to_have_count(1)
        expect(page.locator('[data-add=stool]')).to_be_visible()
        page.locator('[data-tab=room]').click()
        page.locator('#draw-wall').click()
        start, end = page.locator('#plan').evaluate("""el => [3590,2700].map(x => {
          const p = new DOMPoint(x,1550).matrixTransform(el.getScreenCTM());
          return [p.x,p.y];
        })""")
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(*end, steps=4)
        self.assertEqual(page.evaluate('getSelection().toString()'), '')
        expect(page.locator('#plan')).to_have_css('user-select', 'none')
        page.mouse.up()
        wall = page.locator('[data-room-feature=partition] rect')
        expect(wall).to_have_attribute('width', '900')
        page.locator('#undo').click()
        expect(wall).to_have_count(0)
        page.locator('#redo').click()
        page.locator('[data-action=share]').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        page.goto(page.evaluate('navigator.clipboard.readText()'))
        page.reload()
        expect(wall).to_have_attribute('width', '900')
        expect(page.locator('#feature-2-start')).to_have_value('1500')
        context.close()

    def test_3d_dimensions_and_exact_cabinet_share(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 900})
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context, first_visit=True)
        page.locator('#dismiss-hint').click()
        expect(page.locator('#measures [data-measure=total][data-row=back]')).to_have_text('3600 мм')
        expect(page.locator('#measures [data-measure=total][data-row=left]')).to_have_text('1800 мм')
        page.locator('#dimensions').click()
        expect(page.locator('#measures')).to_be_hidden()
        page.locator('#dimensions').click()
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').nth(8).click()
        page.locator('#quick-size').click()
        before = page.locator('#top-total').inner_text()
        for name, value in dict(width=537, height=901, depth=557, start=2411).items():
            page.locator('#exact-'+name).fill(str(value))
        page.locator('#size-form button').click()
        expect(page.locator('#quick-dimensions')).to_have_text('537 × 901 × 557 мм')
        expect(page.locator('#top-total')).not_to_have_text(before)
        saved = 'JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules'
        modules = page.evaluate(saved)
        self.assertEqual(modules[8]['start'], 3011)
        self.assertEqual(modules[3]['start'], 2400)
        expect(page.locator('#measures [data-measure=total][data-row=back]')).to_have_text('3548 мм')
        for kind, val in [('width', 'Ш 537'), ('height', 'В 901'), ('depth', 'Г 557')]:
            expect(page.locator(f'#measures .active[data-measure={kind}]')).to_have_text(val)
        self.save_screenshot(page, 'precise.png')
        page.locator('#exact-start').fill('2399')
        page.locator('#size-form button').click()
        expect(page.locator('#size-error')).to_contain_text('пересекается')
        self.assertEqual(page.evaluate(saved), modules)
        page.locator('#undo').click()
        expect(page.locator('#top-total')).to_have_text(before)
        page.locator('#redo').click()
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        shared = self.guarded_page(self.browser.new_context())
        self.addCleanup(shared.context.close)
        shared.goto(page.evaluate('navigator.clipboard.readText()'))
        self.assertEqual(shared.evaluate(saved), modules)
        shared.reload()
        self.assertEqual(shared.evaluate(saved), modules)
        expect(shared.locator('#plan [data-module="9"] rect').first).to_have_attribute('height', '541')
        shared.close()
        context.close()

    def test_nudge_preserves_millimetre_offset_and_stops_at_neighbour(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = dict(layout='line', width=3000, depth=3000, height=2700, features=[], modules=[
            dict(type='base', id=1, row='back', start=1371, width=600),
            dict(type='base', id=2, row='back', start=2040, width=600)])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        module = page.locator('#plan [data-module="1"]')
        module.press('Enter')
        page.locator('#move-next').click()
        expect(page.locator('#exact-start')).to_have_value('1421')
        page.locator('#move-back').click()
        expect(page.locator('#exact-start')).to_have_value('1371')
        module.press('ArrowRight')
        expect(page.locator('#exact-start')).to_have_value('1421')
        module.press('ArrowRight')
        expect(page.locator('#exact-start')).to_have_value('1440')
        context.close()

    def test_shallow_base_and_deeper_upper_are_both_draggable(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = dict(layout='line', width=3000, depth=3000, height=2700, features=[], modules=[
            dict(type='base', id=1, row='back', start=1000, width=600, depth=350),
            dict(type='cabinet', id=2, row='back', start=1000, width=600, depth=450)])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        for depth in (275, 80):
            start, end = page.locator('#plan').evaluate("""(el,y) => [1300,1500].map(x => {
                const p = new DOMPoint(x,y).matrixTransform(el.getScreenCTM());
                return [p.x,p.y];
            })""", depth)
            page.mouse.move(*start)
            page.mouse.down()
            page.mouse.move(*end, steps=4)
            page.mouse.up()
        self.assertEqual(page.evaluate("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
            .modules.map(m => m.start)"""), [1200, 1200])
        context.close()

    def test_chimney_height_matches_saved_3d_geometry(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [dict(type='hood', id=1, row='back', start=600, width=600)])
        page.locator('[data-tab=finish]').click()
        page.locator('#extractor').select_option('chimney')
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').click()
        page.locator('#quick-size').click()
        page.locator('#exact-height').fill('1080')
        page.locator('#size-form button').click()
        expect(page.locator('#quick-dimensions')).to_have_text('600 × 1080 × 340 мм')
        page.reload()
        self.watch_scene(page)
        self.assertTrue(page.evaluate("""blocks.some(b =>
            Math.abs(b.max.x-b.min.x-.252)<.001 && Math.abs(b.max.z-b.min.z-.26)<.001 &&
            Math.abs(b.min.y-1.603)<.001 && Math.abs(b.max.y-2.535)<.001)"""))

    def test_upper_size_respects_window_and_ceiling(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = dict(layout='line', width=3000, depth=3000, height=2400,
                       features=[dict(type='window', wall='back', start=500, width=900,
                                      height=200, sill=2200, depth=0)],
                       modules=[dict(type='cabinet', id=1, row='back', start=500, width=600)])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').click()
        page.locator('#quick-size').click()
        expect(page.locator('#exact-height')).to_have_attribute('max', '945')
        page.locator('#exact-height').fill('746')
        page.locator('#size-form button').click()
        expect(page.locator('#size-error')).to_contain_text('пересекается')
        page.locator('#exact-height').fill('745')
        page.locator('#size-form button').click()
        expect(page.locator('#quick-dimensions')).to_have_text('600 × 745 × 340 мм')
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(1)
        expect(page.locator('#feature-0-sill')).to_have_value('2200')
        context.close()

    def test_island_appliance_focus_uses_aisle(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 900})
        page = self.open_planner(context)
        project = dict(layout='island', width=3600, depth=3000, height=2700, features=[], modules=[
            dict(type='tall', id=1, row='back', start=1500, width=600),
            dict(type='oven', id=2, row='island', start=650, width=900)])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
        page.evaluate("""() => {
            const Camera = THREE.PerspectiveCamera;
            THREE.PerspectiveCamera = class extends Camera {
                constructor(...args) { super(...args); if (args[0] === 36) window.kitchenCamera = this; }
            };
        }""")
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').nth(1).click()
        page.locator('#view3d').click()
        page.locator('#dimensions').click()
        for appliance in ('oven', 'sink', 'hob'):
            page.locator('#quick-type').select_option(appliance)
            expect(page.locator('#quick-type')).to_have_value(appliance)
            page.locator('#focus-module').click()
            self.assertTrue(page.evaluate('kitchenCamera.position.z > .6 && kitchenCamera.position.z < 1.35'))
            self.save_screenshot(page, f'island-{appliance}.png')
            if appliance == 'oven':
                page.set_viewport_size({'width': 390, 'height': 844})
                page.wait_for_function('kitchenCamera.aspect < .8')
                page.locator('#focus-module').click()
                self.save_screenshot(page, 'island-portrait.png')
                self.assertTrue(page.evaluate("""() => {
                    kitchenCamera.updateMatrixWorld();
                    return [1.35, 2.25].every(x => [0, .888].every(y =>
                        Math.abs(new THREE.Vector3(x, y, 1.33).project(kitchenCamera).x) < .98));
                }"""))
                page.locator('#scene canvas').click(position={'x': 20, 'y': 20})
                expect(page.locator('#quick-edit')).to_be_hidden()
                page.set_viewport_size({'width': 1440, 'height': 900})
                page.wait_for_function('kitchenCamera.aspect > 1')
                self.assertEqual(page.evaluate('kitchenCamera.fov'), 86)
                page.locator('#module-list button').nth(1).click()
            page.locator('#camera-tools [data-camera=studio]').click()
            self.assertEqual(page.evaluate('kitchenCamera.fov'), 36)
        context.close()

    def test_towers_racks_and_profiles_round_trip(self):
        context = self.browser.new_context(viewport={'width': 1500, 'height': 900})
        self.addCleanup(context.close)
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        self.load_project(page, [])
        page.locator('#dismiss-hint').click()
        page.locator('#next-modules').click()
        page.locator('#category').select_option('all')
        names = ['duoTower','wineBase','glassBase','drawers','base','ovenTower','wineUpper','cabinet','cabinet']
        for name in names:
            page.locator(f'[data-add={name}]').click()
            expect(page.locator('#quick-type')).to_have_value(name)
        page.locator('[data-tab=finish]').click()
        page.locator('#view3d').click()
        page.locator('#dimensions').click()
        page.locator('#camera-tools [data-camera=front]').click()
        def amount(locator):
            return int(''.join(filter(str.isdecimal, locator.inner_text())))
        total = page.locator('#top-total')
        plain = amount(total)
        for profile,rate in [('frame',3200),('reed',4100)]:
            page.locator(f'[data-profile={profile}]').click()
            expect(page.locator('#view3d')).to_be_enabled()
            # Only the opaque doors and drawers are profiled, not glass, racks or appliance openings.
            charge = sum(round(.6*h*rate/1000) for h in [1073,1463,747,747,720,720])
            self.assertEqual(amount(page.locator('#profile-cost')), charge)
            self.assertEqual(amount(total), plain+charge)
            self.save_screenshot(page, f'towers-{profile}.png')
        page.locator('#undo').click()
        expect(page.locator('[data-profile=frame]')).to_have_attribute('aria-pressed','true')
        page.locator('#redo').click()
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        page.evaluate('window.print = () => {}')
        page.locator('#print').click()
        expect(page.locator('#print-plan')).to_contain_text('Рисунок фасадов: Рейка',timeout=30000)
        expect(page.locator('#print-plan')).to_contain_text('мест для бутылок: 12')
        fresh = self.browser.new_context()
        self.addCleanup(fresh.close)
        shared = self.guarded_page(fresh)
        shared.goto(page.evaluate('navigator.clipboard.readText()'))
        expect(shared.locator('#top-total')).to_have_text(total.inner_text())
        expect(shared.locator('[data-profile=reed]')).to_have_attribute('aria-pressed','true')
        saved = shared.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1"))')
        self.assertEqual([m['type'] for m in saved['modules']],names)

    def test_legacy_profile_and_appliance_cutouts(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        modules = [
            dict(id=1,type='oven',row='back',width=600,start=0),
            dict(id=2,type='microwave',row='back',width=600,start=0),
            dict(id=3,type='appliance',row='back',width=800,start=600),
            dict(id=4,type='openBase',row='island',width=450,start=0),
            dict(id=5,type='base',row='island',width=600,start=450),
        ]
        self.load_project(page,modules,layout='island')
        expect(page.locator('#plan [data-module]')).to_have_count(len(modules))
        expect(page.locator('[data-profile=plain]')).to_have_attribute('aria-pressed','true')
        page.locator('[data-tab=finish]').click()
        page.locator('[data-profile=frame]').click()
        charge = sum(round(w*h*3200/1e6) for w,h in [(600,128),(600,316),(800,1669),(600,747)])
        self.assertEqual(int(''.join(filter(str.isdecimal,page.locator('#profile-cost').inner_text()))),charge)

    def test_phone_profiles_on_existing_project(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context, first_visit=True)
        page.locator('#dismiss-hint').tap()
        page.locator('#open-editor').tap()
        page.locator('[data-tab=finish]').tap()
        plain = page.locator('#top-total').inner_text()
        for style in ('reed','frame','plain','frame'):
            page.locator('[data-profile='+style+']').tap()
            self.assertEqual(page.locator('#top-total').inner_text()==plain, style=='plain')
        self.assertTrue(page.locator('#profile').evaluate('el => el.scrollWidth <= el.clientWidth'))
        self.save_screenshot(page,'phone-profile.png')
        page.reload()
        expect(page.locator('[data-profile=frame]')).to_have_attribute('aria-pressed','true')
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)

    def test_appliance_closeups(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 900})
        page = self.open_planner(context, first_visit=True)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.locator('#dismiss-hint').click()
        page.locator('#dimensions').click()
        for index, name in [(3,'oven'), (1,'sink'), (5,'hood')]:
            if name == 'hood':
                page.locator('[data-tab=finish]').click()
                page.locator('#extractor').select_option('chimney')
            page.locator('[data-tab=modules]').click()
            page.locator('#module-list button').nth(index).click()
            page.locator('#fold').click()
            page.locator('#focus-module').click()
            expect(page.locator('#camera-tools [data-camera=studio]')).to_have_attribute('aria-pressed','false')
            expect(page.locator('#scene canvas')).to_be_visible()
            self.save_screenshot(page, f'appliance-{name}.png')
            page.locator('#camera-tools [data-camera=studio]').click()
        self.assertEqual(errors, [])
        context.close()

    def test_phone_dimensions_follow_camera(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        page = self.open_planner(context, first_visit=True)
        page.locator('#dismiss-hint').tap()
        for view in ('front', 'aerial', 'studio'):
            page.locator(f'#camera-tools [data-camera={view}]').tap()
            page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))')
            expect(page.locator('#measures [data-measure=width]').first).to_be_visible()
            self.assertTrue(page.locator('#measures rect').evaluate_all("""els => {
                const boxes = els.map(el => el.getBoundingClientRect());
                return boxes.every((a,i) => a.left >= 0 && a.right <= innerWidth &&
                    a.bottom < document.querySelector('#camera-tools').getBoundingClientRect().top &&
                    boxes.slice(i+1).every(b => a.left >= b.right || a.right <= b.left ||
                        a.top >= b.bottom || a.bottom <= b.top));
            }"""))
        page.locator('#dimensions').tap()
        expect(page.locator('#measures')).to_be_hidden()
        page.locator('#dimensions').tap()
        expect(page.locator('#measures')).to_be_visible()
        context.close()
        if engine != self.browser:
            engine.close()

    def test_phone_custom_drawer_size(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        page = self.open_planner(context)
        page.locator('#dismiss-hint').tap()
        page.evaluate("""() => {
            const Controls = THREE.OrbitControls;
            THREE.OrbitControls = class extends Controls {
                constructor(...args) { super(...args); window.drawerCamera = this.object; }
            };
        }""")
        page.locator('#view3d').tap()
        width = page.locator('#measures [data-id="1"][data-measure=width]')
        expect(width).to_be_visible()
        point = page.locator('#scene canvas').evaluate("""canvas => {
            const b = canvas.getBoundingClientRect();
            drawerCamera.updateMatrixWorld();
            const p = new THREE.Vector3(.9,.45,.6).project(drawerCamera);
            return [b.x+(p.x+1)*b.width/2,b.y+(1-p.y)*b.height/2];
        }""")
        page.touchscreen.tap(*point)
        expect(page.locator('#quick-name')).to_contain_text('ящиками')
        expect(page.locator('#measures .active[data-measure=depth]')).to_have_text('Г 600')
        self.save_screenshot(page, 'phone-selected.png')
        page.locator('#quick-size').tap()
        page.locator('#exact-width').fill('543')
        page.locator('#exact-height').fill('876')
        page.locator('#exact-depth').fill('589')
        page.locator('#size-form button').tap()
        expect(page.locator('#quick-dimensions')).to_have_text('543 × 876 × 589 мм')
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth'), 390)
        self.save_screenshot(page, 'phone-precise.png')
        page.locator('#close-editor').tap()
        expect(width).to_have_text('543')
        context.close()
        if engine != self.browser:
            engine.close()

    def test_first_visit_project_tools_and_camera(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 900})
        page = self.open_planner(context, first_visit=True)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        expect(page.locator('#scene canvas')).to_be_visible()
        expect(page.locator('#inspector')).to_be_hidden()
        page.locator('#dismiss-hint').click()
        self.save_screenshot(page, 'studio-home.png')
        page.locator('[data-motion=right]').click()
        expect(page.locator('#camera-tools [data-camera=studio]')).to_have_attribute('aria-pressed', 'false')
        page.locator('#camera-tools [data-camera=studio]').click()
        page.locator('[data-tab=modules]').click()
        expect(page.locator('[data-add=base] svg')).to_be_visible()
        self.save_screenshot(page, 'studio-modules.png')
        page.locator('#fold').click()
        page.locator('.tools [data-action=draw-wall]').click()
        expect(page.locator('#wall-guide')).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.locator('#wall-guide')).to_be_hidden()
        page.once('dialog', lambda dialog: dialog.accept())
        page.locator('#empty').click()
        expect(page.locator('#plan [data-module]')).to_have_count(0)
        page.once('dialog', lambda dialog: dialog.dismiss())
        page.locator('#demo').click()
        expect(page.locator('#plan [data-module]')).to_have_count(0)
        page.once('dialog', lambda dialog: dialog.accept())
        page.locator('#demo').click()
        expect(page.locator('#plan [data-module]')).to_have_count(12)
        page.locator('.tools .send').click()
        expect(page.locator('#lead-form')).to_be_in_viewport()
        self.assertEqual(errors, [])
        context.close()

    def test_corner_units_match_scene_plan_and_estimate(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        page.locator('[data-tab=finish]').click()
        page.locator('#facade').select_option('enamel')
        page.locator('#worktop').select_option('stone')
        page.locator('#plinth').select_option('color')
        page.locator('[data-tab=room]').click()
        page.evaluate("""() => {
            window.createKitchenScene = () => ({
                build(s, parts, palette, selected, corners) { window.sceneCorners = corners; }
            });
        }""")
        corners = page.locator('#plan [data-corner-unit]')
        expect(corners).to_have_count(1)
        expect(page.locator('#estimate-body .spec')).to_contain_text('угловых: 1')

        def finish_totals():
            return [int(''.join(c for c in page.locator('#estimate-body .breakdown div')
                                .filter(has=page.get_by_text(label, exact=True)).locator('dd').inner_text()
                                if c.isdecimal()))
                    for label in ('Доплата за фасады', 'Столешница', 'Цоколь')]

        with_corner = finish_totals()
        page.locator('#view3d').click()
        page.wait_for_function('window.sceneCorners?.length === 1')
        page.locator('#view2d').click()
        page.locator('#plan [data-module="8"]').click()
        page.locator('#remove').click()
        expect(corners).to_have_count(0)
        expect(page.locator('#estimate-body .spec')).not_to_contain_text('угловых')
        self.assertEqual([before-after for before, after in zip(with_corner, finish_totals())],
                         [10200, 19560, 780])  # Removed the 600 mm base and its 600 mm corner.
        page.locator('#view3d').click()
        page.wait_for_function('window.sceneCorners?.length === 0')
        page.locator('#view2d').click()
        page.evaluate("""() => {
            const key = 'mb48-kitchen-project-v1';
            const draft = JSON.parse(localStorage.getItem(key));
            draft.layout = 'u';
            draft.modules = [];
            localStorage.setItem(key, JSON.stringify(draft));
        }""")
        page.reload()
        expect(corners).to_have_count(0)
        expect(page.locator('#estimate-body .spec')).to_contain_text('модулей: 0')
        page.locator('#room-width').fill('3001')
        page.locator('#room-width').press('Tab')
        page.locator('#next-modules').click()
        page.locator('[data-add=base]').click()
        page.locator('#add-wall').select_option('right')
        page.locator('[data-add=base]').click()
        start, end = page.locator('#plan').evaluate("""el => [900, 2350].map(x => {
            const p = new DOMPoint(x, 300).matrixTransform(el.getScreenCTM());
            return [p.x,p.y];
        })""")
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(*end, steps=5)
        page.mouse.up()
        self.assertEqual(page.evaluate("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
            .modules.find(m => m.id === 1).start"""), 1801)
        expect(corners).to_have_count(1)
        expect(page.locator('#estimate-body .spec')).to_contain_text('угловых: 1')
        page.locator('#add-wall').select_option('back')
        page.locator('[data-add=base]').click()
        page.locator('#plan [data-module="3"]').press('ArrowRight')
        for _ in range(12):
            page.locator('#plan [data-module="3"]').press('ArrowRight')
        self.assertEqual(page.evaluate("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
            .modules.find(m => m.id === 3).start"""), 1201)
        context.close()

    def test_invalid_share_finishes_default_and_failed_import_preserves_draft(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        url = page.url
        key = 'mb48-kitchen-project-v1'
        project = {
            'layout': 'line', 'width': 4200, 'depth': 3000, 'height': 2700, 'modules': [],
            'finish': {'color': ['blue'], 'facade': 42, 'upper-facade': ['ivory'],
                       'worktop': 'not-a-finish', 'handles': 'black', 'plinth': None, 'floor': {}},
        }

        def share():
            code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
            return f'{url}?project={code}'

        page.goto(share())
        expect(page.locator('#estimate-body .spec')).to_contain_text('4200')
        self.assertEqual(page.evaluate('(key) => JSON.parse(localStorage.getItem(key)).finish', key),
                         {'color': 'sage', 'facade': 'enamel', 'profile': 'plain', 'upper-facade': 'same',
                          'worktop': 'stone', 'handles': 'black', 'plinth': 'color', 'floor': 'oak',
                          'wall': 'linen', 'backsplash': 'stone', 'lighting': 'led', 'cornice': 'none',
                          'basin': 'steel', 'tap': 'steel', 'extractor': 'builtIn', 'rail': 'none',
                          'grip': 'horizontal', 'corpus': 'facade', 'edge': 'same', 'plinthHeight': '100', 'topThickness': '38', 'board': '18', 'lightRail': 'none', 'lowerDepth': '600', 'upperDepth': '340',
                          'pendant': 'dome', 'tableStyle': 'nord', 'stoolStyle': 'cafe'})
        saved = page.evaluate('(key) => localStorage.getItem(key)', key)
        project['layout'] = ['line']
        page.goto(share())
        expect(page.locator('#project-status')).to_contain_text('Не удалось открыть проект')
        self.assertEqual(page.evaluate('(key) => localStorage.getItem(key)', key), saved)

        project['layout'] = 'line'
        project['width'] = 4800
        page.add_init_script("""(() => {
            const set = Element.prototype.setAttribute;
            Element.prototype.setAttribute = function (name, value) {
                if (this.id === 'plan' && name === 'viewBox' && value === '-280 -320 5360 3640')
                    throw new Error('Simulated render failure');
                return set.call(this, name, value);
            };
        })()""")
        page.goto(share())
        expect(page.locator('#project-status')).to_contain_text('Не удалось открыть проект')
        expect(page.locator('#estimate-body .spec')).to_contain_text('4200')
        self.assertEqual(page.evaluate('(key) => localStorage.getItem(key)', key), saved)
        context.close()

    def test_imported_draft_and_large_lead_keep_project(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        modules = [
            {'id': 999900 + i, 'type': 'cabinet' if i >= 24 else 'base',
             'width': 300, 'row': 'back', 'start': (i % 24) * 300}
            for i in range(48)
        ]
        project = {
            'layout': 'line', 'width': 9000, 'depth': 3000, 'height': 2700,
            'finish': {'color': 'sage', 'facade': 'film', 'worktop': 'stone', 'handles': 'bar', 'plinth': 'color'},
            'modules': modules,
        }
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}#project={code}')
        expect(page.locator('#plan [data-module]')).to_have_count(48)
        expect(page.locator('#upper-facade')).to_have_value('same')
        self.assertNotIn('project=', page.url)
        page.locator('#room-width').fill('8900')
        page.locator('#room-width').press('Tab')
        page.reload()
        expect(page.locator('#room-width')).to_have_value('8900')
        sent = []

        def submit(route):
            payload = route.request.post_data_json
            sent.append(payload)
            route.fulfill(status=200, json={'ok': True, 'requestId': payload['requestId']})

        page.route('**/api/request.php', submit)
        page.locator('[name=name]').fill('Анна')
        page.locator('[name=phone]').fill('+7 900 123 45 67')
        page.locator('[name=channel][value=MAX]').check()
        page.locator('[name=comment]').fill('а' * 900)
        page.locator('[name=consent]').check()
        page.locator('#lead-submit').click()
        expect(page.locator('#lead-status')).to_contain_text('Проект отправлен')
        self.assertEqual(sent[0]['comment'], 'а' * 900)
        self.assertLessEqual(len(json.dumps(sent[0],ensure_ascii=False).encode()),32768)
        self.assertIn('Ориентир: ',sent[0]['project']['overview'])
        self.assertIn('Модулей: 48',sent[0]['project']['overview'])
        link = page.url.split('#')[0]+'#project='+sent[0]['project']['code']
        other = self.browser.new_context()
        shared = self.guarded_page(other)
        shared.goto(link)
        expect(shared.locator('#plan [data-module]')).to_have_count(48)
        expect(shared.locator('#room-width')).to_have_value('8900')
        page.evaluate("""() => {
            history.replaceState(null, '', '/' + 'p'.repeat(1700) + '/kitchen-3d.html');
        }""")
        page.locator('[name=name]').fill('Анна')
        page.locator('[name=phone]').fill('+7 900 123 45 67')
        page.locator('[name=channel][value="Звонок"]').check()
        page.locator('[name=comment]').fill('а' * 900)
        page.locator('[name=consent]').check()
        page.locator('#lead-submit').click()
        expect(page.locator('#lead-status')).to_contain_text('Проект отправлен')
        self.assertEqual(sent[1]['project'],sent[0]['project'])
        self.assertEqual(sent[1]['comment'],'а' * 900)
        self.assertEqual(sent[1]['channel'],'Звонок')
        other.close()
        context.close()

    def test_desktop_layout_drag_resize_3d_and_share(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        expect(page.locator('#onboarding')).to_be_visible()
        page.locator('#dismiss-hint').click()
        page.reload()
        expect(page.locator('#onboarding')).to_be_hidden()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.locator('#view3d').click()
        expect(page.locator('#scene canvas')).to_be_visible()
        self.assertGreater(page.locator('#viewport').bounding_box()['height'], 650)
        self.save_screenshot(page, 'kitchen-desktop-3d.png')
        page.get_by_role('button', name='На весь экран').click()
        expect(page.get_by_role('button', name='Выйти из полноэкранного режима')).to_have_attribute('aria-pressed', 'true')
        page.get_by_role('button', name='Выйти из полноэкранного режима').press('Enter')
        page.wait_for_function('document.fullscreenElement === null')
        expect(page.get_by_role('button', name='На весь экран')).to_have_attribute('aria-pressed', 'false')
        page.locator('#view2d').click()
        page.locator('[data-layout=u]').click()
        page.locator('#next-modules').click()
        page.locator('#add-wall').select_option('right')
        page.locator('[data-add=base]').click()
        module = page.locator('#plan [data-module="13"]')
        expect(module).to_be_visible()
        page.locator('#module-width').select_option('800')
        bounds = module.bounding_box()
        x, y = bounds['x'] + bounds['width']/2, bounds['y'] + bounds['height']/2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y + 52, steps=5)
        page.mouse.up()
        start = page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules.at(-1).start')
        self.assertGreater(start, 600)
        page.locator('#remove').click()
        expect(module).to_have_count(0)
        page.locator('#undo').click()
        expect(module).to_have_count(1)
        page.locator('[data-tab=finish]').click()
        page.locator('[data-color=oak]').click()
        upper = page.locator('#upper-facade')
        expect(upper).to_have_value('ivory')
        upper.select_option('same')
        upper_rect = page.locator('#plan [data-module="5"] rect').first
        expect(upper_rect).to_have_attribute('fill', '#ae8056')
        upper.select_option('blue')
        expect(upper_rect).to_have_attribute('fill', '#536d81')
        page.locator('#worktop').select_option('stone')
        page.locator('#floor').select_option('tile')
        self.save_screenshot(page, 'kitchen-desktop-2d.png')
        page.locator('#view3d').click()
        expect(page.locator('#scene canvas')).to_be_visible()
        expect(page.locator('#plan')).to_be_hidden()
        self.assertEqual(page.locator('#scene').bounding_box()['y'], page.locator('#viewport').bounding_box()['y'])
        page.get_by_role('button', name='Спереди').click()
        expect(page.get_by_role('button', name='Спереди')).to_have_attribute('aria-pressed','true')
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        url = page.evaluate('navigator.clipboard.readText()')
        fresh = self.browser.new_context()
        self.addCleanup(fresh.close)
        shared = self.guarded_page(fresh)
        shared.goto(url)
        expect(shared.locator('[data-layout=u]')).to_have_attribute('aria-pressed', 'true')
        expect(shared.locator('#upper-facade')).to_have_value('blue')
        expect(shared.locator('#plan [data-module]')).to_have_count(13)
        shared.reload()
        expect(shared.locator('#plan [data-module]')).to_have_count(13)
        with page.expect_download() as download:
            page.locator('#screenshot').click()
        self.assertEqual(download.value.suggested_filename, 'plan-kuhni.png')
        page.evaluate('window.print = () => {}')
        page.locator('#print').click(timeout=75000)
        expect(page.locator('#print-plan svg')).to_have_count(1)
        expect(page.locator('#print-plan img')).to_have_attribute('src', re.compile(r'^data:image/png;base64,'))
        page.emulate_media(media='print')
        expect(page.locator('.skip')).to_be_hidden()
        expect(page.locator('#print-plan')).to_contain_text('Пол: Светлая плитка')
        pdf = page.pdf(format='A4')
        self.assertEqual(len(re.findall(rb'/Type\s*/Page\b', pdf)), 1)
        self.assertEqual(errors, [])

    def test_legacy_compact_sizes_and_storage_reset(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = ['line', 3600, 3000, 2700, {}, '1,base,back,0,go;2,cabinet,back,0,go,k0,bo', None, []]
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}#project={code}')
        page.reload()
        page.locator('#dismiss-hint').click()
        page.locator('#next-modules').click()
        page.locator('#module-list button').nth(1).click()
        page.locator('#storage summary').click()
        expect(page.locator('#shelf-count')).to_have_value('2')
        expect(page.locator('#reset-storage')).to_be_hidden()
        initial = page.locator('#top-total').inner_text()
        page.locator('#shelf-count').select_option('0')
        expect(page.locator('#storage-cost')).to_contain_text('-1')
        page.locator('#reset-storage').click()
        expect(page.locator('#top-total')).to_have_text(initial)
        expect(page.locator('#shelf-count')).to_have_value('2')
        saved = page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules')
        self.assertEqual(saved[1], dict(id=2, type='cabinet', width=600, depth=420, start=0, row='back'))
        context.close()

    def test_module_replacement_preserves_size_or_asks_before_changing_it(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [dict(id=1,type='base',row='back',start=300,width=600),
                                 dict(id=2,type='base',row='back',start=900,width=600)])
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').first.click()
        page.locator('#quick-type').select_option('drawers')
        def first_module():
            return page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules[0]")
        self.assertEqual((first_module()['type'],first_module()['width'],first_module()['start']),('drawers',600,300))
        messages = []
        def decline(dialog):
            messages.append(dialog.message)
            dialog.dismiss()
        page.once('dialog',decline)
        page.locator('#quick-type').select_option('bottle')
        self.assertIn('ширина: 600 →',messages[0])
        expect(page.locator('#quick-type')).to_have_value('drawers')
        self.assertEqual(first_module()['width'],600)

    def test_tiers_label_preserved_individual_materials(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [dict(id=1,type='base',row='back',start=0,width=600,front={'facade':'plastic'}),
                                 dict(id=2,type='base',row='back',start=600,width=600)])
        page.locator('#editor-tabs [data-estimate]').click()
        expect(page.locator('#estimate-tiers .tier-status')).to_contain_text('Индивидуальные материалы фасадов сохраняются')
        cards = page.locator('#estimate-tiers [data-tier]')
        for card in cards.all():
            card.click()
            expect(page.locator('#top-total')).to_have_text(card.locator('strong').inner_text())
            self.assertEqual(page.evaluate("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
                .modules.map(m => m.front?.facade ?? null)"""), ['plastic', None])

    def test_tiers_compare_change_and_share_same_layout(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.locator('#editor-tabs [data-estimate]').click()
        cards = page.locator('#estimate-tiers [data-tier]')
        expect(cards.locator('b')).to_have_text(['Стандарт', 'Комфорт', 'Премиум'])
        expect(cards.nth(1)).to_have_attribute('aria-pressed', 'true')
        self.save_screenshot(page, 'tiers-desktop.png')

        def amounts():
            return [int(''.join(filter(str.isdecimal, text))) for text in cards.locator('strong').all_text_contents()]

        prices = amounts()
        self.assertTrue(prices[0] < prices[1] < prices[2])
        previous = prices[1]
        layout = None
        for i in [0, 1, 2]:
            card = cards.nth(i)
            delta = prices[i] - previous
            expect(card.locator('span')).to_have_text(('+' if delta > 0 else '−') + f'{abs(delta):,} ₽'.replace(',', ' '))
            card.click()
            previous = prices[i]
            expect(card).to_have_attribute('aria-pressed', 'true')
            expect(page.locator(f'#finish-tiers [data-tier="{i}"]')).to_have_attribute('aria-pressed', 'true')
            expect(page.locator('#top-total')).to_have_text(card.locator('strong').inner_text())
            expect(page.locator('.total dd')).to_have_text(f'{prices[i]:,} ₽'.replace(',', ' '))
            draft = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
            finish = draft.pop('finish')
            self.assertEqual(finish['facade'], ['laminate','film','enamel'][i])
            self.assertEqual(finish['color'], 'sage')
            self.assertEqual(finish['upper-facade'], 'ivory')
            if layout is None:
                layout = draft
            self.assertEqual(layout, draft)
            self.assertEqual(amounts(), prices)
        page.locator('#undo').click()
        expect(cards.nth(1)).to_have_attribute('aria-pressed', 'true')
        page.locator('#redo').click()
        page.reload()
        expect(cards.nth(2)).to_have_attribute('aria-pressed', 'true')
        page.locator('[data-tab=finish]').click()
        page.locator('#worktop').select_option('wood')
        expect(page.locator('#estimate-tiers [aria-pressed=true]')).to_have_count(0)
        expect(page.locator('#finish-tiers .tier-status')).to_contain_text('Своя отделка')
        page.locator('#finish-tiers [data-tier="0"]').click()
        page.locator('[data-profile=frame]').click()
        self.assertTrue(all(a > b for a,b in zip(amounts(), prices)))
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        shared = self.guarded_page(context)
        shared.goto(page.evaluate('navigator.clipboard.readText()'))
        expect(shared.locator('#estimate-tiers [aria-pressed=true] b')).to_have_text('Стандарт')
        expect(shared.locator('#top-total')).to_have_text(page.locator('#top-total').inner_text())
        shared.once('dialog', lambda dialog: dialog.accept())
        shared.locator('#empty').click()
        expect(shared.locator('#estimate-tiers')).to_be_hidden()

    def test_tiers_mobile_controls_fit_and_sync(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.locator('#dock-total').tap()
        self.save_screenshot(page, 'tiers-mobile.png')
        for width,height in [(320,568),(568,320),(390,844)]:
            page.set_viewport_size(dict(width=width,height=height))
            page.locator('#estimate-tiers [data-tier="2"]').tap()
            expect(page.locator('#dock-total')).to_have_text(page.locator('.total dd').inner_text())
            page.locator('.back-to-studio').tap()
            page.locator('#open-editor').tap()
            page.locator('[data-tab=finish]').tap()
            if width == 320:
                expect(page.locator('#finish-tiers [data-tier="2"]')).to_be_in_viewport(ratio=1)
            expect(page.locator('#finish-tiers [aria-pressed=true] b')).to_have_text('Премиум')
            page.locator('#finish-tiers [data-tier="1"]').tap()
            expect(page.locator('#estimate-tiers [aria-pressed=true] b')).to_have_text('Комфорт')
            self.assertTrue(page.evaluate("""() => [...document.querySelectorAll(
                '#estimate-tiers, #finish-tiers, [data-tier], .dock')].every(el => el.scrollWidth <= el.clientWidth)"""))
            self.save_screenshot(page, f'tier-editor-{width}.png')
            page.locator('#close-editor').tap()
            page.locator('#dock-total').tap()

    def check_showroom_photos(self, page):
        photos = page.locator('#sample-list .sample-photo')
        expect(photos).to_have_count(6)
        positions = photos.evaluate_all("""async photos => {
            const styles = photos.map(photo => getComputedStyle(photo));
            const image = new Image();
            image.src = styles[0].backgroundImage.slice(5,-2);
            await image.decode();
            return styles.map(style => style.backgroundPosition);
        }""")
        self.assertEqual(len(set(positions)), 6)
        active = page.locator('#sample-list .sample-photo:visible')
        expect(active).to_have_count(2)
        for photo in active.all():
            image = photo.locator('img')
            image.evaluate('img => img.decode()')
            self.assertTrue(image.evaluate("""img => img.naturalWidth >= img.clientWidth &&
                img.clientHeight <= img.closest('.sample-gallery').clientHeight + 1"""))

    def test_showroom_samples_match_homepage_and_share(self):
        context = self.browser.new_context(permissions=['clipboard-read','clipboard-write'])
        self.addCleanup(context.close)
        page = self.open_planner(context)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        homepage = (Path(__file__).resolve().parents[1] / 'index.html').read_text()
        prices = re.findall(r'kp-tier__val">([\d ]+) ₽', homepage)
        widths = re.findall(r'Чертёж и размеры кухни .*? — ([\d ]+) мм', homepage)
        photos = re.findall(r'<img src="([^"]+)" alt="Кухня [12] «', homepage)
        self.assertEqual(len(photos), 6)
        self.assertEqual((len(prices), len(widths)), (6, 6))
        page.locator('#editor-tabs [data-samples]').click()
        expect(page.locator('[data-sample]')).to_have_count(6)
        expect(page.locator('[data-sample][aria-pressed=true] b')).to_have_text(['Комфорт', 'Комфорт'])
        self.check_showroom_photos(page)
        self.save_screenshot(page, 'samples-desktop.png')
        page.once('dialog', lambda dialog: dialog.dismiss())
        page.locator('[data-sample]').first.click()
        page.locator('#sample-list .primary').first.click()
        expect(page.locator('#samples')).to_be_visible()
        expect(page.locator('#plan [data-module]')).to_have_count(12)
        page.on('dialog', lambda dialog: dialog.accept())
        for i, (price, width) in enumerate(zip(prices, widths)):
            if i:
                page.locator('#editor-tabs [data-samples]').click()
            card = page.locator('[data-sample]').nth(i)
            expect(card).to_contain_text(f'от {price} ₽')
            expect(card).to_contain_text(width+' мм')
            card.click()
            expect(card).to_have_attribute('aria-pressed', 'true')
            group = page.locator('#sample-list section').nth(i//3)
            image = group.locator('.sample-photo:visible img')
            expect(image).to_have_attribute('src', photos[i])
            image.evaluate('img => img.decode()')
            expect(group.locator('.primary')).to_contain_text(card.locator('b').inner_text())
            group.locator('.primary').click()
            expect(page.locator('#top-total')).to_have_text(f'от {price} ₽')
            expect(page.locator('#estimate-tiers [aria-pressed=true] b')).to_have_text(card.locator('b').text_content())
            expect(page.locator('#estimate-tiers .tier-status')).to_contain_text(f'от {price} ₽')
            expect(page.locator('#estimate-body .breakdown')).to_have_count(0)
            expect(page.locator('#module-list')).not_to_contain_text('₽')
            draft = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
            self.assertEqual(draft['width'], int(width.replace(' ', '')))
            self.assertEqual(draft['finish']['extractor'], 'angled' if i < 3 else 'builtIn')
            modules = draft['modules']
            self.assertIn('freeFridge' if i < 3 else 'fridge', [m['type'] for m in modules])
            hood = next(m for m in modules if m['type'] == 'hood')
            hob = next(m for m in modules if m['type'] in ('oven', 'hob'))
            self.assertEqual(2*hood['start']+hood['width'], 2*hob['start']+hob['width'])
            page.locator('#share').click()
            expect(page.locator('#project-status')).to_contain_text('скопирована')
            link = page.evaluate('navigator.clipboard.readText()')
            shared = self.guarded_page(context)
            shared.goto(link)
            expect(shared.locator('#top-total')).to_have_text(f'от {price} ₽')
            expect(shared.locator('#plan [data-module]')).to_have_count(len(modules))
            shared.close()
        page.locator('#undo').click()
        expect(page.locator('#top-total')).to_have_text('от 223 000 ₽')
        page.locator('#redo').click()
        expect(page.locator('#top-total')).to_have_text('от 284 000 ₽')
        self.assertFalse(errors)

    def test_locking_and_new_cabinet_depth_keep_sample_price(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.on('dialog', lambda dialog: dialog.accept())
        page.locator('#editor-tabs [data-samples]').click()
        page.locator('[data-sample=soloStandard]').click()
        page.locator('#sample-list .primary').first.click()
        page.locator('#next-modules').click()
        page.locator('#module-list button').nth(1).click()
        page.locator('#lock-module').click(force=True)
        page.locator('#lowerDepth').select_option('500',force=True)
        page.locator('#grip').select_option('vertical',force=True)
        expect(page.locator('#top-total')).to_contain_text('≈')
        page.locator('#grip').select_option('horizontal',force=True)
        expect(page.locator('#top-total')).to_have_text('от 98 000 ₽')
        page.locator('[data-tab=objects]').click()
        for family, option in [('tableStyle','bistro'), ('stoolStyle','wire'), ('pendant','flute')]:
            page.locator('#object-family').select_option(family)
            page.locator(f'[data-object={option}]').click()
            expect(page.locator('#top-total')).to_have_text('от 98 000 ₽')

    def test_showroom_restoring_standard_shelves_restores_sample_price(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.on('dialog', lambda dialog: dialog.accept())
        page.locator('#editor-tabs [data-samples]').click()
        page.locator('[data-sample=soloStandard]').click()
        page.locator('#sample-list .primary').first.click()
        page.locator('#next-modules').click()
        page.locator('#module-list button').nth(1).click()
        page.locator('#storage summary').click()
        page.locator('#shelf-count').select_option('0')
        expect(page.locator('#top-total')).to_contain_text('≈')
        page.locator('#shelf-count').select_option('1')
        expect(page.locator('#top-total')).to_have_text('от 98 000 ₽')
        page.locator('#divider').select_option('2')
        expect(page.locator('#top-total')).to_contain_text('≈')
        page.locator('#divider').select_option('1')
        page.reload()
        expect(page.locator('#top-total')).to_have_text('от 98 000 ₽')

    def test_showroom_price_ignores_hidden_hood_cabinet_finish(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.on('dialog', lambda dialog: dialog.accept())
        page.locator('#editor-tabs [data-samples]').click()
        page.locator('[data-sample=soloStandard]').click()
        page.locator('#sample-list .primary').first.click()
        page.locator('[data-tab=finish]').click()
        page.locator('#extractor').select_option('builtIn')
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').filter(has_text='Шкаф под вытяжку').click()
        page.locator('#cabinet-front summary').click()
        page.locator('#cabinet-color').select_option('blue')
        page.locator('[data-tab=finish]').click()
        page.locator('#extractor').select_option('angled')
        expect(page.locator('#top-total')).to_have_text('от 98 000 ₽')
        page.reload()
        expect(page.locator('#top-total')).to_have_text('от 98 000 ₽')

    def test_showroom_edited_estimate_print_and_intercepted_lead(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.on('dialog', lambda dialog: dialog.accept())
        page.locator('#estimate [data-samples]').click()
        page.locator('[data-sample=soloStandard]').click()
        page.locator('#sample-list .primary').first.click()
        page.evaluate('window.print = () => {}')
        page.locator('#print').click()
        expect(page.locator('#print-plan')).to_contain_text('Цена образца: от 98 000 ₽',timeout=20000)
        expect(page.locator('#print-plan')).to_contain_text('Наклонная вытяжка')
        expect(page.locator('#print-plan')).not_to_contain_text('Шкаф под вытяжку')
        expect(page.locator('#print-plan')).not_to_contain_text('Ориентир:')
        page.locator('#estimate-tiers [data-tier="1"]').click()
        expect(page.locator('#estimate-tiers [data-tier="0"] span')).to_have_text('Образец от 98 000 ₽')
        page.locator('#estimate-tiers [data-tier="0"]').click()
        expect(page.locator('#top-total')).to_have_text('от 98 000 ₽')
        page.locator('#room-width').fill('3100')
        page.locator('#room-width').press('Tab')
        expect(page.locator('#top-total')).to_contain_text('≈')
        page.locator('#undo').click()
        expect(page.locator('#top-total')).to_have_text('от 98 000 ₽')
        page.locator('#redo').click()
        page.locator('#estimate-tiers [data-tier="2"]').click()
        expect(page.locator('#facade')).to_have_value('plastic')
        expect(page.locator('#estimate-tiers [data-tier="0"] span')).not_to_contain_text('Образец')
        page.reload()
        expect(page.locator('.sample-reference')).to_contain_text('Исходный образец: от 98 000 ₽')
        total = page.locator('.breakdown .total dd').inner_text()
        expect(page.locator('#top-total')).to_have_text('≈ '+total)
        page.evaluate('window.print = () => {}')
        page.locator('#print').click()
        expect(page.locator('#print-plan')).to_contain_text('Ориентир: '+total,timeout=20000)
        expect(page.locator('#print-plan')).to_contain_text('Цена исходного образца: от 98 000 ₽')
        expect(page.locator('#print-plan')).to_contain_text('Комплектация: Премиум')
        sent = []

        def capture(route):
            sent.append(route.request.post_data_json['project'])
            route.abort()

        page.route('**/api/request.php', capture)
        page.locator('[name=name]').fill('Анна')
        page.locator('[name=phone]').fill('+7 900 123 45 67')
        page.locator('[name=channel][value=MAX]').check()
        page.locator('[name=consent]').check()
        page.locator('#lead-submit').click()
        expect(page.locator('#lead-submit')).to_be_enabled()
        self.assertIn('Ориентир: '+total, sent[0]['overview'])
        self.assertIn('Цена исходного образца:', sent[0]['overview'])
        self.assertIn('Комплектация: Премиум', sent[0]['overview'])
        link = page.url.split('#')[0]+'#project='+sent[0]['code']
        fresh = self.browser.new_context()
        self.addCleanup(fresh.close)
        shared = self.guarded_page(fresh)
        shared.goto(link)
        expect(shared.locator('.breakdown .total dd')).to_have_text(total)
        expect(shared.locator('.sample-reference')).to_contain_text('Исходный образец')
        page.locator('#empty').click()
        expect(page.locator('.sample-reference')).to_have_count(0)

    def test_showroom_mobile_gallery_and_3d(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.on('dialog', lambda dialog: dialog.accept())
        page.locator('#open-editor').tap()
        page.locator('#room [data-samples]').tap()
        self.check_showroom_photos(page)
        self.save_screenshot(page, 'samples-mobile.png')
        for w, h in [(320, 568), (568, 320), (390, 844)]:
            page.set_viewport_size(dict(width=w, height=h))
            self.assertTrue(page.locator('#samples').evaluate('el => el.scrollWidth <= el.clientWidth'))
        page.locator('[data-sample=builtPremium]').tap()
        page.locator('#sample-list .primary').last.tap()
        expect(page.locator('#editor')).to_be_hidden()
        expect(page.locator('#dock-total')).to_have_text('от 284 000 ₽')
        page.locator('#view3d').tap()
        expect(page.locator('#scene')).to_be_visible()
        page.locator('#dock-total').tap()
        page.locator('#estimate [data-samples]').tap()
        page.locator('[data-sample=soloComfort]').tap()
        page.locator('#sample-list .primary').first.tap()
        expect(page.locator('#dock-total')).to_have_text('от 138 000 ₽')
        expect(page.locator('#scene')).to_be_visible()
        self.save_screenshot(page, 'sample-3d-mobile.png')
        page.locator('#dock-total').tap()
        page.locator('#recent summary').tap()
        page.locator('#recent-list button').first.tap()
        expect(page.locator('#dock-total')).to_have_text('от 284 000 ₽')

    def test_storage_catalog_preview_share_and_estimate(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 900})
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        project = dict(layout='line', width=3600, depth=3000, height=2700, features=[], modules=[])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('#dismiss-hint').click()
        page.locator('#next-modules').click()
        page.locator('#category').select_option('all')
        expect(page.locator('#catalog button')).to_have_count(36)
        for name in ('glassTall', 'drawers4', 'openBase', 'base', 'glassUpper', 'lift', 'openTall'):
            page.locator(f'[data-add={name}]').click()
            expect(page.locator('#quick-type')).to_have_value(name)
        page.locator('#module-list button').nth(4).click()
        page.locator('#storage summary').click()
        before = page.locator('#top-total').inner_text()
        page.locator('#shelf-count').select_option('3')
        page.locator('#divider').select_option('2')
        expect(page.locator('#storage-grid span')).to_have_count(8)
        expect(page.locator('#opening-size')).to_contain_text('273 × 157 мм')
        expect(page.locator('#storage-cost')).to_contain_text('+1 018')
        expect(page.locator('#top-total')).not_to_have_text(before)
        total = page.locator('#top-total').inner_text()
        page.locator('#undo').click()
        expect(page.locator('#storage-grid span')).to_have_count(4)
        page.locator('#redo').click()
        expect(page.locator('#top-total')).to_have_text(total)
        page.locator('#precise summary').click()
        page.locator('#exact-height').fill('300')
        page.locator('#size-form button').click()
        expect(page.locator('#size-error')).to_contain_text('не более 1')
        page.locator('#precise summary').click()
        page.locator('#view3d').click()
        page.locator('#dimensions').click()
        page.locator('#camera-tools [data-camera=front]').click()
        self.save_screenshot(page, 'storage-catalog.png')
        page.locator('#view-storage').click()
        expect(page.locator('#inside')).to_have_attribute('aria-pressed', 'true')
        self.save_screenshot(page, 'storage-closeup.png')
        page.locator('#inside').click()
        expect(page.locator('#inside')).to_have_attribute('aria-pressed', 'false')
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        shared = self.guarded_page(self.browser.new_context())
        self.addCleanup(shared.context.close)
        shared.goto(page.evaluate('navigator.clipboard.readText()'))
        shared.reload()
        expect(shared.locator('#top-total')).to_have_text(total)
        saved = shared.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules')
        self.assertEqual(saved[4]['shelves'], 3)
        self.assertTrue(saved[4]['divider'])
        shared.close()
        page.evaluate('window.print = () => {}')
        page.locator('#print').click()
        expect(page.locator('#print-plan')).to_contain_text('273 × 157 мм')
        context.close()

    def test_phone_storage_without_shelves(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        page = self.open_planner(context, first_visit=True)
        page.locator('#dismiss-hint').tap()
        page.locator('#open-editor').tap()
        page.locator('[data-tab=modules]').tap()
        page.locator('#module-list button').nth(8).tap()
        page.locator('#storage summary').tap()
        page.locator('#shelf-count').select_option('0')
        page.locator('#divider').select_option('2')
        expect(page.locator('#opening-size')).to_contain_text('273 × 711 мм')
        page.locator('#view-storage').tap()
        expect(page.locator('#editor')).to_be_hidden()
        expect(page.locator('#quick-edit')).to_be_visible()
        expect(page.locator('#inside')).to_have_attribute('aria-pressed', 'true')
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth'), 390)
        self.save_screenshot(page, 'storage-phone.png')
        page.locator('#inside').tap()
        page.reload()
        saved = page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules')
        self.assertEqual(saved[8]['shelves'], 0)
        self.assertTrue(saved[8]['divider'])
        context.close()
        if engine != self.browser:
            engine.close()

    def test_catalog_furniture_and_accessories_survive_share(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        project = {'layout': 'corner', 'width': 4200, 'depth': 3300, 'height': 2700, 'features': [],
                   'modules': [{'id': 1, 'type': 'sink', 'row': 'back', 'start': 1800, 'width': 600},
                               {'id': 2, 'type': 'hood', 'row': 'back', 'start': 2400, 'width': 600}]}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('#dismiss-hint').click()
        page.locator('#next-modules').click()
        page.locator('#category').select_option('upper')
        page.locator('[data-add=cornerUpper]').click()
        expect(page.locator('#plan [data-module="3"] rect').first).to_have_attribute('x', '8')
        page.locator('[data-add=radius]').click()
        page.locator('#category').select_option('lower')
        for module in ('drawers2', 'hob', 'ovenOnly'):
            page.locator(f'[data-add={module}]').click()
        page.locator('#category').select_option('tall')
        page.locator('#add-wall').select_option('left')
        page.locator('[data-add=niche]').click()
        page.locator('#category').select_option('furniture')
        expect(page.locator('#add-wall')).to_be_disabled()
        for module in ('table', 'stool'):
            page.locator(f'[data-add={module}]').click()
        expect(page.locator('#plan [data-module]')).to_have_count(10)
        page.locator('[data-tab=finish]').click()
        page.locator('[data-color=walnut]').click()
        page.locator('#upper-facade').select_option('marble')
        options = {'basin': 'black', 'tap': 'black', 'extractor': 'chimney', 'rail': 'steel'}
        for field, value in options.items():
            page.locator(f'#{field}').select_option(value)
        self.save_screenshot(page, 'stage2-plan.png')
        page.locator('#view3d').click(timeout=75000)
        expect(page.locator('#scene canvas')).to_be_visible(timeout=75000)
        self.save_screenshot(page, 'stage2-desktop.png')
        page.locator('#share').click(timeout=75000)
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        shared = context.new_page()
        shared.add_init_script("sessionStorage.setItem('mb48-kitchen-project-v1-opened','1')")
        shared.goto(page.evaluate('navigator.clipboard.readText()'))
        expect(shared.locator('#plan [data-module]')).to_have_count(10)
        for field, value in options.items():
            expect(shared.locator(f'#{field}')).to_have_value(value)
        saved = shared.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual([m['type'] for m in saved['modules'][-8:]],
                         ['cornerUpper', 'radius', 'drawers2', 'hob', 'ovenOnly', 'niche', 'table', 'stool'])
        self.assertEqual([m['row'] for m in saved['modules'][-2:]], ['furniture', 'furniture'])
        context.close()

    def test_legacy_island_preserves_door_and_dining_positions(self):
        context = self.browser.new_context()
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        door = {'type': 'door', 'wall': 'front', 'start': 700, 'width': 600,
                'height': 2000, 'sill': 0, 'depth': 0, 'automatic': False}
        project = {'layout': 'island', 'width': 3600, 'depth': 2700, 'height': 2700,
                   'features': [door],
                   'modules': [{'id': 1, 'type': 'base', 'row': 'island', 'start': 0, 'width': 600},
                               {'id': 2, 'type': 'stool', 'row': 'furniture', 'start': 1300, 'width': 450}]}
        key = 'mb48-kitchen-project-v1'
        page.evaluate("([key, project]) => localStorage.setItem(key, JSON.stringify(project))", [key, project])
        page.reload()
        expect(page.locator('#plan [data-module="2"] rect').first).to_have_attribute('x', '1308')
        expect(page.locator('#plan [data-island-worktop]')).to_have_count(0)
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        link = page.evaluate('navigator.clipboard.readText()')
        page = context.new_page()
        page.goto(link)
        for _ in range(2):
            saved = page.evaluate('(key) => JSON.parse(localStorage.getItem(key))', key)
            self.assertEqual(saved['modules'], project['modules'])
            self.assertEqual(saved['features'], [door])
            expect(page.locator('#plan [data-module="2"] rect').first).to_have_attribute('x', '1308')
            page.reload()
        context.close()

    def test_island_round_trips_reuse_cabinets(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        def saved():
            return page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        page.locator('[data-layout=island]').click()
        original_ids = sorted(m['id'] for m in saved()['modules'])
        original_total = page.locator('#dock-total').text_content()
        for _ in range(3):
            page.locator('[data-layout=corner]').click()
            self.assertEqual(saved()['layout'], 'corner')
            page.locator('[data-layout=island]').click()
            project = saved()
            self.assertEqual(project['layout'], 'island')
            self.assertEqual(sorted(m['id'] for m in project['modules']), original_ids)
            self.assertEqual(page.locator('#dock-total').text_content(), original_total)
        context.close()

    def test_island_packing_keeps_hood_over_hob(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        page.locator('[data-layout=island]').click()
        modules = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules")
        hob = next(m for m in modules if m['type'] == 'oven')
        hood = next(m for m in modules if m['type'] == 'hood')
        self.assertNotEqual(hob['start'], 2400)
        self.assertEqual((hood['row'], hood['start'] + hood['width'] / 2),
                         (hob['row'], hob['start'] + hob['width'] / 2))
        page.locator('[data-layout=corner]').click()
        saved = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(saved['layout'], 'corner')
        hob, hood = (next(m for m in saved['modules'] if m['type']==t) for t in ['oven','hood'])
        self.assertEqual((hood['row'], hood['start']), (hob['row'], hob['start']))
        context.close()

    def test_island_worktop_estimate_uses_full_span(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = {'layout': 'island', 'width': 3600, 'depth': 3000, 'height': 2700, 'features': [],
                   'finish': {'worktop': 'stone'},
                   'modules': [{'id': i, 'type': 'base', 'row': row, 'start': start, 'width': 600}
                               for i, row, start in [(1, 'island', 100), (2, 'island', 1000), (3, 'back', 0)]]}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        expect(page.locator('#plan [data-island-worktop]')).to_have_attribute('width', '1540')
        value = page.locator('#estimate-body dl div').filter(
            has=page.get_by_text('Столешница', exact=True)).locator('dd')
        self.assertEqual(int(''.join(filter(str.isdecimal, value.inner_text()))), 34882)
        context.close()

    def test_odd_width_island_keeps_dining_positions_integer_on_restore(self):
        context = self.browser.new_context()
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        project = {'layout': 'island', 'width': 3901, 'depth': 2700, 'height': 2700, 'features': [],
                   'modules': [{'id': 1, 'type': 'base', 'row': 'island', 'start': 0, 'width': 600},
                               {'id': 2, 'type': 'stool', 'row': 'furniture', 'start': 1350.5, 'width': 450}]}
        key = 'mb48-kitchen-project-v1'
        page.evaluate("([key, project]) => localStorage.setItem(key, JSON.stringify(project))", [key, project])
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(2)
        expect(page.locator('#plan [data-module="2"] rect').first).to_have_attribute('x', '1379')
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        link = page.evaluate('navigator.clipboard.readText()')
        page = context.new_page()
        page.goto(link)
        saved = page.evaluate('(key) => JSON.parse(localStorage.getItem(key))', key)
        self.assertEqual(saved['modules'][0], project['modules'][0])
        self.assertEqual(saved['modules'][1]['start'], 1371)
        page.reload()
        expect(page.locator('#plan [data-module="2"] rect').first).to_have_attribute('x', '1379')
        context.close()

    def test_direct_3d_editing_and_new_finishes(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        page = self.open_planner(context)
        page.locator('#dismiss-hint').click()
        page.locator('#next-modules').click()
        page.locator('#add-wall').select_option('left')
        page.locator('[data-add=bottle]').click()
        page.locator('[data-tab=finish]').click()
        for key, value in {'wall':'mist', 'backsplash':'glass', 'lighting':'none', 'cornice':'trim',
                           'handles':'push', 'worktop':'wood'}.items():
            page.locator('#'+key).select_option(value)
        page.evaluate("""() => {
            const Renderer = THREE.WebGLRenderer;
            THREE.WebGLRenderer = function (...args) {
                const renderer = new Renderer(...args);
                const render = renderer.render;
                renderer.render = function(scene, camera) {
                    if (camera.isPerspectiveCamera && scene.environment) {
                        window.point = (z) => {
                            const b = renderer.domElement.getBoundingClientRect();
                            const p = new THREE.Vector3(.3,.895,z).project(camera);
                            return [b.x+(p.x+1)*b.width/2,b.y+(1-p.y)*b.height/2];
                        };
                    }
                    return render.call(renderer,scene,camera);
                };
                return renderer;
            };
        }""")
        page.locator('#view3d').click()
        page.wait_for_function('window.point')
        page.locator('#camera-tools [data-camera=aerial]').click()
        page.locator('#scene canvas').scroll_into_view_if_needed()
        start, blocked, end = page.evaluate('[point(1.9),point(1.3),point(2.3)]')
        page.mouse.click(*start)
        expect(page.locator('#quick-name')).to_contain_text('Бутылочница')
        expect(page.locator('#module-list button[aria-pressed=true]')).to_contain_text('₽')
        stored = 'JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules.at(-1).start'
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(*blocked, steps=5)
        page.mouse.up()
        self.assertEqual(page.evaluate(stored), 1800)
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(*end, steps=5)
        page.mouse.up()
        expect(page.locator('#quick-name')).to_contain_text('Бутылочница')
        self.assertEqual(page.evaluate(stored), 2200)
        page.wait_for_function("""() => document.querySelector('#scene canvas') &&
            !document.querySelector('#scene').hidden""")
        self.save_screenshot(page, 'kitchen-desktop-selection.png')
        page.locator('#undo').click()
        self.assertEqual(page.evaluate(stored), 1800)
        page.locator('#redo').click()
        self.assertGreater(page.evaluate(stored), 1800)
        page.locator('#quick-more').click()
        expect(page.locator('#quick-name')).to_contain_text('300 мм')
        page.locator('#quick-copy').click()
        expect(page.locator('#plan [data-module]')).to_have_count(14)
        page.locator('#quick-type').select_option('base')
        expect(page.locator('#quick-name')).to_have_text('Тумба · 300 мм')
        page.locator('#quick-remove').click()
        expect(page.locator('#plan [data-module]')).to_have_count(13)
        page.evaluate('() => { window.print = () => { window.printed = true; }; }')
        page.locator('#print').click(timeout=75000)
        page.wait_for_function('window.printed',timeout=30000)
        expect(page.locator('#print')).to_be_enabled()
        expect(page.locator('#print-plan img')).to_have_count(1)
        expect(page.locator('#print-plan')).to_contain_text('Бутылочница 300 ×')
        expect(page.locator('#print-plan')).to_contain_text('Фартук: Стекло')
        context.close()

    def test_landscape_fullscreen_keeps_quick_actions_above_dock(self):
        context = self.browser.new_context(viewport={'width': 667, 'height': 375}, has_touch=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.locator('#dismiss-hint').tap()
        page.locator('#view3d').tap()
        page.locator('#fullscreen').tap()
        expect(page.locator('#fullscreen')).to_have_attribute('aria-pressed', 'true')
        page.locator('#view2d').tap()
        cabinet = page.locator('#plan [data-module="5"]')
        expect(cabinet).to_be_visible()
        module = cabinet.bounding_box()
        x, y = module['x']+module['width']/2, module['y']+module['height']/2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x+15, y)
        page.mouse.up()
        copy = page.locator('#quick-copy')
        expect(copy).to_be_in_viewport(ratio=1)
        copy.tap(trial=True)
        box = copy.bounding_box()
        self.assertLessEqual(box['y']+box['height'], page.locator('.dock').bounding_box()['y'])

    def test_compact_mouse_drag_uses_plan_scale_after_clearing_add_notice(self):
        context = self.browser.new_context(viewport={'width': 667, 'height': 375})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [dict(id=7,type='fridge',row='left',start=1200,width=600)], layout='corner')
        page.locator('#dismiss-hint').click()
        page.locator('#open-modules').click()
        page.locator('#add-wall').select_option('back')
        page.locator('[data-add=base]').click()
        page.locator('#close-editor').click()
        notice = page.locator('#notice')
        expect(notice).to_contain_text('Добавлено:')
        expect(notice).to_be_visible()
        plan = page.locator('#plan')
        x, y, initial_scale = plan.evaluate("""svg => {
            const transform = svg.getScreenCTM();
            const p = new DOMPoint(300, 1500).matrixTransform(transform);
            return [p.x, p.y, transform.d];
        }""")
        page.mouse.move(x, y)
        page.mouse.down()
        expect(notice).to_be_hidden()
        scale = plan.evaluate('svg => svg.getScreenCTM().d')
        self.assertNotEqual(scale,initial_scale)
        page.mouse.move(x, y+500*scale, steps=4)
        page.mouse.up()
        saved_start = page.evaluate("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
            .modules.find(m => m.id === 7).start""")
        self.assertEqual(saved_start,1700)

    def test_phone_camera_gestures_clear_preset(self):
        context = self.browser.new_context(viewport={'width': 390, 'height': 844},
                                           is_mobile=True, has_touch=True)
        page = self.open_planner(context, first_visit=True)
        page.locator('#dismiss-hint').tap()
        bounds = page.locator('#scene canvas').bounding_box()
        cdp = context.new_cdp_session(page)
        studio = page.locator('#camera-tools [data-camera=studio]')
        for start, end in [([100], [190]), ([100, 220], [60, 270])]:
            expect(studio).to_have_attribute('aria-pressed', 'true')
            for action, xs in [('touchStart', start), ('touchMove', end), ('touchEnd', [])]:
                points = [{'id': i, 'x': bounds['x']+x, 'y': bounds['y']+45} for i, x in enumerate(xs)]
                cdp.send('Input.dispatchTouchEvent', {'type': action, 'touchPoints': points})
            expect(studio).to_have_attribute('aria-pressed', 'false')
            studio.tap()
            expect(studio).to_have_attribute('aria-pressed', 'true')
        context.close()

    def test_phone_camera_zoom_buttons(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context)
        expect(page.locator('#zoom')).to_be_hidden()
        page.evaluate("""() => {
            THREE.OrbitControls = class extends THREE.OrbitControls {
                constructor(...args) { super(...args); window.distance = () => this.object.position.distanceTo(this.target); }
            };
        }""")
        page.locator('#view3d').tap()
        page.locator('#dismiss-hint').tap()
        expect(page.locator('#scene canvas')).to_be_visible()
        for width,height in [(390,844),(844,390),(568,320)]:
            page.set_viewport_size(dict(width=width,height=height))
            page.locator('#camera-tools [data-camera=studio]').tap()
            expect(page.locator('#measures rect').first).to_be_visible()
            self.assertTrue(page.locator('#zoom').evaluate("""el=>{
              const z = el.getBoundingClientRect();
              return z.bottom <= document.querySelector('#camera-tools').getBoundingClientRect().top &&
                [...document.querySelectorAll('#measures rect')].every(r=>{
                  const b = r.getBoundingClientRect();
                  return b.right <= z.left || b.top >= z.bottom;
                });
            }"""))
            if width == 390:
                self.save_screenshot(page,'zoom-buttons.png')
            before = page.evaluate('distance()')
            page.locator('[data-zoom=in]').tap()
            self.assertLess(page.evaluate('distance()'),before)
            expect(page.locator('#camera-tools [data-camera=studio]')).to_have_attribute('aria-pressed','false')
            page.locator('[data-zoom=out]').tap()
            self.assertAlmostEqual(page.evaluate('distance()'),before,places=3)
            self.assertEqual(page.evaluate('visualViewport.scale'),1)
            expect(page.locator('#undo')).to_be_disabled()

    def test_pinch_only_zooms_the_kitchen(self):
        context = self.browser.new_context(viewport={'width':390,'height':844}, is_mobile=True, has_touch=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.evaluate("""() => {
            const Controls = THREE.OrbitControls;
            THREE.OrbitControls = class extends Controls {
                constructor(...args) { super(...args); window.distance = () => this.object.position.distanceTo(this.target); }
            };
        }""")
        page.locator('#view3d').tap()
        page.locator('#dismiss-hint').tap()
        canvas = page.locator('#scene canvas')
        expect(canvas).to_be_visible()
        page.wait_for_function('window.distance && distance() > 1.6')
        cdp = context.new_cdp_session(page)
        def gesture(points):
            for step in range(9):
                touches = [dict(id=i,x=x+dx*step/8,y=y+dy*step/8) for i,(x,y,dx,dy) in enumerate(points)]
                cdp.send('Input.dispatchTouchEvent',dict(type='touchMove' if step else 'touchStart',touchPoints=touches))
            cdp.send('Input.dispatchTouchEvent',dict(type='touchEnd',touchPoints=[]))
            self.assertAlmostEqual(page.evaluate('visualViewport.scale'),1,places=2)

        initial = canvas.bounding_box()
        distance = page.evaluate('distance()')
        gesture([(145,340,-80,0),(245,340,80,0)])
        self.assertLess(page.evaluate('distance()'),distance)
        expect(page.locator('#quick-edit')).to_be_hidden()
        self.assertEqual(canvas.bounding_box(),initial)
        gesture([(145,20,-80,0),(245,20,80,0)])
        gesture([(145,806,-80,0),(245,806,80,0)])
        page.locator('#open-modules').tap()
        panel = page.locator('#inspector')
        y = panel.bounding_box()['y'] + 80
        gesture([(145,y,-80,0),(245,y,80,0)])
        gesture([(145,y,-80,0),(245,200,80,0)])
        gesture([(140,y+90,0,-140)])
        page.wait_for_function("document.getElementById('inspector').scrollTop > 0",timeout=4000)
        page.set_viewport_size(dict(width=844,height=390))
        page.wait_for_function("document.querySelector('#editor').getBoundingClientRect().left > 400")
        gesture([(610,190,-80,0),(716,190,80,0)])
        gesture([(165,115,-80,0),(265,115,80,0)])
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        page.set_viewport_size(dict(width=390,height=844))
        page.locator('#close-editor').tap()
        page.locator('#view2d').tap()
        item = page.locator('#plan [data-module]').first.bounding_box()
        gesture([(item['x']+item['width']/2,item['y']+item['height']/2,-50,0),(280,380,80,0)])
        expect(page.locator('#quick-edit')).to_be_hidden()
        expect(page.locator('#undo')).to_be_disabled()
        page.locator('#open-editor').tap()
        page.locator('[data-tab=room]').tap()
        page.locator('#draw-wall').tap()
        x,y,end_x = page.locator('#plan').evaluate("""el => {
            const m = el.getScreenCTM();
            const a = new DOMPoint(3590,1550).matrixTransform(m);
            return [a.x,a.y,new DOMPoint(2700,1550).matrixTransform(m).x];
        }""")
        gesture([(x,y,end_x-x,0),(180,y,-70,0)])
        expect(page.locator('[data-room-feature=partition]')).to_have_count(0)
        page.locator('#open-editor').tap()
        page.locator('[data-tab=room]').tap()
        page.locator('#draw-wall').tap()
        gesture([(x,y,end_x-x,0)])
        expect(page.locator('[data-room-feature=partition] rect')).to_have_attribute('width','900')

    def test_phone_3d_drag_yields_to_second_touch(self):
        context = self.browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
        self.addCleanup(context.close)
        page = self.open_planner(context)
        errors = []
        page.on('console', lambda msg: errors.append(msg.text)
                if msg.type == 'error' and 'cancel a touchmove event' in msg.text else None)
        self.load_project(page,[dict(id=1,type='cabinet',row='back',start=1200,width=600)])
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
        page.locator('#dismiss-hint').tap()
        page.evaluate("""() => {
            const Controls = THREE.OrbitControls;
            THREE.OrbitControls = class extends Controls {
                constructor(...args) { super(...args); window.camera = this.object; }
            };
        }""")
        page.locator('#view3d').tap()
        canvas = page.locator('#scene canvas')
        expect(canvas).to_be_visible()
        cdp = context.new_cdp_session(page)
        def touch(kind,*points):
            cdp.send('Input.dispatchTouchEvent',dict(type=kind,touchPoints=[
                dict(id=i,x=x,y=y) for i,(x,y) in enumerate(points)]))
        for pinch in (True,False):
            page.locator('#camera-tools [data-camera=front]').tap()
            start,end = canvas.evaluate("""el => {
                const b = el.getBoundingClientRect();
                camera.updateMatrixWorld();
                return [1.5,2.1].map(x => {
                    const p = new THREE.Vector3(x,camera.position.y,.34).project(camera);
                    return [b.x+(p.x+1)*b.width/2,b.y+(1-p.y)*b.height/2];
                });
            }""")
            bounds = canvas.bounding_box()
            touch('touchStart',start)
            touch('touchMove',end)
            expect(page.locator('#quick-edit')).to_be_hidden()
            if pinch:
                touch('touchStart',end,(300,end[1]))
                touch('touchMove',start,(345,end[1]))
            touch('touchEnd')
            if pinch:
                expect(page.locator('#undo')).to_be_disabled()
                expect(page.locator('#quick-edit')).to_be_hidden()
                self.assertEqual(canvas.bounding_box(),bounds)
                self.assertEqual(page.evaluate('visualViewport.scale'),1)
        expect(page.locator('#quick-edit')).to_be_visible()
        page.wait_for_function("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
            .modules[0].start === 1800""",timeout=5000)
        self.assertEqual(errors, [])

    def test_mobile_zoom_guard_is_scoped_to_studio(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        if engine != self.browser:
            self.addCleanup(engine.close)
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        self.addCleanup(context.close)
        page = self.open_planner(context,first_visit=True)
        page.locator('#dismiss-hint').tap()
        self.assertEqual(page.locator('#quick-type').evaluate('e => getComputedStyle(e).fontSize'),'16px')
        for selector, guarded in [('#scene canvas',True),('#open-editor',True),('#check-plan',True),('#estimate',False)]:
            result = page.locator(selector).evaluate("""el => ['gesturestart','gesturechange'].map(type =>
                !el.dispatchEvent(new Event(type,{bubbles:true,cancelable:true})))""")
            self.assertEqual(result,[guarded,guarded])
        self.assertNotIn('maximum-scale',page.locator('meta[name=viewport]').get_attribute('content'))

    def test_short_phone_touch_drag_and_odd_wall_grid(self):
        context = self.browser.new_context(viewport={'width': 375, 'height': 560},
                                           is_mobile=True, has_touch=True)
        page = self.open_planner(context)
        page.locator('#dismiss-hint').tap()
        page.locator('#plan').scroll_into_view_if_needed()
        cdp = context.new_cdp_session(page)
        project = {'layout': 'corner', 'width': 3600, 'depth': 3001, 'height': 2700,
                   'features': [],
                   'modules': [{'id': 7, 'type': 'fridge', 'row': 'left', 'start': 1200, 'width': 600}]}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}#project={code}')
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(1)
        plan = page.locator('#plan')
        plan.scroll_into_view_if_needed()
        x, y, end_y = plan.evaluate("""el => {
            const m = el.getScreenCTM();
            const a = new DOMPoint(300, 1500).matrixTransform(m);
            const b = new DOMPoint(300, 2950).matrixTransform(m);
            return [a.x,a.y,b.y];
        }""")
        for kind, touch_y in [('touchStart', y), *[('touchMove', y+(end_y-y)*i/8) for i in range(1,9)],
                              ('touchEnd', None)]:
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints':
                     [] if touch_y is None else [{'x': x, 'y': touch_y}]})
        page.wait_for_function("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules[0].start === 2401""")
        quick = page.locator('#quick-edit')
        expect(quick).to_be_visible()
        canvas = page.locator('#viewport').bounding_box()
        self.assertGreaterEqual(quick.bounding_box()['y'], canvas['y']+canvas['height'])
        self.assertEqual(page.locator('#plan').evaluate('el => getComputedStyle(el).touchAction'), 'none')
        context.close()

    def test_print_from_plan_includes_photographic_materials(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        expect(page.locator('#scene canvas')).to_have_count(0)
        page.evaluate("""() => {
            window.print = () => {};
            const Renderer = THREE.WebGLRenderer;
            THREE.WebGLRenderer = function (...args) {
                const renderer = new Renderer(...args);
                const render = renderer.render;
                renderer.render = function(scene, camera) {
                    if (scene.environment) {
                        window.maps = [];
                        scene.traverse(o => {
                            const img = o.material?.map?.image;
                            if (img?.naturalWidth) window.maps.push(img.id);
                        });
                    }
                    return render.call(renderer,scene,camera);
                };
                return renderer;
            };
        }""")
        page.locator('[data-action=print]').click()
        expect(page.locator('#print-plan img')).to_have_count(1, timeout=60000)
        self.assertIn('material-parquet', page.evaluate('window.maps'))
        context.close()

    def test_partition_blocks_selection_of_hidden_cabinet(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = dict(layout='line', width=3600, depth=3000, height=2700,
                       modules=[dict(id=1, type='tall', row='back', start=1500, width=600)],
                       features=[dict(type='partition', wall='right', start=1500,
                                      width=100, height=2700, depth=2200, sill=0)])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('#dismiss-hint').click()
        page.locator('#view3d').click()
        expect(page.locator('#scene canvas')).to_be_visible()
        page.locator('#camera-tools [data-camera=front]').click()
        page.locator('#scene canvas').click()
        expect(page.locator('#quick-edit')).to_be_hidden()
        page.locator('.room-details summary').click()
        page.locator('#room-features button').click()
        page.locator('#scene canvas').click()
        expect(page.locator('#quick-edit')).to_be_visible()
        context.close()

    def test_front_view_drags_upper_cabinet_at_camera_height(self):
        context = self.browser.new_context(viewport={'width': 1200, 'height': 900})
        page = self.open_planner(context)
        project = {'layout': 'line', 'width': 3600, 'depth': 3000, 'height': 2700,
                   'modules': [{'id': 1, 'type': 'cabinet', 'row': 'back', 'start': 1200, 'width': 600}]}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('#dismiss-hint').click()
        expect(page.locator('#view3d')).to_be_enabled(timeout=30000)
        page.evaluate("""() => {
            const Renderer = THREE.WebGLRenderer;
            THREE.WebGLRenderer = function (...args) {
                const renderer = new Renderer(...args);
                const render = renderer.render;
                renderer.render = function(scene, camera) {
                    const result = render.call(renderer,scene,camera);
                    if (camera.isPerspectiveCamera && scene.environment) {
                        window.sceneRendered = true;
                        window.ceilingVisible = scene.getObjectByName('ceiling').visible;
                        if (document.querySelector('#camera-tools [data-camera=front]').getAttribute('aria-pressed') === 'true') {
                            window.frontPoints = [1.5, 2.1].map(x => {
                                const b = renderer.domElement.getBoundingClientRect();
                                const p = new THREE.Vector3(x,camera.position.y,.34).project(camera);
                                return [b.x+(p.x+1)*b.width/2,b.y+(1-p.y)*b.height/2];
                            });
                        }
                    }
                    return result;
                };
                return renderer;
            };
        }""")
        page.locator('#view3d').click(timeout=75000)
        page.wait_for_function('window.sceneRendered', timeout=75000)
        page.locator('#camera-tools [data-camera=front]').click()
        start, end = page.wait_for_function('window.frontPoints', timeout=75000).json_value()
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(*end, steps=5)
        page.mouse.up()
        page.wait_for_function("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
            .modules[0].start === 1800""")
        page.wait_for_function('window.ceilingVisible === true', timeout=75000)
        page.locator('#camera-tools [data-camera=aerial]').click()
        page.wait_for_function('window.ceilingVisible === false', timeout=75000)
        context.close()

    def test_estimate_omits_unfitted_parts(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = {'layout': 'line', 'width': 3600, 'depth': 3000, 'height': 2700,
                   'modules': [{'id': i, 'type': kind, 'row': 'back', 'start': start, 'width': 600}
                               for i, kind, start in [(1, 'shelves', 0), (2, 'bar', 600), (3, 'drawers', 1200),
                                                      (4, 'hood', 1800)]],
                   'finish': {'extractor': 'chimney'}}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        values = page.locator('#estimate-body dl')
        modules = values.locator('div').filter(has=page.get_by_text('Модули', exact=True)).locator('dd')
        without_hood = int(''.join(filter(str.isdecimal, modules.inner_text())))
        for label, amount in [('Ручки', 1650), ('Цоколь', 390), ('Доплата за фасады', 5100)]:
            value = values.locator('div').filter(has=page.get_by_text(label, exact=True)).locator('dd')
            self.assertEqual(int(''.join(filter(str.isdecimal, value.inner_text()))), amount)
        page.locator('[data-tab=finish]').click()
        page.locator('#extractor').select_option('angled')
        self.assertEqual(int(''.join(filter(str.isdecimal, modules.inner_text()))), without_hood)
        page.locator('#extractor').select_option('builtIn')
        self.assertEqual(int(''.join(filter(str.isdecimal, modules.inner_text()))), without_hood + 11000)
        facade = values.locator('div').filter(has=page.get_by_text('Доплата за фасады', exact=True)).locator('dd')
        self.assertEqual(int(''.join(filter(str.isdecimal, facade.inner_text()))), 10200)
        context.close()

    def test_hood_cabinet_finish_survives_standalone_hood_reload(self):
        context = self.browser.new_context(viewport={'width': 1440, 'height': 960})
        self.addCleanup(context.close)
        page = self.open_planner(context)
        self.load_project(page, [dict(id=1,type='hood',row='back',start=600,width=600,
                                      front={'color':'blue','facade':'plastic','profile':'frame'})])
        page.locator('[data-tab=finish]').click()
        page.locator('#extractor').select_option('chimney')
        page.goto(page.url.split('?')[0])
        page.locator('[data-tab=finish]').click()
        expect(page.locator('#extractor')).to_have_value('chimney')
        page.locator('#extractor').select_option('builtIn')
        page.locator('[data-tab=modules]').click()
        page.locator('#module-list button').click()
        page.locator('#cabinet-front summary').click()
        expect(page.locator('#cabinet-color')).to_have_value('blue')
        expect(page.locator('#cabinet-facade')).to_have_value('plastic')
        expect(page.locator('#cabinet-profile')).to_have_value('frame')

    def test_room_features_save_share_and_block_cabinets(self):
        context = self.browser.new_context()
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        page.locator('.room-details summary').click()
        page.locator('#feature-0-wall').select_option('right')
        page.locator('#length-left').fill('2700')
        page.locator('#length-left').press('Tab')
        page.locator('#feature-0-width').fill('1000')
        page.locator('#feature-0-width').press('Tab')
        page.locator('#feature-type').select_option('column')
        page.locator('#add-feature').click()
        page.locator('#feature-2-wall').select_option('back')
        page.locator('#feature-2-start').fill('600')
        page.locator('#feature-2-start').press('Tab')
        expect(page.locator('#plan [data-room-feature="column"]')).to_have_count(1)
        project = page.evaluate("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))""")
        self.assertEqual(project['walls']['left'], 2700)
        self.assertEqual(project['features'][0]['width'], 1000)
        self.assertEqual(project['features'][2]['start'], 600)
        for module in project['modules']:
            if module['row'] == 'back':
                self.assertTrue(module['start'] + module['width'] <= 600 or module['start'] >= 900)
        page.evaluate("""() => {
            window.createKitchenScene = () => ({
                build(project) { window.printRoom = project.features; },
                snapshot() { return ''; }
            });
            window.print = () => {};
        }""")
        page.locator('#print').click()
        expect(page.locator('#print-plan')).to_contain_text('Колонна')
        self.assertEqual(page.evaluate('window.printRoom.length'), 3)
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        shared = context.new_page()
        shared.goto(page.evaluate('navigator.clipboard.readText()'))
        expect(shared.locator('#plan [data-room-feature="column"]')).to_have_count(1)
        expect(shared.locator('#length-left')).to_have_value('2700')
        context.close()

    def test_side_wall_lengths_are_editable_in_all_layouts(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = {'layout': 'line', 'width': 3600, 'depth': 3000, 'height': 2700, 'modules': []}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('.room-details summary').click()
        for layout in ['corner', 'u', 'line', 'island']:
            page.locator(f'[data-layout={layout}]').click()
            expect(page.locator(f'[data-layout={layout}]')).to_have_attribute('aria-pressed', 'true')
            for wall in ['left', 'right']:
                expect(page.locator(f'#length-{wall}')).to_be_visible()
        page.locator('#length-right').fill('2800')
        page.locator('#length-right').press('Tab')
        page.reload()
        expect(page.locator('#length-right')).to_have_value('2800')
        context.close()

    def test_obstacles_cannot_overlap_openings(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        page.locator('.room-details summary').click()
        page.locator('#feature-type').select_option('column')
        page.locator('#add-feature').click()
        expect(page.locator('#feature-2-wall')).to_have_value('front')
        column_start = page.locator('#feature-2-start').input_value()
        page.locator('#feature-2-start').fill('2650')
        page.locator('#feature-2-start').press('Tab')
        expect(page.locator('#feature-2-start')).to_have_value(column_start)
        expect(page.locator('#editor-message')).to_contain_text('перекрываются')
        page.locator('#feature-type').select_option('duct')
        page.locator('#add-feature').click()
        page.locator('#feature-3-wall').select_option('left')
        expect(page.locator('#feature-3-wall')).to_have_value('left')
        duct_start = page.locator('#feature-3-start').input_value()
        page.locator('#feature-3-start').fill('1900')
        page.locator('#feature-3-start').press('Tab')
        expect(page.locator('#feature-3-start')).to_have_value(duct_start)
        expect(page.locator('#editor-message')).to_contain_text('перекрываются')
        context.close()

    def test_add_column_skips_position_that_displaces_cabinets(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = {'layout': 'line', 'width': 1800, 'depth': 1800, 'height': 2700,
                   'features': [{'type': 'window', 'wall': 'front', 'start': 0, 'width': 1800,
                                 'sill': 1050, 'height': 850, 'depth': 0}],
                   'modules': [{'id': i, 'type': 'base', 'row': 'back', 'start': start, 'width': 600}
                               for i, start in enumerate([0, 600, 1200], 1)]}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('.room-details summary').click()
        page.locator('#feature-type').select_option('column')
        page.locator('#add-feature').click()
        expect(page.locator('#plan [data-room-feature=column]')).to_have_count(1)
        expect(page.locator('#feature-1-wall')).to_have_value('left')
        expect(page.locator('#feature-1-start')).to_have_value('600')
        expect(page.locator('#plan [data-module]')).to_have_count(3)
        context.close()

    def test_window_blocks_upper_and_tall_but_not_base(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = {'layout': 'line', 'width': 3600, 'depth': 3000, 'height': 2700, 'modules': [],
                   'features': [{'type': 'window', 'wall': 'back', 'start': 0, 'width': 900,
                                 'sill': 1050, 'height': 850, 'depth': 0}]}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.locator('#next-modules').click()
        for kind, module in [('lower', 'base'), ('upper', 'cabinet'), ('tall', 'fridge')]:
            page.locator('#category').select_option(kind)
            page.locator(f'[data-add={module}]').click()
        starts = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules.map(m => m.start)")
        self.assertEqual(starts, [0, 900, 1500])
        window = page.locator('#plan [data-room-feature=window]')
        self.assertTrue(window.evaluate("""el => Boolean(
            document.querySelector('#plan [data-module="1"]').compareDocumentPosition(el)
                & Node.DOCUMENT_POSITION_FOLLOWING
        )"""))
        expect(window).to_have_attribute('pointer-events', 'none')
        context.close()

    def test_low_window_blocks_base_cabinets_and_worktop(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = {'layout': 'line', 'width': 4250, 'depth': 3000, 'height': 2700,
                   'modules': [],
                   'features': [{'type': 'window', 'wall': 'back', 'start': 0, 'width': 900,
                                 'sill': 270, 'height': 500, 'depth': 0}]}
        def open_project():
            code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
            page.goto(f'{page.url}?project={code}')
        open_project()
        page.locator('#next-modules').click()
        page.locator('[data-add=sink]').click()
        expect(page.locator('#plan [data-module] rect').first).to_have_attribute('x', '908')
        project['features'][0].update(start=1200, sill=1050)
        project['modules'] = [{'id': 1, 'type': 'sink', 'row': 'back', 'start': 1200, 'width': 600},
                              {'id': 2, 'type': 'dishwasher', 'row': 'back', 'start': 1800, 'width': 600}]
        open_project()
        page.locator('.room-details summary').click()
        page.locator('#feature-0-sill').fill('270')
        page.locator('#feature-0-sill').press('Tab')
        expect(page.locator('#feature-0-sill')).to_have_value('1050')
        expect(page.locator('#editor-message')).to_contain_text('Окно перекрывает нижний модуль')
        context.close()

    def test_restore_keeps_low_windows_above_saved_base_cabinets(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        for height, sill in [(500, 888), (1700, 270)]:
            project = {'layout': 'line', 'width': 4250, 'depth': 3000, 'height': 2400,
                       'modules': [{'id': 1, 'type': 'sink', 'row': 'back', 'start': 1200, 'width': 600}],
                       'features': [{'type': 'window', 'wall': 'back', 'start': 1200, 'width': 900,
                                     'sill': 270, 'height': height, 'depth': 0}]}
            code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
            page.goto(f'{page.url}?project={code}')
            for _ in range(2):
                expect(page.locator('#plan [data-room-feature=window]')).to_have_count(1)
                expect(page.locator('#feature-0-sill')).to_have_value(str(sill))
                expect(page.locator('#plan [data-module="1"] rect').first).to_have_attribute('x', '1208')
                page.reload()
        context.close()

    def test_legacy_low_window_does_not_displace_second_window(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        window = dict(type='window', wall='back', start=1200, width=900, height=500, depth=0)
        project = dict(layout='line', width=3600, depth=3000, height=2400,
                       modules=[dict(id=1, type='sink', row='back', start=1200, width=600)],
                       features=[dict(window, sill=270), dict(window, sill=1000)])
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        page.reload()
        expect(page.locator('#feature-0-sill')).to_have_value('270')
        expect(page.locator('#feature-1-sill')).to_have_value('1000')
        page.locator('.room-details summary').click()
        page.locator('#feature-0-height').fill('400')
        page.locator('#feature-0-height').press('Tab')
        page.reload()
        expect(page.locator('#feature-0-height')).to_have_value('400')
        module = page.locator('#plan [data-module="1"]')
        bounds = module.bounding_box()
        x, y = bounds['x']+bounds['width']/2, bounds['y']+bounds['height']/2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x+bounds['width']*2, y, steps=5)
        page.mouse.up()
        self.assertGreaterEqual(page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules[0].start'), 2100)
        page.locator('#undo').click()
        page.locator('[data-tab=room]').click()
        page.locator('#next-modules').click()
        for _ in range(3):
            page.locator('[data-add=base]').click()
        modules = page.evaluate('JSON.parse(localStorage.getItem("mb48-kitchen-project-v1")).modules')
        self.assertEqual([m['start'] for m in modules], [1200, 0, 600, 2100])
        context.close()

    def test_restore_drops_conflicting_features_without_moving_cabinets(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = {'layout': 'line', 'width': 3600, 'depth': 3000, 'height': 2700,
                   'modules': [{'id': 7, 'type': 'cabinet', 'row': 'back', 'start': 0, 'width': 600}],
                   'features': [
                       {'type': 'window', 'wall': 'back', 'start': 0, 'width': 900, 'sill': 1050, 'height': 900, 'depth': 0},
                       {'type': 'door', 'wall': 'front', 'start': 500, 'width': 800, 'sill': 0, 'height': 2000, 'depth': 0},
                       {'type': 'column', 'wall': 'front', 'start': 800, 'width': 400, 'sill': 0, 'height': 2700, 'depth': 300},
                       {'type': 'window', 'wall': 'right', 'start': 700, 'width': 500, 'sill': 1050, 'height': 900, 'depth': 0}]}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.evaluate("(project) => localStorage.setItem('mb48-kitchen-project-v1', JSON.stringify(project))", project)
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(1)
        expect(page.locator('#feature-1-wall')).to_have_value('right')
        page.goto(f'{page.url}?project={code}')
        recovered = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(recovered['modules'], project['modules'])
        self.assertEqual(recovered['features'], [project['features'][1], project['features'][3]])
        context.close()

    def test_adding_note_keeps_starter_openings_automatic(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        page.locator('#menu-more summary').click()
        page.locator('#menu-more [data-info=notes]').click()
        page.locator('#note-text').fill('Проверить окно')
        page.locator('#info .primary').click()
        page.keyboard.press('Escape')
        page.locator('[data-tab=room]').click()
        page.locator('#room-depth').fill('2700')
        page.locator('#room-depth').press('Tab')
        expect(page.locator('#room-depth')).to_have_value('2700')
        page.locator('.room-details summary').click()
        expect(page.locator('#feature-0-start')).to_have_value('1560')

    def test_reopened_automatic_openings_keep_size_and_stay_inside_room(self):
        context = self.browser.new_context()
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        page.goto(page.evaluate('navigator.clipboard.readText()'))
        page.reload()
        page.locator('.room-details summary').click()
        page.locator('#room-depth').fill('2900')
        page.locator('#room-depth').press('Tab')
        expect(page.locator('#room-depth')).to_have_value('2900')
        expect(page.locator('#feature-0-start')).to_have_value('1760')
        expect(page.locator('#feature-0-width')).to_have_value('1140')
        page.locator('#feature-0-start').fill('1900')
        page.locator('#feature-0-start').press('Tab')
        expect(page.locator('#feature-0-start')).to_have_value('1760')
        page.locator('#feature-0-start').fill('1750')
        page.locator('#feature-0-start').press('Tab')
        page.locator('#room-depth').fill('3000')
        page.locator('#room-depth').press('Tab')
        expect(page.locator('#feature-0-start')).to_have_value('1750')
        context.close()

    def test_unobstructed_automatic_openings_survive_layout_change_share_and_reload(self):
        context = self.browser.new_context()
        context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page = self.open_planner(context)
        page.locator('[data-layout=u]').click()
        expect(page.locator('[data-layout=u]')).to_have_attribute('aria-pressed', 'true')
        page.locator('.room-details summary').click()
        page.locator('#feature-0-wall').select_option('right')
        page.locator('#feature-0-start').fill('700')
        page.locator('#feature-0-start').press('Tab')
        page.reload()
        expect(page.locator('#feature-0-wall')).to_have_value('right')
        expect(page.locator('#feature-0-start')).to_have_value('700')
        expect(page.locator('#plan [data-room-feature=door]')).to_have_count(1)
        page.locator('#share').click()
        expect(page.locator('#project-status')).to_contain_text('скопирована')
        shared = context.new_page()
        shared.goto(page.evaluate('navigator.clipboard.readText()'))
        expect(shared.locator('#feature-0-wall')).to_have_value('right')
        expect(shared.locator('#feature-0-start')).to_have_value('700')
        expect(shared.locator('#plan [data-room-feature=door]')).to_have_count(1)
        context.close()

    def test_legacy_u_project_preserves_right_wall_cabinet(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        project = {'layout': 'u', 'width': 3600, 'depth': 3000, 'height': 2700,
                   'modules': [{'id': 1, 'type': 'base', 'row': 'right', 'start': 2400, 'width': 600}]}
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        expect(page.locator('[data-layout=u]')).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('#plan [data-module]')).to_have_count(1)
        expect(page.locator('#plan [data-room-feature=door]')).to_have_count(0)
        expect(page.locator('#feature-0-start')).to_have_value('1200')
        expect(page.locator('#feature-0-width')).to_have_value('1290')
        page.reload()
        page.locator('#room-width').fill('4200')
        page.locator('#room-width').press('Tab')
        expect(page.locator('#room-width')).to_have_value('4200')
        expect(page.locator('#feature-0-start')).to_have_value('1200')
        expect(page.locator('#feature-0-width')).to_have_value('1290')
        project['modules'][0]['start'] = 600
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        expect(page.locator('#plan [data-module]')).to_have_count(1)
        expect(page.locator('#plan [data-room-feature=door]')).to_have_count(0)
        context.close()

    def test_legacy_sample_keeps_window_clear_of_fridge(self):
        context = self.browser.new_context()
        page = self.open_planner(context)
        page.locator('#room-width').fill('3700')
        page.locator('#room-width').press('Tab')
        project = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        del project['features']
        project['width'] = 3600
        code = base64.urlsafe_b64encode(json.dumps(project).encode()).decode().rstrip('=')
        page.goto(f'{page.url}?project={code}')
        expect(page.locator('#plan [data-room-feature=window]')).to_have_count(1)
        expect(page.locator('#feature-0-start')).to_have_value('1800')
        expect(page.locator('#feature-0-width')).to_have_value('1140')
        recovered = page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))")
        self.assertEqual(recovered['modules'], project['modules'])
        self.assertIs(recovered['features'][0]['automatic'], False)
        page.reload()
        page.locator('#room-depth').fill('2950')
        page.locator('#room-depth').press('Tab')
        expect(page.locator('#room-depth')).to_have_value('2950')
        expect(page.locator('#feature-0-start')).to_have_value('1800')
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('mb48-kitchen-project-v1')).modules"),
                         project['modules'])
        context.close()

    def test_lead_retries_only_clear_form_on_matching_confirmation(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        page = self.open_planner(context)
        sent = []

        def respond(route):
            payload = route.request.post_data_json
            sent.append(payload)
            if len(sent) == 1:
                return route.abort('internetdisconnected')
            if len(sent) == 2:
                return route.fulfill(status=503, json={'ok':False, 'message':'Сервис временно недоступен'})
            if len(sent) == 3:
                return route.fulfill(status=200, body='Not JSON')
            if len(sent) == 4:
                return route.fulfill(status=200, json={'ok':True, 'requestId':'unmatched'})
            route.fulfill(status=200, json={'ok':True, 'requestId':payload['requestId']})

        page.route('**/api/request.php', respond)
        form = page.locator('#lead-form')
        name = form.locator('[name=name]')
        note = form.locator('[name=comment]')
        consent = form.locator('[name=consent]')
        name.fill('Тест')
        form.locator('[name=phone]').fill('+7 900 000 00 00')
        note.fill('Комментарий к проекту')
        consent.check()
        status = page.locator('#lead-status')
        submit = page.locator('#lead-submit')
        submit.click()
        expect(status).to_contain_text('Выберите хотя бы один способ связи')
        self.assertEqual(sent, [])
        form.locator('[name=channel][value="Звонок"]').check()
        form.locator('[name=channel][value=MAX]').check()
        for i in range(4):
            submit.click()
            expect(submit).to_be_enabled()
            expect(status).to_contain_text('временно недоступен' if i == 1 else 'Не удалось подтвердить')
            expect(name).to_have_value('Тест')
            expect(note).to_have_value('Комментарий к проекту')
            expect(consent).to_be_checked()
            self.assertEqual(len(sent), i+1)
            self.assertEqual(sent[-1], sent[0])
        self.assertEqual(sent[0]['channel'], 'MAX, Звонок')
        note.fill('Изменённый комментарий')
        submit.click()
        expect(status).to_contain_text('Проект отправлен')
        self.assertNotEqual(sent[-1]['requestId'], sent[0]['requestId'])
        expect(name).to_have_value('')
        expect(note).to_have_value('')
        expect(consent).not_to_be_checked()

    def test_iphone_bottom_sheet_and_consent_submission(self):
        engine = self.playwright.webkit.launch() if os.getenv('PLANNER_WEBKIT') else self.browser
        context = engine.new_context(**self.playwright.devices['iPhone 13'])
        page = self.open_planner(context, first_visit=True)
        expect(page.locator('#view3d')).to_have_attribute('aria-pressed','true')
        expect(page.locator('#scene canvas')).to_be_visible()
        expect(page.locator('#onboarding')).to_be_visible()
        page.locator('#dismiss-hint').tap()
        self.save_screenshot(page, 'studio-phone.png')
        page.locator('#view2d').tap()
        expect(page.locator('#editor')).to_be_hidden()
        page.locator('#open-editor').tap()
        expect(page.locator('#editor')).to_be_visible()
        page.locator('[data-layout=island]').tap()
        page.locator('#next-modules').tap()
        page.locator('#add-wall').select_option('island')
        expect(page.locator('#plan [data-module]')).to_have_count(12)
        island_sink = page.locator('#plan [data-module="2"]')
        expect(island_sink).to_have_attribute('aria-label', 'Тумба под мойку, 600 мм, Остров')
        expect(island_sink.locator('rect').first).to_have_attribute('x', '1508')
        expect(island_sink.locator('rect').first).to_have_attribute('y', '1358')
        island = page.evaluate("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
            .modules.filter(m => m.row === 'island').sort((a,b) => a.start-b.start)""")
        self.assertEqual([(m['type'], m['start'], m['width']) for m in island],
                         [('base', 200, 600), ('sink', 800, 600), ('base', 1400, 600)])
        wall = page.evaluate("""JSON.parse(localStorage.getItem('mb48-kitchen-project-v1'))
            .modules.filter(m => m.row === 'back' && !['cabinet','hood'].includes(m.type))
            .sort((a,b) => a.start-b.start)""")
        self.assertEqual([m['start'] for m in wall], [0, 600, 1200, 1800])
        expect(page.locator('#plan [data-island-worktop]')).to_have_count(1)
        expect(page.locator('#plan [data-island-worktop]')).to_have_attribute('width', '1840')
        expect(page.locator('#plan [data-island-worktop]')).to_have_attribute('height', '870')
        page.locator('#editor').evaluate('(el) => el.scrollTop = 0')
        self.save_screenshot(page, 'kitchen-iphone-editor.png')
        page.locator('#close-editor').tap()
        expect(page.locator('#quick-edit')).to_be_hidden()
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth'), 390)
        self.save_screenshot(page, 'kitchen-iphone-plan.png')
        page.locator('#view3d').tap()
        expect(page.locator('#scene canvas')).to_be_visible()
        expect(page.locator('#quick-edit')).to_be_hidden()
        self.save_screenshot(page, 'island-iphone-3d.png')
        page.reload()
        expect(page.locator('#plan [data-module]')).to_have_count(12)
        expect(page.locator('#plan [data-island-worktop]')).to_have_attribute('width', '1840')
        sent = []

        def submit(route):
            payload = route.request.post_data_json
            sent.append(payload)
            route.fulfill(status=200, content_type='application/json',
                          body=json.dumps({'ok': True, 'requestId': payload['requestId']}))

        page.route('**/api/request.php', submit)
        page.locator('#dock-total').tap()
        page.locator('#lead-form [name=name]').fill('Анна')
        page.locator('#lead-form [name=phone]').fill('+7 900 123 45 67')
        page.locator('#lead-form [name=channel][value=MAX]').check()
        page.locator('#lead-submit').tap()
        self.assertEqual(sent, [])
        page.locator('#lead-form [name=consent]').check()
        page.locator('#lead-submit').tap()
        expect(page.locator('#lead-status')).to_contain_text('Проект отправлен')
        self.assertEqual(len(sent), 1)
        self.assertEqual(set(sent[0]), {'requestId', 'name', 'phone', 'comment', 'consent', 'consentVersion', 'website','project','channel','furniture'})
        self.assertEqual(sent[0]['consentVersion'], page.evaluate('window.contactSettings.consentVersion'))
        self.assertEqual((sent[0]['furniture'],sent[0]['channel']),('Кухня','MAX'))
        self.assertIn('Остров:', sent[0]['project']['details'])
        self.assertIn('Пол: Дубовый паркет', sent[0]['project']['details'])
        self.assertRegex(sent[0]['project']['code'],r'^[a-zA-Z0-9_-]+$')
        context.close()
        if engine is not self.browser:
            engine.close()
