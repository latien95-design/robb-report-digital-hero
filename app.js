import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const tabButtons = document.querySelectorAll('.hero-tab-btn');
const slides = {
  '1': document.getElementById('heroSlide1'),
  '2': document.getElementById('heroSlide2'),
  '3': document.getElementById('heroSlide3'),
};
const heroVideo = document.getElementById('heroVideo');
const canvas = document.getElementById('rolexCanvas');
const modelLoader = document.getElementById('modelLoader');
const modelLoaderText = document.getElementById('modelLoaderText');

const TAB_ORDER = ['1', '2', '3'];
const TAB_TITLES = {
  '1': 'Robb Report Vietnam — Dấu ấn Nam Phương',
  '2': 'Robb Report Vietnam — Đồng hồ của năm',
  '3': 'Robb Report Vietnam — Xe hơi của năm',
};
const brandLogoBtn = document.getElementById('brandLogoBtn');

let activeTab = '1';

/* ==========================================================================
   Three.js Studio Scene for ./assets/rolex_datejust.glb (Tab 2)
   ========================================================================== */

const scene = new THREE.Scene();

const initW = canvas.clientWidth || 1152;
const initH = canvas.clientHeight || 912;

const camera = new THREE.PerspectiveCamera(32, initW / initH, 0.05, 100);
camera.position.set(1.15, 0.12, 4.35);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(initW, initH, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
scene.environment = envRT.texture;
scene.environmentIntensity = 1.15;
pmrem.dispose();

const ambientLight = new THREE.AmbientLight(0xffffff, 0.45);
scene.add(ambientLight);

const keyLight = new THREE.DirectionalLight(0xfffaf2, 2.0);
keyLight.position.set(4, 6, 5);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xeef4ff, 0.9);
fillLight.position.set(-5, 2, 4);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xffffff, 1.25);
rimLight.position.set(-2, 4, -5);
scene.add(rimLight);

// Smooth OrbitControls (360° rotation + 30% faster idle turntable spin; wheel zoom disabled so page scroll is never trapped!)
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.enablePan = false;
controls.enableZoom = false;
controls.target.set(0, 0, 0);
controls.autoRotate = true;
controls.autoRotateSpeed = 0.72;

let resumeAutoRotateTimer = null;
controls.addEventListener('start', () => {
  controls.autoRotate = false;
  clearTimeout(resumeAutoRotateTimer);
});

controls.addEventListener('end', () => {
  clearTimeout(resumeAutoRotateTimer);
  resumeAutoRotateTimer = setTimeout(() => {
    controls.autoRotate = true;
  }, 2500);
});

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/');

const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

gltfLoader.load(
  './assets/rolex_datejust.glb',
  (gltf) => {
    const model = gltf.scene;

    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const targetSize = 1.61;
    const scale = targetSize / maxDim;

    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

    model.traverse((child) => {
      if (child.isMesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (m.map) m.map.anisotropy = 8;
          if (m.envMapIntensity !== undefined) m.envMapIntensity = 1.2;
        }
      }
    });

    scene.add(model);
    modelLoader.classList.add('is-hidden');
  },
  (xhr) => {
    if (xhr.total) {
      const pct = Math.min(100, Math.round((xhr.loaded / xhr.total) * 100));
      modelLoaderText.textContent = `Loading 3D ${pct}%`;
    }
  },
  (err) => {
    console.error('Failed to load rolex_datejust.glb:', err);
    modelLoaderText.textContent = 'Unable to load 3D model';
  }
);

function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

window.addEventListener('resize', resize);
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(resize).observe(canvas);
}

function animate() {
  requestAnimationFrame(animate);
  if (activeTab === '2') {
    controls.update();
    renderer.render(scene, camera);
  }
}
animate();

/* ==========================================================================
   Hero Tab Switching (Manual via buttons or Left/Right arrow keys)
   ========================================================================== */

function setActiveTab(tabId) {
  const key = TAB_ORDER.includes(String(tabId)) ? String(tabId) : '1';
  activeTab = key;

  document.body.dataset.activeTab = key;
  document.title = TAB_TITLES[key] || TAB_TITLES['1'];

  Object.entries(slides).forEach(([id, el]) => {
    if (!el) return;
    const isCurrent = id === key;
    el.classList.toggle('is-active', isCurrent);
    el.setAttribute('aria-hidden', String(!isCurrent));
  });

  tabButtons.forEach((btn) => {
    const active = btn.dataset.tab === key;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  if (key === '3' && heroVideo) {
    // Resume seamlessly from current position instead of resetting to 0s
    const playPromise = heroVideo.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  } else if (heroVideo) {
    heroVideo.pause();
  }

  if (key === '2') {
    resize();
  }
}

tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    setActiveTab(btn.dataset.tab);
  });
});

if (brandLogoBtn) {
  brandLogoBtn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

// Only switch Hero tabs with Left/Right arrows when Hero is in view (never hijack Magazine navigation!)
window.addEventListener('keydown', (e) => {
  if (window.scrollY > window.innerHeight * 0.45) return;
  const idx = TAB_ORDER.indexOf(activeTab);
  if (e.key === 'ArrowRight') {
    setActiveTab(TAB_ORDER[(idx + 1) % TAB_ORDER.length]);
  }
  if (e.key === 'ArrowLeft') {
    setActiveTab(TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length]);
  }
});
