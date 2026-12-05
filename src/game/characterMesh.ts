import * as THREE from 'three';
import type { WeaponId } from '../shared/types';
import { WEAPONS } from '../shared/weapons';

export interface SoldierRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  pelvisGroup: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  weaponAnchor: THREE.Group;
  gunGroup: THREE.Group;
  muzzleFlash: THREE.Mesh;
  helmetMesh: THREE.Mesh;
  visorMesh: THREE.Mesh;
  vestMesh: THREE.Mesh;
  weaponBodyMat: THREE.MeshStandardMaterial;
  scopeMesh: THREE.Mesh;
  flashMaterials: THREE.MeshStandardMaterial[];
  hitFlashTimer: number;
  muzzleFlashTimer: number;
  recoilKick: number;
  gaitPhase: number;
  breathPhase: number;
  updateVisuals(params: {
    dt: number;
    speed: number;
    crouching: boolean;
    sprinting?: boolean;
    ads?: boolean;
    pitch: number;
    weaponId: WeaponId;
    helmetLevel: 0 | 1 | 2 | 3;
    vestLevel: 0 | 1 | 2 | 3;
    alive: boolean;
    koTimer: number;
  }): void;
  triggerHitFlash(): void;
  triggerMuzzleFlash(): void;
  getMuzzleWorldPosition(target: THREE.Vector3): THREE.Vector3;
}

const HELMET_COLORS: Record<0 | 1 | 2 | 3, number> = {
  0: 0x3b352d,
  1: 0x525d44,
  2: 0x8f8064,
  3: 0x24292c,
};

const VEST_COLORS: Record<0 | 1 | 2 | 3, number> = {
  0: 0x4b5346,
  1: 0x585f49,
  2: 0x3e4447,
  3: 0x22272a,
};

/**
 * High-realism 18+ part articulated tactical operator rig:
 * - Anatomically proportioned 1.80m silhouette (tapered thighs, bending knees, calves, combat boots)
 * - Tactical combat uniform with ripstop camo fabric texture
 * - Sculpted plate carrier with MOLLE mag pouches, shoulder straps, hydration pack, radio antenna
 * - Articulated upper/lower arms with gloved hands holding a contoured multi-part rifle
 * - Contoured cranium, neck scarf, tactical comms headset, ballistic helmet with NVG shroud & visor
 * - Realistic combat stance, knee-bend crouch, sprint lean, idle breathing, and rifle recoil kick
 */
function createTeammateBadgeSprite(name: string, colorHex: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Subtle dark backing pill for readability over bright sky or snow
    ctx.fillStyle = 'rgba(11, 16, 14, 0.82)';
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(24, 6, 208, 36, 5);
    ctx.fill();
    ctx.stroke();

    // Callsign text
    ctx.font = 'bold 20px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f5f6f0';
    ctx.fillText(name.slice(0, 14), 128, 25);

    // Downward tactical chevron pointing at teammate helmet
    ctx.fillStyle = colorHex;
    ctx.beginPath();
    ctx.moveTo(118, 48);
    ctx.lineTo(138, 48);
    ctx.lineTo(128, 64);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.55, 0.44, 1);
  sprite.position.set(0, 2.26, 0);
  sprite.renderOrder = 25;
  return sprite;
}

