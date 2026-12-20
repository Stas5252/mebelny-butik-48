window.createKitchenScene = function (host, onLost, edit) {
  'use strict';
  const T = window.THREE;
  const phone = edit.mobileLayout.matches;
  const antialias = !phone && devicePixelRatio <= 1.25 && navigator.hardwareConcurrency >= 4;
  const renderer = new T.WebGLRenderer({antialias,powerPreference:'high-performance'});
  const pixelRatio = Math.min(phone ? 1.6 : 1.75,devicePixelRatio || 1);
  renderer.setPixelRatio(pixelRatio);
  renderer.outputEncoding = T.sRGBEncoding;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.17;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.domElement.setAttribute('aria-label','3D-модель кухни. Перетащите для поворота, сведите пальцы для масштаба.');
  host.append(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost',onLost);
  const scene = new T.Scene();
  scene.background = new T.Color('#f6f5f2');
  const preview = new T.Mesh(new T.BoxGeometry(1,1,1),
    new T.MeshBasicMaterial({color:'#548e68',transparent:true,opacity:.42,depthWrite:false}));
  preview.visible = false;
  scene.add(preview);
  function setPlacementPreview(box) {
    preview.visible = !!box;
    if (box) {
      preview.scale.set(box.w/1000,box.height/1000,box.d/1000);
      preview.position.set((box.x+box.w/2)/1000,(box.bottom+box.height/2)/1000,(box.z+box.d/2)/1000);
      preview.rotation.y = (box.angle || 0)*Math.PI/180;
      preview.material.color.set(box.blocked ? '#d27863' : '#80ad92');
    }
    schedule();
  }
  const camera = new T.PerspectiveCamera(36,1,.08,80);
  const controls = new T.OrbitControls(camera,renderer.domElement);
  Object.assign(controls,{minDistance:1.6,maxDistance:28,minPolarAngle:.08,maxPolarAngle:Math.PI*.485,enablePan:false,enableDamping:true,dampingFactor:.13});
  let aisleFocus;
  function setLens(aisle = null) {
    aisleFocus = aisle;
    Object.assign(controls,{maxPolarAngle:Math.PI*.485,minDistance:aisle ? .55 : 1.6,minAzimuthAngle:aisle ? -Infinity : -1.33,maxAzimuthAngle:aisle ? Infinity : 1.33});
    // The near worktop edge is about 0.5 m from the lens. Fit it without backing into cabinets.
    const fit = aisle && Math.max(aisle.width*.56/(.5*camera.aspect),aisle.height*.56/.6);
    camera.fov = aisle ? Math.max(86,2*T.MathUtils.radToDeg(Math.atan(fit))) : 36;
    Object.assign(camera,{near:.08,far:80});
    camera.updateProjectionMatrix();
  }
  setLens();
  const room = new T.Group();
  const hits = [];
  const ray = new T.Raycaster();
  const canvas = renderer.domElement;
  const measures = host.querySelector('#measures');
  const zoom = host.parentElement.querySelector('#zoom');
  let measuredParts = [], focusId;
  let pointer, emptyTap, placementTap, outline, outlineOrigin;
  function pointerRay(event) {
    const rect = canvas.getBoundingClientRect();
    camera.updateMatrixWorld();
    ray.setFromCamera(new T.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
    return ray.ray;
  }
  function pick(event) {
    const line = pointerRay(event);
    let nearest, distance = Infinity;
    const y = new T.Vector3(0,1,0);
    for (const hit of hits) {
      const local = hit.center && new T.Ray(line.origin.clone().sub(hit.center).applyAxisAngle(y,-hit.angle),
        line.direction.clone().applyAxisAngle(y,-hit.angle));
      const point = (local || line).intersectBox(hit.bounds,new T.Vector3());
      if (!point) continue;
      if (local) point.applyAxisAngle(y,hit.angle).add(hit.center);
      const d = point.distanceToSquared(ray.ray.origin);
      if (d < distance) {nearest = {...hit,point};distance = d;}
    }
    return nearest?.axis ? nearest : null;
  }
  function placeAtPointer(event,action) {
    const height = edit.placing?.();
    if (!height) return;
    const line = pointerRay(event);
    const hit = pick(event);
    const point = hit?.point || line.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-height),new T.Vector3());
    if (point) edit.place(point.x*1000,point.z*1000,action);
  }
  host.closest('.studio').addEventListener('pointerdown',(event) => {
    if (event.isPrimary || event.pointerType !== 'touch') return;
    emptyTap = null;
    placementTap = null;
    if (pointer) {
      pointer = null;
      controls.enabled = true;
      edit.end(false);
      positionOutline();
    }
  },true);
  canvas.addEventListener('pointerdown',(event) => {
    if (!event.isPrimary || event.button !== 0 || pointer) return;
    if (edit.placing?.()) {
      placementTap = {id:event.pointerId,x:event.clientX,y:event.clientY};
      canvas.setPointerCapture(event.pointerId);
      event.stopImmediatePropagation();
      return;
    }
    const hit = pick(event);
    const touch = event.pointerType === 'touch';
    if (!hit) {
      if (touch) emptyTap = {id:event.pointerId,x:event.clientX,y:event.clientY};
      else edit.deselect();
      return;
    }
    const direction = ray.ray.direction;
    const normal = direction.clone().addScaledVector(hit.axis,-direction.dot(hit.axis));
    const plane = normal.lengthSq() >= .015**2 && new T.Plane().setFromNormalAndCoplanarPoint(normal.normalize(),hit.point);
    pointer = {id:event.pointerId,module:hit.id,x:event.clientX,y:event.clientY,plane,origin:hit.point,direction:hit.axis,offset:0};
    controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    event.stopImmediatePropagation();
    // A first finger on a door may be the start of a pinch, not a selection.
    if (!touch) edit.start(hit.id);
  },true);
  function movePointer(event) {
    if (edit.placing?.() && (event.pointerType === 'mouse' || placementTap?.id === event.pointerId)) {
      placeAtPointer(event);
      return;
    }
    if (emptyTap?.id === event.pointerId && Math.hypot(event.clientX-emptyTap.x,event.clientY-emptyTap.y) >= 6) emptyTap = null;
    if (pointer?.id !== event.pointerId) return;
    if (!pointer.moved && Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y) < 6) return;
    const line = pointerRay(event);
    const point = pointer.plane && Math.abs(line.direction.dot(pointer.plane.normal)) >= .015 &&
      line.intersectPlane(pointer.plane,new T.Vector3());
    const floor = line.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-pointer.origin.y),new T.Vector3());
    // A ray that misses the wall's drag plane can still point at another row.
    if (!point && !floor) return;
    if (!pointer.moved && event.pointerType === 'touch') edit.start(pointer.module,true);
    pointer.moved = true;
    pointer.offset = edit.move(point ? point.sub(pointer.origin).dot(pointer.direction)*1000 : pointer.offset*1000,
      floor && {x:floor.x*1000,z:floor.z*1000},floor && {x:(floor.x-pointer.origin.x)*1000,z:(floor.z-pointer.origin.z)*1000});
    positionOutline();
  }
  canvas.addEventListener('pointermove',movePointer);
  for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,(event) => {
    if (placementTap?.id === event.pointerId) {
      placementTap = null;
      if (name === 'pointerup') placeAtPointer(event,'choose');
      return;
    }
    if (emptyTap?.id === event.pointerId) {
      if (name === 'pointerup' && Math.hypot(event.clientX-emptyTap.x,event.clientY-emptyTap.y) < 6) edit.deselect();
      emptyTap = null;
    }
    if (pointer?.id !== event.pointerId) return;
    if (name === 'pointerup') {
      movePointer(event);
      if (!pointer.moved && event.pointerType === 'touch') edit.start(pointer.module);
    }
    pointer = null;
    controls.enabled = true;
    edit.end(name === 'pointerup');
    positionOutline();
  });
  function positionOutline() {
    if (!outline) return;
    outline.position.copy(outlineOrigin);
    if (pointer) outline.position.addScaledVector(pointer.direction,pointer.offset);
    schedule();
  }
  scene.add(room,new T.HemisphereLight('#fffaf3','#83715c',.57));
  const daylight = new T.DirectionalLight('#fff6e8',2.2);
  daylight.position.set(2,5,3.5);
  daylight.castShadow = true;
  Object.assign(daylight.shadow.camera,{left:-6,right:6,top:6,bottom:-6,near:.5,far:18});
  daylight.shadow.mapSize.set(1024,1024);
  daylight.shadow.normalBias = .018;
  daylight.shadow.bias = -.00025;
  scene.add(daylight,daylight.target);
  const bounce = new T.DirectionalLight('#d2e4ff',.52);
  bounce.position.set(-4,3,1);
  scene.add(bounce);
  const studio = document.createElement('canvas');
  studio.width = 128; studio.height = 64;
  const light = studio.getContext('2d');
  const gradient = light.createLinearGradient(0,0,0,64);
  gradient.addColorStop(0,'#fff4dc');
  gradient.addColorStop(.5,'#a3abb6');
  gradient.addColorStop(1,'#776650');
  light.fillStyle = gradient;light.fillRect(0,0,128,64);
  light.fillStyle = '#fffafd';light.fillRect(11,13,26,24);
  light.fillStyle = '#d8edff';light.fillRect(78,19,25,17);
  scene.environment = new T.CanvasTexture(studio,T.EquirectangularReflectionMapping);
  scene.environment.encoding = T.sRGBEncoding;

  let seed = 7137;
  function rand() {seed = (1664525*seed+1013904223)>>>0;return seed/4294967296;}
  function texture(type, photo) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = type === 'paint' ? 256 : 512;
    const c = canvas.getContext('2d');
    c.scale(canvas.width/512,canvas.height/512);
    const sizes = type === 'parquet' ? [48,172] : type === 'wood' ? [512,512] : [256,256];
    c.fillStyle = type === 'tile' ? '#beb3a2' : '#d4c5ac';
    c.fillRect(0,0,512,512);
    if (type === 'parquet' || type === 'wood') {
      const [w,h] = sizes;
      for (let x=0;x<512;x+=w) for (let y=-(x/w%3)*57;y<512;y+=h) {
        if (type === 'wood' && y < 0) continue;
        const jitter = rand()*15-7;
        c.fillStyle = 'rgb('+(174+jitter)+','+(131+jitter)+','+(86+jitter)+')';
        c.fillRect(x,y,w-1,h-1);
        for (let i=0;i<w*3;i++) {
          const px=x+rand()*(w-1);
          c.strokeStyle = rand()>.48 ? 'rgba(66,35,13,.09)' : 'rgba(255,225,164,.12)';
          c.lineWidth = .4+rand()*.8;
          c.beginPath();c.moveTo(px,y+1);
          c.bezierCurveTo(px+rand()*3-1,y+h*.29,px+rand()*4-2,y+h*.68,px,y+h-1);c.stroke();
        }
      }
    } else if (type === 'stone' || type === 'marble') {
      c.fillStyle=type === 'marble' ? '#f7f4ef' : '#eae3d6';c.fillRect(0,0,512,512);
      for (let i=0;i<24;i++) {
        const y = rand()*680-85;
        c.strokeStyle = type === 'marble' ? (i%3 ? 'rgba(75,80,91,.13)' : 'rgba(75,80,91,.29)') :
          (i%3 ? 'rgba(91,82,75,.06)' : 'rgba(128,101,77,.17)');
        c.lineWidth = .4+rand()*5;
        c.beginPath();c.moveTo(-10,y);c.bezierCurveTo(128,y+95,261,y-118,522,y+54);c.stroke();
      }
    } else if (type === 'tile') {
      for (let x=0;x<512;x+=256) for (let y=0;y<512;y+=256) {
        c.fillStyle = ['#e2dacc','#ded6c9','#e8e0d0','#d8cfc0'][Math.floor(rand()*4)];
        c.fillRect(x+2,y+2,252,252);
      }
    } else {
      c.fillStyle=type === 'concrete' ? '#c2bfba' : '#ede8db';c.fillRect(0,0,512,512);
      if (type === 'concrete') for (let i=0;i<240;i++) {
        const x=rand()*512,y=rand()*512,r=8+rand()*48;
        const grain=c.createRadialGradient(x,y,0,x,y,r);
        grain.addColorStop(0,i%2 ? 'rgba(55,53,51,.10)' : 'rgba(255,253,249,.17)');
        grain.addColorStop(1,'transparent');c.fillStyle=grain;c.fillRect(x-r,y-r,r*2,r*2);
      }
    }
    for (let i=0;i<3200;i++) {
      c.fillStyle = rand()>.5 ? 'rgba(22,17,14,.055)' : 'rgba(255,255,242,.075)';
      c.fillRect(rand()*512,rand()*512,2,2);
    }
    const map = new T.CanvasTexture(canvas);
    map.encoding = T.sRGBEncoding; map.wrapS = map.wrapT = T.RepeatWrapping;
    map.anisotropy = Math.min(phone ? 2 : 6,renderer.capabilities.getMaxAnisotropy());
    if (photo) {
      const image = document.getElementById('material-'+photo);
      const apply = () => {
        map.image = image;
        map.needsUpdate = true;
      };
      if (image.complete && image.naturalWidth) apply();
      else image.addEventListener('load',() => {apply();invalidate();},{once:true});
    }
    return map;
  }
  const textures = {
    parquet:texture('parquet','parquet'),wood:texture('wood','oak'),stone:texture('stone','marble'),
    tile:texture('tile'),paint:texture('paint')
  };
  function applianceTexture(width,height,paint) {
    const surface = document.createElement('canvas');
    surface.width = width;
    surface.height = height;
    paint(surface.getContext('2d'));
    const map = new T.CanvasTexture(surface);
    map.encoding = T.sRGBEncoding;
    map.anisotropy = Math.min(4,renderer.capabilities.getMaxAnisotropy());
    return map;
  }
  const ovenWindow = applianceTexture(512,384,c => {
    const reflection = c.createLinearGradient(0,0,512,280);
    for (const [t,color] of [[0,'#171c20'],[.33,'#333f46'],[.335,'#20262a'],[.82,'#0e1215'],[1,'#23292e']]) {
      reflection.addColorStop(t,color);
    }
    c.fillStyle = reflection;
    c.fillRect(0,0,512,384);
    c.fillStyle = '#040709b0';
    c.fillRect(43,46,426,292);
    c.strokeStyle = '#495052';
    c.lineWidth = 3;
    for (const radius of [54,66,79]) {
      c.beginPath();c.arc(256,177,radius,0,Math.PI*2);c.stroke();
    }
    for (const y of [177,262]) {
      c.fillStyle = '#767d7c';
      c.fillRect(49,y,414,4);
      c.fillStyle = '#383e40';
      c.fillRect(54,y-15,404,3);
      for (let x=55;x<463;x+=14) c.fillRect(x,y-14,2,14);
    }
    c.fillStyle = '#0c10135c';
    for (let y=0;y<384;y+=6) c.fillRect(0,y,512,2);
  });
  const microwavePanel = applianceTexture(768,480,c => {
    const shade = c.createLinearGradient(0,0,690,395);
    for (const [t,color] of [[0,'#15191c'],[.29,'#384147'],[.3,'#232a31'],[1,'#080a0b']]) shade.addColorStop(t,color);
    c.fillStyle=shade;c.fillRect(0,0,768,480);
    c.fillStyle='#0c1013';c.fillRect(45,76,470,328);
    c.fillStyle='#4a5358';
    for (let i=51;i<510;i+=7) for (let j=82;j<398;j+=7) c.fillRect(i,j,3,3);
    c.fillStyle='#070b0c';c.fillRect(611,55,134,71);
    c.font='bold 34px monospace';c.fillStyle='#ffbf88';c.textAlign='center';c.fillText('00:30',678,103);
    c.fillStyle='#bec5c2';c.font='23px sans-serif';
    c.fillText('−   ◷   +',678,177);
    c.fillText('◼     ▶',678,377);
    c.fillRect(593,1,2,479);
    for (let i=0;i<12;i++) c.fillRect(57+i*40,448,32,4);
  });
  const controlsPanel = applianceTexture(1024,160,c => {
    const metal = c.createLinearGradient(0,0,1024,0);
    for (const [t,color] of [[0,'#797e81'],[.3,'#e1e2dd'],[.75,'#999e9c'],[1,'#d0d3d3']]) metal.addColorStop(t,color);
    c.fillStyle = metal;c.fillRect(0,0,1024,160);
    c.fillStyle = '#0c1315';c.fillRect(371,14,282,132);
    c.textAlign = 'center';
    c.fillStyle = '#ffbb7c';c.font = 'bold 64px monospace';c.fillText('12:30',512,86);
    c.fillStyle = '#d3d9d7';c.font = '28px sans-serif';c.fillText('−     ◷     +',512,124);
    for (const x of [165,859]) {
      c.save();c.translate(x,80);c.rotate(-Math.PI*.75);c.fillStyle='#111718';
      for (let i=0;i<=12;i++) {
        c.fillRect(-3,-69,6,i%3 ? 8 : 14);
        c.rotate(Math.PI/8);
      }
      c.restore();
    }
  });
  const hobSurface = applianceTexture(640,512,c => {
    const enamel = c.createLinearGradient(0,0,480,512);
    enamel.addColorStop(0,'#080a0c');enamel.addColorStop(.45,'#2b3035');enamel.addColorStop(1,'#090d0f');
    c.fillStyle = enamel;c.fillRect(0,0,640,512);
    c.strokeStyle='#b8bcbf';c.lineWidth=3;
    for (const [x,y,r] of [[160,111,82],[480,111,96],[160,331,109],[480,331,79]]) {
      for (const radius of [r,r-7]) {
        c.beginPath();c.arc(x,y,radius,0,2*Math.PI);c.stroke();
      }
      c.fillStyle='#939b9c';c.fillRect(x-15,y-1,30,2);c.fillRect(x-1,y-15,2,30);
    }
    c.fillStyle='#d2d7d5';c.font='24px sans-serif';c.textAlign='center';
    c.fillText('−      +        ⏻        −      +',320,487);
  });
  const backsplashTile = textures.tile.clone();
  backsplashTile.needsUpdate = true;
  const linear = (color) => new T.Color(color).convertSRGBToLinear();
  const unitBox = new T.BoxGeometry(1,1,1);
  let materials = [], geometry = [], size = '', dims = [], preset = 'studio';
  let frame = 0, dirty = false, moving = false, lastFrame = 0, slowFrames = 0;
  let lowQuality = false, autoFrame = false, pendingSize = false;
  let wallGroups = {}, batches = [], viewportWidth, viewportHeight;
  const originalMaterials = new WeakMap();
  let hidden = {}, dimsMode = 'main', numbered = false;
  function updateWalls() {
    const [w,d,,h] = dims;
    wallGroups.back.visible = !hidden.walls && camera.position.z > 0;
    wallGroups.left.visible = !hidden.walls && camera.position.x > 0;
    wallGroups.right.visible = !hidden.walls && camera.position.x < w-.15;
    wallGroups.front.visible = !hidden.walls && camera.position.z < d-.15;
    wallGroups.ceiling.visible = !hidden.ceiling && preset !== 'aerial' && camera.position.y < h-.06;
  }
  function drawMeasurements() {
    if (measures.hasAttribute('hidden')) return;
    const all = dimsMode === 'all';
    const W = viewportWidth, H = viewportHeight;
    const compact = W < 600;
    const zoomWidth = zoom.offsetWidth, zoomHeight = zoom.offsetHeight;
    const taken = [];
    const lines = [], labels = [];
    const project = p => {
      const q = p.project(camera);
      return q.z < -1 || q.z > 1 ? null : [(q.x+1)*W/2,(1-q.y)*H/2];
    };
    const mm = n => Math.round(n*1000);
    const avoidTop = focusId != null && !edit.mobileLayout.matches ? 76 : 0;
    function measure(m,kind,from,to,value,offset) {
      const a = project(from), b = project(to);
      if (!a || !b) return;
      const dx = b[0]-a[0], dy = b[1]-a[1], length = Math.hypot(dx,dy);
      const active = m.id === focusId && kind !== 'total';
      const axis = {width:'Ш',height:'В',depth:'Г'};
      const label = kind === 'total' ? `${value} мм` : active ? `${axis[kind]} ${value}` : String(value);
      const width = 10+label.length*7.6;
      if (length < (active ? 14 : width-3)) return;
      const nx = dy/length, ny = -dx/length;
      const sign = kind === 'height' ? (nx < 0 ? -1 : 1) : (ny > 0 ? -1 : 1);
      const offsets = active ? [offset,offset*1.85,-offset,offset*2.6,-offset*1.85] : [offset,offset*1.85,-offset];
      for (const distance of offsets) {
        const ox = nx*distance*sign, oy = ny*distance*sign;
        const x = (a[0]+b[0])/2+ox, y = (a[1]+b[1])/2+oy;
        if (x < width/2+4 || x > W-width/2-4 || y < 13+avoidTop || y > H-78 ||
            (zoomWidth && x+width/2 > W-zoomWidth-12 && y < zoomHeight+21) ||
            taken.some(t => Math.abs(x-t.x)<(width+t.width)/2+4 && Math.abs(y-t.y)<24)) continue;
        taken.push({x,y,width});
        const cls = active ? 'active' : kind;
        const tick = ([px,py]) => `M${px} ${py}l${ox+nx*4*Math.sign(distance*sign)} ${oy+ny*4*Math.sign(distance*sign)}`;
        lines.push(`<g class="${cls}"><path d="${tick(a)}${tick(b)}M${a[0]+ox} ${a[1]+oy}l${dx} ${dy}"/></g>`);
        labels.push(`<g class="${cls}" data-measure="${kind}" data-row="${m.row}" data-id="${m.id}" transform="translate(${x} ${y})">
          <rect x="${-width/2}" y="-10" rx="4" width="${width}" height="20"/><text y="4.5">${label}</text></g>`);
        return;
      }
    }
    const groups = new Map();
    for (const m of measuredParts) {
      const key = m.pose ? 'free:'+m.id : m.row+':'+(m.kind === 'tall' ? 'lower' : m.kind);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(m);
    }
    function edge(m,across,y,back=false) {
      const p = new T.Vector3(m.x,y,m.z);
      const d = m.depth*(back ? -.5 : .5);
      if (m.row === 'left' || m.row === 'right') {
        p.x += m.row === 'left' ? d : -d;
        p.z += across;
      } else if (m.pose) {
        p.add(new T.Vector3(across,0,d).applyAxisAngle(new T.Vector3(0,1,0),m.pose.angle*Math.PI/180));
      } else {
        p.x += across;
        p.z += m.row === 'island' ? -d : d;
      }
      if (m.id === focusId && pointer) p.addScaledVector(pointer.direction,pointer.offset);
      return p;
    }
    // Project the camera-facing sides of the cabinet into the same overlay as dimensions.
    function highlightConflict(m,center) {
      const side = m.row === 'left' || m.row === 'right';
      const half = {x:(side ? m.depth : m.width)/2,y:m.height/2,z:(side ? m.width : m.depth)/2};
      const faces = [];
      for (const [axis,u,v] of [['x','y','z'],['y','x','z'],['z','x','y']]) {
        const distance = camera.position[axis]-center[axis];
        if (Math.abs(distance) <= half[axis]) continue;
        const corners = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b]) => {
          const p = center.clone();
          p[axis] += Math.sign(distance)*half[axis];
          p[u] += a*half[u];
          p[v] += b*half[v];
          return project(p);
        });
        if (corners.every(Boolean)) faces.push(`<path d="M${corners.join('L')}Z"/>`);
      }
      lines.push(`<g data-conflict="${m.id}">${faces.join('')}</g>`);
    }
    function dimensions(m,showHeight) {
      const y = m.kind === 'upper' ? 1.455 : 0;
      const top = y+m.height, half = m.width/2;
      measure(m,'width',edge(m,-half,top),edge(m,half,top),mm(m.width),17);
      if (showHeight) {
        const right = m.row === 'back' && m.kind !== 'upper';
        const side = right ? half : -half;
        measure(m,'height',edge(m,side,y),edge(m,side,top),mm(m.height),right ? 24 : -24);
      }
      if (m.id === focusId || all) measure(m,'depth',edge(m,half,top),edge(m,half,top,true),mm(m.depth),22);
    }
    const focus = measuredParts.find(m => m.id === focusId);
    if (focus && dimsMode !== 'none') dimensions(focus,true);
    for (const group of dimsMode === 'none' ? [] : groups.values()) {
      group.sort((a,b) => a.start-b.start);
      const first = group[0], last = group.at(-1);
      if (group.length > 1 && first.kind !== 'furniture' && !pointer?.moved &&
          (first.kind !== 'upper' || !groups.has(first.row+':lower'))) {
        const span = last.start+mm(last.width)-first.start;
        const base = first.kind === 'upper' ? 1.455 : 0;
        const left = edge(first,-first.width/2,base), right = edge(last,last.width/2,base);
        const cross = first.row === 'left' || first.row === 'right' ? 'x' : 'z';
        const extent = first.row === 'right' || first.row === 'island' ? Math.min : Math.max;
        left[cross] = right[cross] = extent(...group.map(m => edge(m,0,base)[cross]));
        measure(first,'total',left,right,span,-24);
      }
      if (compact && focus) continue;
      const heights = new Set();
      if (group.includes(focus)) heights.add(focus.height);
      if (first.row === 'back' && first.kind !== 'upper') group.reverse();
      for (const m of group) {
        if (m.id === 'corner' && m.row !== 'back') continue;
        if (m !== focus && (!compact || m.row === 'back' || m.row === 'island' || m.kind === 'tall')) {
          dimensions(m,all || !heights.has(m.height) && (m.row === 'back' || m.kind === 'tall' || !groups.has('back:'+m.kind)));
        }
        heights.add(m.height);
      }
    }
    for (const m of measuredParts) {
      const showNumber = numbered && m.number;
      if (!showNumber && !m.conflict) continue;
      const center = new T.Vector3(m.x,(m.kind === 'upper' ? 1.455 : 0)+m.height/2,m.z);
      if (m.id === focusId && pointer) center.addScaledVector(pointer.direction,pointer.offset);
      if (m.conflict) highlightConflict(m,center);
      const at = project(center);
      if (!at) continue;
      const number = showNumber ? `class="number" data-number="${m.id}"` : '';
      const warning = m.conflict ? 'data-warning' : '';
      labels.push(`<g ${number} ${warning} transform="translate(${at[0]} ${at[1]})"><circle r="12"/><text y="4.5">${showNumber ? m.number : '!'}</text></g>`);
    }
    measures.innerHTML = lines.join('')+labels.join('');
  }
  function animate(now) {
    if (!host.clientWidth || !host.clientHeight || !dims.length) {frame = 0;return;}
    const changed = moving && controls.update();
    if (dirty || changed) {
      dirty = false;
      if (pendingSize) {
        renderer.setSize(viewportWidth,viewportHeight,false);
        pendingSize = false;
      }
      updateWalls();
      fitDepth();
      const start = performance.now();
      renderer.render(scene,camera);
      drawMeasurements();
      const hintId = edit.moveHint(), hint = hintId == null ? null : measuredParts.find(m => m.id === hintId);
      if (hint) {
        const p = new T.Vector3(hint.x,(hint.kind === 'upper' ? 1.455 : 0)+hint.height,hint.z).project(camera);
        if (Math.abs(p.z) <= 1) edit.positionMoveHint((p.x+1)*viewportWidth/2,(1-p.y)*viewportHeight/2);
        else edit.positionMoveHint();
      } else if (hintId != null) edit.positionMoveHint();
      const slow = changed && lastFrame && (performance.now()-start > 40 || now-lastFrame > 48);
      slowFrames = slow ? slowFrames+1 : 0;
      if (!lowQuality && slowFrames >= 8) {
        lowQuality = true;
        renderer.setPixelRatio(Math.max(.8,pixelRatio*.76));
        dirty = true;
      }
      lastFrame = now;
    }
    moving = !!changed;
    frame = dirty || moving ? requestAnimationFrame(animate) : 0;
    if (!frame) lastFrame = slowFrames = 0;
  }
  function schedule() {
    dirty = true;
    if (!frame) frame = requestAnimationFrame(animate);
  }
  controls.addEventListener('change',() => {edit.cameraChanged();moving = true;schedule();});
  controls.addEventListener('start',() => {autoFrame = false;});
  function invalidate() {resize();schedule();}
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h || (w === viewportWidth && h === viewportHeight)) return;
    viewportWidth = w;viewportHeight = h;
    pendingSize = true;
    camera.aspect = w/h;
    if (aisleFocus) setLens(aisleFocus);
    else camera.updateProjectionMatrix();
    schedule();
  }
  new ResizeObserver(() => {
    if (autoFrame && !pointer && host.clientWidth && host.clientHeight) setCamera(preset);
    else resize();
  }).observe(host);
  function moveCamera(direction) {
    autoFrame = false;
    if (direction === 'focus') {
      const m = measuredParts.find(p => p.id === focusId);
      if (!m) return;
      const island = m.row === 'island';
      const aisle = island || (m.row === 'back' && measuredParts.some(p => p.row === 'island'));
      setLens(aisle ? m : null);
      const side = m.row === 'left' || m.row === 'right';
      const y = (m.kind === 'upper' ? 1.455 : 0)+m.height*(m.type === 'sink' || m.type === 'hob' ? .95 : .5);
      controls.target.set(m.x,y,m.z);
      const direction = new T.Vector3(side ? (m.row === 'left' ? 1 : -1) : .16,
        m.type === 'sink' ? .76 : ['hob','oven'].includes(m.type) ? .52 : .12,side ? .34 : 1);
      const distance = Math.max(1.85,m.height*2.25+m.depth/2,m.width*2.1/camera.aspect+m.depth/2);
      if (aisle) {
        const sign = island ? -1 : 1;
        controls.target.z += sign*m.depth/2;
        camera.position.copy(controls.target).add(new T.Vector3(0,m.type === 'oven' ? .28 : direction.y,sign*.65));
      } else camera.position.copy(controls.target).add(direction.setLength(distance));
      controls.update();
      invalidate();
      return;
    }
    const offset = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    if (direction === 'in') offset.radius *= .85;
    if (direction === 'out') offset.radius /= .85;
    if (direction === 'up') offset.phi -= .15;
    if (direction === 'down') offset.phi += .15;
    if (direction === 'left') offset.theta -= .2;
    if (direction === 'right') offset.theta += .2;
    offset.phi = T.MathUtils.clamp(offset.phi,controls.minPolarAngle,controls.maxPolarAngle);
    camera.position.setFromSpherical(offset).add(controls.target);
    controls.update();
    invalidate();
  }
  // The elevation lens sits far from the room; keep the depth range tight around it at any zoom.
  function fitDepth() {
    if (camera.fov !== 9) return;
    const distance = camera.position.distanceTo(controls.target);
    Object.assign(camera,{near:Math.max(.08,distance-20),far:distance+40});
    camera.updateProjectionMatrix();
  }
  function setCamera(next, aspect = host.parentElement.clientWidth/Math.max(1,host.parentElement.clientHeight)) {
    // Clear any residual orbit momentum before applying an exact preset.
    if (moving) {
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = true;
    }
    setLens();
    preset = next;
    const [w,d,layout,h] = dims;
    const facing = {'wall-back':[w/2,0,0,1,w],'wall-front':[w/2,d,0,-1,w],'wall-left':[0,d/2,1,0,d],'wall-right':[w,d/2,-1,0,d]}[next];
    if (facing) {
      // A narrow lens far from the wall reads as a flat elevation.
      const [x,z,nx,nz,span] = facing;
      Object.assign(controls,{minAzimuthAngle:-Infinity,maxAzimuthAngle:Infinity,maxPolarAngle:Math.PI/2});
      const reach = Math.max(span/aspect,h)*.64/Math.tan(T.MathUtils.degToRad(4.5));
      camera.fov = 9;
      controls.maxDistance = reach+2;
      controls.target.set(x,h/2,z);
      camera.position.set(x+nx*reach,h/2,z+nz*reach);
      autoFrame = false;
      controls.update();
      edit.cameraChanged(next);
      invalidate();
      return;
    }
    const zoom = Math.max(1,1.15/Math.max(.65,aspect));
    const island = layout === 'island';
    const focus = next === 'studio' ? [w*.51,island ? .75 : 1.03,d*(island ? .43 : .30)] : next === 'front' ? [w*.5,1.13,.36] : [w*.5,.35,d*.45];
    const positions = {
      studio:[w*(island ? .57 : .58)*zoom,Math.max(island ? 2.6 : 1.48,d*(island ? .96 : .58))*zoom,Math.max(2.5,d*(island ? 1.23 : 1.06))*zoom],
      front:[0,.53,Math.max(3.6,w*1.23)*zoom],
      aerial:[w*.16,Math.max(w,d)*1.57*zoom,d*.31]
    };
    controls.target.set(...focus);
    camera.position.set(...focus.map((v,i) => v+positions[next][i]));
    autoFrame = true;
    if (hits.length) {
      camera.lookAt(controls.target);
      const local = camera.quaternion.clone().invert();
      const halfHeight = Math.tan(T.MathUtils.degToRad(camera.fov/2));
      const halfWidth = halfHeight*aspect;
      let radius = camera.position.distanceTo(controls.target);
      // Fit each cabinet corner inside the perspective frustum, above the camera toolbar.
      for (const {axis,bounds:{min,max}} of hits) {
        if (!axis) continue;
        for (const x of [min.x,max.x]) for (const y of [min.y,max.y]) for (const z of [min.z,max.z]) {
          const p = new T.Vector3(x,y,z).sub(controls.target).applyQuaternion(local);
          radius = Math.max(radius,p.z+Math.abs(p.x)/(.91*halfWidth),
            p.z+Math.abs(p.y)/((p.y < 0 ? .78 : .91)*halfHeight));
        }
      }
      controls.maxDistance = Math.max(28,radius);
      camera.position.sub(controls.target).setLength(radius).add(controls.target);
    }
    controls.update();
    edit.cameraChanged(next);
    invalidate();
  }
  function build(s, parts, palette, selected, corners) {
    focusId = selected;
    hidden = s.hide || {};
    dimsMode = s.dims || 'main';
    numbered = !!s.numbers;
    const appliances = new Set(['hood','freeFridge','fridge','oven','ovenOnly','ovenTower','duoTower','dishwasher','microwave','appliance','hob']);
    const shown = m => !(m.kind === 'furniture' ? hidden.interior : m.kind === 'upper' ? hidden.upper : hidden.lower) &&
      !(hidden.tech && appliances.has(m.type));
    parts = parts.filter(shown);
    if (hidden.lower) corners = [];
    measuredParts = [...parts];
    for (const {x,z,size} of corners) {
      const corner = {id:'corner',kind:'lower',x:x+size/2,z:z+size/2,width:size,depth:size,height:.888};
      measuredParts.push({...corner,row:'back',start:Math.round(x*1000)},
        {...corner,row:x ? 'right' : 'left',start:0});
    }
    hits.length = 0;
    outline = null;
    room.clear(); batches.forEach((mesh) => mesh.dispose());
    geometry.forEach((g) => g.dispose()); materials.forEach((m) => m.dispose());
    materials = []; geometry = [];
    wallGroups = {};
    batches = [];
    const [W,D,H] = [s.width,s.depth,s.height].map((n) => n/1000);
    const mat = (color,roughness=.78,other={}) => {
      const m = new T.MeshStandardMaterial({color:linear(color),roughness,envMapIntensity:.62,...other});
      materials.push(m);return m;
    };
    const frameMat = mat('#242926',.75), dark = mat('#131819',.42), steel = mat('#b8b9b5',.25,{metalness:.83});
    const glass = mat('#182023',.16,{metalness:.28});
    const smoked = mat('#88a39e',.14,{transparent:true,opacity:.28,depthWrite:false});
    const porcelain = mat('#fff7e3',.24), clay = mat('#ac5b3c',.58);
    const ovenGlass = mat('#ffffff',.21,{map:ovenWindow,metalness:.15});
    const microwaveGlass = mat('#ffffff',.20,{map:microwavePanel,metalness:.18});
    const fascia = mat('#ffffff',.35,{map:controlsPanel});
    const hobGlass = mat('#ffffff',.22,{map:hobSurface,metalness:.16});
    const glow = mat('#fff4ce',.7,{emissive:linear('#ffe3aa'),emissiveIntensity:.85});
    const windowLight = mat('#e2f1f6',.45,{emissive:linear('#c8e8ff'),emissiveIntensity:.46});
    const gold = mat(palette.handle,.28,{metalness:.68});
    const paint = mat(palette.wall,.95,{map:textures.paint,bumpMap:textures.paint,bumpScale:.011});
    const pale = mat('#e4dbcb',.83), walnut = mat('#bd946b',.65,{map:textures.wood});
    function model(parent,name,x,y,z) {
      const source = s.modelLibrary?.get(name);
      if (!source) return null;
      const object = source.node.clone();
      object.traverse(child => {
        if (child.isMesh) child.castShadow = child.receiveShadow = true;
      });
      object.position.set(x,y,z);
      parent.add(object);
      return object;
    }
    const facadeMaterials = new Map();
    const facadeMaterial = (color,tint,finish = s.finish.facade) => {
      const key = color+':'+finish;
      if (facadeMaterials.has(key)) return facadeMaterials.get(key);
      const wood = ['ash','walnut'].includes(color);
      const map = color === 'oak' ? textures.wood : color === 'marble' ? textures.stone :
        wood || color === 'concrete' ? (textures[color] ||= wood ? texture('wood',color) : texture(color)) : null;
      const material = mat(map ? '#ffffff' : tint,color === 'concrete' ? .86 : finish === 'enamel' ? .29 : .58,
        map ? {map,bumpMap:map,bumpScale:color === 'marble' ? .002 : .008} : {});
      facadeMaterials.set(key,material);
      return material;
    };
    const facade = facadeMaterial(s.finish.color,palette.front);
    const recesses = new Map();
    function recess(face,shade) {
      const key = face.id+':'+shade;
      if (!recesses.has(key)) {
        const panel = face.clone();
        panel.color.multiplyScalar(shade);
        materials.push(panel);
        recesses.set(key,panel);
      }
      return recesses.get(key);
    }
    const plinth = mat(palette.plinth,.66);
    const countertop = s.finish.worktop === 'stone' ? mat('#ffffff',.29,{map:textures.stone}) :
      mat(palette.top,.47,s.finish.worktop === 'wood' ? {map:textures.wood} : {});
    const splash = s.finish.backsplash === 'tile' ? mat('#ffffff',.53,{map:backsplashTile}) :
      s.finish.backsplash === 'glass' ? mat('#afc7c0',.15,{metalness:.22}) : mat('#ffffff',.34,{map:textures.stone});
    const boxes = [];
    function part(parent,g,m,x,y,z,shadow=true) {
      geometry.push(g);
      const e = new T.Mesh(g,m);
      e.position.set(x,y,z); e.castShadow=shadow;e.receiveShadow=true;parent.add(e);return e;
    }
    let skipTop = hidden.worktop || hidden.lower;
    const box = (p,x,y,z,w,h,d,m,cast=true) => {
      const item = new T.Object3D();
      if (skipTop && m === countertop) return item;
      item.position.set(x,y,z);item.scale.set(w,h,d);p.add(item);
      boxes.push({item,m,cast,root:Object.values(wallGroups).includes(p) ? p : room});
      return item;
    };
    const slab = (x,y,z,w,h,d,m,cast) => box(room,x+w/2,y+h/2,z+d/2,w,h,d,m,cast);
    function tube(parent,a,b,r,m) {
      const begin=new T.Vector3(...a), end=new T.Vector3(...b), delta=end.clone().sub(begin);
      const mpoint=begin.clone().addScaledVector(delta,.5);
      const e=part(parent,new T.CylinderGeometry(r,r,delta.length(),10),m,mpoint.x,mpoint.y,mpoint.z);
      e.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());return e;
    }
    const floorTex = textures[s.finish.floor === 'tile' ? 'tile' : 'parquet'];
    floorTex.repeat.set(W/(s.finish.floor === 'tile' ? 1.15 : 1.47),D/(s.finish.floor === 'tile' ? 1.15 : 1.55));
    if (!hidden.floor) slab(0,-.105,0,W,.105,D,mat('#ffffff',.72,{map:floorTex,bumpMap:floorTex,bumpScale:.016}),false);
    for (const [wall,length] of Object.entries({back:W,left:s.walls.left/1000,right:s.walls.right/1000,front:W})) {
      const side = wall === 'left' || wall === 'right';
      const far = wall === 'right' || wall === 'front';
      const sign = far ? -1 : 1;
      const group = wallGroups[wall] = new T.Group();
      group.position.set(wall === 'right' ? W : 0,0,wall === 'front' ? D : 0);
      room.add(group);
      function panel(x,y,w,h,inset,thickness,material,root = group) {
        if (w <= 0 || h <= 0) return;
        const perpendicular = inset*sign, along = x+w/2;
        return box(root,(wall === 'right' && root === room ? W : 0)+(side ? perpendicular : along),y+h/2,
          (wall === 'front' && root === room ? D : 0)+(side ? along : perpendicular),
          side ? thickness : w,h,side ? w : thickness,material,false);
      }
      const items = s.features.filter(f => f.wall === wall).map(f =>
        ({...f,x:f.start/1000,w:f.width/1000,y:f.sill/1000,h:f.height/1000,d:f.depth/1000}));
      const openings = items.filter(f => !f.d);
      function wallSection(x,y,w,h) {
        panel(x,y,w,h,-.05,.10,paint);
        if (s.finish.backsplash === 'none' || y >= 1.43 || hidden.lower) return;
        for (const m of parts) {
          if (m.row !== wall || m.kind !== 'lower') continue;
          const start = m.start/1000;
          const left = Math.max(x,start), bottom = Math.max(y,m.height);
          panel(left,bottom,Math.min(x+w,start+m.width)-left,Math.min(1.43,y+h)-bottom,.014,.025,splash,room);
        }
      }
      const cuts = [...new Set([0,length,...openings.flatMap(f => [f.x,f.x+f.w])])].sort((a,b) => a-b);
      for (let i=1;i<cuts.length;i++) {
        const x = cuts[i-1], w = cuts[i]-x;
        let y = 0;
        for (const f of openings.filter(f => f.x <= x && f.x+f.w >= cuts[i]).sort((a,b) => a.y-b.y)) {
          wallSection(x,y,w,f.y-y);
          y = f.y+f.h;
        }
        wallSection(x,y,w,H-y);
        if (!openings.some(f => f.y === 0 && f.x <= x && f.x+f.w >= cuts[i])) panel(x,.01,w,.09,.018,.026,pale);
      }
      for (const {type,x,y,w,h,d} of items) {
        if (d) {
          if (hidden.pipes) continue;
          const obstacle = panel(x,y,w,h,d/2,d,type === 'duct' ? pale : paint,room);
          hits.push({bounds:new T.Box3().setFromCenterAndSize(obstacle.position,obstacle.scale)});
        } else if (type === 'window') {
          panel(x,y,w,h,-.045,.024,windowLight);
          for (const edge of [0,(w-.028)/2,w-.028]) panel(x+edge,y,.028,h,-.024,.045,pale);
          for (const edge of [0,h-.028]) panel(x,y+edge,w,.028,-.024,.045,pale);
          panel(x,y-.03,w,.03,0,.16,pale);
        } else {
          panel(x,y,w,h,-.04,.042,walnut);
          for (const edge of [0,w-.028]) panel(x+edge,y,.028,h,-.012,.045,pale);
          panel(x,y+h-.028,w,.028,-.012,.045,pale);
          panel(x+w*.78,y+h*.49,Math.min(.11,w*.2),.025,0,.04,steel);
        }
      }
    }
    const ceiling = wallGroups.ceiling = new T.Group();
    ceiling.name = 'ceiling';
    room.add(ceiling);
    const lamp = new T.Group();lamp.position.set(W*.62,H,D*.47);ceiling.add(lamp);
    const soffitDepth = D*.47+.11;
    box(ceiling,W*.62,H-.03,soffitDepth/2,.98,.06,soffitDepth,paint,false);
    for (const x of [-.34,.34]) {
      if (model(lamp,s.finish.pendant,x,-.06,0)) continue;
      part(lamp,new T.CylinderGeometry(.065,.065,.025,16),frameMat,x,-.0725,0,false);
      tube(lamp,[x,-.085,0],[x,-.25,0],.009,frameMat);
      part(lamp,new T.CylinderGeometry(.07,.128,.12,20),frameMat,x,-.295,0,false);
      part(lamp,new T.CylinderGeometry(.095,.095,.01,20),glow,x,-.356,0,false);
    }
    const thick = (+s.finish.topThickness || 38)/1000, toe = (+s.finish.plinthHeight || 100)/1000+.003;
    const board = (+s.finish.board || 18)/1000, floating = s.finish.plinth === 'float';
    const edgeColor = {dark:'#2b2b2b',light:'#ece7dc',steel:'#b9bdbd'}[s.finish.edge];
    const edging = edgeColor && mat(edgeColor,edgeColor === '#b9bdbd' ? .35 : .6);
    function rim(group,x,y,z,w,d) {
      if (!edging || skipTop || w <= 0 || d <= 0) return;
      for (const sign of [-1,1]) {
        box(group,x,y,z+sign*(d/2+.0005),w,thick-.002,.003,edging,false);
        box(group,x+sign*(w/2+.0005),y,z,.003,thick-.002,d,edging,false);
      }
    }
    function horizontal(group,x,y,z,w,d) {rim(group,x,y,z,w,d);return box(group,x,y,z,w,thick,d,countertop);}
    const top = (x,z,w,d) => {rim(room,x+w/2,.888-thick/2,z+d/2,w,d);return slab(x,.888-thick,z,w,thick,d,countertop);};
    function bowl(cabinet,w,d,material) {
      const vertices = [], indices = [], steps = 9;
      const rings = [[-.018,.887,.034],[-.017,.894,.034],[-.013,.897,.033],
        [.014,.897,.045],[.022,.890,.045],[.033,.772,.048],[.041,.751,.05],[.06,.744,.05]];
      for (const [inset,y,radius] of rings) {
        for (let q=0;q<4;q++) {
          const x = (w/2-inset-radius)*(q===0 || q===3 ? 1 : -1);
          const z = (d/2-inset-radius)*(q<2 ? 1 : -1);
          for (let i=0;i<steps;i++) {
            const a = (q+i/(steps-1))*Math.PI/2;
            vertices.push(x+radius*Math.cos(a),y,z+radius*Math.sin(a));
          }
        }
      }
      const count = steps*4, center = vertices.length/3;
      vertices.push(0,.739,0);
      for (let a=0;a<center;a++) {
        const b = (a+1)%count ? a+1 : a+1-count;
        if (a+count < center) indices.push(a,a+count,b,b,a+count,b+count);
        else indices.push(a,center,b);
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
      g.setIndex(indices);g.computeVertexNormals();
      part(cabinet,g,material,0,0,0);
      for (const [radius,y,color] of [[.046,.742,steel],[.036,.745,dark],[.022,.748,steel]]) {
        part(cabinet,new T.CylinderGeometry(radius,radius,.005,28),color,0,y,-.045);
      }
      for (let i=0;i<8;i++) {
        const a = i*Math.PI/4;
        box(cabinet,Math.cos(a)*.029,.747,Math.sin(a)*.029-.045,.005,.003,.005,steel);
      }
    }
    const sidewaysCabinet = m => m.turn === 90 || m.turn === 270;
    const bowlWidth = width => Math.min(width*.75,.48);
    const bowlDepth = .40;
    if (s.islandWorktop) {
      const {x,z,w,d} = s.islandWorktop;
      const sinks = parts.filter(m => m.row === 'island' && m.type === 'sink').sort((a,b) => a.x-b.x);
      let edge = x;
      for (const sink of sinks) {
        const sideways = sidewaysCabinet(sink);
        const cut = sideways ? bowlDepth : bowlWidth(sink.width);
        const halfDepth = (sideways ? bowlWidth(sink.depth) : bowlDepth)/2;
        const left = sink.x-cut/2, right = sink.x+cut/2;
        top(edge,z,left-edge,d);
        top(left,z,cut,sink.z-halfDepth-z);
        top(left,sink.z+halfDepth,cut,z+d-sink.z-halfDepth);
        edge = right;
      }
      top(edge,z,x+w-edge,d);
    }
    const sharedFree = new Set();
    for (const run of s.freeWorktops ?? []) {
      const group = new T.Group();
      group.position.set(run.x/1000,0,run.z/1000);
      group.rotation.y = run.angle*Math.PI/180;
      room.add(group);
      const d = run.d/1000, y = run.height/1000-thick/2;
      const patch = (left,right,near,far) => {
        if (right > left && far > near) horizontal(group,(left+right)/2,y,(near+far)/2,right-left,far-near);
      };
      let edge = run.start/1000;
      for (const sink of [...run.sinks].sort((a,b) => a.x-b.x)) {
        const half = bowlWidth(sink.w/1000)/2, left = sink.x/1000-half, right = sink.x/1000+half;
        patch(edge,left,-d/2,d/2);
        patch(left,right,-d/2,-bowlDepth/2);
        patch(left,right,bowlDepth/2,d/2);
        edge = right;
      }
      patch(edge,run.end/1000,-d/2,d/2);
      for (const id of run.ids) sharedFree.add(id);
    }
    for (const {x,z,size} of corners) {
      if (!floating) slab(x+.016,0,z+.013,size-.035,toe-.002,size-.035,plinth);
      slab(x+.003,toe-.003,z+.003,size-.006,.891-thick-toe,size-.006,facade);
      top(x,z,size,size);
    }
    for (const m of parts) {
      const {row,kind,type,x,z} = m;
      const sideways = sidewaysCabinet(m);
      const w = sideways ? m.depth : m.width, depth = sideways ? m.width : m.depth;
      // The nominal depth includes the front and worktop lip.
      const inset = row !== 'island' && !m.pose && (kind === 'lower' || kind === 'tall') ? .022 : 0;
      const d = depth-inset;
      const upper=kind==='upper', tall=kind==='tall';
      const furniture = kind === 'furniture';
      const y=furniture ? 0 : upper ? 1.455 : toe;
      const h=m.height-(upper ? 0 : y)-(kind === 'lower' ? thick : 0);
      const side = row === 'left' || row === 'right';
      const t = (m.pose?.angle || 0)*Math.PI/180;
      const halfX = (side ? m.depth : m.width)/2, halfZ = (side ? m.width : m.depth)/2;
      const cx = m.pose ? 0 : x, cz = m.pose ? 0 : z;
      hits.push({id:m.id,axis:new T.Vector3(side ? 0 : 1,0,side ? 1 : 0),
        ...(m.pose ? {angle:t,center:new T.Vector3(x,0,z)} : {}),
        bounds:new T.Box3(new T.Vector3(cx-halfX,y,cz-halfZ),new T.Vector3(cx+halfX,y+h+.045,cz+halfZ))});
      const cabinet = new T.Group();
      cabinet.position.set(x,0,z);
      cabinet.rotation.y=m.pose ? t : (row==='left' ? Math.PI/2 : row==='right' ? -Math.PI/2 : row==='island' ? Math.PI : 0)+(m.turn || 0)*Math.PI/180;
      cabinet.translateZ(-inset/2);
      room.add(cabinet);
      const front = m.front ?? {color:upper ? palette.upperColor : s.finish.color,tint:upper ? palette.upper : palette.front};
      const face = facadeMaterial(front.color,front.tint,front.facade);
      const corpus = {white:'#f1efe9',oak:'#c9a878',graphite:'#3a3c3d'}[s.finish.corpus];
      const shell = corpus ? mat(corpus,.7) : face;
      if (selected===m.id) {
        const bounds = new T.BoxGeometry(w+.008,h+.018,d+.07);
        outline=new T.LineSegments(new T.EdgesGeometry(bounds),new T.LineBasicMaterial({color:0xe7b765,transparent:true,opacity:.88}));
        bounds.dispose();
        geometry.push(outline.geometry); materials.push(outline.material);
        outlineOrigin = new T.Vector3(0,y+h/2,.02).applyAxisAngle(new T.Vector3(0,1,0),cabinet.rotation.y).add(cabinet.position);
        outline.rotation.y = cabinet.rotation.y;
        room.add(outline);
        positionOutline();
      }
      if (furniture) {
        if (type === 'table') {
          const tw = m.angle ? m.length/1000 : w, td = m.angle ? .75 : d;
          if (m.angle) cabinet.rotation.y += m.angle*Math.PI/180;
          const table = model(cabinet,s.finish.tableStyle,0,0,0);
          if (table) {
            table.scale.set(tw,m.height/.75,td/.75);
            continue;
          }
          skipTop = false;
          box(cabinet,0,.725,0,tw,.05,td,countertop);
          skipTop = hidden.worktop || hidden.lower;
          for (const xx of [-1,1]) for (const zz of [-1,1]) box(cabinet,xx*(tw/2-.08),.35,zz*(td/2-.08),.055,.70,.055,walnut);
        } else {
          const stool = model(cabinet,s.finish.stoolStyle,0,0,0);
          if (stool) {
            stool.scale.set(w/.45,m.height/.75,d/.475);
            continue;
          }
          part(cabinet,new T.CylinderGeometry(.21,.21,.045,24),walnut,0,.727,0);
          part(cabinet,new T.CylinderGeometry(.03,.038,.69,12),frameMat,0,.355,0);
          part(cabinet,new T.CylinderGeometry(.18,.195,.026,24),steel,0,.013,0);
          part(cabinet,new T.CylinderGeometry(.14,.14,.018,20),steel,0,.28,0);
        }
        continue;
      }
      if (type === 'freeFridge') {
        const body = s.finish.color === 'graphite' ? dark : steel;
        box(cabinet,0,1,0,w-.012,1.99,d-.038,frameMat);
        for (const [bottom,top] of [[.028,.694],[.704,1.996]]) {
          box(cabinet,0,(bottom+top)/2,d/2,w-.016,top-bottom,.038,body);
          const cy = bottom < .1 ? .505 : .901;
          box(cabinet,-w*.41,cy,d/2+.021,.024,.315,.006,frameMat);
        }
        box(cabinet,0,1.78,d/2+.022,.09,.018,.005,steel);
        continue;
      }
      if (type === 'hood' && s.finish.extractor === 'angled') {
        box(cabinet,0,y+h/2,-.048,w*.4,h,.23,frameMat);
        box(cabinet,0,y+.21,.12,w-.008,.39,.054,glass).rotation.x = .42;
        box(cabinet,0,y+.21,.157,w*.85,.30,.018,dark).rotation.x = .42;
        box(cabinet,0,y+.016,.02,w*.7,.008,.048,glow,false);
        continue;
      }
      if (type === 'hood') {
        const chimney = s.finish.extractor === 'chimney';
        const front = chimney ? .31 : .258;
        const level = chimney ? y+.027 : y-.03;
        box(cabinet,0,level,(front-d/2)/2,w-.006,.054,front+d/2,steel);
        box(cabinet,0,level,front,w-.009,.039,.007,glass);
        for (let i=0;i<5;i++) box(cabinet,.024*(i-2),level,front+.004,.009,.006,.002,i===4 ? glow : steel);
        box(cabinet,0,level-.03,.032,w*.78,.008,.23,frameMat);
        for (let i=-10;i<=10;i++) box(cabinet,i*w*.036,level-.035,.032,.008,.004,.22,steel,false);
        for (const sign of [-1,1]) part(cabinet,new T.CylinderGeometry(.023,.023,.006,16),glow,sign*w*.34,level-.03,front-.052,false);
        if (chimney) {
          const slope = part(cabinet,new T.CylinderGeometry(.22,.5,.145,4,1,false,Math.PI/4),steel,0,y+.126,.065);
          slope.scale.set(w*1.41,1,.65);
          const shaftHeight = h-.148;
          box(cabinet,0,y+h-shaftHeight/2,-.038,w*.42,shaftHeight,.26,steel);
          for (let i=0;i<5;i++) box(cabinet,0,y+h-.095+i*.012,.093,w*.30,.005,.003,frameMat);
          continue;
        }
      }
      const glazed = type === 'glassUpper' || type === 'glassTall' || type === 'glassBase';
      const drawers = type === 'drawers4' ? 4 : type === 'drawers' ? 3 : type === 'drawers2' ? 2 : 0;
      const showShelves = m.shelves != null && (m.open || glazed || s.inside);
      const cutaway = s.inside && (m.shelves != null || drawers || type === 'lift');
      if (m.wineColumns) {
        const columns = m.wineColumns, stepX = (w-.024)/columns, stepY = (h-.024)/6;
        box(cabinet,0,y+h/2,-d/2+.009,w-.036,h,.018,walnut);
        for (const yy of [y+.009,y+h-.009]) box(cabinet,0,yy,0,w-.036,.018,d,shell);
        for (let i=1;i<columns;i++) box(cabinet,-w/2+.012+i*stepX,y+h/2,0,.012,h-.036,d-.004,walnut);
        for (let j=1;j<6;j++) box(cabinet,0,y+.012+j*stepY,0,w-.036,.012,d,walnut);
        const bottles = [];
        for (let i=0;i<columns;i++) for (let j=0;j<6;j++) {
          if ((i*3+j+m.id)%5===0) continue;
          bottles.push([-w/2+.012+(i+.5)*stepX,y+.056+j*stepY]);
        }
        const bottle = (radius,length,offset,material) => {
          const shape = new T.CylinderGeometry(radius,radius,length,16);
          shape.rotateX(Math.PI/2);
          geometry.push(shape);
          const mesh = new T.InstancedMesh(shape,material,bottles.length);
          bottles.forEach(([x,y],i) => mesh.setMatrixAt(i,new T.Matrix4().makeTranslation(x,y,d/2-offset)));
          cabinet.add(mesh);
          batches.push(mesh);
        };
        bottle(.038,.205,.203,glass);
        bottle(.015,.09,.058,frameMat);
        bottle(.017,.035,.03,clay);
        bottle(.011,.005,.011,walnut);
      } else if (showShelves || cutaway) {
        const finish = m.open ? shell : pale;
        box(cabinet,0,y+h/2,-d/2+.014,w-.036,h-.036,.012,walnut);
        for (const edge of [y+board/2,y+h-board/2]) box(cabinet,0,edge,0,w-2*board,board,d,finish);
        if (drawers) {
          for (let i=0;i<drawers;i++) {
            const base = y+.04+i*(h-.036)/drawers;
            const sideHeight = (h-.036)/drawers*.62;
            box(cabinet,0,base,.006,w-.07,.014,d-.07,pale);
            box(cabinet,0,base+.027,d/2-.023,w-.07,.054,.015,walnut);
            for (const sign of [-1,1]) {
              box(cabinet,sign*(w/2-.033),base+sideHeight/2,0,.014,sideHeight,d-.055,pale);
              box(cabinet,sign*(w/2-.023),base+.013,0,.01,.021,d-.052,steel);
            }
          }
        } else {
          const count = m.shelves ?? 1;
          const gap = (h-2*board-count*board)/(count+1);
          const cell = (w-2*board-(m.divider ? board : 0))/(m.divider ? 2 : 1);
          if (m.divider) box(cabinet,0,y+h/2,0,board,h-2*board,d-.041,finish);
          for (const cx of m.divider ? [-(cell+board)/2,(cell+board)/2] : [0]) {
            for (let i=0;i<=count;i++) {
              const level = y+board+i*(gap+board);
              if (i) box(cabinet,cx,level-board/2,0,cell,board,d-.041,finish);
              if (!glazed && !m.open) continue;
              const r = Math.min(.095,cell*.35,(d-.05)*.46);
              const f = d/2-.037-r;
              const style = (m.id+i*3+(cx>0 ? 2 : 0))%5;
              if (style === 0) {
                for (let j=0;j<3;j++) part(cabinet,new T.CylinderGeometry(r,r*.68,.015,24),porcelain,cx,level+.008+j*.016,f,false);
              } else if (style === 1 || style === 3) {
                const height = Math.min(gap*.68,.16);
                for (const sign of style === 1 ? [-1,1] : [0]) {
                  const px = cx+sign*r*.62, size = height*(sign<0 ? 1 : .72);
                  part(cabinet,new T.CylinderGeometry(r*.47,r*.45,size,20),sign<0 ? clay : sign ? porcelain : frameMat,px,level+size/2,f,false);
                  part(cabinet,new T.CylinderGeometry(r*.49,r*.49,.011,20),walnut,px,level+size+.0055,f,false);
                }
              } else if (style === 2) {
                const profile = [[0,0],[.48,0],[.5,.08],[.82,.35],[1,.71],[.93,.71],[.74,.36],[.42,.14],[0,.14]];
                const bowl = new T.LatheGeometry(profile.map(([x,y]) => new T.Vector2(x*r,y*r)),24);
                part(cabinet,bowl,porcelain,cx,level,f,false);
              }
            }
          }
        }
      } else if (['bar','drying','radius','niche'].includes(type)) {
        box(cabinet,0,y+h/2,-d/2+.012,w-.012,h,.024,face);
      } else if (type === 'sink') {
        box(cabinet,0,y+.30,0,w-.005,.60,d-.011,frameMat);
      } else {
        box(cabinet,0,y+h/2,0,w-.005,h,d-.011,frameMat);
      }
      box(cabinet,-w/2+board/2,y+h/2,0,board,h,d,shell);
      if (type !== 'radius') box(cabinet,w/2-board/2,y+h/2,0,board,h,d,shell);
      if (!upper && type !== 'bar' && !floating) box(cabinet,0,toe/2+.0035,-.038,w-.008,toe-.001,d-.096,plinth);
      if (row === 'island' || m.turn || m.pose) box(cabinet,0,y+h/2,-d/2+.009,w,h,.018,shell);
      if (!upper && !tall && type!=='sink' && !sharedFree.has(m.id) && (row !== 'island' || !s.islandWorktop))
        horizontal(cabinet,0,m.height-thick/2,m.pose ? 0 : .011,w,m.pose ? d : d+.022);
      function door(cx,cy,fw,fh,material=face,zpos=d/2+.010) {
        if (material !== face || m.profile === 'plain') {
          box(cabinet,cx,cy,zpos,fw,fh,.020,material);
          return;
        }
        box(cabinet,cx,cy,zpos-.003,fw,fh,.014,recess(face,.32));
        if (m.profile === 'reed') {
          const n = Math.max(4,Math.round(fw/.027)), pitch = fw/n;
          for (let i=0;i<n;i++) box(cabinet,cx-fw/2+(i+.5)*pitch,cy,zpos+.007,pitch*.75,fh,.006,face);
        } else {
          const frame = Math.min(.054,fw*.22,fh*.22);
          for (const sign of [-1,1]) {
            box(cabinet,cx+sign*(fw-frame)/2,cy,zpos+.007,frame,fh,.006,face);
            box(cabinet,cx,cy+sign*(fh-frame)/2,zpos+.007,fw-2*frame,frame,.006,face);
          }
          const iw = fw-2*frame, ih = fh-2*frame;
          if (m.profile === 'lattice') {
            const cols = Math.max(2,Math.round(iw/.055)), rows = Math.max(2,Math.round(ih/.063));
            for (let i=1;i<cols;i++) box(cabinet,cx+iw*(i/cols-.5),cy,zpos+.006,.009,ih,.006,face);
            for (let i=1;i<rows;i++) box(cabinet,cx,cy+ih*(i/rows-.5),zpos+.008,iw,.009,.006,face);
          } else {
            box(cabinet,cx,cy,zpos+.004,iw-.012,ih-.012,.002,recess(face,.83));
          }
        }
      }
      function handle(cx,cy,width,vertical=false,m=gold) {
        if (s.finish.handles === 'push' && m === gold) return;
        const f=d/2+.022, ext=.033;
        if (m === gold && s.finish.handles !== 'gola') {
          const pull = model(cabinet,s.finish.handles === 'black' ? 'matte' : s.finish.handles,cx,cy,f-.003);
          if (pull) {
            pull.scale.x = width/.176;
            pull.rotation.set(Math.PI/2,0,vertical ? Math.PI/2 : 0,'ZXY');
            return;
          }
        }
        if (s.finish.handles === 'gola' && !vertical) {
          box(cabinet,cx,cy+.016,f,width,.017,.016,dark);
          box(cabinet,cx,cy,f+.014,width,.008,.022,m);
          return;
        }
        const points=vertical ? [[cx,cy-width/2],[cx,cy+width/2]] : [[cx-width/2,cy],[cx+width/2,cy]];
        const [a,b]=points.map(([x,y])=>[x,y,f+ext]);
        tube(cabinet,a,b,.008,m);
        for (const [x,y] of points) tube(cabinet,[x,y,f-.009],[x,y,f+ext],.006,m);
      }
      function microwaveAt(cy) {
        const f=d/2, width=Math.min(w-.014,.586);
        door(0,cy,width,.378,steel);
        door(0,cy,width-.009,.354,microwaveGlass,f+.016);
        const x=width*.221, knob=width*.383;
        for (const sign of [-1,1]) box(cabinet,x,cy+sign*.114,f+.042,.013,.017,.036,steel);
        box(cabinet,x,cy,f+.062,.017,.258,.017,steel);
        tube(cabinet,[knob,cy-.023,f+.026],[knob,cy-.023,f+.054],.026,steel);
        tube(cabinet,[knob,cy-.023,f+.054],[knob,cy-.023,f+.056],.020,frameMat);
      }
      function ovenAt(bottom) {
        const f=d/2, ow=w-.019, y=bottom-.141;
        door(0,y+.44,ow,.598,steel);
        door(0,y+.387,ow-.013,.48,dark,f+.015);
        door(0,y+.361,ow-.074,.366,ovenGlass,f+.019);
        door(0,y+.686,ow-.012,.094,fascia,f+.016);
        for (const sign of [-1,1]) {
          const x = sign*ow*.335;
          tube(cabinet,[x,y+.686,f+.026],[x,y+.686,f+.049],.027,dark);
          tube(cabinet,[x,y+.686,f+.049],[x,y+.686,f+.054],.022,steel);
          box(cabinet,x,y+.699,f+.055,.003,.015,.003,dark);
          box(cabinet,x,y+.583,f+.047,.024,.023,.048,steel);
        }
        box(cabinet,0,y+.583,f+.077,ow*.83,.022,.023,steel);
        box(cabinet,0,y+.619,f+.026,ow*.87,.008,.003,frameMat);
        box(cabinet,0,y+.165,f+.026,ow*.9,.004,.003,steel);
      }
      if (glazed && !cutaway) {
        const split = w >= .6;
        const width = (split ? w/2 : w)-.009, height = h-.012;
        for (const cx of split ? [-w/4,w/4] : [0]) {
          for (const sign of [-1,1]) {
            door(cx+sign*(width/2-.016),y+h/2,.032,height,frameMat);
            door(cx,y+h/2+sign*(height/2-.016),width-.064,.032,frameMat);
          }
          box(cabinet,cx,y+h/2,d/2+.008,width-.064,height-.064,.005,smoked,false);
          handle(cx+(cx>0 ? -1 : 1)*(width/2-.016),y+(upper ? .131 : tall ? h*.52 : h-.131),.146,true);
        }
      } else if (type === 'lift' && !cutaway) {
        for (const level of [y,y+h/2]) {
          door(0,level+h/4,w-.012,h/2-.009);
          handle(0,level+.055,w*.32);
        }
      } else if (type === 'radius') {
        for (const fraction of [.03,.36,.68,.98]) {
          const shelf = part(cabinet,new T.CylinderGeometry(.5,.5,.022,20,1,false,0,Math.PI/2),face,-w/2,y+h*fraction,-d/2);
          shelf.scale.set(w*2,1,d*2);
        }
      } else if (type === 'cornerUpper') {
        door(0,y+h/2,w-.018,h-.018);
        handle(0,y+.065,w*.35);
      } else if (type === 'niche') {
        box(cabinet,0,y+.82,0,w-.032,.035,d,face);
        box(cabinet,0,y+1.41,0,w-.032,.035,d,face);
        door(0,y+.41,w-.020,.80);
        door(0,y+1.42+(h-1.433)/2,w-.020,h-1.433);
        handle(w*.34,y+.66,.18,true);handle(w*.34,y+1.58,.18,true);
      } else if (type === 'drying') {
        for (const height of [y+.16,y+.42]) {
          for (let i=1;i<9;i++) box(cabinet,w*(i/9-.5),height,0,.007,.007,d-.038,steel);
          for (const z of [-.11,.11]) box(cabinet,0,height,z,w-.032,.01,.012,steel);
        }
        box(cabinet,0,y+.04,0,w-.032,.02,d-.018,steel);
      } else if (type === 'bar') {
        box(cabinet,0,.64,-.06,w-.055,.026,d*.62,face);
      } else if (type === 'ovenTower' || type === 'duoTower') {
        const bottom = .735, duo = type === 'duoTower';
        const top = bottom+(duo ? 1 : .610);
        door(0,(y+bottom)/2,w-.012,bottom-y-.012);
        handle(0,bottom-.066,w*.4);
        ovenAt(bottom);
        if (duo) microwaveAt(bottom+.799);
        door(0,(top+y+h)/2,w-.012,y+h-top-.012);
        handle(0,top+.066,w*.4);
      } else if (type === 'microwave' || type === 'appliance') {
        const cy = y+h*(type === 'appliance' ? .58 : .5);
        for (const [low,high] of [[y,cy-.194],[cy+.194,y+h]]) door(0,(low+high)/2,w-.012,high-low-.008);
        if (w>.6) for (const sign of [-1,1]) box(cabinet,sign*(w+.59)/4,cy,d/2+.010,(w-.61)/2,.38,.02,face);
        microwaveAt(cy);
      } else if (type === 'wine') {
        door(0,y+h/2,w-.022,h-.016,face);
        door(0,y+h/2,w*.93,.65,glass,d/2+.023);
        for (let i=-2;i<=2;i++) box(cabinet,0,y+h/2+i*.11,d/2+.034,w*.82,.014,.01,steel);
      } else if (type === 'oven' || type === 'ovenOnly') {
        door(0,y+(h-.606)/2,w-.012,h-.619,face);
        ovenAt(y+h-.606);
      } else if (type === 'fridge') {
        door(0,y+.352,w-.012,.691,face);
        door(0,y+.73+(h-.737)/2,w-.012,h-.737,face);
        box(cabinet,0,y+.714,d/2+.004,w-.018,.025,.018,dark);
        for (const offset of [.7,.728]) box(cabinet,0,y+offset,d/2+.016,w-.015,.006,.009,steel);
        handle(w*.36,y+.485,.31,true);
        handle(w*.36,y+1.03,.44,true);
        for (let i=0;i<4;i++) box(cabinet,0,.032+i*.014,d/2-.082,w*.78,.006,.01,frameMat);
      } else if (drawers && !cutaway) {
        for (let i=0;i<drawers;i++) {
          const cy = y+(i+.5)*h/drawers;
          door(0,cy,w-.012,h/drawers-.008,face);handle(0,cy+.052,w*.45);
        }
      } else if (!cutaway && !m.open && !m.wineColumns) {
        const split = type!=='dishwasher' && type!=='hood' && w>=.6;
        for (const cx of split ? [-w/4,w/4] : [0]) {
          door(cx,y+h/2,split ? w/2-.009 : w-.012,h-.012,face);
          const side = s.finish.grip === 'vertical' && !tall && type!=='dishwasher' && type!=='hood' && s.finish.handles !== 'gola';
          if (side) handle(cx+(split && cx>0 ? -1 : 1)*((split ? w/2 : w)/2-.04),y+(upper ? .1 : h-.1),.128,true);
          else handle(cx,y+(tall ? h*.55 : upper ? .065 : h-.067),split ? w*.22 : w*.40,tall);
        }
      }
      if (type === 'oven' || type === 'hob') {
        const hw = Math.min(w-.05,.68);
        box(cabinet,0,.891,.009,hw+.006,.006,.468,steel);
        box(cabinet,0,.896,.009,hw,.006,.464,glass);
        const surface = part(cabinet,new T.PlaneGeometry(hw,.464),hobGlass,0,.9,.009,false);
        surface.rotation.x=-Math.PI/2;
      }
      if (type === 'sink') {
        const basin = s.finish.basin === 'black' ? dark : steel;
        const sw=bowlWidth(w), sd=bowlDepth;
        for (const sign of [-1,1]) {
          if (!sharedFree.has(m.id) && (row !== 'island' || !s.islandWorktop)) {
            horizontal(cabinet,sign*(w+sw)/4,.888-thick/2,.011,(w-sw)/2,d+.022);
            const edge = d/2+(sign > 0 ? .022 : 0);
            horizontal(cabinet,0,.888-thick/2,sign*(edge+sd/2)/2,sw,edge-sd/2);
          }
        }
        const sinkModel = model(cabinet,s.finish.basin,0,.888,0);
        if (sinkModel) sinkModel.scale.set(sw/.48,1,sd/.40);
        else bowl(cabinet,sw,sd,basin);
        if (model(cabinet,'tap_'+s.finish.tap,0,.888,inset-.251)) continue;
        const tap = s.finish.tap === 'black' ? dark : steel;
        const faucet = new T.Group();
        faucet.position.z = inset;
        cabinet.add(faucet);
        tube(faucet,[0,.888,-.251],[0,.899,-.251],.027,tap);
        tube(faucet,[0,.898,-.251],[0,.99,-.251],.022,tap);
        tube(faucet,[0,.948,-.251],[.042,.948,-.251],.014,tap);
        tube(faucet,[.042,.948,-.251],[.049,1.024,-.24],.006,tap);
        if (s.finish.tap === 'black') {
          tube(faucet,[0,.88,-.251],[0,1.14,-.251],.015,dark);
          tube(faucet,[0,1.14,-.251],[0,1.14,-.07],.014,dark);
          tube(faucet,[0,1.14,-.07],[0,1.103,-.07],.013,dark);
        } else {
          const arc = new T.CatmullRomCurve3([[0,.88,-.251],[0,1.09,-.25],[0,1.16,-.18],[0,1.15,-.09],[0,1.10,-.06]].map((p)=>new T.Vector3(...p)));
          part(faucet,new T.TubeGeometry(arc,16,.013,8,false),steel,0,0,0);
        }
        tube(faucet,[0,1.104,-.065],[0,1.079,-.065],.016,tap);
        tube(faucet,[0,1.079,-.065],[0,1.075,-.065],.012,dark);
      }
      if (upper) {
        box(cabinet,0,y-.012,-.032,w-.022,.018,d-.07,type==='hood' ? steel : pale);
        if (s.finish.lighting === 'led') box(cabinet,0,y-.024,d*.26,w*.73,.007,.018,glow,false);
        if (s.finish.lightRail === 'trim' && type !== 'hood') box(cabinet,0,y-.02,d/2-.009,w,.04,.018,face);
        if (s.finish.cornice === 'trim' && y+h+.056 <= H) box(cabinet,0,y+h+.028,.012,w,.056,d+.032,face);
        if (s.finish.rail === 'steel' && type !== 'hood') {
          const z=-d/2+.045;
          box(cabinet,0,1.22,z,w*.84,.015,.015,steel);
          for (const x of [-w*.34,w*.34]) box(cabinet,x,1.22,z-.023,.019,.019,.046,steel);
        }
      }
      const asset = m.prop && s.modelLibrary?.get(m.prop);
      const decor = ['herbs','fruit','boards'].includes(m.prop);
      if (asset && !hidden.worktop && !(decor ? hidden.interior : hidden.tech)) {
        const {bounds,size} = asset;
        const k = Math.min(1,(w-.03)/size.x,(d-.06)/size.z,.46/size.y);
        const center = bounds.getCenter(new T.Vector3());
        model(cabinet,m.prop,-center.x*k,m.height-bounds.min.y*k,.01-center.z*k).scale.setScalar(k);
      }
    }
    room.updateMatrixWorld(true);
    const groups = new Map();
    for (const {item,m,cast,root} of boxes) {
      const key = root.id+':'+m.id+':'+cast;
      if (!groups.has(key)) groups.set(key,{m,cast,root,instances:[]});
      const model = item.matrixWorld.clone();
      if (root !== room) model.premultiply(root.matrixWorld.clone().invert());
      groups.get(key).instances.push(model);
      item.parent.remove(item);
    }
    for (const {m,cast,root,instances} of groups.values()) {
      const mesh = new T.InstancedMesh(unitBox,m,instances.length);
      instances.forEach((matrix,i) => mesh.setMatrixAt(i,matrix));
      mesh.castShadow = cast;mesh.receiveShadow = true;root.add(mesh);batches.push(mesh);
    }
    if (s.contour) {
      // Technical drawing: white faces with every edge inked, or edges only.
      const paper = new T.MeshBasicMaterial({color:0xffffff,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
      const ink = new T.LineBasicMaterial({color:0x2a2a2a});
      materials.push(paper,ink);
      const edges = new Map(), meshes = [], v = new T.Vector3(), matrix = new T.Matrix4();
      room.traverse(o => {if (o.isMesh) meshes.push(o);});
      for (const o of meshes) {
        if (!edges.has(o.geometry)) {
          const e = new T.EdgesGeometry(o.geometry,25);
          edges.set(o.geometry,e.attributes.position);
          e.dispose();
        }
        const source = edges.get(o.geometry), points = [];
        for (let i=0;i<(o.isInstancedMesh ? o.count : 1);i++) {
          if (o.isInstancedMesh) o.getMatrixAt(i,matrix);
          for (let j=0;j<source.count;j++) {
            v.fromBufferAttribute(source,j);
            if (o.isInstancedMesh) v.applyMatrix4(matrix);
            points.push(v.x,v.y,v.z);
          }
        }
        const g = new T.BufferGeometry();
        g.setAttribute('position',new T.Float32BufferAttribute(points,3));
        geometry.push(g);
        const lines = new T.LineSegments(g,ink);
        lines.position.copy(o.position);lines.quaternion.copy(o.quaternion);lines.scale.copy(o.scale);
        o.parent.add(lines);
        if (s.contour === 'ghost') o.visible = false;
        else {
          originalMaterials.set(o,o.material);
          o.material = paper;
          o.castShadow = false;
        }
      }
    }
    daylight.castShadow = s.shadows !== false && !s.contour;
    daylight.target.position.set(W*.43,.4,D*.32);
    daylight.position.copy(daylight.target.position).add(new T.Vector3(-1.5,5.4,3.4));
    renderer.shadowMap.needsUpdate = true;
    dims=[W,D,s.layout,H];
    const nextSize = dims.join(':');
    if (size !== nextSize && (!size || autoFrame || aisleFocus)) {size=nextSize;setCamera(preset);}
    else {size=nextSize;invalidate();}
  }
  function snapshot() {
    if (!dims.length || renderer.getContext().isContextLost()) return '';
    const previewVisible = preview.visible;
    const size = renderer.getSize(new T.Vector2());
    const aspect = camera.aspect;
    const hidden = !host.clientWidth;
    if (hidden) {
      const w = host.parentElement.clientWidth, h = host.parentElement.clientHeight;
      if (!w || !h) return '';
      renderer.setSize(w,h,false);
      camera.aspect = w/h;
      camera.updateProjectionMatrix();
    }
    try {
      if (outline) outline.visible = false;
      preview.visible = false;
      updateWalls();
      fitDepth();
      renderer.render(scene,camera);
      return canvas.toDataURL('image/png');
    } finally {
      if (outline) outline.visible = true;
      preview.visible = previewVisible;
      if (hidden) {
        renderer.setSize(size.x,size.y,false);
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
    }
  }
  // Flatten the room in metres, keeping each material's triangles and texture coordinates together.
  function collectModel(withTextures) {
    room.updateMatrixWorld(true);
    const groups = new Map(), v = new T.Vector3(), texCoord = new T.Vector2();
    const local = new T.Matrix4(), world = new T.Matrix4(), normalMatrix = new T.Matrix3();
    function append(geometry,material,start,end) {
      const {position,normal,uv} = geometry.attributes;
      const map = withTextures && uv && material.map?.image ? material.map : null;
      const key = material.id+':'+!!map;
      if (!groups.has(key)) {
        if (map?.matrixAutoUpdate) map.updateMatrix();
        groups.set(key,{material,map,positions:[],normals:[],uvs:[],indices:[]});
      }
      const group = groups.get(key);
      const vertices = new Map();
      function vertex(offset) {
        const i = geometry.index ? geometry.index.getX(offset) : offset;
        if (vertices.has(i)) return vertices.get(i);
        const index = group.positions.length/3;
        vertices.set(i,index);
        v.fromBufferAttribute(position,i).applyMatrix4(world);
        group.positions.push(v.x,v.y,v.z);
        v.fromBufferAttribute(normal,i).applyNormalMatrix(normalMatrix);
        group.normals.push(v.x,v.y,v.z);
        if (map) {
          // glTF images start at the top left. Leave wrapping to the sampler, even across a tile edge.
          texCoord.fromBufferAttribute(uv,i).applyMatrix3(map.matrix);
          group.uvs.push(texCoord.x,map.flipY ? 1-texCoord.y : texCoord.y);
        }
        return index;
      }
      const flipped = world.determinant() < 0;
      for (let j=start;j+2<end;j+=3) {
        const a = vertex(j), b = vertex(j+1), c = vertex(j+2);
        group.indices.push(a,flipped ? c : b,flipped ? b : c);
      }
    }
    room.traverse(mesh => {
      if (!mesh.isMesh || !mesh.geometry.attributes.position) return;
      for (let p=mesh.parent;p && p !== room;p=p.parent) if (p === wallGroups.ceiling) return;
      let geometry = mesh.geometry;
      if (!geometry.attributes.normal) {
        geometry = geometry.clone();
        geometry.computeVertexNormals();
      }
      const material = originalMaterials.get(mesh) || mesh.material;
      const {drawRange,index,attributes} = geometry;
      const end = Math.min(index ? index.count : attributes.position.count,drawRange.start+drawRange.count);
      for (let i=0;i<(mesh.isInstancedMesh ? mesh.count : 1);i++) {
        world.copy(mesh.matrixWorld);
        if (mesh.isInstancedMesh) {
          mesh.getMatrixAt(i,local);
          world.multiply(local);
        }
        normalMatrix.getNormalMatrix(world);
        if (Array.isArray(material)) {
          for (const part of geometry.groups) {
            const m = material[part.materialIndex];
            if (m) append(geometry,m,Math.max(drawRange.start,part.start),Math.min(end,part.start+part.count));
          }
        } else append(geometry,material,drawRange.start,end);
      }
    });
    return [...groups.values()].filter(g => g.indices.length);
  }
  function exportModel(format) {
    const list = collectModel(format === 'glb' || format === 'gltf');
    if (!list.length) return null;
    if (format === 'obj') {
      const lines = ['# Мебельный бутик 48 — кухня, метры'];
      let offset = 1;
      list.forEach((g,n) => {
        lines.push('g material_'+(n+1));
        for (let i=0;i<g.positions.length;i+=3) lines.push('v '+g.positions.slice(i,i+3).map(x => +x.toFixed(4)).join(' '));
        for (let i=0;i<g.normals.length;i+=3) lines.push('vn '+g.normals.slice(i,i+3).map(x => +x.toFixed(3)).join(' '));
        for (let i=0;i<g.indices.length;i+=3) lines.push('f '+g.indices.slice(i,i+3).map(k => `${k+offset}//${k+offset}`).join(' '));
        offset += g.positions.length/3;
      });
      return new Blob([lines.join('\n')],{type:'text/plain'});
    }
    if (format === 'dae') return colladaModel(list);
    return gltfModel(list,format === 'glb');
  }

  function colladaModel(list) {
    const date = new Date().toISOString();
    const effects = [], materials = [], geometries = [], nodes = [];
    function source(id,values) {
      return `<source id="${id}">
        <float_array id="${id}-array" count="${values.length}">${new Float32Array(values).join(' ')}</float_array>
        <technique_common><accessor source="#${id}-array" count="${values.length/3}" stride="3">
          <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
        </accessor></technique_common>
      </source>`;
    }
    list.forEach(({material,positions,normals,indices},i) => {
      const color = material.color.toArray().join(' ');
      const specular = material.metalness ?? 0;
      const alpha = material.transparent ? material.opacity : 1;
      effects.push(`<effect id="effect${i}"><profile_COMMON><technique sid="common"><phong>
        <diffuse><color>${color} 1</color></diffuse>
        <specular><color>${specular} ${specular} ${specular} 1</color></specular>
        <shininess><float>${(1-(material.roughness ?? 1))*128}</float></shininess>
        <transparent opaque="A_ONE"><color>1 1 1 ${alpha}</color></transparent>
        <transparency><float>1</float></transparency>
      </phong></technique></profile_COMMON></effect>`);
      materials.push(`<material id="material${i}"><instance_effect url="#effect${i}"/></material>`);
      geometries.push(`<geometry id="geometry${i}"><mesh>
        ${source('positions'+i,positions)}
        ${source('normals'+i,normals)}
        <vertices id="vertices${i}"><input semantic="POSITION" source="#positions${i}"/></vertices>
        <triangles count="${indices.length/3}" material="slot${i}">
          <input semantic="VERTEX" source="#vertices${i}" offset="0"/>
          <input semantic="NORMAL" source="#normals${i}" offset="0"/>
          <p>${indices.join(' ')}</p>
        </triangles>
      </mesh></geometry>`);
      nodes.push(`<node id="part${i}"><instance_geometry url="#geometry${i}">
        <bind_material><technique_common>
          <instance_material symbol="slot${i}" target="#material${i}"/>
        </technique_common></bind_material>
      </instance_geometry></node>`);
    });
    return new Blob([`<?xml version="1.0" encoding="UTF-8"?>
      <COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
        <asset><created>${date}</created><modified>${date}</modified><unit name="meter" meter="1"/><up_axis>Y_UP</up_axis></asset>
        <library_effects>${effects.join('')}</library_effects>
        <library_materials>${materials.join('')}</library_materials>
        <library_geometries>${geometries.join('')}</library_geometries>
        <library_visual_scenes><visual_scene id="kitchen">${nodes.join('')}</visual_scene></library_visual_scenes>
        <scene><instance_visual_scene url="#kitchen"/></scene>
      </COLLADA>`],{type:'model/vnd.collada+xml'});
  }

  function textureBlob(image) {
    let canvas = image;
    if (!image.toBlob) {
      canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth || image.width;
      canvas.height = image.naturalHeight || image.height;
      canvas.getContext('2d').drawImage(image,0,0);
    }
    return new Promise((resolve,reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG encoding failed')),'image/png');
    });
  }

  function dataURI(blob) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function gltfModel(list,binary) {
    const chunks = [], views = [], accessors = [];
    const sources = [], samplers = [], textures = [];
    function wrap(mode) {
      if (mode === T.RepeatWrapping) return 10497;
      if (mode === T.MirroredRepeatWrapping) return 33648;
      return 33071;
    }
    function textureIndex(map) {
      const wrapS = wrap(map.wrapS), wrapT = wrap(map.wrapT);
      let sampler = samplers.findIndex(s => s.wrapS === wrapS && s.wrapT === wrapT);
      if (sampler < 0) sampler = samplers.push({wrapS,wrapT})-1;
      let source = sources.indexOf(map.image);
      if (source < 0) source = sources.push(map.image)-1;
      const index = textures.findIndex(t => t.source === source && t.sampler === sampler);
      return index < 0 ? textures.push({source,sampler})-1 : index;
    }
    let length = 0;
    const add = (array,target,accessor) => {
      views.push({buffer:0,byteOffset:length,byteLength:array.byteLength,target});
      accessors.push({bufferView:views.length-1,...accessor});
      chunks.push(array);
      length += array.byteLength;
      return accessors.length-1;
    };
    const primitives = list.map((g,n) => {
      const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
      const positions = new Float32Array(g.positions);
      positions.forEach((x,i) => {min[i%3] = Math.min(min[i%3],x);max[i%3] = Math.max(max[i%3],x);});
      const count = g.positions.length/3;
      const indices = add(new Uint32Array(g.indices),34963,{componentType:5125,count:g.indices.length,type:'SCALAR'});
      const attributes = {
        POSITION:add(positions,34962,{componentType:5126,count,type:'VEC3',min,max}),
        NORMAL:add(new Float32Array(g.normals),34962,{componentType:5126,count,type:'VEC3'})
      };
      if (g.map) attributes.TEXCOORD_0 = add(new Float32Array(g.uvs),34962,{componentType:5126,count,type:'VEC2'});
      return {material:n,indices,attributes};
    });
    const materials = list.map(({material:m,map}) => {
      const pbr = {
        baseColorFactor:[m.color.r,m.color.g,m.color.b,m.opacity ?? 1],
        metallicFactor:m.metalness ?? 0,roughnessFactor:m.roughness ?? 1
      };
      if (map) pbr.baseColorTexture = {index:textureIndex(map)};
      const result = {pbrMetallicRoughness:pbr};
      if (m.transparent) result.alphaMode = 'BLEND';
      if (m.side === T.DoubleSide) result.doubleSided = true;
      if (m.emissive) result.emissiveFactor = m.emissive.toArray().map(x => Math.min(1,x*m.emissiveIntensity));
      return result;
    });
    const json = {asset:{version:'2.0',generator:'mebelbutik-48'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:'Кухня'}],
      meshes:[{primitives}],materials,accessors,bufferViews:views};
    if (sources.length) {
      json.samplers = samplers;
      json.textures = textures;
      json.images = [];
      for (const source of sources) {
        const image = await textureBlob(source);
        if (binary) {
          json.images.push({bufferView:views.length,mimeType:image.type});
          views.push({buffer:0,byteOffset:length,byteLength:image.size});
          const padding = (4-image.size%4)%4;
          chunks.push(image,new Uint8Array(padding));
          length += image.size+padding;
        } else json.images.push({uri:await dataURI(image)});
      }
    }
    json.buffers = [{byteLength:length}];
    if (!binary) {
      json.buffers[0].uri = await dataURI(new Blob(chunks,{type:'application/octet-stream'}));
      return new Blob([JSON.stringify(json)],{type:'model/gltf+json'});
    }
    const text = new TextEncoder().encode(JSON.stringify(json));
    const padded = new Uint8Array(Math.ceil(text.length/4)*4).fill(32);
    padded.set(text);
    const header = new Uint32Array([0x46546C67,2,28+padded.length+length,padded.length,0x4E4F534A]);
    return new Blob([header,padded,new Uint32Array([length,0x004E4942]),...chunks],{type:'model/gltf-binary'});
  }
  return {build,setCamera,moveCamera,snapshot,exportModel,refresh:schedule,placeAtPointer,setPlacementPreview};
};
