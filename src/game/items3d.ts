import * as THREE from 'three';
import type { ItemId } from './types';

export interface SharedItemMaterials {
  steel: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  shellLive: THREE.MeshStandardMaterial;
  shellBlank: THREE.MeshStandardMaterial;
}

function makeCanvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

export class ItemFactory3D {
  private shared: SharedItemMaterials;
  private disposables: Array<{ dispose: () => void }> = [];

  private beerLabelTex: THREE.CanvasTexture;
  private cigPackTex: THREE.CanvasTexture;
  private medLabelTex: THREE.CanvasTexture;
  private phoneScreenTex: THREE.CanvasTexture;

  constructor(shared: SharedItemMaterials, anisotropy: number) {
    this.shared = shared;

    // 1. Gritty tallboy Beer can wrap label
    this.beerLabelTex = makeCanvasTex(
      256,
      128,
      (ctx) => {
        ctx.fillStyle = '#2d4d3a';
        ctx.fillRect(0, 0, 256, 128);
        ctx.fillStyle = '#c8ba8c';
        ctx.fillRect(0, 34, 256, 58);
        ctx.fillStyle = '#1b261e';
        ctx.fillRect(0, 38, 256, 6);
        ctx.fillRect(0, 82, 256, 6);
        ctx.font = 'bold 28px "Oswald", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#1a2119';
        ctx.fillText('LAGER 5.5%', 128, 71);
        ctx.font = 'bold 12px monospace';
        ctx.fillStyle = '#a89f80';
        ctx.fillText('COLD BREW · 500ML', 128, 22);
      },
      anisotropy
    );

    // 2. Classic crumpled white/crimson Cigarette pack graphic
    this.cigPackTex = makeCanvasTex(
      128,
      192,
      (ctx) => {
        ctx.fillStyle = '#ddd6c7';
        ctx.fillRect(0, 0, 128, 192);
        // Classic chevron red top
        ctx.fillStyle = '#99211b';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(128, 0);
        ctx.lineTo(128, 78);
        ctx.lineTo(64, 46);
        ctx.lineTo(0, 78);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#c2a253';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, 80);
        ctx.lineTo(64, 49);
        ctx.lineTo(128, 80);
        ctx.stroke();
        ctx.fillStyle = '#1e1b18';
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('RED LINE', 64, 114);
        ctx.fillStyle = '#24201c';
        ctx.fillRect(14, 134, 100, 40);
        ctx.fillStyle = '#ded6c5';
        ctx.font = 'bold 11px monospace';
        ctx.fillText('CAUTION', 64, 152);
        ctx.fillText('NICOTINE', 64, 166);
      },
      anisotropy
    );

    // 3. Expired Medicine prescription label
    this.medLabelTex = makeCanvasTex(
      256,
      128,
      (ctx) => {
        ctx.fillStyle = '#e3dac5';
        ctx.fillRect(0, 0, 256, 128);
        ctx.fillStyle = '#b33822';
        ctx.fillRect(0, 0, 256, 22);
        ctx.fillStyle = '#fff5e8';
        ctx.font = 'bold 13px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('RX-09 · EXPIRED', 128, 16);
        ctx.fillStyle = '#1f1b16';
        ctx.font = 'bold 18px sans-serif';
        ctx.fillText('TAKE 1 DOSE', 128, 56);
        ctx.font = '12px monospace';
        ctx.fillText('50% +2 / 50% -1', 128, 82);
        for (let i = 0; i < 16; i++) {
          ctx.fillRect(28 + i * 12, 96, i % 3 === 0 ? 6 : 3, 20);
        }
      },
      anisotropy
    );

    // 4. Burner phone green monochrome LCD screen
    this.phoneScreenTex = makeCanvasTex(
      128,
      96,
      (ctx) => {
        ctx.fillStyle = '#335243';
        ctx.fillRect(0, 0, 128, 96);
        ctx.fillStyle = '#9cf0bd';
        ctx.fillRect(8, 8, 6, 10);
        ctx.fillRect(17, 6, 6, 12);
        ctx.fillRect(26, 4, 6, 14);
        ctx.fillRect(96, 6, 24, 10);
        ctx.font = 'bold 14px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('INCOMING', 64, 52);
        ctx.font = 'bold 12px monospace';
        ctx.fillText('???-0419', 64, 72);
      },
      anisotropy
    );

    this.disposables.push(this.beerLabelTex, this.cigPackTex, this.medLabelTex, this.phoneScreenTex);
  }

