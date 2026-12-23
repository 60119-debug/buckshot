import * as THREE from 'three';

function makeArticulatedHand(
  side: -1 | 1,
  matSkin: THREE.Material,
  matJoint: THREE.Material,
  skeletal: boolean
): THREE.Group {
  const hand = new THREE.Group();
  const palmW = skeletal ? 0.125 : 0.14;
  const palmL = skeletal ? 0.145 : 0.15;
  const palmH = skeletal ? 0.036 : 0.048;

  // Sculpted palm / metacarpal bridge
  const palm = new THREE.Mesh(new THREE.BoxGeometry(palmW, palmH, palmL), matSkin);
  palm.position.set(0, 0, 0.055);
  palm.castShadow = true;
  hand.add(palm);

  // Knuckle ridge across front of palm
  const knuckleRadius = skeletal ? 0.013 : 0.017;
  const fingerLengths = [0.088, 0.1, 0.092, 0.072];
  const fingerXs = [-0.046, -0.016, 0.016, 0.046];

  for (let i = 0; i < 4; i++) {
    const fx = fingerXs[i];
    const fl = fingerLengths[i];
    const knuckle = new THREE.Mesh(new THREE.SphereGeometry(knuckleRadius, 7, 6), matJoint);
    knuckle.position.set(fx, -0.002, 0.128);
    hand.add(knuckle);

    // Proximal phalanx
    const rTop = skeletal ? 0.01 : 0.014;
    const rBot = skeletal ? 0.012 : 0.0155;
    const seg1 = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, fl * 0.56, 7), matSkin);
    seg1.rotation.x = Math.PI / 2 - 0.36;
    seg1.position.set(fx, -0.01, 0.128 + fl * 0.25);
    seg1.castShadow = true;
    hand.add(seg1);

    // Mid joint
    const midJoint = new THREE.Mesh(new THREE.SphereGeometry(knuckleRadius * 0.78, 6, 5), matJoint);
    midJoint.position.set(fx, -0.022, 0.128 + fl * 0.51);
    hand.add(midJoint);

    // Distal phalanx curling downward onto table/gun
    const seg2 = new THREE.Mesh(new THREE.CylinderGeometry(rTop * 0.78, rTop, fl * 0.5, 7), matSkin);
    seg2.rotation.x = Math.PI / 2 + 0.34;
    seg2.position.set(fx, -0.044, 0.128 + fl * 0.73);
    seg2.castShadow = true;
    hand.add(seg2);

    if (skeletal) {
      // Sharp bony fingertip claw
      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.028, 6), matJoint);
      claw.rotation.x = Math.PI / 2 + 0.58;
      claw.position.set(fx, -0.062, 0.128 + fl * 0.94);
      hand.add(claw);
    }
  }

  // Opposable thumb on inner side
  const thumbBase = new THREE.Group();
  thumbBase.position.set(-side * (palmW * 0.52), -0.004, 0.058);
  thumbBase.rotation.y = -side * 0.72;
  const thumbSeg1 = new THREE.Mesh(
    new THREE.CylinderGeometry(skeletal ? 0.011 : 0.015, skeletal ? 0.013 : 0.017, 0.058, 7),
    matSkin
  );
  thumbSeg1.rotation.x = Math.PI / 2 - 0.22;
  thumbSeg1.position.set(0, -0.006, 0.026);
  const thumbSeg2 = new THREE.Mesh(
    new THREE.CylinderGeometry(skeletal ? 0.009 : 0.013, skeletal ? 0.011 : 0.015, 0.048, 7),
    matSkin
  );
  thumbSeg2.rotation.x = Math.PI / 2 + 0.24;
  thumbSeg2.position.set(0, -0.024, 0.068);
  thumbBase.add(thumbSeg1, thumbSeg2);
  hand.add(thumbBase);

  return hand;
}

function makeHandcuffBridge(matSteel: THREE.Material, matDarkSteel: THREE.Material, span: number): THREE.Group {
  const g = new THREE.Group();
  const buildRing = (x: number) => {
    const r = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.015, 10, 20), matSteel);
    r.rotation.x = Math.PI / 2;
    r.position.x = x;
    const lock = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.026, 0.032), matDarkSteel);
    lock.position.set(x > 0 ? x - 0.072 : x + 0.072, 0, 0);
    g.add(r, lock);
  };
  buildRing(-span / 2);
  buildRing(span / 2);

  const chainCount = 5;
  for (let i = 0; i < chainCount; i++) {
    const t = i / (chainCount - 1) - 0.5;
    const link = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0055, 6, 12), matSteel);
    link.position.set(t * (span - 0.14), -0.012 - Math.cos(t * Math.PI) * 0.015, 0);
    link.rotation.x = i % 2 === 0 ? Math.PI / 2 : 0.15;
    g.add(link);
  }
  return g;
}

