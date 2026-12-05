import * as THREE from 'three';

const TEX_GROUND_TEMPERATE_URL = '/src/assets/images/tex_ground_temperate_1796470240817.jpg';
const TEX_GROUND_DESERT_URL = '/src/assets/images/tex_ground_desert_1796470239811.jpg';
const TEX_WALL_MASONRY_URL = '/src/assets/images/tex_wall_masonry_1796470242547.jpg';

export interface WorldTextures {
  groundTemperate: THREE.Texture;
  groundDesert: THREE.Texture;
  groundSnow: THREE.CanvasTexture;
  terrainBump: THREE.CanvasTexture;
  masonryAlbedo: THREE.Texture;
  plasterBump: THREE.CanvasTexture;
  corrugatedAlbedo: THREE.CanvasTexture;
  corrugatedBump: THREE.CanvasTexture;
  crateAlbedo: THREE.CanvasTexture;
  roadAlbedo: THREE.CanvasTexture;
  dirtRoadAlbedo: THREE.CanvasTexture;
  camoFabric: THREE.CanvasTexture;
  waterNormal: THREE.CanvasTexture;
  cloudLayer: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose(): void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function configureTex(
  tex: THREE.Texture,
  isColor: boolean,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number,
  markNeedsUpdate = true,
): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  if (markNeedsUpdate) {
    tex.needsUpdate = true;
  }
  return tex;
}

