/**
 * NOCTURNE — Animated Christmas Tree
 * Full rewrite with performance optimizations and new visual identity.
 * Controls: Mouse/Touch drag to rotate, Chapter bar (I–VI), Click photos to focus.
 * Features: scatter/focus/festive/ending/nick morph, photos, music, settings,
 * cable cars, fireworks, ice effects, typewriter.
 */

import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { parseGIF, decompressFrames } from "gifuct-js";

/* ============================================================
   0. HELPERS & CONSTANTS
   ============================================================ */
const $ = (id) => document.getElementById(id);
const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.innerWidth < 768;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = THREE.MathUtils.lerp;

// Reusable vectors — no per-frame allocations
const _v3a = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();

/* ============================================================
   1. RESOURCES & CONFIG
   ============================================================ */
const DEFAULT_RESOURCES = { music: "", model: "./assets/santa.glb", photos: [] };
const NICK_JUDY_IMAGE = "./assets/nick.png";

const CONFIG = {
  colors: {
    champagneGold: 0xffd966,
    emeraldGreen: 0x20c268,
    brightRed: 0xd91e3e,
    softYellow: 0xffe066,
    beige: 0xf0e6d2,
    trunk: 0x5c3317,
    snow: 0xeefbff,
    modelColor: 0xccaa00,
    fogColor: 0x112d38,
  },
  particles: {
    foliageCount: isMobile ? 8000 : 30000,
    ornamentsCount: isMobile ? 80 : 180,
    trunkCount: isMobile ? 400 : 1000,
    dustCount: isMobile ? 300 : 1500,
    treeHeight: 24,
    treeRadius: 9,
    snowCount: isMobile ? 600 : 2000,
    groundCount: isMobile ? 1500 : 6000,
  },
  camera: { z: 50 },
};

const STATE = {
  mode: "TREE",
  musicUserPaused: false,
  prevMode: "TREE",
  focusIndex: -1,
  focusTarget: null,
  rotation: { x: 0, y: 0 },
  isFestiveLocked: false,
  isEndingLocked: false,
  cableCarLaunched: false,
  nickMorphTriggered: false,
  // touch/mouse drag
  isDragging: false,
};

/* ============================================================
   2. THREE.JS GLOBALS
   ============================================================ */
let scene, camera, renderer, composer, bloomPass;
let mainGroup, treeGroup, stars;
let innerLight;
let clock = new THREE.Clock();

let particleSystem = [];
let foliageSystem = null;
let trunkSystem = null;
let photoMeshGroup = new THREE.Group();
let snowSystem = null;
let groundSystem = null;
let customModelGroup = new THREE.Group();

// Fireworks — object pool
let fireworks = [];
const fireworksGroup = new THREE.Group();
const FW_POOL = [];
const FW_MAX = 20;

// Ending ice effects
let iceParticlesGroup = new THREE.Group();
let iceBubbles = [];
let iceFlakes = [];
let iceBubbleTex, iceFlakeTex;

// Cable cars
let cableCars = [];

let circleTexture;
let audioEl;
let nickPoints = null;
const nickMorph = { active: false, progress: 0, opacity: 0 };

// Visibility API — pause when tab hidden
let tabVisible = true;

// Background texture (reuse)
let bgCanvas, bgCtx;

/* ============================================================
   3. SETTINGS / CONFIG.JSON
   ============================================================ */
const DEFAULT_SETTINGS = {
  recipient: "You",
  wish: "Wishing you a warm and joyful Christmas.",
  signature: "— With love",
  leafColor: "#20c268",
  music: "",
  photos: [],
};
const SETTINGS = { ...DEFAULT_SETTINGS };
let settingsEditable = false;
let availableSongs = [];