export function createSoldierRig(
  isLocal: boolean,
  isBot: boolean,
  contactShadowTex: THREE.CanvasTexture,
  camoFabricTex?: THREE.CanvasTexture,
  teammateBadge?: { name: string; colorHex: string } | null,
): SoldierRig {
  const root = new THREE.Group();

  // Soft grounded radial contact shadow disc
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  const shadowDisc = new THREE.Mesh(new THREE.CircleGeometry(0.66, 20), shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.025;
  root.add(shadowDisc);

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Authentic military uniform tints (teammates wear cohesive alpine-olive/slate tactical tone)
  const uniformColor = isLocal || teammateBadge ? 0x677256 : isBot ? 0x695e4f : 0x4f6375;
  const pantsColor = isLocal || teammateBadge ? 0x4b5241 : isBot ? 0x47433c : 0x374452;

  if (teammateBadge) {
    const badgeSprite = createTeammateBadgeSprite(teammateBadge.name, teammateBadge.colorHex);
    root.add(badgeSprite);
  }

  const uniformMat = new THREE.MeshStandardMaterial({
    color: uniformColor,
    map: camoFabricTex ?? null,
    roughness: 0.86,
    metalness: 0.04,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: pantsColor,
    map: camoFabricTex ?? null,
    roughness: 0.9,
    metalness: 0.03,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x24221e,
    roughness: 0.58,
    metalness: 0.14,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: 0x2b2926,
    roughness: 0.72,
    metalness: 0.08,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xc99c7c,
    roughness: 0.68,
    metalness: 0.02,
  });
  const scarfMat = new THREE.MeshStandardMaterial({
    color: 0x7a715c,
    roughness: 0.92,
    metalness: 0.02,
  });
  const vestMat = new THREE.MeshStandardMaterial({
    color: VEST_COLORS[1],
    roughness: 0.64,
    metalness: 0.18,
  });
  const pouchMat = new THREE.MeshStandardMaterial({
    color: 0x3b4034,
    roughness: 0.82,
    metalness: 0.08,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    color: HELMET_COLORS[1],
    roughness: 0.38,
    metalness: 0.34,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x151b21,
    roughness: 0.12,
    metalness: 0.88,
  });
  const packMat = new THREE.MeshStandardMaterial({
    color: 0x4b483a,
    map: camoFabricTex ?? null,
    roughness: 0.84,
    metalness: 0.05,
  });
  const weaponBodyMat = new THREE.MeshStandardMaterial({
    color: 0x323638,
    roughness: 0.32,
    metalness: 0.75,
  });
  const weaponAccentMat = new THREE.MeshStandardMaterial({
    color: 0x191b1d,
    roughness: 0.24,
    metalness: 0.88,
  });

  const flashMaterials = [uniformMat, vestMat, helmetMat, pantsMat];

  // Pelvis / Hips Assembly
  const pelvisGroup = new THREE.Group();
  pelvisGroup.position.y = 0.88;
  bodyPivot.add(pelvisGroup);

  const pelvisMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.155, 0.12, 6, 12),
    pantsMat,
  );
  pelvisMesh.rotation.z = Math.PI / 2;
  pelvisMesh.scale.set(1, 0.9, 0.78);
  pelvisMesh.castShadow = true;
  pelvisGroup.add(pelvisMesh);

  // Tactical Utility Belt + Drop-Leg Holster / Side Pouches
  const beltMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.21, 0.075, 14), leatherMat);
  beltMesh.scale.set(1.06, 1, 0.74);
  beltMesh.position.y = 0.06;
  pelvisGroup.add(beltMesh);

  const sidePouchL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.11, 0.09), pouchMat);
  sidePouchL.position.set(-0.22, 0.02, 0.02);
  const sidePouchR = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.13, 0.085), leatherMat);
  sidePouchR.position.set(0.22, -0.04, -0.01);
  pelvisGroup.add(sidePouchL, sidePouchR);

  // 2-Segment Articulated Leg Builder (Thigh -> Seamless Trouser Knee Joint -> Calf -> Laced Boot)
  const buildArticulatedLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.13, -0.02, 0);

    // Fuller combat-trouser upper thigh overlapping cleanly into knee joint
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.096, 0.27, 6, 10), pantsMat);
    thigh.position.y = -0.21;
    thigh.castShadow = true;
    hip.add(thigh);

    // Knee joint pivot with seamless fabric sphere
    const knee = new THREE.Group();
    knee.position.y = -0.41;
    hip.add(knee);

    const kneeFabric = new THREE.Mesh(new THREE.SphereGeometry(0.084, 10, 8), pantsMat);
    knee.add(kneeFabric);

    // Molded tactical knee pad on front of knee
    const kneePad = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 8), leatherMat);
    kneePad.scale.set(0.95, 1.15, 0.55);
    kneePad.position.set(0, 0.01, -0.068);
    knee.add(kneePad);

    // Tapered combat-trouser calf overlapping cleanly from knee into boot cuff
    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.078, 0.25, 6, 10), pantsMat);
    calf.position.y = -0.175;
    calf.castShadow = true;
    knee.add(calf);

    // Laced combat boot (ankle cuff + sculpted sole + rounded toe)
    const bootCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.074, 0.13, 10), leatherMat);
    bootCuff.position.set(0, -0.34, 0.005);
    bootCuff.castShadow = true;

    const bootFoot = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.088, 0.24), leatherMat);
    bootFoot.position.set(0, -0.405, -0.045);
    bootFoot.castShadow = true;

    const bootToe = new THREE.Mesh(new THREE.SphereGeometry(0.058, 8, 6), leatherMat);
    bootToe.scale.set(1.0, 0.72, 1.1);
    bootToe.position.set(0, -0.41, -0.155);

    knee.add(bootCuff, bootFoot, bootToe);
    return { hip, knee };
  };

  const leftLeg = buildArticulatedLeg(-1);
  const rightLeg = buildArticulatedLeg(1);
  pelvisGroup.add(leftLeg.hip, rightLeg.hip);

  // Upper Body / Sculpted Athletic Torso
  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.08;
  pelvisGroup.add(torsoGroup);

  // Tapered athletic torso core
  const torsoCore = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.175, 0.48, 12), uniformMat);
  torsoCore.scale.set(1.08, 1, 0.68);
  torsoCore.position.y = 0.24;
  torsoCore.castShadow = true;
  torsoGroup.add(torsoCore);

  // Deltoid shoulder spheres (blended naturally into upper torso)
  const lDeltoid = new THREE.Mesh(new THREE.SphereGeometry(0.086, 10, 8), uniformMat);
  lDeltoid.position.set(-0.22, 0.425, -0.01);
  const rDeltoid = new THREE.Mesh(new THREE.SphereGeometry(0.086, 10, 8), uniformMat);
  rDeltoid.position.set(0.22, 0.425, -0.01);
  torsoGroup.add(lDeltoid, rDeltoid);

  // Tactical Plate Carrier Ballistic Vest + Shoulder Straps + MOLLE Mag Pouches
  const vestMesh = new THREE.Mesh(new THREE.BoxGeometry(0.37, 0.36, 0.25), vestMat);
  vestMesh.position.y = 0.27;
  vestMesh.castShadow = true;
  torsoGroup.add(vestMesh);

  // Shoulder plate straps
  [-0.125, 0.125].forEach((sx) => {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.1, 0.23), vestMat);
    strap.position.set(sx, 0.46, 0);
    torsoGroup.add(strap);
  });

  // 3 Front MOLLE Magazine Pouches
  [-0.1, 0, 0.1].forEach((mx) => {
    const magPouch = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.13, 0.055), pouchMat);
    magPouch.position.set(mx, 0.19, -0.145);
    torsoGroup.add(magPouch);
  });

  // Tactical Assault Backpack (contoured main pack + top roll + hydration pouch + curved whip antenna)
  const packMain = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.36, 0.14), packMat);
  packMain.position.set(0, 0.27, 0.185);
  packMain.castShadow = true;
  const packPocket = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.19, 0.07), pouchMat);
  packPocket.position.set(0, 0.21, 0.27);
  const packRoll = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.27, 10), scarfMat);
  packRoll.rotation.z = Math.PI / 2;
  packRoll.position.set(0, 0.46, 0.18);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.009, 0.44, 6), weaponAccentMat);
  antenna.position.set(0.11, 0.62, 0.19);
  antenna.rotation.x = 0.14;
  antenna.rotation.z = -0.08;
  torsoGroup.add(packMain, packPocket, packRoll, antenna);

  // Neck + Tactical Shemagh Scarf + Sculpted Human Head & Helmet
  const headGroup = new THREE.Group();
  headGroup.position.y = 0.51;
  torsoGroup.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.086, 0.11, 10), scarfMat);
  neck.position.y = 0.035;
  const shemagh = new THREE.Mesh(new THREE.TorusGeometry(0.094, 0.042, 8, 14), scarfMat);
  shemagh.rotation.x = Math.PI / 2;
  shemagh.position.y = 0.005;
  headGroup.add(neck, shemagh);

  // Realistic oval human cranium + tactical balaclava neck/occiput wrap
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.118, 14, 12), skinMat);
  skull.scale.set(0.88, 1.08, 0.96);
  skull.position.y = 0.155;
  skull.castShadow = true;
  const balaclavaBack = new THREE.Mesh(
    new THREE.SphereGeometry(0.119, 12, 10, -Math.PI * 0.15, Math.PI * 1.3, 0.2, Math.PI * 0.72),
    scarfMat,
  );
  balaclavaBack.scale.set(0.89, 1.04, 0.97);
  balaclavaBack.position.y = 0.152;
  headGroup.add(skull, balaclavaBack);

  // Tactical Comms Headset Ear Cups (Peltor-style)
  [-0.105, 0.105].forEach((ex) => {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.04, 0.032, 10), leatherMat);
    cup.rotation.z = Math.PI / 2;
    cup.position.set(ex, 0.15, 0.005);
    headGroup.add(cup);
  });

  // Contoured Ballistic MICH / Spetsnaz Tactical Helmet + NVG Mount
  const helmetMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6),
    helmetMat,
  );
  helmetMesh.scale.set(0.95, 1.0, 1.05);
  helmetMesh.position.set(0, 0.175, 0.008);
  helmetMesh.castShadow = true;
  headGroup.add(helmetMesh);

  const nvgMount = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.03), weaponAccentMat);
  nvgMount.position.set(0, 0.23, -0.135);
  helmetMesh.add(nvgMount);

  // Tactical Ballistic Goggles / Lv.3 Armored Visor
  const visorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.068, 0.08), visorMat);
  visorMesh.position.set(0, 0.175, -0.095);
  headGroup.add(visorMesh);

  // Articulated Arms & Contoured Rifle Anchor
  const weaponAnchor = new THREE.Group();
  weaponAnchor.position.set(0, 0.39, -0.02);
  torsoGroup.add(weaponAnchor);

  // Right firing arm (upper arm + elbow + forearm + gloved trigger hand)
  const rUpperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.2, 6, 8), uniformMat);
  rUpperArm.position.set(0.24, -0.08, -0.06);
  rUpperArm.rotation.x = Math.PI * 0.35;
  rUpperArm.rotation.z = -0.18;
  const rForeArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.2, 6, 8), uniformMat);
  rForeArm.position.set(0.2, -0.07, -0.24);
  rForeArm.rotation.x = Math.PI * 0.48;
  rForeArm.rotation.z = 0.14;
  const rHand = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 8), gloveMat);
  rHand.position.set(0.18, -0.05, -0.35);

  // Left support arm reaching across to rifle handguard
  const lUpperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.2, 6, 8), uniformMat);
  lUpperArm.position.set(-0.22, -0.09, -0.12);
  lUpperArm.rotation.x = Math.PI * 0.38;
  lUpperArm.rotation.y = -0.45;
  const lForeArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.22, 6, 8), uniformMat);
  lForeArm.position.set(-0.04, -0.07, -0.34);
  lForeArm.rotation.x = Math.PI * 0.46;
  lForeArm.rotation.y = -0.68;
  const lHand = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 8), gloveMat);
  lHand.position.set(0.13, -0.04, -0.5);

  weaponAnchor.add(rUpperArm, rForeArm, rHand, lUpperArm, lForeArm, lHand);

  // Detailed 7-Part Tactical Rifle Assembly
  const gunGroup = new THREE.Group();
  gunGroup.position.set(0.17, -0.02, -0.38);
  weaponAnchor.add(gunGroup);

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.095, 0.38), weaponBodyMat);
  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.068, 0.3), weaponAccentMat);
  handguard.position.set(0, 0.01, -0.32);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.017, 0.34, 8), weaponAccentMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.015, -0.55);
  const muzzleBrake = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.018, 0.07, 8), weaponAccentMat);
  muzzleBrake.rotation.x = Math.PI / 2;
  muzzleBrake.position.set(0, 0.015, -0.73);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.095, 0.24), weaponBodyMat);
  stock.position.set(0, -0.015, 0.27);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.17, 0.075), weaponAccentMat);
  mag.position.set(0, -0.11, -0.06);
  mag.rotation.x = 0.22;

  const scopeMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.23, 10), weaponAccentMat);
  scopeMesh.rotation.x = Math.PI / 2;
  scopeMesh.position.set(0, 0.078, -0.01);

  gunGroup.add(receiver, handguard, barrel, muzzleBrake, stock, mag, scopeMesh);

  // Muzzle Flash Star
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffd27a,
    transparent: true,
    opacity: 0.94,
  });
  const muzzleFlash = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), flashMat);
  muzzleFlash.position.set(0, 0.015, -0.82);
  muzzleFlash.scale.set(0.85, 0.85, 2.3);
  muzzleFlash.visible = false;
  gunGroup.add(muzzleFlash);

  const rig: SoldierRig = {
    root,
    bodyPivot,
    pelvisGroup,
    torsoGroup,
    headGroup,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    weaponAnchor,
    gunGroup,
    muzzleFlash,
    helmetMesh,
    visorMesh,
    vestMesh,
    weaponBodyMat,
    scopeMesh,
    flashMaterials,
    hitFlashTimer: 0,
    muzzleFlashTimer: 0,
    recoilKick: 0,
    gaitPhase: 0,
    breathPhase: Math.random() * Math.PI * 2,

    triggerHitFlash() {
      this.hitFlashTimer = 0.085;
    },

    triggerMuzzleFlash() {
      this.muzzleFlashTimer = 0.055;
      this.recoilKick = 0.085;
      this.muzzleFlash.visible = true;
      this.muzzleFlash.rotation.z = Math.random() * Math.PI;
    },

    getMuzzleWorldPosition(target: THREE.Vector3) {
      this.muzzleFlash.getWorldPosition(target);
      return target;
    },

    updateVisuals({
      dt,
      speed,
      crouching,
      sprinting = false,
      pitch,
      weaponId,
      helmetLevel,
      vestLevel,
      alive,
      koTimer,
    }) {
      const spec = WEAPONS[weaponId];
      this.weaponBodyMat.color.setHex(spec.colorHex);
      this.scopeMesh.visible = spec.scopeType === 'acog4x' || spec.scopeType === 'scope8x';
      this.scopeMesh.scale.z = spec.scopeType === 'scope8x' ? 1.45 : 0.95;

      // Armor gear visibility & tint
      this.helmetMesh.visible = helmetLevel > 0;
      (this.helmetMesh.material as THREE.MeshStandardMaterial).color.setHex(HELMET_COLORS[helmetLevel]);
      this.visorMesh.visible = helmetLevel >= 2;
      this.vestMesh.visible = vestLevel > 0;
      (this.vestMesh.material as THREE.MeshStandardMaterial).color.setHex(VEST_COLORS[vestLevel]);
      this.vestMesh.scale.setScalar(vestLevel === 3 ? 1.07 : vestLevel === 2 ? 1.02 : 0.96);

      // Muzzle flash & physical gun kickback decay
      if (this.muzzleFlashTimer > 0) {
        this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
        if (this.muzzleFlashTimer <= 0) this.muzzleFlash.visible = false;
      }
      this.recoilKick *= Math.exp(-18 * dt);
      this.gunGroup.position.z = -0.38 + this.recoilKick;

      // Hit flash emissive pulse
      if (this.hitFlashTimer > 0) {
        this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
        const emissiveVal = this.hitFlashTimer > 0 ? 0.65 : 0;
        for (const m of this.flashMaterials) {
          m.emissive.setRGB(emissiveVal, emissiveVal * 0.25, emissiveVal * 0.2);
        }
      }

      const damp = 1 - Math.exp(-13 * dt);

      // KO topple transition
      if (!alive) {
        const targetRotX = -Math.PI * 0.48;
        this.bodyPivot.rotation.x += (targetRotX - this.bodyPivot.rotation.x) * damp;
        this.bodyPivot.position.y += (0.16 - this.bodyPivot.position.y) * damp;
        this.root.visible = koTimer > 0;
        return;
      }

      this.root.visible = true;
      this.breathPhase += dt * 2.1;
      this.bodyPivot.rotation.x += (0 - this.bodyPivot.rotation.x) * damp;
      this.bodyPivot.position.y += (0 - this.bodyPivot.position.y) * damp;

      // Realistic Pelvis Height + Articulated Knee-Bend Gait / Crouch Kinematics
      const targetPelvisY = crouching ? 0.62 : 0.88;
      let bobY = Math.sin(this.breathPhase) * 0.008;

      if (speed > 0.25) {
        this.gaitPhase += speed * dt * (sprinting ? 2.3 : 2.6);
        const strideAmp = Math.min(0.72, speed * 0.105) * (crouching ? 0.72 : 1);
        const lSwing = Math.sin(this.gaitPhase) * strideAmp;
        const rSwing = -lSwing;

        const baseHipFlex = crouching ? 0.58 : 0.05;
        const baseKneeBend = crouching ? -1.05 : -0.12;

        this.leftHip.rotation.x = baseHipFlex + lSwing;
        this.rightHip.rotation.x = baseHipFlex + rSwing;
        this.leftKnee.rotation.x = baseKneeBend - Math.max(0, -lSwing) * 0.85;
        this.rightKnee.rotation.x = baseKneeBend - Math.max(0, -rSwing) * 0.85;

        bobY = Math.abs(Math.sin(this.gaitPhase)) * (sprinting ? 0.055 : 0.032);
      } else {
        // Natural standing or kneeling combat stance
        const lHipT = crouching ? 0.68 : 0.08;
        const rHipT = crouching ? 0.42 : -0.06;
        const lKneeT = crouching ? -1.25 : -0.14;
        const rKneeT = crouching ? -0.95 : -0.08;
        this.leftHip.rotation.x += (lHipT - this.leftHip.rotation.x) * damp;
        this.rightHip.rotation.x += (rHipT - this.rightHip.rotation.x) * damp;
        this.leftKnee.rotation.x += (lKneeT - this.leftKnee.rotation.x) * damp;
        this.rightKnee.rotation.x += (rKneeT - this.rightKnee.rotation.x) * damp;
      }

      this.pelvisGroup.position.y += (targetPelvisY + bobY - this.pelvisGroup.position.y) * damp;

      // Slight athletic forward combat lean & angled upper torso stance
      const targetLeanX = sprinting ? -0.2 : crouching ? -0.16 : -0.05;
      const targetTwistY = sprinting ? 0.05 : 0.14; // Realistic angled shoulder stance!
      this.torsoGroup.rotation.x += (targetLeanX - this.torsoGroup.rotation.x) * damp;
      this.torsoGroup.rotation.y += (targetTwistY - this.torsoGroup.rotation.y) * damp;
      this.headGroup.rotation.y += (-targetTwistY * 0.85 - this.headGroup.rotation.y) * damp;

      // Aim pitch on arms & rifle
      this.weaponAnchor.rotation.x = THREE.MathUtils.clamp(pitch + this.recoilKick * 2.2, -0.95, 0.95);
    },
  };

  return rig;
}
