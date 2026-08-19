import * as THREE from 'three';

/* ── FACE CLOUD ────────────────────────────────────────────────────────────
   478 face landmarks from MediaPipe, drawn as an additive-blended point cloud
   in Three.js.

   This is the standalone piece — it owns the whole window. The same engine
   runs embedded in the work page at karendettmar.com/projects/tech, where it
   sizes to a box, lazy-loads Three.js on scroll and pauses when it scrolls
   away. Those three things are the only real differences, and they all exist
   because that copy is a guest on someone else's page. Everything about how
   the cloud looks and behaves is shared.
   ─────────────────────────────────────────────────────────────────────────── */

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

const CONFIG = {
  pointSize: 0.055,         // world-space point radius
  faceScale: 2.8,           // how large the face cloud appears in frame
  zScale: 1.4,              // depth exaggeration factor
  lerpSpeed: 0.10,          // position smoothing (lower = more fluid)
  idleSpeed: 0.018,         // rotation speed of idle orbit
  cameraZ: 3.0,
};

// Face landmark counts for MediaPipe Face Landmarker (478 = 468 face + 10 iris)
const MAX_LANDMARKS = 478;

// ─────────────────────────────────────────────────────────────────────────────
// Zone index sets — used for per-point coloring
// Based on MediaPipe canonical face model topology
// ─────────────────────────────────────────────────────────────────────────────

const LEFT_EYE = new Set([
  33, 7, 163, 144, 145, 153, 154, 155, 133,
  246, 161, 160, 159, 158, 157, 173,
  130, 25, 110, 24, 23, 22, 26, 112, 243,
]);

const RIGHT_EYE = new Set([
  362, 382, 381, 380, 374, 373, 390, 249, 263,
  466, 388, 387, 386, 385, 384, 398,
  359, 255, 339, 254, 253, 252, 256, 341, 463,
]);

const LIPS = new Set([
  61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291,
  146, 91, 181, 84, 17, 314, 405, 321, 375, 308,
  78, 191, 80, 81, 82, 13, 312, 311, 310, 415,
  95, 88, 178, 87, 14, 317, 402, 318, 324,
  76, 62, 96, 89, 179, 86, 15, 316, 403, 319, 325, 292,
]);

// Iris landmarks (indices 468–477) get a distinct accent
const IRIS_START = 468;

// ─────────────────────────────────────────────────────────────────────────────
// WebGL probe — a real context on a throwaway canvas, because a browser can
// advertise the constructor and still refuse to hand one over. Asked before
// the renderer is built, so a machine that can't run this says so instead of
// throwing a stack trace at a black screen.
// ─────────────────────────────────────────────────────────────────────────────

function hasWebGL() {
  try {
    const probe = document.createElement('canvas');
    return !!(probe.getContext('webgl2') || probe.getContext('webgl'));
  } catch {
    return false;
  }
}

const canvas = document.getElementById('three-canvas');
const video  = document.getElementById('video');
const status = document.getElementById('status');
const button = document.getElementById('camera-btn');

if (!hasWebGL()) {
  status.textContent = 'this one needs WebGL';
  button.hidden = true;
} else {
  start();
}

