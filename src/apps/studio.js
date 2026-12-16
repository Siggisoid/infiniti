// 3D Studio: glossy shapes floating in the camera picture.
// Pinch / click selects and drags (move, turn or size), a fist grabs the object under the hand:
// move it, push or pull it, twist the wrist to turn it. Two pinching hands scale and turn it.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { h, clamp, debounce } from '../core/util.js';
import { store, settings } from '../core/store.js';
import { input } from '../core/input.js';
import { coarsePointer } from '../core/platform.js';
import { ic } from '../ui/icons.js';
import { roundBtn, segmented } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { sfx } from '../ui/sfx.js';
import { reducedMotion } from '../ui/anim.js';
import { addCaptureLayer } from './capture.js';

export const spec = { kind: 'immersive' };

export const SHAPES = [
  { id: 'cube', name: 'Würfel', icon: 'cube' },
  { id: 'sphere', name: 'Kugel', icon: 'sphere' },
  { id: 'cylinder', name: 'Zylinder', icon: 'cylinder' },
  { id: 'torus', name: 'Ring', icon: 'torus' },
  { id: 'cone', name: 'Kegel', icon: 'cone' },
  { id: 'pyramid', name: 'Pyramide', icon: 'pyramid' },
];
const COLORS = ['#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#64d2ff', '#0a84ff', '#bf5af2', '#ff375f', '#f2f2f7', '#3a3a3c'];
const MATS = [
  { value: 'glanz', label: 'Glanz' },
  { value: 'matt', label: 'Matt' },
  { value: 'metall', label: 'Metall' },
  { value: 'glas', label: 'Glas' },
];
const GROUND_Y = -1.55;
const MAX_OBJECTS = 40;

/** The open studio (for the assistant): add(shape, color, count), clear(), count */
export let active = null;

function makeGeometries() {
  const pyramid = new THREE.ConeGeometry(0.9, 1.35, 4, 1).toNonIndexed();
  pyramid.rotateY(Math.PI / 4);
  pyramid.computeVertexNormals();
  return {
    cube: new RoundedBoxGeometry(1.25, 1.25, 1.25, 5, 0.16),
    sphere: new THREE.SphereGeometry(0.78, 64, 40),
    cylinder: new THREE.CylinderGeometry(0.62, 0.62, 1.35, 72, 1),
    torus: new THREE.TorusGeometry(0.64, 0.25, 48, 128),
    cone: new THREE.ConeGeometry(0.72, 1.45, 72, 1),
    pyramid,
  };
}

function makeMaterial(kind, color) {
  const c = new THREE.Color(color);
  switch (kind) {
    case 'matt':
      return new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.82, metalness: 0, sheen: 0.4, sheenRoughness: 0.8, sheenColor: c.clone().lerp(new THREE.Color('#fff'), 0.4) });
    case 'metall':
      return new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.22, metalness: 1, envMapIntensity: 1.3 });
    case 'glas':
      return new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.04, metalness: 0.05, transparent: true, opacity: 0.38, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 2.2, specularIntensity: 1, side: THREE.DoubleSide, depthWrite: false });
    default:
      return new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.1 });
  }
}

/** Critically damped-ish spring step. */
function spring(o, key, target, dt, k = 220, d = 22) {
  const v = key + 'V';
  const a = (target - o[key]) * k - (o[v] || 0) * d;
  o[v] = (o[v] || 0) + a * dt;
  o[key] += o[v] * dt;
}