/**
 * Fully sculpted 3D Dealer character: cranium, brow ridge, cheekbones, hollow 3D sockets,
 * articulated hinged jaw with individual 3D teeth, hunched tattered coat & collar,
 * upper/lower arms, and articulated 5-fingered skeletal hands.
 */
export class Dealer3D {
  public root = new THREE.Group();
  public head = new THREE.Group();
  public jaw = new THREE.Group();
  public eyeL: THREE.Mesh;
  public eyeR: THREE.Mesh;
  public eyeMat: THREE.MeshBasicMaterial;
  public handL: THREE.Group;
  public handR: THREE.Group;
  public armL: THREE.Group;
  public armR: THREE.Group;
  public cuffs: THREE.Group;
  private hitRecoil = 0;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(matSteel: THREE.Material, matDarkSteel: THREE.Material) {
    this.root.position.set(0, 0.32, -1.36);

    const matSkull = new THREE.MeshStandardMaterial({
      color: 0xd8d2c5,
      emissive: 0x161511,
      emissiveIntensity: 0.45,
      roughness: 0.62,
      metalness: 0.06,
    });
    const matSkullShadow = new THREE.MeshStandardMaterial({
      color: 0x8d877b,
      roughness: 0.78,
      metalness: 0.05,
    });
    const matCavity = new THREE.MeshBasicMaterial({ color: 0x050505 });
    const matTooth = new THREE.MeshStandardMaterial({
      color: 0xede5cf,
      emissive: 0x1a1812,
      emissiveIntensity: 0.35,
      roughness: 0.44,
      metalness: 0.04,
    });
    const matCoat = new THREE.MeshStandardMaterial({
      color: 0x1c1f21,
      roughness: 0.88,
      metalness: 0.08,
    });
    const matCoatRim = new THREE.MeshStandardMaterial({
      color: 0x353b3a,
      roughness: 0.76,
      metalness: 0.14,
    });
    this.disposables.push(matSkull, matSkullShadow, matCavity, matTooth, matCoat, matCoatRim);

    // ---- TORSO, SHOULDERS & HIGH TATTERED COLLAR ----
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.78, 1.48, 14), matCoat);
    torso.scale.set(1.24, 1, 0.66);
    torso.position.set(0, -0.5, -0.16);
    torso.castShadow = true;
    this.root.add(torso);

    // Hunched shoulder pads
    for (const s of [-1, 1] as const) {
      const sh = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), matCoat);
      sh.scale.set(1.18, 0.82, 0.85);
      sh.position.set(s * 0.58, 0.14, -0.14);
      sh.castShadow = true;
      this.root.add(sh);

      // Sharp upturned gothic coat lapel
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.08), matCoatRim);
      lapel.position.set(s * 0.24, 0.26, 0.04);
      lapel.rotation.set(-0.22, -s * 0.45, -s * 0.32);
      this.root.add(lapel);
    }

    // Exposed bony neck / spine vertebrae stalk
    for (let i = 0; i < 4; i++) {
      const vert = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.098, 0.072, 10), matSkullShadow);
      vert.position.set(0, 0.15 + i * 0.075, -0.02 + i * 0.014);
      this.root.add(vert);
    }

    // ---- SCULPTED 3D HEAD ----
    this.head.position.set(0, 0.5, 0.08);
    this.head.scale.setScalar(1.06);
    this.root.add(this.head);

    // Upper cranium dome
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 20), matSkull);
    cranium.scale.set(0.84, 1.05, 0.92);
    cranium.position.set(0, 0.08, -0.02);
    cranium.castShadow = true;
    this.head.add(cranium);

    // Recessed temples
    for (const s of [-1, 1] as const) {
      const temple = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), matSkullShadow);
      temple.position.set(s * 0.22, 0.12, 0.08);
      temple.scale.set(0.75, 1.15, 0.85);
      this.head.add(temple);
    }

    // Heavy overhanging brow ridge
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.085, 0.17), matSkull);
    brow.position.set(0, 0.16, 0.22);
    brow.rotation.x = 0.18;
    this.head.add(brow);

    // Protruding gaunt cheekbones (zygomatic arches)
    for (const s of [-1, 1] as const) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), matSkull);
      cheek.position.set(s * 0.175, -0.04, 0.21);
      cheek.scale.set(1.1, 0.62, 0.95);
      this.head.add(cheek);

      const arch = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.055, 0.22), matSkullShadow);
      arch.position.set(s * 0.24, -0.04, 0.08);
      this.head.add(arch);
    }

    // Deep hollow 3D eye sockets + pinpoint glowing eyes
    this.eyeMat = new THREE.MeshBasicMaterial({ color: 0xeee9d4 });
    this.disposables.push(this.eyeMat);
    const eyeGeo = new THREE.SphereGeometry(0.026, 10, 10);

    for (const s of [-1, 1] as const) {
      const socket = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 12), matCavity);
      socket.scale.set(0.95, 1.08, 0.65);
      socket.position.set(s * 0.115, 0.075, 0.235);
      this.head.add(socket);

      // Thick bone rim framing each socket
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.086, 0.022, 8, 18), matSkull);
      rim.position.set(s * 0.115, 0.075, 0.258);
      rim.scale.set(0.95, 1.08, 0.65);
      this.head.add(rim);
    }

    this.eyeL = new THREE.Mesh(eyeGeo, this.eyeMat);
    this.eyeL.position.set(-0.115, 0.075, 0.268);
    this.eyeR = new THREE.Mesh(eyeGeo, this.eyeMat);
    this.eyeR.position.set(0.115, 0.075, 0.268);
    this.head.add(this.eyeL, this.eyeR);

    // Sculpted nasal bridge & dark cavity
    const noseBridge = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.11, 0.09), matSkull);
    noseBridge.position.set(0, 0.03, 0.27);
    noseBridge.rotation.x = -0.22;
    this.head.add(noseBridge);
    const nostril = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.09, 6), matCavity);
    nostril.position.set(0, -0.04, 0.275);
    nostril.scale.set(0.8, 1, 0.5);
    this.head.add(nostril);

    // Upper maxilla jaw & wide dark mouth interior
    const maxilla = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.09, 0.2), matSkull);
    maxilla.position.set(0, -0.115, 0.19);
    this.head.add(maxilla);

    const mouthHole = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.14), matCavity);
    mouthHole.position.set(0, -0.19, 0.16);
    this.head.add(mouthHole);

    // Individual 3D upper jagged teeth along arc
    for (let i = 0; i < 8; i++) {
      const t = i / 7 - 0.5;
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.042, 0.018), matTooth);
      tooth.position.set(t * 0.24, -0.16, 0.262 - Math.abs(t) * 0.065);
      tooth.rotation.z = t * -0.12;
      this.head.add(tooth);
    }

    // ---- ARTICULATED HINGED 3D LOWER JAW ----
    this.jaw.position.set(0, -0.12, 0.06);
    this.head.add(this.jaw);

    const chin = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.095, 0.18), matSkull);
    chin.position.set(0, -0.14, 0.15);
    this.jaw.add(chin);
    for (const s of [-1, 1] as const) {
      const jawSide = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.14, 0.2), matSkullShadow);
      jawSide.position.set(s * 0.14, -0.075, 0.06);
      jawSide.rotation.x = 0.22;
      this.jaw.add(jawSide);
    }
    // Lower jagged teeth
    for (let i = 0; i < 8; i++) {
      const t = i / 7 - 0.5;
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.036, 0.018), matTooth);
      tooth.position.set(t * 0.22, -0.085, 0.228 - Math.abs(t) * 0.06);
      this.jaw.add(tooth);
    }

    // ---- ARTICULATED ARMS & SKELETAL HANDS ----
    const buildArm = (side: -1 | 1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.54, 0.06, -0.02);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.115, 1.0, 10), matCoat);
      sleeve.rotation.x = Math.PI / 2;
      sleeve.position.set(0, 0, 0.5);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.074, 0.08, 10), matCoatRim);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(0, 0, 0.96);
      arm.add(sleeve, cuff);
      return arm;
    };
    this.armL = buildArm(-1);
    this.armR = buildArm(1);
    this.root.add(this.armL, this.armR);

    this.handL = makeArticulatedHand(-1, matSkull, matSkullShadow, true);
    this.handL.position.set(-0.52, -0.22, 0.72);
    this.handR = makeArticulatedHand(1, matSkull, matSkullShadow, true);
    this.handR.position.set(0.52, -0.22, 0.72);
    this.root.add(this.handL, this.handR);

    // Chained 3D steel handcuffs across Dealer's wrists
    this.cuffs = makeHandcuffBridge(matSteel, matDarkSteel, 0.44);
    this.cuffs.position.set(0, -0.2, 0.76);
    this.cuffs.visible = false;
    this.root.add(this.cuffs);
  }

  public triggerHitRecoil() {
    this.hitRecoil = 1.0;
  }

  public update(
    dt: number,
    elapsed: number,
    cuffed: boolean,
    eyeMode: 'normal' | 'angry' | 'grin' | 'cuffed',
    pose: string
  ) {
    this.cuffs.visible = cuffed;
    this.hitRecoil = Math.max(0, this.hitRecoil - dt * 3.8);

    // Idle eerie sway & hit snap-back
    const bob = Math.sin(elapsed * 1.15) * 0.025;
    this.head.position.y = 0.5 + bob - this.hitRecoil * 0.08;
    this.head.rotation.x = THREE.MathUtils.damp(
      this.head.rotation.x,
      this.hitRecoil * -0.45 + (pose === 'dealer_aim_self' ? -0.25 : 0.06),
      8,
      dt
    );
    this.head.rotation.z = Math.sin(elapsed * 0.62) * 0.042;
    this.head.rotation.y = Math.sin(elapsed * 0.36) * 0.09;

    // Articulated jaw expression!
    let jawAngle = 0.06 + Math.sin(elapsed * 1.15) * 0.025;
    if (eyeMode === 'grin') jawAngle = 0.28 + Math.sin(elapsed * 4) * 0.03;
    else if (eyeMode === 'angry') jawAngle = 0.16;
    else if (this.hitRecoil > 0.1) jawAngle = 0.48 * this.hitRecoil;
    this.jaw.rotation.x = THREE.MathUtils.damp(this.jaw.rotation.x, jawAngle, 10, dt);

    // Eye colors & dilation
    if (eyeMode === 'angry') {
      this.eyeMat.color.setHex(0xff382b);
      this.eyeL.scale.setScalar(1.38);
      this.eyeR.scale.setScalar(1.38);
    } else if (eyeMode === 'grin') {
      this.eyeMat.color.setHex(0xfff0aa);
      this.eyeL.scale.setScalar(1.18);
      this.eyeR.scale.setScalar(1.18);
    } else if (eyeMode === 'cuffed') {
      this.eyeMat.color.setHex(0x889992);
      this.eyeL.scale.setScalar(0.82);
      this.eyeR.scale.setScalar(0.82);
    } else {
      this.eyeMat.color.setHex(0xeee9d4);
      this.eyeL.scale.setScalar(1.0);
      this.eyeR.scale.setScalar(1.0);
    }

    // Dealer hands reach to grab shotgun when aiming!
    const shake = cuffed ? Math.sin(elapsed * 24) * 0.015 : 0;
    let targetLX = -0.52;
    let targetRX = 0.52;
    let targetLY = -0.22;
    let targetRY = -0.22;
    let targetLZ = 0.72;
    let targetRZ = 0.72;

    if (cuffed) {
      targetLX = -0.24;
      targetRX = 0.24;
      targetLY = -0.2;
      targetRY = -0.2;
      targetLZ = 0.76;
      targetRZ = 0.76;
    } else if (pose === 'dealer_aim_player') {
      targetLX = -0.06;
      targetRX = 0.08;
      targetLY = 0.26;
      targetRY = 0.3;
      targetLZ = 0.96;
      targetRZ = 1.18;
    } else if (pose === 'dealer_aim_self') {
      targetLX = -0.08;
      targetRX = 0.08;
      targetLY = 0.22;
      targetRY = 0.34;
      targetLZ = 0.72;
      targetRZ = 0.54;
    } else if (pose === 'dealer_turn') {
      targetLY = -0.15 + Math.sin(elapsed * 2.2) * 0.03;
      targetRY = -0.15 + Math.cos(elapsed * 2.2) * 0.03;
      targetLZ = 0.84;
      targetRZ = 0.84;
    }

    this.handL.position.x = THREE.MathUtils.damp(this.handL.position.x, targetLX + shake, 7, dt);
    this.handL.position.y = THREE.MathUtils.damp(this.handL.position.y, targetLY + Math.sin(elapsed * 1.3) * 0.012, 7, dt);
    this.handL.position.z = THREE.MathUtils.damp(this.handL.position.z, targetLZ, 7, dt);

    this.handR.position.x = THREE.MathUtils.damp(this.handR.position.x, targetRX - shake, 7, dt);
    this.handR.position.y = THREE.MathUtils.damp(this.handR.position.y, targetRY + Math.cos(elapsed * 1.2) * 0.012, 7, dt);
    this.handR.position.z = THREE.MathUtils.damp(this.handR.position.z, targetRZ, 7, dt);

    // Keep Dealer coat sleeves attached continuously to skeletal wrists
    const targetLWorld = this.handL.position;
    const distL = this.armL.position.distanceTo(targetLWorld);
    this.armL.lookAt(
      this.root.position.x + targetLWorld.x,
      this.root.position.y + targetLWorld.y,
      this.root.position.z + targetLWorld.z
    );
    this.armL.scale.set(1, 1, Math.max(0.4, distL));

    const targetRWorld = this.handR.position;
    const distR = this.armR.position.distanceTo(targetRWorld);
    this.armR.lookAt(
      this.root.position.x + targetRWorld.x,
      this.root.position.y + targetRWorld.y,
      this.root.position.z + targetRWorld.z
    );
    this.armR.scale.set(1, 1, Math.max(0.4, distR));
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
  }
}

