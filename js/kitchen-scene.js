window.createKitchenScene = function (host, onLost, edit) {
  'use strict';
  const T = window.THREE;
  const phone = matchMedia('(max-width:820px)').matches;
  const renderer = new T.WebGLRenderer({antialias:false,powerPreference:'high-performance'});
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
  const camera = new T.PerspectiveCamera(36,1,.08,80);
  const controls = new T.OrbitControls(camera,renderer.domElement);
  Object.assign(controls,{minDistance:1.6,maxDistance:28,minPolarAngle:.08,maxPolarAngle:Math.PI*.485,minAzimuthAngle:-1.33,maxAzimuthAngle:1.33,enablePan:false,enableDamping:true,dampingFactor:.13});
  const room = new T.Group();
  const hits = [];
  const ray = new T.Raycaster();
  const canvas = renderer.domElement;
  let pointer, outline, outlineOrigin;
  function pointerRay(event) {
    const rect = canvas.getBoundingClientRect();
    camera.updateMatrixWorld();
    ray.setFromCamera(new T.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
    return ray.ray;
  }
  function pick(event) {
    const line = pointerRay(event);
    let nearest, distance = Infinity;
    for (const hit of hits) {
      const point = line.intersectBox(hit.bounds,new T.Vector3());
      if (!point) continue;
      const d = point.distanceToSquared(ray.ray.origin);
      if (d < distance) {nearest = {...hit,point};distance = d;}
    }
    return nearest?.axis ? nearest : null;
  }
  canvas.addEventListener('pointerdown',(event) => {
    if (pointer && !event.isPrimary && event.pointerType === 'touch') {
      pointer = null;
      controls.enabled = true;
      edit.end(false);
      positionOutline();
      return;
    }
    if (!event.isPrimary || event.button !== 0 || pointer) return;
    const hit = pick(event);
    if (!hit) {edit.deselect();return;}
    const direction = ray.ray.direction;
    const normal = direction.clone().addScaledVector(hit.axis,-direction.dot(hit.axis));
    if (normal.lengthSq() < .015**2) return;
    const plane = new T.Plane().setFromNormalAndCoplanarPoint(normal.normalize(),hit.point);
    pointer = {id:event.pointerId,x:event.clientX,y:event.clientY,plane,origin:hit.point,direction:hit.axis,offset:0};
    controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    event.stopImmediatePropagation();
    edit.start(hit.id);
  },true);
  function movePointer(event) {
    if (pointer?.id !== event.pointerId) return;
    if (!pointer.moved && Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y) < 6) return;
    const line = pointerRay(event);
    if (Math.abs(line.direction.dot(pointer.plane.normal)) < .015) return;
    const point = line.intersectPlane(pointer.plane,new T.Vector3());
    if (!point) return;
    pointer.moved = true;
    pointer.offset = edit.move(point.sub(pointer.origin).dot(pointer.direction)*1000);
    positionOutline();
  }
  canvas.addEventListener('pointermove',movePointer);
  for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,(event) => {
    if (pointer?.id !== event.pointerId) return;
    if (name === 'pointerup') movePointer(event);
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
  const backsplashTile = textures.tile.clone();
  backsplashTile.needsUpdate = true;
  const linear = (color) => new T.Color(color).convertSRGBToLinear();
  const unitBox = new T.BoxGeometry(1,1,1);
  let materials = [], geometry = [], size = '', dims = [], preset = 'studio';
  let frame = 0, dirty = false, moving = false, lastFrame = 0, slowFrames = 0;
  let lowQuality = false, autoFrame = false, pendingSize = false;
  let wallGroups = {}, batches = [], viewportWidth, viewportHeight;
  function updateWalls() {
    const [w,d,,h] = dims;
    wallGroups.back.visible = camera.position.z > 0;
    wallGroups.left.visible = camera.position.x > 0;
    wallGroups.right.visible = camera.position.x < w-.15;
    wallGroups.front.visible = camera.position.z < d-.15;
    wallGroups.ceiling.visible = preset !== 'aerial' && camera.position.y < h-.06;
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
      const start = performance.now();
      renderer.render(scene,camera);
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
    camera.updateProjectionMatrix();
    schedule();
  }
  new ResizeObserver(() => {
    if (autoFrame && !pointer && host.clientWidth && host.clientHeight) setCamera('studio');
    else resize();
  }).observe(host);
  function moveCamera(direction) {
    autoFrame = false;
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
  function setCamera(next, aspect = host.parentElement.clientWidth/Math.max(1,host.parentElement.clientHeight)) {
    // Clear any residual orbit momentum before applying an exact preset.
    if (moving) {
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = true;
    }
    preset = next;
    const [w,d,layout] = dims;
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
    autoFrame = next === 'studio';
    if (autoFrame && hits.length) {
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
      camera.position.sub(controls.target).setLength(radius).add(controls.target);
    }
    controls.update();
    edit.cameraChanged(next);
    invalidate();
  }
  function build(s, parts, palette, selected, corners) {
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
    const glow = mat('#fff4ce',.7,{emissive:linear('#ffe3aa'),emissiveIntensity:.85});
    const windowLight = mat('#e2f1f6',.45,{emissive:linear('#c8e8ff'),emissiveIntensity:.46});
    const gold = mat(palette.handle,.28,{metalness:.68});
    const paint = mat(palette.wall,.95,{map:textures.paint,bumpMap:textures.paint,bumpScale:.011});
    const pale = mat('#e4dbcb',.83), walnut = mat('#bd946b',.65,{map:textures.wood});
    const panels = [];
    const facadeMaterial = (color,tint) => {
      const wood = ['ash','walnut'].includes(color);
      const map = color === 'oak' ? textures.wood : color === 'marble' ? textures.stone :
        wood || color === 'concrete' ? (textures[color] ||= wood ? texture('wood',color) : texture(color)) : null;
      return mat(map ? '#ffffff' : tint,color === 'concrete' ? .86 : s.finish.facade === 'enamel' ? .29 : .58,
        map ? {map,bumpMap:map,bumpScale:color === 'marble' ? .002 : .008} : {});
    };
    const facade = facadeMaterial(s.finish.color,palette.front);
    const upperFace = palette.upperColor === s.finish.color ? facade : facadeMaterial(palette.upperColor,palette.upper);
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
    const box = (p,x,y,z,w,h,d,m,cast=true) => {
      const item = new T.Object3D();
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
    slab(0,-.105,0,W,.105,D,mat('#ffffff',.72,{map:floorTex,bumpMap:floorTex,bumpScale:.016}),false);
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
      const cuts = [...new Set([0,length,...openings.flatMap(f => [f.x,f.x+f.w])])].sort((a,b) => a-b);
      for (let i=1;i<cuts.length;i++) {
        const x = cuts[i-1], w = cuts[i]-x;
        let y = 0;
        for (const f of openings.filter(f => f.x <= x && f.x+f.w >= cuts[i]).sort((a,b) => a.y-b.y)) {
          panel(x,y,w,f.y-y,-.05,.10,paint);
          y = f.y+f.h;
        }
        panel(x,y,w,H-y,-.05,.10,paint);
        if (!openings.some(f => f.y === 0 && f.x <= x && f.x+f.w >= cuts[i])) panel(x,.01,w,.09,.018,.026,pale);
      }
      for (const {type,x,y,w,h,d} of items) {
        if (d) {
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
      part(lamp,new T.CylinderGeometry(.065,.065,.025,16),frameMat,x,-.0725,0,false);
      tube(lamp,[x,-.085,0],[x,-.25,0],.009,frameMat);
      part(lamp,new T.CylinderGeometry(.07,.128,.12,20),frameMat,x,-.295,0,false);
      part(lamp,new T.CylinderGeometry(.095,.095,.01,20),glow,x,-.356,0,false);
    }
    function horizontal(group,x,y,z,w,d) {return box(group,x,y,z,w,.038,d,countertop);}
    if (s.islandWorktop) {
      const {x,z,w,d} = s.islandWorktop;
      const sinks = parts.filter(m => m.row === 'island' && m.type === 'sink').sort((a,b) => a.x-b.x);
      let edge = x;
      for (const sink of sinks) {
        const cut = Math.min(sink.width*.75,.48);
        const left = sink.x-cut/2, right = sink.x+cut/2;
        slab(edge,.85,z,left-edge,.038,d,countertop);
        slab(left,.85,z,cut,.038,sink.z-.20-z,countertop);
        slab(left,.85,sink.z+.20,cut,.038,z+d-sink.z-.20,countertop);
        edge = right;
      }
      slab(edge,.85,z,x+w-edge,.038,d,countertop);
    }
    for (const {x,z,size} of corners) {
      slab(x+.016,0,z+.013,size-.035,.101,size-.035,plinth);
      slab(x+.003,.10,z+.003,size-.006,.75,size-.006,facade);
      slab(x,.85,z,size,.038,size,countertop);
    }
    for (const m of parts) {
      const {row,width:w,depth:d,kind,type,x,z} = m;
      const upper=kind==='upper', tall=kind==='tall';
      const furniture = kind === 'furniture';
      const y=furniture ? 0 : upper ? 1.455 : .103, h=furniture ? .75 : upper ? .72 : tall ? 2.073 : .747;
      const side = row === 'left' || row === 'right';
      const halfX = (side ? d : w)/2, halfZ = (side ? w : d)/2;
      hits.push({id:m.id,axis:new T.Vector3(side ? 0 : 1,0,side ? 1 : 0),
        bounds:new T.Box3(new T.Vector3(x-halfX,y,z-halfZ),new T.Vector3(x+halfX,y+h+.045,z+halfZ))});
      const cabinet = new T.Group();
      cabinet.position.set(x,0,z);
      cabinet.rotation.y=row==='left' ? Math.PI/2 : row==='right' ? -Math.PI/2 : row==='island' ? Math.PI : 0;
      room.add(cabinet);
      const face = upper ? upperFace : facade;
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
          box(cabinet,0,.725,0,w,.05,d,countertop);
          for (const xx of [-1,1]) for (const zz of [-1,1]) box(cabinet,xx*(w/2-.08),.35,zz*(d/2-.08),.055,.70,.055,walnut);
        } else {
          part(cabinet,new T.CylinderGeometry(.21,.21,.045,24),walnut,0,.727,0);
          part(cabinet,new T.CylinderGeometry(.03,.038,.69,12),frameMat,0,.355,0);
          part(cabinet,new T.CylinderGeometry(.18,.195,.026,24),steel,0,.013,0);
          part(cabinet,new T.CylinderGeometry(.14,.14,.018,20),steel,0,.28,0);
        }
        continue;
      }
      if (type === 'hood' && s.finish.extractor === 'chimney') {
        box(cabinet,0,y+.07,-.026,w,.14,d,steel);
        box(cabinet,0,y+.41,-d*.23,w*.43,.57,d*.52,steel);
        continue;
      }
      if (['shelves','bar','drying','radius','niche'].includes(type)) {
        box(cabinet,0,y+h/2,-d/2+.012,w-.012,h,.024,face);
      } else if (type === 'sink') {
        box(cabinet,0,y+.30,0,w-.005,.60,d-.011,frameMat);
      } else {
        box(cabinet,0,y+h/2,0,w-.005,h,d-.011,frameMat);
      }
      box(cabinet,-w/2+.009,y+h/2,0,.018,h,d,face);
      if (type !== 'radius') box(cabinet,w/2-.009,y+h/2,0,.018,h,d,face);
      if (!upper && type !== 'bar') box(cabinet,0,.055,-.038,w-.008,.102,d-.096,plinth);
      if (row === 'island') box(cabinet,0,y+h/2,-d/2+.009,w,h,.018,face);
      if (!upper && !tall && type!=='sink' && (row !== 'island' || !s.islandWorktop)) horizontal(cabinet,0,.869,.007,w+.003,d+.030);
      function door(cx,cy,fw,fh,material=face,zpos=d/2+.010) {
        box(cabinet,cx,cy,zpos,fw,fh,.020,material);
      }
      function handle(cx,cy,width,vertical=false,m=gold) {
        if (s.finish.handles === 'push' && m === gold) return;
        const f=d/2+.022, ext=.033;
        if (s.finish.handles === 'gola' && !vertical) {
          box(cabinet,cx,cy+.016,f,width,.017,.016,dark);
          box(cabinet,cx,cy,f+.014,width,.008,.022,m);
          return;
        }
        const points=vertical ? [[cx,cy-width/2],[cx,cy+width/2]] : [[cx-width/2,cy],[cx+width/2,cy]];
        const [a,b]=points.map(([x,y])=>[x,y,f+ext]);
        tube(cabinet,a,b,.008,m);
        for (const [x,y] of points) tube(cabinet,[x,y,f],[x,y,f+ext],.006,m);
      }
      if (!upper && !tall && row !== 'island' && s.finish.backsplash !== 'none') {
        box(cabinet,0,1.17,-d/2+.014,w,.52,.025,splash,false);
      }
      if (type === 'radius') {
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
        door(0,y+1.74,w-.020,.64);
        handle(w*.34,y+.66,.18,true);handle(w*.34,y+1.58,.18,true);
      } else if (type === 'shelves') {
        for (const fraction of [.03,.36,.68,.98]) box(cabinet,0,y+h*fraction,0,w-.032,.023,d-.018,face);
      } else if (type === 'drying') {
        for (const height of [y+.16,y+.42]) {
          for (let i=1;i<9;i++) box(cabinet,w*(i/9-.5),height,0,.007,.007,d-.038,steel);
          for (const z of [-.11,.11]) box(cabinet,0,height,z,w-.032,.01,.012,steel);
        }
        box(cabinet,0,y+.04,0,w-.032,.02,d-.018,steel);
      } else if (type === 'bar') {
        box(cabinet,0,.64,-.06,w-.055,.026,d*.62,face);
      } else if (type === 'microwave' || type === 'appliance' || type === 'wine') {
        door(0,y+h/2,w-.022,h-.016,face);
        const cy = y+h*(type === 'appliance' ? .58 : .5);
        door(0,cy,w*.93,type === 'wine' ? .65 : .31,glass,d/2+.023);
        if (type === 'wine') {
          for (let i=-2;i<=2;i++) box(cabinet,0,cy+i*.11,d/2+.034,w*.82,.014,.01,steel);
        } else {
          door(w*.34,cy,w*.15,.29,steel,d/2+.035);
        }
      } else if (type === 'oven' || type === 'ovenOnly') {
        door(0,y+.06,w-.015,.108,face);
        door(0,y+.42,w-.035,.59,dark);
        door(0,y+.38,w-.088,.395,glass,d/2+.023);
        door(0,y+.65,w-.045,.09,steel,d/2+.022);
        handle(0,y+.603,w*.69,false,steel);
        for (const x of [-w*.27,w*.27]) tube(cabinet,[x,y+.65,d/2+.031],[x,y+.65,d/2+.052],.016,frameMat);
      } else if (type === 'fridge') {
        door(0,y+.66,w-.012,1.31,face);
        door(0,y+1.7,w-.012,.73,face);
        handle(w*.31,y+.96,.27,true);
        handle(w*.31,y+1.55,.21,true);
      } else if (type === 'drawers' || type === 'drawers2') {
        for (const [cy,fh] of type === 'drawers' ? [[.233,.249],[.490,.254],[.732,.22]] : [[.292,.365],[.663,.365]]) {
          door(0,cy,w-.012,fh,face);handle(0,cy+.052,w*.45);
        }
      } else {
        const split = type!=='dishwasher' && type!=='hood' && w>=.59;
        for (const cx of split ? [-w/4,w/4] : [0]) {
          door(cx,y+h/2,split ? w/2-.009 : w-.012,h-.012,face);
          handle(cx,y+(upper ? .065 : h-.067),split ? w*.22 : w*.40,tall);
        }
      }
      if (type === 'oven' || type === 'hob') {
        box(cabinet,0,.896,.022,w*.84,.014,.43,glass);
        for (const x of [-w*.22,w*.22]) for (const z of [-.087,.11]) {
          const ring=part(cabinet,new T.RingGeometry(.056,.058,20),steel,x,.905,z,false);
          ring.rotation.x=-Math.PI/2;
        }
      }
      if (type === 'sink') {
        const basin = s.finish.basin === 'black' ? dark : steel;
        const sw=Math.min(w*.75,.48), sd=.40;
        for (const sign of [-1,1]) {
          if (row !== 'island' || !s.islandWorktop) {
            horizontal(cabinet,sign*(w+sw)/4,.869,.007,(w-sw)/2+.004,d+.03);
            horizontal(cabinet,0,.869,sign*(d+sd)/4+.007,sw,(d-sd)/2+.019);
          }
          box(cabinet,sign*(sw/2-.012),.807,0,.022,.122,sd,basin);
          box(cabinet,0,.807,sign*(sd/2-.01),sw,.122,.020,basin);
        }
        box(cabinet,0,.748,0,sw,.018,sd,basin);
        if (s.finish.tap === 'black') {
          tube(cabinet,[0,.88,-.251],[0,1.14,-.251],.015,dark);
          tube(cabinet,[0,1.14,-.251],[0,1.14,-.07],.014,dark);
        } else {
          const arc = new T.CatmullRomCurve3([[0,.88,-.251],[0,1.09,-.25],[0,1.16,-.18],[0,1.15,-.09],[0,1.10,-.06]].map((p)=>new T.Vector3(...p)));
          part(cabinet,new T.TubeGeometry(arc,16,.013,8,false),steel,0,0,0);
        }
      }
      if (upper) {
        box(cabinet,0,y-.012,-.032,w-.022,.018,d-.07,type==='hood' ? steel : pale);
        if (s.finish.lighting === 'led') box(cabinet,0,y-.024,d*.26,w*.73,.007,.018,glow,false);
        if (s.finish.cornice === 'trim') box(cabinet,0,y+h+.028,.012,w,.056,d+.032,face);
        if (type==='hood') box(cabinet,0,y-.022,0,w*.71,.006,.15,frameMat,false);
        if (s.finish.rail === 'steel' && type !== 'hood') {
          const z=-d/2+.045;
          box(cabinet,0,1.22,z,w*.84,.015,.015,steel);
          for (const x of [-w*.34,w*.34]) box(cabinet,x,1.22,z-.023,.019,.019,.046,steel);
        }
      }
      if (type==='base' && row==='back' && !panels.length) panels.push(cabinet);
    }
    const decor = panels[0];
    if (decor) {
      const ceramic=mat('#ad7956',.64), foliage=mat('#516749',.85);
      part(decor,new T.CylinderGeometry(.077,.058,.14,14),ceramic,.00,.96,-.11);
      for(let i=0;i<8;i++) {
        const a=i*2.399;
        const end=[Math.sin(a)*.14,1.12+(i%3)*.047,-.11+Math.cos(a)*.15];
        tube(decor,[0,1.0,-.11],end,.004,foliage);
        const leaf=part(decor,new T.SphereGeometry(.072,9,6),foliage,...end,false);
        leaf.rotation.y=a;leaf.scale.set(.52,.19,1.04);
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
    daylight.target.position.set(W*.43,.4,D*.32);
    daylight.position.copy(daylight.target.position).add(new T.Vector3(-1.5,5.4,3.4));
    renderer.shadowMap.needsUpdate = true;
    dims=[W,D,s.layout,H];
    const nextSize = dims.join(':');
    if (size !== nextSize) {size=nextSize;setCamera(preset);}
    else invalidate();
  }
  function snapshot() {
    if (!dims.length || renderer.getContext().isContextLost()) return '';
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
      updateWalls();
      renderer.render(scene,camera);
      return canvas.toDataURL('image/png');
    } finally {
      if (outline) outline.visible = true;
      if (hidden) {
        renderer.setSize(size.x,size.y,false);
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
    }
  }
  return {build,setCamera,moveCamera,snapshot};
};