export function createWorldTextures(renderer: THREE.WebGLRenderer): WorldTextures {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const loader = new THREE.TextureLoader();

  // 1. Photorealistic Seamless PBR Textures (human-scaled tiling; TextureLoader marks needsUpdate on load)
  const groundTemperate = configureTex(
    loader.load(TEX_GROUND_TEMPERATE_URL),
    true,
    68,
    68,
    maxAniso,
    false,
  );
  const groundDesert = configureTex(
    loader.load(TEX_GROUND_DESERT_URL),
    true,
    54,
    54,
    maxAniso,
    false,
  );
  const masonryAlbedo = configureTex(
    loader.load(TEX_WALL_MASONRY_URL),
    true,
    2.4,
    1.8,
    maxAniso,
    false,
  );

  // Deterministic PRNG for procedural maps
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // 2. Alpine Snow & Frosted Drift Texture (Vikendi Tundra)
  const [snowC, snowCtx] = makeCanvas(256, 256);
  snowCtx.fillStyle = '#e6eef4';
  snowCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 480; i++) {
    const x = nextRand() * 256;
    const y = nextRand() * 256;
    const rx = 10 + nextRand() * 28;
    const ry = 4 + nextRand() * 10;
    const shade = Math.round(218 + nextRand() * 34);
    snowCtx.fillStyle = `rgba(${shade - 6},${shade},${shade + 8},0.22)`;
    snowCtx.beginPath();
    snowCtx.ellipse(x, y, rx, ry, 0.2, 0, Math.PI * 2);
    snowCtx.fill();
  }
  for (let i = 0; i < 2400; i++) {
    const x = nextRand() * 256;
    const y = nextRand() * 256;
    const b = Math.round(230 + nextRand() * 25);
    snowCtx.fillStyle = `rgba(${b},${b},${b},0.55)`;
    snowCtx.fillRect(x, y, 1.5, 1.5);
  }
  const groundSnow = configureTex(new THREE.CanvasTexture(snowC), true, 24, 24, maxAniso) as THREE.CanvasTexture;

  // 3. Organic Terrain Bump Map
  const [terrBC, terrBCtx] = makeCanvas(256, 256);
  terrBCtx.fillStyle = '#808080';
  terrBCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const x = nextRand() * 256;
    const y = nextRand() * 256;
    const v = Math.round(78 + nextRand() * 104);
    terrBCtx.fillStyle = `rgba(${v},${v},${v},0.48)`;
    terrBCtx.fillRect(x, y, 3, 3);
  }
  const terrainBump = configureTex(new THREE.CanvasTexture(terrBC), false, 24, 24, maxAniso) as THREE.CanvasTexture;

  // 4. Masonry Plaster Bump
  const [plBC, plBCtx] = makeCanvas(256, 256);
  plBCtx.fillStyle = '#888888';
  plBCtx.fillRect(0, 0, 256, 256);
  plBCtx.strokeStyle = '#3c3c3c';
  plBCtx.lineWidth = 2;
  for (let y = 0; y < 256; y += 32) {
    plBCtx.beginPath();
    plBCtx.moveTo(0, y);
    plBCtx.lineTo(256, y);
    plBCtx.stroke();
  }
  for (let i = 0; i < 1800; i++) {
    const x = nextRand() * 256;
    const y = nextRand() * 256;
    const v = Math.round(90 + nextRand() * 80);
    plBCtx.fillStyle = `rgba(${v},${v},${v},0.4)`;
    plBCtx.fillRect(x, y, 2, 2);
  }
  const plasterBump = configureTex(new THREE.CanvasTexture(plBC), false, 2.2, 1.6, maxAniso) as THREE.CanvasTexture;

  // 5. Corrugated Military Steel
  const [corC, corCtx] = makeCanvas(256, 256);
  for (let x = 0; x < 256; x++) {
    const wave = Math.sin((x / 16) * Math.PI * 2);
    const v = Math.round(205 + wave * 34);
    corCtx.fillStyle = `rgb(${v},${v},${v})`;
    corCtx.fillRect(x, 0, 1, 256);
  }
  corCtx.fillStyle = 'rgba(0,0,0,0.09)';
  for (let y = 0; y < 256; y += 64) {
    corCtx.fillRect(0, y, 256, 3);
  }
  const corrugatedAlbedo = configureTex(new THREE.CanvasTexture(corC), true, 3, 2, maxAniso) as THREE.CanvasTexture;

  const [corBC, corBCtx] = makeCanvas(256, 256);
  for (let x = 0; x < 256; x++) {
    const wave = Math.sin((x / 16) * Math.PI * 2);
    const v = Math.round(128 + wave * 88);
    corBCtx.fillStyle = `rgb(${v},${v},${v})`;
    corBCtx.fillRect(x, 0, 1, 256);
  }
  const corrugatedBump = configureTex(new THREE.CanvasTexture(corBC), false, 3, 2, maxAniso) as THREE.CanvasTexture;

  // 6. Wooden Military Crate
  const [crC, crCtx] = makeCanvas(128, 128);
  crCtx.fillStyle = '#8e734e';
  crCtx.fillRect(0, 0, 128, 128);
  crCtx.fillStyle = '#6f583a';
  for (let y = 0; y < 128; y += 22) {
    crCtx.fillRect(0, y, 128, 3);
  }
  crCtx.strokeStyle = '#4e3e29';
  crCtx.lineWidth = 10;
  crCtx.strokeRect(5, 5, 118, 118);
  crCtx.beginPath();
  crCtx.moveTo(8, 8);
  crCtx.lineTo(120, 120);
  crCtx.stroke();
  const crateAlbedo = configureTex(new THREE.CanvasTexture(crC), true, 1, 1, maxAniso) as THREE.CanvasTexture;

  // 7. Asphalt Road (Erangel / Vikendi)
  const [rdC, rdCtx] = makeCanvas(256, 256);
  rdCtx.fillStyle = '#414543';
  rdCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4200; i++) {
    const x = nextRand() * 256;
    const y = nextRand() * 256;
    const v = Math.round(48 + nextRand() * 38);
    rdCtx.fillStyle = `rgba(${v},${v + 1},${v},0.75)`;
    rdCtx.fillRect(x, y, 2, 2);
  }
  rdCtx.fillStyle = 'rgba(130, 122, 98, 0.42)';
  rdCtx.fillRect(0, 0, 16, 256);
  rdCtx.fillRect(240, 0, 16, 256);
  rdCtx.fillStyle = 'rgba(208, 180, 92, 0.6)';
  rdCtx.fillRect(124, 24, 7, 92);
  rdCtx.fillRect(124, 152, 7, 84);
  const roadAlbedo = configureTex(new THREE.CanvasTexture(rdC), true, 1, 16, maxAniso) as THREE.CanvasTexture;

  // 8. Desert Dirt Highway (Miramar)
  const [drC, drCtx] = makeCanvas(256, 256);
  drCtx.fillStyle = '#8b6f4e';
  drCtx.fillRect(0, 0, 256, 256);
  // Subtle wheel tracks
  drCtx.fillStyle = 'rgba(92, 68, 44, 0.35)';
  drCtx.fillRect(46, 0, 42, 256);
  drCtx.fillRect(168, 0, 42, 256);
  for (let i = 0; i < 3600; i++) {
    const x = nextRand() * 256;
    const y = nextRand() * 256;
    const v = Math.round(115 + nextRand() * 55);
    drCtx.fillStyle = `rgba(${v},${Math.round(v * 0.8)},${Math.round(v * 0.58)},0.45)`;
    drCtx.fillRect(x, y, 2, 3);
  }
  const dirtRoadAlbedo = configureTex(new THREE.CanvasTexture(drC), true, 1, 16, maxAniso) as THREE.CanvasTexture;

  // 9. Tactical Multi-Camo Ripstop Uniform Fabric for Soldiers
  const [cmC, cmCtx] = makeCanvas(128, 128);
  cmCtx.fillStyle = '#c8cbbd';
  cmCtx.fillRect(0, 0, 128, 128);
  const camoBlobs = ['#9da38f', '#7f8672', '#b3b7a6', '#69705e'];
  for (let i = 0; i < 65; i++) {
    cmCtx.fillStyle = camoBlobs[i % camoBlobs.length];
    cmCtx.beginPath();
    cmCtx.ellipse(
      nextRand() * 128,
      nextRand() * 128,
      8 + nextRand() * 18,
      5 + nextRand() * 12,
      nextRand() * Math.PI,
      0,
      Math.PI * 2,
    );
    cmCtx.fill();
  }
  // Fine ripstop fabric cross-hatch
  cmCtx.strokeStyle = 'rgba(0,0,0,0.08)';
  cmCtx.lineWidth = 1;
  for (let k = 0; k < 128; k += 8) {
    cmCtx.beginPath();
    cmCtx.moveTo(k, 0);
    cmCtx.lineTo(k, 128);
    cmCtx.moveTo(0, k);
    cmCtx.lineTo(128, k);
    cmCtx.stroke();
  }
  const camoFabric = configureTex(new THREE.CanvasTexture(cmC), true, 2, 2, maxAniso) as THREE.CanvasTexture;

  // 10. Animated Real-Time Water Ripple Bump/Normal Texture
  const [wC, wCtx] = makeCanvas(256, 256);
  wCtx.fillStyle = '#808080';
  wCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 2) {
    for (let x = 0; x < 256; x += 2) {
      const wave =
        Math.sin((x / 256) * Math.PI * 10 + Math.cos((y / 256) * Math.PI * 6) * 1.8) * 0.5 +
        Math.cos((y / 256) * Math.PI * 14 - (x / 256) * Math.PI * 4) * 0.5;
      const v = Math.round(128 + wave * 64);
      wCtx.fillStyle = `rgb(${v},${v},${v})`;
      wCtx.fillRect(x, y, 2, 2);
    }
  }
  const waterNormal = configureTex(new THREE.CanvasTexture(wC), false, 36, 36, maxAniso) as THREE.CanvasTexture;

  // 11. Soft Drifting Cloud Deck Texture
  const [clC, clCtx] = makeCanvas(512, 512);
  clCtx.clearRect(0, 0, 512, 512);
  for (let i = 0; i < 42; i++) {
    const cx = nextRand() * 512;
    const cy = nextRand() * 512;
    const r = 34 + nextRand() * 72;
    const g = clCtx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,0.42)');
    g.addColorStop(0.55, 'rgba(245,248,252,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    clCtx.fillStyle = g;
    clCtx.beginPath();
    clCtx.arc(cx, cy, r, 0, Math.PI * 2);
    clCtx.fill();
  }
  const cloudLayer = configureTex(new THREE.CanvasTexture(clC), true, 3, 3, maxAniso) as THREE.CanvasTexture;

  // 12. Soft Radial Contact Shadow Disc
  const [shC, shCtx] = makeCanvas(128, 128);
  const grad = shCtx.createRadialGradient(64, 64, 10, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.65)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  shCtx.fillStyle = grad;
  shCtx.fillRect(0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(shC);
  contactShadow.colorSpace = THREE.SRGBColorSpace;

  return {
    groundTemperate,
    groundDesert,
    groundSnow,
    terrainBump,
    masonryAlbedo,
    plasterBump,
    corrugatedAlbedo,
    corrugatedBump,
    crateAlbedo,
    roadAlbedo,
    dirtRoadAlbedo,
    camoFabric,
    waterNormal,
    cloudLayer,
    contactShadow,
    dispose() {
      groundTemperate.dispose();
      groundDesert.dispose();
      groundSnow.dispose();
      terrainBump.dispose();
      masonryAlbedo.dispose();
      plasterBump.dispose();
      corrugatedAlbedo.dispose();
      corrugatedBump.dispose();
      crateAlbedo.dispose();
      roadAlbedo.dispose();
      dirtRoadAlbedo.dispose();
      camoFabric.dispose();
      waterNormal.dispose();
      cloudLayer.dispose();
      contactShadow.dispose();
    },
  };
}