function start() {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ───────────────────────────────────────────────────────────────────────────
  // Three.js Scene
  // ───────────────────────────────────────────────────────────────────────────

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 100);
  camera.position.z = CONFIG.cameraZ;

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);

  // ───────────────────────────────────────────────────────────────────────────
  // Glow sprite texture — radial gradient baked into a canvas, used as point
  // map. Additive blending makes overlapping points bloom naturally.
  // ───────────────────────────────────────────────────────────────────────────

  function makeGlowTexture(size = 128) {
    const offscreen = document.createElement('canvas');
    offscreen.width = size;
    offscreen.height = size;
    const ctx = offscreen.getContext('2d');
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.00, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.15, 'rgba(255, 255, 255, 0.85)');
    grad.addColorStop(0.40, 'rgba(220, 235, 255, 0.45)');
    grad.addColorStop(0.70, 'rgba(180, 210, 255, 0.12)');
    grad.addColorStop(1.00, 'rgba(0,   0,   0,   0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(offscreen);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Point cloud geometry
  // ───────────────────────────────────────────────────────────────────────────

  const positions  = new Float32Array(MAX_LANDMARKS * 3);
  const colors     = new Float32Array(MAX_LANDMARKS * 3);
  const currentPos = new Float32Array(MAX_LANDMARKS * 3); // smoothed actual position
  const targetPos  = new Float32Array(MAX_LANDMARKS * 3); // where we want to be

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions,  3));
  geometry.setAttribute('color',    new THREE.BufferAttribute(colors,     3));

  const material = new THREE.PointsMaterial({
    size: CONFIG.pointSize,
    vertexColors: true,
    map: makeGlowTexture(),
    alphaTest: 0.005,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });

  scene.add(new THREE.Points(geometry, material));

  // Seed idle positions — 478 points in a gentle ellipse, so the first painted
  // frame is already the piece rather than an empty scene.
  for (let i = 0; i < MAX_LANDMARKS; i++) {
    const t = (i / MAX_LANDMARKS) * Math.PI * 2;
    const r = 0.30 + Math.sin(t * 3) * 0.04;
    currentPos[i * 3]     = Math.cos(t) * r * 1.2;
    currentPos[i * 3 + 1] = Math.sin(t) * r;
    currentPos[i * 3 + 2] = (Math.sin(t * 2) * 0.08);
    targetPos[i * 3]     = currentPos[i * 3];
    targetPos[i * 3 + 1] = currentPos[i * 3 + 1];
    targetPos[i * 3 + 2] = currentPos[i * 3 + 2];
  }

  let faceLandmarker = null;
  let faceDetected   = false;
  let lastVideoTime  = -1;
  let time           = 0;
  let running        = false;

  // ───────────────────────────────────────────────────────────────────────────
  // MediaPipe — loaded when the camera is asked for, not before. A page that
  // grabs the webcam the moment it opens is a page people close.
  // ───────────────────────────────────────────────────────────────────────────

  async function initMediaPipe() {
    button.disabled = true;
    status.textContent = 'loading model...';

    try {
      const { FaceLandmarker, FilesetResolver } =
        await import('@mediapipe/tasks-vision');

      const vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
      );

      faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
          delegate: 'GPU',
        },
        outputFaceBlendshapes: false,
        runningMode: 'VIDEO',
        numFaces: 1,
      });

      status.textContent = 'requesting camera...';

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: 'user' },
        audio: false,
      });

      video.srcObject = stream;
      video.addEventListener('loadeddata', () => {
        status.textContent = '';
        button.hidden = true;
        if (!running) {
          running = true;
          animate();
        }
        runDetection();
      });
    } catch (err) {
      console.error('face cloud camera:', err);
      status.textContent = 'no camera — the idle cloud is still running';
      button.disabled = false;
      button.textContent = 'try the camera again';
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Landmark processing
  // ───────────────────────────────────────────────────────────────────────────

  function applyLandmarks(landmarks) {
    // Find bounding box to center + normalize
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;

    for (const lm of landmarks) {
      if (lm.x < minX) minX = lm.x;
      if (lm.x > maxX) maxX = lm.x;
      if (lm.y < minY) minY = lm.y;
      if (lm.y > maxY) maxY = lm.y;
      if (lm.z < minZ) minZ = lm.z;
      if (lm.z > maxZ) maxZ = lm.z;
    }

    const cx     = (minX + maxX) / 2;
    const cy     = (minY + maxY) / 2;
    const range  = Math.max(maxX - minX, maxY - minY);
    const zRange = (maxZ - minZ) || 1;

    for (let i = 0; i < landmarks.length; i++) {
      const lm = landmarks[i];

      // Mirror X (selfie cam), flip Y (MediaPipe Y grows down, Three Y grows up)
      targetPos[i * 3]     = -((lm.x - cx) / range) * CONFIG.faceScale;
      targetPos[i * 3 + 1] = -((lm.y - cy) / range) * CONFIG.faceScale;
      targetPos[i * 3 + 2] =  (lm.z / range)         * CONFIG.zScale * CONFIG.faceScale;

      // Per-zone coloring
      if (i >= IRIS_START) {
        // Irises: bright aqua
        colors[i * 3]     = 0.3;
        colors[i * 3 + 1] = 0.9;
        colors[i * 3 + 2] = 1.0;
      } else if (LEFT_EYE.has(i) || RIGHT_EYE.has(i)) {
        // Eyes: soft cornflower blue
        colors[i * 3]     = 0.55;
        colors[i * 3 + 1] = 0.78;
        colors[i * 3 + 2] = 1.00;
      } else if (LIPS.has(i)) {
        // Lips: dusty rose
        colors[i * 3]     = 1.00;
        colors[i * 3 + 1] = 0.55;
        colors[i * 3 + 2] = 0.65;
      } else {
        // Rest of face: depth-based white (closer = brighter)
        const depth  = (lm.z - minZ) / zRange;
        const bright = 0.55 + (1.0 - depth) * 0.45;
        colors[i * 3]     = bright;
        colors[i * 3 + 1] = bright;
        colors[i * 3 + 2] = bright * 1.05; // very faint blue cast
      }
    }

    geometry.attributes.color.needsUpdate = true;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Detection loop — runs independently of the render loop
  // ───────────────────────────────────────────────────────────────────────────

  function runDetection() {
    if (!faceLandmarker || video.readyState < 2) {
      requestAnimationFrame(runDetection);
      return;
    }

    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const result = faceLandmarker.detectForVideo(video, performance.now());

      if (result.faceLandmarks && result.faceLandmarks.length > 0) {
        faceDetected = true;
        applyLandmarks(result.faceLandmarks[0]);
      } else {
        faceDetected = false;
      }
    }

    requestAnimationFrame(runDetection);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Render loop
  // ───────────────────────────────────────────────────────────────────────────

  // One pass of the idle ring — also used to paint the single static frame
  // under reduced motion, so that reading stays a still image of the piece.
  function stepIdle() {
    const breathe = 1 + Math.sin(time * 0.6) * 0.025;
    const spin    = time * CONFIG.idleSpeed;

    for (let i = 0; i < MAX_LANDMARKS; i++) {
      const t = (i / MAX_LANDMARKS) * Math.PI * 2;
      const r = (0.28 + Math.sin(t * 4 + time * 0.3) * 0.03) * breathe;

      targetPos[i * 3]     = Math.cos(t + spin) * r * 1.2;
      targetPos[i * 3 + 1] = Math.sin(t + spin) * r;
      targetPos[i * 3 + 2] = Math.sin(t * 2    + time * 0.5) * 0.07;

      // Cool gradient around the ring
      const hue  = (i / MAX_LANDMARKS + time * 0.015) % 1.0;
      const [r2, g2, b2] = hslToRgb(hue, 0.5, 0.55);
      colors[i * 3]     = r2;
      colors[i * 3 + 1] = g2;
      colors[i * 3 + 2] = b2;
    }
    geometry.attributes.color.needsUpdate = true;
  }

  function draw() {
    // Lerp all points toward their targets
    for (let k = 0; k < MAX_LANDMARKS * 3; k++) {
      currentPos[k] += (targetPos[k] - currentPos[k]) * CONFIG.lerpSpeed;
      positions[k]   = currentPos[k];
    }
    geometry.attributes.position.needsUpdate = true;

    // Gentle camera drift — keeps it feeling alive even when you're still
    camera.position.x = Math.sin(time * 0.09) * 0.06;
    camera.position.y = Math.cos(time * 0.07) * 0.04;
    camera.lookAt(0, 0, 0);

    renderer.render(scene, camera);
  }

  function animate() {
    if (!running) return;
    requestAnimationFrame(animate);
    time += 0.008;
    if (!faceDetected) stepIdle();
    draw();
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Utility: HSL to RGB (0–1 range)
  // ───────────────────────────────────────────────────────────────────────────

  function hslToRgb(h, s, l) {
    let r, g, b;
    if (s === 0) {
      r = g = b = l;
    } else {
      const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    return [r, g, b];
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Boot
  // ───────────────────────────────────────────────────────────────────────────

  button.addEventListener('click', initMediaPipe);

  if (reduced) {
    // Settle the ring, paint once, and leave it there.
    stepIdle();
    for (let i = 0; i < 60; i++) draw();
    status.textContent = 'motion paused — turn on the camera to run it';
  } else {
    running = true;
    animate();
  }
}
