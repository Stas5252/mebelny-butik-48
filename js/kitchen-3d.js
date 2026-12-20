(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const mobileLayout = matchMedia('(max-width:820px),(max-width:1000px) and (max-height:500px)');
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const money = new Intl.NumberFormat('ru-RU', {style:'currency', currency:'RUB', maximumFractionDigits:0});
  const mm = new Intl.NumberFormat('ru-RU');
  const layouts = {line:'Прямая', corner:'Угловая', u:'П-образная', island:'С островом'};
  const rowNames = {back:'Основная стена', left:'Левая стена', right:'Правая стена', island:'Остров', furniture:'Обеденная зона', free:'Свободное размещение'};
  const wallNames = {back:rowNames.back,left:rowNames.left,right:rowNames.right,front:'Передняя стена'};
  const featureNames = {window:'Окно',door:'Дверь',column:'Колонна',duct:'Короб',partition:'Перегородка'};
  const utilityTypes = {water:['Вода','В','#16679a',550],drain:['Слив','С','#357477',300],
    gas:['Газ','Г','#9b590c',650],socket:['Розетка','Р','#764286',1100]};
  const sideLength = (s,wall) => s.walls?.[wall] ?? s.depth;
  const wallLength = (s,wall) => wall === 'back' || wall === 'front' ? s.width : sideLength(s,wall);
  const validUtility = (s,u) => u && own(utilityTypes,u.type) && own(wallNames,u.wall) &&
    Number.isInteger(u.start) && u.start >= 0 && u.start <= wallLength(s,u.wall) &&
    Number.isInteger(u.height) && u.height >= 0 && u.height <= s.height;
  const utilityDescription = u => utilityTypes[u.type][0]+' · '+wallNames[u.wall]+': '+u.start+' мм от начала, '+u.height+' мм от пола';
  function automaticFeatures(s) {
    return [
      {type:'window',wall:'left',start:Math.round(sideLength(s,'left')*.6),width:Math.min(1450,Math.round(sideLength(s,'left')*.38)),height:Math.min(1120,s.height-1260),sill:1060,depth:0,automatic:true},
      {type:'door',wall:'front',start:s.width-960,width:840,height:2000,sill:0,depth:0,automatic:true}
    ];
  }
  const features = (s) => s.features ?? automaticFeatures(s);
  function legacyFeatures(s) {
    const wall = sideLength(s,'left');
    const width = Math.min(1450,Math.round(wall*.43));
    const doorWidth = Math.min(840,Math.round(s.width*.31));
    return [
      {type:'window',wall:'left',start:Math.min(wall-width-130,Math.max(830,Math.round(wall*.4))),
        width,height:Math.min(1120,s.height-1260),sill:1060,depth:0,automatic:false},
      ...(s.layout === 'u' ? [] : [{type:'door',wall:'front',start:s.width-doorWidth-120,
        width:doorWidth,height:2000,sill:0,depth:0,automatic:false}])
    ];
  }
  function featureBox(s,f,depth = f.depth || 600) {
    if (f.wall === 'back') return {x:f.start,z:0,w:f.width,d:depth};
    if (f.wall === 'front') return {x:f.start,z:s.depth-depth,w:f.width,d:depth};
    return {x:f.wall === 'left' ? 0 : s.width-depth,z:f.start,w:depth,d:f.width};
  }
  function validFeatures(s) {
    const items = features(s);
    const openings = (f) => f.type === 'window' || f.type === 'door';
    return Array.isArray(items) && items.length <= 12 && items.every((f,i) =>
      f && own(featureNames,f.type) && own(wallNames,f.wall) &&
      ['start','width','height','sill','depth'].every(k => Number.isInteger(f[k])) &&
      f.start >= 0 && f.width >= 100 && f.start+f.width <= wallLength(s,f.wall) &&
      f.sill >= 0 && f.height >= 100 && f.sill+f.height <= s.height &&
      (openings(f) ? f.depth === 0 : f.depth >= 100 && f.depth <= (f.type === 'partition'
        ? (['left','right'].includes(f.wall) ? s.width : s.depth) : 1200)) &&
      (!['door','column','partition'].includes(f.type) || f.sill === 0)) &&
      items.every((f,i) => !items.slice(0,i).some(b => {
        if (f.sill >= b.sill+b.height || b.sill >= f.sill+f.height) return false;
        if (!openings(f) && !openings(b) && ![f.type,b.type].includes('partition')) return false;
        if (openings(f) && openings(b) && f.wall !== b.wall) return false;
        const a = featureBox(s,f,f.depth || 1), other = featureBox(s,b,b.depth || 1);
        return a.x < other.x+other.w && other.x < a.x+a.w && a.z < other.z+other.d && other.z < a.z+a.d;
      }));
  }
  const worktopHeight = 888;
  function blockingFeatures(s,kind,keepLegacy = false,height = worktopHeight) {
    const bottom = kind === 'upper' ? 1455 : 0;
    const top = bottom+height;
    return features(s).filter(f => !(keepLegacy && kind === 'lower' && f.type === 'window' && f.legacyLow) &&
      f.sill < top && f.sill+f.height > bottom)
      .map(f => featureBox(s,f,f.type === 'window' ? 1 : undefined));
  }
  const catalog = {
    base: ['Тумба', 'lower', [300,400,450,500,600,800,900], 600, 12800, 'Т'],
    drawers: ['Тумба с ящиками', 'lower', [400,450,500,600,800,900], 600, 18900, 'Я'],
    sink: ['Тумба под мойку', 'lower', [450,500,600,800,900], 600, 14300, 'М'],
    oven: ['Тумба под плиту / духовку', 'lower', [450,600,900], 600, 14800, 'Д'],
    dishwasher: ['Тумба под посудомойку', 'lower', [450,600], 600, 8200, 'П'],
    cabinet: ['Навесной шкаф', 'upper', [300,400,450,500,600,800,900], 600, 11900, 'Н'],
    hood: ['Шкаф под вытяжку', 'upper', [500,600,700,800,900], 600, 11000, 'В'],
    fridge: ['Пенал под холодильник', 'tall', [600,700,900], 600, 26400, 'Х'],
    freeFridge: ['Отдельный холодильник', 'tall', [600], 600, 0, 'ХО'],
    tall: ['Высокий пенал', 'tall', [300,400,450,500,600,800], 600, 28400, 'ПН'],
    bottle: ['Бутылочница','lower',[150,200,300],200,9500,'Б'],
    drying: ['Шкаф с сушкой','upper',[450,500,600,800],600,14800,'С'],
    shelves: ['Открытые полки','upper',[300,450,600,800],600,7900,'О'],
    bar: ['Барная стойка','lower',[600,800,900,1200],900,18200,'БР'],
    appliance: ['Пенал под технику','tall',[600,800],600,32100,'ПТ'],
    ovenTower: ['Пенал с духовкой','tall',[600],600,33400,'ПД'],
    duoTower: ['Пенал с духовкой и СВЧ','tall',[600],600,36900,'ДС'],
    microwave: ['Шкаф под СВЧ','upper',[500,600,800],600,14600,'СВЧ'],
    wine: ['Винный шкаф','lower',[300,450,600],450,20400,'ВШ'],
    wineBase: ['Винная секция под столешницу','lower',[300,450,600],300,15400,'ВС'],
    wineUpper: ['Навесная винная секция','upper',[300,450,600],300,13900,'ВН'],
    drawers2: ['Тумба с двумя ящиками','lower',[400,450,500,600,800,900],600,17500,'2Я'],
    drawers4: ['Тумба с четырьмя ящиками','lower',[400,450,500,600,800,900],600,21800,'4Я'],
    openBase: ['Открытая тумба с полками','lower',[300,400,450,500,600,800,900],450,9700,'ОТ'],
    glassBase: ['Тумба-витрина со стеклом','lower',[400,450,500,600,800,900],600,18100,'ТВ'],
    glassUpper: ['Навесная витрина со стеклом','upper',[400,450,500,600,800,900],600,16700,'ВТ'],
    lift: ['Двухъярусный шкаф с подъёмниками','upper',[450,500,600,800,900],800,18500,'2П'],
    glassTall: ['Пенал-витрина со стеклом','tall',[400,450,500,600,800],600,37400,'ПВ'],
    openTall: ['Высокий стеллаж с полками','tall',[300,400,450,500,600,800],450,19800,'СТ'],
    hob: ['Тумба под варочную панель','lower',[450,600,800,900],600,13800,'ВП'],
    ovenOnly: ['Тумба с духовкой','lower',[600,900],600,14800,'Д'],
    niche: ['Пенал с открытой нишей','tall',[450,600,800],600,29600,'ПН'],
    radius: ['Радиусные торцевые полки','upper',[300,450],300,9100,'РП'],
    cornerUpper: ['Навесной угловой шкаф','upper',[600],600,16800,'УН'],
    stool: ['Барный стул','furniture',[450],450,5900,'БС'],
    table: ['Обеденный стол','furniture',[800,1000,1200],1000,18900,'ОС']
  };
  const colors = {linen:['Лён','#eadbba'], oak:['Дуб','#ae8056'], sage:['Шалфей','#82927c'], graphite:['Графит','#4b4a47'], ivory:['Молочный','#f2eee3'], blue:['Синий','#536d81'], walnut:['Орех','#866045'], ash:['Светлый ясень','#c5ae88'], concrete:['Бетон','#a8a5a0'], marble:['Белый мрамор','#ece9e4']};
  const finishes = {
    profile:{plain:['Гладкие (глухие)',0],frame:['Рамочные',3200],reed:['Рейка',4100],lattice:['Решётка',5200]},
    facade:{laminate:['ЛДСП', 0], film:['МДФ плёнка', 4600], enamel:['МДФ эмаль', 8500], plastic:['Пластик',4600]},
    'upper-facade':{same:['Как нижние'],...colors},
    worktop:{laminate:['Пластик HPL', 4300, '#5d4f42'], compact:['Компакт-плита', 9600, '#343436'], stone:['Искусственный камень', 16300, '#ddd7c9'], wood:['Дуб',9600,'#e5c998']},
    handles:{bar:['Накладные', 550, '#9e7542'], black:['Чёрные', 760, '#272322'], knurl:['Хром с латунью',550,'#babbbd'], wood:['Орех с латунью',550,'#845437'], gola:['Профиль Gola', 1280, '#756e65'], push:['Push-to-open',0,'#272322']},
    plinth:{color:['В цвет фасадов', 650], black:['Чёрный', 1050], aluminum:['Алюминий', 1580], float:['Без цоколя, парящие базы', 0]},
    floor:{oak:['Дубовый паркет',0], tile:['Светлая плитка',0]},
    wall:{linen:['Тёплый белый','#ffffff'],sand:['Песочный','#e4c8a7'],mist:['Серо-голубой','#bfcfda']},
    backsplash:{tile:['Плитка'],glass:['Стекло'],stone:['Камень'],none:['Без фартука']},
    lighting:{led:['LED под шкафами'],none:['Без подсветки']},
    cornice:{none:['Без карниза'],trim:['В цвет фасадов']},
    basin:{steel:['Стальная'],black:['Чёрная композитная'],ceramic:['Белая керамика'],double:['Две чаши'],bronze:['Медная'],drain:['С крылом']},
    tap:{steel:['Хром, дуга'],black:['Чёрный, Г-образный'],arc:['Латунь, дуга'],flex:['Гибкий излив'],bridge:['Белый с латунью'],copper:['Медный']},
    pendant:{dome:['Чёрный купол'],opal:['Матовый шар'],flute:['Терракота']},
    tableStyle:{nord:['Север'],bistro:['Бистро'],loft:['Лофт']},
    stoolStyle:{cafe:['Кафе'],velvet:['Бархат'],wire:['Шалфей']},
    extractor:{builtIn:['Встроенная'],chimney:['Каминная'],angled:['Наклонная']},
    rail:{none:['Без рейлинга'],steel:['Рейлинг под шкафами']},
    grip:{horizontal:['Горизонтально'],vertical:['Вертикально']},
    edge:{same:['В цвет столешницы'],dark:['Тёмная'],light:['Светлая'],steel:['Под алюминий']},
    corpus:{facade:['В цвет фасадов'],white:['Белый','#f1efe9'],oak:['Дуб','#c9a878'],graphite:['Графит','#3a3c3d']},
    plinthHeight:{80:['80 мм'],100:['100 мм'],120:['120 мм'],150:['150 мм']},
    topThickness:{28:['28 мм'],38:['38 мм'],60:['60 мм']},
    board:{16:['16 мм'],18:['18 мм']},
    lightRail:{none:['Без рейки'],trim:['В цвет фасадов']},
    lowerDepth:{500:['500 мм'],560:['560 мм'],600:['600 мм']},
    upperDepth:{300:['300 мм'],340:['340 мм'],400:['400 мм']}
  };
  const props = {espresso:'Кофемашина',kettle:'Чайник',toaster:'Тостер',mixer:'Миксер',blender:'Блендер',
    airfryer:'Аэрогриль',cooker:'Мультиварка',grinder:'Кофемолка',juicer:'Соковыжималка',filter:'Фильтр',
    scale:'Весы',grill:'Гриль',herbs:'Базилик',fruit:'Фрукты',boards:'Доски и банки'};
  const key = 'mb48-kitchen-project-v1';
  const constraints = {width:[1800,9000], depth:[1800,9000], height:[2200,4000]};
  const initial = {
    layout:'corner', width:3600, depth:3000, height:2700,
    finish:{color:'sage', facade:'enamel', profile:'plain', 'upper-facade':'ivory', worktop:'stone', handles:'bar', plinth:'color',floor:'oak',wall:'linen',backsplash:'stone',lighting:'led',cornice:'none',basin:'steel',tap:'steel',extractor:'builtIn',rail:'none',grip:'horizontal',corpus:'facade',edge:'same',plinthHeight:'100',topThickness:'38',board:'18',lightRail:'none',lowerDepth:'600',upperDepth:'340',pendant:'dome',tableStyle:'nord',stoolStyle:'cafe'},
    modules:[
      {id:1,type:'drawers',row:'back',start:600,width:600},
      {id:2,type:'sink',row:'back',start:1200,width:600},
      {id:3,type:'dishwasher',row:'back',start:1800,width:600},
      {id:4,type:'oven',row:'back',start:2400,width:600},
      {id:5,type:'cabinet',row:'back',start:1200,width:600},
      {id:6,type:'hood',row:'back',start:2400,width:600},
      {id:7,type:'fridge',row:'left',start:1200,width:600},
      {id:8,type:'base',row:'left',start:600,width:600},
      {id:9,type:'base',row:'back',start:3000,width:600,prop:'herbs'},
      {id:10,type:'cabinet',row:'back',start:600,width:600},
      {id:11,type:'cabinet',row:'back',start:1800,width:600},
      {id:12,type:'cabinet',row:'back',start:3000,width:600}
    ]
  };
  const own = (obj, name) => typeof name === 'string' && Object.prototype.hasOwnProperty.call(obj, name);
  const baseDepth = 600;
  const islandOverhang = 250;
  const islandLip = 20;
  function rows(s) {
    const result = {back:{x:0,z:0,axis:'x',start:s.layout === 'corner' || s.layout === 'u' ? 600 : 0,end:s.width - (s.layout === 'u' ? 600 : 0)}};
    if (s.layout === 'corner' || s.layout === 'u') result.left = {x:0,z:0,axis:'z',start:600,end:sideLength(s,'left')};
    if (s.layout === 'u') result.right = {x:s.width,z:0,axis:'z',start:600,end:sideLength(s,'right')};
    if (s.layout === 'island') {
      const length = Math.min(2400,s.width - 1400);
      result.island = {x:(s.width-length)/2,z:Math.max(1350,(s.depth-600)/2),axis:'x',start:0,end:length};
    }
    result.furniture = {x:0,z:s.depth-800,axis:'x',start:600,end:s.width-600};
    return result;
  }
  const canIsland = (s) => s.width >= 2400 && s.depth >= 2700;
  const category = (module) => catalog[module.type][1];
  const hasCounter = m => category(m) === 'lower' && !['sink','hob','oven','bottle'].includes(m.type);
  const standalone = (m,finish) => m.type === 'freeFridge' || (m.type === 'hood' && finish.extractor !== 'builtIn');
  const moduleName = (m,finish) => m.type === 'hood' && standalone(m,finish)
    ? finishes.extractor[finish.extractor][0]+' вытяжка' : catalog[m.type][0];
  const standardDepth = (module) => module.type === 'table' ? 750 : module.type === 'stool' ? 475 :
    module.type === 'cornerUpper' ? 600 : category(module) === 'upper' ? 340 : baseDepth;
  const standardHeight = m => m.type === 'freeFridge' ? 2000 : ({lower:worktopHeight,upper:720,tall:2176,furniture:750})[category(m)];
  const moduleDepth = m => m.depth ?? standardDepth(m);
  // A cabinet turned sideways stores its footprint: width runs along the wall, depth is the cabinet's own width.
  const sideways = m => m.turn === 90 || m.turn === 270;
  const real = m => sideways(m) ? {...m,width:moduleDepth(m),depth:m.width,turn:undefined} : m;
  const canTurn = m => category(m) !== 'furniture';
  const quarterTurn = m => {
    const turn = ((m.turn || 0)+90)%360, depth = m.width;
    return {width:moduleDepth(m),depth:turn%180 || depth !== standardDepth(m) ? depth : undefined,turn:turn || undefined};
  };
  const moduleHeight = m => m.height ?? standardHeight(m);
  // Kitchen parameters: the depth chosen for new cabinets, where the type allows a custom depth.
  const newDepth = (finish,type,row) => {
    const depth = +finish[{lower:'lowerDepth',upper:'upperDepth'}[category({type})]];
    return depth && customTypes.has(type) && row !== 'island' && depth !== standardDepth({type}) ? {depth} : {};
  };
  const lockedMessage = 'Модуль закреплён. Нажмите «Открепить», чтобы двигать или удалить его.';
  const shelfDefaults = {base:1,cabinet:2,shelves:2,tall:5,openBase:1,openTall:5,glassUpper:2,glassTall:5,glassBase:1};
  const openTypes = new Set(['shelves','openBase','openTall','wineBase','wineUpper']);
  const wineColumns = m => Math.floor((real(m).width-18)/108);
  // Height taken from a floor cabinet by the plinth and, for base cabinets, the worktop.
  const trim = (kind,finish) => kind === 'lower' || kind === 'tall' ?
    (+finish?.plinthHeight || 100)+3+(kind === 'lower' ? +finish?.topThickness || 38 : 0) : 0;
  function solidFrontArea(m,finish) {
    const kind = category(m);
    if (kind === 'furniture' || openTypes.has(m.type) || m.type.startsWith('glass') ||
        ['drying','bar','radius','wine'].includes(m.type) || standalone(m,finish)) return 0;
    const height = moduleHeight(m)-trim(kind,finish);
    const cut = {oven:619,ovenOnly:619,ovenTower:610,duoTower:1000,niche:633,microwave:404,appliance:404}[m.type] || 0;
    return real(m).width*(height-cut)/1e6;
  }
  const cabinetFinishes = {profile:finishes.profile,color:colors,facade:finishes.facade};
  const supportsCustomFront = (m,finish) => m.type === 'hood' || solidFrontArea(m,finish) > 0;
  const frontFinish = (m,finish) => ({
    profile:m.front?.profile ?? finish.profile,
    facade:m.front?.facade ?? finish.facade,
    color:m.front?.color ?? (category(m) === 'upper' ? upperColor(finish) : finish.color)
  });
  const customTypes = new Set([...Object.keys(shelfDefaults),'drawers','drawers2','drawers4','bottle']);
  const board = finish => +finish?.board || 18;
  const innerHeight = (m,finish = state.finish) => moduleHeight(m)-trim(category(m),finish)-2*board(finish);
  const maxShelves = (m,finish) => Math.max(0,Math.min(9,Math.floor((innerHeight(m,finish)-100)/118)));
  const standardShelves = (m,finish) => Math.min(shelfDefaults[m.type],maxShelves(m,finish));
  const shelfCount = (m,finish) => Math.min(m.shelves ?? standardShelves(m,finish),maxShelves(m,finish));
  function storageSpec(m) {
    if (!own(shelfDefaults,m.type)) return '';
    const n = shelfCount(m), columns = m.divider ? 2 : 1;
    const t = board(state.finish);
    const w = Math.floor((real(m).width-2*t-(columns-1)*t)/columns);
    const h = Math.floor((innerHeight(m)-n*t)/(n+1));
    return `Полок по высоте: ${n}${m.divider ? ', с перегородкой' : ''} · ячеек: ${(n+1)*columns} · проём ${w} × ${h} мм`;
  }
  function storagePrice(m) {
    if (!own(shelfDefaults,m.type)) return 0;
    const r = real(m);
    const area = (shelfCount(m)-standardShelves(m))*(r.width-2*board(state.finish))+(m.divider ? innerHeight(m) : 0);
    return Math.round(area*moduleDepth(r)*.0024);
  }
  function sizeLimits(s,m) {
    const custom = customTypes.has(m.type);
    const widths = catalog[m.type][2], kind = category(m);
    const fixed = n => [n,n];
    const limits = {width:custom ? [widths[0],widths.at(-1)] : fixed(m.width),
      height:fixed(standardHeight(m)),depth:fixed(standardDepth(m))};
    if (m.type === 'hood') limits.height = [720,Math.min(1080,s.height-1455)];
    if (!custom || m.row === 'island') return limits;
    if (kind === 'upper') {
      limits.height = [300,Math.min(1200,s.height-1455)];
      limits.depth = [200,450];
    } else {
      limits.height = kind === 'tall' ? [1500,Math.min(2600,s.height)] : [760,1000];
      limits.depth = [350,600];
    }
    return limits;
  }
  // A table at a free angle stores its real length and occupies the bounding box of the turned top.
  const footprint = (length,angle) => {
    const a = angle*Math.PI/180, c = Math.abs(Math.cos(a)), n = Math.sin(a);
    return {width:Math.round(length*c+750*n),depth:Math.round(length*n+750*c)};
  };
  const tableLength = m => m.angle ? m.length : turned(m) ? m.depth : m.width;
  const tableAngle = m => m.angle || (turned(m) ? 90 : 0);
  const turnedTo = (length,angle) => {
    angle = (angle%180+180)%180;
    return angle === 0 ? {width:length,depth:undefined,angle:undefined,length:undefined} :
      angle === 90 ? {width:750,depth:length,angle:undefined,length:undefined} : {...footprint(length,angle),angle,length};
  };
  const shownWidth = m => m.type === 'table' ? tableLength(m) : real(m).width;
  const shownDepth = m => m.angle ? 750 : moduleDepth(real(m));
  const turned = m => m.type === 'table' && !m.angle && m.width === 750 && catalog.table[2].includes(m.depth);
  const snapDistance = 150;
  const degrees = n => (n%360+360)%360;
  const rowAngle = row => ({left:90,right:270,island:180})[row] || 0;
  const positionText = m => m.pose ? `X ${m.pose.x} · Z ${m.pose.z} мм · ${m.pose.angle}°` : `${m.start-rows(state)[m.row].start} мм от начала ряда`;
  const moduleAngle = m => m.pose?.angle ?? (m.type === 'table' ? tableAngle(m) : degrees(rowAngle(m.row)+(m.turn || 0)));
  const axis2 = angle => {
    const t = angle*Math.PI/180, c = Math.cos(t), s = Math.sin(t);
    return [[c,-s],[s,c]];
  };
  function oriented(s,m,depth = m.type === 'table' && !m.pose ? 750 : shownDepth(m)) {
    const [u,v] = axis2(moduleAngle(m));
    const w = shownWidth(m), d = depth;
    const center = m.pose || (() => {
      const b = box(s,m,moduleDepth(m));
      return {x:b.x+b.w/2,z:b.z+b.d/2};
    })();
    const bottom = category(m) === 'upper' ? 1455 : 0;
    return {...center,u,v,w,d,bottom,top:bottom+moduleHeight(m)};
  }
  const extent = a => [
    (Math.abs(a.u[0])*a.w+Math.abs(a.v[0])*a.d)/2,
    (Math.abs(a.u[1])*a.w+Math.abs(a.v[1])*a.d)/2
  ];
  const dot = ([x,z],[u,v]) => x*u+z*v;
  const radius = (box,axis) => (Math.abs(dot(box.u,axis))*box.w+Math.abs(dot(box.v,axis))*box.d)/2;
  const overlappingHeight = (a,b) => a.bottom < b.top && b.bottom < a.top;
  function intersects(a,b) {
    if (!overlappingHeight(a,b)) return false;
    return [a.u,a.v,b.u,b.v].every(axis =>
      Math.abs(dot([a.x-b.x,a.z-b.z],axis)) < radius(a,axis)+radius(b,axis)-.001);
  }
  function collisionRange(a,b,axisIndex) {
    if (!overlappingHeight(a,b)) return null;
    let lo = -Infinity, hi = Infinity;
    for (const axis of [a.u,a.v,b.u,b.v]) {
      const offset = dot([b.x-a.x,b.z-a.z],axis), reach = radius(a,axis)+radius(b,axis)-.001;
      const speed = axis[axisIndex];
      if (Math.abs(speed) < 1e-9) {
        if (Math.abs(offset) >= reach) return null;
      } else {
        const first = (offset-reach)/speed, last = (offset+reach)/speed;
        lo = Math.max(lo,Math.min(first,last));
        hi = Math.min(hi,Math.max(first,last));
      }
    }
    return lo < hi ? [lo,hi] : null;
  }
  function excludeFreeModules(s,module,row,ranges) {
    const blockers = s.modules.filter(n => n.pose && n.id !== module.id);
    if (!blockers.length || !ranges.length) return ranges;
    const a = oriented(s,{...module,start:0});
    for (const m of blockers) {
      const blocked = collisionRange(a,oriented(s,m),row.axis === 'x' ? 0 : 1);
      if (!blocked) continue;
      const [lo,hi] = blocked;
      ranges = ranges.flatMap(([x,y]) =>
        [[x,Math.min(y,Math.floor(lo))],[Math.max(x,Math.ceil(hi)),y]].filter(([l,r]) => l <= r));
    }
    return ranges;
  }
  const rectangle = ({x,z,w,d},bottom,top) => ({x:x+w/2,z:z+d/2,w,d,u:[1,0],v:[0,1],bottom,top});
  function freeTapBlocker(s,m) {
    if (m.type !== 'sink' || !m.pose) return null;
    const a = oriented(s,m);
    const offset = 15-a.d/2+245/2;
    const tap = {...a,x:a.x+a.v[0]*offset,z:a.z+a.v[1]*offset,w:110,d:245,bottom:a.top,top:a.top+292};
    return features(s).find(f => f.depth && intersects(tap,rectangle(featureBox(s,f),f.sill,f.sill+f.height)));
  }
  function unchangedFreeTap(before,next,m) {
    const old = before.modules.find(n => n.id === m.id);
    const oldTap = old && freeTapBlocker(before,old), tap = freeTapBlocker(next,m);
    return oldTap && tap && JSON.stringify(oldTap) === JSON.stringify(tap) &&
      JSON.stringify(featureBox(before,oldTap)) === JSON.stringify(featureBox(next,tap)) &&
      JSON.stringify(oriented(before,old)) === JSON.stringify(oriented(next,m));
  }
  function freeBlocker(s,m,allowOldTap = false) {
    const a = oriented(s,m), [x,z] = extent(a);
    if (a.x-x < -.001 || a.x+x > s.width+.001 || a.z-z < -.001 || a.z+z > s.depth+.001 || a.top > s.height)
      return 'модуль выходит за границы помещения';
    for (const f of features(s)) if (intersects(a,rectangle(featureBox(s,f,f.type === 'window' ? 1 : undefined),f.sill,f.sill+f.height)))
      return 'мешает «'+featureNames[f.type]+'»';
    for (const c of cornerUnits(s)) if (intersects(a,rectangle({...c,w:cornerSize,d:cornerSize},0,worktopHeight)))
      return 'мешает «'+cornerName+'»';
    const top = islandTop(s);
    if (top && m.row !== 'island' && intersects(a,rectangle(top,worktopHeight-Number(s.finish.topThickness),worktopHeight)))
      return 'мешает столешница острова';
    const other = s.modules.find(n => n.id !== m.id && intersects(a,oriented(s,n)));
    const tap = !allowOldTap && freeTapBlocker(s,m);
    return other ? 'мешает «'+moduleName(other,s.finish)+'»' :
      tap ? 'Препятствие «'+featureNames[tap.type]+'» пересекает смеситель.' : '';
  }
  function freeModule(m,x,z,angle = moduleAngle(m)) {
    const r = real(m);
    const depth = m.type === 'table' && !m.pose ? 750 : shownDepth(m);
    return {...r,row:'free',start:0,width:shownWidth(m),depth:depth === standardDepth(m) ? undefined : depth,
      angle:undefined,length:undefined,turn:undefined,pose:{x:Math.round(x),z:Math.round(z),angle:degrees(Math.round(angle))}};
  }
  function mountingWarning(s,m) {
    if (!m.pose || category(m) !== 'upper') return '';
    const a = oriented(s,m), x = a.x-a.v[0]*a.d/2, z = a.z-a.v[1]*a.d/2;
    const backed = (Math.abs(a.v[1]) > .999 && (a.v[1] > 0 ? z : s.depth-z) <= 30) ||
      (Math.abs(a.v[0]) > .999 && (a.v[0] > 0 ? x : s.width-x) <= 30);
    return backed ? '' : 'Навесному модулю нужна опора. Проверьте крепление.';
  }
  function validSize(s,m) {
    if (m.row === 'free' || m.pose) {
      const p = m.pose;
      if (m.row !== 'free' || !p || ![p.x,p.z,p.angle].every(Number.isInteger) || p.x < 0 || p.z < 0 ||
          p.x > s.width || p.z > s.depth || p.angle < 0 || p.angle > 359 || m.start !== 0 ||
          m.turn != null || m.angle != null || m.length != null) return false;
    }
    if (m.angle != null) {
      if (m.type !== 'table' || !Number.isInteger(m.angle) || m.angle < 1 || m.angle > 179 || m.angle === 90 ||
          !catalog.table[2].includes(m.length)) return false;
      const size = footprint(m.length,m.angle);
      return m.width === size.width && m.depth === size.depth;
    }
    if (turned(m)) return true;
    if (m.turn != null) {
      if (![90,180,270].includes(m.turn) || !canTurn(m)) return false;
      m = real(m);
    }
    if (!customTypes.has(m.type) && !catalog[m.type][2].includes(m.width)) return false;
    const values = {width:m.width,height:moduleHeight(m),depth:moduleDepth(m)};
    return Object.entries(sizeLimits(s,m)).every(([k,[min,max]]) =>
      Number.isInteger(values[k]) && values[k] >= min && values[k] <= max);
  }
  function islandTop(s) {
    if (s.legacyIslandTop) return null;
    const modules = s.modules.filter(m => m.row === 'island');
    if (!modules.length) return null;
    const row = rows(s).island;
    const start = Math.min(...modules.map(m => m.start));
    const end = Math.max(...modules.map(m => m.start+m.width));
    const depth = Math.max(...modules.map(moduleDepth));
    return {x:row.x+start-islandLip,z:row.z-islandLip,w:end-start+2*islandLip,d:depth+islandOverhang+islandLip};
  }
  function freeWorktops(s) {
    const pending = s.modules.filter(m => m.pose && category(m) === 'lower');
    const runs = [];
    while (pending.length) {
      const first = pending.shift();
      const {x,z,u,v,d} = oriented(s,first), height = moduleHeight(first);
      const angle = first.pose.angle;
      const run = [{m:first,a:-first.width/2,b:first.width/2}];
      let start = run[0].a, end = run[0].b;
      for (let changed = true; changed;) {
        changed = false;
        for (let i=pending.length-1;i>=0;i--) {
          const m = pending[i];
          if (m.pose.angle !== angle || moduleHeight(m) !== height || moduleDepth(m) !== d) continue;
          const dx = m.pose.x-x, dz = m.pose.z-z, along = dx*u[0]+dz*u[1];
          if (Math.abs(dx*v[0]+dz*v[1]) > 1.5) continue;
          const a = along-m.width/2, b = along+m.width/2;
          if (Math.abs(a-end) > 2 && Math.abs(b-start) > 2) continue;
          run.push({m,a,b});
          start = Math.min(start,a);
          end = Math.max(end,b);
          pending.splice(i,1);
          changed = true;
        }
      }
      if (run.length > 1) runs.push({x,z,d,start,end,angle,height,ids:run.map(({m}) => m.id),
        sinks:run.filter(({m}) => m.type === 'sink').map(({m,a,b}) => ({x:(a+b)/2,w:m.width}))});
    }
    return runs;
  }
  const overlap = (a,b) => a === b || a === 'tall' || b === 'tall';
  const upperColor = (finish) => finish['upper-facade'] === 'same' ? finish.color : finish['upper-facade'];
  const cornerSize = 600;
  const cornerName = 'Угловой модуль';
  function cornerUnits(s) {
    const walls = rows(s);
    const bases = s.modules.filter((m) => category(m) === 'lower');
    return ['left','right'].flatMap((wall) => {
      if (!walls[wall] || !bases.some((m) => m.row === wall && m.start === walls[wall].start)) return [];
      const left = wall === 'left';
      const adjacent = bases.some((m) => m.row === 'back' &&
        (left ? m.start === walls.back.start : m.start+m.width === walls.back.end));
      const x = left ? 0 : s.width-cornerSize;
      return adjacent && !blockingFeatures(s,'lower').some(b => b.x < x+cornerSize && b.x+b.w > x && b.z < cornerSize) ? [{x,z:0}] : [];
    });
  }
  function gaps(s, module, {keepLegacy = false, allowOldTap = false} = {}) {
    const row = rows(s)[module.row];
    const kind = category(module);
    if (!row || !validSize(s,module) || (module.row === 'island' && kind !== 'lower') || ((module.row === 'furniture') !== (kind === 'furniture'))) return [];
    const occupied = s.modules.filter((m) => m.id !== module.id && m.row === module.row && overlap(category(m),kind));
    if (module.type === 'cornerUpper' && (s.layout === 'line' || s.layout === 'island' || module.row !== 'back')) return [];
    const footprint = box(s,module,moduleDepth(module));
    const crossRow = s.modules.filter(m => !m.pose && m.id !== module.id && m.row !== module.row &&
      ((kind === 'furniture' && category(m) !== 'upper') ||
       (category(m) === 'furniture' && kind !== 'upper') ||
       (module.type === 'cornerUpper' && ['upper','tall'].includes(category(m))) ||
       (m.type === 'cornerUpper' && ['upper','tall'].includes(kind)) ||
       ((m.turn || module.turn) && overlap(category(m),kind))));
    const obstacles = [...blockingFeatures(s,kind,keepLegacy,moduleHeight(module)),...crossRow.filter(m => s.legacyIslandTop || m.row !== 'island').map(m => box(s,m,moduleDepth(m)))];
    const sharedTop = module.row === 'island' && !s.legacyIslandTop;
    const top = islandTop(sharedTop ? {...s,modules:s.modules.filter(m => m.id !== module.id)} : s);
    if (kind === 'furniture' && top) obstacles.push(top);
    const occupy = (start,end) => occupied.push({start:Math.floor(start),width:Math.ceil(end)-Math.floor(start)});
    if (sharedTop) {
      // The deepest cabinet extends the slab across every module and any gaps between them.
      const far = Math.max(footprint.z+footprint.d+islandOverhang,top ? top.z+top.d : 0);
      if (far > s.depth) return [];
      const near = footprint.z-islandLip;
      const profile = rectangle({x:0,z:near,w:0,d:far-near},worktopHeight-Number(s.finish.topThickness),worktopHeight);
      for (const m of s.modules.filter(m => m.pose)) {
        const blocked = collisionRange(profile,oriented(s,m),0);
        if (blocked) obstacles.push({x:blocked[0],w:blocked[1]-blocked[0],z:near,d:far-near});
      }
      for (const b of obstacles) {
        if (b.z >= far || b.z+b.d <= near) continue;
        if (top && top.x < b.x+b.w && top.x+top.w > b.x) return [];
        occupy(top && top.x >= b.x+b.w ? 0 : b.x-row.x-islandLip,
          top && top.x+top.w <= b.x ? row.end : b.x+b.w-row.x+islandLip);
      }
    } else {
      for (const b of obstacles) {
        if (row.axis === 'x' && b.z < footprint.z+footprint.d && b.z+b.d > footprint.z) occupy(b.x-row.x,b.x+b.w-row.x);
        if (row.axis === 'z' && b.x < footprint.x+footprint.w && b.x+b.w > footprint.x) occupy(b.z-row.z,b.z+b.d-row.z);
      }
    }
    if (module.type === 'cornerUpper') {
      const slots = [0,...(s.layout === 'u' ? [s.width-module.width] : [])]
        .filter(start => !occupied.some(m => start < m.start+m.width && m.start < start+module.width))
        .map(start => [start,start]);
      return excludeFreeModules(s,module,row,slots);
    }
    occupied.sort((a,b) => a.start-b.start);
    let ranges = [];
    let pos = row.start;
    for (const m of occupied) {
      const end = Math.min(row.end,m.start);
      if (end-pos >= module.width) ranges.push([pos,end-module.width]);
      pos = Math.max(pos,m.start+m.width);
    }
    if (row.end-pos >= module.width) ranges.push([pos,row.end-module.width]);
    if (module.type === 'sink' && !allowOldTap) {
      // The tap and lever occupy only the middle 110 mm, above the counter.
      const side = row.axis === 'z';
      const sink = real(module);
      const tap = frontFrame(s,{...module,start:0}).world(sink.width/2-55,15-moduleDepth(sink),110,245);
      const near = side ? tap.x : tap.z;
      const far = near+(side ? tap.w : tap.d);
      const first = side ? tap.z-row.z : tap.x-row.x;
      const last = first+(side ? tap.d : tap.w);
      for (const f of features(s)) {
        if (!f.depth || f.sill >= 1180 || f.sill+f.height <= worktopHeight) continue;
        const b = featureBox(s,f);
        if (side ? b.x >= far || b.x+b.w <= near : b.z >= far || b.z+b.d <= near) continue;
        const edge = side ? b.z-row.z : b.x-row.x;
        const left = Math.floor(edge-last), right = Math.ceil(edge+(side ? b.d : b.w)-first);
        ranges = ranges.flatMap(([a,b]) => [[a,Math.min(b,left)],[Math.max(a,right),b]])
          .filter(([a,b]) => a <= b);
      }
    }
    return excludeFreeModules(s,module,row,ranges);
  }
  function snapInGap(row, [a,b], desired) {
    const first = row.start+Math.ceil((a-row.start)/50)*50;
    const last = row.start+Math.floor((b-row.start)/50)*50;
    let best = first <= last ? clamp(row.start+Math.round((desired-row.start)/50)*50,first,last) : a;
    for (const edge of [a,b]) {
      if (Math.abs(edge-desired) < Math.abs(best-desired)) best = edge;
    }
    return best;
  }
  function locate(s, module, desired, hood) {
    let best = null;
    const row = rows(s)[module.row];
    if (!hood && row && category(module) === 'lower' && desired === module.start && features(s).some(f => f.legacyLow)) {
      const previous = state.modules.find(m => m.id === module.id);
      if (previous && ['type','row','width','start'].every(k => previous[k] === module[k]) &&
          gaps(s,module,{keepLegacy:true}).some(([a,b]) => desired >= a && desired <= b)) return desired;
    }
    let ranges = gaps(s,module);
    if (hood) {
      const offset = (module.width-hood.width)/2;
      const upper = gaps(s,{...hood,row:module.row});
      ranges = ranges.flatMap(([a,b]) => upper.map(([x,y]) => [Math.max(a,x-offset),Math.min(b,y-offset)]))
        .filter(([a,b]) => a <= b);
    }
    for (const range of ranges) {
      if (desired === module.start && desired >= range[0] && desired <= range[1]) return desired;
      const n = snapInGap(row,range,desired);
      if (best === null || Math.abs(n-desired) < Math.abs(best-desired)) best = n;
    }
    return best;
  }
  const sampleGroups = ['Отдельный холодильник и наклонная вытяжка','Встроенный холодильник и встроенная вытяжка'];
  const tiers = ['Стандарт','Комфорт','Премиум'];
  const samples = {
    soloStandard:{
      group:0,tier:0,from:98000,spec:'ЛДСП Egger · постформинг 38 мм',
      finish:{color:'ivory','upper-facade':'oak',facade:'laminate',lighting:'none'},
      base:[['freeFridge',600],['base',600],['oven',600],['dishwasher',450],['sink',600]],
      upper:[['cabinet',600],['hood',600],['cabinet',525],['cabinet',525]]
    },
    soloComfort:{
      group:0,tier:1,from:138000,spec:'МДФ софт-тач · доводчики',
      finish:{color:'graphite',facade:'film',handles:'black',basin:'black',tap:'black'},
      base:[['freeFridge',600],['oven',600],['drawers',600],['dishwasher',450],['sink',450]],
      upper:[['hood',600],['cabinet',750],['cabinet',750]]
    },
    soloPremium:{
      group:0,tier:2,from:177000,spec:'Пластик Eterno · компакт 12 мм',
      finish:{color:'graphite',facade:'plastic',worktop:'compact',handles:'gola',plinth:'black'},
      base:[['freeFridge',600],['duoTower',600],['hob',900],['dishwasher',600],['sink',600],['bottle',300]],
      upper:[['hood',900],['cabinet',750,1080],['cabinet',750,1080]]
    },
    builtStandard:{
      group:1,tier:0,from:120000,spec:'ЛДСП Egger · пеналы',
      finish:{color:'ivory','upper-facade':'oak',facade:'laminate',lighting:'none'},
      base:[['duoTower',600],['fridge',600],['dishwasher',600],['sink',600],['hob',800]],
      upper:[['cabinet',600],['cabinet',600],['hood',800]]
    },
    builtComfort:{
      group:1,tier:1,from:223000,spec:'МДФ софт-тач · пенал',
      finish:{color:'graphite',facade:'film',handles:'gola',plinth:'black',basin:'black',tap:'black'},
      base:[['fridge',600],['oven',600],['drawers',600],['dishwasher',450],['sink',450]],
      upper:[['hood',600],['cabinet',750],['cabinet',750]]
    },
    builtPremium:{
      group:1,tier:2,from:284000,spec:'Эмаль RAL · фурнитура Blum',
      finish:{color:'graphite','upper-facade':'oak',facade:'enamel',worktop:'compact',handles:'gola',plinth:'black'},
      base:[['fridge',600],['duoTower',600],['sink',800],['hob',800],['drawers',800]],
      upper:[['cabinet',800,1080],['hood',800,1080],['cabinet',800,1080]]
    }
  };
  const sampleProjects = new Map();
  const sampleIds = sampleGroups.map((_,group) => tiers.map((_,tier) =>
    Object.keys(samples).find(id => samples[id].group === group && samples[id].tier === tier)));
  function sampleProject(id) {
    if (sampleProjects.has(id)) return sampleProjects.get(id);
    const sample = samples[id];
    const modules = [];
    function addRun(run,start) {
      for (const [type,width,height] of run) {
        modules.push({id:modules.length+1,type,width,start,row:'back',height});
        start += width;
      }
      return start;
    }
    const width = addRun(sample.base,0);
    addRun(sample.upper,modules.find(m => category(m) === 'lower').start);
    const finish = {...initial.finish,'upper-facade':'same',worktop:'laminate',
      extractor:sample.group ? 'builtIn' : 'angled',...sample.finish};
    const project = restore({...initial,layout:'line',sample:id,width,modules,finish,features:[]});
    sampleProjects.set(id,project);
    return project;
  }
  function installSamples() {
    const dialog = $('samples');
    $('close-samples').onclick = () => dialog.close();
    for (const trigger of document.querySelectorAll('[data-samples]')) trigger.onclick = () => {
      dialog.showModal();
      dialog.scrollTop = 0;
    };
    for (const [group,title] of sampleGroups.entries()) {
      const section = element('section');
      const number = group+1;
      const photos = element('div','',{class:'sample-gallery'});
      const sources = [`p${number}_standard`,`project_${number}_photo`,`p${number}_premium`];
      const choices = element('div','',{class:'sample-choices',role:'group','aria-label':title});
      const spec = element('div','',{class:'sample-spec','aria-live':'polite'});
      const open = button('',{class:'primary wide'},() => {
        const id = choices.querySelector('[aria-pressed=true]').dataset.sample;
        if (!confirm('Заменить текущую кухню образцом «'+tiers[samples[id].tier]+'»? Действие можно отменить.')) return;
        dialog.close();
        selected = null;
        addWall = 'back';
        closeEditor(true);
        setTab('room');
        commit(copy(sampleProject(id)),state,true);
        $('studio').scrollIntoView();
      });
      function preview(id) {
        for (const card of choices.children) card.setAttribute('aria-pressed',String(card.dataset.sample === id));
        for (const photo of photos.children) photo.hidden = photo.dataset.photo !== id;
        spec.textContent = samples[id].spec;
        open.textContent = 'Открыть «'+tiers[samples[id].tier]+'» в конструкторе';
      }
      for (const id of sampleIds[group]) {
        const sample = samples[id];
        const project = sampleProject(id);
        const card = button('',{'data-sample':id},() => preview(id));
        const photo = element('div','',{class:'sample-photo','data-photo':id});
        photo.style.backgroundPosition = `${sample.tier*50}% ${group*100}%`;
        const image = element('img','',{loading:'lazy',alt:`${title} · ${tiers[sample.tier]}`});
        image.onerror = () => image.remove();
        image.src = `images/${sources[sample.tier]}.webp`;
        photo.append(image);
        photos.append(photo);
        card.append(element('b',tiers[sample.tier]),element('strong','от '+money.format(sample.from)),
          element('small',mm.format(project.width)+' мм'));
        choices.append(card);
      }
      preview(sampleIds[group][1]);
      section.append(element('div','Проект кухни '+number,{class:'sample-label'}),photos,element('h3',title),choices,spec,open);
      $('sample-list').append(section);
    }
  }
  function restore(raw) {
    const legacy = raw?.layout === 'island' && raw.legacyIslandTop === true;
    const restored = restoreProject(raw,legacy);
    if (legacy || raw?.layout !== 'island' || !Array.isArray(raw.modules)) return restored;
    if (restored && restored.features.length === (raw.features?.length ?? 2) &&
        restored.modules.length === raw.modules.length &&
        restored.modules.every((m,i) => m.start === raw.modules[i].start)) return restored;
    const previous = restoreProject(raw,true);
    const originalPositions = new Map(raw.modules.map(m => [m?.id,m?.start]));
    const unchanged = (project) => project.modules.filter(m => originalPositions.get(m.id) === m.start).length;
    if (previous && (!restored ||
        previous.features.length > restored.features.length ||
        previous.modules.length > restored.modules.length ||
        unchanged(previous) > unchanged(restored))) {
      return previous;
    }
    return restored;
  }
  function restoreProject(raw,legacyIslandTop) {
    if (!raw || !own(layouts,raw.layout) || !Array.isArray(raw.modules) || raw.modules.length > 48) return null;
    const s = {layout:raw.layout,finish:{},modules:[],features:[]};
    if (own(samples,raw.sample)) s.sample = raw.sample;
    if (legacyIslandTop) s.legacyIslandTop = true;
    for (const [k,[min,max]] of Object.entries(constraints)) {
      if (!Number.isInteger(raw[k]) || raw[k] < min || raw[k] > max) return null;
      s[k] = raw[k];
    }
    if (s.layout === 'island' && !canIsland(s)) return null;
    if (raw.walls !== undefined) {
      if (!raw.walls || !['left','right'].every(k => raw.walls[k] == null ||
        Number.isInteger(raw.walls[k]) && raw.walls[k] >= 900 && raw.walls[k] <= s.depth)) return null;
      s.walls = Object.fromEntries(['left','right'].filter(k => raw.walls[k] != null).map(k => [k,raw.walls[k]]));
    }
    if (Array.isArray(raw.utilities)) {
      const utilities = raw.utilities.slice(0,24).filter(u => validUtility(s,u))
        .map(({type,wall,start,height}) => ({type,wall,start,height}));
      if (utilities.length) s.utilities = utilities;
    }
    for (const [k,options] of Object.entries({...finishes,color:colors})) {
      const value = raw.finish?.[k];
      s.finish[k] = own(options,value) ? value : k === 'upper-facade' ? 'same' : initial.finish[k];
    }
    if (Array.isArray(raw.notes)) {
      const notes = raw.notes.filter(n => typeof n === 'string' && n.trim()).slice(0,20).map(n => n.replace(/\s+/g,' ').trim().slice(0,300));
      if (notes.length) s.notes = notes;
    }
    const ids = new Set(), furniture = [], free = [];
    for (const m of raw.modules) {
      if (!m || !Number.isSafeInteger(m.id) || m.id < 1 || m.id > 1000000 || ids.has(m.id) ||
          typeof m.type !== 'string' || typeof m.row !== 'string' ||
          !own(catalog,m.type) || (!m.pose && !own(rows(s),m.row)) || !validSize(s,m)) return null;
      ids.add(m.id);
      const item = {id:m.id,type:m.type,row:m.row,start:m.start,width:m.width};
      if (hasCounter(m) && typeof m.prop === 'string' && own(props,m.prop)) item.prop = m.prop;
      const front = Object.fromEntries(Object.entries(cabinetFinishes).filter(([k,list]) => own(list,m.front?.[k]))
        .map(([k]) => [k,m.front[k]]));
      if (Object.keys(front).length && supportsCustomFront(m,s.finish)) item.front = front;
      if (own(shelfDefaults,m.type)) {
        if (Number.isInteger(m.shelves) && m.shelves >= 0 && m.shelves <= 9) item.shelves = m.shelves;
        if (m.divider === true) item.divider = true;
      }
      if (m.locked === true) item.locked = true;
      if (m.angle != null) Object.assign(item,{angle:m.angle,length:m.length});
      if (m.turn != null) item.turn = m.turn;
      if (moduleHeight(m) !== standardHeight(m)) item.height = m.height;
      if (moduleDepth(m) !== standardDepth(m)) item.depth = m.depth;
      if (m.pose) free.push({...item,pose:{x:m.pose.x,z:m.pose.z,angle:m.pose.angle}});
      else if (m.row === 'furniture' && category(m) === 'furniture' && Number.isFinite(m.start)) furniture.push(item);
      else {
        if (!Number.isInteger(m.start) || !gaps(s,m).some(([a,b]) => m.start >= a && m.start <= b)) return null;
        s.modules.push(item);
      }
    }
    const defaults = automaticFeatures(s);
    const legacy = legacyFeatures(s);
    const legacyProject = raw.features === undefined;
    const savedFeatures = legacyProject ? legacy : raw.features;
    if (Array.isArray(savedFeatures)) {
      const savedItems = savedFeatures.slice(0,12);
      for (const [index,saved] of savedItems.entries()) {
        const candidates = legacyProject && saved.type === 'window' ? [saved,{...defaults[0],automatic:false}] : [saved];
        let f;
        for (const candidate of candidates) {
          const next = {...s,features:[...s.features,candidate]};
          if (!validFeatures(next)) continue;
          const blocked = (project) => s.modules.filter(m =>
            !gaps(project,m,{keepLegacy:true,allowOldTap:true}).some(([a,b]) => m.start >= a && m.start <= b));
          const conflicts = blocked(next);
          if (!conflicts.length) {f = candidate; break;}
          if (candidate.type === 'window' && candidate.sill < worktopHeight &&
              conflicts.every(m => category(m) === 'lower')) {
            const raised = {...candidate,sill:worktopHeight,automatic:false};
            next.features[next.features.length-1] = raised;
            const fitsRemaining = savedItems.slice(index+1).every(other =>
              !validFeatures({...s,features:[candidate,other]}) || validFeatures({...s,features:[raised,other]}));
            if (fitsRemaining && validFeatures(next) && !blocked(next).length) {f = raised; break;}
            const legacyWindow = {...candidate,legacyLow:true,automatic:false};
            next.features[next.features.length-1] = legacyWindow;
            if (!blocked(next).length) {f = legacyWindow; break;}
          }
        }
        if (!f) continue;
        const {type,wall,start,width,height,sill,depth} = f;
        const matches = (item) => ['type','wall','start','width','height','sill','depth'].every(k => f[k] === item[k]);
        const matchesDefault = defaults.some(matches);
        const automatic = f.automatic === true ? matchesDefault || !legacy.some(matches) :
          f.automatic === undefined && matchesDefault;
        s.features.push({type,wall,start,width,height,sill,depth,...(automatic || f.automatic !== undefined ? {automatic} : {}),
          ...(f.legacyLow === true ? {legacyLow:true} : {})});
      }
    }
    for (const item of furniture) {
      const start = Number.isInteger(item.start) && gaps(s,item).some(([a,b]) => item.start >= a && item.start <= b)
        ? item.start : locate(s,item,item.start);
      if (start !== null) s.modules.push({...item,start});
    }
    for (const item of free) {
      if (freeBlocker(s,item,true)) return null;
      s.modules.push(item);
    }
    const restored = new Map(s.modules.map(m => [m.id,m]));
    s.modules = raw.modules.flatMap(m => restored.has(m.id) ? [restored.get(m.id)] : []);
    return s;
  }
  function shareCode(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  function importNote(text) {
    // Short ASCII escapes may be literal; unencoded notes could never exceed 300 characters.
    if (typeof text !== 'string' || (text.length <= 300 && !/%[C-F][0-9A-F]%[89AB][0-9A-F]/.test(text))) return text;
    try {
      const decoded = decodeURIComponent(text);
      return encodeURIComponent(decoded) === text ? decoded : text;
    } catch (_) {return text;}
  }
  function decodeProject(code) {
    const binary = atob(code.replace(/-/g,'+').replace(/_/g,'/'));
    const value = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary,c => c.charCodeAt(0))));
    if (!Array.isArray(value)) return restore(value);
    const [layout,width,depth,height,finish,modules,walls,room,legacyIslandTop,sample,fronts,utilities,locked,turns,quarters,notes] = value;
    const parts = typeof modules === 'string' ? (modules ? modules.split(';').map(part => {
      const [id,type,row,start,width,...sizes] = part.split(',');
      return [parseInt(id,36),type,row,parseInt(start,36),parseInt(width,36),...sizes.map(n => parseInt(n,36))];
    }) : []) : modules;
    const poses = value[18];
    if (poses != null && (!poses || Array.isArray(poses) || typeof poses !== 'object' ||
      !Object.entries(poses).every(([id,pose]) => Array.isArray(pose) && pose.length === 3 &&
        parts.some(([key,,row]) => String(key) === id && row === 'free')))) return null;
    return restore({layout,width,depth,height,finish,legacyIslandTop,sample,utilities,
      notes:Array.isArray(notes) && !value[16]?.utf8 ? notes.map(importNote) : notes,
      walls:walls ?? undefined,features:Array.isArray(room) ? room.map(f => {
      if (!Array.isArray(f)) return null;
      const [type,wall,start,width,height,sill,depth,automatic,legacyLow] = f;
      return {type,wall,start,width,height,sill,depth,automatic,legacyLow};
    }) : room ?? undefined,modules:parts.map(([id,type,row,start,width,height,depth,shelves,divider]) =>
      ({id,type,row,start,width,height,depth,shelves,prop:value[17]?.[id],divider:divider === 1,front:fronts?.[id],locked:Array.isArray(locked) && locked.includes(id),
       pose:poses?.[id] && {x:poses[id][0],z:poses[id][1],angle:poses[id][2]},
       angle:turns?.[id]?.[0] ?? undefined,length:turns?.[id]?.[1] ?? undefined,turn:quarters?.[id] ?? undefined}))});
  }
  const projectCodeLimit = 10000;
  const recentKey = key+'-recent';
  let lastSaved;
  let pendingImport = false;
  function openLink() {
    const url = new URL(location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const code = fragment.get('project') || url.searchParams.get('project');
    if (!code) {
      if (pendingImport) save();
      return false;
    }
    const previous = state;
    try {
      const imported = code.length < projectCodeLimit && decodeProject(code);
      if (imported) {
        if (previous) {
          $('samples').close();
          $('opening-check').close();
          closeEditor(true);
          selected = drag = null;
        }
        state = imported;
        render();
        if (previous) {
          remember(previous,true);
          $('undo').disabled = false;
          $('redo').disabled = true;
          $('studio').scrollIntoView();
        }
        pendingImport = true;
        save(true);
        return true;
      }
    } catch (_) {
      state = previous;
      if (previous) render();
    }
    if (pendingImport) save();
    else {
      $('project-status').textContent = 'Не удалось открыть проект по этой ссылке. '+(previous ?
        'Текущий проект не изменён.' : 'Показан сохранённый проект или пример.');
      try { clearProjectLink(); } catch (_) {}
    }
    return false;
  }
  function clearProjectLink() {
    const url = new URL(location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    if (fragment.has('project')) {
      fragment.delete('project');
      url.hash = fragment.toString();
    }
    url.searchParams.delete('project');
    history.replaceState(history.state,'',url);
  }
  function demoProject() {
    const project = copy(initial);
    project.finish = tierFinish(1,project);
    return project;
  }
  function loadDraft() {
    try {
      lastSaved = localStorage.getItem(key);
      return restore(JSON.parse(lastSaved)) || demoProject();
    }
    catch (_) { return demoProject(); }
  }
  function recentProjects() {
    const projects = [];
    try {
      const list = JSON.parse(localStorage.getItem(recentKey));
      if (Array.isArray(list)) for (const entry of list.slice(0,5)) {
        try {
          const {code,time} = entry;
          if (typeof code !== 'string' || code.length >= projectCodeLimit || !Number.isFinite(time)) continue;
          const project = decodeProject(code);
          if (project) projects.push({code,time,project});
        } catch (_) {}
      }
    } catch (_) {}
    return projects;
  }
  function renderRecent() {
    const list = $('recent-list');
    const currentCode = projectCode();
    list.replaceChildren();
    for (const {code,time,project} of recentProjects()) {
      if (code === currentCode) continue;
      const tier = project.sample ? tiers[samples[project.sample].tier]+' · ' : '';
      const title = `${tier}${layouts[project.layout]} · ${project.width} × ${project.depth} мм · модулей: ${project.modules.length}`;
      const item = button(title,{},() => {
        selected = null;
        closeEditor(true);
        if (!commit(copy(project),state,true,{restoreDraft:true})) return;
        $('studio').scrollIntoView();
        $('undo').focus({preventScroll:true});
        if (!pendingImport) $('project-status').textContent = 'Открыт предыдущий проект. Изменение можно отменить.';
      });
      item.append(element('small',new Date(time).toLocaleString('ru-RU')));
      list.append(item);
    }
    $('recent').hidden = !list.childElementCount;
  }
  function archiveDraft(raw) {
    let previous;
    try { previous = restore(JSON.parse(raw)); } catch (_) {}
    if (!previous) return;
    const code = projectCode(previous);
    const next = projectCode();
    if (code === next) return;
    const list = recentProjects().filter(item => item.code !== code && item.code !== next)
      .map(({code,time}) => ({code,time}));
    list.unshift({code,time:Date.now()});
    const original = localStorage.getItem(recentKey);
    const updated = JSON.stringify(list.slice(0,5));
    localStorage.setItem(recentKey,updated);
    return () => {
      if (localStorage.getItem(recentKey) !== updated) return;
      if (original === null) localStorage.removeItem(recentKey);
      else localStorage.setItem(recentKey,original);
    };
  }
  let state;
  let selected = null;
  let addWall = 'back';
  let drag = null;
  let placement = null;
  let placementPreview = null;
  let placementChosen = false;
  let measuring = null;
  const catalogWidths = new Map();
  let mode = '2d';
  let saveBlob;
  const display = {hide:{},contour:'',numbers:false,conflicts:false,dims:'main',shadows:true,review:false};
  let view;
  let sceneUpdate = 0;
  let lastFocus;
  const undo = [];
  const redo = [];
  const current = () => state.modules.find((m) => m.id === selected);
  function dragPosition(m, from, delta, snap = true) {
    const ranges = gaps(state,m);
    const containsStart = ([a,b]) => from >= a && from <= b;
    const range = ranges.find(containsStart);
    const desired = from+delta;
    const position = bounds => snap ? snapInGap(rows(state)[m.row],bounds,desired) : clamp(desired,...bounds);
    if (range) return position(range);
    // Allow escape from a saved conflict, never through another cabinet.
    const available = gaps(state,m,{keepLegacy:true,allowOldTap:true}).find(containsStart);
    if (!available) return from;
    const clear = ranges.filter(([a,b]) => a >= available[0] && b <= available[1]);
    const exit = delta > 0 ? clear.find(([a]) => a > from) : clear.reverse().find(([,b]) => b < from);
    if (!exit || (delta > 0 ? desired < exit[0] : desired > exit[1])) return from;
    return position(exit);
  }
  function swapPositions(project,m,desired) {
    if (m.type === 'cornerUpper') return null;
    const center = desired+m.width/2;
    const other = project.modules.find(n => n.id !== m.id && n.row === m.row && category(n) === category(m) &&
      n.type !== 'cornerUpper' && !n.locked && center >= n.start && center < n.start+n.width);
    if (!other) return null;
    const near = other.start < m.start;
    if (near ? center > other.start+other.width/2 : center < other.start+other.width/2) return null;
    return exchangePositions(project,m,other);
  }
  // Dragging clearly closer to another row moves the cabinet there.
  function rowTransfer(project,m,x,z) {
    const kind = category(m);
    if (kind === 'furniture' || m.type === 'cornerUpper') return null;
    const near = Object.entries(rows(project)).filter(([key]) => key !== 'furniture' && (key !== 'island' || kind === 'lower')).map(([key,row]) => {
      const side = row.axis === 'z';
      const along = side ? z-row.z : x-row.x, cross = side ? x-row.x : z-row.z;
      const d = moduleDepth(m)*(key === 'right' ? -1 : 1);
      return {row:key,along,distance:Math.hypot(along-clamp(along,row.start,row.end),cross-clamp(cross,Math.min(0,d),Math.max(0,d)))};
    }).sort((a,b) => a.distance-b.distance);
    const own = near.find(n => n.row === m.row), target = near[0];
    if (!own || target === own || own.distance-target.distance < 150) return null;
    const moved = {...m,row:target.row};
    if (!validSize(project,moved)) return null;
    const start = locate(project,moved,target.along-m.width/2);
    return start === null ? null : {...project,modules:project.modules.map(n => n === m ? {...moved,start} : n)};
  }
  function nearbyRow(project,m,x,z) {
    return Object.entries(rows(project)).flatMap(([row,r]) => {
      const kind = category(m);
      if ((row === 'furniture') !== (kind === 'furniture') || (row === 'island' && kind !== 'lower') ||
          (m.type === 'cornerUpper' && row !== 'back')) return [];
      const along = r.axis === 'x' ? x-r.x : z-r.z, cross = r.axis === 'x' ? z-r.z : x-r.x;
      const depth = moduleDepth(m)*(row === 'right' ? -1 : 1);
      const distance = Math.hypot(along-clamp(along,r.start,r.end),cross-clamp(cross,Math.min(0,depth),Math.max(0,depth)));
      return distance <= snapDistance ? [{row,along,distance}] : [];
    }).sort((a,b) => a.distance-b.distance || Number(b.row === addWall)-Number(a.row === addWall))[0];
  }
  function snapFree(project,m) {
    const a = oriented(project,m), [hx,hz] = extent(a);
    const candidates = [];
    const add = (x,z) => {
      const distance = Math.hypot(x-a.x,z-a.z);
      if (distance <= snapDistance) candidates.push({x,z,distance});
    };
    const dx = Math.ceil(hx-.001), dz = Math.ceil(hz-.001);
    if (a.z <= sideLength(project,'left')) add(dx,a.z);
    if (a.z <= sideLength(project,'right')) add(project.width-dx,a.z);
    add(a.x,dz);
    add(a.x,project.depth-dz);
    for (const n of project.modules) {
      if (n.id === m.id || category(n) !== category(m) || moduleHeight(n) !== moduleHeight(m) ||
          degrees(moduleAngle(n)-m.pose.angle)%180 !== 0) continue;
      const b = oriented(project,n);
      for (const sign of [-1,1]) {
        const dx = a.u[0]*(a.w+b.w)/2*sign, dz = a.u[1]*(a.w+b.w)/2*sign;
        const x = b.x+dx,z = b.z+dz;
        // Keep integer millimetres without rounding a touching edge into its neighbour.
        add(dx < 0 ? Math.floor(x+.001) : Math.ceil(x-.001),dz < 0 ? Math.floor(z+.001) : Math.ceil(z-.001));
      }
    }
    for (const hit of candidates.sort((a,b) => a.distance-b.distance)) {
      const candidate = freeModule(m,hit.x,hit.z);
      if (!freeBlocker(project,candidate)) return {candidate,snap:true};
    }
    return {candidate:m,snap:false};
  }
  function resolveMove(project,m,x,z,delta,pointer) {
    const near = nearbyRow(project,m,x,z);
    if (!m.pose && near) {
      const transfer = pointer && nearbyRow(project,m,pointer.x,pointer.z) && rowTransfer(project,m,pointer.x,pointer.z);
      const swapped = transfer || swapPositions(project,m,m.start+delta);
      if (swapped) {
        const block = swapped.modules.filter(n => n.pose).map(n => freeBlocker(swapped,n)).find(Boolean);
        const candidate = swapped.modules.find(n => n.id === m.id);
        return block ? {candidate,block} : {candidate,next:swapped};
      }
      if (near.row === m.row) {
        const n = {...m,start:dragPosition(m,m.start,delta)};
        if (!project.modules.some(other => other.pose && intersects(oriented(project,other),oriented(project,n))))
          return {next:{...project,modules:project.modules.map(other => other.id === m.id ? n : other)},offset:n.start-m.start};
      }
    }
    const snapped = snapFree(project,freeModule(m,x,z));
    let {candidate} = snapped;
    const {snap} = snapped;
    const block = freeBlocker(project,candidate);
    if (!block && m.pose && category(m) !== 'furniture') {
      const a = oriented(project,candidate);
      for (const [row,r] of Object.entries(rows(project))) {
        if (!['back','left','right'].includes(row) || rowAngle(row) !== a.angle) continue;
        const side = r.axis === 'z', cross = side ? a.x-r.x : a.z-r.z;
        if (Math.abs(cross-(row === 'right' ? -1 : 1)*a.d/2) > .501) continue;
        const start = Math.round((side ? a.z-r.z : a.x-r.x)-a.w/2);
        const {pose,...part} = candidate, attached = {...part,row,start};
        if (validSize(project,attached) && gaps(project,attached).some(([lo,hi]) => lo <= start && start <= hi)) {
          const next = {...project,modules:project.modules.map(other => other.id === m.id ? attached : other)};
          if (next.modules.some(other => other.pose && freeBlocker(next,other,true))) continue;
          candidate = attached;
          break;
        }
      }
    }
    return {candidate,snap,block,next:block ? null : {...project,modules:project.modules.map(other => other.id === m.id ? candidate : other)}};
  }
  function exchangePositions(project,m,other) {
    const near = other.start < m.start;
    const alignments = (module,target,leftFirst) => {
      const left = target.start, right = left+target.width-module.width;
      return leftFirst ? [left,right] : [right,left];
    };
    const fits = (next,n) => gaps(next,n).some(([a,b]) => n.start >= a && n.start <= b);
    for (const first of alignments(m,other,near)) {
      for (const second of alignments(other,m,!near)) {
        const a = {...m,start:first}, b = {...other,start:second};
        const next = {...project,modules:project.modules.map(n => n.id === a.id ? a : n.id === b.id ? b : n)};
        if (fits(next,a) && fits(next,b)) return next;
      }
    }
    return null;
  }
  function warnUnsaved(event) {
    event.preventDefault();
    event.returnValue = true;
  }
  function save(checkpoint = false) {
    try {
      const stored = localStorage.getItem(key);
      const protectDraft = checkpoint || pendingImport || stored !== lastSaved;
      const data = JSON.stringify({...state,features:features(state)});
      const rollback = stored && protectDraft ? archiveDraft(stored) : null;
      try {
        localStorage.setItem(key,data);
      } catch (error) {
        rollback?.();
        throw error;
      }
      lastSaved = data;
      if (protectDraft) renderRecent();
      if (pendingImport) {
        clearProjectLink();
        pendingImport = false;
        $('project-status').textContent = 'Проект сохранён в этом браузере.'+
          ($('recent').hidden ? '' : ' Предыдущие проекты доступны в расчёте.');
      }
      window.removeEventListener('beforeunload',warnUnsaved);
      return true;
    } catch (_) {
      pendingImport = true;
      try {
        const url = new URL(location.href);
        url.searchParams.delete('project');
        const code = projectCode();
        if (code.length >= projectCodeLimit) throw new Error('Project too large');
        url.hash = 'project='+code;
        if (url.href !== location.href) history.replaceState(history.state,'',url);
        window.removeEventListener('beforeunload',warnUnsaved);
        $('project-status').textContent = 'Автосохранение недоступно. Проект остался в адресной строке. Скопируйте ссылку до закрытия вкладки.';
      } catch (_) {
        window.addEventListener('beforeunload',warnUnsaved);
        $('project-status').textContent = 'Не удалось сохранить проект. Скопируйте ссылку до перезагрузки или закрытия вкладки.';
      }
      return false;
    }
  }
  let noticeTimer;
  function notify(message) {
    clearTimeout(noticeTimer);
    $('notice').textContent = message;
    $('notice').hidden = !message;
    noticeTimer = setTimeout(() => { $('notice').hidden = true; },3500);
  }
  function announce(message) {
    $('editor-message').textContent = message;
    notify(message);
  }
  let moveHintId, moveHintTimer;
  function hideMoveHint() {
    moveHintId = null;
    $('move-hint').hidden = true;
  }
  function positionMoveHint(x,y) {
    if (moveHintId == null) return;
    const hint = $('move-hint'), viewport = $('viewport');
    const w = viewport.clientWidth, h = viewport.clientHeight;
    hint.hidden = x == null || x < 0 || x > w || y < 0 || y > h || !w || !h;
    if (hint.hidden) return;
    hint.style.left = clamp(x-hint.offsetWidth/2,8,w-hint.offsetWidth-8)+'px';
    hint.style.top = clamp(y-hint.offsetHeight-11 < 4 ? y+9 : y-hint.offsetHeight-11,4,h-hint.offsetHeight-4)+'px';
  }
  function positionPlanMoveHint() {
    if (moveHintId == null || mode !== '2d') return;
    const m = state.modules.find(n => n.id === moveHintId);
    const matrix = $('plan').getScreenCTM();
    if (!m || !matrix) return;
    const {x,z} = oriented(state,m);
    const p = new DOMPoint(x,z).matrixTransform(matrix), bounds = $('viewport').getBoundingClientRect();
    positionMoveHint(p.x-bounds.left,p.y-bounds.top);
  }
  function showMoveHint(id) {
    clearTimeout(moveHintTimer);
    moveHintId = id;
    $('move-hint').textContent = 'Перетащите модуль в любое место комнаты';
    positionPlanMoveHint();
    if (mode === '3d') view?.refresh();
    moveHintTimer = setTimeout(hideMoveHint,4500);
  }
  function remember(before,checkpoint) {
    undo.push({project:copy(before),checkpoint});
    redo.length = 0;
    if (undo.length > 50) undo.shift();
  }
  function commit(next, before = state, checkpoint = false, {restoreDraft = false} = {}) {
    if (JSON.stringify(next) === JSON.stringify(before)) return false;
    const reason = next.modules.filter(m => m.pose)
      .map(m => freeBlocker(next,m,restoreDraft || unchangedFreeTap(before,next,m))).find(Boolean);
    if (reason) {
      state = before;
      render();
      announce(reason);
      return false;
    }
    remember(before,checkpoint);
    state = next;
    announce('');
    render();
    save(checkpoint);
    return true;
  }
  function reflow(next, packBack = false, compact = false, failures = []) {
    const list = next.modules;
    const pairedHoods = new Map();
    for (const hood of list.filter(m => m.type === 'hood' && !m.pose)) {
      const hob = list.find(m => !m.pose && ['oven','hob'].includes(m.type) && m.row === hood.row &&
        2*m.start+m.width === 2*hood.start+hood.width);
      if (hob) pairedHoods.set(hob.id,hood);
    }
    next.modules = [];
    const paired = new Set(pairedHoods.values());
    const ordered = [...list.filter(m => category(m) !== 'upper'),
      ...list.filter(m => category(m) === 'upper' && !paired.has(m))];
    for (const m of ordered) {
      const hood = pairedHoods.get(m.id);
      if (m.pose) {
        const a = oriented(next,m), [x,z] = extent(a);
        const minX = Math.ceil(x-.001), minZ = Math.ceil(z-.001);
        if (minX*2 > next.width || minZ*2 > next.depth) {
          failures.push([m,'габариты больше комнаты']);
          continue;
        }
        next.modules.push({...m,pose:{...m.pose,x:clamp(m.pose.x,minX,next.width-minX),z:clamp(m.pose.z,minZ,next.depth-minZ)}});
        continue;
      }
      const candidates = [m.row,...Object.keys(rows(next)).filter((row) => row !== m.row)];
      for (const row of candidates) {
        const shifted = {...m,row};
        const desired = (compact && row !== 'island') || (packBack && row === 'back' && category(m) !== 'upper') ? 0 : m.start;
        const pos = locate(next,shifted,desired,hood);
        if (pos === null) continue;
        next.modules.push({...shifted,start:pos});
        if (hood) next.modules.push({...hood,row,start:pos+(m.width-hood.width)/2});
        break;
      }
      if (!next.modules.some(n => n.id === m.id)) failures.push([m,'нет места в рядах']);
    }
    for (const m of next.modules.filter(m => m.pose)) {
      const reason = freeBlocker(next,m,unchangedFreeTap(state,next,m)) || (!validSize(next,m) && 'габариты не подходят');
      if (reason) failures.push([m,reason]);
    }
    if (list.length !== next.modules.length || failures.length) {
      next.modules = list;
      if (compact) return false;
      failures.length = 0;
      return reflow(next,packBack,true,failures);
    }
    const byId = new Map(next.modules.map(m => [m.id,m]));
    next.modules = list.map(m => byId.get(m.id));
    return true;
  }
  function seedIsland(next) {
    const draft = {...next,modules:next.modules.map(m => ({...m}))};
    const row = rows(draft).island;
    const sink = draft.modules.find(m => m.type === 'sink' && !m.pose);
    const bases = draft.modules.filter(m => m.type === 'base' && !m.pose && !m.height && !m.depth)
      .sort((a,b) => Number(a.row === 'back')-Number(b.row === 'back'));
    const run = sink ? [bases[0],sink].filter(Boolean) : bases.slice(0,2);
    if (!run.length) return next;
    const fit = () => {
      const free = row.end-run.reduce((sum,m) => sum+m.width,0);
      const starts = Array.from({length:Math.max(0,Math.floor(free/50)+1)},(_,i) => i*50);
      starts.sort((a,b) => Math.abs(a-free/2)-Math.abs(b-free/2));
      return starts.some(start => {
        let position = start;
        for (const m of run) {
          m.row = 'island';
          m.start = position;
          position += m.width;
        }
        return run.every(m => gaps(draft,m).some(([a,b]) => m.start >= a && m.start <= b));
      });
    };
    const extra = bases.find(m => !run.includes(m) && row.end >= run.reduce((sum,part) => sum+part.width,m.width));
    if (sink && extra) {
      const original = {...extra};
      run.push(extra);
      if (fit()) return draft;
      run.pop();
      Object.assign(extra,original);
    }
    if (fit()) return draft;
    return next;
  }
  function changeRoom(changes) {
    const next = {...copy(state),...changes};
    const openingChanges = [];
    const failures = [];
    function applyRoom(project) {
      const resized = Object.keys(constraints).some(k => project[k] !== state[k]) ||
        ['left','right'].some(wall => sideLength(project,wall) !== sideLength(state,wall));
      const previous = new Map(state.modules.map(m => [m.id,m]));
      const moved = (resized || project.layout !== state.layout) && project.modules.filter(m => {
        const old = previous.get(m.id);
        if (!old) return false;
        const a = box(state,old,moduleDepth(old)), b = box(project,m,moduleDepth(m));
        return old.row !== m.row || a.x !== b.x || a.z !== b.z;
      }).length;
      if (!commit(project)) return;
      const feedback = [...openingChanges];
      if (moved) feedback.push('После изменения комнаты перемещено модулей: '+moved+'.');
      if (feedback.length) announce(feedback.join(' ')+' Проверьте изменения или отмените их.');
    }
    if (next.layout !== 'island') delete next.legacyIslandTop;
    if (next.walls) for (const k of ['left','right']) if (next.walls[k] > next.depth) next.walls[k] = next.depth;
    if (!changes.features) {
      next.features = features(state).map(f => {
        if (!f.automatic) return f;
        const length = wallLength(next,f.wall), width = Math.min(f.width,length);
        const height = Math.min(f.height,next.height-f.sill), start = Math.min(f.start,length-width);
        const edits = [];
        if (start !== f.start) edits.push('положение '+f.start+' → '+start+' мм');
        if (width !== f.width || height !== f.height) edits.push('размер '+f.width+' × '+f.height+' → '+width+' × '+height+' мм');
        if (edits.length) openingChanges.push(featureNames[f.type]+': '+edits.join(', ')+'.');
        return {...f,start,width,height};
      });
    }
    if (next.layout === 'island' && !canIsland(next)) {
      renderEditor();
      announce('Для острова нужно помещение не меньше 2400 × 2700 мм.');
    } else if (next.utilities?.some(u => !validUtility(next,u))) {
      renderEditor();
      announce('Точка коммуникаций выходит за пределы стены. Измените её положение в разделе «Коммуникации».');
    } else if (!validFeatures(next)) {
      renderEditor();
      announce('Проёмы или препятствия выходят за пределы стены либо перекрываются. Проверьте их положение и размеры в разделе «Стены, проёмы и препятствия».');
    } else {
      const arranged = changes.layout === 'island' && state.layout !== 'island' ? seedIsland(next) : next;
      if (arranged !== next) {
        const ordered = arranged.modules.filter(m => m.row !== 'island' && category(m) !== 'upper')
          .sort((a,b) => Number(a.row === 'back')-Number(b.row === 'back') || a.start-b.start);
        const order = [...ordered,...arranged.modules.filter(m => !ordered.includes(m))];
        const packed = {...arranged,modules:order};
        if (reflow(packed,true)) {
          const byId = new Map(packed.modules.map(m => [m.id,m]));
          packed.modules = arranged.modules.map(m => byId.get(m.id));
          applyRoom(packed);
          return;
        }
      }
      if (reflow(arranged,false,false,failures)) {applyRoom(arranged);return;}
      if (arranged !== next) {
        failures.length = 0;
        if (reflow(next,false,false,failures)) {applyRoom(next);return;}
      }
      renderEditor();
      const blocked = failures.slice(0,3).map(([m,reason]) => '«'+moduleName(m,next.finish)+'» — '+reason);
      if (failures.length > 3) blocked.push('ещё модулей: '+(failures.length-3));
      announce('Модули не помещаются: '+blocked.join('; ')+'. Увеличьте комнату либо переместите или удалите указанные модули.');
    }
  }
  function add(type, source, point, requestedWidth) {
    const next = copy(state);
    if (next.modules.length >= 48) return announce('В проект можно добавить до 48 модулей.');
    const id = Math.max(0,...next.modules.map((m) => m.id)) + 1;
    const [,,widths,standard] = catalog[type];
    const row = source?.row ?? point?.row ?? (category({type}) === 'furniture' ? 'furniture' : addWall);
    if (source?.pose) {
      const a = oriented(state,source);
      for (const sign of [1,-1]) {
        const x = a.x+a.u[0]*(a.w+20)*sign, z = a.z+a.u[1]*(a.w+20)*sign;
        const duplicate = freeModule({...source,id},x,z);
        if (!freeBlocker(next,duplicate)) return addFree(duplicate);
      }
      return announce('Нет места для копии рядом с модулем.');
    }
    const choices = source || point || row === 'furniture' ? [row] :
      [row,...Object.keys(rows(next)).filter(r => r !== row && r !== 'furniture')];
    const sizes = source ? [source.width] : requestedWidth ? [requestedWidth] :
      [standard,...widths.filter(w => w !== standard)];
    for (const target of choices) {
      for (const width of sizes) {
        const module = {...(source || newDepth(next.finish,type,target)),id,type,row:target,start:0,width};
        const desired = point ? point.along-width/2 : source ? source.start+source.width : rows(next)[target].start;
        const pos = locate(next,module,desired);
        if (pos === null) continue;
        module.start = pos;
        next.modules.push(module);
        selected = id;
        if (!commit(next)) return false;
        announce('Добавлено: '+moduleName(module,state.finish)+'. Ширина: '+shownWidth(module)+' мм.');
        showMoveHint(id);
        return true;
      }
    }
    const width = source?.width ?? requestedWidth ?? Math.min(...widths);
    announce(rowNames[row]+': '+placementBlocker({id,type,row,width,start:0},next)+' Укажите другое место или освободите ряд.');
    return false;
  }
  function addFree(m) {
    const block = freeBlocker(state,m);
    if (block || state.modules.length >= 48) return announce(block || 'В проект можно добавить до 48 модулей.');
    selected = m.id;
    if (!commit({...state,modules:[...state.modules,m]})) return false;
    announce(mountingWarning(state,m) || 'Добавлено: '+moduleName(m,state.finish)+'.');
    showMoveHint(m.id);
    return true;
  }
  function setPlacement(type = null, dragging = false) {
    placement = type;
    placementPreview = null;
    placementChosen = false;
    drawPlacementPreview($('plan'));
    $('placement').hidden = !type || dragging;
    $('confirm-placement').hidden = true;
    $('viewport').classList.toggle('placing',!!type);
    if (type) {
      stopMeasurement();
      stopWall();
      $('placement-name').textContent = moduleName({type},state.finish)+': нажмите на место установки';
      closeEditor(true);
    }
  }
  function placeAt(x,z,action = 'hover') {
    if (!placement || (placementChosen && action === 'hover')) return false;
    const drop = action === 'drop';
    placementChosen = action === 'choose';
    const type = placement;
    const point = nearbyRow(state,{type},x,z);
    if (drop && point) {
      if (add(type,null,point,catalogWidths.get(type))) setPlacement();
      return true;
    }
    const [,,widths,standard] = catalog[type];
    const requested = catalogWidths.get(type);
    const sizes = requested ? [requested] : [standard,...widths.filter(w => w !== standard)];
    const id = Math.max(0,...state.modules.map(m => m.id))+1;
    placementPreview = null;
    if (!point) {
      let reason;
      for (const width of sizes) {
        const {candidate,snap} = snapFree(state,freeModule({id,type,width,...newDepth(state.finish,type,'free')},x,z,0));
        reason = freeBlocker(state,candidate);
        placementPreview = {...candidate,blocked:!!reason};
        if (!reason) {
          if (drop && addFree(candidate)) setPlacement();
          else $('placement-name').textContent = (snap ? 'Привязка · ' : '')+positionText(candidate)+
            (mountingWarning(state,candidate) ? ' · '+mountingWarning(state,candidate) : '');
          break;
        }
      }
      if (reason) {
        $('placement-name').textContent = reason;
        if (drop) announce(reason);
      }
      $('confirm-placement').hidden = !placementChosen || !!reason || state.modules.length >= 48;
      drawPlacementPreview($('plan'));
      return true;
    }
    for (const width of sizes) {
      const module = {...newDepth(state.finish,type,point.row),id,type,row:point.row,start:0,width};
      const start = locate(state,module,point.along-width/2);
      if (start !== null && state.modules.length < 48) {
        placementPreview = {...module,start};
        break;
      }
    }
    $('confirm-placement').hidden = !placementChosen || !placementPreview;
    $('placement-name').textContent = placementPreview ?
      `${rowNames[point.row]} · ${placementPreview.width} мм · от начала ряда ${placementPreview.start-rows(state)[point.row].start} мм` :
      state.modules.length >= 48 ? 'В проекте уже 48 модулей.' :
      rowNames[point.row]+': '+placementBlocker({id,type,row:point.row,start:0,width:sizes.at(-1)});
    drawPlacementPreview($('plan'));
    return true;
  }
  function placementBlocker(module, project = state) {
    const row = rows(project)[module.row];
    if (!row || row.end-row.start < module.width) return 'ряд слишком короткий.';
    const items = features(project);
    const feature = items.find(f => gaps({...project,features:items.filter(item => item !== f)},module).length);
    if (feature) return 'мешает «'+featureNames[feature.type]+'».';
    const cabinet = project.modules.find(m => m.id !== module.id &&
      gaps({...project,modules:project.modules.filter(item => item !== m)},module).length);
    if (cabinet) return 'мешает «'+moduleName(cabinet,project.finish)+'».';
    return 'нет подходящего свободного места.';
  }
  function drawPlacementPreview(svg, module = placementPreview, blocked = module?.blocked) {
    svg.querySelector('[data-placement-preview]')?.remove();
    const a = module && oriented(state,module);
    const angle = module && moduleAngle(module);
    view?.setPlacementPreview?.(a && {x:a.x-a.w/2,z:a.z-a.d/2,w:a.w,d:a.d,bottom:a.bottom,height:a.top-a.bottom,angle,blocked});
    if (!a) return;
    svg.append(shape('rect',{'data-placement-preview':'',x:a.x-a.w/2,y:a.z-a.d/2,width:a.w,height:a.d,
      transform:`rotate(${-angle} ${a.x} ${a.z})`,fill:blocked ? '#d27863' : '#80ad92','fill-opacity':.45,
      stroke:blocked ? '#a5250b' : '#326747','stroke-width':24,'stroke-dasharray':'48 24','pointer-events':'none'}));
  }
  function stepWidth(step) {
    const m = current();
    if (!m) return;
    const widths = catalog[m.type][2];
    const now = shownWidth(m);
    const width = step < 0 ? widths.filter(n => n < now).at(-1) : widths.find(n => n > now);
    if (width) edit(m.type === 'table' && !m.pose ? turnedTo(width,tableAngle(m)) : sideways(m) ? {depth:width} : {width});
  }
  function swap(type) {
    const m = current();
    if (!m || !own(catalog,type) || type === m.type) return;
    const replacement = {...real(m),type,shelves:undefined,divider:undefined,angle:undefined,length:undefined,turn:undefined};
    const widths = [...new Set([m.width,...catalog[type][2]])].sort((a,b) => Math.abs(a-m.width)-Math.abs(b-m.width));
    const choices = widths.flatMap(width => {
      const n = {...replacement,width};
      const limits = sizeLimits(state,n);
      for (const key of ['height','depth']) {
        if (n[key] < limits[key][0] || n[key] > limits[key][1]) n[key] = undefined;
      }
      if (!validSize(state,n)) return [];
      const position = n.pose ? (freeBlocker(state,n) ? null : n.start) : locate(state,n,m.start);
      return position === null ? [] : [{n,position}];
    });
    const choice = choices.find(({position}) => position === m.start) ?? choices[0];
    if (!choice) {
      renderEditor();
      announce('В этом ряду не хватает места.');
      return;
    }
    const {n,position} = choice;
    const changes = [['ширина',m.width,n.width],['высота',moduleHeight(m),moduleHeight(n)],
      ['глубина',moduleDepth(m),moduleDepth(n)],['отступ от начала ряда',m.start,position]]
      .filter(([,before,after]) => before !== after);
    if (changes.length && !confirm('Для замены изменятся размеры или положение:\n'+
      changes.map(([name,before,after]) => name+': '+before+' → '+after+' мм').join('\n')+'\nПрименить замену?')) {
      renderEditor();
      return;
    }
    edit(n,position);
  }
  function deleteSelected() {
    if (current()?.locked) return announce(lockedMessage);
    commit({...state,modules:state.modules.filter((m) => m.id !== selected)});
  }
  function nudge(delta, dz = 0) {
    const m = current();
    if (m?.locked) return announce(lockedMessage);
    if (m?.pose) edit({pose:{...m.pose,x:m.pose.x+delta,z:m.pose.z+dz}});
    else if (m) edit({},dragPosition(m,m.start,delta,false));
  }
  function edit(change, desired) {
    if (!current()) return;
    const next = copy(state);
    const m = next.modules.find((item) => item.id === selected);
    if (m.locked && ((desired ?? m.start) !== m.start || (change.row ?? m.row) !== m.row ||
        (change.pose && JSON.stringify(change.pose) !== JSON.stringify(m.pose)))) {
      renderEditor();
      announce(lockedMessage);
      return;
    }
    Object.assign(m,change);
    if (m.pose && m.row !== 'free') {
      delete m.pose;
      desired = locate(next,m,rows(next)[m.row].start);
    }
    if (!hasCounter(m)) delete m.prop;
    if (!supportsCustomFront(m,next.finish)) delete m.front;
    if (!validSize(next,m)) {
      renderEditor();
      announce('Для острова нужна высота 888 мм и глубина 600 мм.');
      return;
    }
    if (m.pose) {
      const block = freeBlocker(next,m);
      if (block) {renderEditor();announce(block);return;}
      commit(next);
      if (mountingWarning(next,m)) announce(mountingWarning(next,m));
      return;
    }
    const pos = desired === null ? null : desired ?? locate(next,m,m.start);
    if (pos === null) {
      renderEditor();
      announce(rowNames[m.row]+': '+placementBlocker(m,next));
      return;
    }
    m.start = pos;
    commit(next);
  }
  function element(tag, text, attrs = {}) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
    return el;
  }
  function button(text, attrs, click) {
    const el = element('button',text,{type:'button',...attrs});
    el.addEventListener('click',click);
    return el;
  }
  function options(el, entries, value) {
    el.replaceChildren(...entries.map(([key,label]) => element('option',label,{value:key})));
    el.value = value;
  }
  function featureDescription(f) {
    return featureNames[f.type]+' · '+wallNames[f.wall]+': '+f.width+' × '+f.height+
      (f.depth ? ' × '+f.depth : '')+' мм; от начала стены '+f.start+' мм'+(f.sill ? ', от пола '+f.sill+' мм' : '');
  }
  function renderFeatures() {
    const list = $('room-features');
    const focused = document.activeElement?.id;
    list.replaceChildren(...features(state).map((f,i) => {
      const group = element('fieldset','',{class:'room-feature'});
      group.append(element('legend',featureNames[f.type]+' '+(i+1)));
      const fields = element('div','',{class:'fields'});
      const wall = element('select','',{id:'feature-'+i+'-wall'});
      options(wall,Object.entries(wallNames),f.wall);
      wall.addEventListener('change',() => changeFeature(i,{wall:wall.value}));
      const wallLabel = element('label','Стена');
      wallLabel.append(wall);
      fields.append(wallLabel);
      for (const [key,label] of Object.entries({start:'От начала, мм',width:'Ширина, мм',height:'Высота, мм',sill:'От пола, мм',depth:'Глубина, мм'})) {
        if (key === 'depth' && !f.depth || key === 'sill' && ['door','column','partition'].includes(f.type)) continue;
        const field = element('label',f.type === 'partition' && key === 'depth' ? 'Длина, мм' : label);
        const input = element('input','',{id:'feature-'+i+'-'+key,type:'number',inputmode:'numeric',min:0,step:1,value:f[key]});
        input.addEventListener('change',() => changeFeature(i,{[key]:input.valueAsNumber}));
        field.append(input);
        fields.append(field);
      }
      group.append(fields,button('Удалить',{'aria-label':'Удалить: '+featureNames[f.type]+' '+(i+1)},() => changeRoom({features:features(state).filter((_,n) => n !== i)})));
      return group;
    }));
    if (focused?.startsWith('feature-')) $(focused)?.focus({preventScroll:true});
    $('add-feature').disabled = features(state).length >= 12;
  }
  function renderUtilities() {
    const utilities = state.utilities ?? [];
    $('add-utility').disabled = utilities.length >= 24;
    $('utilities').replaceChildren(...utilities.map((u,index) => {
      const group = element('fieldset',null,{class:'room-feature'});
      group.append(element('legend',utilityTypes[u.type][0]+' '+(index+1)));
      const fields = element('div',null,{class:'fields'});
      function update(change) {
        const next = {...u,...change};
        if (!validUtility(state,next)) {
          renderUtilities();
          announce('Проверьте отступ и высоту точки коммуникаций.');
          return;
        }
        commit({...state,utilities:utilities.map((v,i) => i === index ? next : v)});
      }
      const wall = element('select',null,{'data-utility-wall':index});
      options(wall,Object.entries(wallNames),u.wall);
      wall.onchange = () => update({wall:wall.value,start:Math.min(u.start,wallLength(state,wall.value))});
      const wallLabel = element('label','Стена');
      wallLabel.append(wall);
      fields.append(wallLabel);
      for (const [key,label,max] of [['start','От начала стены, мм',wallLength(state,u.wall)],['height','От пола, мм',state.height]]) {
        const input = element('input',null,{type:'number',min:0,max,step:1,value:u[key],['data-utility-'+key]:index});
        input.onchange = () => update({[key]:input.valueAsNumber});
        const field = element('label',label);
        field.append(input);
        fields.append(field);
      }
      group.append(fields,button('Удалить',{'aria-label':'Удалить: '+utilityTypes[u.type][0]+' '+(index+1)},() => {
        const next = {...state,utilities:utilities.filter((_,i) => i !== index)};
        if (!next.utilities.length) delete next.utilities;
        commit(next);
      }));
      return group;
    }));
  }
  function changeFeature(index,change) {
    const previous = features(state)[index];
    const edited = {...previous,...change,automatic:false};
    edited.legacyLow = !!previous.legacyLow && edited.wall === previous.wall && edited.sill < worktopHeight &&
      edited.start >= previous.start && edited.start+edited.width <= previous.start+previous.width &&
      edited.sill >= previous.sill && edited.sill+edited.height <= previous.sill+previous.height;
    const list = features(state).map((f,i) => i === index ? edited : f);
    if (list[index]?.type === 'window' && state.modules.some(m =>
      category(m) === 'lower' && list[index].sill < moduleHeight(m) &&
      (m.pose ? freeBlocker({...state,features:list},m) : !gaps({...state,features:list},m,{keepLegacy:true}).some(([a,b]) => m.start >= a && m.start <= b)))) {
      renderEditor();
      announce('Окно перекрывает нижний модуль.');
      return;
    }
    changeRoom({features:list});
  }
  function fitsWithoutMovingModules(next) {
    return validFeatures(next) && next.modules.every(m =>
      m.pose ? !freeBlocker(next,m) : gaps(next,m,{keepLegacy:true}).some(([a,z]) => m.start >= a && m.start <= z));
  }
  function addFeature(type = $('feature-type').value) {
    const list = features(state);
    if (list.length >= 12) return announce('В комнате уже 12 элементов. Сначала удалите один.');
    const [width,height,sill,depth] = {window:[900,900,1050,0],door:[800,2000,0,0],column:[300,state.height,0,300],duct:[400,400,1800,300],partition:[100,state.height,0,900]}[type];
    const obstacles = [
      ...list.map(f => featureBox(state,f,f.depth || 1)),
      ...state.modules.map(m => box(state,m,moduleDepth(m))),
      islandTop(state)
    ].filter(Boolean);
    for (const wall of ['front','back','left','right']) {
      const limit = wallLength(state,wall)-width;
      const starts = new Set();
      for (let start=0;start<=limit;start+=50) starts.add(start);
      // Narrow gaps can begin off the drawing grid, flush with an obstacle.
      for (const b of obstacles) {
        const edge = Math.ceil(wall === 'front' || wall === 'back' ? b.x+b.w : b.z+b.d);
        if (edge <= limit) starts.add(edge);
      }
      for (const start of starts) {
        const next = {...state,features:[...list,{type,wall,start,width,height,sill,depth}]};
        if (list.some(f => f.wall === wall && start < f.start+f.width && f.start < start+width)) continue;
        if (fitsWithoutMovingModules(next)) {
          commit(next);
          if (type === 'partition') {
            const field = $('feature-'+list.length+'-wall');
            setTab('room',true);
            field.closest('details').open = true;
            field.focus();
          }
          return;
        }
      }
    }
    announce('Нет свободного места для элемента.');
  }
  function renderSizes(m) {
    const row = rows(state)[m.row];
    const r = real(m), limits = sizeLimits(state,r);
    const values = {width:r.width,height:moduleHeight(m),depth:moduleDepth(r),start:row ? m.start-row.start : 0};
    limits.start = !row || m.type === 'cornerUpper' ? [values.start,values.start] : [0,row.end-row.start-limits[sideways(m) ? 'depth' : 'width'][0]];
    $('exact-start').closest('label').hidden = !!m.pose;
    for (const [key,[min,max]] of Object.entries(limits)) {
      const input = $('exact-'+key);
      input.min = min;
      input.max = max;
      input.value = values[key];
      input.disabled = min === max;
      input.nextElementSibling.textContent = (min === max ? min : `${min}–${max}`)+' мм';
    }
    $('size-form').querySelector('button').disabled = Object.values(limits).every(([a,b]) => a === b);
    $('size-note').textContent = !customTypes.has(m.type) && m.type !== 'hood' ? 'Для этой модели доступны только типовые размеры.' :
      m.row === 'island' ? 'Высота и глубина заданы общей столешницей острова.' :
      category(m) === 'lower' ? 'Высота со столешницей. Соседние тумбы не изменятся.' :
      category(m) === 'upper' ? 'Нижний край шкафа — 1455 мм от пола.' : 'Высота с цоколем.';
    $('size-error').textContent = '';
  }
  function applySizes(event) {
    event.preventDefault();
    const next = copy(state);
    const m = next.modules.find(item => item.id === selected);
    if (!m) return;
    const from = m.start;
    if (!m.pose) m.start = rows(next)[m.row].start+$('exact-start').valueAsNumber;
    if (m.locked && m.start !== from) {
      $('size-error').textContent = lockedMessage;
      return;
    }
    // Judge the new size against the shelf count the editor shows, not a stored count above capacity.
    if (m.shelves != null) m.shelves = shelfCount(m);
    const width = $('exact-width').valueAsNumber, depth = $('exact-depth').valueAsNumber;
    [m.width,m.depth] = sideways(m) ? [depth,width] : [width,depth];
    m.height = $('exact-height').valueAsNumber;
    if (m.height === standardHeight(m)) delete m.height;
    if (!sideways(m) && m.depth === standardDepth(m)) delete m.depth;
    if (m.shelves > maxShelves(m)) {
      $('size-error').textContent = `Для такой высоты оставьте не более ${maxShelves(m)} полок в разделе «Наполнение».`;
      return;
    }
    const block = m.pose ? (!validSize(next,m) && 'Проверьте размеры модуля.' || freeBlocker(next,m)) :
      !gaps(next,m).some(([a,b]) => m.start >= a && m.start <= b) &&
      'Модуль выходит за границу ряда или пересекается с мебелью, проёмом или стеной. Измените размеры или отступ.';
    if (block) {
      $('size-error').textContent = block;
      return;
    }
    $('size-error').textContent = '';
    commit(next);
    notify('Размеры применены');
  }
  function renderEditor(ref = sampleReference()) {
    for (const k of Object.keys(constraints)) $('room-'+k).value = state[k];
    $('layouts').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed',String(b.dataset.layout === state.layout)));
    const allowed = Object.keys(rows(state)).filter(row => row !== 'furniture');
    for (const wall of ['left','right']) {
      $('length-'+wall).value = sideLength(state,wall);
      $('length-'+wall).max = state.depth;
    }
    renderFeatures();
    renderUtilities();
    if (!allowed.includes(addWall)) addWall = 'back';
    options($('add-wall'),allowed.map((row) => [row,rowNames[row]]),addWall);
    renderCatalog();
    const m = current();
    $('selected').hidden = !m;
    $('dress-module').hidden = !m || !hasCounter(m);
    if (!$('objects').hidden) renderObjects();
    $('quick-edit').hidden = !m;
    $('focus-module').hidden = !m;
    if (m) {
      const item = catalog[m.type];
      $('quick-name').textContent = moduleName(m,state.finish)+' · '+shownWidth(m)+' мм';
      $('quick-dimensions').textContent = `${shownWidth(m)} × ${moduleHeight(m)} × ${shownDepth(m)} мм`;
      $('quick-less').disabled = shownWidth(m) <= item[2][0];
      $('quick-more').disabled = shownWidth(m) >= item[2].at(-1);
      options($('quick-type'),Object.entries(catalog).filter(([,entry]) => entry[1] === item[1]).map(([id]) => [id,moduleName({type:id},state.finish)]),m.type);
      $('selected-name').textContent = moduleName(m,state.finish)+' · '+positionText(m);
      $('mounting-warning').textContent = mountingWarning(state,m);
      const bounds = box(state,m,moduleDepth(m));
      $('footprint-size').textContent = (m.pose || m.turn || m.angle || turned(m)) ?
        `Габарит на плане: ${Math.round(bounds.w)} × ${Math.round(bounds.d)} мм` : '';
      $('cabinet-front').hidden = !solidFrontArea(m,state.finish);
      $('quick-front').hidden = $('cabinet-front').hidden;
      if (!$('cabinet-front').hidden) {
        const finish = frontFinish(m,state.finish);
        for (const k of Object.keys(cabinetFinishes)) $('cabinet-'+k).value = finish[k];
        for (const b of $('cabinet-swatches').children) b.setAttribute('aria-pressed',String(b.dataset.cabinetColor === finish.color));
        $('cabinet-reset').hidden = !m.front;
      }
      $('lock-module').textContent = m.locked ? 'Открепить' : 'Закрепить';
      $('lock-module').setAttribute('aria-pressed',String(!!m.locked));
      const table = m.type === 'table';
      const widths = table ? item[2] : [...new Set([...item[2],shownWidth(m)])].sort((a,b) => a-b);
      options($('module-width'),widths.map((n) => [n,n+' мм']),shownWidth(m));
      $('angle-field').hidden = false;
      $('module-angle').value = moduleAngle(m);
      renderSizes(m);
      $('storage').hidden = !own(shelfDefaults,m.type);
      if (!$('storage').hidden) {
        options($('shelf-count'),Array.from({length:maxShelves(m)+1},(_,i) => [i,i ? String(i) : 'Без полок']),shelfCount(m));
        $('divider').value = m.divider ? '2' : '1';
        $('opening-size').textContent = storageSpec(m);
        $('storage-grid').style.gridTemplateColumns = `repeat(${m.divider ? 2 : 1},1fr)`;
        $('storage-grid').replaceChildren(...Array.from({length:(shelfCount(m)+1)*(m.divider ? 2 : 1)},() => element('span')));
        const delta = storagePrice(m);
        $('storage-cost').textContent = ref?.unchanged ? 'Входит в цену образца' : 'Модуль: '+money.format(modulePrice(m))+
          (delta ? ` (${delta>0 ? '+' : ''}${money.format(delta)} к стандарту)` : '');
        $('reset-storage').hidden = m.shelves == null && !m.divider;
      }
      const moduleRows = category(m) === 'furniture' ? ['furniture'] : m.type === 'cornerUpper' ? ['back'] :
        allowed.filter(r => r !== 'island' || category(m) === 'lower');
      options($('module-wall'),(m.pose ? ['free',...moduleRows] : moduleRows).map(r => [r,rowNames[r]]),m.row);
      $('turn-module').hidden = false;
      const partners = state.modules.filter(n => !m.pose && n.id !== m.id && n.row === m.row && category(n) === category(m) &&
        n.type !== 'cornerUpper' && m.type !== 'cornerUpper');
      $('swap-controls').hidden = !partners.length;
      options($('swap-target'),partners.map(n => [n.id,moduleName(n,state.finish)+' · '+(n.start-rows(state)[n.row].start)+' мм']),partners[0]?.id);
    }
    $('module-list').replaceChildren(...state.modules.map(item => {
      const cost = standalone(item,state.finish) ? ' · техника не учтена' :
        ref?.unchanged ? '' : ' · '+money.format(modulePrice(item));
      return button(moduleName(item,state.finish)+' · '+shownWidth(item)+' мм'+cost,
        {'aria-pressed':String(item.id === selected)},() => select(item.id,false));
    }));
    for (const k of Object.keys(finishes)) if (k !== 'profile') $(k).value = state.finish[k];
    for (const b of $('profile').children) b.setAttribute('aria-pressed',String(b.dataset.profile === state.finish.profile));
    $('colors').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed',String(b.dataset.color === state.finish.color)));
  }
  function renderCatalog() {
    const filter = $('category').value;
    const query = $('search').value.trim().toLowerCase();
    const groups = {shelves:[...openTypes,'radius','wine','glassUpper','glassTall','glassBase'],equipment:['oven','dishwasher','hood','fridge','freeFridge','appliance','microwave','hob','ovenOnly','ovenTower','duoTower']};
    const matches = Object.entries(catalog).filter(([type,item]) => query ?
      moduleName({type},state.finish).toLowerCase().includes(query) ||
        (type === 'dishwasher' && ['пмм','посудомоечная машина'].some(alias => alias.includes(query))) :
      filter === 'all' || item[1] === filter || groups[filter]?.includes(type));
    for (const b of $('editor-tabs').querySelectorAll('[data-kind]')) {
      b.setAttribute('aria-pressed',String(!query && b.dataset.kind === filter));
    }
    $('add-wall').disabled = filter === 'furniture' && !query;
    $('catalog').replaceChildren(...matches.map(([type,item]) => {
      const b = button(moduleName({type},state.finish),{'data-add':type},() =>
        $('place-manually').checked ? setPlacement(type) : add(type,null,null,catalogWidths.get(type)));
      b.draggable = !mobileLayout.matches;
      b.ondragstart = e => {
        if (b.disabled) {e.preventDefault();return;}
        e.dataTransfer.setData('application/x-mb48-cabinet',type);
        e.dataTransfer.effectAllowed = 'copy';
        setPlacement(type,true);
      };
      b.ondragend = () => {if (placement === type) setPlacement();};
      b.prepend(moduleIcon(type,item[1]));
      b.title = item[2].join(' / ')+' мм';
      const caption = element('small',(catalogWidths.get(type) || item[3])+' мм');
      b.append(caption);
      b.disabled = (addWall === 'island' && !['lower','furniture'].includes(item[1])) ||
        (type === 'cornerUpper' && (addWall !== 'back' || !['corner','u'].includes(state.layout)));
      if (item[2].length < 2) return b;
      const width = element('select',null,{'data-catalog-width':type,
        'aria-label':'Ширина: '+moduleName({type},state.finish)});
      options(width,[['','Авто · '+item[3]+' мм'],...item[2].map(w => [w,w+' мм'])],catalogWidths.get(type) || '');
      width.disabled = b.disabled;
      width.onchange = () => {
        if (width.value) catalogWidths.set(type,Number(width.value));
        else catalogWidths.delete(type);
        caption.textContent = (catalogWidths.get(type) || item[3])+' мм';
      };
      const card = element('div',null,{class:'catalog-card'});
      card.append(b,width);
      return card;
    }));
    if (!matches.length) $('catalog').textContent = 'Ничего не найдено';
  }
  function moduleIcon(type,kind) {
    const svg = shape('svg',{viewBox:'0 0 104 96','aria-hidden':'true'});
    const draw = (tag,attrs) => svg.append(shape(tag,attrs));
    const rect = (x,y,width,height,fill) => draw('rect',{x,y,width,height,fill});
    const path = (d,fill) => draw('path',{d,fill});
    const ellipse = (cx,cy,rx,ry,fill) => draw('ellipse',{cx,cy,rx,ry,fill});
    const ink = '#262a2e', metal = '#aeb6b5', light = '#e0e3df', wood = '#af8256';
    ellipse(53,84,41,6,'#24241e14');
    if (kind === 'furniture' || type === 'bar') {
      if (type === 'stool') {
        ellipse(51,81,19,5,ink);
        rect(48,33,6,48,ink);
        rect(34,59,32,3,ink);
        ellipse(51,36,23,9,'#745238');
        ellipse(51,31,23,9,'#c39d71');
      } else {
        const y = type === 'bar' ? 18 : 30;
        for (const x of [12,64,35,87]) rect(x,y,5,(x===12||x===64 ? 84 : 69)-y,ink);
        path(`M5 ${y}h68l25 -14v5L73 ${y+5}H5Z`,'#775636');
        path(`M5 ${y}h68l25 -14H30Z`,'#d3ab82');
      }
      return svg;
    }
    const tall = kind === 'tall' || ['door','column','partition'].includes(type);
    const h = tall ? 73 : type === 'duct' ? 22 : 50;
    const w = type === 'partition' ? 7 : type === 'bottle' || type === 'column' ? 19 : tall ? 35 : 54;
    const x = 43-w/2, y = 84-h, edge = x+w;
    const face = type === 'door' ? '#996f50' : kind === 'upper' ? '#ded9cb' : '#99a48f';
    const stone = kind === 'lower' ? '#e5e1da' : light;
    path(`M${edge} ${y}l19 -9v${h}l-19 9Z`,'#666e64');
    rect(x,y,w,h,face);
    path(`M${x} ${y}l19 -9h${w}l-19 9Z`,stone);
    if (kind === 'construction') {
      if (type === 'window') {
        rect(x,y,w,h,light);
        for (const dx of [3,28]) rect(x+dx,y+3,23,h-6,'#c0dfed');
      }
      if (type === 'door') rect(edge-10,51,9,2,'#f6d49a');
      return svg;
    }
    if (kind !== 'upper') rect(x,y+h-4,w,4,'#565c54');
    if (kind === 'lower') rect(x-1,y-1,w+2,3,'#c8c3b9');
    const handle = top => rect(x+w*.32,top,w*.36,1.8,'#705436');
    if (['glassUpper','glassTall','glassBase','openBase','openTall'].includes(type)) {
      const glazed = type.startsWith('glass');
      rect(x+2,y+3,w-4,h-8,glazed ? '#475351' : '#927451');
      const levels = tall ? 6 : kind === 'upper' ? 3 : 2;
      for (let i=1;i<levels;i++) rect(x+2,y+3+(h-8)*i/levels,w-4,2,'#e4c49e');
      if (glazed) {
        path(`M${x+3} ${y+3}h${w*.54}l-${w*.54} ${h*.53}Z`,'#ffffff44');
        rect(42,y+2,2,h-6,face);
        rect(x+6,y+h-13,w*.21,6,'#eee5d6');
      }
    } else if (type === 'wineBase' || type === 'wineUpper') {
      rect(x+2,y+3,w-4,h-8,'#59402f');
      for (let i=0;i<4;i++) for (let j=0;j<6;j++) {
        const left=x+3+i*12, top=y+3+j*7;
        rect(left,top,11,6,'#251f1c');
        if ((i+j)%3) ellipse(left+5.5,top+3,2.5,2.5,'#ac7655');
      }
    } else if (type === 'freeFridge') {
      rect(x,y,w,h,metal);
      rect(x,y+h*.67,w,2,ink);
      rect(x+4,y+18,2,21,ink);
    } else if (type === 'ovenTower' || type === 'duoTower') {
      rect(x+1,39,w-2,21,ink);
      rect(x+1,39,w-2,4,metal);
      rect(x+5,47,w-10,10,'#414844');
      rect(x+4,44,w-8,1.5,light);
      if (type === 'duoTower') {
        rect(x+1,24,w-2,14,ink);
        rect(x+4,26,w-12,10,'#414844');
        rect(edge-7,26,4,10,metal);
      }
      handle(type === 'duoTower' ? 20 : 34);
      handle(63);
    } else if (['radius','shelves','wine'].includes(type)) {
      rect(x+2,y+1,w-4,h-4,type === 'wine' ? ink : '#85765e');
      for (const pos of [y+14,y+30,y+45]) {
        if (type === 'wine') for (let dx=9;dx<w;dx+=12) ellipse(x+dx,pos-6,3.5,3.5,'#715442');
        path(`M${x} ${pos}l7 -5h${w-8}v7H${x+(type==='radius'?8:0)}Z`,'#d2b78d');
      }
    } else if (['oven','ovenOnly','microwave','appliance','niche','dishwasher'].includes(type)) {
      const top = tall ? 31 : y+3;
      rect(x+1,top,w-2,36,type === 'niche' ? wood : ink);
      if (type !== 'niche') {
        rect(x+1,top,w-2,7,metal);
        rect(x+6,top+13,w-12,19,'#414844');
        rect(x+4,top+9,w-8,2,light);
        for (const dx of [7,w-7]) ellipse(x+dx,top+3,1.7,1.7,ink);
      }
    } else {
      handle(y+6);
      const lines = type === 'drawers4' ? [11,22,33] : type === 'drawers' ? [14,29] : ['drawers2','lift'].includes(type) ? [23] : tall ? [44] : [];
      for (const line of lines) {
        rect(x,y+line,w,1,'#555c50');
        handle(y+line+4);
      }
      if (['base','drying','cornerUpper','cabinet','sink'].includes(type)) rect(42.5,y+2,1,h-6,'#727969');
      if (type === 'hood') rect(x-2,y+h-5,w+4,5,'#565953');
    }
    if (type === 'oven' || type === 'hob') {
      path('M22 33l14-7h43l-14 7Z',ink);
      for (const dx of [0,22]) ellipse(39+dx,29.5,7,2,'#555d5b');
    }
    if (type === 'sink') {
      ellipse(52,30,16,3.5,'#68716b');
      draw('path',{d:'M60 28V17q0-10-9-5l-3 6',fill:'none',stroke:'#566260','stroke-width':2.5});
    }
    return svg;
  }
  function setProp(prop) {
    const id = +$('object-module').value;
    const modules = state.modules.map(m => m.id === id && hasCounter(m) ? {...m,prop} : m);
    commit({...state,modules});
  }
  function renderObjects() {
    const family = $('object-family').value;
    const counter = family === 'prop';
    const places = specList().filter(hasCounter);
    const target = places.find(m => m.id === +$('object-module').value) || places.find(m => m.id === selected) || places[0];
    $('object-place').hidden = !counter || !target;
    options($('object-module'),places.map(m => [m.id,`${rowNames[m.row]} · ${moduleName(m,state.finish)} · ${m.start} мм`]),target?.id);
    const needed = {prop:'base',basin:'sink',tap:'sink',tableStyle:'table',stoolStyle:'stool'}[family];
    const missing = needed && !(counter ? target : state.modules.some(m => m.type === needed));
    $('object-add').hidden = !missing;
    if (missing) {
      $('object-add').textContent = 'Добавить: '+catalog[needed][0];
      $('object-add').onclick = () => {
        if (add(needed) && counter) {
          $('object-module').value = selected;
          renderObjects();
        }
      };
    }
    $('object-help').textContent = counter ?
      'По одному предмету на столешницу. Техника и декор не входят в цену.' :
      family === 'pendant' ? 'Видны в 3D при включённом потолке. Не входят в цену.' :
      'Выбор применяется ко всей кухне. Чтобы увидеть результат, включите 3D.';
    const slots = {basin:[0,1,2,3,4,5],tap:[6,7,8,9,10,11],handles:[12,13,14,15],
      tableStyle:[16,18,20],stoolStyle:[17,19,21],pendant:[22,23,24]};
    const active = counter ? target?.prop : state.finish[family];
    const entries = counter ? Object.entries(props) : Object.entries(finishes[family]).map(([id,[name]]) => [id,name]);
    $('object-grid').replaceChildren(...entries.map(([id,label],i) => {
      const b = button(label,{'data-object':id,'aria-pressed':id === active},() => {
        if (counter) setProp(id);
        else commit({...state,finish:{...state.finish,[family]:id}});
      });
      b.disabled = counter && !target;
      const slot = counter ? 25+i : slots[family][i];
      if (slot != null) {
        const image = element('span','',{'aria-hidden':'true'});
        image.style.backgroundPosition = `${(slot%8)*100/7}% ${Math.floor(slot/8)*25}%`;
        b.prepend(image);
      }
      return b;
    }));
    $('object-remove').hidden = !counter || !active;
  }
  function setTab(tab, open = false) {
    if (tab !== 'room') stopWall();
    $('inspector').hidden = false;
    $('inspector').scrollTop = 0;
    if (tab === 'objects') renderObjects();
    for (const menu of document.querySelectorAll('[data-menu]')) menu.hidden = menu.dataset.menu !== tab;
    for (const b of $('editor-tabs').querySelectorAll('[data-tab]')) {
      b.setAttribute('aria-pressed',String(b.dataset.tab === tab));
      $(b.dataset.tab).hidden = b.dataset.tab !== tab;
    }
    announce('');
    if (open && mobileLayout.matches) {
      $('studio').scrollIntoView({block:'start'});
      if ($('editor').classList.contains('open')) return;
      lastFocus = document.activeElement;
      $('editor').classList.add('open');
      $('open-editor').setAttribute('aria-expanded','true');
      $('close-editor').focus({preventScroll:true});
    }
  }
  function closeEditor(keepSelection = false) {
    if (!$('editor').classList.contains('open')) return;
    $('editor').classList.remove('open');
    $('open-editor').setAttribute('aria-expanded','false');
    if ($('editor').contains(document.activeElement)) (lastFocus || $('open-editor')).focus({preventScroll:true});
    if (!keepSelection) deselect();
  }
  function deselect() {
    if (selected === null) return;
    selected = null;
    render();
  }
  function select(id, open) {
    if (display.review && id != null) {notify('Режим просмотра: выделение отключено. Выключите его в меню «Вид».');return;}
    selected = id;
    if (open || !$('inspector').hidden) setTab('modules',open);
    render();
  }
  function box(s,m,depth) {
    if (m.pose) {
      const a = oriented(s,m,depth), [x,z] = extent(a);
      return {x:a.x-x,z:a.z-z,w:x*2,d:z*2};
    }
    const row = rows(s)[m.row];
    // A turned table keeps its far edge and grows into the room, not through the wall.
    const shift = m.row === 'furniture' ? Math.max(0,depth-750) : 0;
    return row.axis === 'x'
      ? {x:row.x+m.start,z:row.z-shift,w:m.width,d:depth}
      : {x:row.x-(m.row === 'right' ? depth : 0),z:row.z+m.start,w:depth,d:m.width};
  }
  const hinged = new Set(['base','sink','hob','tall','cabinet','glassUpper','glassBase','glassTall','cornerUpper','niche']);
  const sliding = new Set(['drawers','drawers2','drawers4','bottle']);
  function frontFrame(s,m) {
    // Local x runs along the facade, z points into the aisle.
    const b = box(s,m,moduleDepth(m)), r = real(m), t = (m.turn || 0)*Math.PI/180;
    const [a0,c0] = {back:[1,0],left:[0,-1],right:[0,1],island:[-1,0]}[m.row] ?? [1,0];
    const cos = Math.round(Math.cos(t)), sin = Math.round(Math.sin(t));
    const [a,c] = m.pose ? axis2(m.pose.angle)[0] : [a0*cos+c0*sin,c0*cos-a0*sin];
    const x = b.x+b.w/2-a*r.width/2-c*moduleDepth(r)/2, z = b.z+b.d/2-c*r.width/2+a*moduleDepth(r)/2;
    const turn = (u,v,w,d,cos,sin) => {
      const dx = w*cos-d*sin, dz = w*sin+d*cos;
      if (!m.pose) return {x:u+Math.min(0,dx),z:v+Math.min(0,dz),w:Math.abs(dx),d:Math.abs(dz)};
      return {x:u+Math.min(0,w*cos)+Math.min(0,-d*sin),z:v+Math.min(0,w*sin)+Math.min(0,d*cos),
        w:Math.abs(w*cos)+Math.abs(d*sin),d:Math.abs(w*sin)+Math.abs(d*cos)};
    };
    return {
      matrix:`matrix(${a} ${c} ${-c} ${a} ${x} ${z})`,
      world:(u,v,w,d) => turn(x+a*u-c*v,z+c*u+a*v,w,d,a,c),
      local:b => turn(a*(b.x-x)+c*(b.z-z),a*(b.z-z)-c*(b.x-x),b.w,b.d,a,-c)
    };
  }
  function openingChecks(s) {
    const bodies = [];
    for (const f of features(s)) {
      if (f.depth) bodies.push({...featureBox(s,f),name:featureNames[f.type],low:f.sill,high:f.sill+f.height});
      if (f.type === 'window') bodies.push({...featureBox(s,f,80),name:'Подоконник',low:f.sill-30,high:f.sill});
    }
    for (const corner of cornerUnits(s)) {
      bodies.push({...corner,w:cornerSize,d:cornerSize,name:cornerName,low:0,high:worktopHeight});
    }
    const wall = {low:0,high:s.height};
    bodies.push(
      {...wall,x:-100,z:0,w:100,d:sideLength(s,'left'),name:wallNames.left},
      {...wall,x:s.width,z:0,w:100,d:sideLength(s,'right'),name:wallNames.right},
      {...wall,x:0,z:s.depth,w:s.width,d:100,name:wallNames.front},
      {...wall,x:0,z:-100,w:s.width,d:100,name:wallNames.back}
    );
    const checks = [];
    for (const m of s.modules) {
      const kind = category(m), r = real(m), w = r.width, name = moduleName(m,s.finish);
      const low = kind === 'upper' ? 1455 : kind === 'furniture' ? 0 : trim('tall',s.finish);
      const high = (kind === 'upper' ? low : 0)+moduleHeight(m);
      bodies.push({...box(s,m,moduleDepth(m)),id:m.id,name,low,high});
      if (kind === 'furniture' || standalone(m,s.finish)) continue;
      const frame = frontFrame(s,m);
      const drawer = sliding.has(m.type);
      const split = hinged.has(m.type) && w >= 600 && !['cornerUpper','niche'].includes(m.type);
      const radius = drawer ? Math.min(500,moduleDepth(r)-50) : w/(split ? 2 : 1)-10;
      const reach = s.finish.handles === 'push' ? 0 : s.finish.handles === 'gola' && kind !== 'tall' && !m.type.startsWith('glass') ? 15 : 42;
      const top = high-(kind === 'lower' ? +s.finish.topThickness || 38 : 0);
      const glass = m.type.startsWith('glass');
      const vertical = kind === 'tall' || glass;
      const side = s.finish.grip === 'vertical' && !vertical && hinged.has(m.type) && s.finish.handles !== 'gola';
      const length = glass ? 146 : w*(split ? .22 : .4);
      const y = kind === 'upper' ? low+(glass ? 131 : 65) : kind === 'tall' ? low+(top-low)*(glass ? .52 : .55) : top-(glass ? 131 : 67);
      const handles = [];
      if (drawer || hinged.has(m.type)) checks.push({
        m:r,frame,drawer,split,radius,reach,low,top,handles
      });
      const handle = (center,width,y,height,depth) => {
        const grip = {start:center-width/2,end:center+width/2,low:y-height/2,high:y+height/2};
        handles.push(grip);
        bodies.push({...frame.world(grip.start,0,width,depth),id:m.id,name:'Ручка: '+name,low:grip.low,high:grip.high});
      };
      if (['oven','ovenOnly','ovenTower','duoTower'].includes(m.type)) {
        handle(w/2,(w-19)*.83,kind === 'tall' ? 1177 : top-164,24,67);
      }
      if (!reach) continue;
      if (drawer && m.type !== 'bottle') {
        const count = {drawers:3,drawers2:2,drawers4:4}[m.type];
        for (let i=0;i<count;i++) handle(w/2,w*.45,low+(i+.5)*(top-low)/count+52,16,reach);
      } else if (m.type === 'fridge') {
        handle(w*.86,16,low+485,310,reach);
        handle(w*.86,16,low+1030,440,reach);
      } else if (m.type === 'niche') {
        for (const level of [660,1580]) handle(w*.84,16,low+level,180,reach);
      } else if (m.type === 'lift') {
        for (const level of [low,(low+top)/2]) handle(w/2,w*.32,level+55,16,reach);
      } else if (['ovenTower','duoTower'].includes(m.type)) {
        handle(w/2,w*.4,669,16,reach);
        handle(w/2,w*.4,m.type === 'duoTower' ? 1801 : 1411,16,reach);
      } else if (hinged.has(m.type) || ['bottle','dishwasher'].includes(m.type)) {
        for (const u of split ? [w/4,3*w/4] : [w/2]) {
          const center = glass ? u+(u>w/2 ? -1 : 1)*(radius/2-16) : u;
          if (side) handle(u+(split && u>w/2 ? -1 : 1)*(w/(split ? 4 : 2)-40),16,kind === 'upper' ? low+100 : top-100,128,reach);
          else handle(center,vertical ? 16 : length,y,vertical ? length : 16,reach);
        }
      }
    }
    for (const check of checks) {
      const {m,frame,drawer,split,radius,reach,low,top} = check;
      check.blocks = bodies.filter(body => {
        const overlaps = (bottom,upper) => body.low < upper && body.high > bottom;
        if (body.id === m.id || !overlaps(low,top)) return false;
        if (m.type === 'niche' && !overlaps(low+10,low+810) && !overlaps(low+1420,top-13)) return false;
        const b = frame.local(body);
        if (b.z+b.d <= 0 || b.z >= radius+reach) return false;
        const atHeight = grip => body.low < grip.high && body.high > grip.low;
        if (drawer) {
          if (b.z < radius && b.x < m.width-6 && b.x+b.w > 6) return true;
          return check.handles.some(grip => atHeight(grip) && b.x < grip.end && b.x+b.w > grip.start);
        }
        // Nearest point of the obstacle inside the quarter-circle swept by each leaf.
        const leaf = left => {
          const x = left-5, z = Math.max(0,b.z);
          if (x+b.w > 0 && Math.hypot(Math.max(0,x),z) < radius) return true;
          const grip = check.handles.find(atHeight);
          return grip && x < 0 && x+b.w > -reach &&
            b.z < grip.end-5 && b.z+b.d > grip.start-5;
        };
        return leaf(b.x) || (split && leaf(m.width-b.x-b.w));
      });
    }
    return checks.sort((a,b) => Number(!!b.blocks.length)-Number(!!a.blocks.length));
  }
  let checks = [], checkIndex = 0;
  const conflicts = new Map();
  const obstacleNames = blocks => [...new Set(blocks.map(b => b.name))].join(', ');
  function renderChecks() {
    checks = openingChecks(state);
    conflicts.clear();
    for (const {m,blocks} of checks) {
      if (blocks.length) conflicts.set(m.id,'Возможная помеха при открывании — '+obstacleNames(blocks)+'.');
    }
    const risks = conflicts.size;
    const sinks = state.modules.filter(tapConflict);
    for (const m of sinks) {
      const opening = conflicts.get(m.id);
      conflicts.set(m.id,(opening ? opening+' ' : '')+$('clearance-warning').textContent);
    }
    $('clearance-warning').hidden = !sinks.length;
    $('conflict-hint').textContent = conflicts.size
      ? 'Красная рамка в 2D и 3D показывает, где возможны помехи. Модулей с риском: '+conflicts.size+'.'
      : 'Помех при открывании и пересечений со смесителем не найдено.';
    for (const b of document.querySelectorAll('[data-openings]')) {
      b.hidden = !checks.length;
      b.dataset.risk = String(risks > 0);
      b.textContent = risks ? `Проверить открывание · рисков: ${risks}` : 'Проверить открывание';
    }
    const current = checks.find(c => c.m.id === selected);
    $('check-module').hidden = !current;
    $('check-module').dataset.risk = String(!!current?.blocks.length);
    $('check-module').textContent = current?.blocks.length ? 'Может задеть при открывании' : 'Проверить открывание';
  }
  function showCheck(index) {
    if (!checks.length) return;
    checkIndex = (index+checks.length)%checks.length;
    const {m,blocks,drawer,split,radius,reach,frame} = checks[checkIndex];
    const risk = blocks.length > 0, color = risk ? '#bd3618' : '#257744';
    $('check-name').textContent = `${checkIndex+1} / ${checks.length} · ${catalog[m.type][0]} ${m.width} мм`;
    $('check-prev').disabled = $('check-next').disabled = checks.length === 1;
    const leaves = m.type === 'niche' ? 'Дверцы над и под нишей' : split ? 'Две створки' : 'Одна створка';
    const action = drawer ? `Выдвижение ≈ ${radius} мм` : `${leaves} · радиус ≈ ${Math.round(radius)} мм`;
    $('check-result').dataset.risk = String(risk);
    $('check-result').textContent = `${rowNames[m.row]} · ${action}. `+
      (risk ? `Возможная помеха — ${obstacleNames(blocks)}.` : 'В зоне открывания помех не найдено.');
    const svg = $('check-plan');
    drawPlan(svg,false);
    const g = shape('g',{'data-opening':m.id,transform:frame.matrix,stroke:color,'stroke-width':14,fill:color,'fill-opacity':.21});
    const grip = checks[checkIndex].handles[0];
    g.append(shape('rect',{x:0,y:-moduleDepth(m),width:m.width,height:moduleDepth(m),fill:'none','stroke-width':26}));
    if (drawer) {
      g.append(shape('rect',{x:6,y:0,width:m.width-12,height:radius,'stroke-dasharray':'32 14'}));
      if (grip) g.append(shape('rect',{x:grip.start,y:radius,width:grip.end-grip.start,height:reach}));
    } else {
      const d = `M5 0h${radius}A${radius} ${radius} 0 0 1 5 ${radius}Z`;
      const leaf = shape('g',{});
      leaf.append(shape('path',{d}));
      if (grip) leaf.append(shape('rect',{x:5-reach,y:grip.start-5,width:reach,height:grip.end-grip.start}));
      g.append(leaf);
      if (split) {
        const other = leaf.cloneNode(true);
        other.setAttribute('transform',`translate(${m.width} 0) scale(-1 1)`);
        g.append(other);
      }
    }
    svg.append(g);
    for (const b of blocks) svg.append(shape('rect',{x:b.x,y:b.z,width:b.w,height:b.d,fill:'#d43b16','fill-opacity':.32,stroke:'#a32c0d','stroke-width':14}));
    if (!$('opening-check').open) $('opening-check').showModal();
  }
  const svgNS = 'http://www.w3.org/2000/svg';
  function shape(tag, attrs, text) {
    const el = document.createElementNS(svgNS,tag);
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
    if (text) el.textContent = text;
    return el;
  }
  function drawPlan(svg, interactive) {
    svg.setAttribute('viewBox',[-280,-320,state.width+560,state.depth+640].join(' '));
    svg.replaceChildren();
    const rect = (x,y,w,h,attrs) => shape('rect',{x,y,width:w,height:h,...attrs});
    const text = (x,y,value,attrs={}) => shape('text',{x,y,'text-anchor':'middle','dominant-baseline':'central',fill:'#3d3528','font-family':'Arial,sans-serif','font-size':135,...attrs},value);
    svg.append(rect(-280,-320,state.width+560,state.depth+640,{fill:'#f4f0e8'}));
    svg.append(rect(0,0,state.width,state.depth,{fill:'#fbfaf6'}));
    for (let x=300;x<state.width;x+=300) svg.append(shape('path',{d:'M'+x+' 0 V'+state.depth,stroke:'#e9e3d8','stroke-width':9,'pointer-events':'none'}));
    for (let y=300;y<state.depth;y+=300) svg.append(shape('path',{d:'M0 '+y+' H'+state.width,stroke:'#e9e3d8','stroke-width':9,'pointer-events':'none'}));
    const left = sideLength(state,'left'), right = sideLength(state,'right');
    svg.append(shape('path',{d:`M0 ${left} V0 H${state.width} V${right} M0 ${state.depth} H${state.width}`,
      fill:'none',stroke:'#ab9c89','stroke-width':15}));
    if (state.layout === 'island') {
      const r = rows(state).island;
      const top = islandTop(state);
      if (top) svg.append(rect(top.x,top.z,top.w,top.d,{'data-island-worktop':'',fill:'#e3d5bd',stroke:'#796348','stroke-width':14}));
      else svg.append(rect(r.x,r.z,r.end,baseDepth,{fill:'#ede7d9',stroke:'#ab9c89','stroke-width':14,'stroke-dasharray':'32 25'}));
    }
    for (const run of freeWorktops(state)) svg.append(rect(run.x+run.start,run.z-run.d/2,run.end-run.start,run.d,
      {'data-free-worktop':run.ids.join(','),transform:`rotate(${-run.angle} ${run.x} ${run.z})`,
        fill:'#e3d5bd',stroke:'#796348','stroke-width':18,'pointer-events':'none'}));
    svg.append(text(state.width/2,-152,mm.format(state.width)+' мм'),text(state.width/2,state.depth+152,mm.format(state.depth)+' мм в глубину'));
    for (const [x,length] of [[-135,left],[state.width+135,right]]) {
      if (length !== state.depth) svg.append(text(x,length/2,mm.format(length)+' мм',
        {transform:`rotate(-90 ${x} ${length/2})`,'font-size':100}));
    }
    const openings = [];
    for (const f of features(state)) {
      const b = featureBox(state,f,f.depth || 80);
      const g = shape('g',{'data-room-feature':f.type});
      g.append(shape('title',{},featureDescription(f)),
        rect(b.x,b.z,b.w,b.d,{fill:f.type === 'window' ? '#a7cddd' : f.type === 'door' ? '#c6986b' : '#b1afa9',stroke:'#514536','stroke-width':12}),
        text(f.wall === 'left' ? -65 : f.wall === 'right' ? state.width+65 : b.x+b.w/2,
          f.wall === 'back' ? -48 : f.wall === 'front' ? state.depth+48 : b.z+b.d/2,
          f.width+(f.depth ? ' × '+f.depth : ''),{'font-size':80,'paint-order':'stroke',stroke:'#fff','stroke-width':12,
            ...(['left','right'].includes(f.wall) ? {transform:`rotate(-90 ${f.wall === 'left' ? -65 : state.width+65} ${b.z+b.d/2})`} : {})}));
      if (f.type === 'window' || f.type === 'door') {
        g.setAttribute('pointer-events','none');
        openings.push(g);
      } else svg.append(g);
    }
    for (const {x,z} of cornerUnits(state)) {
      const unit = shape('g',{'data-corner-unit':'','aria-label':cornerName});
      unit.append(shape('title',{},cornerName+' · 600 × 600 мм'),
        rect(x+8,z+8,cornerSize-16,cornerSize-16,{rx:17,fill:colors[state.finish.color][1],stroke:'#514536','stroke-width':12}),
        text(x+cornerSize/2,z+cornerSize/2,'У',{'font-size':86,'font-weight':700}));
      svg.append(unit);
    }
    const list = [...state.modules].sort((a,b) => Number(category(a) === 'upper')-Number(category(b) === 'upper'));
    for (const m of list) {
      const [,kind,,,,symbol] = catalog[m.type];
      const name = moduleName(m,state.finish);
      const depth = moduleDepth(m);
      const below = kind === 'upper' ? list.filter(other => category(other) === 'lower' &&
        other.row === m.row && other.start < m.start+m.width && other.start+other.width > m.start) : [];
      const shallowest = Math.min(...below.map(moduleDepth));
      // Keep the dashed outline at full depth, but leave a selectable band for the base.
      const band = shallowest-depth < 140 ? Math.floor(shallowest/2) : depth;
      const b = box(state,m,band);
      const active = interactive && m.id === selected;
      const g = shape('g',interactive ? {'data-module':m.id,role:'button',tabindex:0,'aria-pressed':String(active),'aria-label':name+', '+shownWidth(m)+' мм, '+rowNames[m.row]} : {});
      g.append(shape('title',{},name+' · '+shownWidth(m)+' мм'));
      const border = {rx:17,stroke:active ? '#8c5520' : '#514536','stroke-width':active ? 27 : 12,
        ...(kind === 'upper' ? {'stroke-dasharray':'32 17'} : {})};
      const fill = colors[frontFinish(m,state.finish).color][1];
      if (m.pose) {
        const a = oriented(state,m);
        g.append(rect(a.x-a.w/2+8,a.z-a.d/2+8,a.w-16,a.d-16,{...border,fill,transform:`rotate(${-m.pose.angle} ${a.x} ${a.z})`}));
      } else if (m.angle) {
        const cx = b.x+b.w/2, cz = b.z+b.d/2;
        g.append(rect(b.x,b.z,b.w,b.d,{fill:'transparent'}));
        g.append(rect(cx-m.length/2+8,cz-367,m.length-16,734,{...border,fill,transform:`rotate(${-m.angle} ${cx} ${cz})`}));
      } else g.append(rect(b.x+8,b.z+8,b.w-16,b.d-16,{...border,fill}));
      if (m.pose) {
        const a = oriented(state,m);
        const front = shape('rect',{x:a.x-a.w/2+40,y:a.z+a.d/2-48,width:a.w-80,height:32,
          fill:'#8c5520','data-front':'','pointer-events':'none'});
        const transform = shape('g',{transform:`rotate(${-m.pose.angle} ${a.x} ${a.z})`});
        transform.append(front);
        g.append(transform);
      } else if (m.turn) {
        const front = frontFrame(state,m).world(40,-48,shownWidth(m)-80,32);
        g.append(rect(front.x,front.z,front.w,front.d,{fill:'#8c5520','data-front':'','pointer-events':'none'}));
      }
      if (!m.pose && band < depth) {
        const actual = box(state,m,depth);
        g.append(rect(actual.x+8,actual.z+8,actual.w-16,actual.d-16,{...border,fill:'none','pointer-events':'none'}));
      }
      g.append(rect(b.x+b.w/2-69,b.z+b.d/2-57,138,114,{fill:'#fffbeb',rx:26,opacity:.9,'pointer-events':'none'}));
      g.append(text(b.x+b.w/2,b.z+b.d/2,symbol,{'font-size':86,'font-weight':700,'pointer-events':'none'}));
      const horizontal = rows(state)[m.row]?.axis !== 'z';
      g.append(text(horizontal ? b.x+b.w/2 : b.x+b.w*.73,horizontal ? b.z+b.d*.82 : b.z+b.d/2+130,String(shownWidth(m)),{'font-size':69,'pointer-events':'none',fill:'#28231c',stroke:'#fffbeb','stroke-width':13,'paint-order':'stroke',
        ...(horizontal && band < 300 ? {transform:`translate(${Math.min(m.width*.28,150)} ${-band*.32})`} : {})}));
      if (interactive && display.conflicts && conflicts.has(m.id)) {
        const reason = conflicts.get(m.id);
        g.setAttribute('aria-label',g.getAttribute('aria-label')+'. '+reason);
        g.querySelector('title').textContent += ' · '+reason;
        const cx = m.row === 'left' ? b.x+b.w-70 : b.x+70;
        const cy = horizontal && m.row !== 'island' ? b.z+b.d-70 : b.z+70;
        const mark = shape('g',{'data-conflict':m.id,'pointer-events':'none'});
        mark.append(rect(b.x+16,b.z+16,b.w-32,b.d-32,{rx:14,fill:'#ef411b','fill-opacity':.18,stroke:'#bd3618','stroke-width':24}),
          shape('circle',{cx,cy,r:69,fill:'#bd3618',stroke:'white','stroke-width':10}),
          text(cx,cy,'!',{fill:'white','font-size':110,'font-weight':700}));
        g.append(mark);
      }
      svg.append(g);
    }
    svg.append(...openings);
    const positions = [];
    const marks = (state.utilities ?? []).map(u => {
      const {wall,start} = u;
      const [anchorX,anchorY] = {back:[start,0],front:[start,state.depth],left:[0,start],right:[state.width,start]}[wall];
      const step = 150;
      const free = (x,y) => positions.every(([px,py]) => (x-px)**2+(y-py)**2 >= step**2);
      let position = [anchorX,anchorY];
      if (!free(...position)) {
        let closest = Infinity;
        for (let x=0;x<=state.width;x+=step) {
          for (let y=0;y<=state.depth;y+=step) {
            const distance = (x-anchorX)**2+(y-anchorY)**2;
            if (distance >= closest || !free(x,y)) continue;
            closest = distance;
            position = [x,y];
          }
        }
      }
      positions.push(position);
      const [x,y] = position;
      const [label,symbol,fill] = utilityTypes[u.type];
      const mark = shape('g',{'data-utility':u.type,'aria-label':label,'pointer-events':'none'});
      mark.append(shape('title',{},utilityDescription(u)),shape('circle',{cx:x,cy:y,r:65,fill,stroke:'#fff','stroke-width':13}),
        text(x,y,symbol,{fill:'#fff','font-size':84,'font-weight':700}));
      if (x !== anchorX || y !== anchorY) svg.append(shape('line',{x1:anchorX,y1:anchorY,x2:x,y2:y,
        stroke:'#766d60','stroke-width':12,'pointer-events':'none'}));
      return mark;
    });
    svg.append(...marks);
    if (interactive) drawPlacementPreview(svg);
    if (interactive) drawMeasurement();
  }
  function planPoint(e) {
    const svg = $('plan');
    return new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  }
  function drawMeasurement() {
    const svg = $('plan');
    svg.querySelector('[data-measurement]')?.remove();
    if (!measuring) return;
    const {points:[a,b],cursor} = measuring;
    $('measure-result').textContent = !a ? 'Укажите первую точку на плане.' : !b ? 'Укажите вторую точку.' :
      'Расстояние: '+mm.format(Math.round(Math.hypot(b.x-a.x,b.y-a.y)))+' мм. Укажите точку для нового замера.';
    const mark = shape('g',{'data-measurement':'','pointer-events':'none',fill:'#67499b',stroke:'white','stroke-width':12});
    if (b) mark.append(shape('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:'#67499b','stroke-width':20}));
    for (const p of measuring.points) mark.append(shape('circle',{cx:p.x,cy:p.y,r:42}));
    if (cursor) mark.append(shape('path',{d:`M${cursor.x-65} ${cursor.y}h130 M${cursor.x} ${cursor.y-65}v130`,
      stroke:'#67499b','stroke-width':20}));
    svg.append(mark);
  }
  function measurePoint(point) {
    measuring.points = measuring.points.length === 1 ? [...measuring.points,point] : [point];
    drawMeasurement();
  }
  function stopMeasurement() {
    if (!measuring) return;
    measuring = null;
    $('measure-plan').setAttribute('aria-pressed','false');
    $('measure-guide').hidden = true;
    $('viewport').classList.remove('measuring');
    const plan = $('plan');
    if (plan.contains(document.activeElement) || document.activeElement === $('cancel-measure')) $('measure-plan').focus({preventScroll:true});
    plan.removeAttribute('tabindex');
    plan.removeAttribute('aria-describedby');
    drawMeasurement();
  }
  function startMeasurement() {
    setPlacement();
    stopWall();
    notify('');
    closeEditor(true);
    setView('2d');
    measuring = {points:[],cursor:{x:Math.round(state.width/2),y:Math.round(state.depth/2)}};
    $('measure-plan').setAttribute('aria-pressed','true');
    $('measure-guide').hidden = false;
    $('viewport').classList.add('measuring');
    const plan = $('plan');
    plan.setAttribute('tabindex','0');
    plan.setAttribute('aria-describedby','measure-instructions');
    plan.focus({preventScroll:true});
    drawMeasurement();
  }
  let wallDrag;
  function stopWall() {
    $('wall-guide').hidden = true;
    $('draw-wall').setAttribute('aria-pressed','false');
    if (wallDrag) wallDrag.preview.remove();
    wallDrag = null;
  }
  function startWall() {
    stopMeasurement();
    setPlacement();
    stopWall();
    if (features(state).length >= 12) return announce('В комнате уже 12 элементов. Сначала удалите один.');
    closeEditor();
    deselect();
    setTab('room');
    setView('2d');
    $('wall-guide').hidden = false;
    $('draw-wall').setAttribute('aria-pressed','true');
    $('auto-wall').focus({preventScroll:true});
    $('viewport').scrollIntoView({block:'nearest'});
  }
  function installWalls() {
    const svg = $('plan');
    const snap = n => Math.round(n/50)*50;
    $('draw-wall').onclick = startWall;
    $('auto-wall').onclick = () => addFeature('partition');
    $('cancel-wall').onclick = stopWall;
    document.addEventListener('keydown',e => { if (e.key === 'Escape') stopWall(); });
    svg.addEventListener('pointerdown',e => {
      if ($('wall-guide').hidden || !e.isPrimary || e.button !== 0 || drag || wallDrag) return;
      const {x,y} = planPoint(e);
      const sides = {back:Math.abs(y),front:Math.abs(state.depth-y),left:Math.abs(x),right:Math.abs(state.width-x)};
      const wall = Object.keys(sides).sort((a,b) => sides[a]-sides[b])[0];
      const start = snap((['left','right'].includes(wall) ? y : x)-50);
      if (sides[wall] > 300 || start < 0 || start+100 > wallLength(state,wall)) {
        notify('Начните на линии одной из стен.');
        return;
      }
      const preview = shape('g',{'pointer-events':'none'});
      svg.append(preview);
      const part = {type:'partition',wall,start,width:100,height:state.height,sill:0,depth:0};
      wallDrag = {id:e.pointerId,part,preview};
      svg.setPointerCapture(e.pointerId);
    });
    function update(e) {
      const {part,preview} = wallDrag;
      const {x,y} = planPoint(e);
      const length = {back:y,front:state.depth-y,left:x,right:state.width-x}[part.wall];
      const max = ['left','right'].includes(part.wall) ? state.width : state.depth;
      part.depth = clamp(snap(length),0,max);
      const b = featureBox(state,part,part.depth);
      const next = {...state,features:[...features(state),part]};
      const fits = fitsWithoutMovingModules(next);
      const color = fits ? '#387346' : '#ac3329';
      preview.replaceChildren(shape('rect',{x:b.x,y:b.z,width:b.w,height:b.d,fill:color,opacity:.8}),
        shape('text',{x:b.x+b.w/2,y:b.z+b.d/2,fill:color,'text-anchor':'middle','font-size':120,
          'paint-order':'stroke',stroke:'white','stroke-width':30},part.depth+' мм'));
      return fits ? next : null;
    }
    svg.addEventListener('pointermove',e => {if (wallDrag?.id === e.pointerId) update(e);});
    svg.addEventListener('pointerup',e => {
      if (wallDrag?.id !== e.pointerId) return;
      const next = update(e);
      wallDrag.preview.remove();
      wallDrag = null;
      if (!next) {
        notify('Не хватает места. Проведите от свободной стены не менее 100 мм.');
        return;
      }
      stopWall();
      commit(next);
      announce('Перегородка добавлена. Размеры можно изменить в разделе «Стены, проёмы и препятствия».');
    });
    svg.addEventListener('lostpointercapture',e => {if (wallDrag?.id === e.pointerId) stopWall();});
  }
  function installStudioGestures() {
    const studio = $('studio');
    // WebKit can emit a native gesture even when the canvas owns the touches.
    const guard = e => {
      if (e.cancelable && (!e.touches || e.touches.length > 1)) e.preventDefault();
    };
    for (const name of ['touchstart','touchmove','gesturestart','gesturechange']) {
      studio.addEventListener(name,guard,{capture:true,passive:false});
    }
    studio.addEventListener('pointerdown',e => {
      if (e.pointerType !== 'touch' || e.isPrimary) return;
      if (wallDrag) stopWall();
      if (drag) cancelDrag();
    },true);
  }
  function cancelDrag() {
    const old = drag;
    drag = null;
    if (!old.moved || old.module == null) return;
    state = old.snapshot;
    dragMessage();
    drawPlan($('plan'),true);
  }
  function dragMessage(result) {
    const el = $('drag-feedback');
    const message = result?.block || (result?.snap ? 'Привязка к краю · до 150 мм' :
      result?.candidate ? mountingWarning(state,result.candidate) || 'Свободное размещение' : '');
    if (el.textContent !== message) el.textContent = message;
    el.hidden = !message;
  }
  function installDrag() {
    const svg = $('plan');
    svg.addEventListener('pointerdown',(e) => {
      if (!$('wall-guide').hidden || !e.isPrimary || e.button !== 0 || drag) return;
      if (measuring) {
        const p = planPoint(e);
        const point = {x:Math.round(clamp(p.x,0,state.width)),y:Math.round(clamp(p.y,0,state.depth))};
        measuring.cursor = point;
        measurePoint(point);
        return;
      }
      if (placement) {
        const p = planPoint(e);
        placeAt(p.x,p.y,'choose');
        return;
      }
      const target = display.review ? null : e.target.closest('[data-module]');
      if (!target && e.pointerType !== 'touch') {deselect();return;}
      const id = Number(target?.dataset.module);
      const m = state.modules.find((item) => item.id === id);
      drag = {id:e.pointerId,clientX:e.clientX,clientY:e.clientY,moved:false};
      svg.setPointerCapture(e.pointerId);
      if (e.pointerType !== 'touch') select(id,false);
      if (m?.locked) {drag.locked = m.id;announce(lockedMessage);}
      else if (m) Object.assign(drag,{transform:svg.getScreenCTM().inverse(),module:m.id,from:m.start,snapshot:copy(state)});
    });
    svg.addEventListener('pointermove',(e) => {
      if (placement && e.pointerType === 'mouse') {
        const p = planPoint(e);
        placeAt(p.x,p.y);
        return;
      }
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX-drag.clientX, dy = e.clientY-drag.clientY;
      if (!drag.moved && Math.hypot(dx,dy) < 7) return;
      drag.moved = true;
      if (drag.module == null) return;
      const m = drag.snapshot.modules.find((item) => item.id === drag.module);
      state = drag.snapshot;
      const p = new DOMPoint(dx,dy,0,0).matrixTransform(drag.transform);
      const delta = rows(state)[m.row]?.axis === 'z' ? p.y : p.x;
      const at = new DOMPoint(e.clientX,e.clientY).matrixTransform(drag.transform);
      const center = oriented(state,m);
      const result = resolveMove(state,m,center.x+p.x,center.z+p.y,delta,{x:at.x,z:at.y});
      drag.block = result.block;
      state = result.next || state;
      drawPlan(svg,true);
      if (result.candidate) drawPlacementPreview(svg,result.candidate,!!result.block);
      dragMessage(result);
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (e.type !== 'pointerup') return cancelDrag();
      const old = drag;
      drag = null;
      dragMessage();
      if (old.module == null) {
        if (old.locked != null) select(old.locked,!old.moved);
        else if (!old.moved) deselect();
      } else if (!old.moved) select(old.module,true);
      else {
        if (e.pointerType === 'touch') select(old.module,false);
        const row = state.modules.find(m => m.id === old.module)?.row;
        if (old.block) {drawPlan(svg,true);announce(old.block);}
        else {
          commit(state,old.snapshot);
          const m = state.modules.find(m => m.id === old.module);
          const warning = m && mountingWarning(state,m);
          if (warning) announce(warning);
          else if (row !== old.snapshot.modules.find(m => m.id === old.module)?.row) announce('Шкаф перенесён: '+rowNames[row]+'.');
        }
      }
    };
    for (const name of ['pointerup','pointercancel','lostpointercapture']) svg.addEventListener(name,end);
    svg.addEventListener('keydown',(e) => {
      if (measuring) {
        const delta = {ArrowLeft:[-50,0],ArrowRight:[50,0],ArrowUp:[0,-50],ArrowDown:[0,50]}[e.key];
        if (!delta && e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (delta) {
          const {x,y} = measuring.cursor;
          measuring.cursor = {x:clamp(x+delta[0],0,state.width),y:clamp(y+delta[1],0,state.depth)};
          drawMeasurement();
        } else measurePoint(measuring.cursor);
        return;
      }
      const target = e.target.closest('[data-module]');
      if (!target || !['Enter',' ','ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const id = Number(target.dataset.module);
      select(id,e.key === 'Enter' || e.key === ' ');
      if (e.key.startsWith('Arrow')) {
        if (current()?.pose && ['ArrowUp','ArrowDown'].includes(e.key)) nudge(0,e.key === 'ArrowUp' ? -50 : 50);
        else nudge(['ArrowLeft','ArrowUp'].includes(e.key) ? -50 : 50);
        svg.querySelector('[data-module="'+id+'"]')?.focus();
      }
    });
  }
  function disable3d(reason = '3D недоступен на этом устройстве. Вы можете продолжить на плане 2D.') {
    setView('2d',reason);
    $('view3d').title = reason;
    $('view3d').disabled = $('view-storage').disabled = true;
  }
  // Pending optional resources must not hold up window.load and native printing.
  const loaded = new Promise(resolve => window.addEventListener('load',resolve,{once:true}));
  const scripts = new Map();
  function loadScript(id,ready) {
    if (scripts.has(id)) return scripts.get(id);
    const loading = loaded.then(() => new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = $(id).href;
      const failed = () => {
        scripts.delete(id);
        script.remove();
        reject(new Error(id));
      };
      script.onload = () => !ready || ready() ? resolve() : failed();
      script.onerror = failed;
      document.head.append(script);
    }));
    scripts.set(id,loading);
    return loading;
  }
  let modelsReady, modelLibrary;
  async function loadModels() {
    $('object-status').textContent = 'Загружаем модели для 3D…';
    try {
      await loadScript('models-script',() => window.THREE?.GLTFLoader);
      const {scene} = await new THREE.GLTFLoader().loadAsync('images/kitchen-models.glb?v=1');
      modelLibrary = new Map(scene.children.map(node => {
        const bounds = new THREE.Box3().setFromObject(node);
        return [node.name,{node,bounds,size:bounds.getSize(new THREE.Vector3())}];
      }));
      $('object-status').textContent = '';
      if (mode === '3d' && view) setView('3d');
    } catch (_) {
      $('object-status').textContent = 'Модели не загрузились. Показана упрощённая кухня. Обновите страницу, чтобы повторить.';
    }
  }
  async function start3d({open,retry = false}) {
    const stayOnPlan = () => { open = false; };
    $('retry-scene').hidden = true;
    $('scene-loading').hidden = false;
    $('scene-loading').textContent = 'Загружаем 3D. План уже можно редактировать.';
    $('view3d').title = 'Загружаем 3D';
    const slow = setTimeout(() => {
      if (!retry) stayOnPlan();
      $('scene-loading').textContent = open ?
        '3D ещё загружается. Если продолжите работу на плане, он останется открытым.' :
        '3D ещё загружается. Продолжайте на плане и включите 3D, когда кнопка станет доступна.';
    },8000);
    document.addEventListener('pointerdown',stayOnPlan,true);
    document.addEventListener('keydown',stayOnPlan,true);
    window.addEventListener('hashchange',stayOnPlan);
    try {
      await Promise.all([
        loadScript('three-script',() => window.THREE?.WebGLRenderer)
          .then(() => loadScript('controls-script',() => window.THREE?.OrbitControls)),
        loadScript('scene-script',() => window.createKitchenScene)
      ]);
      modelsReady ||= loadModels();
      $('view3d').disabled = $('view-storage').disabled = false;
      $('view3d').title = 'Вид 3D';
      if (open) setView('3d');
      else $('plan-tip').textContent = '3D готово. Нажмите «3D», чтобы посмотреть кухню.';
    } catch (_) {
      disable3d('Не удалось загрузить 3D. Продолжайте на плане 2D или повторите загрузку.');
      $('retry-scene').hidden = false;
    } finally {
      clearTimeout(slow);
      $('scene-loading').hidden = true;
      document.removeEventListener('pointerdown',stayOnPlan,true);
      document.removeEventListener('keydown',stayOnPlan,true);
      window.removeEventListener('hashchange',stayOnPlan);
    }
  }
  function make3d() {
    let move;
    const scene = window.createKitchenScene($('scene'),(event) => {
      event.preventDefault();
      disable3d();
    },{
      deselect,
      mobileLayout,
      moveHint:() => moveHintId,
      positionMoveHint,
      placing:() => placement && (category({type:placement}) === 'upper' ? 1.455 : .50),
      place:placeAt,
      cameraChanged(preset) {
        for (const b of document.querySelectorAll('[data-camera]')) b.setAttribute('aria-pressed',String(b.dataset.camera === preset));
      },
      start(id,preview = false) {
        const m = state.modules.find((item) => item.id === id);
        if (!m) return;
        if (display.review) return;
        if (m.locked) {select(id,false);announce(lockedMessage);return;}
        move = {id,preview};
        if (preview) setView('3d');
        else select(id,false);
      },
      move(delta,floor,motion) {
        if (!move) return 0;
        const m = state.modules.find((item) => item.id === move.id);
        if (!m) return 0;
        const a = oriented(state,m), side = rows(state)[m.row]?.axis === 'z';
        const result = resolveMove(state,m,a.x+(motion?.x ?? (side ? 0 : delta)),
          a.z+(motion?.z ?? (side ? delta : 0)),delta,floor);
        const target = result.candidate || (result.next && result.offset == null && result.next.modules.find(n => n.id === move.id));
        move.result = result;
        drawPlacementPreview($('plan'),target,!!result.block);
        dragMessage(result);
        return (result.offset || 0)/1000;
      },
      end(accept) {
        if (!move) return;
        const {id,preview,result} = move;
        move = null;
        view?.setPlacementPreview?.(null);
        drawPlacementPreview($('plan'),null);
        dragMessage();
        if (preview && mode === '3d') {
          if (accept) select(id,false);
          else setView('3d');
        }
        if (accept && result?.next) {
          commit(result.next);
          const warning = current() && mountingWarning(state,current());
          if (warning) announce(warning);
        } else if (accept && result?.block) announce(result.block);
      }
    });
    return {
      setCamera:scene.setCamera,
      async exportModel(format) {
        await modelsReady;
        if (mode !== '3d' || sceneUpdate || move) this.draw();
        return scene.exportModel(format);
      },
      refresh:scene.refresh,
      moveCamera:scene.moveCamera,
      placeAtPointer:scene.placeAtPointer,
      setPlacementPreview:scene.setPlacementPreview,
      snapshot() {
        if (mode !== '3d' || sceneUpdate || move) this.draw();
        return scene.snapshot();
      },
      draw() {
        const s = state;
        const numbers = new Map(specList(s).map((m,i) => [m.id,i+1]));
        const parts = s.modules.map((m) => {
          const kind = category(m), depth = moduleDepth(m);
          const b = box(s,m,depth);
          const storage = own(shelfDefaults,m.type) ? {shelves:shelfCount(m),open:openTypes.has(m.type)} :
            ['wineBase','wineUpper'].includes(m.type) ? {wineColumns:wineColumns(m)} : {};
          const front = frontFinish(m,s.finish);
          const profile = solidFrontArea(m,s.finish) ? front.profile : 'plain';
          return {...m,...storage,kind,profile,number:numbers.get(m.id),
            conflict:display.conflicts && conflicts.has(m.id),front:{...front,tint:colors[front.color][1]},
            x:(b.x+b.w/2)/1000,z:(b.z+b.d/2)/1000,width:m.width/1000,depth:depth/1000,height:moduleHeight(m)/1000};
        });
        const front = colors[s.finish.color][1];
        const top = islandTop(s);
        const worktop = top && Object.fromEntries(Object.entries(top).map(([k,v]) => [k,v/1000]));
        scene.build({...s,...display,modelLibrary,inside:$('inside').getAttribute('aria-pressed') === 'true' || !!display.hide.facades,
          features:features(s),islandWorktop:worktop,freeWorktops:freeWorktops(s),walls:{left:sideLength(s,'left'),right:sideLength(s,'right')}},parts,{
          front,wall:finishes.wall[s.finish.wall][1],
          top:finishes.worktop[s.finish.worktop][2],handle:finishes.handles[s.finish.handles][2],
          plinth:s.finish.plinth === 'color' ? front : s.finish.plinth === 'black' ? '#242423' : '#b7b7b2'
        },move?.id ?? selected,cornerUnits(s).map(({x,z}) => ({x:x/1000,z:z/1000,size:cornerSize/1000})));
      }
    };
  }
  function setView(next, message, focus = false) {
    if (next === '3d') {stopWall();stopMeasurement();}
    mode = next;
    if (next === '3d') $('move-hint').hidden = true;
    $('studio').classList.toggle('is-3d',next === '3d');
    $('fullscreen').hidden = !document.fullscreenEnabled || (next !== '3d' && document.fullscreenElement !== $('studio'));
    $('plan').toggleAttribute('hidden',next !== '2d');
    $('scene').hidden = next !== '3d';
    $('camera-tools').hidden = next !== '3d';
    $('dimensions').hidden = next !== '3d';
    $('view2d').setAttribute('aria-pressed',String(next === '2d'));
    $('view3d').setAttribute('aria-pressed',String(next === '3d'));
    $('plan-tip').textContent = message || (next === '2d' ? 'Нажмите на модуль, чтобы открыть его настройки, или перетащите его на свободное место.' : 'Нажмите на модуль или перетащите его на свободное место. Потяните за свободную область для вращения.');
    if (message && !$('onboarding').offsetHeight) notify(message);
    clearTimeout(sceneUpdate);
    if (next !== '3d') {positionPlanMoveHint();return;}
    sceneUpdate = setTimeout(() => {
      sceneUpdate = 0;
      try {
        view ||= make3d();
        view.draw();
        if (focus) view.moveCamera('focus');
      } catch (_) {
        disable3d();
      }
    },0);
  }
  const modulePrice = m => m.type === 'table' ? Math.round(catalog.table[4]*tableLength(m)/600) :
    Math.round(catalog[m.type][4]*real(m).width/600*
    (moduleHeight(m)/standardHeight(m))*(moduleDepth(real(m))/standardDepth(m)))+storagePrice(m);
  const handleCount = m => openTypes.has(m.type) || ['drying','bar','microwave','appliance','wine','oven','ovenOnly','radius'].includes(m.type) ? 0 :
    m.type === 'drawers4' ? 4 : ['drawers2','niche','lift'].includes(m.type) ? 2 : m.type === 'cornerUpper' ? 1 :
    m.type === 'drawers' ? 3 : m.type === 'fridge' || (m.width >= 600 && !['dishwasher','hood'].includes(m.type)) ? 2 : 1;
  const specList = (project = state) => [...Object.keys(rows(project)),'free'].flatMap(row =>
    project.modules.filter(m => m.row === row).sort((a,b) => a.start-b.start));
  function price(corners,finish = state.finish) {
    const p = {modules:0,facades:0,profile:0,worktop:0,handles:0,plinth:0};
    const top = islandTop(state);
    const worktopRate = finishes.worktop[finish.worktop][1];
    function addFinishes(width,kind,type,sharedTop = false,m) {
      const hasFront = !openTypes.has(type) && !['drying','bar','radius'].includes(type);
      if (hasFront) p.facades += Math.round(width*finishes.facade[m?.front?.facade ?? finish.facade][1]*(m ? moduleHeight(m)/standardHeight(m) : 1));
      if (kind === 'lower' && !sharedTop) p.worktop += Math.round(width*worktopRate*(m ? moduleDepth(m)/baseDepth : 1));
      if (kind !== 'upper' && type !== 'bar') p.plinth += Math.round(width*finishes.plinth[finish.plinth][1]);
    }
    for (const corner of corners) {
      p.modules += catalog.base[4];
      addFinishes(cornerSize/1000,'lower');
    }
    for (const placed of state.modules) {
      const m = real(placed), width = m.width/1000;
      if (standalone(m,finish)) continue;
      p.modules += modulePrice(m);
      p.profile += Math.round(solidFrontArea(m,finish)*finishes.profile[frontFinish(m,finish).profile][1]);
      if (category(m) === 'furniture') continue;
      addFinishes(width,category(m),m.type,top && m.row === 'island',m);
      p.handles += finishes.handles[finish.handles][1]*handleCount(m);
    }
    if (top) p.worktop += Math.round(top.w*worktopRate/1000);
    p.total = Object.values(p).reduce((a,b) => a+b,0);
    return p;
  }
  const tierFields = ['facade','worktop','handles','plinth'];
  function tierFinish(index,project = state) {
    const group = samples[project.sample]?.group ?? (project.modules.some(m => m.type === 'freeFridge') ? 0 : 1);
    const preset = sampleProject(sampleIds[group][index]).finish;
    const finish = {...project.finish};
    for (const key of tierFields) finish[key] = preset[key];
    return finish;
  }
  function tierComparison(corners) {
    if (!state.modules.some(m => category(m) !== 'furniture' && !standalone(m,state.finish))) return [];
    return tiers.map((name,index) => {
      const finish = tierFinish(index);
      const active = tierFields.every(k => finish[k] === state.finish[k]);
      const details = tierFields.map(k => {
        const label = finishes[k][finish[k]][0];
        return ['plinth','handles'].includes(k) ? labels[k]+': '+label : label;
      });
      const restoresSample = !active && samples[state.sample]?.tier === index &&
        sampleCode({...state,finish}) === sampleCode(sampleProject(state.sample));
      return {name,active,details,restoresSample,total:price(corners,finish).total};
    });
  }
  function installTiers() {
    for (const list of document.querySelectorAll('.tier-options')) {
      tiers.forEach((name,index) => {
        const card = button('',{'data-tier':index},() => commit({...state,finish:tierFinish(index)}));
        card.append(element('b',name),element('strong'),element('small'),element('span'));
        list.append(card);
      });
    }
  }
  function renderTiers(options,ref,currentTotal) {
    const customMaterial = state.modules.some(m => m.front?.facade && solidFrontArea(m,state.finish));
    const materialNote = 'Индивидуальные материалы фасадов сохраняются и учтены во всех ценах.';
    for (const panel of [$('estimate-tiers'),$('finish-tiers')]) {
      panel.hidden = !options.length;
      if (panel.hidden) continue;
      const active = options.find(option => option.active);
      const compact = panel.id === 'finish-tiers';
      for (const card of panel.querySelectorAll('[data-tier]')) {
        const option = options[card.dataset.tier];
        const details = option.details.join(' · ');
        const delta = option.total-currentTotal;
        card.setAttribute('aria-pressed',String(option.active));
        card.title = customMaterial ? details+'. '+materialNote : details;
        card.querySelector('strong').textContent = '≈ '+money.format(option.total);
        card.querySelector('small').textContent = compact ? option.details[0] : details;
        card.querySelector('span').textContent = option.active ? 'Выбрано' :
          option.restoresSample ? 'Образец '+ref.price :
          delta === 0 ? 'Та же цена' : (delta > 0 ? '+' : '−')+money.format(Math.abs(delta));
      }
      const status = ref?.unchanged
        ? 'Цена образца без правок — '+ref.price+'. Разница выше рассчитана по модулям, а не от цены образца.'
        : (active ? 'Выбрано: '+active.name : 'Своя отделка')+' · ≈ '+money.format(currentTotal)+
          (compact ? '' : '. Разница указана относительно текущей отделки.');
      panel.querySelector('.tier-status').textContent = customMaterial ? status+'. '+materialNote : status;
    }
  }
  const labels = {modules:'Модули',facades:'Доплата за фасады',worktop:'Столешница',handles:'Ручки',plinth:'Цоколь',floor:'Пол',wall:'Стены',backsplash:'Фартук',lighting:'Подсветка',cornice:'Карниз',basin:'Мойка',tap:'Смеситель',extractor:'Вытяжка',rail:'Рейлинг',total:'Ориентир'};
  function tapConflict(m) {
    if (m.pose) return !!freeTapBlocker(state,m);
    return m.type === 'sink' && !gaps(state,m,{keepLegacy:true}).some(([a,b]) => m.start >= a && m.start <= b);
  }
  function sampleCode(project) {
    const modules = project.modules.map(m => ({
      ...m,
      prop:undefined,
      locked:undefined,
      shelves:m.shelves === standardShelves(m,project.finish) ? undefined : m.shelves,
      front:solidFrontArea(m,project.finish) ? m.front : undefined
    }));
    const finish = {...project.finish};
    for (const key of ['lowerDepth','upperDepth','pendant']) finish[key] = initial.finish[key];
    for (const [key,type] of Object.entries({tableStyle:'table',stoolStyle:'stool',basin:'sink',tap:'sink'})) {
      if (!modules.some(m => m.type === type)) finish[key] = initial.finish[key];
    }
    return projectCode({...project,notes:undefined,finish,modules});
  }
  function sampleReference() {
    const sample = samples[state.sample];
    if (!sample) return null;
    const original = sampleProject(state.sample);
    return {
      unchanged:sampleCode(state) === sampleCode(original),
      name:`${sampleGroups[sample.group]} · ${tiers[sample.tier]} · ${mm.format(original.width)} мм`,
      spec:sample.spec,
      price:'от '+money.format(sample.from)
    };
  }
  function summary(forLead = false) {
    const fit = ['Фасады: '+finishes.facade[state.finish.facade][0]+', '+colors[state.finish.color][0],
      'Верхние фасады: '+finishes['upper-facade'][state.finish['upper-facade']][0],
      'Рисунок фасадов: '+finishes.profile[state.finish.profile][0],
      ...['worktop','handles','plinth','floor','wall','backsplash','lighting','cornice','basin','tap','extractor','rail'].map((k) => labels[k]+': '+finishes[k][state.finish[k]][0]),
      'Подвесы: '+finishes.pendant[state.finish.pendant][0],
      ...['table','stool'].filter(type => state.modules.some(m => m.type === type)).map(type =>
        catalog[type][0]+': '+finishes[type+'Style'][state.finish[type+'Style']][0]),
      ...(state.finish.grip === 'vertical' && !['gola','push'].includes(state.finish.handles) ? ['Ориентация ручек: вертикально'] : []),
      ...(state.finish.plinthHeight !== '100' ? ['Высота цоколя: '+state.finish.plinthHeight+' мм'] : []),
      ...(state.finish.topThickness !== '38' ? ['Толщина столешницы: '+state.finish.topThickness+' мм'] : []),
      ...(state.finish.board !== '18' ? ['Толщина ДСП: '+state.finish.board+' мм'] : []),
      ...(state.finish.lightRail !== 'none' ? ['Световая рейка: в цвет фасадов'] : []),
      ...(state.finish.corpus !== 'facade' ? ['Корпус: '+finishes.corpus[state.finish.corpus][0]] : []),
      ...(state.finish.edge !== 'same' ? ['Кромка столешницы: '+finishes.edge[state.finish.edge][0].toLowerCase()] : [])];
    const modules = [...Object.keys(rows(state)),'free'].flatMap((row) => {
      const parts = state.modules.filter((m) => m.row === row).sort((a,b) => a.start-b.start);
      const descriptions = parts.map(m =>
        `${moduleName(m,state.finish)} ${shownWidth(m)} × ${moduleHeight(m)} × ${shownDepth(m)} мм (${m.pose ? positionText(m) : 'позиция '+m.start+' мм'})`+
        (mountingWarning(state,m) ? ' · '+mountingWarning(state,m) : '')+
        (m.prop ? ' · на столешнице: '+props[m.prop] : '')+
        (m.angle || m.turn ? ` · повёрнут на ${m.angle || m.turn}°` : '')+
        (m.front && solidFrontArea(m,state.finish) ? ' · фасад: '+Object.entries(frontFinish(m,state.finish)).map(([k,v]) => cabinetFinishes[k][v][0]).join(', ') : '')+
        (own(shelfDefaults,m.type) ? ' · '+storageSpec(m) :
          ['wineBase','wineUpper'].includes(m.type) ? ` · мест для бутылок: ${wineColumns(m)*6}` : ''));
      if (!parts.length) return [];
      return (forLead ? descriptions : [descriptions.join(', ')]).map(text => rowNames[row]+': '+text);
    });
    const corners = cornerUnits(state);
    if (corners.length) modules.push(cornerName+' 600 × 600 мм: '+corners.length+' шт.');
    const wallSpecs = ['left','right'].filter(wall => sideLength(state,wall) !== state.depth)
      .map(wall => wallNames[wall]+': '+sideLength(state,wall)+' мм');
    if (state.modules.some(tapConflict)) wallSpecs.push($('clearance-warning').textContent);
    const ref = sampleReference();
    const origin = ref ? [(ref.unchanged ? 'Образец салона: ' : 'Изменённый проект на основе образца: ')+ref.name+' · '+ref.spec] : [];
    if (ref && !ref.unchanged) origin.push('Цена исходного образца: '+ref.price+' (не входит в расчёт)');
    const options = tierComparison(corners);
    if (options.length && !ref?.unchanged) {
      origin.push('Комплектация: '+(options.find(option => option.active)?.name ?? 'Своя отделка'));
      origin.push('Сравнение по модулям: '+options.map(option => option.name+' ≈ '+money.format(option.total)).join(' · '));
    }
    const total = ref?.unchanged ? 'Цена образца: '+ref.price : 'Ориентир: '+money.format(price(corners).total);
    const room = layouts[state.layout]+', '+state.width+' × '+state.depth+' × '+state.height+' мм';
    const lines = [room,...origin,...wallSpecs,...features(state).map(featureDescription),
      ...(state.utilities ?? []).map(utilityDescription),...fit,...modules,...(state.notes ?? []).map(n => 'Комментарий: '+n),total];
    if (!forLead) return lines.join('\n');
    const overview = [room, ...origin.filter(line => !line.startsWith('Сравнение по модулям:')),
      'Модулей: '+(state.modules.length+corners.length),total].join('\n');
    let details = '';
    for (const line of lines) {
      if (details.length+line.length+1 > 5900) {
        details += 'Полная спецификация — по ссылке на проект.';
        break;
      }
      details += line+'\n';
    }
    return {overview,details,code:projectCode()};
  }
  function renderEstimate(ref) {
    const corners = cornerUnits(state);
    const p = price(corners);
    renderTiers(tierComparison(corners),ref,p.total);
    const room = element('p',layouts[state.layout]+' · '+state.width+' × '+state.depth+' × '+state.height+' мм · модулей: '+(state.modules.length+corners.length)+
      (corners.length ? ' (угловых: '+corners.length+')' : ''),{class:'spec'});
    const dl = element('dl','',{class:'breakdown'});
    $('profile-cost').textContent = p.profile ? 'За рисунок глухих фасадов: +'+money.format(p.profile) :
      state.finish.profile === 'plain' ? 'Без доплаты за рисунок' : 'В проекте нет подходящих глухих фасадов';
    for (const [k,value] of Object.entries(p)) {
      if (k === 'profile' && !value) continue;
      const row = element('div','',k === 'total' ? {class:'total'} : {});
      row.append(element('dt',k === 'profile' ? 'Рисунок фасадов' : labels[k]),element('dd',money.format(value)));
      dl.append(row);
    }
    const body = $('estimate-body');
    body.replaceChildren();
    if (ref) {
      const card = element('div','',{class:'sample-reference'});
      card.append(element('b',ref.name),element('div',ref.spec),
        element('strong',(ref.unchanged ? 'Цена образца: ' : 'Исходный образец: ')+ref.price));
      if (!ref.unchanged) card.append('Вы изменили проект. Ниже — отдельный расчёт по модулям, без привязки к цене образца.');
      body.append(card);
    }
    body.append(room);
    if (!ref?.unchanged) body.append(dl);
    $('dock-total').textContent = ref?.unchanged ? ref.price : p.total ? money.format(p.total) : 'Расчёт';
    $('top-total').textContent = ref?.unchanged ? ref.price : '≈ '+money.format(p.total);
  }
  function projectCode(project = state) {
    const {layout,width,depth,height,finish,modules} = project;
    const data = [layout,width,depth,height,finish,modules.map(m => {
      const storage = m.shelves != null || m.divider;
      const sizes = m.height || m.depth || storage ? [moduleHeight(m).toString(36),moduleDepth(m).toString(36)] : [];
      if (storage) sizes.push(m.shelves ?? -1,m.divider ? 1 : 0);
      return [m.id.toString(36),m.type,m.row,m.start.toString(36),m.width.toString(36),...sizes].join(',');
    }).join(';')];
    data.push(project.walls ?? null,features(project).map(({type,wall,start,width,height,sill,depth,automatic,legacyLow}) =>
      [type,wall,start,width,height,sill,depth,!!automatic,...(legacyLow ? [true] : [])]));
    if (project.sample) data.push(!!project.legacyIslandTop,project.sample);
    else if (project.legacyIslandTop) data.push(true);
    const fronts = Object.fromEntries(modules.filter(m => m.front).map(m => [m.id,m.front]));
    if (Object.keys(fronts).length) data[10] = fronts;
    if (project.utilities?.length) data[11] = project.utilities;
    const locked = modules.filter(m => m.locked).map(m => m.id);
    if (locked.length) data[12] = locked;
    const turns = Object.fromEntries(modules.filter(m => m.angle).map(m => [m.id,[m.angle,m.length]]));
    if (Object.keys(turns).length) data[13] = turns;
    const quarters = Object.fromEntries(modules.filter(m => m.turn).map(m => [m.id,m.turn]));
    if (Object.keys(quarters).length) data[14] = quarters;
    if (project.notes?.length) {
      data[15] = project.notes;
      data[16] = {utf8:true};
    }
    const objects = Object.fromEntries(modules.filter(m => m.prop).map(m => [m.id,m.prop]));
    if (Object.keys(objects).length) data[17] = objects;
    const poses = Object.fromEntries(modules.filter(m => m.pose).map(m => [m.id,[m.pose.x,m.pose.z,m.pose.angle]]));
    if (Object.keys(poses).length) data[18] = poses;
    return shareCode(data);
  }
  function projectURL() {
    const url = new URL(location.href);
    url.search = '';
    url.hash = 'project='+projectCode();
    return url.href;
  }
  async function showEstimate() {
    if (document.fullscreenElement === $('studio')) await document.exitFullscreen();
    $('estimate').scrollIntoView();
  }
  function installProjectActions() {
    for (const link of document.querySelectorAll('a[href^="#"]')) {
      link.addEventListener('click',event => {
        if (!pendingImport) return;
        event.preventDefault();
        if (!link.hasAttribute('data-estimate')) $(link.hash.slice(1))?.scrollIntoView();
      });
    }
    $('share').addEventListener('click',async () => {
      const url = projectURL();
      try {
        await navigator.clipboard.writeText(url);
        $('share-fallback').hidden = true;
        $('project-status').textContent = 'Ссылка на проект скопирована. Личные данные в ссылку не входят.';
      } catch (_) {
        $('share-url').value = projectURL();
        $('share-fallback').hidden = false;
        await showEstimate();
        $('share-url').focus();
        $('share-url').select();
        $('project-status').textContent = 'Ссылка готова. Скопируйте её из поля.';
      }
    });
    $('screenshot').addEventListener('click',() => {
      const svg = shape('svg',{xmlns:svgNS});
      drawPlan(svg,false);
      svg.setAttribute('width','1400');
      svg.setAttribute('height','1100');
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'}));
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        const canvas = document.createElement('canvas');
        canvas.width = 1400;
        canvas.height = 1100;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#f4f0e8';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(image,0,0);
        canvas.toBlob((blob) => {
          if (!blob) { $('project-status').textContent = 'Не удалось создать PNG. Используйте печать / PDF.'; return; }
          const file = URL.createObjectURL(blob);
          const link = element('a','',{href:file,download:'plan-kuhni.png'});
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(file),30000);
          $('project-status').textContent = 'План подготовлен для скачивания.';
        },'image/png');
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        $('project-status').textContent = 'Не удалось создать PNG. Используйте печать / PDF.';
      };
      image.src = url;
    });
    const download = saveBlob = (blob,name,message) => {
      const file = URL.createObjectURL(blob);
      const link = element('a','',{href:file,download:name});
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(file),30000);
      $('project-status').textContent = message;
    };
    $('scene-shot').addEventListener('click',async () => {
      let src;
      try {
        if (!$('view3d').disabled) {
          view ||= make3d();
          src = view.snapshot();
        }
      } catch (_) {}
      if (!src) {
        $('project-status').textContent = '3D недоступен. Скачайте план PNG или используйте печать / PDF.';
        return;
      }
      download(await (await fetch(src)).blob(),'kuhnya-3d.png','Вид 3D подготовлен для скачивания.');
    });
    $('spec-file').addEventListener('click',() => {
      const cell = value => '"'+String(value).replace(/"/g,'""')+'"';
      const corners = cornerUnits(state), ref = sampleReference();
      const list = specList();
      const lines = [['№','Ряд','Модуль','Ширина, мм','Высота, мм','Глубина, мм','Позиция, мм','Ориентир, ₽'],
        ...list.map((m,i) => [i+1,rowNames[m.row],moduleName(m,state.finish)+(m.angle || m.turn ? `, повёрнут на ${m.angle || m.turn}°` : ''),shownWidth(m),moduleHeight(m),shownDepth(m),
          m.pose ? positionText(m) : m.start-rows(state)[m.row].start,ref?.unchanged || standalone(m,state.finish) ? '' : modulePrice(m)]),
        ...(corners.length ? [['',cornerName,corners.length+' шт.',600,'',600,'','']] : []),
        [],
        ...summary().split('\n').map(line => [line])];
      download(new Blob(['\ufeff'+lines.map(line => line.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}),
        'specifikaciya-kuhni.csv','Спецификация подготовлена. Файл открывается в Excel.');
    });
    $('save-file').addEventListener('click',() => {
      download(new Blob([JSON.stringify({app:'mb48-kitchen',version:1,project:projectCode()})],{type:'application/json'}),
        'kuhnya-mb48.json','Проект сохранён в файл. Личные данные в файл не входят.');
    });
    $('open-file').addEventListener('click',() => $('project-file').click());
    $('project-file').addEventListener('change',async event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      let code;
      try {
        const data = file.size < 100000 && JSON.parse(await file.text());
        if (data?.app === 'mb48-kitchen' && typeof data.project === 'string' && data.project.length < projectCodeLimit &&
            decodeProject(data.project)) code = data.project;
      } catch (_) {}
      if (!code) {
        $('project-status').textContent = 'Не удалось открыть файл. Выберите файл, сохранённый в этом конструкторе.';
        return;
      }
      if (location.hash === '#project='+code) openLink();
      else location.hash = 'project='+code;
    });
    function preparePrint() {
      const svg = shape('svg',{xmlns:svgNS,role:'img','aria-label':'План кухни'});
      drawPlan(svg,false);
      const visuals = element('div','',{class:'print-visuals'});
      visuals.append(svg);
      try {
        if (!$('view3d').disabled) {
          view ||= make3d();
          const src = view.snapshot();
          if (src) visuals.append(element('img','',{src,alt:'Трёхмерный вид кухни'}));
        }
      } catch (_) {}
      const lines = summary().split('\n').map((line) => element('p',line));
      $('print-plan').replaceChildren(element('h2','Спецификация проекта'),visuals,...lines);
      return visuals.querySelector('img');
    }
    let prepared = false;
    window.addEventListener('beforeprint',() => {if (!prepared) preparePrint();});
    window.addEventListener('afterprint',() => {prepared = false;});
    $('print').addEventListener('click',async () => {
      const buttons = document.querySelectorAll('#print,[data-action=print]');
      const label = $('print').textContent;
      for (const b of buttons) b.disabled = true;
      $('print').textContent = 'Готовим проект…';
      try {
        if (!$('view3d').disabled) {
          await Promise.race([
            Promise.allSettled([...$('materials').children].map(image => image.decode())),
            new Promise(resolve => setTimeout(resolve,1500))
          ]);
        }
        const image = preparePrint();
        if (image) await image.decode().catch(() => image.remove());
        prepared = true;
        window.print();
      } finally {
        prepared = false;
        $('print').textContent = label;
        for (const b of buttons) b.disabled = false;
      }
    });
  }
  async function loadSettings() {
    const retry = $('retry-settings');
    const status = $('lead-status');
    retry.hidden = true;
    status.textContent = 'Загружаем настройки отправки…';
    const waiting = setTimeout(() => {
      status.textContent = 'Настройки ещё загружаются. Можно позвонить в салон: +7 (904) 282-23-76.';
    },8000);
    try {
      await loadScript('settings-script',() => window.contactSettings);
      installLead();
    } catch (_) {
      status.textContent = 'Не удалось загрузить настройки. Позвоните в салон: +7 (904) 282-23-76 или повторите загрузку.';
      retry.hidden = false;
    } finally {
      clearTimeout(waiting);
    }
  }
  function installLead() {
    const form = $('lead-form');
    const status = $('lead-status');
    const submit = $('lead-submit');
    const settings = window.contactSettings || {};
    let endpoint;
    try { endpoint = new URL(settings.requestEndpoint,location.href); } catch (_) {}
    if (settings.requestsEnabled !== true || !settings.consentVersion || !settings.requestEndpoint ||
        endpoint?.origin !== location.origin || !/^https?:$/.test(location.protocol) ||
        /(^|\.)github\.io$/i.test(location.hostname)) {
      status.textContent = 'Онлайн-заявки недоступны. Позвоните в салон: +7 (904) 282-23-76.';
      return;
    }
    submit.disabled = false;
    status.textContent = '';
    let sending = false;
    let lastBody;
    let requestId;
    const channels = [...form.querySelectorAll('[name="channel"]')];
    form.addEventListener('submit',async (event) => {
      event.preventDefault();
      if (sending || !form.reportValidity()) return;
      const fields = form.elements;
      const channel = channels.filter(field => field.checked).map(field => field.value).join(', ');
      if (!channel) {
        status.textContent = 'Выберите хотя бы один способ связи: MAX или звонок.';
        channels[0].focus();
        return;
      }
      const name = fields.name.value.trim();
      const phone = fields.phone.value.trim();
      if (!name) { status.textContent = 'Укажите имя.'; fields.name.focus(); return; }
      if (!/^\+?[0-9 ()\u00a0\u202f-]+$/.test(phone) || !/^[78]\d{10}$/.test(phone.replace(/\D/g,''))) {
        status.textContent = 'Укажите телефон РФ без букв: 11 цифр, начиная с +7 или 8.';
        fields.phone.focus();
        return;
      }
      const project = summary(true);
      if (project.code.length >= projectCodeLimit) {
        status.textContent = 'Ссылка слишком длинная для заявки. Скопируйте ссылку на проект и свяжитесь с салоном.';
        return;
      }
      const body = {name,phone,furniture:'Кухня',channel,project,comment:fields.comment.value.trim(),
        consent:fields.consent.checked,consentVersion:settings.consentVersion,website:fields.website.value};
      const bodyString = JSON.stringify(body);
      if (bodyString !== lastBody || !requestId) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6]&15)|64;
        bytes[8] = (bytes[8]&63)|128;
        const hex = [...bytes].map((n) => n.toString(16).padStart(2,'0')).join('');
        requestId = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
        lastBody = bodyString;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(),20000);
      const disabled = [...fields].map((f) => [f,f.disabled]);
      sending = true;
      disabled.forEach(([field]) => {field.disabled = true;});
      form.setAttribute('aria-busy','true');
      status.textContent = 'Отправляем проект…';
      try {
        const response = await fetch(endpoint.href,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal,body:JSON.stringify({...body,requestId})});
        const answer = await response.json();
        if (!response.ok || answer.ok !== true || answer.requestId !== requestId) {
          status.textContent = !response.ok && typeof answer.message === 'string' ? answer.message : 'Не удалось подтвердить отправку. Данные остались в форме.';
          return;
        }
        status.textContent = 'Проект отправлен. Мы свяжемся с вами.';
        form.reset();
        requestId = null;
      } catch (_) {
        status.textContent = 'Не удалось подтвердить отправку. Данные остались в форме; попробуйте ещё раз или позвоните нам.';
      } finally {
        clearTimeout(timer);
        sending = false;
        form.removeAttribute('aria-busy');
        for (const [field,value] of disabled) field.disabled = value;
      }
    });
  }
  function render() {
    stopWall();
    stopMeasurement();
    if (placementPreview) setPlacement(placement);
    renderChecks();
    drawPlan($('plan'),true);
    const ref = sampleReference();
    renderEditor(ref);
    renderEstimate(ref);
    if (!$('share-fallback').hidden) $('share-url').value = projectURL();
    $('undo').disabled = !undo.length;
    $('redo').disabled = !redo.length;
    if (mode === '3d') setView('3d');
  }
  function installTools() {
    for (const [type,name] of Object.entries(featureNames)) {
      const b = button(name,{'data-build':type},() => {
        $('feature-type').value = type;
        addFeature();
      });
      b.prepend(moduleIcon(type,'construction'));
      $('construction').append(b);
    }
    const icons = {
      undo:'M9 5 3 11l6 6M3 11h11q7 0 7 8',redo:'M15 5l6 6-6 6m6-6H10q-7 0-7 8',
      new:'M14 2H5v20h14V7zM14 2v6h5M8 14h8m-4-4v8',
      folder:'M3 19V5h7l2 3h8v3M3 19l2-8h17l-2 8z',
      link:'M9 15l6-6m-5 0-5 5a4 4 0 0 0 6 6l4-4m-6-8 4-4a4 4 0 0 1 6 6l-4 4',
      print:'M6 8V3h12v5M6 17H2V8h20v9h-4M6 13h12v8H6zM18 10.5h1',
      image:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h1',
      pencil:'M3 21l1-5L17 3l4 4L8 20zM14 6l4 4',
      ruler:'M3 5v14h18V5zM7 5v7m5-7v4m5-4v7',
      inside:'M3 3h18v18H3zM3 9h18M3 15h18M12 9v12',
      screen:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
      room:'M2 11 12 3l10 8m-17-2v12h5v-7h4v7h5V9',
      sliders:'M3 6h5m4 0h9M3 17h9m4 0h5M8 3h4v6H8zm4 11h4v6h-4z',
      modules:'M3 3h18v18H3zM12 3v18M8 10v3m8-3v3',
      paint:'M3 3h15v7H3zm15 3h3v7h-9v3m-1 0h2v6h-2z',
      island:'M2 8h20v3H2zm2 3v9h16v-9M9 11v9m6-9v9',
      oven:'M4 3h16v18H4zM4 9h16m-12-3h1m6 0h1m-9 6h10v6H7z',
      sink:'M2 12h20m-18 0 2 7h12l2-7M8 12V6a3 3 0 0 1 6 0v1',
      chair:'M6 14V4h12v10M4 14h16v3H4zM6 17v4m12-4v4',
      handle:'M3 8h18v4H3zm3 4v4h2v-4m8 0v4h2v-4',
      lamp:'M12 2v5M4 16a8 8 0 0 1 16 0zM10 19q2 4 4 0',
      frame:'M3 4h18v16H3zm4 4h10v8H7z',
      left:'M7 6l-5 5 5 5M2 11c0-6 20-6 20 1 0 4-7 6-12 5',
      right:'M17 6l5 5-5 5m5-5C22 5 2 5 2 12c0 4 7 6 12 5',
      up:'M5 12l7-7 7 7m-7-7v15',down:'M5 12l7 7 7-7m-7 7V4',
      in:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6M7 10h6m-3-3v6',
      focus:'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
      out:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6M7 10h6',
      eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
      projection:'M9 4H5v16h4m6-16h4v16h-4M12 2v20',
      filter:'M3 4h18l-7 9v7l-4-2v-5z',
      layers:'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5'
    };
    for (const el of document.querySelectorAll('[data-icon]')) {
      const svg = shape('svg',{viewBox:'0 0 24 24',class:'icon','aria-hidden':true});
      svg.append(shape('path',{d:icons[el.dataset.icon],fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round'}));
      el.prepend(svg);
    }
    for (const b of $('layouts').children) {
      const paths = {line:'M4 5h34',corner:'M4 20V5h34',u:'M4 20V5h34v15',island:'M4 5h34M12 18h18'};
      const svg = shape('svg',{viewBox:'0 0 42 24',width:42,height:24,'aria-hidden':true});
      svg.append(shape('path',{d:paths[b.dataset.layout],stroke:'#57634e','stroke-width':6,fill:'none'}));
      b.prepend(svg);
    }
    const reset = (demo, fromGuide = false) => {
      if (!confirm(demo ? 'Заменить текущую комнату и мебель примером?' :
        'Начать новую кухню? Модули, размеры, отделка и заметки будут сброшены. Действие можно отменить.')) return false;
      selected = null;
      addWall = 'back';
      const project = demoProject();
      if (!demo) {
        Object.assign(project,{layout:'line',width:3000,depth:3000,height:2700,modules:[]});
        setPlacement();
        stopMeasurement();
        stopWall();
        setView('2d');
        view?.setCamera('studio');
      }
      setTab(demo || fromGuide ? 'room' : 'modules',fromGuide);
      if (!commit(project,state,true)) render();
      $('studio').scrollIntoView();
      return true;
    };
    $('empty').onclick = () => reset(false);
    $('demo').onclick = () => reset(true);
    installGuide(reset);
    $('fold').onclick = () => { $('inspector').hidden = true; };
    mobileLayout.addEventListener('change',() => { $('inspector').hidden = false; });
    for (const b of document.querySelectorAll('[data-estimate]')) b.onclick = showEstimate;
    for (const b of document.querySelectorAll('[data-action]')) b.onclick = () => $(b.dataset.action).click();
    new MutationObserver(() => {
      notify($('project-status').textContent);
    }).observe($('project-status'),{childList:true});
    $('editor-tabs').addEventListener('click',e => {
      const b = e.target.closest('button');
      if (!b) return;
      const {tab,kind,target} = b.dataset;
      if (tab) setTab(tab);
      if (kind) {
        $('category').value = kind;
        setTab('modules');
        $('category').dispatchEvent(new Event('change'));
      }
      if (target) {
        const field = target === 'island' ? document.querySelector('[data-layout=island]') : $(target);
        setTab(field.closest('.panel').id);
        const details = field.closest('details');
        if (details) details.open = true;
        const anchor = target === 'feature-type' ? $('construction') : field;
        $('inspector').scrollTop += anchor.getBoundingClientRect().top-$('inspector').getBoundingClientRect().top-48;
        (field.matches('div') ? field.querySelector('button') : field)?.focus({preventScroll:true});
      }
    });
    $('search').addEventListener('input',() => {
      $('category').value = 'all';
      renderCatalog();
    });
    $('category').addEventListener('change',() => {
      $('search').value = '';
      renderCatalog();
    });
  }
  function installGuide(reset) {
    const dialog = $('planner-guide');
    const steps = [
      ['О конструкторе','В разделе «Помещение» выберите планировку, введите размеры в миллиметрах и добавьте двери и окна.'],
      ['Поставьте шкаф','Перетащите карточку из каталога на план или в 3D. На телефоне включите «Указать место на плане или в 3D», выберите модуль и нажмите в комнате. У стен и мебели действует привязка до 150 мм.'],
      ['Переставьте модули','Перетащите модуль в любое свободное место. Нажмите «Повернуть на 90°» рядом с выбранным модулем или задайте угол в панели слева.'],
      ['Подберите фасад','Нажмите на шкаф и откройте «Фасад выбранного шкафа». Рисунок, материал и цвет меняются только для него. Общий вид можно применить ко всем.'],
      ['Сохраните и сравните','Сравните Стандарт, Комфорт и Премиум. Скопируйте ссылку, распечатайте проект или отправьте его в ателье для уточнения сметы.']
    ];
    let step = 0;
    const show = () => {
      $('guide-count').textContent = 'Шаг '+(step+1)+' из '+steps.length;
      [$('guide-title').textContent,$('guide-text').textContent] = steps[step];
      $('guide-back').disabled = step === 0;
      $('guide-next').textContent = step === steps.length-1 ? 'Готово' : 'Далее';
      $('guide-empty').hidden = step !== 0;
    };
    document.querySelectorAll('[data-guide]').forEach(b => b.onclick = () => {
      step = 0;
      show();
      dialog.showModal();
    });
    $('guide-back').onclick = () => {step--;show();};
    $('guide-close').onclick = () => dialog.close();
    $('guide-empty').onclick = () => {
      dialog.close();
      if (!reset(false,true)) {dialog.showModal();return;}
      $('dismiss-hint').click();
    };
    $('guide-next').onclick = () => {
      if (step === steps.length-1) {
        dialog.close();
        $('dismiss-hint').click();
        document.querySelector('.tools [data-guide]').focus();
      } else {
        step++;
        show();
      }
    };
  }
  function init() {
    new ResizeObserver(positionPlanMoveHint).observe($('viewport'));
    $('viewport').addEventListener('pointerdown',hideMoveHint,true);
    options($('utility-type'),Object.entries(utilityTypes).map(([id,[label]]) => [id,label]),'water');
    $('add-utility').onclick = () => {
      const type = $('utility-type').value;
      const utilities = state.utilities ?? [];
      if (utilities.length >= 24) return;
      const wall = 'back';
      const start = Math.min(state.width,300+utilities.length*150);
      commit({...state,utilities:[...utilities,{type,wall,start,height:utilityTypes[type][3]}]});
    };
    $('measure-plan').onclick = () => measuring ? stopMeasurement() : startMeasurement();
    $('cancel-measure').onclick = stopMeasurement;
    document.addEventListener('keydown',e => {if (e.key === 'Escape') stopMeasurement();});
    $('quick-front').onclick = () => {
      setTab('modules',true);
      $('cabinet-front').open = true;
      $('cabinet-front').scrollIntoView({block:'nearest'});
      $('cabinet-front').querySelector('summary').focus({preventScroll:true});
    };
    for (const [k,list] of Object.entries(cabinetFinishes)) {
      const field = $('cabinet-'+k);
      options(field,Object.entries(list).map(([id,[label]]) => [id,label]));
      field.onchange = () => edit({front:{...current().front,[k]:field.value}},current().start);
    }
    $('cabinet-reset').onclick = () => edit({front:undefined},current().start);
    $('cabinet-swatches').replaceChildren(...Object.entries(colors).map(([id,[label,color]]) => {
      const b = button(label,{'data-cabinet-color':id},() => edit({front:{...current().front,color:id}},current().start));
      const swatch = element('span','',{class:'swatch','aria-hidden':'true'});
      swatch.style.background = color;
      b.prepend(swatch);
      return b;
    }));
    $('swap-modules').onclick = () => {
      const m = current(), target = state.modules.find(n => n.id === Number($('swap-target').value));
      if (!m || !target) return;
      if (m.locked || target.locked) return announce(lockedMessage);
      const next = exchangePositions(state,m,target);
      if (!next) return announce('Не хватает места для перестановки этих модулей.');
      commit(next);
      announce('Модули поменялись местами.');
    };
    $('cabinet-apply-all').onclick = () => {
      const front = frontFinish(current(),state.finish);
      commit({...state,modules:state.modules.map(m => {
        const clean = {...m};
        delete clean.front;
        return clean;
      }),finish:{...state.finish,...front,'upper-facade':'same'}});
      announce('Отделка применена ко всем фасадам.');
    };
    $('cancel-placement').onclick = () => setPlacement();
    $('confirm-placement').onclick = () => {
      const m = placementPreview;
      if (!m || m.blocked) return;
      setPlacement();
      if (m.pose) addFree(m);
      else add(m.type,null,{row:m.row,along:m.start+m.width/2},shownWidth(m));
    };
    $('place-manually').onchange = e => {if (!e.target.checked) setPlacement();};
    $('viewport').ondragover = e => {
      if (placement && e.dataTransfer.types.includes('application/x-mb48-cabinet')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (mode === '3d') view?.placeAtPointer(e);
        else {const p = planPoint(e);placeAt(p.x,p.y);}
      }
    };
    $('viewport').ondrop = e => {
      if (!placement || e.dataTransfer.getData('application/x-mb48-cabinet') !== placement) return;
      e.preventDefault();
      if (mode === '3d') view?.placeAtPointer(e,'drop');
      else {
        const p = planPoint(e);
        placeAt(p.x,p.y,'drop');
      }
    };
    document.addEventListener('keydown',e => {if (e.key === 'Escape' && placement) setPlacement();});
    installSamples();
    installTiers();
    for (const b of document.querySelectorAll('[data-openings]')) b.onclick = () => {
      closeMenu(b.closest('.menu'));
      showCheck(0);
    };
    $('check-module').onclick = () => showCheck(checks.findIndex(c => c.m.id === selected));
    $('check-prev').onclick = () => showCheck(checkIndex-1);
    $('check-next').onclick = () => showCheck(checkIndex+1);
    $('check-close').onclick = () => $('opening-check').close();
    $('check-edit').onclick = () => {
      $('opening-check').close();
      $('studio').scrollIntoView({block:'start'});
      select(checks[checkIndex].m.id,true);
    };
    options($('feature-type'),Object.entries(featureNames),'window');
    $('add-feature').addEventListener('click',() => addFeature());
    for (const wall of ['left','right']) $('length-'+wall).addEventListener('change',(e) => {
      const length = e.target.valueAsNumber;
      if (!Number.isInteger(length) || length < 900 || length > state.depth) {
        renderEditor();
        announce('Длина стены: от 900 мм до глубины помещения.');
      } else changeRoom({walls:{...state.walls,[wall]:length}});
    });
    try { $('onboarding').hidden = localStorage.getItem(key+'-hint') === 'seen'; } catch (_) {}
    $('dismiss-hint').addEventListener('click',() => {
      $('onboarding').hidden = true;
      try { localStorage.setItem(key+'-hint','seen'); } catch (_) {}
    });
    $('layouts').replaceChildren(...Object.entries(layouts).map(([id,label]) => button(label,{'data-layout':id},() => changeRoom({layout:id}))));
    for (const [k,[min,max]] of Object.entries(constraints)) $('room-'+k).addEventListener('change',(e) => {
      const n = e.target.valueAsNumber;
      if (!Number.isFinite(n) || n < min || n > max) {
        e.target.value = state[k];
        announce('Укажите размер от '+min+' до '+max+' мм.');
      } else changeRoom({[k]:Math.round(n)});
    });
    for (const [k,items] of Object.entries(finishes)) {
      if (k === 'profile') {
        $('profile').replaceChildren(...Object.entries(items).map(([profile,[name]]) =>
          button(name,{'data-profile':profile},() => commit({...state,finish:{...state.finish,profile}}))));
        continue;
      }
      options($(k),Object.entries(items).map(([id,item]) => [id,item[0]]),initial.finish[k]);
      $(k).addEventListener('change',(e) => commit({...state,finish:{...state.finish,[k]:e.target.value}}));
    }
    $('colors').replaceChildren(...Object.entries(colors).map(([id,[label,color]]) => {
      const b = button(label,{'data-color':id},() => commit({...state,finish:{...state.finish,color:id}}));
      const swatch = element('span','',{class:'swatch','aria-hidden':'true'});
      swatch.style.background = color;
      if (['ash','walnut','oak','marble'].includes(id)) {
        swatch.style.backgroundImage = `url(images/kitchen-${id}.webp)`;
        swatch.style.backgroundSize = 'cover';
      }
      b.prepend(swatch);
      return b;
    }));
    installTools();
    $('object-family').onchange = $('object-module').onchange = renderObjects;
    $('object-remove').onclick = () => setProp(undefined);
    $('dress-module').onclick = () => {
      $('object-family').value = 'prop';
      setTab('objects');
      $('object-module').value = selected;
      renderObjects();
    };
    $('open-editor').addEventListener('click',() => $('editor').classList.contains('open') ? closeEditor() : setTab('room',true));
    $('open-modules').addEventListener('click',() => setTab('modules',true));
    $('close-editor').addEventListener('click',() => closeEditor());
    $('dock-total').addEventListener('click',() => closeEditor());
    document.addEventListener('keydown',(e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeEditor(); });
    $('next-modules').addEventListener('click',() => setTab('modules'));
    $('add-wall').addEventListener('change',(e) => {addWall = e.target.value; renderCatalog();});
    $('module-width').addEventListener('change',(e) => {
      const m = current(), width = Number(e.target.value);
      edit(m?.type === 'table' && !m.pose ? turnedTo(width,tableAngle(m)) : m && sideways(m) ? {depth:width} : {width});
    });
    $('shelf-count').onchange = e => edit({shelves:Number(e.target.value)});
    $('divider').onchange = e => edit({divider:e.target.value === '2' || undefined});
    $('reset-storage').onclick = () => edit({shelves:undefined,divider:undefined});
    $('size-form').addEventListener('submit',applySizes);
    $('module-wall').addEventListener('change',(e) => edit({row:e.target.value}));
    $('move-back').addEventListener('click',() => nudge(-50));
    $('move-next').addEventListener('click',() => nudge(50));
    $('remove').addEventListener('click',deleteSelected);
    $('lock-module').addEventListener('click',() => {
      const m = current();
      if (!m) return;
      commit({...state,modules:state.modules.map(n => n === m ? {...n,locked:!m.locked || undefined} : n)});
      announce(m.locked ? 'Модуль откреплён.' : 'Модуль закреплён: его нельзя сдвинуть или удалить.');
    });
    function turnSelected() {
      const m = current();
      if (!m) return;
      if (m.locked) return announce(lockedMessage);
      if (m.pose || !canTurn(m) && m.type !== 'table') return setAngle(moduleAngle(m)+90);
      if (m.type === 'table') return edit(turnedTo(tableLength(m),tableAngle(m)+90));
      const change = quarterTurn(m);
      if (locate(state,{...m,...change},m.start) !== m.start) {
        return announce('Для поворота на месте не хватает места. Передвиньте модуль или измените его размеры.');
      }
      edit(change,m.start);
    }
    function setAngle(angle) {
      const m = current();
      const a = oriented(state,m);
      edit(freeModule(m,a.x,a.z,angle));
    }
    $('turn-module').onclick = $('quick-turn').onclick = turnSelected;
    $('module-angle').addEventListener('change',(e) => {
      const m = current(), angle = e.target.valueAsNumber;
      if (!m) return;
      if (m.locked || !Number.isInteger(angle) || angle < 0 || angle > 359) {
        renderEditor();
        return announce(m.locked ? lockedMessage : 'Укажите угол от 0 до 359°.');
      }
      if (angle === moduleAngle(m)) return;
      if (m.type === 'table' && !m.pose) edit(turnedTo(tableLength(m),angle));
      else setAngle(angle);
    });
    $('quick-remove').addEventListener('click',deleteSelected);
    $('quick-less').addEventListener('click',() => stepWidth(-1));
    $('quick-more').addEventListener('click',() => stepWidth(1));
    $('quick-copy').addEventListener('click',() => {const m = current(); if (m) add(m.type,m);});
    $('quick-size').onclick = () => {
      setTab('modules',true);
      $('precise').open = true;
      $('precise').scrollIntoView({block:'nearest'});
      ($('exact-width').disabled ? $('module-width') : $('exact-width')).focus({preventScroll:true});
    };
    function updateOverlay() {
      const hidden = display.dims === 'none' && !display.numbers && !display.conflicts;
      $('measures').toggleAttribute('hidden',hidden);
      if (hidden) $('measures').replaceChildren();
    }
    $('dimensions').onclick = () => {
      const show = $('dimensions').getAttribute('aria-pressed') !== 'true';
      $('dimensions').setAttribute('aria-pressed',String(show));
      display.dims = show ? 'main' : 'none';
      for (const input of document.querySelectorAll('[data-display=dims]')) input.checked = input.value === display.dims;
      updateOverlay();
      if (mode === '3d') setView('3d');
    };
    $('quick-type').addEventListener('change',(e) => swap(e.target.value));
    function showStorage(show, focus = false) {
      const label = show ? 'Вернуть фасады' : 'Показать наполнение шкафов';
      $('inside').setAttribute('aria-pressed',String(show));
      $('inside').setAttribute('aria-label',label);
      $('inside').title = label;
      $('inside').querySelector('span').textContent = show ? 'Фасады' : 'Внутри';
      if (focus) closeEditor(true);
      setView('3d',null,focus);
    }
    $('view-storage').onclick = () => showStorage(true,true);
    function show3d(after) {
      if ($('view3d').disabled) {notify('3D ещё загружается или недоступен.');return;}
      setView('3d');
      if (after) setTimeout(() => {if (view) after(view);},30);
    }
    const menus = [...document.querySelectorAll('details.menu')];
    function closeMenu(menu) {
      if (!menu) return;
      menu.open = false;
      menu.querySelector('summary').focus({preventScroll:true});
    }
    document.addEventListener('click',e => {
      for (const menu of menus) if (menu.open && !menu.contains(e.target)) menu.open = false;
    });
    document.addEventListener('keydown',e => {
      if (e.key !== 'Escape') return;
      const menu = menus.find(item => item.open);
      if (!menu) return;
      e.stopPropagation();
      closeMenu(menu);
    },true);
    for (const input of document.querySelectorAll('[data-display]')) input.addEventListener('change',() => {
      const key = input.dataset.display;
      if (key === 'contour') {
        display.contour = input.checked ? input.value : '';
        for (const other of document.querySelectorAll('[data-display=contour]')) if (other !== input) other.checked = false;
      } else if (key === 'dims') {
        display.dims = input.value;
        $('dimensions').setAttribute('aria-pressed',String(input.value !== 'none'));
      } else display[key] = input.checked;
      if (key === 'review') {
        $('studio').classList.toggle('is-review',input.checked);
        if (input.checked) {closeEditor(true);deselect();}
      }
      updateOverlay();
      if (key === 'conflicts') {
        drawPlan($('plan'),true);
        if (mode === '3d') setView('3d');
        if (matchMedia('(max-width:1000px)').matches) {
          closeMenu(input.closest('.menu'));
          if (input.checked && !conflicts.size) notify($('conflict-hint').textContent);
        }
        return;
      }
      show3d();
    });
    for (const input of document.querySelectorAll('[data-hide]')) input.addEventListener('change',() => {
      display.hide[input.dataset.hide] = !input.checked;
      show3d();
    });
    for (const b of document.querySelectorAll('.menu [data-camera]')) b.onclick = () => {
      closeMenu(b.closest('.menu'));
      show3d(v => v.setCamera(b.dataset.camera));
    };
    const info = $('info');
    $('info-close').onclick = () => info.close();
    function openInfo(title,...nodes) {
      $('info-title').textContent = title;
      $('info-body').replaceChildren(...nodes);
      for (const menu of menus) menu.open = false;
      if (!info.open) info.showModal();
      info.scrollTop = 0;
    }
    function usedMaterials() {
      const f = state.finish, corners = cornerUnits(state), top = islandTop(state);
      const num = n => (Math.round(n*100)/100).toLocaleString('ru-RU');
      const fronts = new Map();
      let corpus = 0, plinth = 0, worktop = 0, worktopArea = 0, splash = 0, handles = 0;
      for (const placed of state.modules) {
        const m = real(placed), kind = category(m);
        if (kind === 'furniture' || standalone(m,f)) continue;
        const area = solidFrontArea(placed,f);
        if (area) {
          const front = frontFinish(placed,f);
          const name = finishes.facade[front.facade][0]+', '+colors[front.color][0];
          fronts.set(name,(fronts.get(name) || 0)+area);
        }
        const w = m.width/1000, d = moduleDepth(m)/1000, h = (moduleHeight(m)-trim(kind,f))/1000;
        corpus += 2*d*h+(2+(own(shelfDefaults,m.type) ? shelfCount(m) : 0))*w*d;
        if (kind !== 'upper' && m.type !== 'bar') plinth += w;
        if (kind === 'lower' && !(top && m.row === 'island')) {worktop += w;worktopArea += w*d;}
        if (kind === 'lower' && m.row !== 'island' && !m.pose) splash += w;
        handles += handleCount(m);
      }
      const corner = cornerSize/1000;
      corpus += corners.length*4*corner*.75;
      plinth += corners.length*corner;
      worktop += corners.length*corner;
      worktopArea += corners.length*corner*corner;
      splash += corners.length*corner*2;
      if (top) {worktop += top.w/1000;worktopArea += top.w*top.d/1e6;}
      const rowsOut = [...[...fronts].map(([name,area]) => ['Фасады',name,num(area)+' м²']),
        ['Корпус','ДСП '+f.board+' мм, '+finishes.corpus[f.corpus][0].toLowerCase(),num(corpus)+' м²']];
      if (plinth && f.plinth !== 'float') rowsOut.push(['Цоколь',finishes.plinth[f.plinth][0]+', '+f.plinthHeight+' мм',
        num(plinth*f.plinthHeight/1000)+' м² · '+num(plinth)+' п. м']);
      if (worktop) {
        rowsOut.push(['Столешница',finishes.worktop[f.worktop][0]+', '+f.topThickness+' мм',num(worktopArea)+' м² · '+num(worktop)+' п. м']);
        if (f.edge !== 'same') rowsOut.push(['Кромка столешницы',finishes.edge[f.edge][0],num(worktop)+' п. м']);
      }
      if (splash && f.backsplash !== 'none') rowsOut.push(['Фартук',finishes.backsplash[f.backsplash][0],num(splash*.542)+' м² · '+num(splash)+' п. м']);
      if (handles && !['gola','push'].includes(f.handles)) rowsOut.push(['Ручки',finishes.handles[f.handles][0],handles+' шт.']);
      return rowsOut;
    }
    const table = (head,lines) => {
      const t = element('table'), row = (cells,tag) => {
        const tr = element('tr');
        tr.append(...cells.map(c => {const cell = element(tag);cell.append(c);return cell;}));
        return tr;
      };
      t.append(row(head,'th'),...lines.map(line => row(line,'td')));
      return t;
    };
    for (const b of document.querySelectorAll('[data-info=materials]')) b.onclick = () => {
      const lines = usedMaterials();
      openInfo('Используемые материалы',table(['Раздел','Материал','Количество'],lines),
        element('p','Расчёт приблизительный, по габаритам модулей. Точный раскрой делает мастер после замера.'));
    };
    for (const b of document.querySelectorAll('[data-info=spec]')) b.onclick = () => {
      const corners = cornerUnits(state), ref = sampleReference();
      const lines = specList().map((m,i) => [moduleIcon(m.type,category(m)),String(i+1),
        moduleName(m,state.finish)+(m.angle || m.turn ? `, повёрнут на ${m.angle || m.turn}°` : ''),
        `${shownWidth(m)} × ${moduleHeight(m)} × ${shownDepth(m)}`,m.pose ? positionText(m) : rowNames[m.row],
        ref?.unchanged || standalone(m,state.finish) ? '—' : money.format(modulePrice(m))]);
      if (corners.length) lines.push([moduleIcon('base','lower'),'',cornerName+', '+corners.length+' шт.','600 × 600','',
        ref?.unchanged ? '—' : money.format(catalog.base[4]*corners.length)]);
      const total = ref?.unchanged ? 'Цена образца: '+ref.price : 'Ориентир по проекту с отделкой: '+money.format(price(corners).total);
      openInfo('Спецификация',lines.length ? table(['','№','Модуль','Ш × В × Г, мм','Размещение','Корпус, ₽'],lines) : element('p','В проекте пока нет модулей.'),
        element('p',total+'. Номера совпадают с номерами объектов в 3D (меню «Вид»).'));
    };
    function showNotes() {
      const notes = state.notes ?? [];
      const list = element('ul','',{id:'note-list'});
      notes.forEach((note,i) => {
        const li = element('li',note);
        li.append(button('✕',{'aria-label':'Удалить комментарий'},() => {
          const next = notes.filter((_,j) => j !== i);
          commit({...state,notes:next.length ? next : undefined});
          showNotes();
        }));
        list.append(li);
      });
      const field = element('textarea','',{id:'note-text',rows:3,maxlength:300,placeholder:'Например: розетка под вытяжку, высота хозяйки 160 см','aria-label':'Новый комментарий'});
      const add = button('Добавить комментарий',{class:'primary'},() => {
        const text = field.value.replace(/\s+/g,' ').trim();
        if (!text) {field.focus();return;}
        if (notes.length >= 20) {notify('В проекте может быть до 20 комментариев.');return;}
        const next = {...state,notes:[...notes,text]};
        if (projectCode(next).length >= projectCodeLimit) {notify('Комментарии не помещаются в проект. Сократите текст или удалите старые.');return;}
        commit(next);
        showNotes();
      });
      openInfo('Комментарии к проекту',notes.length ? list : element('p','Комментариев пока нет.'),field,add,
        element('p','Комментарии сохраняются в проекте, ссылке и файле и уходят мастеру вместе с заявкой.'));
    }
    for (const b of document.querySelectorAll('[data-info=notes]')) b.onclick = showNotes;
    for (const b of document.querySelectorAll('[data-model]')) b.onclick = async () => {
      for (const menu of menus) menu.open = false;
      const format = b.dataset.model;
      let blob;
      try {
        if (!$('view3d').disabled) {
          view ||= make3d();
          blob = await view.exportModel(format);
        }
      } catch (_) {}
      if (blob) saveBlob(blob,'kuhnya-mb48.'+format,'3D-модель '+format.toUpperCase()+' подготовлена. Размеры в метрах.');
      else notify('3D недоступен, модель не создана.');
    };
    $('view2d').addEventListener('click',() => setView('2d'));
    $('view3d').addEventListener('click',() => setView('3d'));
    $('retry-scene').addEventListener('click',() => {
      $('onboarding').hidden = false;
      start3d({open:true,retry:true});
    });
    for (const b of $('zoom').children) b.onclick = () => view?.moveCamera(b.dataset.zoom);
    $('fullscreen').addEventListener('click',async () => {
      try {
        if (document.fullscreenElement === $('studio')) await document.exitFullscreen();
        else await $('studio').requestFullscreen();
      } catch (_) { $('plan-tip').textContent = 'Не удалось открыть полноэкранный режим.'; }
    });
    document.addEventListener('fullscreenchange',() => {
      const active = document.fullscreenElement === $('studio');
      const button = $('fullscreen');
      const label = active ? 'Выйти из полноэкранного режима' : 'На весь экран';
      button.hidden = !active && mode !== '3d';
      button.title = label;
      button.setAttribute('aria-label',label);
      button.setAttribute('aria-pressed',String(active));
    });
    $('camera-tools').addEventListener('click',(e) => {
      const button = e.target.closest('button');
      if (!view || !button) return;
      if (button.id === 'inside') showStorage(button.getAttribute('aria-pressed') !== 'true');
      else if (button.dataset.motion) view.moveCamera(button.dataset.motion);
      else view.setCamera(button.dataset.camera);
    });
    function step(from,to,message) {
      if (!from.length) return;
      const {project,checkpoint} = from.pop();
      to.push({project:copy(state),checkpoint});
      state = project;
      if (checkpoint) selected = null;
      announce(message);
      render();
      save(checkpoint);
    }
    $('undo').onclick = () => step(undo,redo,'Последнее изменение отменено.');
    $('redo').onclick = () => step(redo,undo,'Изменение повторено.');
    installStudioGestures();
    installWalls();
    installDrag();
    if (!openLink()) {
      state = loadDraft();
      render();
      renderRecent();
    }
    window.addEventListener('hashchange',openLink);
    window.addEventListener('storage',event => {
      if (!event.key || event.key === recentKey) renderRecent();
    });
    let firstVisit = true;
    try {
      const viewKey = key+'-opened';
      firstVisit = !sessionStorage.getItem(viewKey);
      sessionStorage.setItem(viewKey,'1');
    } catch (_) {}
    if (firstVisit) $('inspector').hidden = !mobileLayout.matches;
    installProjectActions();
    $('planner').removeAttribute('inert');
    $('startup').hidden = true;
    loaded.then(() => {
      for (const image of $('materials').children) {
        image.src = image.dataset.src || $(image.id.replace('material-','photo-')).href;
      }
    });
    start3d({open:firstVisit});
    $('lead-form').addEventListener('submit',event => event.preventDefault());
    $('retry-settings').onclick = loadSettings;
    loadSettings();
  }
  init();
})();
