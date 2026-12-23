import * as THREE from 'three';
import type { GameSnapshot } from './types';

function makeSeededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createSteelTableTexture(anisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRandom(1337);

  // Grimy dark green-grey industrial steel table surface
  const baseGrad = ctx.createRadialGradient(size / 2, size / 2, 60, size / 2, size / 2, size * 0.65);
  baseGrad.addColorStop(0, '#363d35');
  baseGrad.addColorStop(0.65, '#252a25');
  baseGrad.addColorStop(1, '#151815');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Mottled grime & oil patches
  for (let i = 0; i < 220; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 18 + rand() * 88;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const dark = rand() > 0.35;
    g.addColorStop(0, dark ? `rgba(10, 11, 9, ${0.08 + rand() * 0.14})` : `rgba(82, 86, 68, ${0.05 + rand() * 0.09})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Faint rust streaks around border
  for (let i = 0; i < 45; i++) {
    const x = rand() * size;
    const y = rand() > 0.5 ? rand() * 110 : size - rand() * 110;
    const r = 15 + rand() * 45;
    const g = ctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, `rgba(92, 46, 26, ${0.12 + rand() * 0.16})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Fine surface scratches
  ctx.lineWidth = 1;
  for (let i = 0; i < 260; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 10 + rand() * 68;
    const ang = rand() * Math.PI * 2;
    ctx.strokeStyle = rand() > 0.45 ? `rgba(145, 152, 138, ${0.06 + rand() * 0.12})` : `rgba(8, 8, 8, ${0.22})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  // Painted recessed center mat border & faint chalk markings
  ctx.strokeStyle = 'rgba(130, 140, 120, 0.16)';
  ctx.lineWidth = 4;
  ctx.strokeRect(56, 56, size - 112, size - 112);

  // Center line separating Dealer / Player
  ctx.setLineDash([18, 14]);
  ctx.strokeStyle = 'rgba(160, 166, 148, 0.15)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(76, size / 2);
  ctx.lineTo(size - 76, size / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Subtle corner bolts
  const boltCoords = [
    [32, 32],
    [size - 32, 32],
    [32, size - 32],
    [size - 32, size - 32],
    [size / 2, 32],
    [size / 2, size - 32],
  ];
  for (const [bx, by] of boltCoords) {
    ctx.fillStyle = '#181a18';
    ctx.beginPath();
    ctx.arc(bx, by, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5a6157';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx - 6, by);
    ctx.lineTo(bx + 6, by);
    ctx.stroke();
  }

  // Subtle old scorch / dried stain mark near shotgun rest
  const scorch = ctx.createRadialGradient(size * 0.52, size * 0.52, 8, size * 0.52, size * 0.52, 95);
  scorch.addColorStop(0, 'rgba(20, 16, 14, 0.35)');
  scorch.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = scorch;
  ctx.fillRect(size * 0.52 - 100, size * 0.52 - 100, 200, 200);

  // Roughness map (lower roughness on scratched steel edges, rougher in grime/oil)
  const rc = document.createElement('canvas');
  rc.width = 512;
  rc.height = 512;
  const rctx = rc.getContext('2d')!;
  rctx.fillStyle = '#b4b4b4';
  rctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 180; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 10 + rand() * 48;
    const val = Math.floor(110 + rand() * 115);
    const g = rctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, `rgb(${val},${val},${val})`);
    g.addColorStop(1, 'rgba(160,160,160,0)');
    rctx.fillStyle = g;
    rctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Shiny scratch lines
  rctx.strokeStyle = 'rgb(70,70,70)';
  for (let i = 0; i < 140; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const len = 8 + rand() * 35;
    const ang = rand() * Math.PI * 2;
    rctx.beginPath();
    rctx.moveTo(x, y);
    rctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    rctx.stroke();
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;

  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = anisotropy;

  return { map, roughnessMap };
}

export function createConcreteWallTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRandom(4242);

  ctx.fillStyle = '#1b1d1b';
  ctx.fillRect(0, 0, size, size);

  // Horizontal concrete slab seams
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = 3;
  for (let y = 0; y < size; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  for (let x = 0; x < size; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  // Noise patches & moisture stains
  for (let i = 0; i < 160; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 16 + rand() * 72;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const v = 14 + Math.floor(rand() * 28);
    g.addColorStop(0, `rgba(${v}, ${v + 2}, ${v - 1}, 0.25)`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Vertical water drip streaks
  for (let i = 0; i < 32; i++) {
    const x = rand() * size;
    const h = 80 + rand() * 260;
    const g = ctx.createLinearGradient(x, 0, x, h);
    g.addColorStop(0, 'rgba(6, 7, 6, 0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 4, 0, 8 + rand() * 12, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.anisotropy = anisotropy;
  return tex;
}

export function createFloorGrateTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f100f';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#252825';
  ctx.lineWidth = 6;
  for (let i = 0; i <= size; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  // Diamond cross ticks
  ctx.strokeStyle = '#333632';
  ctx.lineWidth = 2;
  for (let x = 16; x < size; x += 32) {
    for (let y = 16; y < size; y += 32) {
      ctx.beginPath();
      ctx.moveTo(x - 6, y - 6);
      ctx.lineTo(x + 6, y + 6);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.anisotropy = anisotropy;
  return tex;
}

export function createWoodGrainTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRandom(8899);

  ctx.fillStyle = '#3a2214';
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y += 2) {
    const shade = 24 + Math.floor(Math.sin(y * 0.25) * 10 + rand() * 14);
    ctx.strokeStyle = `rgba(${shade + 32}, ${shade + 10}, ${shade - 4}, 0.45)`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(w * 0.3, y + (rand() - 0.5) * 6, w * 0.7, y + (rand() - 0.5) * 6, w, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

export function createDealerFaceTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRandom(666);

  // Dark shadowy background fading seamlessly
  ctx.fillStyle = '#0c0c0d';
  ctx.fillRect(0, 0, size, size);

  // Gaunt pale skull-like face mass
  const faceGrad = ctx.createRadialGradient(size / 2, size * 0.45, 30, size / 2, size * 0.48, 220);
  faceGrad.addColorStop(0, '#c8c3b8');
  faceGrad.addColorStop(0.55, '#8f8b80');
  faceGrad.addColorStop(0.85, '#3b3935');
  faceGrad.addColorStop(1, '#0c0c0d');
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  ctx.ellipse(size / 2, size * 0.48, 175, 220, 0, 0, Math.PI * 2);
  ctx.fill();

  // Grime & sunken cheek contours
  for (let i = 0; i < 65; i++) {
    const x = 90 + rand() * 330;
    const y = 70 + rand() * 360;
    const r = 10 + rand() * 38;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, 'rgba(18, 16, 15, 0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Deep hollowed eye sockets
  const drawSocket = (cx: number, cy: number, rx: number, ry: number) => {
    const g = ctx.createRadialGradient(cx, cy, 8, cx, cy, rx * 1.45);
    g.addColorStop(0, '#040404');
    g.addColorStop(0.62, '#0a0909');
    g.addColorStop(1, 'rgba(10,9,9,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 1.45, ry * 1.45, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  drawSocket(size * 0.34, size * 0.37, 46, 52);
  drawSocket(size * 0.66, size * 0.37, 46, 52);

  // Thin sunken nasal cavity
  ctx.fillStyle = '#0e0d0d';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.48);
  ctx.lineTo(size * 0.465, size * 0.55);
  ctx.lineTo(size * 0.535, size * 0.55);
  ctx.closePath();
  ctx.fill();

  // Wide unsettling grin slit
  ctx.fillStyle = '#050505';
  ctx.beginPath();
  ctx.moveTo(size * 0.22, size * 0.65);
  ctx.quadraticCurveTo(size * 0.5, size * 0.78, size * 0.78, size * 0.65);
  ctx.quadraticCurveTo(size * 0.5, size * 0.87, size * 0.22, size * 0.65);
  ctx.fill();

  // Jagged off-white grinning teeth
  ctx.fillStyle = '#d1cab7';
  const teethCount = 12;
  for (let i = 0; i < teethCount; i++) {
    const t = i / (teethCount - 1);
    const x = size * (0.255 + t * 0.49);
    const curveY = size * (0.685 + Math.sin(t * Math.PI) * 0.055);
    const w = 13 + rand() * 5;
    const h = 18 + Math.sin(t * Math.PI) * 10 + rand() * 4;
    ctx.fillRect(x - w / 2, curveY - h * 0.35, w - 2, h);
    ctx.strokeStyle = '#181614';
    ctx.lineWidth = 2;
    ctx.strokeRect(x - w / 2, curveY - h * 0.35, w - 2, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

export class CRTMonitorCanvas {
  public canvas: HTMLCanvasElement;
  public ctx: CanvasRenderingContext2D;
  public texture: THREE.CanvasTexture;

  constructor(anisotropy: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 512;
    this.canvas.height = 320;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = anisotropy;
  }

  public update(snap: GameSnapshot, timeSec: number) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    // Deep dark CRT phosphor background
    ctx.fillStyle = '#07110b';
    ctx.fillRect(0, 0, w, h);

    // Subtle phosphor glow
    const glow = ctx.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, w * 0.55);
    const danger = snap.playerDefibCut || snap.dealerDefibCut;
    glow.addColorStop(0, danger ? 'rgba(130, 30, 22, 0.22)' : 'rgba(58, 128, 72, 0.18)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Scanlines
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    for (let y = 0; y < h; y += 4) {
      ctx.fillRect(0, y, w, 2);
    }

    // Frame border
    ctx.strokeStyle = danger ? '#b0382e' : '#58a866';
    ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, w - 28, h - 28);

    // Top bar: Round & mode
    ctx.font = 'bold 24px "IBM Plex Mono", "Noto Sans KR", monospace';
    ctx.fillStyle = danger ? '#e06758' : '#7fe08e';
    ctx.textAlign = 'left';
    const roundText =
      snap.mode === 'double_or_nothing'
        ? `SET ${snap.doubleStreak + 1} · R${snap.round}`
        : `ROUND ${snap.round}/3`;
    ctx.fillText(roundText, 30, 50);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#c8d8b8';
    ctx.fillText(`$${snap.currentCash.toLocaleString()}`, w - 30, 50);

    // Divider
    ctx.strokeStyle = 'rgba(127, 224, 142, 0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(28, 66);
    ctx.lineTo(w - 28, 66);
    ctx.stroke();

    // Draw Actor charge bars (lightning bolt pips)
    const drawRow = (label: string, charges: number, max: number, cut: boolean, y: number, active: boolean) => {
      ctx.textAlign = 'left';
      ctx.font = 'bold 22px "IBM Plex Mono", "Noto Sans KR", monospace';
      ctx.fillStyle = active ? '#fff0b8' : cut ? '#d6453a' : '#85bd8d';
      ctx.fillText(`${active ? '▶ ' : '  '}${label}`, 30, y);

      if (cut) {
        const blink = Math.floor(timeSec * 3) % 2 === 0;
        ctx.font = 'bold 16px "IBM Plex Mono", "Noto Sans KR", monospace';
        ctx.fillStyle = blink ? '#ff4f42' : '#8f241c';
        ctx.textAlign = 'right';
        ctx.fillText('선 절단 · 회복 불가', w - 30, y - 2);
      }

      const pipStartX = 48;
      const pipW = 54;
      const pipGap = 14;
      for (let i = 0; i < max; i++) {
        const px = pipStartX + i * (pipW + pipGap);
        const py = y + 14;
        const filled = i < charges;
        const isCutZone = snap.round === 3 && i < 2;

        ctx.fillStyle = filled
          ? isCutZone && cut
            ? '#d93d32'
            : '#80eb8e'
          : 'rgba(60, 90, 68, 0.25)';
        ctx.fillRect(px, py, pipW, 34);

        ctx.strokeStyle = filled ? (isCutZone && cut ? '#ff7d70' : '#d2ffd8') : '#38543d';
        ctx.lineWidth = 2;
        ctx.strokeRect(px, py, pipW, 34);

        if (filled) {
          // Tiny lightning bolt glyph
          ctx.fillStyle = isCutZone && cut ? '#260806' : '#09210e';
          ctx.beginPath();
          ctx.moveTo(px + pipW * 0.56, py + 4);
          ctx.lineTo(px + pipW * 0.34, py + 19);
          ctx.lineTo(px + pipW * 0.5, py + 19);
          ctx.lineTo(px + pipW * 0.44, py + 30);
          ctx.lineTo(px + pipW * 0.66, py + 15);
          ctx.lineTo(px + pipW * 0.5, py + 15);
          ctx.closePath();
          ctx.fill();
        }
      }
    };

    const isDealerActive = snap.currentActor === 'dealer' && (snap.phase === 'dealer_turn' || snap.phase === 'action_anim');
    const isPlayerActive = snap.currentActor === 'player' && (snap.phase === 'player_turn' || snap.phase === 'player_aim' || snap.phase === 'player_steal');

    drawRow('DEALER', snap.dealerCharges, snap.maxCharges, snap.dealerDefibCut, 108, isDealerActive);
    drawRow(snap.playerName || 'YOU', snap.playerCharges, snap.maxCharges, snap.playerDefibCut, 206, isPlayerActive);

    // Bottom status bar: shell count remaining
    ctx.textAlign = 'center';
    ctx.font = 'bold 20px "IBM Plex Mono", "Noto Sans KR", monospace';
    ctx.fillStyle = '#a6c49e';
    ctx.fillText(`남은 탄환: ${snap.shellsRemaining}발`, w / 2, h - 26);

    this.texture.needsUpdate = true;
  }

  public dispose() {
    this.texture.dispose();
  }
}

export function createItemCrateTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRandom(2026);

  // Weathered dark olive/khaki metal supply crate base
  ctx.fillStyle = '#3d4436';
  ctx.fillRect(0, 0, w, h);

  // Subtle grime patches
  for (let i = 0; i < 90; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const r = 10 + rand() * 44;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const dark = rand() > 0.35;
    g.addColorStop(0, dark ? 'rgba(14,16,12,0.28)' : 'rgba(110,118,90,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Hazard yellow/black warning stripe band along bottom edge
  const bandY = h - 48;
  ctx.fillStyle = '#b9932e';
  ctx.fillRect(0, bandY, w, 34);
  ctx.fillStyle = '#181a15';
  for (let x = -40; x < w + 40; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, bandY + 34);
    ctx.lineTo(x + 22, bandY + 34);
    ctx.lineTo(x + 42, bandY);
    ctx.lineTo(x + 20, bandY);
    ctx.closePath();
    ctx.fill();
  }

  // Outer riveted frame border
  ctx.strokeStyle = '#20241c';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);

  // Stenciled industrial label
  ctx.fillStyle = '#d4ccb0';
  ctx.font = 'bold 54px "IBM Plex Mono", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ITEMS', w / 2, h * 0.41);

  ctx.fillStyle = '#9aa38a';
  ctx.font = 'bold 18px "IBM Plex Mono", sans-serif';
  ctx.fillText('SUPPLY · 02', w / 2, h * 0.64);

  // Corner rivets
  ctx.fillStyle = '#6f7768';
  for (const [rx, ry] of [
    [22, 22],
    [w - 22, 22],
    [22, h - 22],
    [w - 22, h - 22],
  ]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine scratches
  ctx.strokeStyle = 'rgba(180,185,170,0.16)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 45; i++) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 44, y + (rand() - 0.5) * 18);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}
