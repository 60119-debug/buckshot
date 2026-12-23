import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Dealer3D, Player3D } from './characters3d';
import { ItemFactory3D } from './items3d';
import { sound } from './sound';
import {
  CRTMonitorCanvas,
  createConcreteWallTexture,
  createFloorGrateTexture,
  createItemCrateTexture,
  createSteelTableTexture,
  createWoodGrainTexture,
} from './textures';
import type { Actor, CameraPose, GameSnapshot, ItemId, ItemInstance, SceneVisualEvent, ShellType } from './types';

interface EjectedShell {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  bounced: boolean;
}

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  grow: number;
}

interface ItemCrate3D {
  root: THREE.Group;
  lidPivot: THREE.Group;
  innerGlowMat: THREE.MeshBasicMaterial;
  baseZ: number;
}

interface BoxFlightItem {
  owner: Actor;
  uid: string;
  id: ItemId;
  mesh: THREE.Group;
  startDelay: number;
  riseDur: number;
  arcDur: number;
  startPos: THREE.Vector3;
  liftPos: THREE.Vector3;
  endPos: THREE.Vector3;
  popped: boolean;
  landed: boolean;
}

interface SceneCallbacks {
  onClickGun: () => void;
  onClickItem: (owner: Actor, uid: string) => void;
  onHoverItem: (info: { owner: Actor; uid: string; id: ItemId } | null) => void;
  onHoverGun: (hovered: boolean) => void;
}

const _camPos = new THREE.Vector3();
const _camLook = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _gunTargetPos = new THREE.Vector3();
const _gunTargetRot = new THREE.Euler();
const _mouse = new THREE.Vector2();

const TABLE_Y = 0.0;

// 8 tray slots arranged in two crisp clusters flanking the shotgun (left 4 + right 4), just like Buckshot Roulette!
function getSlotCoords(owner: Actor, slot: number): { x: number; z: number } {
  const isLeft = slot < 4;
  const local = slot % 4;
  const col = local % 2;
  const row = Math.floor(local / 2);
  const sideSign = isLeft ? -1 : 1;
  const x = sideSign * (0.98 + col * 0.29);
  if (owner === 'player') {
    const z = 0.56 + row * 0.28;
    return { x, z };
  } else {
    const z = -0.56 - row * 0.28;
    return { x, z };
  }
}

export class BuckshotScene3D {
  private container: HTMLElement;
  private cb: SceneCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private anisotropy: number;

  private frameId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private disposed = false;

  private snapshot: GameSnapshot;
  private crt: CRTMonitorCanvas;
  private crtLastDraw = -10;

  // Dynamic rig references
  private lampGroup = new THREE.Group();
  private lampLight!: THREE.SpotLight;
  private lampBulbMat!: THREE.MeshStandardMaterial;
  private muzzleLight!: THREE.PointLight;
  private muzzleFlashLife = 0;
  private shakeStrength = 0;

  private dealer!: Dealer3D;
  private player!: Player3D;
  private itemFactory!: ItemFactory3D;
  private activeItemGroup = new THREE.Group();
  private activeItemAnim: { id: ItemId; actor: Actor; age: number; duration: number; mesh: THREE.Group } | null = null;

  private shotgunGroup = new THREE.Group();
  private shotgunPump!: THREE.Group;
  private shotgunFrontBarrel!: THREE.Group;
  private shotgunCutRing!: THREE.Mesh;
  private gunPumpAnim = 0; // 0..1 rack progress
  private gunRecoil = 0;
  private currentPumpSlide = 0;

  private playerTrayGroup = new THREE.Group();
  private dealerTrayGroup = new THREE.Group();
  private revealShellsGroup = new THREE.Group();
  private inspectShellGroup = new THREE.Group();
  private inspectShellBodyMat!: THREE.MeshStandardMaterial;

  private playerBox!: ItemCrate3D;
  private dealerBox!: ItemCrate3D;
  private boxGlowLight!: THREE.PointLight;
  private boxFlightGroup = new THREE.Group();
  private boxFlights: BoxFlightItem[] = [];
  private pendingRevealUids = new Set<string>();
  private boxSeq = {
    active: false,
    age: 0,
    closeAt: 0,
    sinkEnd: 0,
    openPlayed: false,
    closePlayed: false,
  };

  private itemHitboxes: THREE.Object3D[] = [];
  private gunHitbox!: THREE.Mesh;
  private itemMeshes = new Map<string, { group: THREE.Group; owner: Actor; baseY: number; id: ItemId; uid: string }>();
  private hoveredUid: string | null = null;
  private hoveredGun = false;
  private lastRaycastMs = 0;
  private raycaster = new THREE.Raycaster();

  private ejectedShells: EjectedShell[] = [];
  private particles: Particle[] = [];

  // Shared materials
  private matSteel!: THREE.MeshStandardMaterial;
  private matDarkSteel!: THREE.MeshStandardMaterial;
  private matBrass!: THREE.MeshStandardMaterial;
  private matWood!: THREE.MeshStandardMaterial;
  private matShellLive!: THREE.MeshStandardMaterial;
  private matShellBlank!: THREE.MeshStandardMaterial;
  private matBone!: THREE.MeshStandardMaterial;
  private matSmoke!: THREE.MeshBasicMaterial;
  private matSpark!: THREE.MeshBasicMaterial;
  private disposables: Array<{ dispose: () => void }> = [];

  private mouseParallaxX = 0;
  private mouseParallaxY = 0;

  constructor(container: HTMLElement, initialSnap: GameSnapshot, cb: SceneCallbacks) {
    this.container = container;
    this.snapshot = initialSnap;
    this.cb = cb;

    this.isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    container.appendChild(this.renderer.domElement);

    this.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c0e0c');
    this.scene.fog = new THREE.FogExp2('#0c0e0c', 0.065);

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(56, aspect, 0.08, 45);
    this.camera.position.set(0, 1.18, 2.28);
    _camPos.copy(this.camera.position);
    _camLook.set(0, 0.42, -0.58);
    this.camera.lookAt(_camLook);

    // Studio reflection environment for realistic blued steel, brass, and glass
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.92;
    pmrem.dispose();
    this.disposables.push(envTex);

    this.crt = new CRTMonitorCanvas(this.anisotropy);
    this.initMaterials();
    this.itemFactory = new ItemFactory3D(
      {
        steel: this.matSteel,
        darkSteel: this.matDarkSteel,
        brass: this.matBrass,
        wood: this.matWood,
        shellLive: this.matShellLive,
        shellBlank: this.matShellBlank,
      },
      this.anisotropy
    );
    this.buildLighting();
    this.buildRoom();
    this.buildTable();
    this.buildCRTMonitor();

    this.dealer = new Dealer3D(this.matSteel, this.matDarkSteel);
    this.scene.add(this.dealer.root);

    this.player = new Player3D(this.matSteel, this.matDarkSteel);
    this.scene.add(this.player.root);

    this.buildShotgun();
    this.buildInspectShell();
    this.buildItemBoxes();

    this.scene.add(this.activeItemGroup);
    this.scene.add(this.playerTrayGroup);
    this.scene.add(this.dealerTrayGroup);
    this.scene.add(this.revealShellsGroup);
    this.scene.add(this.boxFlightGroup);

    this.syncItemsFromSnapshot();
    this.syncRevealShells();
    this.crt.update(this.snapshot, 0);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.lastTime = performance.now();
    this.tick();
  }