/**
 * First-person 3D Player body: sleeves, forearms, articulated 5-fingered hands,
 * torso base, and wrist handcuffs when cuffed by the Dealer.
 */
export class Player3D {
  public root = new THREE.Group();
  public handL: THREE.Group;
  public handR: THREE.Group;
  public sleeveL: THREE.Mesh;
  public sleeveR: THREE.Mesh;
  public cuffs: THREE.Group;
  private recoil = 0;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(matSteel: THREE.Material, matDarkSteel: THREE.Material) {
    const matSkin = new THREE.MeshStandardMaterial({
      color: 0xc8a48a,
      roughness: 0.72,
      metalness: 0.03,
    });
    const matSkinShadow = new THREE.MeshStandardMaterial({
      color: 0xa37f67,
      roughness: 0.78,
      metalness: 0.02,
    });
    const matJacket = new THREE.MeshStandardMaterial({
      color: 0x353f34,
      roughness: 0.82,
      metalness: 0.08,
    });
    const matCuffHem = new THREE.MeshStandardMaterial({
      color: 0x202620,
      roughness: 0.88,
      metalness: 0.06,
    });
    this.disposables.push(matSkin, matSkinShadow, matJacket, matCuffHem);

    // Subtle chest/jacket shoulders seated below player camera
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.56, 0.34), matJacket);
    torso.position.set(0, -0.32, 1.56);
    this.root.add(torso);

    // Articulated hands facing forward (-Z) across the table
    this.handL = makeArticulatedHand(-1, matSkin, matSkinShadow, false);
    this.handL.rotation.y = Math.PI;
    this.handL.position.set(-0.44, 0.075, 1.02);

    this.handR = makeArticulatedHand(1, matSkin, matSkinShadow, false);
    this.handR.rotation.y = Math.PI;
    this.handR.position.set(0.44, 0.075, 1.02);

    this.root.add(this.handL, this.handR);

    // Forearm sleeves connecting hands back toward player's torso
    this.sleeveL = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.088, 0.58, 10), matJacket);
    this.sleeveL.rotation.x = Math.PI / 2 - 0.14;
    this.sleeveL.position.set(-0.48, 0.04, 1.32);
    const hemL = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.05, 10), matCuffHem);
    hemL.rotation.x = Math.PI / 2;
    hemL.position.set(0, 0.27, 0);
    this.sleeveL.add(hemL);

    this.sleeveR = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.088, 0.58, 10), matJacket);
    this.sleeveR.rotation.x = Math.PI / 2 - 0.14;
    this.sleeveR.position.set(0.48, 0.04, 1.32);
    const hemR = hemL.clone();
    this.sleeveR.add(hemR);

    this.root.add(this.sleeveL, this.sleeveR);

    // Chained 3D steel handcuffs across Player's wrists when cuffed
    this.cuffs = makeHandcuffBridge(matSteel, matDarkSteel, 0.42);
    this.cuffs.position.set(0, 0.095, 1.08);
    this.cuffs.visible = false;
    this.root.add(this.cuffs);
  }

  public triggerRecoil(strength = 1) {
    this.recoil = Math.max(this.recoil, strength);
  }

  public update(dt: number, elapsed: number, cuffed: boolean, pose: string, pumpSlide: number) {
    this.cuffs.visible = cuffed;
    this.recoil = Math.max(0, this.recoil - dt * 4.5);

    const breathe = Math.sin(elapsed * 1.65) * 0.01;
    const shake = cuffed ? Math.sin(elapsed * 22) * 0.012 : 0;

    let lx = -0.44;
    let ly = 0.075 + breathe;
    let lz = 0.98;
    let rx = 0.44;
    let ry = 0.075 + breathe;
    let rz = 0.98;
    let rotLX = 0;
    let rotRX = 0;

    if (cuffed) {
      lx = -0.22;
      rx = 0.22;
      lz = 1.02;
      rz = 1.02;
    } else if (pose === 'aim_dealer') {
      // Gripping shotgun pump forend (left) & stock/trigger (right)
      lx = 0.03;
      ly = 0.56 + breathe * 0.5 + this.recoil * 0.06;
      lz = 0.62 + pumpSlide * 0.14 + this.recoil * 0.1;
      rx = 0.11;
      ry = 0.52 + breathe * 0.5 + this.recoil * 0.04;
      rz = 1.04 + this.recoil * 0.1;
      rotLX = -0.35;
      rotRX = -0.22;
    } else if (pose === 'aim_self') {
      // Hands twist barrel upward toward self!
      lx = 0.02;
      ly = 0.48;
      lz = 0.86;
      rx = 0.14;
      ry = 0.58;
      rz = 1.12;
      rotLX = 0.55;
      rotRX = 0.38;
    } else if (pose === 'inspect_shell') {
      lx = -0.28;
      ly = 0.26;
      lz = 0.66;
      rx = 0.26;
      ry = 0.28;
      rz = 0.68;
      rotLX = -0.2;
      rotRX = -0.2;
    } else if (pose === 'dealer_turn' || pose === 'dealer_aim_player') {
      // Hands pull back slightly onto table edge watching nervously
      lx = -0.48;
      rx = 0.48;
      lz = 1.12;
      rz = 1.12;
      ly = 0.065;
      ry = 0.065;
    }

    this.handL.position.x = THREE.MathUtils.damp(this.handL.position.x, lx + shake, 8, dt);
    this.handL.position.y = THREE.MathUtils.damp(this.handL.position.y, ly, 8, dt);
    this.handL.position.z = THREE.MathUtils.damp(this.handL.position.z, lz, 8, dt);
    this.handL.rotation.x = THREE.MathUtils.damp(this.handL.rotation.x, rotLX, 8, dt);

    this.handR.position.x = THREE.MathUtils.damp(this.handR.position.x, rx - shake, 8, dt);
    this.handR.position.y = THREE.MathUtils.damp(this.handR.position.y, ry, 8, dt);
    this.handR.position.z = THREE.MathUtils.damp(this.handR.position.z, rz, 8, dt);
    this.handR.rotation.x = THREE.MathUtils.damp(this.handR.rotation.x, rotRX, 8, dt);

    // Keep sleeves anchored smoothly between torso shoulders and animated hands
    this.sleeveL.position.set(
      (this.handL.position.x - 0.36) * 0.52,
      (this.handL.position.y - 0.14) * 0.52 + 0.04,
      (this.handL.position.z + 1.56) * 0.5
    );
    this.sleeveL.lookAt(this.handL.position);
    this.sleeveL.rotateX(Math.PI / 2);

    this.sleeveR.position.set(
      (this.handR.position.x + 0.36) * 0.52,
      (this.handR.position.y - 0.14) * 0.52 + 0.04,
      (this.handR.position.z + 1.56) * 0.5
    );
    this.sleeveR.lookAt(this.handR.position);
    this.sleeveR.rotateX(Math.PI / 2);
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