const isHexColor = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const assetUrl = (p) => "./" + String(p).replace(/^\.?\//, "").split("/").map(encodeURIComponent).join("/");
const fileName = (p) => String(p).split("/").pop();

function applyConfig(cfg) {
  for (const k of ["recipient", "wish", "signature", "music"])
    if (typeof cfg[k] === "string") SETTINGS[k] = cfg[k];
  if (isHexColor(cfg.leafColor)) SETTINGS.leafColor = cfg.leafColor;
  if (Array.isArray(cfg.photos)) SETTINGS.photos = cfg.photos.filter((p) => typeof p === "string");
  if (Array.isArray(cfg.songs)) availableSongs = cfg.songs;
  DEFAULT_RESOURCES.music = SETTINGS.music ? assetUrl(SETTINGS.music) : "";
  DEFAULT_RESOURCES.photos = SETTINGS.photos.map(assetUrl);
  CONFIG.colors.emeraldGreen = parseInt(SETTINGS.leafColor.slice(1), 16);
}

async function loadConfig() {
  try {
    const res = await fetch("./api/config", { cache: "no-store" });
    if (res.ok) { applyConfig(await res.json()); settingsEditable = true; return; }
  } catch {}
  try {
    const res = await fetch("./config.json", { cache: "no-store" });
    if (res.ok) applyConfig(await res.json());
  } catch {}
}

function subtitleText() {
  const name = SETTINGS.recipient.trim();
  return name ? `To ${name} \u2014 Merry Christmas` : "Merry Christmas";
}

function applyTextSettings() {
  const sub = $("subtitle");
  if (sub) sub.textContent = subtitleText();
  domTypewriter.text = SETTINGS.wish;
  domTypewriter.signature = SETTINGS.signature;
  if (domTypewriter.active) {
    domTypewriter.prepared = false;
    domTypewriter.index = 0;
    if (domTypewriter.signatureElement) domTypewriter.signatureElement.style.opacity = 0;
  }
}

function applyLeafColor(hex) {
  CONFIG.colors.emeraldGreen = parseInt(hex.slice(1), 16);
  if (foliageSystem) foliageSystem.material.uniforms.color.value.set(hex);
}

function clearPhotos() {
  for (const p of particleSystem) {
    if (p.type !== "PHOTO") continue;
    p.mesh.traverse((o) => {
      if (o.material?.map) { o.material.map.userData.disposed = true; o.material.map.dispose(); }
      o.material?.dispose?.();
      o.geometry?.dispose?.();
    });
    photoMeshGroup.remove(p.mesh);
  }
  particleSystem = particleSystem.filter((p) => p.type !== "PHOTO");
  if (STATE.mode === "FOCUS") STATE.mode = STATE.prevMode || "TREE";
  STATE.focusTarget = null;
}

function setMusicSrc(src) {
  if (!audioEl) return;
  if (audioEl.getAttribute("src") === src) return;
  const wasPlaying = !audioEl.paused;
  if (src) {
    audioEl.src = src;
    if (wasPlaying) audioEl.play().catch(() => {});
  } else {
    audioEl.pause();
    audioEl.removeAttribute("src");
    audioEl.load();
  }
}

async function api(method, url, body, isJson = false) {
  const res = await fetch(url, {
    method,
    headers: isJson ? { "Content-Type": "application/json" } : undefined,
    body: isJson ? JSON.stringify(body) : body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

/* ============================================================
   4. SHADERS
   ============================================================ */
const foliageVertexShader = `
  uniform float uTime;
  uniform float uScatter;
  attribute vec3 aTreePos;
  attribute vec3 aScatterPos;
  attribute float aSize;
  attribute float aRandom;
  void main() {
    float effectiveScatter = smoothstep(0.0, 1.0, uScatter);
    vec3 pos = mix(aTreePos, aScatterPos, effectiveScatter);
    if(uScatter > 0.01) {
      pos.x += sin(uTime * 2.0 + aRandom * 10.0) * 2.0 * uScatter;
      pos.y += cos(uTime * 1.5 + aRandom * 10.0) * 2.0 * uScatter;
      pos.z += sin(uTime * 1.8 + aRandom * 10.0) * 2.0 * uScatter;
    }
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aSize * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;
const foliageFragmentShader = `
  uniform vec3 color;
  uniform float uOpacityScale;
  void main() {
    vec2 xy = gl_PointCoord.xy - vec2(0.5);
    float r = length(xy);
    if (r > 0.5) discard;
    float opacity = 1.0 - smoothstep(0.3, 0.5, r);
    gl_FragColor = vec4(color, opacity * 0.8 * uOpacityScale);
  }
`;
const trunkVertexShader = `
  uniform float uScatter;
  uniform float uTime;
  attribute vec3 aPos;
  attribute float aRandom;
  void main() {
    vec3 pos = aPos;
    if(uScatter > 0.01) {
      pos.x += sin(uTime + aRandom * 10.0) * 5.0 * uScatter;
      pos.y += cos(uTime + aRandom * 10.0) * 5.0 * uScatter;
      pos.z += sin(uTime + aRandom * 20.0) * 5.0 * uScatter;
    }
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = 0.4 * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;
const trunkFragmentShader = `
  uniform vec3 color;
  void main() { gl_FragColor = vec4(color, 0.9); }
`;
const snowVertexShader = `
  uniform float time;
  uniform float height;
  uniform float sizeScale;
  attribute float size;
  attribute float speed;
  attribute float wobble;
  varying float vOpacity;
  void main() {
    vec3 pos = position;
    pos.y = mod(pos.y - time * speed * 5.0, height) - height/2.0;
    pos.x += sin(time + wobble) * 0.5;
    pos.z += cos(time * 0.8 + wobble) * 0.5;
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = size * sizeScale * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
    float dist = (pos.y + height/2.0) / 10.0;
    vOpacity = min(1.0, dist);
  }
`;
const snowFragmentShader = `
  uniform vec3 color;
  uniform float uGlobalOpacity;
  varying float vOpacity;
  void main() {
    float r = distance(gl_PointCoord, vec2(0.5));
    if (r > 0.5) discard;
    float glow = 1.0 - (r * 2.0);
    glow = pow(glow, 1.5);
    gl_FragColor = vec4(color, vOpacity * glow * 0.8 * uGlobalOpacity);
  }
`;
const nickVertexShader = `
  uniform float uMorph;
  uniform float uSizeScale;
  attribute vec3 aStart;
  attribute vec3 aTarget;
  attribute vec3 aColor;
  attribute float aSize;
  varying vec3 vColor;
  void main(){
    vColor = aColor;
    vec3 pos = mix(aStart, aTarget, smoothstep(0.0, 1.0, uMorph));
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aSize * uSizeScale * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;
const nickFragmentShader = `
  uniform float uOpacity;
  varying vec3 vColor;
  void main(){
    vec2 p = gl_PointCoord - vec2(0.5);
    float r = length(p);
    if(r > 0.5) discard;
    float a = 1.0 - smoothstep(0.05, 0.48, r);
    // Mild contrast boost
    vec3 c = vColor;
    c = (c - 0.5) * 1.1 + 0.5;
    c = clamp(c, 0.0, 1.0);
    // Gentle bright dimming — only extreme whites
    float lum = dot(c, vec3(0.299, 0.587, 0.114));
    float brightDim = mix(1.0, 0.6, smoothstep(0.55, 0.9, lum));
    gl_FragColor = vec4(c, a * uOpacity * brightDim);
  }
`;

/* ============================================================
   5. INIT
   ============================================================ */
async function init() {
  await loadConfig();

  // Intro: show recipient
  const introTo = $("intro-to");
  if (introTo) {
    const name = SETTINGS.recipient.trim();
    introTo.textContent = name ? `To ${name}` : "";
  }

  // Year in brand
  const yearEl = $("brand-year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  initThree();
  setBackground("GREEN");

  treeGroup = new THREE.Group();
  mainGroup.add(treeGroup);
  mainGroup.add(customModelGroup);
  mainGroup.add(fireworksGroup);
  mainGroup.add(iceParticlesGroup);

  setupEnvironment();
  setupLights();
  createTextures();
  createIceTextures();

  createFoliage();
  createTrunk();
  createOrnaments();
  createGoldenSpirals();
  createStar();
  createDust();
  createSnow();
  createGround();
  createStarField();

  createCableCars();
  createIceEffects();
  createDefaultPhotos();

  // Load 3D model
  if (DEFAULT_RESOURCES.model) {
    loadModelFromUrl(DEFAULT_RESOURCES.model);
  }

  updateProgress(0.5, "Đang dệt bầu trời sao…");

  nickPoints = await buildNickJudyPoints(NICK_JUDY_IMAGE);
  if (nickPoints) { nickPoints.visible = false; mainGroup.add(nickPoints); }

  setupPostProcessing();
  setupEvents();
  setupAudio();
  setupSettings();
  applyTextSettings();
  domTypewriter.element = $("wish-text");
  domTypewriter.signatureElement = $("wish-signature");

  updateProgress(1, "Sẵn sàng");
  showReady();
}

/* ============================================================
   INTRO / LOADER
   ============================================================ */
function updateProgress(frac, text) {
  const bar = $("intro-bar");
  const status = $("intro-status");
  if (bar) bar.style.transform = `scaleX(${clamp(frac, 0, 1)})`;
  if (status && text) status.textContent = text;
}

function showReady() {
  const loader = $("loader");
  if (!loader) return;
  loader.classList.add("ready");
  loader.classList.remove("boot");
  const btn = $("intro-begin");
  const status = $("intro-status");
  if (status) status.textContent = "";
  if (btn) {
    btn.disabled = false;
    btn.addEventListener("click", beginExperience, { once: true });
  }
}

function beginExperience() {
  const loader = $("loader");
  if (loader) loader.classList.add("gone");
  setTimeout(() => { if (loader) loader.remove(); }, 1800);
  document.body.classList.add("is-live");
  // Try to play music (needs user gesture)
  tryPlayMusic();
  // Start animation
  animate();
  // Try fullscreen button
  if (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen) {
    const fsBtn = $("fullscreen-toggle");
    if (fsBtn) fsBtn.hidden = false;
  }
  // Mark chapter
  updateChapterHighlight();
}

/* ============================================================
   6. BACKGROUND (aurora-tinted)
   ============================================================ */
function setBackground(theme) {
  if (!bgCanvas) {
    bgCanvas = document.createElement("canvas");
    bgCtx = bgCanvas.getContext("2d");
  }
  const w = Math.min(window.innerWidth, 2048);
  const h = Math.min(window.innerHeight, 2048);
  bgCanvas.width = w;
  bgCanvas.height = h;

  const gradient = bgCtx.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h / 2, w * 0.82);
  if (theme === "BLUE") {
    gradient.addColorStop(0, "#0C1736");
    gradient.addColorStop(0.4, "#080F23");
    gradient.addColorStop(1, "#020308");
  } else {
    gradient.addColorStop(0, "#0a1a24");
    gradient.addColorStop(0.35, "#050e14");
    gradient.addColorStop(1, "#020308");
  }
  bgCtx.fillStyle = gradient;
  bgCtx.fillRect(0, 0, w, h);

  // subtle aurora hint at top
  const aurora = bgCtx.createLinearGradient(0, 0, w, h * 0.35);
  aurora.addColorStop(0, theme === "BLUE" ? "rgba(80,120,255,0.04)" : "rgba(126,240,207,0.03)");
  aurora.addColorStop(1, "transparent");
  bgCtx.fillStyle = aurora;
  bgCtx.fillRect(0, 0, w, h * 0.4);

  if (scene.background && scene.background.isTexture) {
    // Update existing texture
    scene.background.image = bgCanvas;
    scene.background.needsUpdate = true;
  } else {
    const bgTexture = new THREE.CanvasTexture(bgCanvas);
    bgTexture.colorSpace = THREE.SRGBColorSpace;
    scene.background = bgTexture;
  }
}

/* ============================================================
   7. THREE.JS SETUP
   ============================================================ */
function initThree() {
  const container = $("canvas-container");
  scene = new THREE.Scene();

  camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.set(0, 2, CONFIG.camera.z);

  // Adaptive pixel ratio
  const maxDPR = isMobile ? 1.5 : Math.min(window.devicePixelRatio, 2);
  renderer = new THREE.WebGLRenderer({ antialias: !isMobile, alpha: true, powerPreference: "high-performance" });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(maxDPR);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ReinhardToneMapping;
  renderer.toneMappingExposure = 2;
  container.appendChild(renderer.domElement);

  mainGroup = new THREE.Group();
  scene.add(mainGroup);
}

function setupEnvironment() {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
  pmremGenerator.dispose();
}

function setupLights() {
  scene.add(new THREE.AmbientLight(0xffffff, 0.4));

  innerLight = new THREE.PointLight(0xffaa00, 0.1, 25);
  innerLight.position.set(0, 5, 0);
  treeGroup.add(innerLight);

  const spotGold = new THREE.SpotLight(0xffcc66, 200);
  spotGold.position.set(30, 40, 40);
  spotGold.angle = 0.5;
  spotGold.penumbra = 0.5;
  scene.add(spotGold);

  const spotBlue = new THREE.SpotLight(0x6688ff, 600);
  spotBlue.position.set(-30, 20, -30);
  scene.add(spotBlue);

  const fill = new THREE.DirectionalLight(0xffeebb, 0.5);
  fill.position.set(0, 0, 50);
  scene.add(fill);
}

function setupPostProcessing() {
  const renderScene = new RenderPass(scene, camera);
  bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    1.5, 0.4, 0.85
  );
  bloomPass.threshold = 0.3;
  bloomPass.strength = 0.4;
  bloomPass.radius = 0.5;

  composer = new EffectComposer(renderer);
  composer.addPass(renderScene);
  composer.addPass(bloomPass);
}

/* ============================================================
   8. TEXTURES
   ============================================================ */
function createTextures() {
  const c = document.createElement("canvas");
  c.width = 32; c.height = 32;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(16, 16, 14, 0, Math.PI * 2);
  ctx.fill();
  circleTexture = new THREE.CanvasTexture(c);
}

function createIceTextures() {
  // bubble
  const cb = document.createElement("canvas");
  cb.width = 64; cb.height = 64;
  const ctxB = cb.getContext("2d");
  ctxB.beginPath();
  ctxB.arc(32, 32, 28, 0, Math.PI * 2);
  ctxB.strokeStyle = "rgba(220, 240, 255, 0.9)";
  ctxB.lineWidth = 3;
  ctxB.stroke();
  ctxB.fillStyle = "rgba(200, 230, 255, 0.15)";
  ctxB.fill();
  ctxB.beginPath();
  ctxB.arc(20, 20, 6, 0, Math.PI * 2);
  ctxB.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctxB.fill();
  iceBubbleTex = new THREE.CanvasTexture(cb);

  // snowflake
  const cf = document.createElement("canvas");
  cf.width = 64; cf.height = 64;
  const ctxF = cf.getContext("2d");
  ctxF.translate(32, 32);
  ctxF.strokeStyle = "rgba(255, 255, 255, 0.9)";
  ctxF.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    ctxF.beginPath(); ctxF.moveTo(0, 0); ctxF.lineTo(0, -28); ctxF.stroke();
    ctxF.beginPath(); ctxF.moveTo(0, -15); ctxF.lineTo(10, -22); ctxF.stroke();
    ctxF.beginPath(); ctxF.moveTo(0, -15); ctxF.lineTo(-10, -22); ctxF.stroke();
    ctxF.rotate(Math.PI / 3);
  }
  iceFlakeTex = new THREE.CanvasTexture(cf);
}

/* ============================================================
   9. STAR FIELD
   ============================================================ */
function createStarField() {
  const geo = new THREE.BufferGeometry();
  const count = 1000;
  const pos = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 400;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 400;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 400 - 100;
    sizes[i] = 0.5 + Math.random();
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("size", new THREE.BufferAttribute(sizes, 1));
  const mat = new THREE.PointsMaterial({
    color: 0xffffff, sizeAttenuation: true, transparent: true, opacity: 0.6, size: 0.5,
  });
  stars = new THREE.Points(geo, mat);
  scene.add(stars);
}

/* ============================================================
   10. FIREWORKS (object-pooled)
   ============================================================ */
function getFireworkFromPool() {
  if (FW_POOL.length > 0) return FW_POOL.pop();
  const count = 150;
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xffd700, size: 1.2, transparent: true, opacity: 1.0,
    map: circleTexture, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.userData = { velocities: new Float32Array(count * 3), age: 0, life: 1, drag: 0.96, count };
  pts.frustumCulled = false;
  return pts;
}

function returnFireworkToPool(fw) {
  fireworksGroup.remove(fw);
  fw.visible = false;
  if (FW_POOL.length < FW_MAX) FW_POOL.push(fw);
  else { fw.geometry.dispose(); fw.material.dispose(); }
}

function spawnFirework() {
  if (fireworks.length >= FW_MAX) return;
  const fw = getFireworkFromPool();
  const positions = fw.geometry.attributes.position.array;
  const velocities = fw.userData.velocities;
  const count = fw.userData.count;

  const ox = (Math.random() - 0.5) * 50 + 22;
  const oy = (Math.random() - 0.5) * 40 + 15;
  const oz = (Math.random() - 0.5) * 50;

  for (let i = 0; i < count; i++) {
    positions[i * 3] = ox; positions[i * 3 + 1] = oy; positions[i * 3 + 2] = oz;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const speed = 0.5 + Math.random() * 2.5;
    velocities[i * 3] = speed * Math.sin(phi) * Math.cos(theta);
    velocities[i * 3 + 1] = speed * Math.sin(phi) * Math.sin(theta);
    velocities[i * 3 + 2] = speed * Math.cos(phi);
  }
  fw.geometry.attributes.position.needsUpdate = true;

  const colors = [0xffd700, 0xff4500, 0x00ffff, 0xffffff, 0xc0c0c0, 0xffcccc, 0xaaffff];
  fw.material.color.set(colors[Math.floor(Math.random() * colors.length)]);
  fw.material.size = 0.8 + Math.random() * 2.0;
  fw.material.opacity = 1.0;
  fw.userData.age = 0;
  fw.userData.life = 1.0 + Math.random() * 0.5;
  fw.userData.drag = 0.96;
  fw.visible = true;

  fireworksGroup.add(fw);
  fireworks.push(fw);
}

function updateFireworks(dt) {
  if (!STATE.isEndingLocked) return;
  if (snowSystem && snowSystem.material.uniforms.uGlobalOpacity.value < 0.5) {
    if (Math.random() < 0.005) spawnFirework();
  }
  for (let i = fireworks.length - 1; i >= 0; i--) {
    const fw = fireworks[i];
    fw.userData.age += dt;
    if (fw.userData.age > fw.userData.life) {
      fireworks.splice(i, 1);
      returnFireworkToPool(fw);
      continue;
    }
    const positions = fw.geometry.attributes.position.array;
    const velocities = fw.userData.velocities;
    const drag = fw.userData.drag;
    const count = fw.userData.count;
    for (let k = 0; k < count; k++) {
      velocities[k * 3] *= drag;
      velocities[k * 3 + 1] *= drag;
      velocities[k * 3 + 2] *= drag;
      positions[k * 3] += velocities[k * 3];
      positions[k * 3 + 1] += velocities[k * 3 + 1] - 0.02;
      positions[k * 3 + 2] += velocities[k * 3 + 2];
    }
    fw.geometry.attributes.position.needsUpdate = true;
    fw.material.opacity = Math.max(0, 1.0 - Math.pow(fw.userData.age / fw.userData.life, 2));
  }
}

/* ============================================================
   11. ICE EFFECTS
   ============================================================ */
function createIceEffects() {
  // bubbles
  const bubbleCount = 250;
  const bubbleGeo = new THREE.BufferGeometry();
  const bPos = new Float32Array(bubbleCount * 3);
  const bSizes = new Float32Array(bubbleCount);
  const bSpeeds = new Float32Array(bubbleCount);
  for (let i = 0; i < bubbleCount; i++) {
    bPos[i * 3] = (Math.random() - 0.5) * 80;
    bPos[i * 3 + 1] = 50 + Math.random() * 50;
    bPos[i * 3 + 2] = (Math.random() - 0.5) * 50;
    bSizes[i] = 10 + Math.random() * 15;
    bSpeeds[i] = 1 + Math.random() * 3;
  }
  bubbleGeo.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
  bubbleGeo.setAttribute("size", new THREE.BufferAttribute(bSizes, 1));
  bubbleGeo.setAttribute("speed", new THREE.BufferAttribute(bSpeeds, 1));

  const bubbleMat = new THREE.PointsMaterial({
    color: 0xffffff, map: iceBubbleTex, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const bubbles = new THREE.Points(bubbleGeo, bubbleMat);
  bubbles.frustumCulled = false;
  iceParticlesGroup.add(bubbles);
  iceBubbles.push({ mesh: bubbles, data: { speeds: bSpeeds } });

  // flakes
  const flakeCount = 1200;
  const flakeGeo = new THREE.BufferGeometry();
  const fPos = new Float32Array(flakeCount * 3);
  const fSizes = new Float32Array(flakeCount);
  const fSpeeds = new Float32Array(flakeCount);
  for (let i = 0; i < flakeCount; i++) {
    fPos[i * 3] = (Math.random() - 0.5) * 80;
    fPos[i * 3 + 1] = 50 + Math.random() * 50;
    fPos[i * 3 + 2] = (Math.random() - 0.5) * 50;
    fSizes[i] = 20 + Math.random() * 20;
    fSpeeds[i] = 2 + Math.random() * 2;
  }
  flakeGeo.setAttribute("position", new THREE.BufferAttribute(fPos, 3));
  flakeGeo.setAttribute("size", new THREE.BufferAttribute(fSizes, 1));
  flakeGeo.setAttribute("speed", new THREE.BufferAttribute(fSpeeds, 1));

  const flakeMat = new THREE.PointsMaterial({
    color: 0xcceeff, map: iceFlakeTex, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const flakes = new THREE.Points(flakeGeo, flakeMat);
  flakes.frustumCulled = false;
  iceParticlesGroup.add(flakes);
  iceFlakes.push({ mesh: flakes, data: { speeds: fSpeeds } });
}

function updateIceEffects(dt) {
  if (!STATE.isEndingLocked) return;
  if (snowSystem && snowSystem.material.uniforms.uGlobalOpacity.value < 0.5) {
    const elapsed = clock.elapsedTime;
    iceBubbles.forEach((obj) => {
      obj.mesh.material.opacity = lerp(obj.mesh.material.opacity, 0.9, dt);
      const pos = obj.mesh.geometry.attributes.position.array;
      const speeds = obj.data.speeds;
      for (let i = 0; i < pos.length / 3; i++) {
        pos[i * 3 + 1] -= speeds[i] * dt;
        pos[i * 3] += Math.sin(elapsed + i) * 0.5 * dt;
        if (pos[i * 3 + 1] < -20) {
          pos[i * 3 + 1] = 40 + Math.random() * 20;
          pos[i * 3] = (Math.random() - 0.5) * 80;
        }
      }
      obj.mesh.geometry.attributes.position.needsUpdate = true;
    });
    iceFlakes.forEach((obj) => {
      obj.mesh.material.opacity = lerp(obj.mesh.material.opacity, 0.8, dt);
      const pos = obj.mesh.geometry.attributes.position.array;
      const speeds = obj.data.speeds;
      for (let i = 0; i < pos.length / 3; i++) {
        pos[i * 3 + 1] -= speeds[i] * dt;
        pos[i * 3] += Math.cos(elapsed * 1.5 + i) * 1.0 * dt;
        if (pos[i * 3 + 1] < -20) pos[i * 3 + 1] = 40 + Math.random() * 20;
      }
      obj.mesh.geometry.attributes.position.needsUpdate = true;
      obj.mesh.rotation.y += dt * 0.2;
    });
  }
}

/* ============================================================
   12. CABLE CARS
   ============================================================ */
function buildCableCarMesh() {
  const group = new THREE.Group();
  const cabinGeo = new THREE.BoxGeometry(4, 2.5, 2.5);
  const cabinMat = new THREE.MeshStandardMaterial({ color: 0x8a0303, roughness: 0.3, metalness: 0.4 });
  const cabin = new THREE.Mesh(cabinGeo, cabinMat);

  const windowMat = new THREE.MeshStandardMaterial({
    color: 0xffe680, emissive: 0xffaa00, emissiveIntensity: 1.5, roughness: 0.1,
  });
  const sideWinGeo = new THREE.PlaneGeometry(1, 1.2);
  const frontWinGeo = new THREE.PlaneGeometry(2, 1.2);

  const w1 = new THREE.Mesh(sideWinGeo, windowMat);
  w1.position.set(0, 0.2, 1.26);
  const w2 = new THREE.Mesh(sideWinGeo, windowMat);
  w2.position.set(0, 0.2, -1.26);
  w2.rotation.y = Math.PI;
  const w3 = new THREE.Mesh(frontWinGeo, windowMat);
  w3.position.set(2.01, 0.2, 0);
  w3.rotation.y = Math.PI / 2;
  const w4 = new THREE.Mesh(frontWinGeo, windowMat);
  w4.position.set(-2.01, 0.2, 0);
  w4.rotation.y = -Math.PI / 2;

  const roofGeo = new THREE.CylinderGeometry(2, 2, 4.2, 3);
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xeeeeee, metalness: 0.1, roughness: 0.8 });
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.rotation.z = Math.PI / 2;
  roof.position.y = 1.8;
  roof.scale.set(1, 0.7, 1);

  const armGeo = new THREE.CylinderGeometry(0.1, 0.1, 3);
  const armMat = new THREE.MeshStandardMaterial({ color: 0x333333 });
  const arm = new THREE.Mesh(armGeo, armMat);
  arm.position.y = 3;

  const carLight = new THREE.PointLight(0xffaa00, 2, 8);
  group.add(cabin, w1, w2, w3, w4, roof, arm, carLight);
  return group;
}

function createCableCars() {
  const configs = [
    { radius: 35, yBase: 15, speed: 0.15, angle: 0, tilt: 0.1 },
    { radius: 55, yBase: 25, speed: 0.1, angle: 2, tilt: -0.15 },
    { radius: 25, yBase: 8, speed: 0.2, angle: 4, tilt: 0.05 },
  ];
  configs.forEach((cfg) => {
    const car = buildCableCarMesh();
    car.userData = { radius: cfg.radius, yBase: cfg.yBase, speed: cfg.speed, angle: cfg.angle, tilt: cfg.tilt };
    car.visible = false;
    scene.add(car);
    cableCars.push(car);
  });
}

function updateCableCars(dt) {
  if (!STATE.cableCarLaunched) return;
  const time = clock.elapsedTime;
  cableCars.forEach((car) => {
    car.visible = true;
    const u = car.userData;
    const currentAngle = u.angle + time * u.speed;
    const x = Math.cos(currentAngle) * u.radius;
    const z = Math.sin(currentAngle) * u.radius;
    const y = u.yBase + Math.cos(currentAngle) * (u.radius * u.tilt);
    car.position.set(x, y, z);
    const nextAngle = currentAngle + 0.1;
    car.lookAt(
      Math.cos(nextAngle) * u.radius,
      u.yBase + Math.cos(nextAngle) * (u.radius * u.tilt),
      Math.sin(nextAngle) * u.radius
    );
    car.rotation.z += Math.sin(time * 2.0) * 0.05;
  });
}

/* ============================================================
   13. TREE PARTICLES
   ============================================================ */
function createFoliage() {
  const count = CONFIG.particles.foliageCount;
  const geo = new THREE.BufferGeometry();
  const treePos = new Float32Array(count * 3);
  const scatterPos = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const randoms = new Float32Array(count);
  const h = CONFIG.particles.treeHeight;
  const halfH = h / 2;
  const R = CONFIG.particles.treeRadius;
  for (let i = 0; i < count; i++) {
    const t = Math.random();
    const layerMod = 0.8 + 0.2 * Math.sin(t * Math.PI * 14);
    const y = t * h - halfH;
    const rMax = R * (1.0 - t);
    const r = Math.sqrt(Math.random()) * rMax * layerMod;
    const angle = Math.random() * Math.PI * 2;
    treePos[i * 3] = Math.cos(angle) * r;
    treePos[i * 3 + 1] = y;
    treePos[i * 3 + 2] = Math.sin(angle) * r;

    const rScatter = 15 + Math.random() * 20;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    scatterPos[i * 3] = rScatter * Math.sin(phi) * Math.cos(theta);
    scatterPos[i * 3 + 1] = rScatter * Math.sin(phi) * Math.sin(theta);
    scatterPos[i * 3 + 2] = rScatter * Math.cos(phi);
    sizes[i] = 0.3 + Math.random() * 0.4;
    randoms[i] = Math.random();
  }
  geo.setAttribute("position", new THREE.BufferAttribute(treePos, 3));
  geo.setAttribute("aTreePos", new THREE.BufferAttribute(treePos, 3));
  geo.setAttribute("aScatterPos", new THREE.BufferAttribute(scatterPos, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("aRandom", new THREE.BufferAttribute(randoms, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScatter: { value: 0 },
      uOpacityScale: { value: 1.0 },
      color: { value: new THREE.Color(CONFIG.colors.emeraldGreen) },
    },
    vertexShader: foliageVertexShader,
    fragmentShader: foliageFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  foliageSystem = new THREE.Points(geo, mat);
  treeGroup.add(foliageSystem);
}

function createTrunk() {
  const count = CONFIG.particles.trunkCount;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const randoms = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const t = Math.random();
    const y = t * 16 - 12;
    const rBase = 1.0 - t * 0.6;
    const r = Math.sqrt(Math.random()) * rBase;
    const angle = Math.random() * Math.PI * 2;
    pos[i * 3] = Math.cos(angle) * r;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = Math.sin(angle) * r;
    randoms[i] = Math.random();
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aPos", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aRandom", new THREE.BufferAttribute(randoms, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScatter: { value: 0 },
      color: { value: new THREE.Color(CONFIG.colors.trunk) },
    },
    vertexShader: trunkVertexShader,
    fragmentShader: trunkFragmentShader,
    transparent: true,
  });
  trunkSystem = new THREE.Points(geo, mat);
  treeGroup.add(trunkSystem);
}

/* ============================================================
   14. PARTICLE CLASS
   ============================================================ */
class Particle {
  constructor(mesh, type, params = {}) {
    this.mesh = mesh;
    this.type = type;
    this.posTree = new THREE.Vector3();
    this.posScatter = new THREE.Vector3();
    this.baseScale = mesh.scale.x;
    this.spinSpeed = new THREE.Vector3(
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 2.0,
    );
    this.calculatePositions(params);
  }

  calculatePositions(params) {
    const h = CONFIG.particles.treeHeight;
    const halfH = h / 2;
    if (this.type === "SPIRAL") {
      const t = params.t;
      const y = t * h - halfH;
      const r = CONFIG.particles.treeRadius * (1.0 - t) + 1.5;
      const jitterR = (Math.random() - 0.5) * 0.5;
      const angle = t * 20.0 + params.offsetAngle;
      this.posTree.set(Math.cos(angle) * (r + jitterR), y, Math.sin(angle) * (r + jitterR));
    } else if (this.type === "STAR") {
      this.posTree.set(0, CONFIG.particles.treeHeight / 2 + 0.8, 0);
    } else {
      const t = Math.random();
      const y = t * h - halfH;
      const rMax = CONFIG.particles.treeRadius * (1.0 - t);
      const r = rMax * (0.9 + Math.random() * 0.2);
      const angle = Math.random() * Math.PI * 2;
      this.posTree.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
      if (this.type === "PHOTO") {
        this.posTree.y = (Math.random() - 0.5) * 12;
        this.posTree.multiplyScalar(1.2);
      }
    }
    const rScatter = 15 + Math.random() * 20;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    this.posScatter.set(
      rScatter * Math.sin(phi) * Math.cos(theta),
      rScatter * Math.sin(phi) * Math.sin(theta),
      rScatter * Math.cos(phi),
    );
  }

  update(dt, mode, focusTargetMesh) {
    // Determine target using reusable vector
    if (mode === "SCATTER") {
      _v3a.copy(this.posScatter);
    } else if (mode === "FOCUS") {
      if (this.mesh === focusTargetMesh) {
        _v3b.set(0, 1, 38);
        _mat4.copy(mainGroup.matrixWorld).invert();
        _v3a.copy(_v3b.applyMatrix4(_mat4));
      } else {
        _v3a.copy(this.posScatter);
      }
    } else {
      _v3a.copy(this.posTree);
    }

    if (mode === "FESTIVE") _v3a.x += 22;

    const lerpSpeed = (mode === "FOCUS" && this.mesh === focusTargetMesh) ? 5.0 : 2.0;
    this.mesh.position.lerp(_v3a, lerpSpeed * dt);

    if (mode === "SCATTER") {
      this.mesh.rotation.x += this.spinSpeed.x * dt * 3.0;
      this.mesh.rotation.y += this.spinSpeed.y * dt * 3.0;
    } else if (this.type === "STAR") {
      this.mesh.rotation.z += dt * 0.5;
    } else if (this.type === "BOX") {
      this.mesh.rotation.y += 0.05 * dt;
      this.mesh.rotation.x += 0.03 * dt;
    } else {
      this.mesh.rotation.y += 0.1 * dt;
    }

    if (mode === "FOCUS" && this.mesh === focusTargetMesh) this.mesh.lookAt(camera.position);

    let s = this.baseScale;
    if (mode === "SCATTER" && this.type === "PHOTO") s = this.baseScale * 2.5;
    else if (mode === "FOCUS") {
      s = (this.mesh === focusTargetMesh) ? 4.5 : this.baseScale * 0.8;
    }
    // Avoid new Vector3 every frame
    const cur = this.mesh.scale.x;
    const ns = cur + (s - cur) * Math.min(1, 4 * dt);
    this.mesh.scale.setScalar(ns);
  }
}

/* ============================================================
   15. ORNAMENTS, STAR, SPIRALS, DUST
   ============================================================ */
function createOrnaments() {
  const sphereGeo = new THREE.SphereGeometry(0.5, 16, 16);
  const boxGeo = new THREE.BoxGeometry(0.85, 0.85, 0.85);

  const starShape = new THREE.Shape();
  const pts = 7;
  for (let i = 0; i < pts * 2; i++) {
    const l = i % 2 === 0 ? 0.4 : 0.2;
    const a = (i / pts) * Math.PI;
    starShape.lineTo(Math.cos(a) * l, Math.sin(a) * l);
  }
  const starGeo = new THREE.ExtrudeGeometry(starShape, { depth: 0.1, bevelEnabled: false });

  const redMat = new THREE.MeshStandardMaterial({
    color: CONFIG.colors.brightRed, roughness: 0.3, metalness: 0.5, emissive: 0x550000, emissiveIntensity: 0.6,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: CONFIG.colors.softYellow, roughness: 0.2, metalness: 0.8, emissive: 0x554400, emissiveIntensity: 0.5,
  });
  const beigeMat = new THREE.MeshStandardMaterial({
    color: CONFIG.colors.beige, roughness: 0.9, emissive: 0x222222, emissiveIntensity: 0.1,
  });

  for (let i = 0; i < CONFIG.particles.ornamentsCount; i++) {
    const rand = Math.random();
    let mesh, type;
    if (rand < 0.2) { mesh = new THREE.Mesh(sphereGeo, redMat); type = "RED"; }
    else if (rand < 0.5) { mesh = new THREE.Mesh(sphereGeo, goldMat); type = "YELLOW"; }
    else if (rand < 0.7) { mesh = new THREE.Mesh(boxGeo, goldMat); type = "BOX"; }
    else { mesh = new THREE.Mesh(starGeo, beigeMat); type = "STAR7"; }

    const s = 0.6 + Math.random() * 0.8;
    mesh.scale.set(s, s, s);
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    treeGroup.add(mesh);
    particleSystem.push(new Particle(mesh, type));
  }
  treeGroup.add(photoMeshGroup);
}

function createStar() {
  const starShape = new THREE.Shape();
  const points = 5;
  const outerRadius = 1.5;
  const innerRadius = 0.6;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerRadius : innerRadius;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    if (i === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  starShape.closePath();
  const geo = new THREE.ExtrudeGeometry(starShape, {
    depth: 0.3, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 1,
  });
  geo.center();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffdd88, emissive: 0xffaa00, emissiveIntensity: 3.0, metalness: 0.8, roughness: 0.2,
  });
  const star = new THREE.Mesh(geo, mat);
  treeGroup.add(star);
  particleSystem.push(new Particle(star, "STAR"));
}

function createGoldenSpirals() {
  const geo1 = new THREE.SphereGeometry(0.12, 6, 6);
  const mat1 = new THREE.MeshBasicMaterial({ color: 0xffdd00 });
  for (let i = 0; i < 800; i++) {
    const mesh = new THREE.Mesh(geo1, mat1);
    treeGroup.add(mesh);
    particleSystem.push(new Particle(mesh, "SPIRAL", { t: i / 800, offsetAngle: 0 }));
  }
  const geo2 = new THREE.SphereGeometry(0.08, 4, 4);
  const mat2 = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (let i = 0; i < 500; i++) {
    const mesh = new THREE.Mesh(geo2, mat2);
    treeGroup.add(mesh);
    particleSystem.push(new Particle(mesh, "SPIRAL", { t: i / 500, offsetAngle: Math.PI }));
  }
}

function createDust() {
  const geo = new THREE.TetrahedronGeometry(0.08, 0);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffeebb, transparent: true, opacity: 0.8 });
  for (let i = 0; i < CONFIG.particles.dustCount; i++) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.scale.setScalar(0.5 + Math.random());
    mainGroup.add(mesh);
    particleSystem.push(new Particle(mesh, "DUST"));
  }
}

function createSnow() {
  const count = CONFIG.particles.snowCount;
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const speeds = new Float32Array(count);
  const wobbles = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 100;
    positions[i * 3 + 1] = (Math.random() - 0.5) * 80;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 100;
    sizes[i] = 1.0 + Math.random() * 2.0;
    speeds[i] = 1.0 + Math.random();
    wobbles[i] = Math.random() * Math.PI * 2;
  }
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("size", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("speed", new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute("wobble", new THREE.BufferAttribute(wobbles, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 }, height: { value: 80.0 }, sizeScale: { value: 0.5 },
      color: { value: new THREE.Color(CONFIG.colors.snow) },
      uGlobalOpacity: { value: 1.0 },
    },
    vertexShader: snowVertexShader,
    fragmentShader: snowFragmentShader,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  snowSystem = new THREE.Points(geo, mat);
  scene.add(snowSystem);
}

function createGround() {
  const geo = new THREE.BufferGeometry();
  const count = CONFIG.particles.groundCount;
  const vertices = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    const num = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
    let r = Math.min(Math.abs(num) * 20, 50);
    const theta = Math.random() * Math.PI * 2;
    vertices[i * 3] = r * Math.cos(theta);
    vertices[i * 3 + 1] = -12 + Math.random() * 0.5;
    vertices[i * 3 + 2] = r * Math.sin(theta);
  }
  geo.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xffffff, size: 0.3, opacity: 0.3, transparent: true, map: circleTexture, alphaTest: 0.5,
  });
  groundSystem = new THREE.Points(geo, mat);
  mainGroup.add(groundSystem);
  groundSystem.visible = false;
}

/* ============================================================
   16. PHOTOS
   ============================================================ */
function addPhotoToScene(texture) {
  const w = 1.9, h = 2.4, border = 0.12, bottomExtra = 0.45;
  const polaroidGeo = new THREE.BoxGeometry(w, h, 0.06);
  const polaroidMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.0 });
  const polaroid = new THREE.Mesh(polaroidGeo, polaroidMat);

  const photoW = w - border * 2;
  const photoH = h - border * 2 - bottomExtra;
  const photoGeo = new THREE.PlaneGeometry(photoW, photoH);
  const photoMat = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
  const photo = new THREE.Mesh(photoGeo, photoMat);
  photo.position.z = 0.04;
  photo.position.y = bottomExtra * 0.25;

  const group = new THREE.Group();
  group.add(polaroid);
  group.add(photo);
  group.rotation.z = (Math.random() - 0.5) * 0.35;
  const s = 0.75;
  group.scale.set(s, s, s);

  photoMeshGroup.add(group);
  particleSystem.push(new Particle(group, "PHOTO"));
}

function loadTextureFromBlobURL(url) {
  return new Promise((resolve, reject) => {
    const loader = new THREE.TextureLoader();
    loader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      resolve(t);
    }, undefined, reject);
  });
}

function loadGifTextureFromArrayBuffer(arrayBuffer) {
  const gif = parseGIF(arrayBuffer);
  const frames = decompressFrames(gif, true);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  canvas.width = gif.lsd.width;
  canvas.height = gif.lsd.height;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  let frameIndex = 0;
  let lastTime = 0;
  function loop(now) {
    if (texture.userData.disposed) return;
    const frame = frames[frameIndex];
    const delayMs = (frame.delay || 10) * 10;
    if (now - lastTime >= delayMs) {
      lastTime = now;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const imageData = new ImageData(new Uint8ClampedArray(frame.patch), frame.dims.width, frame.dims.height);
      ctx.putImageData(imageData, frame.dims.left, frame.dims.top);
      texture.needsUpdate = true;
      frameIndex = (frameIndex + 1) % frames.length;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  return texture;
}

function createDefaultPhotos() {
  const loader = new THREE.TextureLoader();
  DEFAULT_RESOURCES.photos.forEach((url) => {
    const isGif = url.toLowerCase().endsWith(".gif");
    if (isGif) {
      fetch(url)
        .then((res) => { if (!res.ok) throw new Error("Network error"); return res.arrayBuffer(); })
        .then((buffer) => addPhotoToScene(loadGifTextureFromArrayBuffer(buffer)))
        .catch((err) => console.warn("Default GIF load failed:", url, err));
    } else {
      loader.load(url, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.minFilter = THREE.LinearFilter;
        t.magFilter = THREE.LinearFilter;
        addPhotoToScene(t);
      });
    }
  });
}

/* ============================================================
   17. 3D MODEL
   ============================================================ */
let modelMixer = null;
let ktx2Loader = null;
function loadModelFromUrl(url, onError) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // KTX2/Basis Universal texture support (needed for tevy.dev models)
  if (!ktx2Loader && renderer) {
    ktx2Loader = new KTX2Loader();
    ktx2Loader.setTranscoderPath("https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/basis/");
    ktx2Loader.detectSupport(renderer);
  }
  if (ktx2Loader) loader.setKTX2Loader(ktx2Loader);
  loader.load(url, (gltf) => {
    while (customModelGroup.children.length > 0) customModelGroup.remove(customModelGroup.children[0]);
    const model = gltf.scene;
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    const scale = 12.0 / Math.max(size.x, size.y, size.z);
    model.scale.setScalar(scale);
    model.rotation.y = Math.PI * 1.5;
    box.setFromObject(model);
    const center = new THREE.Vector3();
    box.getCenter(center);
    model.position.y += -12 - box.min.y;
    model.position.x -= center.x;
    model.position.z -= center.z;
    customModelGroup.add(model);
    customModelGroup.visible = false;
    // Play animation if available
    if (gltf.animations && gltf.animations.length > 0) {
      modelMixer = new THREE.AnimationMixer(model);
      const clip = gltf.animations[0];
      const action = modelMixer.clipAction(clip);
      action.play();
    }
  }, undefined, (error) => {
    console.warn("Model load failed:", url, error);
    if (onError) onError();
  });
}

function updateModelParticles(dt) {
  customModelGroup.visible = STATE.mode === "FESTIVE";
  if (modelMixer && customModelGroup.visible) modelMixer.update(dt);
}

/* ============================================================
   18. NICK/JUDY MORPH (the gift)
   ============================================================ */
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function randomPointInCone(xShift = 22) {
  const h = CONFIG.particles.treeHeight;
  const halfH = h / 2;
  const t = Math.random();
  const y = t * h - halfH;
  const rMax = CONFIG.particles.treeRadius * (1.0 - t);
  const r = Math.sqrt(Math.random()) * rMax;
  const a = Math.random() * Math.PI * 2;
  return new THREE.Vector3(xShift + Math.cos(a) * r, y, Math.sin(a) * r);
}

function sampleStartFromTree(xShift = 22) {
  try {
    if (foliageSystem?.geometry?.attributes?.aTreePos) {
      const arr = foliageSystem.geometry.attributes.aTreePos.array;
      const count = arr.length / 3;
      const i = (Math.random() * count) | 0;
      const ix = i * 3;
      return new THREE.Vector3(
        xShift + arr[ix] + (Math.random() - 0.5) * 0.15,
        arr[ix + 1] + (Math.random() - 0.5) * 0.15,
        arr[ix + 2] + (Math.random() - 0.5) * 0.15,
      );
    }
  } catch {}
  return randomPointInCone(xShift);
}

async function buildNickJudyPoints(url) {
  try {
    const img = await loadImage(url);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const maxW = isMobile ? 360 : 520;
    const scale = Math.min(1, maxW / img.width);
    canvas.width = Math.max(1, Math.floor(img.width * scale));
    canvas.height = Math.max(1, Math.floor(img.height * scale));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const step = isMobile ? 2 : 1;
    const positionsStart = [], positionsTarget = [], colors = [], sizesArr = [];
    const targetHeight = isMobile ? 26 : 34;
    const aspect = width / height;
    const targetWidth = targetHeight * aspect;
    const zBack = -12;
    const zDepthJitter = 0.35;

    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const idx = (y * width + x) * 4;
        if (data[idx + 3] / 255 < 0.18) continue;
        // Tone-map: compress bright pixels to prevent overexposure
        let cr = data[idx] / 255, cg = data[idx + 1] / 255, cb = data[idx + 2] / 255;
        const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
        // Apply a soft shoulder curve to bring down highlights
        const maxLum = 0.75;
        if (lum > maxLum) {
          const mapped = maxLum + (1.0 - maxLum) * Math.pow((lum - maxLum) / (1.0 - maxLum), 0.4);
          const ratio = lum > 0.001 ? mapped / lum : 1.0;
          cr *= ratio; cg *= ratio; cb *= ratio;
        }
        colors.push(cr, cg, cb);
        const nx = (x / width - 0.5) * targetWidth;
        const ny = -(y / height - 0.5) * targetHeight;
        positionsTarget.push(nx, ny - 2.0, zBack + (Math.random() - 0.5) * zDepthJitter);
        const start = sampleStartFromTree(22);
        positionsStart.push(start.x, start.y, start.z);
        sizesArr.push(isMobile ? (0.45 + Math.random() * 0.25) : (0.22 + Math.random() * 0.16));
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("aStart", new THREE.Float32BufferAttribute(positionsStart, 3));
    geo.setAttribute("aTarget", new THREE.Float32BufferAttribute(positionsTarget, 3));
    geo.setAttribute("aColor", new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute("aSize", new THREE.Float32BufferAttribute(sizesArr, 1));
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positionsStart, 3));

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMorph: { value: 0.0 },
        uSizeScale: { value: isMobile ? 1.6 : 1.1 },
        uOpacity: { value: 0.0 },
      },
      vertexShader: nickVertexShader,
      fragmentShader: nickFragmentShader,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 0;
    return pts;
  } catch (err) {
    console.warn("Nick build failed:", err);
    return null;
  }
}

function triggerNickMorph() {
  if (!nickPoints || STATE.nickMorphTriggered) return;
  STATE.nickMorphTriggered = true;
  nickMorph.active = true;
  nickMorph.progress = 0;
  nickMorph.opacity = 0;
  nickPoints.visible = true;
}

/* ============================================================
   19. EVENTS
   ============================================================ */
function setupEvents() {
  // Resize
  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
    setBackground(STATE.isFestiveLocked ? "BLUE" : "GREEN");
  });

  // Keyboard
  window.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const key = e.key.toLowerCase();
    if (key === "n") triggerNickMorph();
    // Chapter shortcuts: 1-6
    if (key >= "1" && key <= "6") {
      e.preventDefault();
      const chapters = ["tree", "scatter", "focus", "festive", "finale", "gift"];
      setChapter(chapters[parseInt(key) - 1]);
    }
  });

  // Visibility API — pause rendering
  document.addEventListener("visibilitychange", () => {
    tabVisible = !document.hidden;
    if (tabVisible) clock.getDelta(); // reset delta so we don't get a huge dt
  });

  // Mouse/touch drag to rotate (fallback for no camera)
  const container = $("canvas-container");
  let pointerDown = false;
  let lastPointerX = 0, lastPointerY = 0;

  container.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    pointerDown = true;
    STATE.isDragging = true;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    container.classList.add("dragging");
    container.setPointerCapture(e.pointerId);
  });
  container.addEventListener("pointermove", (e) => {
    if (!pointerDown) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    STATE.rotation.y += dx * 0.004;
    STATE.rotation.x += dy * 0.002;
    STATE.rotation.x = clamp(STATE.rotation.x, -0.5, 0.5);
  });
  container.addEventListener("pointerup", () => {
    pointerDown = false;
    STATE.isDragging = false;
    container.classList.remove("dragging");
  });
  container.addEventListener("pointercancel", () => {
    pointerDown = false;
    STATE.isDragging = false;
    container.classList.remove("dragging");
  });

  // Tap on photo to focus (mobile / no camera)
  container.addEventListener("click", (e) => {
    // Raycasting to photo meshes
    const photos = particleSystem.filter((p) => p.type === "PHOTO");
    if (!photos.length) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(mouse, camera);
    const meshes = photos.map((p) => p.mesh);
    const intersects = raycaster.intersectObjects(meshes, true);
    if (intersects.length > 0) {
      // Find which Particle owns this mesh
      let obj = intersects[0].object;
      while (obj.parent && !meshes.includes(obj)) obj = obj.parent;
      if (STATE.mode === "FOCUS" && STATE.focusTarget === obj) {
        // tap again to unfocus
        STATE.mode = STATE.prevMode || "TREE";
        STATE.focusTarget = null;
      } else {
        STATE.prevMode = STATE.mode;
        STATE.mode = "FOCUS";
        STATE.focusTarget = obj;
      }
      updateChapterHighlight();
    }
  });

  // Chapter rail
  document.querySelectorAll(".chapter[data-chapter]").forEach((btn) => {
    btn.addEventListener("click", () => setChapter(btn.dataset.chapter));
  });

  // Guide panel
  const guideToggle = $("guide-toggle");
  const guidePanel = $("guide-panel");
  const guideClose = $("guide-close");
  if (guideToggle && guidePanel) {
    guideToggle.addEventListener("click", () => {
      const open = guidePanel.classList.toggle("open");
      guidePanel.setAttribute("aria-hidden", !open);
      guideToggle.setAttribute("aria-expanded", open);
    });
    if (guideClose) guideClose.addEventListener("click", () => {
      guidePanel.classList.remove("open");
      guidePanel.setAttribute("aria-hidden", "true");
      guideToggle.setAttribute("aria-expanded", "false");
    });
    guidePanel.addEventListener("click", (e) => {
      if (e.target === guidePanel) {
        guidePanel.classList.remove("open");
        guidePanel.setAttribute("aria-hidden", "true");
        guideToggle.setAttribute("aria-expanded", "false");
      }
    });
  }

  // Fullscreen
  const fsBtn = $("fullscreen-toggle");
  if (fsBtn) {
    fsBtn.addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else document.documentElement.requestFullscreen?.() || document.documentElement.webkitRequestFullscreen?.();
    });
  }
}

/* ============================================================
   20. CHAPTER CONTROL (manual mode switching)
   ============================================================ */
function setChapter(name) {
  if (name === "replay") {
    // Reset everything
    STATE.mode = "TREE";
    STATE.isFestiveLocked = false;
    STATE.isEndingLocked = false;
    STATE.cableCarLaunched = false;
    STATE.nickMorphTriggered = false;
    STATE.focusTarget = null;
    nickMorph.active = false;
    nickMorph.progress = 0;
    nickMorph.opacity = 0;
    if (nickPoints) {
      nickPoints.visible = false;
      nickPoints.material.uniforms.uMorph.value = 0;
      nickPoints.material.uniforms.uOpacity.value = 0;
    }
    domTypewriter.active = false;
    domTypewriter.prepared = false;
    domTypewriter.index = 0;
    domTypewriter._charSpans = [];
    if (domTypewriter.element) domTypewriter.element.innerHTML = "";
    if (domTypewriter.signatureElement) domTypewriter.signatureElement.style.opacity = 0;
    cableCars.forEach((c) => (c.visible = false));
    // Reset ice
    iceBubbles.forEach((o) => (o.mesh.material.opacity = 0));
    iceFlakes.forEach((o) => (o.mesh.material.opacity = 0));
    // Reset fireworks
    fireworks.forEach((fw) => returnFireworkToPool(fw));
    fireworks = [];
    setBackground("GREEN");
    document.body.classList.remove("is-finale");
    updateChapterHighlight();
    return;
  }

  if (name === "tree") {
    if (STATE.isFestiveLocked || STATE.isEndingLocked) {
      setChapter("replay");
    }
    STATE.mode = "TREE";
    STATE.focusTarget = null;
  } else if (name === "scatter") {
    if (STATE.isFestiveLocked || STATE.isEndingLocked) setChapter("replay");
    STATE.mode = "SCATTER";
    STATE.focusTarget = null;
  } else if (name === "focus") {
    if (STATE.isFestiveLocked || STATE.isEndingLocked) setChapter("replay");
    STATE.prevMode = STATE.mode;
    STATE.mode = "FOCUS";
    const photos = particleSystem.filter((p) => p.type === "PHOTO");
    if (photos.length) STATE.focusTarget = photos[Math.floor(Math.random() * photos.length)].mesh;
  } else if (name === "festive") {
    STATE.mode = "FESTIVE";
    STATE.isFestiveLocked = true;
    STATE.isEndingLocked = false;
    setBackground("BLUE");
  } else if (name === "finale") {
    STATE.mode = "FESTIVE";
    STATE.isFestiveLocked = true;
    STATE.isEndingLocked = true;
    setBackground("BLUE");
    document.body.classList.add("is-finale");
  } else if (name === "gift") {
    STATE.mode = "FESTIVE";
    STATE.isFestiveLocked = true;
    STATE.isEndingLocked = true;
    setBackground("BLUE");
    document.body.classList.add("is-finale");
    triggerNickMorph();
  }
  updateChapterHighlight();
}

function getCurrentChapter() {
  if (STATE.nickMorphTriggered) return "gift";
  if (STATE.isEndingLocked) return "finale";
  if (STATE.isFestiveLocked) return "festive";
  if (STATE.mode === "FOCUS") return "focus";
  if (STATE.mode === "SCATTER") return "scatter";
  return "tree";
}

function updateChapterHighlight() {
  const current = getCurrentChapter();
  document.querySelectorAll(".chapter[data-chapter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.chapter === current);
  });
  // Show replay if past tree
  const rail = document.querySelector(".chapters");
  if (rail) rail.classList.toggle("can-replay", current !== "tree");
}

/* ============================================================
   21. AUDIO
   ============================================================ */
function setupAudio() {
  audioEl = $("bg-music");
  const toggleBtn = $("music-toggle");
  if (DEFAULT_RESOURCES.music && audioEl) audioEl.src = DEFAULT_RESOURCES.music;

  if (toggleBtn) {
    toggleBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!audioEl) return;
      if (audioEl.paused) {
        STATE.musicUserPaused = false;
        try { await audioEl.play(); toggleBtn.classList.add("is-playing"); } catch {}
      } else {
        STATE.musicUserPaused = true;
        audioEl.pause();
        toggleBtn.classList.remove("is-playing");
      }
    });
  }

  // Audio ended / play/pause state
  if (audioEl) {
    audioEl.addEventListener("play", () => { if (toggleBtn) toggleBtn.classList.add("is-playing"); });
    audioEl.addEventListener("pause", () => { if (toggleBtn) toggleBtn.classList.remove("is-playing"); });
  }
}

function tryPlayMusic() {
  if (!audioEl || !audioEl.src || STATE.musicUserPaused) return;
  audioEl.play().then(() => {
    const btn = $("music-toggle");
    if (btn) btn.classList.add("is-playing");
  }).catch(() => {});
}

/* ============================================================
   23. TYPEWRITER (ending wish text)
   ============================================================ */
let domTypewriter = {
  active: false,
  prepared: false,
  text: DEFAULT_SETTINGS.wish,
  signature: DEFAULT_SETTINGS.signature,
  index: 0,
  element: null,
  signatureElement: null,
  lastTime: 0,
  interval: 80,
};

function updateDOMTypewriter() {
  if (!domTypewriter.active) return;
  if (!domTypewriter.prepared) {
    domTypewriter.element.innerHTML = "";
    domTypewriter._charSpans = [];
    // Split text into words and spaces, then split each into code points.
    // Wrap each word in a nowrap container so line-break only happens between words.
    const tokens = domTypewriter.text.match(/\S+|\s+/g) || [];
    for (const token of tokens) {
      const isSpace = /^\s+$/.test(token);
      // Spaces don't need a wrapper
      if (isSpace) {
        for (const ch of Array.from(token)) {
          const span = document.createElement("span");
          span.textContent = ch;
          span.className = "char-hidden";
          domTypewriter.element.appendChild(span);
          domTypewriter._charSpans.push(span);
        }
      } else {
        // Wrap word chars in a nowrap container to prevent mid-word breaks
        const wordWrap = document.createElement("span");
        wordWrap.style.whiteSpace = "nowrap";
        wordWrap.style.display = "inline";
        for (const ch of Array.from(token)) {
          const span = document.createElement("span");
          span.textContent = ch;
          span.className = "char-hidden";
          wordWrap.appendChild(span);
          domTypewriter._charSpans.push(span);
        }
        domTypewriter.element.appendChild(wordWrap);
      }
    }
    domTypewriter.prepared = true;
    domTypewriter.lastTime = Date.now();
    return;
  }
  const now = Date.now();
  if (now - domTypewriter.lastTime > domTypewriter.interval) {
    domTypewriter.lastTime = now;
    const spans = domTypewriter._charSpans;
    if (domTypewriter.index < spans.length) {
      spans[domTypewriter.index].className = "char-particle-effect";
      domTypewriter.index++;
    } else {
      if (domTypewriter.signatureElement && domTypewriter.signatureElement.style.opacity == 0) {
        domTypewriter.signatureElement.textContent = domTypewriter.signature;
        domTypewriter.signatureElement.style.opacity = 1;
      }
      if (!STATE.cableCarLaunched) STATE.cableCarLaunched = true;
    }
  }
}

/* ============================================================
   24. SETTINGS PANEL
   ============================================================ */
function setupSettings() {
  const panel = $("settings-panel");
  const toast = $("settings-toast");
  const toggle = $("settings-toggle");
  if (!settingsEditable) return;
  toggle.classList.add("ready");

  let draft = null;
  const thumbUrls = [];

  const showToast = (msg, isError = false) => {
    toast.textContent = msg;
    toast.classList.toggle("error", isError);
  };

  function renderPhotos() {
    thumbUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    const grid = $("set-photo-grid");
    grid.innerHTML = "";
    draft.photos.forEach((item, i) => {
      const cell = document.createElement("div");
      cell.className = "thumb" + (item.file ? " new" : "");
      const img = document.createElement("img");
      if (item.file) { img.src = URL.createObjectURL(item.file); thumbUrls.push(img.src); }
      else img.src = assetUrl(item.path);
      img.alt = item.name;
      img.title = item.name;
      img.loading = "lazy";
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "\u00d7";
      del.title = "Xo\u00e1 \u1ea3nh n\u00e0y";
      del.onclick = () => { if (item.path) draft.removed.push(item.path); draft.photos.splice(i, 1); renderPhotos(); };
      cell.append(img, del);
      grid.appendChild(cell);
    });
    const added = draft.photos.filter((p) => p.file).length;
    const n = draft.photos.length;
    let note = n ? `${n} \u1ea3nh` : "Ch\u01b0a c\u00f3 \u1ea3nh n\u00e0o. B\u1ea5m + Th\u00eam \u1ea3nh.";
    if (added || draft.removed.length) note += ` (ch\u01b0a l\u01b0u: +${added} / \u2212${draft.removed.length})`;
    $("set-photo-note").textContent = note;
  }

  function renderMusic() {
    const sel = $("set-music");
    sel.innerHTML = "";
    sel.add(new Option("\u2014 Kh\u00f4ng c\u00f3 nh\u1ea1c \u2014", ""));
    for (const name of availableSongs) sel.add(new Option(name, `assets/music/${name}`));
    for (const [i, f] of draft.newSongs.entries()) sel.add(new Option(`${f.name} (m\u1edbi)`, `new:${i}`));
    sel.value = draft.music;
  }

  async function open() {
    try { applyConfig(await api("GET", "./api/config")); } catch {}
    draft = {
      photos: SETTINGS.photos.map((p) => ({ path: p, name: fileName(p) })),
      removed: [],
      newSongs: [],
      music: SETTINGS.music,
    };
    $("set-recipient").value = SETTINGS.recipient;
    $("set-wish").value = SETTINGS.wish;
    $("set-signature").value = SETTINGS.signature;
    $("set-leaf").value = SETTINGS.leafColor;
    renderPhotos();
    renderMusic();
    showToast("");
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
  }

  function close() {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    if (draft) applyLeafColor(SETTINGS.leafColor);
    thumbUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    draft = null;
  }

  async function save() {
    const btn = $("set-save");
    btn.disabled = true;
    showToast("\u0110ang l\u01b0u\u2026");
    try {
      const photosBefore = SETTINGS.photos.join("|");
      for (const p of draft.removed) await api("DELETE", `./api/photos?name=${encodeURIComponent(fileName(p))}`);
      const order = [];
      for (const item of draft.photos) {
        if (item.file) {
          const r = await api("POST", `./api/photos?name=${encodeURIComponent(item.file.name)}`, item.file);
          order.push(r.path);
        } else order.push(item.path);
      }
      let music = draft.music;
      for (const [i, f] of draft.newSongs.entries()) {
        const r = await api("POST", `./api/music?name=${encodeURIComponent(f.name)}`, f);
        if (music === `new:${i}`) music = r.path;
      }
      const cfg = await api("POST", "./api/config", {
        recipient: $("set-recipient").value,
        wish: $("set-wish").value,
        signature: $("set-signature").value,
        leafColor: $("set-leaf").value,
        music,
        photos: order,
      }, true);
      applyConfig(cfg);
      applyTextSettings();
      applyLeafColor(SETTINGS.leafColor);
      setMusicSrc(DEFAULT_RESOURCES.music);
      if (SETTINGS.photos.join("|") !== photosBefore || draft.removed.length) {
        clearPhotos();
        createDefaultPhotos();
      }
      close();
    } catch (err) {
      console.warn("Save failed:", err);
      showToast("L\u01b0u kh\u00f4ng \u0111\u01b0\u1ee3c: " + err.message + ". C\u1eeda s\u1ed5 server (start.bat) c\u00f2n m\u1edf kh\u00f4ng?", true);
    } finally {
      btn.disabled = false;
    }
  }

  toggle.addEventListener("click", (e) => { e.stopPropagation(); open(); });
  $("set-cancel").onclick = close;
  $("set-save").onclick = save;
  panel.addEventListener("click", (e) => { if (e.target === panel) close(); });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && panel.classList.contains("open")) close(); });

  $("set-leaf").addEventListener("input", (e) => applyLeafColor(e.target.value));
  $("set-leaf-reset").onclick = () => { $("set-leaf").value = DEFAULT_SETTINGS.leafColor; applyLeafColor(DEFAULT_SETTINGS.leafColor); };

  $("set-photo-add").onclick = () => $("set-photo-input").click();
  $("set-photo-input").addEventListener("change", (e) => {
    for (const f of e.target.files || []) {
      if (!f.type.startsWith("image/")) continue;
      draft.photos.push({ file: f, name: f.name });
    }
    e.target.value = "";
    renderPhotos();
  });

  $("set-music").addEventListener("change", (e) => (draft.music = e.target.value));
  $("set-music-add").onclick = () => $("set-music-input").click();
  $("set-music-input").addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    draft.newSongs.push(f);
    draft.music = `new:${draft.newSongs.length - 1}`;
    renderMusic();
  });
}

/* ============================================================
   25. ANIMATE LOOP
   ============================================================ */
function animate() {
  requestAnimationFrame(animate);

  // Don't render when tab is hidden
  if (!tabVisible) return;

  const rawDt = clock.getDelta();
  // Clamp dt to avoid huge jumps after tab switch
  const dt = Math.min(rawDt, 0.1);

  // Rotation — gentle auto-rotation unless user is dragging
  if (!STATE.isDragging) {
    STATE.rotation.y += 0.1 * dt;
    STATE.rotation.x = lerp(STATE.rotation.x, 0, dt * 2);
  }
  mainGroup.rotation.y = STATE.rotation.y;
  mainGroup.rotation.x = STATE.rotation.x;

  // Update particles
  for (let i = 0, n = particleSystem.length; i < n; i++) {
    particleSystem[i].update(dt, STATE.mode, STATE.focusTarget);
  }

  const isFestive = STATE.mode === "FESTIVE";
  const elapsed = clock.elapsedTime;

  // Foliage & trunk
  if (foliageSystem && trunkSystem) {
    const targetX = isFestive ? 22 : 0;
    foliageSystem.position.x = lerp(foliageSystem.position.x, targetX, 2.0 * dt);
    trunkSystem.position.x = lerp(trunkSystem.position.x, targetX, 2.0 * dt);

    const targetScatter = (STATE.mode === "SCATTER" || STATE.mode === "FOCUS") ? 1.0 : 0.0;
    foliageSystem.material.uniforms.uScatter.value = lerp(foliageSystem.material.uniforms.uScatter.value, targetScatter, 4.0 * dt);
    trunkSystem.material.uniforms.uScatter.value = lerp(trunkSystem.material.uniforms.uScatter.value, targetScatter, 4.0 * dt);

    const targetOpacity = STATE.mode === "SCATTER" ? 0.12 : 1.0;
    foliageSystem.material.uniforms.uOpacityScale.value = lerp(foliageSystem.material.uniforms.uOpacityScale.value, targetOpacity, 4.0 * dt);
    foliageSystem.material.uniforms.uTime.value = elapsed;
    trunkSystem.material.uniforms.uTime.value = elapsed;
  }

  // Inner light
  if (innerLight) {
    let targetIntensity = isFestive ? 1.0 : 2.0;
    if (STATE.isEndingLocked) targetIntensity = 0.6;
    innerLight.intensity = lerp(innerLight.intensity, targetIntensity, 0.05);
  }

  // Snow
  if (snowSystem) {
    snowSystem.material.uniforms.time.value = elapsed;
    snowSystem.material.uniforms.sizeScale.value = lerp(snowSystem.material.uniforms.sizeScale.value, isFestive ? 1.5 : 0.5, 0.05);
    let targetSnowOp = 1.0;
    if (STATE.isEndingLocked) targetSnowOp = 0.0;
    else if (isFestive) targetSnowOp = 0.5;
    snowSystem.material.uniforms.uGlobalOpacity.value = lerp(snowSystem.material.uniforms.uGlobalOpacity.value, targetSnowOp, 0.05);
  }

  // Ending sequence
  if (STATE.isEndingLocked) {
    updateFireworks(dt);
    updateIceEffects(dt);
    if (bloomPass) {
      bloomPass.strength = lerp(bloomPass.strength, 0.6, 0.1);
      bloomPass.radius = lerp(bloomPass.radius, 0.6, 0.05);
    }
    if (!domTypewriter.active) { domTypewriter.active = true; domTypewriter.lastTime = Date.now(); }
    updateDOMTypewriter();
    updateCableCars(dt);
  } else {
    if (bloomPass) {
      bloomPass.strength = lerp(bloomPass.strength, 0.4, 0.05);
      bloomPass.radius = lerp(bloomPass.radius, 0.5, 0.05);
    }
  }

  // Ground
  if (groundSystem) {
    groundSystem.visible = isFestive && !nickMorph.active;
    if (isFestive) groundSystem.material.opacity = lerp(groundSystem.material.opacity, 0.8, 0.05);
    else groundSystem.material.opacity = 0;
  }

  updateModelParticles(dt);

  // Nick morph
  if (nickMorph.active && nickPoints) {
    nickMorph.progress = Math.min(1, nickMorph.progress + dt * 0.75);
    nickMorph.opacity = Math.min(1, nickMorph.opacity + dt * 1.2);
    nickPoints.material.uniforms.uMorph.value = nickMorph.progress;
    nickPoints.material.uniforms.uOpacity.value = nickMorph.opacity;
  }

  composer.render();
}

/* ============================================================
   BOOT
   ============================================================ */
updateProgress(0.1, "Đang tải thư viện…");
init().catch((err) => {
  console.error("Init failed:", err);
  updateProgress(1, "Có lỗi xảy ra — hãy tải lại trang.");
});