  public create(id: ItemId): THREE.Group {
    const g = new THREE.Group();
    switch (id) {
      case 'magnifying_glass':
        this.buildMagnifyingGlass(g);
        break;
      case 'cigarettes':
        this.buildCigarettes(g);
        break;
      case 'beer':
        this.buildBeer(g);
        break;
      case 'handcuffs':
        this.buildHandcuffs(g);
        break;
      case 'handsaw':
        this.buildHandsaw(g);
        break;
      case 'inverter':
        this.buildInverter(g);
        break;
      case 'burner_phone':
        this.buildBurnerPhone(g);
        break;
      case 'adrenaline':
        this.buildAdrenaline(g);
        break;
      case 'expired_medicine':
        this.buildExpiredMedicine(g);
        break;
    }

    g.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    return g;
  }

  private buildMagnifyingGlass(g: THREE.Group) {
    // Turned wooden handle using LatheGeometry
    const handlePts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.018, 0.008),
      new THREE.Vector2(0.022, 0.055),
      new THREE.Vector2(0.016, 0.11),
      new THREE.Vector2(0.014, 0.138),
      new THREE.Vector2(0.0, 0.145),
    ];
    const handleGeo = new THREE.LatheGeometry(handlePts, 14);
    const handle = new THREE.Mesh(handleGeo, this.shared.wood);
    handle.rotation.x = Math.PI / 2;
    handle.position.set(0, 0.024, 0.0);

    // Brass ferrule collar + stem
    const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.016, 0.032, 12), this.shared.brass);
    ferrule.rotation.x = Math.PI / 2;
    ferrule.position.set(0, 0.024, -0.008);

    const endCap = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 8), this.shared.brass);
    endCap.position.set(0, 0.024, 0.14);

    // Thick beveled brass frame ring
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.012, 12, 28), this.shared.brass);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(0, 0.024, -0.088);

    // Inner dark retainer bevel
    const innerRim = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.005, 8, 24), this.shared.darkSteel);
    innerRim.rotation.x = Math.PI / 2;
    innerRim.position.set(0, 0.024, -0.088);

    // Convex curved optical lens
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: 0xc2ebe5,
      transparent: true,
      opacity: 0.42,
      roughness: 0.06,
      metalness: 0.12,
      clearcoat: 1.0,
    });
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.062, 18, 12), lensMat);
    lens.scale.set(1, 0.24, 1);
    lens.position.set(0, 0.024, -0.088);

    // Subtle specular glint arc on lens
    const glint = new THREE.Mesh(
      new THREE.TorusGeometry(0.042, 0.003, 6, 12, Math.PI * 0.45),
      new THREE.MeshBasicMaterial({ color: 0xeafffc, transparent: true, opacity: 0.55 })
    );
    glint.rotation.x = Math.PI / 2;
    glint.rotation.z = 0.6;
    glint.position.set(0, 0.036, -0.088);

    g.add(handle, ferrule, endCap, rim, innerRim, lens, glint);
  }

  private buildCigarettes(g: THREE.Group) {
    // Flip-top cigarette box body with crisp printed texture
    const packMat = new THREE.MeshStandardMaterial({ map: this.cigPackTex, roughness: 0.72 });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc0, roughness: 0.8 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0x99211b, roughness: 0.68 });
    const foilMat = new THREE.MeshStandardMaterial({ color: 0xc4c9c2, metalness: 0.82, roughness: 0.28 });
    const paperMat = new THREE.MeshStandardMaterial({ color: 0xf0ebe0, roughness: 0.88 });
    const filterMat = new THREE.MeshStandardMaterial({ color: 0xc98b44, roughness: 0.9 });
    const emberMat = new THREE.MeshBasicMaterial({ color: 0x2b2420 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.116, 0.052, 0.145), [
      sideMat,
      sideMat,
      packMat,
      sideMat,
      sideMat,
      redMat,
    ]);
    body.position.set(0, 0.026, 0.01);

    // Slightly flipped open red lid + silver foil peeking out
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.052, 0.048), redMat);
    lid.position.set(0, 0.042, -0.072);
    lid.rotation.x = -0.58;

    const foil = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.04, 0.028), foilMat);
    foil.position.set(0, 0.028, -0.062);

    // 3 sculpted cigarettes peeking out + 1 resting diagonally on top
    for (let i = 0; i < 3; i++) {
      const cx = -0.028 + i * 0.026;
      const cig = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.042, 8), filterMat);
      cig.rotation.x = Math.PI / 2;
      cig.position.set(cx, 0.028, -0.085 - (i === 1 ? 0.014 : 0));
      g.add(cig);
    }

    // Hero cigarette resting across top of box
    const heroCig = new THREE.Group();
    heroCig.position.set(0.018, 0.06, 0.0);
    heroCig.rotation.y = 0.24;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.11, 10), paperMat);
    shaft.rotation.x = Math.PI / 2;
    const filt = new THREE.Mesh(new THREE.CylinderGeometry(0.0087, 0.0087, 0.036, 10), filterMat);
    filt.rotation.x = Math.PI / 2;
    filt.position.z = -0.073;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.0085, 0.008, 8), emberMat);
    tip.rotation.x = Math.PI / 2;
    tip.position.z = 0.058;
    heroCig.add(shaft, filt, tip);

    g.add(body, lid, foil, heroCig);
  }

  private buildBeer(g: THREE.Group) {
    // Realistic tallboy aluminum can using LatheGeometry profile
    const canPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.042, 0.0),
      new THREE.Vector2(0.052, 0.014),
      new THREE.Vector2(0.052, 0.172),
      new THREE.Vector2(0.045, 0.194),
      new THREE.Vector2(0.041, 0.204),
      new THREE.Vector2(0.046, 0.208),
      new THREE.Vector2(0.042, 0.212),
      new THREE.Vector2(0.0, 0.21),
    ];
    const canGeo = new THREE.LatheGeometry(canPts, 20);
    const canMat = new THREE.MeshStandardMaterial({
      color: 0x3b634b,
      metalness: 0.72,
      roughness: 0.3,
    });
    const can = new THREE.Mesh(canGeo, canMat);

    // Metallic rim top & bottom
    const topLid = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.045, 0.008, 18), this.shared.steel);
    topLid.position.y = 0.21;
    const pullTab = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.006, 0.036), this.shared.steel);
    pullTab.position.set(0, 0.216, 0.008);
    const drinkHole = new THREE.Mesh(new THREE.CircleGeometry(0.012, 10), this.shared.darkSteel);
    drinkHole.rotation.x = -Math.PI / 2;
    drinkHole.position.set(0, 0.215, -0.018);

    // Printed wraparound label cylinder
    const label = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0528, 0.0528, 0.118, 20, 1, true),
      new THREE.MeshStandardMaterial({ map: this.beerLabelTex, roughness: 0.42, metalness: 0.32 })
    );
    label.position.y = 0.095;

    g.add(can, topLid, pullTab, drinkHole, label);
  }

  private buildHandcuffs(g: THREE.Group) {
    // Detailed double steel handcuffs with hinge blocks, ratchets, keyholes & chain links
    const buildCuffRing = (cx: number, cz: number, rotY: number) => {
      const cuff = new THREE.Group();
      cuff.position.set(cx, 0.016, cz);
      cuff.rotation.y = rotY;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.012, 10, 22), this.shared.steel);
      ring.rotation.x = Math.PI / 2;
      const lockBox = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.026, 0.032), this.shared.darkSteel);
      lockBox.position.set(0.055, 0, 0);
      const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.03, 6), this.shared.brass);
      rivet.position.set(0.055, 0, 0);
      cuff.add(ring, lockBox, rivet);
      return cuff;
    };

    g.add(buildCuffRing(-0.088, -0.012, 0.25));
    g.add(buildCuffRing(0.088, 0.012, Math.PI + 0.2));

    // 3 interlocking steel chain links
    for (let i = 0; i < 3; i++) {
      const link = new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.0045, 6, 12), this.shared.steel);
      link.position.set(-0.024 + i * 0.024, 0.016, (i - 1) * 0.006);
      link.rotation.x = i % 2 === 0 ? Math.PI / 2 : 0.2;
      g.add(link);
    }
  }

  private buildHandsaw(g: THREE.Group) {
    // Extruded serrated metal saw blade
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(-0.08, 0);
    bladeShape.lineTo(0.18, 0.018);
    // Serrated teeth along bottom edge
    const teeth = 11;
    for (let i = teeth; i >= 0; i--) {
      const x = -0.08 + (i / teeth) * 0.26;
      const yTip = 0.068 + (i % 2 === 0 ? 0.012 : 0.0);
      bladeShape.lineTo(x, yTip);
    }
    bladeShape.closePath();

    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.008,
      bevelEnabled: false,
    });
    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0x8e958e,
      metalness: 0.88,
      roughness: 0.36,
    });
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.rotation.x = Math.PI / 2;
    blade.position.set(0, 0.032, -0.036);

    // Rust strip near teeth
    const rustStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.009, 0.016),
      new THREE.MeshStandardMaterial({ color: 0x7a3820, roughness: 0.85, metalness: 0.15 })
    );
    rustStrip.position.set(0.05, 0.028, 0.028);

    // Classic pistol-grip wooden saw handle (ExtrudeGeometry with finger hole!)
    const handleShape = new THREE.Shape();
    handleShape.moveTo(0, 0);
    handleShape.lineTo(-0.075, -0.01);
    handleShape.lineTo(-0.1, 0.04);
    handleShape.lineTo(-0.085, 0.105);
    handleShape.lineTo(-0.01, 0.092);
    handleShape.lineTo(0, 0);
    const hole = new THREE.Path();
    hole.absellipse(-0.052, 0.046, 0.022, 0.028, 0, Math.PI * 2, true, 0);
    handleShape.holes.push(hole);

    const handleGeo = new THREE.ExtrudeGeometry(handleShape, {
      depth: 0.028,
      bevelEnabled: true,
      bevelSize: 0.004,
      bevelThickness: 0.004,
      bevelSegments: 2,
    });
    const handle = new THREE.Mesh(handleGeo, this.shared.wood);
    handle.rotation.x = Math.PI / 2;
    handle.position.set(-0.068, 0.04, -0.042);

    // 2 brass handle bolts
    for (let i = 0; i < 2; i++) {
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.038, 8), this.shared.brass);
      bolt.position.set(-0.082, 0.028, -0.018 + i * 0.042);
      g.add(bolt);
    }

    g.add(blade, rustStrip, handle);
  }

  private buildInverter(g: THREE.Group) {
    // Heavy industrial polarity-reversal box with toggle switch, copper coils & glowing arc dome
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.15, 0.068, 0.17),
      new THREE.MeshStandardMaterial({ color: 0x242628, roughness: 0.58, metalness: 0.52 })
    );
    body.position.y = 0.034;

    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(0.125, 0.012, 0.14),
      new THREE.MeshStandardMaterial({ color: 0x9e2b24, roughness: 0.45, metalness: 0.2 })
    );
    plate.position.y = 0.072;

    // Coiled copper transformer rings
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.062, 12), this.shared.darkSteel);
    core.position.set(-0.022, 0.105, -0.025);
    for (let i = 0; i < 4; i++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.005, 8, 16), this.shared.brass);
      coil.rotation.x = Math.PI / 2;
      coil.position.set(-0.022, 0.086 + i * 0.013, -0.025);
      g.add(coil);
    }

    // Glowing electric arc tip
    const arcNode = new THREE.Mesh(
      new THREE.SphereGeometry(0.018, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0x7beeff })
    );
    arcNode.position.set(-0.022, 0.146, -0.025);

    // Metal toggle lever switch
    const switchBase = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.014, 8), this.shared.steel);
    switchBase.position.set(0.032, 0.082, 0.032);
    const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.006, 0.044, 8), this.shared.steel);
    lever.rotation.x = 0.42;
    lever.position.set(0.032, 0.104, 0.042);

    // Side cooling fins
    for (let i = -2; i <= 2; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.042, 0.008), this.shared.darkSteel);
      fin.position.set(0, 0.034, i * 0.028);
      g.add(fin);
    }

    g.add(body, plate, core, arcNode, switchBase, lever);
  }

  private buildBurnerPhone(g: THREE.Group) {
    // Classic retro brick flip/candybar burner phone angled slightly upright
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.088, 0.026, 0.175),
      new THREE.MeshStandardMaterial({ color: 0x3b4245, roughness: 0.62, metalness: 0.25 })
    );
    body.position.set(0, 0.015, 0);

    // Rubberized keypad grid buttons
    const btnMat = new THREE.MeshStandardMaterial({ color: 0x1c1f21, roughness: 0.8 });
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 3; c++) {
        const btn = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.008, 0.013), btnMat);
        btn.position.set(-0.024 + c * 0.024, 0.031, 0.016 + r * 0.018);
        g.add(btn);
      }
    }

    // Backlit green monochrome LCD screen
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.068, 0.056),
      new THREE.MeshBasicMaterial({ map: this.phoneScreenTex })
    );
    screen.rotation.x = -Math.PI / 2;
    screen.position.set(0, 0.029, -0.044);

    // Stubby rubber antenna
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.01, 0.062, 8), this.shared.darkSteel);
    ant.rotation.x = Math.PI / 2;
    ant.position.set(-0.03, 0.018, -0.114);

    // Call LED blink dot
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 6), new THREE.MeshBasicMaterial({ color: 0x61ff8d }));
    led.position.set(0.03, 0.03, -0.08);

    g.add(body, screen, ant, led);
  }

  private buildAdrenaline(g: THREE.Group) {
    // Detailed glass medical syringe with glowing amber fluid, volume marks, flange grips & steel needle
    const holder = new THREE.Group();
    holder.position.set(0, 0.034, 0);
    holder.rotation.y = 0.35;

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4f8fa,
      transparent: true,
      opacity: 0.38,
      roughness: 0.08,
      metalness: 0.1,
    });
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.16, 16), glassMat);
    barrel.rotation.x = Math.PI / 2;

    const fluid = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0185, 0.0185, 0.115, 14),
      new THREE.MeshStandardMaterial({
        color: 0xeda12f,
        emissive: 0xa65c0a,
        emissiveIntensity: 0.95,
        roughness: 0.18,
      })
    );
    fluid.rotation.x = Math.PI / 2;
    fluid.position.z = -0.014;

    // Black rubber stopper inside
    const stopper = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.016, 12), this.shared.darkSteel);
    stopper.rotation.x = Math.PI / 2;
    stopper.position.z = 0.048;

    // Finger flange wings
    const flange = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.012, 0.01), this.shared.steel);
    flange.position.z = 0.08;

    // Plunger rod + thumb pad
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.08, 8), this.shared.steel);
    rod.rotation.x = Math.PI / 2;
    rod.position.z = 0.11;
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.01, 12), this.shared.brass);
    pad.rotation.x = Math.PI / 2;
    pad.position.z = 0.15;

    // Nozzle + gleaming stainless needle
    const nozzle = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.032, 12), this.shared.steel);
    nozzle.rotation.x = -Math.PI / 2;
    nozzle.position.z = -0.095;
    const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0038, 0.082, 8), this.shared.steel);
    needle.rotation.x = Math.PI / 2;
    needle.position.z = -0.146;

    // Volume graduation ticks
    for (let i = -2; i <= 2; i++) {
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.003, 0.004), this.shared.darkSteel);
      tick.position.set(0, 0.0235, i * 0.024);
      holder.add(tick);
    }

    holder.add(barrel, fluid, stopper, flange, rod, pad, nozzle, needle);
    g.add(holder);
  }

  private buildExpiredMedicine(g: THREE.Group) {
    // Amber translucent pill bottle with visible capsules inside & ribbed child-lock cap
    const bottlePts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.044, 0.0),
      new THREE.Vector2(0.048, 0.008),
      new THREE.Vector2(0.048, 0.125),
      new THREE.Vector2(0.038, 0.136),
      new THREE.Vector2(0.038, 0.148),
      new THREE.Vector2(0.0, 0.148),
    ];
    const bottleMat = new THREE.MeshStandardMaterial({
      color: 0xb8561c,
      transparent: true,
      opacity: 0.78,
      roughness: 0.22,
      metalness: 0.08,
    });
    const bottle = new THREE.Mesh(new THREE.LatheGeometry(bottlePts, 18), bottleMat);

    // Colorful pills visible inside the amber bottle
    const pillColors = [0xe8e2d0, 0xc73c2e, 0xd9a838];
    for (let i = 0; i < 6; i++) {
      const ang = i * 1.1;
      const pill = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.009, 0.014, 4, 8),
        new THREE.MeshStandardMaterial({ color: pillColors[i % pillColors.length], roughness: 0.4 })
      );
      pill.position.set(Math.cos(ang) * 0.018, 0.02 + Math.floor(i / 3) * 0.018, Math.sin(ang) * 0.018);
      pill.rotation.set(i * 0.6, i * 0.8, 0.5);
      g.add(pill);
    }

    // Printed RX prescription wrap label
    const label = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0488, 0.0488, 0.072, 18, 1, true),
      new THREE.MeshStandardMaterial({ map: this.medLabelTex, roughness: 0.82 })
    );
    label.position.y = 0.068;

    // White ribbed child-lock cap
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.051, 0.051, 0.032, 16),
      new THREE.MeshStandardMaterial({ color: 0xded7c8, roughness: 0.65 })
    );
    cap.position.y = 0.156;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.03, 0.005), new THREE.MeshStandardMaterial({ color: 0xc2b9a7, roughness: 0.75 }));
      ridge.position.set(Math.cos(a) * 0.051, 0.156, Math.sin(a) * 0.051);
      g.add(ridge);
    }

    // 2 spilled pills beside the bottle on the table!
    const spilled1 = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.0085, 0.015, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0xe6dfd0, roughness: 0.42 })
    );
    spilled1.rotation.z = Math.PI / 2;
    spilled1.position.set(0.062, 0.009, 0.034);
    const spilled2 = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.0085, 0.015, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0xb8352a, roughness: 0.42 })
    );
    spilled2.rotation.set(0, 0.8, Math.PI / 2);
    spilled2.position.set(0.052, 0.009, -0.024);

    g.add(bottle, label, cap, spilled1, spilled2);
  }

  public dispose() {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