  private initMaterials() {
    const woodTex = createWoodGrainTexture(this.anisotropy);
    this.disposables.push(woodTex);

    this.matSteel = new THREE.MeshStandardMaterial({
      color: 0xa2ada6,
      metalness: 0.78,
      roughness: 0.28,
    });
    this.matDarkSteel = new THREE.MeshStandardMaterial({
      color: 0x4b5452,
      metalness: 0.76,
      roughness: 0.32,
    });
    this.matBrass = new THREE.MeshStandardMaterial({
      color: 0xdcb455,
      metalness: 0.88,
      roughness: 0.24,
    });
    this.matWood = new THREE.MeshStandardMaterial({
      map: woodTex,
      color: 0xc27b48,
      roughness: 0.56,
      metalness: 0.06,
    });
    this.matShellLive = new THREE.MeshStandardMaterial({
      color: 0xa8251e,
      roughness: 0.38,
      metalness: 0.1,
    });
    this.matShellBlank = new THREE.MeshStandardMaterial({
      color: 0x3b687a,
      roughness: 0.42,
      metalness: 0.12,
    });
    this.matBone = new THREE.MeshStandardMaterial({
      color: 0xbcb5a6,
      roughness: 0.78,
      metalness: 0.02,
    });
    this.matSmoke = new THREE.MeshBasicMaterial({
      color: 0x9aa096,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    this.matSpark = new THREE.MeshBasicMaterial({
      color: 0xffaa38,
      transparent: true,
      opacity: 0.95,
    });

    this.disposables.push(
      this.matSteel,
      this.matDarkSteel,
      this.matBrass,
      this.matWood,
      this.matShellLive,
      this.matShellBlank,
      this.matBone,
      this.matSmoke,
      this.matSpark
    );
  }

  private buildLighting() {
    // Balanced cool basement bounce fill so dark silhouettes stay legible
    const hemi = new THREE.HemisphereLight(0x88a192, 0x282420, 1.05);
    this.scene.add(hemi);

    // Subtle rim light from behind Dealer so his shoulders & collar pop off back wall
    const rim = new THREE.DirectionalLight(0x9cb8a8, 1.15);
    rim.position.set(0.8, 2.5, -3.2);
    this.scene.add(rim);

    // Dedicated eerie front-above key light directly on Dealer's skull face & skeletal hands
    const dealerFaceLight = new THREE.PointLight(0xeae2c8, 8.5, 6.2, 1.4);
    dealerFaceLight.position.set(0.18, 1.52, -0.45);
    this.scene.add(dealerFaceLight);

    // Subtle fill aimed straight onto the center tabletop shotgun & player hands
    const gunKeyLight = new THREE.DirectionalLight(0xf7ead0, 1.25);
    gunKeyLight.position.set(0.9, 2.1, 2.0);
    this.scene.add(gunKeyLight);

    // Warm-dirty emergency red glow far back left for industrial basement atmosphere
    const redAccent = new THREE.PointLight(0xc23026, 4.5, 9.5, 1.6);
    redAccent.position.set(-2.9, 1.9, -2.8);
    this.scene.add(redAccent);

    // Overhead swinging industrial cage fluorescent lamp (Main Key Light)
    this.lampGroup.position.set(0, 3.6, -0.05);
    this.scene.add(this.lampGroup);

    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.25, 8), this.matDarkSteel);
    cord.position.y = -0.62;
    this.lampGroup.add(cord);

    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.42, 0.24, 14, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x2a2f2b,
        metalness: 0.65,
        roughness: 0.6,
        side: THREE.DoubleSide,
      })
    );
    shade.position.y = -1.28;
    this.lampGroup.add(shade);

    this.lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0xf4ecd6,
      emissive: 0xe8d9ae,
      emissiveIntensity: 3.4,
      roughness: 0.2,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), this.lampBulbMat);
    bulb.position.y = -1.33;
    this.lampGroup.add(bulb);

    this.lampLight = new THREE.SpotLight(0xefe2be, 22, 11, Math.PI * 0.34, 0.62, 1.35);
    this.lampLight.position.set(0, -1.34, 0);
    this.lampLight.target.position.set(0, -3.6, 0);
    if (!this.isSoftwareGl) {
      this.lampLight.castShadow = true;
      this.lampLight.shadow.mapSize.set(1024, 1024);
      this.lampLight.shadow.bias = -0.0005;
      this.lampLight.shadow.normalBias = 0.02;
      this.lampLight.shadow.camera.near = 0.5;
      this.lampLight.shadow.camera.far = 8;
    }
    this.lampGroup.add(this.lampLight);
    this.lampGroup.add(this.lampLight.target);

    // Muzzle flash light (off until shot fires)
    this.muzzleLight = new THREE.PointLight(0xffaa44, 0, 7.5, 1.6);
    this.muzzleLight.position.set(0, 0.4, 0);
    this.scene.add(this.muzzleLight);
  }

  private buildRoom() {
    const concreteTex = createConcreteWallTexture(this.anisotropy);
    const grateTex = createFloorGrateTexture(this.anisotropy);
    this.disposables.push(concreteTex, grateTex);

    const wallMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      roughness: 0.92,
      metalness: 0.04,
      color: 0x7b8078,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      map: grateTex,
      roughness: 0.72,
      metalness: 0.42,
      color: 0x5f645d,
    });
    this.disposables.push(wallMat, floorMat);

    // Floor below table
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.15;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Back wall behind Dealer
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(14, 6.2), wallMat);
    backWall.position.set(0, 1.85, -4.1);
    backWall.receiveShadow = true;
    this.scene.add(backWall);

    // Left / right side walls
    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(10, 6.2), wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-4.6, 1.85, -0.5);
    this.scene.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(10, 6.2), wallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(4.6, 1.85, -0.5);
    this.scene.add(rightWall);

    // Heavy industrial steel wall door silhouette behind Dealer (classic club basement room!)
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.85, 2.75, 0.14), this.matDarkSteel);
    doorFrame.position.set(2.4, 0.25, -4.02);
    this.scene.add(doorFrame);

    // Overhead pipes running across back wall
    const pipeGeo = new THREE.CylinderGeometry(0.065, 0.065, 9.2, 10);
    const pipe1 = new THREE.Mesh(pipeGeo, this.matSteel);
    pipe1.rotation.z = Math.PI / 2;
    pipe1.position.set(0, 2.45, -3.9);
    this.scene.add(pipe1);

    const pipe2 = new THREE.Mesh(pipeGeo, this.matDarkSteel);
    pipe2.rotation.z = Math.PI / 2;
    pipe2.position.set(0, 2.22, -3.86);
    this.scene.add(pipe2);

    // Subtle warning red wall beacon on left back wall
    const beaconHousing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.26, 0.14), this.matDarkSteel);
    beaconHousing.position.set(-2.9, 1.9, -4.0);
    this.scene.add(beaconHousing);
    const beaconLens = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xcc2c22 })
    );
    beaconLens.position.set(-2.9, 1.9, -3.92);
    this.scene.add(beaconLens);
  }

  private buildTable() {
    const { map, roughnessMap } = createSteelTableTexture(this.anisotropy);
    this.disposables.push(map, roughnessMap);

    const tableTopMat = new THREE.MeshStandardMaterial({
      map,
      roughnessMap,
      roughness: 0.78,
      metalness: 0.45,
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0x262b27,
      roughness: 0.56,
      metalness: 0.72,
    });
    const trayRecessMat = new THREE.MeshStandardMaterial({
      color: 0x161916,
      roughness: 0.9,
      metalness: 0.18,
    });
    this.disposables.push(tableTopMat, edgeMat, trayRecessMat);

    // Thick steel tabletop slab (top face at y = 0)
    const top = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.12, 2.15), [
      edgeMat,
      edgeMat,
      tableTopMat,
      edgeMat,
      edgeMat,
      edgeMat,
    ]);
    top.position.set(0, TABLE_Y - 0.06, 0);
    top.receiveShadow = true;
    top.castShadow = true;
    this.scene.add(top);

    // Raised outer steel lip rails
    const railH = 0.036;
    const railW = 0.06;
    const railFront = new THREE.Mesh(new THREE.BoxGeometry(3.25, railH, railW), edgeMat);
    railFront.position.set(0, railH / 2, 1.075 - railW / 2);
    const railBack = railFront.clone();
    railBack.position.z = -(1.075 - railW / 2);
    const railLeft = new THREE.Mesh(new THREE.BoxGeometry(railW, railH, 2.15), edgeMat);
    railLeft.position.set(-(1.625 - railW / 2), railH / 2, 0);
    const railRight = railLeft.clone();
    railRight.position.x = 1.625 - railW / 2;
    this.scene.add(railFront, railBack, railLeft, railRight);

    // Heavy bolted legs
    const legGeo = new THREE.BoxGeometry(0.14, 1.08, 0.14);
    const legPositions: [number, number][] = [
      [-1.42, -0.86],
      [1.42, -0.86],
      [-1.42, 0.86],
      [1.42, 0.86],
    ];
    for (const [lx, lz] of legPositions) {
      const leg = new THREE.Mesh(legGeo, edgeMat);
      leg.position.set(lx, -0.62, lz);
      this.scene.add(leg);
    }

    // 4 sunken wooden/steel item tray pads (Left & Right on both Player & Dealer sides)
    const trayGeo = new THREE.BoxGeometry(0.66, 0.016, 0.62);
    const trayCoords: [number, number][] = [
      [-1.125, 0.7],
      [1.125, 0.7],
      [-1.125, -0.7],
      [1.125, -0.7],
    ];
    for (const [tx, tz] of trayCoords) {
      const pad = new THREE.Mesh(trayGeo, trayRecessMat);
      pad.position.set(tx, 0.008, tz);
      pad.receiveShadow = true;
      this.scene.add(pad);

      // Subtle brass corner trim around each tray
      const border = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(0.68, 0.019, 0.64)),
        new THREE.LineBasicMaterial({ color: 0x4b5448 })
      );
      border.position.set(tx, 0.009, tz);
      this.scene.add(border);
    }

    // Center shotgun resting cradle mat
    const gunMat = new THREE.Mesh(
      new THREE.BoxGeometry(1.18, 0.008, 0.34),
      new THREE.MeshStandardMaterial({ color: 0x1b1e1a, roughness: 0.96, metalness: 0.05 })
    );
    gunMat.position.set(0, 0.004, 0.02);
    gunMat.receiveShadow = true;
    this.scene.add(gunMat);

    // Shell rack strip in front-center for loading preview
    const rack = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.024, 0.16), this.matDarkSteel);
    rack.position.set(0, 0.012, 0.54);
    rack.receiveShadow = true;
    this.scene.add(rack);
  }

  private buildCRTMonitor() {
    const crtGroup = new THREE.Group();
    crtGroup.position.set(-1.34, 0.02, -0.02);
    crtGroup.rotation.y = Math.PI * 0.28;

    // Angled heavy industrial stand
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.06, 0.32), this.matDarkSteel);
    base.position.y = 0.03;
    crtGroup.add(base);

    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.16), this.matDarkSteel);
    neck.position.y = 0.15;
    crtGroup.add(neck);

    // Chunky CRT housing tilted toward player
    const head = new THREE.Group();
    head.position.set(0, 0.42, 0);
    head.rotation.x = -0.14;
    crtGroup.add(head);

    const casing = new THREE.Mesh(
      new THREE.BoxGeometry(0.76, 0.5, 0.46),
      new THREE.MeshStandardMaterial({ color: 0x262925, roughness: 0.72, metalness: 0.32 })
    );
    casing.castShadow = true;
    head.add(casing);

    // Glowing phosphor display plane
    const screenMat = new THREE.MeshBasicMaterial({ map: this.crt.texture });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.4), screenMat);
    screen.position.set(0, 0, 0.232);
    head.add(screen);
    this.disposables.push(screenMat);

    // Power LED dot on bezel
    const led = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.018, 0.015),
      new THREE.MeshBasicMaterial({ color: 0x6ce37c })
    );
    led.position.set(0.28, -0.215, 0.232);
    head.add(led);

    this.scene.add(crtGroup);
  }

  private showActiveItemAnim(actor: Actor, itemId: ItemId) {
    if (this.activeItemAnim) {
      this.activeItemGroup.remove(this.activeItemAnim.mesh);
      this.activeItemAnim = null;
    }
    const mesh = this.itemFactory.create(itemId);
    mesh.scale.setScalar(actor === 'player' ? 1.55 : 1.45);
    this.activeItemGroup.add(mesh);
    this.activeItemAnim = {
      id: itemId,
      actor,
      age: 0,
      duration: itemId === 'burner_phone' ? 1.5 : 1.15,
      mesh,
    };
    if (itemId === 'cigarettes') {
      this.spawnSmoke(new THREE.Vector3(0, 0.56, actor === 'player' ? 0.78 : -0.78), 7, 0.45);
    }
    if (itemId === 'inverter') {
      this.spawnSparks(new THREE.Vector3(0, 0.48, actor === 'player' ? 0.6 : -0.6), 12);
    }
  }

  private buildShotgun() {
    this.shotgunGroup.position.set(0, 0.16, 0.04);
    this.shotgunGroup.rotation.set(0.12, Math.PI / 2, 0);
    this.shotgunGroup.scale.setScalar(1.24);
    this.scene.add(this.shotgunGroup);

    // Receiver body (high-contrast gunmetal steel)
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.1, 0.29), this.matDarkSteel);
    receiver.position.set(0, 0.02, 0);
    receiver.castShadow = true;
    this.shotgunGroup.add(receiver);

    // Ejection port recess + visible brass bolt hint
    const port = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.04, 0.11), this.matSteel);
    port.position.set(0.052, 0.028, 0.02);
    this.shotgunGroup.add(port);

    // Rear walnut wooden stock & grip
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.12, 0.42), this.matWood);
    stock.position.set(0, -0.045, -0.32);
    stock.rotation.x = 0.24;
    stock.castShadow = true;
    this.shotgunGroup.add(stock);

    // Buttplate
    const buttplate = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.135, 0.03), this.matDarkSteel);
    buttplate.position.set(0, -0.095, -0.52);
    buttplate.rotation.x = 0.24;
    this.shotgunGroup.add(buttplate);

    // Trigger guard loop
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.008, 6, 12, Math.PI), this.matDarkSteel);
    guard.rotation.y = Math.PI / 2;
    guard.rotation.x = Math.PI;
    guard.position.set(0, -0.032, -0.08);
    this.shotgunGroup.add(guard);

    // Rear barrel section (stays when sawed off!)
    const barrelRear = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.44, 14), this.matSteel);
    barrelRear.rotation.x = Math.PI / 2;
    barrelRear.position.set(0, 0.044, 0.34);
    barrelRear.castShadow = true;
    this.shotgunGroup.add(barrelRear);

    // Magazine tube beneath barrel
    const magTube = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 12), this.matDarkSteel);
    magTube.rotation.x = Math.PI / 2;
    magTube.position.set(0, -0.004, 0.32);
    this.shotgunGroup.add(magTube);

    // Jagged glowing/bright cut rim shown only when sawed off
    this.shotgunCutRing = new THREE.Mesh(
      new THREE.RingGeometry(0.015, 0.027, 14),
      new THREE.MeshBasicMaterial({ color: 0xc2c8bc, side: THREE.DoubleSide })
    );
    this.shotgunCutRing.position.set(0, 0.044, 0.562);
    this.shotgunCutRing.visible = false;
    this.shotgunGroup.add(this.shotgunCutRing);

    // Front barrel section (removed visually when Hand Saw is used!)
    this.shotgunFrontBarrel = new THREE.Group();
    const barrelFront = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.024, 0.36, 14), this.matSteel);
    barrelFront.rotation.x = Math.PI / 2;
    barrelFront.position.set(0, 0.044, 0.74);
    barrelFront.castShadow = true;
    this.shotgunFrontBarrel.add(barrelFront);

    // Perforated muzzle clamp + brass front bead sight
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.068, 0.04), this.matDarkSteel);
    clamp.position.set(0, 0.024, 0.6);
    this.shotgunFrontBarrel.add(clamp);

    const sight = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 8), this.matBrass);
    sight.position.set(0, 0.072, 0.9);
    this.shotgunFrontBarrel.add(sight);

    this.shotgunGroup.add(this.shotgunFrontBarrel);

    // Ribbed wooden pump forend that slides on rack animation!
    this.shotgunPump = new THREE.Group();
    this.shotgunPump.position.set(0, -0.008, 0.36);
    const pumpBody = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.24, 12), this.matWood);
    pumpBody.rotation.x = Math.PI / 2;
    pumpBody.castShadow = true;
    this.shotgunPump.add(pumpBody);
    for (let i = -3; i <= 3; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.039, 0.004, 6, 12), this.matDarkSteel);
      rib.position.z = i * 0.028;
      this.shotgunPump.add(rib);
    }
    this.shotgunGroup.add(this.shotgunPump);

    // Invisible generous hitbox for clicking the shotgun directly
    this.gunHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.28, 1.48),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.gunHitbox.position.set(0, 0.02, 0.16);
    this.shotgunGroup.add(this.gunHitbox);
  }

  private buildInspectShell() {
    this.inspectShellGroup.position.set(0, 0.36, 0.56);
    this.inspectShellGroup.rotation.set(0.35, 0, Math.PI / 2);
    this.inspectShellGroup.visible = false;

    this.inspectShellBodyMat = this.matShellLive.clone();
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.14, 14), this.inspectShellBodyMat);
    hull.position.y = 0.02;
    const brass = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.052, 14), this.matBrass);
    brass.position.y = -0.07;
    this.inspectShellGroup.add(hull, brass);

    // Glowing magnifying lens halo ring around inspected shell
    const glassRing = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.015, 8, 24), this.matBrass);
    glassRing.rotation.x = Math.PI / 2;
    this.inspectShellGroup.add(glassRing);

    this.scene.add(this.inspectShellGroup);
  }

  private buildItemBoxes() {
    const crateTex = createItemCrateTexture(this.anisotropy);
    this.disposables.push(crateTex);

    const sideMat = new THREE.MeshStandardMaterial({
      map: crateTex,
      roughness: 0.72,
      metalness: 0.34,
    });
    const bodyMetalMat = new THREE.MeshStandardMaterial({
      color: 0x353b30,
      roughness: 0.66,
      metalness: 0.45,
    });
    const lidMat = new THREE.MeshStandardMaterial({
      color: 0x434b3c,
      roughness: 0.62,
      metalness: 0.42,
    });
    const foamMat = new THREE.MeshStandardMaterial({
      color: 0x1a1c17,
      roughness: 0.94,
      metalness: 0.05,
    });
    this.disposables.push(sideMat, bodyMetalMat, lidMat, foamMat);

    const buildSingleCrate = (zPos: number, facingPlayer: boolean): ItemCrate3D => {
      const root = new THREE.Group();
      root.position.set(0, -0.26, zPos);
      if (!facingPlayer) root.rotation.y = Math.PI;
      root.visible = false;

      const W = 0.64;
      const H = 0.22;
      const D = 0.36;
      const T = 0.026;

      // Hollow 5-wall crate body so items clearly emerge from INSIDE
      const floor = new THREE.Mesh(new THREE.BoxGeometry(W, T, D), foamMat);
      floor.position.y = T / 2;
      root.add(floor);

      const front = new THREE.Mesh(new THREE.BoxGeometry(W, H, T), [
        bodyMetalMat,
        bodyMetalMat,
        bodyMetalMat,
        bodyMetalMat,
        sideMat,
        bodyMetalMat,
      ]);
      front.position.set(0, H / 2, D / 2 - T / 2);
      front.castShadow = true;
      root.add(front);

      const back = new THREE.Mesh(new THREE.BoxGeometry(W, H, T), bodyMetalMat);
      back.position.set(0, H / 2, -D / 2 + T / 2);
      back.castShadow = true;
      root.add(back);

      const left = new THREE.Mesh(new THREE.BoxGeometry(T, H, D - T * 2), bodyMetalMat);
      left.position.set(-W / 2 + T / 2, H / 2, 0);
      left.castShadow = true;
      root.add(left);

      const right = left.clone();
      right.position.x = W / 2 - T / 2;
      root.add(right);

      // Corner reinforcement steel brackets
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          const br = new THREE.Mesh(new THREE.BoxGeometry(0.036, H + 0.008, 0.036), this.matDarkSteel);
          br.position.set(sx * (W / 2 - 0.01), H / 2, sz * (D / 2 - 0.01));
          root.add(br);
        }
      }

      // Twin brass front snap latches
      for (const lx of [-0.18, 0.18]) {
        const latch = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.068, 0.02), this.matBrass);
        latch.position.set(lx, H - 0.022, D / 2 + 0.008);
        root.add(latch);
      }

      // Warm amber interior glow strip (brightens as lid swings open)
      const innerGlowMat = new THREE.MeshBasicMaterial({
        color: 0xffc66b,
        transparent: true,
        opacity: 0,
      });
      this.disposables.push(innerGlowMat);
      const glowPad = new THREE.Mesh(new THREE.PlaneGeometry(W - T * 2.2, D - T * 2.2), innerGlowMat);
      glowPad.rotation.x = -Math.PI / 2;
      glowPad.position.y = T + 0.006;
      root.add(glowPad);

      // Rear-hinged heavy lid
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, H, -D / 2);
      const lidSlab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.014, 0.042, D + 0.014), lidMat);
      lidSlab.position.set(0, 0.021, D / 2);
      lidSlab.castShadow = true;
      lidPivot.add(lidSlab);

      // Lid top hazard trim band
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(W - 0.08, 0.01, 0.048), this.matBrass);
      stripe.position.set(0, 0.045, D - 0.052);
      lidPivot.add(stripe);

      // Carrying handle on top of lid
      const handleBar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 0.024), this.matSteel);
      handleBar.position.set(0, 0.068, D / 2);
      lidPivot.add(handleBar);
      for (const hx of [-0.08, 0.08]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 0.024), this.matDarkSteel);
        post.position.set(hx, 0.052, D / 2);
        lidPivot.add(post);
      }

      root.add(lidPivot);
      this.scene.add(root);
      return { root, lidPivot, innerGlowMat, baseZ: zPos };
    };

    this.playerBox = buildSingleCrate(0.56, true);
    this.dealerBox = buildSingleCrate(-0.56, true);

    // Subtle warm point light illuminating items popping out of the player crate
    this.boxGlowLight = new THREE.PointLight(0xffbd5c, 0, 3.2, 1.8);
    this.boxGlowLight.position.set(0, 0.34, 0.56);
    this.scene.add(this.boxGlowLight);
  }

  private startItemBoxReveal(playerAdded: ItemInstance[], dealerAdded: ItemInstance[]) {
    // Clear any in-progress flights cleanly
    for (const f of this.boxFlights) {
      this.boxFlightGroup.remove(f.mesh);
    }
    this.boxFlights = [];
    this.pendingRevealUids.clear();

    const enqueue = (owner: Actor, items: ItemInstance[], boxZ: number) => {
      items.forEach((inst, idx) => {
        this.pendingRevealUids.add(inst.uid);
        const existing = this.itemMeshes.get(inst.uid);
        if (existing) existing.group.visible = false;

        const { x, z } = getSlotCoords(owner, inst.slot);
        const mesh = this.createItemMesh(inst.id);
        mesh.visible = false;
        const spreadX = items.length > 1 ? (idx / (items.length - 1) - 0.5) * 0.28 : 0;
        const startPos = new THREE.Vector3(spreadX, 0.08, boxZ);
        const liftPos = new THREE.Vector3(spreadX * 0.7, 0.56 + (idx % 2) * 0.06, boxZ);
        const endPos = new THREE.Vector3(x, 0.018, z);
        mesh.position.copy(startPos);
        if (owner === 'dealer') mesh.rotation.y = Math.PI;
        this.boxFlightGroup.add(mesh);

        this.boxFlights.push({
          owner,
          uid: inst.uid,
          id: inst.id,
          mesh,
          startDelay: 0.62 + idx * 0.34,
          riseDur: 0.24,
          arcDur: 0.44,
          startPos,
          liftPos,
          endPos,
          popped: false,
          landed: false,
        });
      });
    };

    enqueue('player', playerAdded, 0.56);
    enqueue('dealer', dealerAdded, -0.56);

    const maxItems = Math.max(playerAdded.length, dealerAdded.length, 1);
    const lastFinish = 0.62 + (maxItems - 1) * 0.34 + 0.24 + 0.44;
    this.boxSeq = {
      active: true,
      age: 0,
      closeAt: lastFinish + 0.14,
      sinkEnd: lastFinish + 0.72,
      openPlayed: false,
      closePlayed: false,
    };

    this.playerBox.root.visible = playerAdded.length > 0;
    this.dealerBox.root.visible = dealerAdded.length > 0;
    sound.play('box_drop');
  }

  private updateItemBoxes(dt: number) {
    if (!this.boxSeq.active) return;

    this.boxSeq.age += dt;
    const t = this.boxSeq.age;
    const { closeAt, sinkEnd } = this.boxSeq;

    // 1. Crate rise (0..0.32s) -> open pause -> sink back (closeAt+0.24 .. sinkEnd)
    let liftProgress = 1;
    if (t < 0.32) {
      const k = t / 0.32;
      liftProgress = 1 - Math.pow(1 - k, 3);
    } else if (t > closeAt + 0.24) {
      const k = Math.min(1, (t - (closeAt + 0.24)) / Math.max(0.1, sinkEnd - (closeAt + 0.24)));
      liftProgress = 1 - k * k;
    }
    const boxY = -0.26 + liftProgress * 0.26;
    this.playerBox.root.position.y = boxY;
    this.dealerBox.root.position.y = boxY;

    // 2. Hinged lid open (0.30..0.60s) & close (closeAt..closeAt+0.24s)
    let lidOpen = 0;
    if (t >= 0.3 && t < closeAt) {
      if (!this.boxSeq.openPlayed) {
        this.boxSeq.openPlayed = true;
        sound.play('box_open');
      }
      const k = Math.min(1, (t - 0.3) / 0.3);
      // Slight mechanical overshoot bounce on lid swing
      const c1 = 1.70158;
      const c3 = c1 + 1;
      lidOpen = 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
    } else if (t >= closeAt) {
      if (!this.boxSeq.closePlayed) {
        this.boxSeq.closePlayed = true;
        sound.play('box_close');
      }
      const k = Math.min(1, (t - closeAt) / 0.24);
      lidOpen = 1 - k * k;
    }
    const lidAngle = -lidOpen * Math.PI * 0.66;
    this.playerBox.lidPivot.rotation.x = lidAngle;
    this.dealerBox.lidPivot.rotation.x = lidAngle;

    // Warm interior amber glow
    const glowAmt = Math.max(0, Math.min(1, lidOpen));
    this.playerBox.innerGlowMat.opacity = glowAmt * 0.68;
    this.dealerBox.innerGlowMat.opacity = glowAmt * 0.68;
    this.boxGlowLight.intensity = glowAmt * 5.2;

    // 3. Staggered pop-out & parabolic arc flights into each tray slot
    for (let i = this.boxFlights.length - 1; i >= 0; i--) {
      const f = this.boxFlights[i];
      const localT = t - f.startDelay;
      if (localT < 0) continue;

      if (!f.popped) {
        f.popped = true;
        f.mesh.visible = true;
        sound.play('item_pop');
        this.spawnSparks(new THREE.Vector3(f.startPos.x, 0.2, f.startPos.z), 5);
      }

      if (localT < f.riseDur) {
        const k = localT / f.riseDur;
        const ease = 1 - Math.pow(1 - k, 3);
        f.mesh.position.lerpVectors(f.startPos, f.liftPos, ease);
        f.mesh.scale.setScalar(0.55 + ease * 0.68);
        f.mesh.rotation.y = (f.owner === 'dealer' ? Math.PI : 0) + ease * Math.PI * 2;
      } else if (localT < f.riseDur + f.arcDur) {
        const k = (localT - f.riseDur) / f.arcDur;
        // Quadratic Bezier arc toward exact tray slot
        const peakX = (f.liftPos.x + f.endPos.x) * 0.5;
        const peakZ = (f.liftPos.z + f.endPos.z) * 0.5;
        const peakY = Math.max(f.liftPos.y, 0.68);
        const omt = 1 - k;
        f.mesh.position.set(
          omt * omt * f.liftPos.x + 2 * omt * k * peakX + k * k * f.endPos.x,
          omt * omt * f.liftPos.y + 2 * omt * k * peakY + k * k * f.endPos.y,
          omt * omt * f.liftPos.z + 2 * omt * k * peakZ + k * k * f.endPos.z
        );
        f.mesh.scale.setScalar(1.23 - k * 0.23);
        f.mesh.rotation.y = (f.owner === 'dealer' ? Math.PI : 0) + Math.sin(k * Math.PI) * 0.4;
      } else if (!f.landed) {
        f.landed = true;
        this.boxFlightGroup.remove(f.mesh);
        this.pendingRevealUids.delete(f.uid);
        const real = this.itemMeshes.get(f.uid);
        if (real) real.group.visible = true;
        sound.play('shell_load');
        this.spawnSmoke(new THREE.Vector3(f.endPos.x, 0.06, f.endPos.z), 3, 0.22);
        this.boxFlights.splice(i, 1);
      }
    }

    // 4. Clean finish
    if (t >= sinkEnd) {
      this.boxSeq.active = false;
      this.playerBox.root.visible = false;
      this.dealerBox.root.visible = false;
      this.playerBox.innerGlowMat.opacity = 0;
      this.dealerBox.innerGlowMat.opacity = 0;
      this.boxGlowLight.intensity = 0;
      for (const f of this.boxFlights) {
        this.boxFlightGroup.remove(f.mesh);
        const real = this.itemMeshes.get(f.uid);
        if (real) real.group.visible = true;
      }
      this.boxFlights = [];
      this.pendingRevealUids.clear();
    }
  }

  private createShellMesh(type: ShellType): THREE.Group {
    const g = new THREE.Group();
    const hullMat = type === 'live' ? this.matShellLive : this.matShellBlank;
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.088, 12), hullMat);
    hull.position.y = 0.068;
    hull.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.032, 12), this.matBrass);
    rim.position.y = 0.016;
    rim.castShadow = true;
    g.add(hull, rim);
    return g;
  }

  private createItemMesh(id: ItemId): THREE.Group {
    return this.itemFactory.create(id);
  }

  private syncItemsFromSnapshot() {
    const clearGroup = (grp: THREE.Group) => {
      while (grp.children.length > 0) {
        grp.remove(grp.children[0]);
      }
    };
    clearGroup(this.playerTrayGroup);
    clearGroup(this.dealerTrayGroup);
    this.itemHitboxes = [];
    this.itemMeshes.clear();

    const mountTray = (owner: Actor, items: GameSnapshot['playerItems'], targetGroup: THREE.Group) => {
      for (const item of items) {
        const { x, z } = getSlotCoords(owner, item.slot);
        const meshGroup = this.createItemMesh(item.id);
        meshGroup.position.set(x, 0.018, z);
        if (owner === 'dealer') meshGroup.rotation.y = Math.PI;
        if (this.pendingRevealUids.has(item.uid)) {
          meshGroup.visible = false;
        }
        targetGroup.add(meshGroup);

        const hit = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, 0.24, 0.24),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        hit.position.set(0, 0.09, 0);
        hit.userData = { owner, uid: item.uid, id: item.id };
        meshGroup.add(hit);
        this.itemHitboxes.push(hit);

        this.itemMeshes.set(item.uid, { group: meshGroup, owner, baseY: 0.018, id: item.id, uid: item.uid });
      }
    };

    mountTray('player', this.snapshot.playerItems, this.playerTrayGroup);
    mountTray('dealer', this.snapshot.dealerItems, this.dealerTrayGroup);
  }

  private syncRevealShells() {
    while (this.revealShellsGroup.children.length > 0) {
      this.revealShellsGroup.remove(this.revealShellsGroup.children[0]);
    }
    const rev = this.snapshot.shellReveal;
    if (!rev) return;

    const count = rev.shells.length;
    const spacing = Math.min(0.125, 0.92 / Math.max(1, count));
    const startX = -((count - 1) * spacing) / 2;

    rev.shells.forEach((shell, idx) => {
      const m = this.createShellMesh(shell);
      m.position.set(startX + idx * spacing, 0.025, 0.54);
      m.rotation.z = (Math.random() - 0.5) * 0.05;
      this.revealShellsGroup.add(m);
    });
  }

  public updateSnapshot(next: GameSnapshot) {
    const prev = this.snapshot;
    this.snapshot = next;

    // Refresh item meshes only when inventory changed
    const invKey = (s: GameSnapshot) =>
      `${s.playerItems.map((i) => i.uid).join(',')}|${s.dealerItems.map((i) => i.uid).join(',')}`;
    if (invKey(prev) !== invKey(next)) {
      this.syncItemsFromSnapshot();
    }

    if (prev.shellReveal !== next.shellReveal) {
      this.syncRevealShells();
    }

    // Toggle sawed-off shotgun barrel visibility
    this.shotgunFrontBarrel.visible = !next.sawedOff;
    this.shotgunCutRing.visible = next.sawedOff;

    // Inspect shell floating over chamber
    if (next.inspectedCurrentShell) {
      this.inspectShellGroup.visible = true;
      this.inspectShellBodyMat.color.setHex(next.inspectedCurrentShell === 'live' ? 0xc22b22 : 0x458096);
    } else {
      this.inspectShellGroup.visible = false;
    }

    this.crt.update(next, this.elapsed);
  }

  public triggerVisualEvent(ev: SceneVisualEvent) {
    switch (ev.type) {
      case 'load_rack_step':
        this.gunPumpAnim = 0.01;
        break;
      case 'shot_fire':
        this.gunRecoil = ev.sawed ? 1.35 : 1.0;
        if (ev.shooter === 'player') {
          this.player.triggerRecoil(ev.sawed ? 1.4 : 1.0);
        }
        if (ev.shell === 'live') {
          this.muzzleFlashLife = 0.14;
          this.muzzleLight.intensity = ev.sawed ? 48 : 34;
          this.shakeStrength = Math.max(this.shakeStrength, ev.sawed ? 0.15 : 0.095);
          if (ev.target === 'dealer') {
            this.dealer.triggerHitRecoil();
          }
          // Burst of gunsmoke & orange sparks
          const origin = new THREE.Vector3(
            0,
            ev.shooter === 'player' ? 0.65 : 0.72,
            ev.target === 'dealer' ? -0.45 : 0.85
          );
          this.spawnSmoke(origin, 12, 1.3);
          this.spawnSparks(origin, 16);
        } else {
          this.shakeStrength = Math.max(this.shakeStrength, 0.025);
        }
        break;
      case 'item_use':
        this.showActiveItemAnim(ev.actor, ev.itemId);
        break;
      case 'eject_shell':
        this.gunPumpAnim = 0.01;
        this.spawnEjectedShell(ev.shell, ev.fromActor);
        break;
      case 'saw_cut':
        this.showActiveItemAnim(this.snapshot.currentActor, 'handsaw');
        this.spawnSparks(new THREE.Vector3(0, 0.25, 0.02), 24);
        this.shakeStrength = Math.max(this.shakeStrength, 0.055);
        break;
      case 'screen_shake':
        this.shakeStrength = Math.max(this.shakeStrength, ev.strength * 0.1);
        break;
      case 'item_box_reveal':
        this.startItemBoxReveal(ev.playerAdded, ev.dealerAdded);
        break;
      default:
        break;
    }
  }

  private spawnEjectedShell(shell: ShellType, fromActor: Actor) {
    const mesh = this.createShellMesh(shell);
    const startX = fromActor === 'player' ? 0.18 : -0.18;
    const startZ = fromActor === 'player' ? 0.42 : -0.42;
    mesh.position.set(startX, 0.36, startZ);
    mesh.rotation.set(Math.random(), Math.random(), Math.random());
    this.scene.add(mesh);

    this.ejectedShells.push({
      mesh,
      vel: new THREE.Vector3(
        (fromActor === 'player' ? 1 : -1) * (1.25 + Math.random() * 0.65),
        1.55 + Math.random() * 0.55,
        (Math.random() - 0.5) * 0.65
      ),
      rotVel: new THREE.Vector3(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 16
      ),
      age: 0,
      bounced: false,
    });

    // Keep max 6 ejected shells on table
    if (this.ejectedShells.length > 6) {
      const oldest = this.ejectedShells.shift()!;
      this.scene.remove(oldest.mesh);
    }
  }

  private spawnSmoke(origin: THREE.Vector3, count: number, spread: number) {
    const geo = new THREE.SphereGeometry(0.06, 6, 6);
    for (let i = 0; i < count; i++) {
      const mat = this.matSmoke.clone();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * spread,
          0.35 + Math.random() * 0.85,
          (Math.random() - 0.5) * spread
        ),
        age: 0,
        life: 0.75 + Math.random() * 0.75,
        grow: 2.2 + Math.random() * 1.8,
      });
    }
  }

  private spawnSparks(origin: THREE.Vector3, count: number) {
    const geo = new THREE.BoxGeometry(0.025, 0.025, 0.06);
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, this.matSpark);
      mesh.position.copy(origin);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 3.8,
          1.2 + Math.random() * 2.5,
          (Math.random() - 0.5) * 3.4
        ),
        age: 0,
        life: 0.25 + Math.random() * 0.25,
        grow: -1.8,
      });
    }
  }

  private getPoseTargets(pose: CameraPose) {
    switch (pose) {
      case 'menu':
        _targetPos.set(0.28, 1.16, 2.28);
        _targetLook.set(0, 0.44, -0.68);
        break;
      case 'overview':
        _targetPos.set(0, 1.14, 2.04);
        _targetLook.set(0, 0.36, -0.58);
        break;
      case 'load_view':
        _targetPos.set(0, 1.02, 1.72);
        _targetLook.set(0, 0.2, 0.16);
        break;
      case 'aim_dealer':
        _targetPos.set(0, 1.04, 1.62);
        _targetLook.set(0, 0.68, -1.32);
        break;
      case 'aim_self':
        _targetPos.set(0.2, 1.06, 1.72);
        _targetLook.set(-0.04, 0.52, 0.56);
        break;
      case 'inspect_shell':
        _targetPos.set(0, 0.88, 1.28);
        _targetLook.set(0, 0.32, 0.42);
        break;
      case 'dealer_turn':
        _targetPos.set(0, 1.12, 1.98);
        _targetLook.set(0, 0.56, -1.16);
        break;
      case 'dealer_aim_player':
        _targetPos.set(0, 1.06, 1.9);
        _targetLook.set(0, 0.68, -1.16);
        break;
      case 'dealer_aim_self':
        _targetPos.set(-0.14, 1.16, 1.94);
        _targetLook.set(0, 0.78, -1.24);
        break;
      case 'sudden_death':
        _targetPos.set(-0.18, 1.14, 2.04);
        _targetLook.set(0, 0.52, -0.84);
        break;
      case 'item_box_view':
        _targetPos.set(0, 1.42, 2.12);
        _targetLook.set(0, 0.22, -0.06);
        break;
    }
  }

  private getGunTargets(pose: CameraPose) {
    if (pose === 'aim_dealer') {
      _gunTargetPos.set(0.08, 0.64, 0.86);
      _gunTargetRot.set(0.06, Math.PI, 0);
    } else if (pose === 'aim_self') {
      _gunTargetPos.set(0.06, 0.62, 0.98);
      _gunTargetRot.set(0.68, 0.12, 0);
    } else if (pose === 'dealer_aim_player') {
      _gunTargetPos.set(0, 0.66, -0.52);
      _gunTargetRot.set(0.05, 0, 0);
    } else if (pose === 'dealer_aim_self') {
      _gunTargetPos.set(0, 0.66, -0.78);
      _gunTargetRot.set(-0.82, Math.PI, 0);
    } else if (pose === 'inspect_shell') {
      _gunTargetPos.set(0, 0.28, 0.34);
      _gunTargetRot.set(-0.18, Math.PI / 2, 0.35);
    } else {
      // Resting prominently on center mat of steel table
      _gunTargetPos.set(0, 0.16, 0.04);
      _gunTargetRot.set(0.12, Math.PI / 2, 0);
    }
  }

  private tick = () => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.elapsed += dt;

    // 1. Overhead industrial lamp gentle sway & authentic fluorescent flicker
    this.lampGroup.rotation.z = Math.sin(this.elapsed * 0.72) * 0.032;
    this.lampGroup.rotation.x = Math.cos(this.elapsed * 0.53) * 0.02;
    const flickerSeed = Math.sin(this.elapsed * 19.3) * Math.sin(this.elapsed * 7.1);
    const flickerDip = flickerSeed > 0.91 ? 0.62 : 1.0;
    const dangerTint = this.snapshot.playerDefibCut || this.snapshot.dealerDefibCut;
    this.lampLight.intensity = (dangerTint ? 18 : 22) * flickerDip;
    this.lampBulbMat.emissiveIntensity = 3.2 * flickerDip;

    // 2. Sculpted 3D Dealer & first-person 3D Player updates
    this.dealer.update(
      dt,
      this.elapsed,
      this.snapshot.dealerCuffed,
      this.snapshot.dealerEyeMode,
      this.snapshot.cameraPose
    );
    this.player.update(
      dt,
      this.elapsed,
      this.snapshot.playerCuffed,
      this.snapshot.cameraPose,
      this.currentPumpSlide
    );

    // 2b. Live 3D active item showcase animation
    if (this.activeItemAnim) {
      const a = this.activeItemAnim;
      a.age += dt;
      const t = a.age / a.duration;
      if (t >= 1) {
        this.activeItemGroup.remove(a.mesh);
        this.activeItemAnim = null;
      } else {
        const arc = Math.sin(t * Math.PI);
        const zBase = a.actor === 'player' ? 0.72 : -0.78;
        a.mesh.position.set(
          Math.sin(t * Math.PI * 2) * (a.id === 'handsaw' ? 0.14 : 0.02),
          0.18 + arc * 0.36,
          zBase + (a.id === 'adrenaline' ? -arc * 0.22 * (a.actor === 'player' ? 1 : -1) : 0)
        );
        if (a.id === 'beer') {
          a.mesh.rotation.x = -arc * 0.85 * (a.actor === 'player' ? 1 : -1);
        } else if (a.id === 'burner_phone') {
          a.mesh.rotation.z = Math.sin(a.age * 45) * 0.12;
          a.mesh.rotation.x = 0.6;
        } else if (a.id === 'handsaw') {
          a.mesh.rotation.y = Math.PI / 2;
          a.mesh.rotation.z = Math.sin(a.age * 28) * 0.2;
        } else {
          a.mesh.rotation.y = a.age * 1.4;
        }
      }
    }

    // 2c. Animated 3D supply boxes & pop-out item flights
    this.updateItemBoxes(dt);

    // 3. Smooth damped camera & subtle mouse look parallax
    this.getPoseTargets(this.snapshot.cameraPose);
    const px = this.snapshot.phase === 'menu' ? Math.sin(this.elapsed * 0.28) * 0.16 : this.mouseParallaxX * 0.14;
    const py = this.snapshot.phase === 'menu' ? Math.cos(this.elapsed * 0.22) * 0.04 : this.mouseParallaxY * 0.06;
    _targetPos.x += px;
    _targetPos.y += py;

    _camPos.x = THREE.MathUtils.damp(_camPos.x, _targetPos.x, 5.2, dt);
    _camPos.y = THREE.MathUtils.damp(_camPos.y, _targetPos.y, 5.2, dt);
    _camPos.z = THREE.MathUtils.damp(_camPos.z, _targetPos.z, 5.2, dt);
    _camLook.x = THREE.MathUtils.damp(_camLook.x, _targetLook.x, 6.0, dt);
    _camLook.y = THREE.MathUtils.damp(_camLook.y, _targetLook.y, 6.0, dt);
    _camLook.z = THREE.MathUtils.damp(_camLook.z, _targetLook.z, 6.0, dt);

    // Apply decaying camera shake
    let sx = 0;
    let sy = 0;
    if (this.shakeStrength > 0.001) {
      sx = (Math.random() - 0.5) * this.shakeStrength;
      sy = (Math.random() - 0.5) * this.shakeStrength;
      this.shakeStrength = Math.max(0, this.shakeStrength - dt * 0.36);
    }
    this.camera.position.set(_camPos.x + sx, _camPos.y + sy, _camPos.z);
    this.camera.lookAt(_camLook);

    // 4. Shotgun position, rotation, recoil & pump rack animation
    this.getGunTargets(this.snapshot.cameraPose);
    if (this.hoveredGun && this.snapshot.phase === 'player_turn') {
      _gunTargetPos.y += 0.045;
    }
    this.gunRecoil = Math.max(0, this.gunRecoil - dt * 4.5);
    const recoilZ = this.gunRecoil * 0.16;

    this.shotgunGroup.position.x = THREE.MathUtils.damp(this.shotgunGroup.position.x, _gunTargetPos.x, 7.5, dt);
    this.shotgunGroup.position.y = THREE.MathUtils.damp(this.shotgunGroup.position.y, _gunTargetPos.y, 7.5, dt);
    this.shotgunGroup.position.z = THREE.MathUtils.damp(this.shotgunGroup.position.z, _gunTargetPos.z + recoilZ * 0.25, 7.5, dt);

    this.shotgunGroup.rotation.x = THREE.MathUtils.damp(this.shotgunGroup.rotation.x, _gunTargetRot.x - this.gunRecoil * 0.32, 7.5, dt);
    this.shotgunGroup.rotation.y = THREE.MathUtils.damp(this.shotgunGroup.rotation.y, _gunTargetRot.y, 7.5, dt);
    this.shotgunGroup.rotation.z = THREE.MathUtils.damp(this.shotgunGroup.rotation.z, _gunTargetRot.z, 7.5, dt);

    if (this.gunPumpAnim > 0) {
      this.gunPumpAnim += dt * 3.8;
      this.currentPumpSlide = Math.sin(Math.min(1, this.gunPumpAnim) * Math.PI) * 0.12;
      this.shotgunPump.position.z = 0.36 - this.currentPumpSlide;
      if (this.gunPumpAnim >= 1) {
        this.gunPumpAnim = 0;
        this.currentPumpSlide = 0;
        this.shotgunPump.position.z = 0.36;
      }
    } else {
      this.currentPumpSlide = 0;
    }

    // 5. Inspect shell hover spin
    if (this.inspectShellGroup.visible) {
      this.inspectShellGroup.rotation.y += dt * 1.8;
      this.inspectShellGroup.position.y = 0.36 + Math.sin(this.elapsed * 3.2) * 0.018;
    }

    // 6. Hovered item subtle lift
    this.itemMeshes.forEach((entry) => {
      const isHovered = this.hoveredUid === entry.uid;
      const canSteal = this.snapshot.phase === 'player_steal' && entry.owner === 'dealer' && entry.id !== 'adrenaline';
      const targetY = entry.baseY + (isHovered ? 0.075 : canSteal ? 0.025 + Math.sin(this.elapsed * 5) * 0.008 : 0);
      entry.group.position.y = THREE.MathUtils.damp(entry.group.position.y, targetY, 10, dt);
    });

    // 7. Muzzle flash light decay
    if (this.muzzleFlashLife > 0) {
      this.muzzleFlashLife -= dt;
      this.muzzleLight.intensity = Math.max(0, this.muzzleFlashLife * 260);
    } else {
      this.muzzleLight.intensity = 0;
    }

    // 8. Ejected shell physics (gravity + bounce on steel table)
    for (let i = this.ejectedShells.length - 1; i >= 0; i--) {
      const es = this.ejectedShells[i];
      es.age += dt;
      if (es.age > 5.0) {
        this.scene.remove(es.mesh);
        this.ejectedShells.splice(i, 1);
        continue;
      }
      es.vel.y -= 7.2 * dt;
      es.mesh.position.addScaledVector(es.vel, dt);
      es.mesh.rotation.x += es.rotVel.x * dt;
      es.mesh.rotation.y += es.rotVel.y * dt;
      es.mesh.rotation.z += es.rotVel.z * dt;
      if (es.mesh.position.y <= 0.028) {
        es.mesh.position.y = 0.028;
        if (!es.bounced) {
          es.bounced = true;
          sound.play('shell_bounce');
          es.vel.y = Math.abs(es.vel.y) * 0.38;
          es.vel.x *= 0.45;
          es.vel.z *= 0.45;
          es.rotVel.multiplyScalar(0.45);
        } else {
          es.vel.multiplyScalar(0.75);
          es.rotVel.multiplyScalar(0.72);
        }
      }
    }

    // 9. Smoke & spark particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      p.mesh.position.addScaledVector(p.vel, dt);
      const t = p.age / p.life;
      if (p.grow > 0) {
        const s = 1 + t * p.grow;
        p.mesh.scale.setScalar(s);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.34;
      } else {
        p.vel.y -= 6.5 * dt;
        const s = Math.max(0.05, 1 - t);
        p.mesh.scale.setScalar(s);
      }
    }

    // 10. Periodic CRT blink update (for red wire-cut warning)
    if ((this.snapshot.playerDefibCut || this.snapshot.dealerDefibCut) && this.elapsed - this.crtLastDraw > 0.35) {
      this.crtLastDraw = this.elapsed;
      this.crt.update(this.snapshot, this.elapsed);
    }

    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 90);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private handleResize = () => {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private handlePointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.mouseParallaxX = _mouse.x;
    this.mouseParallaxY = _mouse.y;

    const now = performance.now();
    if (now - this.lastRaycastMs < 45) return;
    this.lastRaycastMs = now;

    if (this.snapshot.phase !== 'player_turn' && this.snapshot.phase !== 'player_steal') {
      if (this.hoveredUid) {
        this.hoveredUid = null;
        this.cb.onHoverItem(null);
      }
      if (this.hoveredGun) {
        this.hoveredGun = false;
        this.cb.onHoverGun(false);
      }
      this.renderer.domElement.style.cursor = 'default';
      return;
    }

    this.raycaster.setFromCamera(_mouse, this.camera);

    // Check items first
    const eligibleHitboxes = this.itemHitboxes.filter((h) => {
      const owner = h.userData.owner as Actor;
      if (this.snapshot.phase === 'player_steal') return owner === 'dealer';
      return owner === 'player';
    });

    const itemHits = this.raycaster.intersectObjects(eligibleHitboxes, false);
    if (itemHits.length > 0) {
      const d = itemHits[0].object.userData as { owner: Actor; uid: string; id: ItemId };
      if (this.hoveredUid !== d.uid) {
        this.hoveredUid = d.uid;
        this.cb.onHoverItem(d);
      }
      if (this.hoveredGun) {
        this.hoveredGun = false;
        this.cb.onHoverGun(false);
      }
      this.renderer.domElement.style.cursor = 'pointer';
      return;
    }

    if (this.hoveredUid) {
      this.hoveredUid = null;
      this.cb.onHoverItem(null);
    }

    // Check shotgun
    if (this.snapshot.phase === 'player_turn') {
      const gunHits = this.raycaster.intersectObject(this.gunHitbox, false);
      if (gunHits.length > 0) {
        if (!this.hoveredGun) {
          this.hoveredGun = true;
          this.cb.onHoverGun(true);
        }
        this.renderer.domElement.style.cursor = 'pointer';
        return;
      }
    }

    if (this.hoveredGun) {
      this.hoveredGun = false;
      this.cb.onHoverGun(false);
    }
    this.renderer.domElement.style.cursor = 'default';
  };

  private handlePointerDown = (e: PointerEvent) => {
    if (this.snapshot.phase !== 'player_turn' && this.snapshot.phase !== 'player_steal') return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    _mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(_mouse, this.camera);

    const eligibleHitboxes = this.itemHitboxes.filter((h) => {
      const owner = h.userData.owner as Actor;
      if (this.snapshot.phase === 'player_steal') return owner === 'dealer';
      return owner === 'player';
    });
    const itemHits = this.raycaster.intersectObjects(eligibleHitboxes, false);
    if (itemHits.length > 0) {
      const d = itemHits[0].object.userData as { owner: Actor; uid: string };
      this.cb.onClickItem(d.owner, d.uid);
      return;
    }

    if (this.snapshot.phase === 'player_turn') {
      const gunHits = this.raycaster.intersectObject(this.gunHitbox, false);
      if (gunHits.length > 0) {
        this.cb.onClickGun();
      }
    }
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
  };

  private bindEvents() {
    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);

    this.crt.dispose();
    this.itemFactory.dispose();
    this.dealer.dispose();
    this.player.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
