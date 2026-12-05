import * as THREE from 'three';
import {
  getMapData,
  PLAYABLE_RADIUS,
  TERRAIN_EXTENT,
  WATER_LEVEL,
  type StructureSpec,
} from '../shared/mapData';
import type { AirdropState, LootItem, MapId, ZoneState } from '../shared/types';
import type { WorldTextures } from './textures';

export interface WorldHandles {
  mapId: MapId;
  terrainMesh: THREE.Mesh;
  blueZoneMesh: THREE.Mesh;
  airdropGroup: THREE.Group;
  airdropChute: THREE.Group;
  radioBeaconMat: THREE.MeshBasicMaterial;
  lootContainer: THREE.Group;
  lootMeshes: Map<string, THREE.Group>;
  updateBlueZone(zone: ZoneState, elapsed: number): void;
  updateAirdrop(airdrop: AirdropState | null, elapsed: number): void;
  syncLootItems(items: LootItem[]): void;
  removeLootItem(lootId: string): void;
  animateAmbient(elapsed: number, anchorX?: number, anchorZ?: number): void;
  dispose(): void;
}

function createCrossedTuftGeometry(): THREE.BufferGeometry {
  // 3 intersecting angled grass/scrub blades forming a natural 3D micro-foliage clump (single draw call when instanced)
  const positions: number[] = [];
  const normals: number[] = [];
  const angles = [0, Math.PI / 3, (Math.PI * 2) / 3];

  for (const a of angles) {
    const hw = 0.42;
    const h = 0.72;
    const dx = Math.cos(a) * hw;
    const dz = Math.sin(a) * hw;
    const tiltX = -Math.sin(a) * 0.12;
    const tiltZ = Math.cos(a) * 0.12;

    // Tapered quad (2 triangles)
    const bx0 = -dx;
    const bz0 = -dz;
    const bx1 = dx;
    const bz1 = dz;
    const tx0 = -dx * 0.35 + tiltX;
    const tz0 = -dz * 0.35 + tiltZ;
    const tx1 = dx * 0.35 + tiltX;
    const tz1 = dz * 0.35 + tiltZ;

    positions.push(
      bx0, 0, bz0,
      bx1, 0, bz1,
      tx1, h, tz1,
      bx0, 0, bz0,
      tx1, h, tz1,
      tx0, h, tz0,
    );
    for (let k = 0; k < 6; k++) {
      normals.push(0, 1, 0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

export function buildIslandWorld(
  scene: THREE.Scene,
  textures: WorldTextures,
  isSoftwareGl: boolean,
  mapId: MapId = 'erangel',
): WorldHandles {
  const map = getMapData(mapId);
  const atmo = map.atmosphere;
  const worldRoot = new THREE.Group();
  worldRoot.name = `world_${mapId}`;
  scene.add(worldRoot);

  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  // 1. Spherical Real-Time Atmospheric Sky Dome (Rayleigh gradient + Mie sun halo + crisp sun disc)
  const sunVec = new THREE.Vector3();
  const phi = THREE.MathUtils.degToRad(90 - atmo.sunElevationDeg);
  const theta = THREE.MathUtils.degToRad(atmo.sunAzimuthDeg);
  sunVec.setFromSphericalCoords(1, phi, theta).normalize();

  const skyGeo = trackGeo(new THREE.SphereGeometry(1250, 36, 24));
  const skyMat = trackMat(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(atmo.skyZenithHex) },
        uHorizonColor: { value: new THREE.Color(atmo.skyHorizonHex) },
        uGroundColor: { value: new THREE.Color(atmo.fogColorHex).multiplyScalar(0.76) },
        uSunColor: { value: new THREE.Color(atmo.sunColorHex) },
        uSunDir: { value: sunVec.clone() },
        uTime: { value: 0 },
        uCloudCover: { value: mapId === 'vikendi' ? 0.52 : mapId === 'erangel' ? 0.42 : 0.22 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uGroundColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform float uTime;
        uniform float uCloudCover;
        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float amp = 0.5;
          for (int i = 0; i < 4; i++) {
            v += amp * vnoise(p);
            p = p * 2.05 + vec2(17.3, 9.2);
            amp *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;
          vec3 col;
          if (h >= 0.0) {
            float t = pow(clamp(h, 0.0, 1.0), 0.54);
            col = mix(uHorizonColor, uZenithColor, t);
            float horizonGlow = exp(-h * 7.2) * 0.16;
            col += uSunColor * horizonGlow;

            // Seamless dome-projected volumetric drifting cloud layer (zero square seams!)
            if (h > 0.03) {
              vec2 cloudUv = dir.xz / (h + 0.24) * 1.45 + vec2(uTime * 0.012, uTime * 0.005);
              float n = fbm(cloudUv);
              float thresh = 1.0 - uCloudCover;
              float cMask = smoothstep(thresh, thresh + 0.34, n) * smoothstep(0.03, 0.22, h);
              vec3 cloudLit = mix(uHorizonColor * 0.96, vec3(1.0, 0.99, 0.97), 0.72);
              float sunDotC = max(dot(dir, normalize(uSunDir)), 0.0);
              cloudLit += uSunColor * pow(sunDotC, 6.0) * 0.22;
              col = mix(col, cloudLit, cMask * 0.68);
            }
          } else {
            float g = clamp(-h * 4.0, 0.0, 1.0);
            col = mix(uHorizonColor, uGroundColor, g);
          }
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float mieHalo = pow(sunDot, 16.0) * 0.32 + pow(sunDot, 96.0) * 0.52;
          float sunDisc = smoothstep(0.9986, 0.9996, sunDot) * 1.35;
          col += uSunColor * (mieHalo + sunDisc);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    }),
  );
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  worldRoot.add(skyDome);

  scene.background = new THREE.Color(atmo.fogColorHex);
  scene.fog = new THREE.FogExp2(atmo.fogColorHex, atmo.fogDensity);

  // 2. Real-Time Natural Outdoor Lighting Rig (Sun Key + Cool Hemisphere Fill + Subtle Rim)
  const sunLight = new THREE.DirectionalLight(atmo.sunColorHex, atmo.sunIntensity);
  sunLight.position.copy(sunVec).multiplyScalar(165);
  sunLight.castShadow = !isSoftwareGl;
  if (!isSoftwareGl) {
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 20;
    sunLight.shadow.camera.far = 360;
    const d = 120;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.035;
  }
  worldRoot.add(sunLight);

  const hemiLight = new THREE.HemisphereLight(atmo.hemiSkyHex, atmo.hemiGroundHex, atmo.hemiIntensity);
  worldRoot.add(hemiLight);

  // 3. High-Detail Photorealistic PBR Terrain
  const segs = isSoftwareGl ? 112 : 148;
  const size = TERRAIN_EXTENT * 2;
  const terrainGeo = trackGeo(new THREE.PlaneGeometry(size, size, segs, segs));
  terrainGeo.rotateX(-Math.PI / 2);

  const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const tmpCol = new THREE.Color();

  // Keep biome base colors bright so the photorealistic seamless PBR textures stay vivid & crisp
  const colLow = new THREE.Color(
    mapId === 'miramar' ? 0xf6e6ce : mapId === 'vikendi' ? 0xeef5fa : 0xeef2e2,
  );
  const colHigh = new THREE.Color(
    mapId === 'miramar' ? 0xdec099 : mapId === 'vikendi' ? 0xf9fcff : 0xf4f2dc,
  );
  const colShore = new THREE.Color(
    mapId === 'miramar' ? 0xd9bf96 : mapId === 'vikendi' ? 0xb4cad9 : 0xd9cfa8,
  );
  const colCliff = new THREE.Color(
    mapId === 'miramar' ? 0xc48b62 : mapId === 'vikendi' ? 0x8d9aa6 : 0xb5b0a2,
  );
  const colRoadBed = new THREE.Color(
    mapId === 'miramar' ? 0xc2a27a : mapId === 'vikendi' ? 0x7c878f : 0x7a7e77,
  );
  const colIceBasin = new THREE.Color(0xc5e0f0);

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = map.groundHeightAt(x, z);
    posAttr.setY(i, y);

    // Estimate local slope for realistic rock exposure on steep hills
    const hx = map.groundHeightAt(x + 1.5, z) - y;
    const hz = map.groundHeightAt(x, z + 1.5) - y;
    const slope = Math.hypot(hx, hz) / 1.5;

    let onRoad = false;
    for (const r of map.roads) {
      if (r.isNorthSouth) {
        if (Math.abs(x - r.fixedCoord) < r.width * 0.65 && z > r.start && z < r.end) {
          onRoad = true;
          break;
        }
      } else {
        if (Math.abs(z - r.fixedCoord) < r.width * 0.65 && x > r.start && x < r.end) {
          onRoad = true;
          break;
        }
      }
    }

    if (onRoad) {
      tmpCol.copy(colRoadBed);
    } else if (mapId === 'vikendi' && Math.hypot(x + 12, z - 4) < 21.5) {
      tmpCol.copy(colIceBasin);
    } else if (y < 0.35) {
      tmpCol.copy(colShore);
    } else {
      const elevT = Math.min(1, Math.max(0, (y - 1.2) / 10.5));
      tmpCol.copy(colLow).lerp(colHigh, elevT);
      if (slope > 0.32 || y > 10.2) {
        const rockT = Math.min(0.72, Math.max(0, (slope - 0.28) * 1.45 + Math.max(0, (y - 10.2) / 6.5) * 0.55));
        tmpCol.lerp(colCliff, rockT);
      }
    }

    // Subtle macro tonal variation (breaks up any tile repetition at distance)
    const macro =
      Math.sin(x * 0.075) * Math.cos(z * 0.085) * 0.045 +
      Math.cos((x - z) * 0.04) * 0.03;
    colors[i * 3] = Math.min(1, Math.max(0, tmpCol.r + macro));
    colors[i * 3 + 1] = Math.min(1, Math.max(0, tmpCol.g + macro));
    colors[i * 3 + 2] = Math.min(1, Math.max(0, tmpCol.b + macro));
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const terrainTex =
    mapId === 'miramar'
      ? textures.groundDesert
      : mapId === 'vikendi'
        ? textures.groundSnow
        : textures.groundTemperate;

  const terrainMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: terrainTex,
      bumpMap: textures.terrainBump,
      bumpScale: mapId === 'vikendi' ? 0.14 : 0.28,
      roughness: mapId === 'vikendi' ? 0.84 : 0.94,
      metalness: mapId === 'vikendi' ? 0.06 : 0.02,
    }),
  );
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = !isSoftwareGl;
  worldRoot.add(terrainMesh);

  // 4. Real-Time Animated Ocean Water + Vikendi Frozen Glacial Lake
  const oceanGeo = trackGeo(new THREE.PlaneGeometry(2000, 2000, 1, 1));
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: atmo.waterColorHex,
      bumpMap: textures.waterNormal,
      bumpScale: atmo.isFrozenWater ? 0.1 : 0.34,
      roughness: atmo.waterRoughness,
      metalness: atmo.waterMetalness,
    }),
  );
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.y = WATER_LEVEL;
  worldRoot.add(oceanMesh);

  if (mapId === 'vikendi') {
    // Walkable glossy frozen glacial lake in the central basin
    const iceGeo = trackGeo(new THREE.CircleGeometry(20.5, 40));
    iceGeo.rotateX(-Math.PI / 2);
    const iceMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2e2f5,
        bumpMap: textures.waterNormal,
        bumpScale: 0.08,
        roughness: 0.12,
        metalness: 0.36,
        transparent: true,
        opacity: 0.88,
      }),
    );
    const iceMesh = new THREE.Mesh(iceGeo, iceMat);
    iceMesh.position.set(-12, 0.91, 4);
    iceMesh.receiveShadow = !isSoftwareGl;
    worldRoot.add(iceMesh);
  }

  // 5. Road Ribbons + Roadside Wooden Utility Poles (real-world scale cues)
  const roadMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: mapId === 'miramar' ? textures.dirtRoadAlbedo : textures.roadAlbedo,
      bumpMap: textures.terrainBump,
      bumpScale: 0.08,
      roughness: 0.88,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  for (const r of map.roads) {
    const length = Math.abs(r.end - r.start);
    const segLen = Math.ceil(length / 3);
    const geo = trackGeo(
      new THREE.PlaneGeometry(
        r.isNorthSouth ? r.width : length,
        r.isNorthSouth ? length : r.width,
        r.isNorthSouth ? 2 : segLen,
        r.isNorthSouth ? segLen : 2,
      ),
    );
    geo.rotateX(-Math.PI / 2);
    const mid = (r.start + r.end) * 0.5;
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const wx = (r.isNorthSouth ? r.fixedCoord : mid) + p.getX(i);
      const wz = (r.isNorthSouth ? mid : r.fixedCoord) + p.getZ(i);
      p.setY(i, map.groundHeightAt(wx, wz) + 0.06);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, roadMat);
    mesh.position.set(r.isNorthSouth ? r.fixedCoord : mid, 0, r.isNorthSouth ? mid : r.fixedCoord);
    mesh.receiveShadow = !isSoftwareGl;
    worldRoot.add(mesh);
  }

  // Roadside utility poles along the main North-South road
  const poleWoodMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: mapId === 'miramar' ? 0x6e563f : 0x524234,
      roughness: 0.9,
      metalness: 0.04,
    }),
  );
  const poleGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.15, 7.2, 6));
  const crossArmGeo = trackGeo(new THREE.BoxGeometry(1.8, 0.14, 0.14));
  const mainNsRoad = map.roads[0];
  if (mainNsRoad && mainNsRoad.isNorthSouth) {
    for (let z = mainNsRoad.start + 6; z <= mainNsRoad.end - 6; z += 22) {
      const px = mainNsRoad.fixedCoord + mainNsRoad.width * 0.5 + 1.5;
      // Keep immediate player spawn corridor clear
      if (Math.hypot(px - 2, z - 24) < 11) continue;
      const py = map.groundHeightAt(px, z);
      const pole = new THREE.Mesh(poleGeo, poleWoodMat);
      pole.position.set(px, py + 3.4, z);
      pole.castShadow = !isSoftwareGl;
      const arm = new THREE.Mesh(crossArmGeo, poleWoodMat);
      arm.position.set(px, py + 6.55, z);
      worldRoot.add(pole, arm);
    }
  }

  // 6. Composite Multi-Part Tactical Structures & Hero Landmarks
  let radioBeaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f }));
  for (const spec of map.structures) {
    const built = buildStructureMesh(
      spec,
      textures,
      isSoftwareGl,
      map.groundHeightAt(spec.x, spec.z),
      mapId,
      trackGeo,
      trackMat,
    );
    if (built.beaconMat) radioBeaconMat = built.beaconMat;
    worldRoot.add(built.group);
  }

  // 7. Biome-Specific Instanced Trees (Pine, Saguaro Cactus, or Snow-Laden Spruce)
  const dummy = new THREE.Object3D();
  const instCol = new THREE.Color();
  const treeCount = map.trees.length;

  if (treeCount > 0) {
    const sampleKind = map.trees[0].kind;

    if (sampleKind === 'cactus') {
      // Miramar Desert Saguaro Cacti (ribbed column + left/right elbow arms + desert yucca base)
      const colGeo = trackGeo(new THREE.CylinderGeometry(0.22, 0.28, 3.6, 8));
      colGeo.translate(0, 1.8, 0);
      const armLGeo = trackGeo(new THREE.CylinderGeometry(0.15, 0.17, 1.35, 7));
      armLGeo.translate(-0.56, 2.35, 0);
      const elbowLGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.15, 0.6, 6));
      elbowLGeo.rotateZ(Math.PI / 2);
      elbowLGeo.translate(-0.3, 1.75, 0);

      const armRGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.16, 1.15, 7));
      armRGeo.translate(0.52, 2.75, 0);
      const elbowRGeo = trackGeo(new THREE.CylinderGeometry(0.13, 0.14, 0.56, 6));
      elbowRGeo.rotateZ(Math.PI / 2);
      elbowRGeo.translate(0.28, 2.25, 0);

      const cactusMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.02 }),
      );

      const parts = [colGeo, armLGeo, elbowLGeo, armRGeo, elbowRGeo].map(
        (g) => new THREE.InstancedMesh(g, cactusMat, treeCount),
      );
      const cacA = new THREE.Color(0x4b6b3e);
      const cacB = new THREE.Color(0x697c46);

      map.trees.forEach((tr, i) => {
        const y = map.groundHeightAt(tr.x, tr.z) - 0.1;
        dummy.position.set(tr.x, y, tr.z);
        dummy.rotation.set(0, tr.tint * Math.PI * 2, 0);
        dummy.scale.set(tr.scale, tr.scale * (0.85 + tr.tint * 0.35), tr.scale);
        dummy.updateMatrix();
        instCol.copy(cacA).lerp(cacB, tr.tint);
        for (const p of parts) {
          p.setMatrixAt(i, dummy.matrix);
          p.setColorAt(i, instCol);
        }
      });

      for (const p of parts) {
        if (!isSoftwareGl) p.castShadow = true;
        p.instanceMatrix.needsUpdate = true;
        if (p.instanceColor) p.instanceColor.needsUpdate = true;
        p.computeBoundingSphere();
        worldRoot.add(p);
      }
    } else {
      // Erangel Temperate Pine OR Vikendi Snow-Laden Spruce
      const isSnow = sampleKind === 'snow_spruce';
      const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.3, 3.0, 7));
      trunkGeo.translate(0, 1.5, 0);
      const trunkMat = trackMat(
        new THREE.MeshStandardMaterial({ color: isSnow ? 0x453930 : 0x4f3b2a, roughness: 0.92, metalness: 0.02 }),
      );

      const tier1Geo = trackGeo(new THREE.ConeGeometry(2.05, 3.4, 8));
      tier1Geo.translate(0, 3.6, 0);
      const tier2Geo = trackGeo(new THREE.ConeGeometry(1.55, 2.9, 8));
      tier2Geo.translate(0, 5.4, 0);
      const tier3Geo = trackGeo(new THREE.ConeGeometry(1.02, 2.4, 8));
      tier3Geo.translate(0, 6.9, 0);

      const foliageMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.02 }),
      );

      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
      const tier1Inst = new THREE.InstancedMesh(tier1Geo, foliageMat, treeCount);
      const tier2Inst = new THREE.InstancedMesh(tier2Geo, foliageMat, treeCount);
      const tier3Inst = new THREE.InstancedMesh(tier3Geo, foliageMat, treeCount);

      let snowCap1Inst: THREE.InstancedMesh | null = null;
      let snowCap2Inst: THREE.InstancedMesh | null = null;
      if (isSnow) {
        const cap1Geo = trackGeo(new THREE.ConeGeometry(1.5, 1.45, 8));
        cap1Geo.translate(0, 4.68, 0);
        const cap2Geo = trackGeo(new THREE.ConeGeometry(0.96, 1.3, 8));
        cap2Geo.translate(0, 7.55, 0);
        const snowCapMat = trackMat(
          new THREE.MeshStandardMaterial({ color: 0xecf3f8, roughness: 0.82, metalness: 0.04 }),
        );
        snowCap1Inst = new THREE.InstancedMesh(cap1Geo, snowCapMat, treeCount);
        snowCap2Inst = new THREE.InstancedMesh(cap2Geo, snowCapMat, treeCount);
      }

      const basePineA = new THREE.Color(isSnow ? 0x22382f : 0x2a452d);
      const basePineB = new THREE.Color(isSnow ? 0x334d42 : 0x3f5834);

      map.trees.forEach((tr, i) => {
        const y = map.groundHeightAt(tr.x, tr.z) - 0.15;
        dummy.position.set(tr.x, y, tr.z);
        dummy.rotation.set(0, tr.tint * Math.PI * 2, 0);
        dummy.scale.set(tr.scale, tr.scale * (0.94 + tr.tint * 0.24), tr.scale);
        dummy.updateMatrix();

        trunkInst.setMatrixAt(i, dummy.matrix);
        tier1Inst.setMatrixAt(i, dummy.matrix);
        tier2Inst.setMatrixAt(i, dummy.matrix);
        tier3Inst.setMatrixAt(i, dummy.matrix);
        snowCap1Inst?.setMatrixAt(i, dummy.matrix);
        snowCap2Inst?.setMatrixAt(i, dummy.matrix);

        instCol.copy(basePineA).lerp(basePineB, tr.tint);
        tier1Inst.setColorAt(i, instCol);
        tier2Inst.setColorAt(i, instCol.clone().multiplyScalar(1.08));
        tier3Inst.setColorAt(i, instCol.clone().multiplyScalar(1.16));
      });

      const allInst: THREE.InstancedMesh[] = [trunkInst, tier1Inst, tier2Inst, tier3Inst];
      if (snowCap1Inst) allInst.push(snowCap1Inst);
      if (snowCap2Inst) allInst.push(snowCap2Inst);

      allInst.forEach((inst) => {
        if (!isSoftwareGl) {
          inst.castShadow = true;
          inst.receiveShadow = true;
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.computeBoundingSphere();
        worldRoot.add(inst);
      });
    }
  }

  // 8. Instanced Faceted Rocks & Biome Boulders
  const rockGeo = trackGeo(new THREE.DodecahedronGeometry(1, 0));
  const rockMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      bumpMap: textures.terrainBump,
      bumpScale: 0.18,
      roughness: 0.88,
      metalness: 0.05,
    }),
  );
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, map.rocks.length);
  if (!isSoftwareGl) {
    rockInst.castShadow = true;
    rockInst.receiveShadow = true;
  }
  const rockColA = new THREE.Color(
    mapId === 'miramar' ? 0x9c7250 : mapId === 'vikendi' ? 0x6c7a85 : 0x67665e,
  );
  const rockColB = new THREE.Color(
    mapId === 'miramar' ? 0xba8d64 : mapId === 'vikendi' ? 0xa3b3bf : 0x848075,
  );

  map.rocks.forEach((rk, i) => {
    const y = map.groundHeightAt(rk.x, rk.z) + rk.height * 0.28;
    dummy.position.set(rk.x, y, rk.z);
    dummy.rotation.set(rk.rotY * 0.3, rk.rotY, rk.rotY * 0.2);
    dummy.scale.set(rk.radius, rk.height * 0.82, rk.radius * 0.92);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
    rockInst.setColorAt(i, instCol.copy(rockColA).lerp(rockColB, (i % 7) / 6));
  });
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.computeBoundingSphere();
  worldRoot.add(rockInst);

  // 9. Instanced Ground Micro-Foliage Tufts (Wild Grass / Desert Sagebrush / Tundra Scrub)
  if (map.grassTufts.length > 0) {
    const tuftGeo = trackGeo(createCrossedTuftGeometry());
    const tuftMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0.02,
        side: THREE.DoubleSide,
      }),
    );
    const tuftInst = new THREE.InstancedMesh(tuftGeo, tuftMat, map.grassTufts.length);
    const tColA = new THREE.Color(
      mapId === 'miramar' ? 0x8f8358 : mapId === 'vikendi' ? 0x7a857e : 0x4c6137,
    );
    const tColB = new THREE.Color(
      mapId === 'miramar' ? 0x6e7348 : mapId === 'vikendi' ? 0xc0cdd6 : 0x6f7f44,
    );

    map.grassTufts.forEach((gt, i) => {
      const y = map.groundHeightAt(gt.x, gt.z) - 0.04;
      dummy.position.set(gt.x, y, gt.z);
      dummy.rotation.set(0, gt.rotY, 0);
      dummy.scale.set(gt.scale, gt.scale * (0.75 + gt.tint * 0.55), gt.scale);
      dummy.updateMatrix();
      tuftInst.setMatrixAt(i, dummy.matrix);
      tuftInst.setColorAt(i, instCol.copy(tColA).lerp(tColB, gt.tint));
    });
    tuftInst.instanceMatrix.needsUpdate = true;
    if (tuftInst.instanceColor) tuftInst.instanceColor.needsUpdate = true;
    tuftInst.computeBoundingSphere();
    worldRoot.add(tuftInst);
  }

  // 10. Real-Time Ambient Weather Particles (Pollen Dust / Desert Sand / Falling Arctic Snow)
  const weatherCount = isSoftwareGl ? 140 : 280;
  const weatherPositions = new Float32Array(weatherCount * 3);
  const weatherSeeds = new Float32Array(weatherCount * 2);
  let wSeed = mapId === 'vikendi' ? 991 : mapId === 'miramar' ? 557 : 313;
  const wRand = () => {
    wSeed = (wSeed * 1664525 + 1013904223) >>> 0;
    return wSeed / 4294967296;
  };
  for (let i = 0; i < weatherCount; i++) {
    weatherPositions[i * 3] = (wRand() - 0.5) * 120;
    weatherPositions[i * 3 + 1] = 1 + wRand() * 26;
    weatherPositions[i * 3 + 2] = (wRand() - 0.5) * 120;
    weatherSeeds[i * 2] = wRand() * Math.PI * 2;
    weatherSeeds[i * 2 + 1] = 0.6 + wRand() * 0.9;
  }
  const weatherGeo = trackGeo(new THREE.BufferGeometry());
  weatherGeo.setAttribute('position', new THREE.BufferAttribute(weatherPositions, 3));
  const weatherMat = trackMat(
    new THREE.PointsMaterial({
      color:
        atmo.ambientParticleMode === 'snow'
          ? 0xf4f9ff
          : atmo.ambientParticleMode === 'sand'
            ? 0xe6c79a
            : 0xf0ebd4,
      size: atmo.ambientParticleMode === 'snow' ? 0.36 : 0.24,
      transparent: true,
      opacity: atmo.ambientParticleMode === 'snow' ? 0.82 : 0.48,
      depthWrite: false,
      sizeAttenuation: true,
    }),
  );
  const weatherPoints = new THREE.Points(weatherGeo, weatherMat);
  weatherPoints.frustumCulled = false;
  worldRoot.add(weatherPoints);

  // 11. Electric Shrinking Blue Zone Barrier Cylinder (smooth vertical fade so no overhead rim artifact)
  const zoneGeo = trackGeo(new THREE.CylinderGeometry(1, 1, 140, 56, 1, true));
  const zoneMat = trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(0x2b8fff) },
        uOpacity: { value: 0.22 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          // Strong near ground, fading smoothly to 0 well before the top rim
          float fade = smoothstep(1.0, 0.25, vUv.y);
          float shimmer = 0.85 + 0.15 * sin(vUv.y * 42.0);
          gl_FragColor = vec4(uColor, uOpacity * fade * shimmer);
        }
      `,
    }),
  );
  const blueZoneMesh = new THREE.Mesh(zoneGeo, zoneMat);
  blueZoneMesh.position.set(0, 62, 0);
  blueZoneMesh.scale.set(PLAYABLE_RADIUS + 8, 1, PLAYABLE_RADIUS + 8);
  blueZoneMesh.renderOrder = 8;
  blueZoneMesh.visible = false;
  worldRoot.add(blueZoneMesh);

  // 12. Airdrop Care Package + Parachute Canopy + Red Smoke Column
  const airdropGroup = new THREE.Group();
  airdropGroup.visible = false;

  const crateBody = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.5, 1.35, 1.5)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xa62c2b, roughness: 0.48, metalness: 0.32 })),
  );
  crateBody.position.y = 0.68;
  crateBody.castShadow = !isSoftwareGl;
  airdropGroup.add(crateBody);

  const crateTarpaulin = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.56, 0.42, 1.56)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x224a78, roughness: 0.72, metalness: 0.1 })),
  );
  crateTarpaulin.position.y = 1.24;
  airdropGroup.add(crateTarpaulin);

  const smokePlume = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.18, 0.85, 22, 10, 1, true)),
    trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xd9382e,
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    ),
  );
  smokePlume.position.y = 11.8;
  airdropGroup.add(smokePlume);

  const airdropChute = new THREE.Group();
  const canopy = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(2.6, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)),
    trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6e3d8,
        roughness: 0.85,
        side: THREE.DoubleSide,
      }),
    ),
  );
  canopy.position.y = 4.2;
  airdropChute.add(canopy);
  airdropGroup.add(airdropChute);
  worldRoot.add(airdropGroup);

  // 13. Ground Loot Container
  const lootContainer = new THREE.Group();
  worldRoot.add(lootContainer);
  const lootMeshes = new Map<string, THREE.Group>();

  const buildLootMesh = (item: LootItem): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(item.x, item.y, item.z);

    const ringColor =
      item.kind === 'weapon'
        ? 0xf0b429
        : item.kind === 'medkit'
          ? 0x38c172
          : item.kind === 'helmet' || item.kind === 'vest'
            ? 0x4ea8de
            : 0xcbd5c0;
    const ring = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(0.42, 0.56, 20)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: ringColor,
          transparent: true,
          opacity: 0.65,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      ),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    g.add(ring);

    const visual = new THREE.Group();
    visual.position.y = 0.34;
    visual.name = 'bob';

    if (item.kind === 'weapon') {
      const gunMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: item.weaponId === 'kar98k' ? 0x70492b : 0x2f3538,
          roughness: 0.35,
          metalness: 0.7,
        }),
      );
      const rec = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 0.14, 0.72)), gunMat);
      const bar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.45, 6)), gunMat);
      bar.rotation.x = Math.PI / 2;
      bar.position.z = -0.5;
      const mag = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.07, 0.18, 0.12)), gunMat);
      mag.position.set(0, -0.13, -0.05);
      visual.add(rec, bar, mag);
    } else if (item.kind === 'medkit' || item.kind === 'bandage') {
      const box = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.46, 0.24, 0.34)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xe8ebe6, roughness: 0.55 })),
      );
      const crossH = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.22, 0.03, 0.07)),
        trackMat(new THREE.MeshBasicMaterial({ color: 0xd63031 })),
      );
      crossH.position.y = 0.13;
      const crossV = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.07, 0.03, 0.22)),
        trackMat(new THREE.MeshBasicMaterial({ color: 0xd63031 })),
      );
      crossV.position.y = 0.13;
      visual.add(box, crossH, crossV);
    } else if (item.kind === 'helmet') {
      const col = item.armorLevel === 3 ? 0x242a2e : item.armorLevel === 2 ? 0x938669 : 0x566149;
      const dome = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.24, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6)),
        trackMat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.38, metalness: 0.35 })),
      );
      visual.add(dome);
    } else if (item.kind === 'vest') {
      const col = item.armorLevel === 3 ? 0x242a2e : item.armorLevel === 2 ? 0x3e464b : 0x5a634b;
      const vest = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.42, 0.38, 0.22)),
        trackMat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.58, metalness: 0.22 })),
      );
      visual.add(vest);
    } else {
      const ammoBox = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.36, 0.22, 0.24)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0x4f5a3f, roughness: 0.65, metalness: 0.25 })),
      );
      const stripe = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.38, 0.06, 0.26)),
        trackMat(new THREE.MeshBasicMaterial({ color: 0xd9a838 })),
      );
      visual.add(ammoBox, stripe);
    }

    g.add(visual);
    return g;
  };

  let lastAnimTime = 0;

  return {
    mapId,
    terrainMesh,
    blueZoneMesh,
    airdropGroup,
    airdropChute,
    radioBeaconMat,
    lootContainer,
    lootMeshes,

    updateBlueZone(zone, elapsed) {
      blueZoneMesh.visible = true;
      blueZoneMesh.position.set(zone.currentCenterX, 62, zone.currentCenterZ);
      blueZoneMesh.scale.set(Math.max(1, zone.currentRadius), 1, Math.max(1, zone.currentRadius));
      zoneMat.uniforms.uOpacity.value = 0.2 + Math.sin(elapsed * 2.5) * 0.04;
    },

    updateAirdrop(airdrop, elapsed) {
      if (!airdrop) {
        airdropGroup.visible = false;
        return;
      }
      airdropGroup.visible = true;
      airdropGroup.position.set(airdrop.x, airdrop.y, airdrop.z);
      airdropChute.visible = !airdrop.landed;
      smokePlume.visible = airdrop.landed && !airdrop.looted;
      airdropGroup.rotation.z = !airdrop.landed ? Math.sin(elapsed * 2.1) * 0.08 : 0;
    },

    syncLootItems(items) {
      const keep = new Set(items.map((i) => i.id));
      for (const [id, mesh] of lootMeshes) {
        if (!keep.has(id)) {
          lootContainer.remove(mesh);
          lootMeshes.delete(id);
        }
      }
      for (const item of items) {
        if (!lootMeshes.has(item.id)) {
          const m = buildLootMesh(item);
          lootContainer.add(m);
          lootMeshes.set(item.id, m);
        }
      }
    },

    removeLootItem(lootId) {
      const m = lootMeshes.get(lootId);
      if (m) {
        lootContainer.remove(m);
        lootMeshes.delete(lootId);
      }
    },

    animateAmbient(elapsed, anchorX = 0, anchorZ = 0) {
      const dt = Math.min(0.05, Math.max(0.001, elapsed - lastAnimTime));
      lastAnimTime = elapsed;

      // Landmark aviation/flare beacon blink
      const blink = Math.sin(elapsed * 3.2) > 0.25;
      if (mapId === 'miramar') {
        radioBeaconMat.color.setHex(blink ? 0xff8a2b : 0xbd4b14);
      } else {
        radioBeaconMat.color.setHex(blink ? 0xff3b2f : 0x5c1814);
      }

      // Real-time animated water wave sheen & drifting spherical shader clouds
      textures.waterNormal.offset.set(elapsed * 0.028, elapsed * 0.019);
      skyMat.uniforms.uTime.value = elapsed;

      // Animate ambient weather particles around active camera/player anchor
      const posAttrW = weatherGeo.attributes.position as THREE.BufferAttribute;
      const arr = posAttrW.array as Float32Array;
      const span = 110;
      const half = span * 0.5;
      for (let i = 0; i < weatherCount; i++) {
        const phase = weatherSeeds[i * 2];
        const spd = weatherSeeds[i * 2 + 1];
        let x = arr[i * 3];
        let y = arr[i * 3 + 1];
        let z = arr[i * 3 + 2];

        if (atmo.ambientParticleMode === 'snow') {
          x += Math.sin(elapsed * 0.9 + phase) * 0.7 * dt;
          y -= (2.4 + spd * 1.4) * dt;
          z += 0.65 * dt;
          if (y < 0.5) y = 26;
        } else if (atmo.ambientParticleMode === 'sand') {
          x += (4.8 + spd * 2.5) * dt;
          y += Math.sin(elapsed * 1.6 + phase) * 0.35 * dt;
          z += (1.2 + spd * 0.6) * dt;
          if (y < 0.6) y = 14;
          if (y > 18) y = 1.2;
        } else {
          x += Math.sin(elapsed * 0.4 + phase) * 0.45 * dt;
          y += Math.cos(elapsed * 0.5 + phase) * 0.18 * dt;
          z += Math.cos(elapsed * 0.35 + phase) * 0.45 * dt;
        }

        // Wrap particles smoothly around the anchor
        if (x - anchorX > half) x -= span;
        else if (x - anchorX < -half) x += span;
        if (z - anchorZ > half) z -= span;
        else if (z - anchorZ < -half) z += span;

        arr[i * 3] = x;
        arr[i * 3 + 1] = y;
        arr[i * 3 + 2] = z;
      }
      posAttrW.needsUpdate = true;

      // Gentle loot hover & spin
      let idx = 0;
      for (const g of lootMeshes.values()) {
        const bob = g.getObjectByName('bob');
        if (bob) {
          bob.position.y = 0.34 + Math.sin(elapsed * 2.4 + idx) * 0.06;
          bob.rotation.y = elapsed * 0.9 + idx;
        }
        idx++;
      }
    },

    dispose() {
      scene.remove(worldRoot);
      for (const g of ownedGeometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
    },
  };
}

function buildStructureMesh(
  spec: StructureSpec,
  textures: WorldTextures,
  isSoftwareGl: boolean,
  baseY: number,
  mapId: MapId,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T,
): { group: THREE.Group; beaconMat?: THREE.MeshBasicMaterial } {
  const group = new THREE.Group();
  group.position.set(spec.x, baseY, spec.z);

  const cast = !isSoftwareGl;
  const recv = !isSoftwareGl;

  // --- HERO LANDMARK 1: ERANGEL RADIO TOWER ---
  if (spec.kind === 'radio_tower') {
    const steelRed = trackMat(new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.42, metalness: 0.65 }));
    const steelWhite = trackMat(new THREE.MeshStandardMaterial({ color: spec.roofColor, roughness: 0.48, metalness: 0.55 }));
    const concreteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x7b7a72, roughness: 0.9 }));

    const legOff = 2.6;
    const offsets = [
      [-legOff, -legOff],
      [legOff, -legOff],
      [-legOff, legOff],
      [legOff, legOff],
    ];
    for (const [ox, oz] of offsets) {
      const pier = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.15, 2.0, 1.15)), concreteMat);
      pier.position.set(ox, 0.3, oz);
      pier.castShadow = cast;
      group.add(pier);

      const leg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.13, 0.24, spec.height, 6)), steelRed);
      leg.position.set(ox * 0.54, spec.height * 0.5, oz * 0.54);
      leg.rotation.z = ox > 0 ? 0.075 : -0.075;
      leg.rotation.x = oz > 0 ? -0.075 : 0.075;
      leg.castShadow = cast;
      group.add(leg);
    }

    [7, 14, 21, 28].forEach((h, i) => {
      const w = 4.6 - i * 0.85;
      const plat = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w, 0.34, w)),
        i % 2 === 0 ? steelWhite : steelRed,
      );
      plat.position.y = h;
      plat.castShadow = cast;
      group.add(plat);
    });

    const spire = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06, 0.16, 7.5, 8)), steelWhite);
    spire.position.y = spec.height + 2.6;
    group.add(spire);

    const dish = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.3, 0.42, 0.5, 12)), steelWhite);
    dish.rotation.x = Math.PI * 0.42;
    dish.position.set(0, 22, 1.5);
    group.add(dish);

    const beaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f }));
    const beacon = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.45, 10, 10)), beaconMat);
    beacon.position.y = spec.height + 6.4;
    group.add(beacon);

    return { group, beaconMat };
  }

  // --- HERO LANDMARK 2: MIRAMAR DESERT OIL REFINERY DERRICK ---
  if (spec.kind === 'oil_derrick') {
    const darkSteel = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b3835, roughness: 0.46, metalness: 0.72 }));
    const rustSteel = trackMat(new THREE.MeshStandardMaterial({ color: 0x8a522e, roughness: 0.62, metalness: 0.55 }));
    const concreteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x998772, roughness: 0.92 }));

    // Heavy refinery concrete pad
    const pad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.6, 1.4, 8.6)), concreteMat);
    pad.position.y = -0.35;
    pad.receiveShadow = recv;
    group.add(pad);

    const legOff = 2.6;
    for (const [ox, oz] of [
      [-legOff, -legOff],
      [legOff, -legOff],
      [-legOff, legOff],
      [legOff, legOff],
    ]) {
      const leg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.14, 0.28, spec.height, 6)), darkSteel);
      leg.position.set(ox * 0.55, spec.height * 0.5, oz * 0.55);
      leg.rotation.z = ox > 0 ? 0.08 : -0.08;
      leg.rotation.x = oz > 0 ? -0.08 : 0.08;
      leg.castShadow = cast;
      group.add(leg);
    }

    // Central drill pipe column
    const drillPipe = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.34, spec.height * 0.95, 8)), rustSteel);
    drillPipe.position.y = spec.height * 0.48;
    group.add(drillPipe);

    // Derrick work decks & crown block
    [6, 13, 20, 27].forEach((h, i) => {
      const w = 5.0 - i * 0.95;
      const deck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.35, w)), i % 2 === 0 ? darkSteel : rustSteel);
      deck.position.y = h;
      deck.castShadow = cast;
      group.add(deck);
    });

    const crownBlock = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.4, 1.6, 2.4)), rustSteel);
    crownBlock.position.y = spec.height + 0.6;
    group.add(crownBlock);

    // Adjacent cylindrical crude oil silo tank
    const silo = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.1, 2.1, 4.8, 14)), rustSteel);
    silo.position.set(-5.6, 2.2, 1.2);
    silo.castShadow = cast;
    silo.receiveShadow = recv;
    group.add(silo);

    // Refinery flare stack & glowing orange flame beacon
    const flarePipe = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.16, 6.2, 8)), darkSteel);
    flarePipe.position.set(0, spec.height + 3.4, 0);
    group.add(flarePipe);

    const beaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff8a2b }));
    const flame = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.65, 1.8, 8)), beaconMat);
    flame.position.set(0, spec.height + 7.1, 0);
    group.add(flame);

    return { group, beaconMat };
  }

  // --- HERO LANDMARK 3: VIKENDI COSMODROME LAUNCH GANTRY ---
  if (spec.kind === 'cosmodrome_tower') {
    const navalSteel = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b4f61, roughness: 0.44, metalness: 0.68 }));
    const frostWhite = trackMat(new THREE.MeshStandardMaterial({ color: 0xdfe8ef, roughness: 0.52, metalness: 0.35 }));
    const hazardOrange = trackMat(new THREE.MeshStandardMaterial({ color: 0xc9552c, roughness: 0.5, metalness: 0.42 }));
    const concreteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x89949c, roughness: 0.9 }));

    // Launch concrete blast deck
    const deckPad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.2, 1.5, 9.2)), concreteMat);
    deckPad.position.y = -0.35;
    deckPad.receiveShadow = recv;
    group.add(deckPad);

    const legOff = 2.6;
    for (const [ox, oz] of [
      [-legOff, -legOff],
      [legOff, -legOff],
      [-legOff, legOff],
      [legOff, legOff],
    ]) {
      const leg = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.45, spec.height, 0.45)), navalSteel);
      leg.position.set(ox, spec.height * 0.5, oz);
      leg.castShadow = cast;
      group.add(leg);
    }

    // Central rocket service shaft
    const core = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.1, 1.35, spec.height * 0.92, 12)), frostWhite);
    core.position.y = spec.height * 0.46;
    core.castShadow = cast;
    group.add(core);

    // 4 gantry service decks + cantilevered umbilical arms
    [8, 16, 24, 32].forEach((h, i) => {
      const plat = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(6.0, 0.42, 6.0)),
        i === 3 ? hazardOrange : navalSteel,
      );
      plat.position.y = h;
      plat.castShadow = cast;
      group.add(plat);

      if (i > 0) {
        const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.8, 0.55, 0.85)), frostWhite);
        arm.position.set(4.6, h + 0.35, 0);
        arm.castShadow = cast;
        group.add(arm);
      }
    });

    // Upper gantry lightning mast & beacon
    const mast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.08, 0.16, 7.0, 8)), frostWhite);
    mast.position.y = spec.height + 3.2;
    group.add(mast);

    const beaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f }));
    const beacon = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.48, 10, 10)), beaconMat);
    beacon.position.y = spec.height + 6.9;
    group.add(beacon);

    return { group, beaconMat };
  }

  // --- REALISTIC HOUSES & INDUSTRIAL WAREHOUSES ---
  if (spec.kind === 'house' || spec.kind === 'warehouse') {
    const isWarehouse = spec.kind === 'warehouse';
    const wallMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: spec.color,
        map: isWarehouse ? textures.corrugatedAlbedo : textures.masonryAlbedo,
        bumpMap: isWarehouse ? textures.corrugatedBump : textures.plasterBump,
        bumpScale: isWarehouse ? 0.16 : 0.22,
        roughness: isWarehouse ? 0.52 : 0.86,
        metalness: isWarehouse ? 0.44 : 0.04,
      }),
    );
    const roofMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: spec.roofColor,
        map: mapId === 'vikendi' ? textures.groundSnow : textures.corrugatedAlbedo,
        bumpMap: textures.corrugatedBump,
        bumpScale: 0.18,
        roughness: mapId === 'vikendi' ? 0.78 : 0.54,
        metalness: mapId === 'vikendi' ? 0.08 : 0.45,
      }),
    );
    const foundationMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5c5b55, roughness: 0.94 }));
    const trimMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2b2f2d, roughness: 0.48, metalness: 0.35 }));
    const sillMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x9e9b90, roughness: 0.88 }));
    const glassMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1d2d38, roughness: 0.12, metalness: 0.84 }));

    const hw = spec.width / 2;
    const hd = spec.depth / 2;
    const h = spec.height;
    const wallT = 0.42;
    const doorW = isWarehouse ? 3.8 : 2.2;
    const doorH = isWarehouse ? 3.8 : 2.55;

    // Grounded concrete foundation slab (extends 1.3m below terrain so sloped hills never float)
    const slab = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(spec.width + 0.45, 1.45, spec.depth + 0.45)),
      foundationMat,
    );
    slab.position.y = -0.58;
    slab.receiveShadow = recv;
    group.add(slab);

    const addWindowOnX = (zPos: number, xOff: number) => {
      const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.76, 1.36, wallT + 0.08)), trimMat);
      frame.position.set(xOff, h * 0.56, zPos);
      const pane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.52, 1.12, wallT + 0.12)), glassMat);
      pane.position.set(xOff, h * 0.56, zPos);
      const mullion = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 1.14, wallT + 0.15)), trimMat);
      mullion.position.set(xOff, h * 0.56, zPos);
      const sill = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.94, 0.14, wallT + 0.24)), sillMat);
      sill.position.set(xOff, h * 0.56 - 0.72, zPos);
      group.add(frame, pane, mullion, sill);
    };

    const addWindowOnZ = (xPos: number, zOff: number) => {
      const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT + 0.08, 1.36, 1.76)), trimMat);
      frame.position.set(xPos, h * 0.56, zOff);
      const pane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT + 0.12, 1.12, 1.52)), glassMat);
      pane.position.set(xPos, h * 0.56, zOff);
      const mullion = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT + 0.15, 1.14, 0.08)), trimMat);
      mullion.position.set(xPos, h * 0.56, zOff);
      const sill = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT + 0.24, 0.14, 1.94)), sillMat);
      sill.position.set(xPos, h * 0.56 - 0.72, zOff);
      group.add(frame, pane, mullion, sill);
    };

    const buildWallX = (zPos: number, hasDoor: boolean) => {
      if (!hasDoor) {
        const w = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width, h, wallT)), wallMat);
        w.position.set(0, h / 2, zPos);
        w.castShadow = cast;
        w.receiveShadow = recv;
        group.add(w);
        if (spec.width >= 9) {
          addWindowOnX(zPos, -spec.width * 0.24);
          addWindowOnX(zPos, spec.width * 0.24);
        } else {
          addWindowOnX(zPos, 0);
        }
      } else {
        const segW = (spec.width - doorW) / 2;
        const left = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(segW, h, wallT)), wallMat);
        left.position.set(-hw + segW / 2, h / 2, zPos);
        left.castShadow = cast;
        left.receiveShadow = recv;
        const right = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(segW, h, wallT)), wallMat);
        right.position.set(hw - segW / 2, h / 2, zPos);
        right.castShadow = cast;
        right.receiveShadow = recv;
        const lintelH = Math.max(0.4, h - doorH);
        const lintel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(doorW, lintelH, wallT)), wallMat);
        lintel.position.set(0, doorH + lintelH / 2, zPos);
        const jambTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(doorW + 0.28, 0.2, wallT + 0.16)), trimMat);
        jambTop.position.set(0, doorH, zPos);
        group.add(left, right, lintel, jambTop);
      }
    };

    const buildWallZ = (xPos: number, hasDoor: boolean) => {
      if (!hasDoor) {
        const w = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT, h, spec.depth)), wallMat);
        w.position.set(xPos, h / 2, 0);
        w.castShadow = cast;
        w.receiveShadow = recv;
        group.add(w);
        addWindowOnZ(xPos, 0);
      } else {
        const segD = (spec.depth - doorW) / 2;
        const nWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT, h, segD)), wallMat);
        nWall.position.set(xPos, h / 2, -hd + segD / 2);
        nWall.castShadow = cast;
        nWall.receiveShadow = recv;
        const sWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT, h, segD)), wallMat);
        sWall.position.set(xPos, h / 2, hd - segD / 2);
        sWall.castShadow = cast;
        sWall.receiveShadow = recv;
        const lintelH = Math.max(0.4, h - doorH);
        const lintel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT, lintelH, doorW)), wallMat);
        lintel.position.set(xPos, doorH + lintelH / 2, 0);
        const jambTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wallT + 0.16, 0.2, doorW + 0.28)), trimMat);
        jambTop.position.set(xPos, doorH, 0);
        group.add(nWall, sWall, lintel, jambTop);
      }
    };

    buildWallX(-hd, spec.doorSide === 'north');
    buildWallX(hd, spec.doorSide === 'south');
    buildWallZ(-hw, spec.doorSide === 'west');
    buildWallZ(hw, spec.doorSide === 'east');

    // Corner masonry pilasters for structural depth
    for (const [cx, cz] of [
      [-hw, -hd],
      [hw, -hd],
      [-hw, hd],
      [hw, hd],
    ]) {
      const pilaster = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.5, h, 0.5)), foundationMat);
      pilaster.position.set(cx, h / 2, cz);
      group.add(pilaster);
    }

    // Pitched Roof with overhanging fascia & chimney (on houses)
    const roofPitch = mapId === 'miramar' && !isWarehouse ? 0.14 : 0.28;
    const slopeLen = (spec.depth / 2 + 0.78) / Math.cos(roofPitch);
    const roofLeft = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width + 1.0, 0.26, slopeLen)), roofMat);
    roofLeft.position.set(0, h + Math.tan(roofPitch) * (spec.depth / 4) + 0.1, -spec.depth / 4 - 0.1);
    roofLeft.rotation.x = -roofPitch;
    roofLeft.castShadow = cast;

    const roofRight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width + 1.0, 0.26, slopeLen)), roofMat);
    roofRight.position.set(0, h + Math.tan(roofPitch) * (spec.depth / 4) + 0.1, spec.depth / 4 + 0.1);
    roofRight.rotation.x = roofPitch;
    roofRight.castShadow = cast;

    const ridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width + 1.1, 0.3, 0.38)), trimMat);
    ridge.position.set(0, h + Math.tan(roofPitch) * (spec.depth / 2) + 0.24, 0);
    group.add(roofLeft, roofRight, ridge);

    if (!isWarehouse) {
      const chimney = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.75, 1.9, 0.75)), foundationMat);
      chimney.position.set(hw * 0.45, h + 1.25, -hd * 0.25);
      chimney.castShadow = cast;
      group.add(chimney);
    }

    return { group };
  }

  // --- CARGO CONTAINERS ---
  if (spec.kind === 'container') {
    const steelMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: spec.color,
        map: textures.corrugatedAlbedo,
        bumpMap: textures.corrugatedBump,
        bumpScale: 0.22,
        roughness: 0.46,
        metalness: 0.56,
      }),
    );
    const trimMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x24282a, roughness: 0.38, metalness: 0.72 }));

    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width, spec.height, spec.depth)), steelMat);
    body.position.y = spec.height / 2 - 0.15;
    body.castShadow = cast;
    body.receiveShadow = recv;
    group.add(body);

    const topRail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width + 0.12, 0.18, spec.depth + 0.12)), trimMat);
    topRail.position.y = spec.height - 0.15;
    const botRail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width + 0.12, 0.36, spec.depth + 0.12)), trimMat);
    botRail.position.y = -0.15;
    group.add(topRail, botRail);

    if (mapId === 'vikendi') {
      const snowTop = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(spec.width - 0.1, 0.16, spec.depth - 0.1)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xebf2f7, roughness: 0.84 })),
      );
      snowTop.position.y = spec.height - 0.02;
      group.add(snowTop);
    }

    return { group };
  }

  // --- WATCHTOWERS ---
  if (spec.kind === 'watchtower') {
    const woodMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: spec.color,
        map: textures.crateAlbedo,
        roughness: 0.85,
        metalness: 0.06,
      }),
    );
    const roofMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: spec.roofColor,
        map: mapId === 'vikendi' ? textures.groundSnow : textures.corrugatedAlbedo,
        roughness: 0.54,
        metalness: mapId === 'vikendi' ? 0.08 : 0.46,
      }),
    );

    const off = 1.45;
    for (const [px, pz] of [
      [-off, -off],
      [off, -off],
      [-off, off],
      [off, off],
    ]) {
      const post = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, spec.height + 0.8, 0.28)), woodMat);
      post.position.set(px, spec.height / 2 - 0.2, pz);
      post.castShadow = cast;
      group.add(post);
    }

    const deck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width, 0.3, spec.depth)), woodMat);
    deck.position.y = spec.height - 2.6;
    deck.castShadow = cast;
    group.add(deck);

    const railH = 1.05;
    const rN = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width, railH, 0.16)), woodMat);
    rN.position.set(0, spec.height - 2.0, -spec.depth / 2 + 0.1);
    const rS = rN.clone();
    rS.position.z = spec.depth / 2 - 0.1;
    const rW = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, railH, spec.depth)), woodMat);
    rW.position.set(-spec.width / 2 + 0.1, spec.height - 2.0, 0);
    const rE = rW.clone();
    rE.position.x = spec.width / 2 - 0.1;
    group.add(rN, rS, rW, rE);

    const canopy = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.width + 0.85, 0.24, spec.depth + 0.85)), roofMat);
    canopy.position.y = spec.height + 0.1;
    canopy.rotation.x = 0.08;
    canopy.castShadow = cast;
    group.add(canopy);

    return { group };
  }

  // --- SANDBAG BARRICADES ---
  if (spec.kind === 'sandbag') {
    const bagMat = trackMat(new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.94, metalness: 0.02 }));
    const bagGeo = trackGeo(new THREE.BoxGeometry(0.92, 0.42, 0.72));
    const rows = 3;
    const cols = 5;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const bag = new THREE.Mesh(bagGeo, bagMat);
        const stagger = r % 2 === 0 ? 0 : 0.22;
        bag.position.set(
          (c - (cols - 1) / 2) * 0.92 + stagger * (c < cols - 1 ? 1 : -0.5),
          0.16 + r * 0.38,
          r % 2 === 0 ? 0.04 : -0.04,
        );
        bag.castShadow = cast;
        bag.receiveShadow = recv;
        group.add(bag);
      }
    }
    return { group };
  }

  // --- SUPPLY CRATE CLUSTER ---
  const crateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.crateAlbedo,
      roughness: 0.82,
      metalness: 0.08,
    }),
  );
  const c1 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 1.35, 1.5)), crateMat);
  c1.position.set(-0.65, 0.58, -0.4);
  c1.castShadow = cast;
  c1.receiveShadow = recv;

  const c2 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.3, 1.15, 1.3)), crateMat);
  c2.position.set(0.8, 0.48, 0.45);
  c2.rotation.y = 0.18;
  c2.castShadow = cast;
  c2.receiveShadow = recv;

  const c3 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.05, 0.95, 1.05)), crateMat);
  c3.position.set(-0.35, 1.68, -0.25);
  c3.rotation.y = -0.24;
  c3.castShadow = cast;
  group.add(c1, c2, c3);

  return { group };
}