export function build(win, ctx) {
  const root = h('div.st');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (e) {
    console.error('[studio] WebGL', e);
    root.append(h('div.st-fail.glass', h('b', { text: '3D wird hier nicht unterstützt' }), h('small', { text: 'Dein Browser kann kein WebGL anzeigen. Aktiviere die Hardwarebeschleunigung oder nutze Chrome, Edge oder Safari.' })));
    const x = roundBtn('close', 'Schließen', () => win.close());
    root.append(x);
    return root;
  }

  // ---------- scene ----------
  const canvas = renderer.domElement;
  canvas.className = 'st-cv';
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  let pmrem = null, envTex = null; // built in warmUp(), after the open animation
  const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 100);
  const view = Object.assign({ yaw: 0, pitch: 0.14, dist: 8 }, store.get('studio.view', {}) || {});
  const target = new THREE.Vector3(0, 0, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a3140, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(3.5, 7, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 6;
  sun.shadow.bias = -0.0005;
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 0.5, far: 30 });
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x9fc2ff, 0.6);
  rim.position.set(-5, 2, -4);
  scene.add(rim);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.3 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = GROUND_Y;
  ground.receiveShadow = true;
  scene.add(ground);
  // soft spot under the selected object
  const spot = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.95, 64), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
  spot.rotation.x = -Math.PI / 2;
  spot.position.y = GROUND_Y + 0.005;
  scene.add(spot);

  const geos = makeGeometries();
  const accent = () => new THREE.Color(settings.get('accent') || '#0a84ff');
  const outlineMat = new THREE.MeshBasicMaterial({ color: accent(), side: THREE.BackSide, transparent: true, opacity: 0.6, depthWrite: false });

  // ---------- objects ----------
  let objs = []; // { id, shape, color, mat, group, mesh, sp, spT, lift, dying }
  let sel = null;
  let defColor = store.get('studio.color', '#0a84ff');
  let defMat = store.get('studio.mat', 'glanz');
  let mode = store.get('studio.mode', 'move');
  let nextId = 1;

  function createObj(d, animate = true) {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(geos[d.shape] || geos.cube, makeMaterial(d.mat || 'glanz', d.color || '#0a84ff'));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    group.position.fromArray(d.p || [0, 0, 0]);
    if (d.q) group.quaternion.fromArray(d.q);
    group.scale.setScalar(clamp(d.s || 1, 0.2, 5));
    const o = { id: d.id || 'o' + nextId++, shape: d.shape, color: d.color, mat: d.mat || 'glanz', group, mesh, sp: animate && !reducedMotion() ? 0 : 1, spT: 1, lift: 0, dying: false, delay: d.delay || 0 };
    mesh.userData.obj = o;
    scene.add(group);
    objs.push(o);
    return o;
  }
  function disposeObj(o) {
    scene.remove(o.group);
    o.mesh.material.dispose();
    if (o.outline) o.outline.removeFromParent();
  }
  const serialize = () => objs.filter((o) => !o.dying).map((o) => ({
    id: o.id, shape: o.shape, color: o.color, mat: o.mat,
    p: o.group.position.toArray().map((v) => +v.toFixed(3)),
    q: o.group.quaternion.toArray().map((v) => +v.toFixed(4)),
    s: +o.group.scale.x.toFixed(3),
  }));
  function load(list, animate = false) {
    const keep = sel?.id;
    for (const o of objs) disposeObj(o);
    objs = [];
    sel = null;
    for (const [i, d] of (list || []).entries()) {
      if (!geos[d.shape]) continue;
      createObj({ ...d, delay: animate ? i * 0.06 : 0 }, animate);
    }
    nextId = objs.reduce((m, o) => Math.max(m, +String(o.id).slice(1) || 0), 0) + 1;
    if (keep) select(objs.find((o) => o.id === keep) || null, false);
    renderBar();
  }

  // ---------- history ----------
  let snap = JSON.stringify([]);
  const past = [];
  let future = [];
  const persist = debounce(() => store.set('studio.scene', serialize()), 400);
  function commit() {
    const now = JSON.stringify(serialize());
    if (now === snap) return;
    past.push(snap);
    if (past.length > 60) past.shift();
    snap = now;
    future = [];
    persist();
    renderBar();
  }
  function undo() {
    if (!past.length) return;
    future.push(snap);
    snap = past.pop();
    load(JSON.parse(snap));
    persist();
    sfx.play('tick');
  }
  function redo() {
    if (!future.length) return;
    past.push(snap);
    snap = future.pop();
    load(JSON.parse(snap));
    persist();
    sfx.play('tick');
  }

  // ---------- selection ----------
  function select(o, sound = true) {
    if (sel === o) return;
    if (sel?.outline) {
      sel.outline.removeFromParent();
      sel.outline = null;
    }
    sel = o;
    if (o) {
      const ol = new THREE.Mesh(o.mesh.geometry, outlineMat);
      ol.scale.setScalar(1.07);
      ol.raycast = () => {};
      ol.renderOrder = -1;
      o.mesh.add(ol);
      o.outline = ol;
      if (sound) sfx.play('pop');
      // the toolbar follows the selection
      defColor = o.color;
      defMat = o.mat;
    }
    renderBar();
  }

  // ---------- adding ----------
  function freeSpot() {
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3(0, 1, 0);
    for (let ring = 0; ring < 6; ring++) {
      const n = ring === 0 ? 1 : ring * 6;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + ring * 0.5;
        const p = target.clone()
          .addScaledVector(right, Math.cos(a) * ring * 1.45)
          .addScaledVector(up, Math.sin(a) * ring * 1.05);
        if (!objs.some((o) => !o.dying && o.group.position.distanceTo(p) < 1.35)) return p;
      }
    }
    return target.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2, 0));
  }
  function add(shape = 'cube', color = null, count = 1) {
    if (!geos[shape]) shape = 'cube';
    const made = [];
    count = clamp(Math.round(count) || 1, 1, 12);
    for (let i = 0; i < count; i++) {
      if (objs.filter((o) => !o.dying).length >= MAX_OBJECTS) {
        toast('Höchstens ' + MAX_OBJECTS + ' Objekte im Studio.', { icon: 'info' });
        break;
      }
      const p = freeSpot();
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(shape === 'torus' ? 0.5 : 0.18, -0.5 + Math.random() * 0.3, 0));
      const o = createObj({ shape, color: color || defColor, mat: defMat, p: p.toArray(), q: q.toArray(), s: 1, delay: i * 0.08 });
      made.push(o);
    }
    if (made.length) {
      select(made[made.length - 1], false);
      sfx.play('pop');
      commit();
      fadeHint();
    }
    return made.length;
  }
  function removeObj(o, sound = true) {
    if (!o || o.dying) return;
    o.dying = true;
    o.spT = 0;
    if (sel === o) select(null, false);
    if (sound) sfx.play('close');
    commit();
  }
  function duplicate() {
    if (!sel) return;
    const d = serialize().find((x) => x.id === sel.id);
    if (!d) return;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const p = new THREE.Vector3().fromArray(d.p).addScaledVector(right, 1.3 * d.s);
    const o = createObj({ ...d, id: null, p: p.toArray() });
    select(o, false);
    sfx.play('pop');
    commit();
  }
  function clearAll() {
    const live = objs.filter((o) => !o.dying);
    if (!live.length) return;
    live.forEach((o, i) => {
      o.dying = true;
      o.spT = 0;
      o.delay = i * 0.03;
    });
    select(null, false);
    sfx.play('close');
    commit();
    toast('Studio geleert', { icon: 'trash', ms: 5000, action: { label: 'Rückgängig', fn: () => undo() } });
  }
  function setColor(c) {
    defColor = c;
    store.set('studio.color', c);
    if (sel) {
      sel.color = c;
      sel.mesh.material.color.set(c);
      if (sel.mesh.material.sheenColor) sel.mesh.material.sheenColor.set(c).lerp(new THREE.Color('#fff'), 0.4);
      commit();
    }
    sfx.play('tick');
    renderBar();
  }
  function setMat(m) {
    defMat = m;
    store.set('studio.mat', m);
    if (sel) {
      const old = sel.mesh.material;
      sel.mat = m;
      sel.mesh.material = makeMaterial(m, sel.color);
      old.dispose();
      commit();
    }
    renderBar();
  }

  // ---------- camera ----------
  function placeCamera() {
    view.pitch = clamp(view.pitch, -0.35, 1.25);
    view.dist = clamp(view.dist, 4, 16);
    const cp = Math.cos(view.pitch);
    camera.position.set(target.x + Math.sin(view.yaw) * cp * view.dist, target.y + Math.sin(view.pitch) * view.dist, target.z + Math.cos(view.yaw) * cp * view.dist);
    camera.lookAt(target);
    camera.updateMatrixWorld();
  }
  const saveView = debounce(() => store.set('studio.view', { yaw: +view.yaw.toFixed(3), pitch: +view.pitch.toFixed(3), dist: +view.dist.toFixed(2) }), 400);
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }

  // ---------- picking ----------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pick(x, y) {
    ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(objs.filter((o) => !o.dying).map((o) => o.mesh), false);
    return hits.length ? { o: hits[0].object.userData.obj, point: hits[0].point } : null;
  }
  const tmpV = new THREE.Vector3();
  function screenOf(o) {
    tmpV.copy(o.group.position).project(camera);
    return { x: (tmpV.x + 1) / 2 * innerWidth, y: (1 - tmpV.y) / 2 * innerHeight, z: tmpV.z };
  }
  /** Object under (x, y) or, magnetically, the nearest one on screen. */
  function pickNear(x, y, maxPx = 150) {
    const hit = pick(x, y);
    if (hit) return hit.o;
    let best = null, bd = maxPx;
    for (const o of objs) {
      if (o.dying) continue;
      const s = screenOf(o);
      if (s.z > 1) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }
  /** World units per screen pixel at the depth of point p. */
  function unitsPerPx(p) {
    const dist = camera.position.distanceTo(p);
    return (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / innerHeight;
  }
  const camRight = () => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const camUp = () => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const camBack = () => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2);

  // ---------- pointer: tap selects, drag moves / turns / sizes, drag on empty space orbits ----------
  let drag = null;
  input.bind(canvas, {
    surface: true,
    down: (p) => {
      fadeHint();
      const o = p.src === 'hand' ? pickNear(p.x, p.y, 70) : pick(p.x, p.y)?.o;
      if (o) {
        select(o);
        drag = { o, x0: p.x, y0: p.y, p0: o.group.position.clone(), q0: o.group.quaternion.clone(), s0: o.group.scale.x, upp: unitsPerPx(o.group.position) };
        o.lift = 0;
        o.liftT = 1;
      } else {
        drag = { orbit: true, yaw0: view.yaw, pitch0: view.pitch };
      }
    },
    move: (p) => {
      if (!drag) return;
      const dx = p.x - p.x0, dy = p.y - p.y0;
      if (drag.orbit) {
        view.yaw = drag.yaw0 - dx * 0.006;
        view.pitch = drag.pitch0 + dy * 0.004;
        placeCamera();
        return;
      }
      const g = drag.o.group;
      if (mode === 'rotate') {
        const qy = new THREE.Quaternion().setFromAxisAngle(camUp(), dx * 0.011);
        const qx = new THREE.Quaternion().setFromAxisAngle(camRight(), dy * 0.011);
        g.quaternion.copy(drag.q0).premultiply(qy).premultiply(qx);
      } else if (mode === 'scale') {
        g.scale.setScalar(clamp(drag.s0 * Math.exp(-dy * 0.006 + dx * 0.002), 0.25, 4));
      } else {
        g.position.copy(drag.p0).addScaledVector(camRight(), dx * drag.upp).addScaledVector(camUp(), -dy * drag.upp);
      }
    },
    up: (p) => {
      const d = drag;
      drag = null;
      if (!d) return;
      if (d.o) {
        d.o.liftT = 0;
        commit();
      } else if (!p.moved) {
        select(null, false);
      } else saveView();
    },
    cancel: (info) => {
      const d = drag;
      drag = null;
      if (!d?.o) return;
      d.o.liftT = 0;
      // a second finger turns the drag into a pinch, which commits; otherwise undo what the drag did
      if (info?.pinch) return;
      d.o.group.position.copy(d.p0);
      d.o.group.quaternion.copy(d.q0);
      d.o.group.scale.setScalar(d.s0);
    },
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (sel && (e.altKey || e.shiftKey)) {
      sel.group.scale.setScalar(clamp(sel.group.scale.x * Math.exp(-e.deltaY * 0.0015), 0.25, 4));
      clearTimeout(canvas._wt);
      canvas._wt = setTimeout(commit, 250);
      return;
    }
    view.dist *= Math.exp(e.deltaY * 0.0012);
    placeCamera();
    saveView();
  }, { passive: false });

  // ---------- fist grab and two-hand zoom (called by main.js) ----------
  const api = {
    grab(x, y) {
      fadeHint();
      const o = pickNear(x, y);
      const gain = settings.get('reach') || 1.35;
      if (!o) {
        // nothing near the hand: turn the whole scene
        const yaw0 = view.yaw, pitch0 = view.pitch;
        sfx.play('grab');
        return {
          move: (d) => {
            view.yaw = yaw0 - d.dx * 0.006;
            view.pitch = pitch0 + d.dy * 0.004;
            placeCamera();
          },
          end: () => {
            saveView();
            sfx.play('drop');
          },
        };
      }
      select(o, false);
      sfx.play('grab');
      try { navigator.vibrate?.(10); } catch {}
      const p0 = o.group.position.clone();
      const q0 = o.group.quaternion.clone();
      const upp = unitsPerPx(p0);
      const right = camRight(), up = camUp(), back = camBack();
      o.liftT = 1;
      root.classList.add('grabbing');
      return {
        move: (d) => {
          const pos = p0.clone()
            .addScaledVector(right, d.dx * gain * upp)
            .addScaledVector(up, -d.dy * gain * upp)
            .addScaledVector(back, clamp((d.depth - 1) * 5.5, -6, 3.2));
          // keep it in front of the camera
          const toCam = pos.clone().sub(camera.position);
          if (toCam.dot(back.clone().negate()) < 2.2) pos.addScaledVector(back, -(2.2 - toCam.dot(back.clone().negate())));
          o.group.position.copy(pos);
          // twisting the wrist turns the object the same way on screen
          const q = new THREE.Quaternion().setFromAxisAngle(back, -d.dRoll * 1.5);
          o.group.quaternion.copy(q0).premultiply(q);
        },
        end: () => {
          o.liftT = 0;
          root.classList.remove('grabbing');
          commit();
          sfx.play('drop');
        },
      };
    },
    zoom(z) {
      let o = sel && !sel.dying ? sel : null;
      if (z?.src === 'touch') {
        // fingers act on what lies under them; on empty space they zoom the view
        o = [z.center, ...(z.points || [])].map((p) => pick(p.x, p.y)?.o).find(Boolean) || null;
        if (o) select(o, false);
      }
      if (!o) {
        const d0 = view.dist;
        return {
          move: (zz) => {
            view.dist = d0 / Math.max(0.2, zz.scale);
            placeCamera();
          },
          end: () => saveView(),
        };
      }
      const s0 = o.group.scale.x, q0 = o.group.quaternion.clone();
      return {
        start: () => (o.liftT = 1),
        move: (zz) => {
          o.group.scale.setScalar(clamp(s0 * zz.scale, 0.25, 4));
          o.group.quaternion.copy(q0).premultiply(new THREE.Quaternion().setFromAxisAngle(camBack(), -zz.rotation));
        },
        end: () => {
          o.liftT = 0;
          commit();
        },
      };
    },
    add: (shape, color, count) => add(shape, color, count),
    clear: () => clearAll(),
    get count() {
      return objs.filter((o) => !o.dying).length;
    },
  };
  win.api = api;
  active = api;

  // ---------- ornaments ----------
  const shapeBtns = SHAPES.map((s) => {
    const b = h('button.st-shape', { 'aria-label': s.name + ' hinzufügen', title: s.name, html: ic[s.icon] });
    b.addEventListener('click', () => add(s.id));
    return b;
  });
  const left = h('div.st-shapes.glass', h('small', { text: 'Formen' }), ...shapeBtns);
  const swatches = COLORS.map((c) => {
    const b = h('button.dr-sw', { 'aria-label': 'Farbe ' + c, style: { '--c': c } });
    b.addEventListener('click', () => setColor(c));
    b.dataset.c = c;
    return b;
  });
  const matSeg = segmented(MATS, defMat, (v) => setMat(v), 'Material');
  const modeSeg = segmented([
    { value: 'move', icon: 'move', title: 'Bewegen' },
    { value: 'rotate', icon: 'rotate', title: 'Drehen' },
    { value: 'scale', icon: 'scale', title: 'Größe' },
  ], mode, (v) => {
    mode = v;
    store.set('studio.mode', v);
  }, 'Ziehen bewirkt');
  const bottom = h('div.st-bar.glass', h('div.dr-group', ...swatches), h('i.dr-sep'), matSeg, h('i.dr-sep'), modeSeg);
  const undoB = roundBtn('undo', 'Rückgängig', () => undo(), 's');
  const redoB = roundBtn('redo', 'Wiederholen', () => redo(), 's');
  const dupB = roundBtn('copy', 'Duplizieren', () => duplicate(), 's');
  const delB = roundBtn('trash', 'Objekt löschen', () => removeObj(sel), 's');
  const clrB = roundBtn('layers', 'Alles entfernen', () => clearAll(), 's');
  const menuB = roundBtn('grid', 'Menü öffnen', () => {
    const r = menuB.getBoundingClientRect();
    ctx.openMenu?.(r.left + r.width / 2, r.bottom + 40);
  }, 's');
  const closeB = roundBtn('close', '3D Studio beenden', () => win.close(), 's');
  const top = h('div.st-top.glass', undoB, redoB, h('i.dr-sep'), dupB, delB, clrB, h('i.dr-sep'), menuB, closeB);
  const fingers = coarsePointer && !input.handActive;
  const hint = h('div.dr-hint.st-hint.glass', {
    html: fingers
      ? `${ic.touch}<span><b>Tippen</b> wählt aus · <b>Ziehen</b> bewegt · <b>zwei Finger</b> drehen und skalieren</span>`
      : `${ic.hand}<span><b>Faust</b> greift ein Objekt · <b>Handgelenk drehen</b> dreht es · <b>Tippen</b> wählt aus</span>`,
  });
  const empty = h('div.st-empty', h('b', { text: 'Leeres Studio' }), h('small', { text: 'Wähle links eine Form oder sag „Infiniti, erstelle drei blaue Kugeln“.' }));
  root.append(canvas, empty, left, bottom, top, hint);
  // the hint (and the shapes on narrow screens) sit above the bar, however many rows it wraps into
  const barRO = new ResizeObserver(() => root.style.setProperty('--bar-h', bottom.offsetHeight + 'px'));
  barRO.observe(bottom);

  function renderBar() {
    swatches.forEach((b) => b.classList.toggle('on', b.dataset.c.toLowerCase() === String(defColor).toLowerCase()));
    matSeg.set(defMat);
    const live = objs.some((o) => !o.dying);
    undoB.disabled = !past.length;
    redoB.disabled = !future.length;
    dupB.disabled = !sel;
    delB.disabled = !sel;
    clrB.disabled = !live;
    empty.classList.toggle('on', !live);
    root.classList.toggle('has-sel', !!sel);
    ctx.input.invalidate();
  }

  let hintFaded = false;
  function fadeHint() {
    if (hintFaded) return;
    hintFaded = true;
    hint.classList.add('gone');
  }
  const hintT = setTimeout(fadeHint, 10000);

  win.spec.onKey = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.shiftKey ? redo() : undo();
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      removeObj(sel);
      return true;
    }
    if (mod && e.key.toLowerCase() === 'd' && sel) {
      duplicate();
      return true;
    }
    return false;
  };

  // ---------- warm-up ----------
  // The environment map and the physical-material shaders can take a moment to build on some GPUs
  // (Windows/ANGLE above all). They are prepared after the open animation, compiled in parallel where
  // the browser supports it, and the 3D view fades in once ready, so opening the studio never stutters.
  let closed = false;
  const probes = []; // one hidden mesh per material kind keeps its shader compiled: switching to glass later is instant
  async function warmUp() {
    canvas.style.opacity = '0';
    await new Promise((r) => setTimeout(r, reducedMotion() ? 0 : 360));
    if (closed) return;
    pmrem = new THREE.PMREMGenerator(renderer);
    envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    for (const kind of ['glanz', 'matt', 'metall', 'glas']) {
      const m = new THREE.Mesh(geos.cube, makeMaterial(kind, '#808080'));
      m.castShadow = true;
      m.receiveShadow = true;
      probes.push(m);
      scene.add(m);
    }
    try {
      // parallel compile keeps the page responsive; without the extension compile up front (same cost as the first frame)
      if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);
      else renderer.compile(scene, camera);
    } catch (e) {
      console.warn('[studio] shader warm-up', e);
    }
    for (const m of probes) scene.remove(m);
    if (closed) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
    canvas.style.opacity = '';
    if (!reducedMotion()) canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  // ---------- render loop ----------
  let raf = 0, last = performance.now(), t = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;
    for (const o of [...objs]) {
      if (o.delay > 0) {
        // staggered appear / disappear
        o.delay -= dt;
        if (!o.dying) o.mesh.visible = o.sp > 0.001;
        continue;
      }
      o.mesh.visible = true;
      spring(o, 'sp', o.spT, dt, 170, o.dying ? 26 : 13);
      spring(o, 'lift', o.liftT || 0, dt, 260, 24);
      const s = Math.max(0.0001, o.sp) * (1 + o.lift * 0.07);
      o.mesh.scale.setScalar(s);
      o.mesh.rotation.y = (1 - clamp(o.sp, 0, 1.2)) * 1.6;
      if (o.dying && o.sp < 0.02) {
        disposeObj(o);
        objs = objs.filter((x) => x !== o);
      }
    }
    if (sel && !sel.dying) {
      outlineMat.opacity = 0.42 + Math.sin(t * 3.2) * 0.14 + sel.lift * 0.3;
      spot.position.x = sel.group.position.x;
      spot.position.z = sel.group.position.z;
      spot.scale.setScalar(Math.max(0.4, sel.group.scale.x) * (1 + sel.lift * 0.12));
      spot.material.opacity += (0.16 + sel.lift * 0.14 - spot.material.opacity) * 0.15;
    } else spot.material.opacity *= 0.85;
    renderer.render(scene, camera);
  }

  const offLayer = addCaptureLayer((g, sw, sh) => {
    if (!objs.length) return;
    const ol = sel?.outline;
    if (ol) ol.visible = false;
    spot.visible = false;
    renderer.render(scene, camera);
    g.drawImage(canvas, 0, 0, sw, sh);
    if (ol) ol.visible = true;
    spot.visible = true;
  });
  const onResize = () => resize();
  addEventListener('resize', onResize);
  const offAccent = settings.on('change:accent', () => outlineMat.color.copy(accent()));

  win.onClose(() => {
    barRO.disconnect();
    closed = true;
    clearTimeout(hintT);
    cancelAnimationFrame(raf);
    offLayer();
    offAccent();
    removeEventListener('resize', onResize);
    store.set('studio.scene', serialize());
    if (active === api) active = null;
    // let the closing animation finish before freeing the GPU
    setTimeout(() => {
      for (const o of objs) disposeObj(o);
      Object.values(geos).forEach((g) => g.dispose());
      outlineMat.dispose();
      for (const m of probes) m.material.dispose();
      envTex?.dispose();
      pmrem?.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
    }, 450);
  });

  resize();
  placeCamera();
  const saved = store.get('studio.scene', null);
  if (Array.isArray(saved) && saved.length) {
    load(saved, true);
    snap = JSON.stringify(serialize());
    fadeHint();
  } else renderBar();
  warmUp();
  return root;
}
