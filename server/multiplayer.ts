import crypto from 'node:crypto';
import type { WebSocket, WebSocketServer } from 'ws';
import {
  CLASSIC_ITEM_POOL,
  DOUBLE_ITEM_POOL,
  ITEM_DEFS,
  type Actor,
  type BannerMessage,
  type CameraPose,
  type GameMode,
  type GamePhase,
  type GameSnapshot,
  type ItemId,
  type ItemInstance,
  type RunSummary,
  type SceneVisualEvent,
  type ShellRevealInfo,
  type ShellType,
} from '../src/game/types.ts';

type Seat = 0 | 1;

const MAX_TRAY_SLOTS = 8;
const BASE_PRIZE = 70000;
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_RE = /^[A-Z0-9]{4,6}$/;
const MAX_ROOMS = 200;

interface SeatClient {
  seat: Seat;
  name: string;
  token: string;
  ws: WebSocket | null;
  connected: boolean;
  disconnectedAt: number | null;
  lastMsgAt: number;
  shotsFired: number;
  liveHitsTaken: number;
  hitsDealt: number;
  itemsUsed: number;
  roundsCleared: number;
}

interface RoomState {
  code: string;
  createdAt: number;
  updatedAt: number;
  mode: GameMode;
  started: boolean;
  seats: [SeatClient | null, SeatClient | null];
  runToken: number;
  timers: NodeJS.Timeout[];

  // Authoritative match state (indexed by seat 0 | 1)
  phase: GamePhase;
  round: number;
  doubleStreak: number;
  currentCash: number;
  charges: [number, number];
  maxCharges: number;
  defibCut: [boolean, boolean];
  cuffed: [boolean, boolean];
  justUncuffed: [boolean, boolean];
  sawedOff: boolean;
  turnSeat: Seat;

  shells: ShellType[];
  shellReveal: ShellRevealInfo | null;
  knownLiveTotal: number;
  knownBlankTotal: number;
  magCursor: number;

  items: [ItemInstance[], ItemInstance[]];
  inspectedForSeat: [ShellType | null, ShellType | null];
  phoneKnowledge: [Map<number, ShellType>, Map<number, ShellType>];
  phoneHintForSeat: [
    { indexFromNow: number; shell: ShellType } | null,
    { indexFromNow: number; shell: ShellType } | null,
  ];
  phoneHistory: [string[], string[]];

  lastEjectedShell: { shell: ShellType; id: number } | null;
  ejectCounter: number;
  shakeCounter: number;
  bannerCounter: number;
  banners: [BannerMessage | null, BannerMessage | null];
  damageFlash: ['none' | 'player' | 'dealer' | 'blank', 'none' | 'player' | 'dealer' | 'blank'];
  cameraPoseHost: CameraPose;
  dealerEyeMode: ['normal' | 'angry' | 'grin' | 'cuffed', 'normal' | 'angry' | 'grin' | 'cuffed'];
  isBusy: boolean;
  winnerSeat: Seat | null;
  rematchReady: [boolean, boolean];
}

export interface RoomLobbyPayload {
  code: string;
  mode: GameMode;
  mySeat: Seat;
  players: Array<{ seat: Seat; name: string; connected: boolean } | null>;
  started: boolean;
  rematchReady: [boolean, boolean];
}

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'PLAYER';
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9가-힣]/g, '')
    .slice(0, 6);
  return cleaned || 'PLAYER';
}

function sanitizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return ROOM_CODE_RE.test(code) ? code : null;
}

function generateRoomCode(existing: Map<string, RoomState>): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(4);
    for (let i = 0; i < 4; i++) {
      code += ROOM_CHARS[bytes[i] % ROOM_CHARS.length];
    }
    if (!existing.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function otherSeat(s: Seat): Seat {
  return s === 0 ? 1 : 0;
}

function seatToActor(target: Seat, viewer: Seat): Actor {
  return target === viewer ? 'player' : 'dealer';
}

function mirrorPoseForViewer(pose: CameraPose, turnSeat: Seat, viewer: Seat, phase: GamePhase): CameraPose {
  if (pose === 'load_view' || pose === 'item_box_view' || pose === 'sudden_death' || pose === 'menu') {
    return pose;
  }
  if (turnSeat === viewer) {
    if (pose === 'inspect_shell') return 'inspect_shell';
    if (pose === 'aim_dealer' || pose === 'dealer_aim_player') return 'aim_dealer';
    if (pose === 'aim_self' || pose === 'dealer_aim_self') return 'aim_self';
    if (phase === 'player_steal') return 'dealer_turn';
    return 'overview';
  }
  // Opponent's turn from viewer's perspective
  if (pose === 'aim_dealer' || pose === 'dealer_aim_player') return 'dealer_aim_player';
  if (pose === 'aim_self' || pose === 'dealer_aim_self') return 'dealer_aim_self';
  if (pose === 'inspect_shell') return 'dealer_turn';
  if (phase === 'player_turn' || phase === 'player_aim' || phase === 'player_steal' || phase === 'dealer_turn') {
    return 'dealer_turn';
  }
  return 'overview';
}

function safeSend(ws: WebSocket | null, payload: unknown) {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore broken pipe; close handler cleans up
  }
}

export class MultiplayerManager {
  private rooms = new Map<string, RoomState>();
  private socketMeta = new WeakMap<WebSocket, { roomCode: string; seat: Seat; token: string }>();
  private cleanupTimer: NodeJS.Timeout;
  private pingTimer: NodeJS.Timeout;

  constructor(private wss: WebSocketServer) {
    wss.on('connection', (ws) => this.handleConnection(ws));

    this.cleanupTimer = setInterval(() => this.pruneRooms(), 5 * 60 * 1000);
    this.pingTimer = setInterval(() => {
      for (const ws of this.wss.clients) {
        if (ws.readyState === 1) {
          try {
            ws.ping();
          } catch {
            // ignore
          }
        }
      }
    }, 25_000);
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public dispose() {
    clearInterval(this.cleanupTimer);
    clearInterval(this.pingTimer);
    for (const room of this.rooms.values()) {
      this.clearRoomTimers(room);
    }
    this.rooms.clear();
  }

  private pruneRooms() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const anyConnected = room.seats.some((s) => s?.connected);
      const maxIdle = anyConnected ? 45 * 60 * 1000 : 10 * 60 * 1000;
      if (now - room.updatedAt > maxIdle) {
        this.clearRoomTimers(room);
        this.rooms.delete(code);
      }
    }
  }

  private clearRoomTimers(room: RoomState) {
    for (const t of room.timers) clearTimeout(t);
    room.timers = [];
  }

  private wait(room: RoomState, ms: number, token: number): Promise<boolean> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        resolve(this.rooms.has(room.code) && room.runToken === token);
      }, ms);
      room.timers.push(t);
    });
  }

  private handleConnection(ws: WebSocket) {
    ws.on('message', (data) => {
      let parsed: Record<string, unknown>;
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        if (text.length > 4096) return;
        const obj = JSON.parse(text);
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
        parsed = obj as Record<string, unknown>;
      } catch {
        return;
      }

      const type = parsed.type;
      if (typeof type !== 'string') return;

      switch (type) {
        case 'create_room':
          this.onCreateRoom(ws, parsed);
          break;
        case 'join_room':
          this.onJoinRoom(ws, parsed);
          break;
        case 'leave_room':
          this.detachSocket(ws, true);
          break;
        case 'set_mode':
          this.onSetMode(ws, parsed);
          break;
        case 'start_game':
          this.onStartGame(ws);
          break;
        case 'rematch':
          this.onRematch(ws);
          break;
        case 'pick_gun':
          this.onPickGun(ws);
          break;
        case 'put_down_gun':
          this.onPutDownGun(ws);
          break;
        case 'preview_aim':
          this.onPreviewAim(ws, parsed);
          break;
        case 'fire':
          void this.onFire(ws, parsed);
          break;
        case 'use_item':
          void this.onUseItem(ws, parsed);
          break;
        case 'steal_item':
          void this.onStealItem(ws, parsed);
          break;
        default:
          break;
      }
    });

    ws.on('close', () => {
      this.detachSocket(ws, false);
    });
  }

  private getValidatedContext(ws: WebSocket): { room: RoomState; seat: Seat; client: SeatClient } | null {
    const meta = this.socketMeta.get(ws);
    if (!meta) return null;
    const room = this.rooms.get(meta.roomCode);
    if (!room) return null;
    const client = room.seats[meta.seat];
    if (!client || client.token !== meta.token || client.ws !== ws) return null;

    const now = Date.now();
    if (now - client.lastMsgAt < 40) return null;
    client.lastMsgAt = now;
    room.updatedAt = now;
    return { room, seat: meta.seat, client };
  }

  private makeSeatClient(seat: Seat, name: string, ws: WebSocket): SeatClient {
    return {
      seat,
      name,
      token: crypto.randomBytes(16).toString('hex'),
      ws,
      connected: true,
      disconnectedAt: null,
      lastMsgAt: 0,
      shotsFired: 0,
      liveHitsTaken: 0,
      hitsDealt: 0,
      itemsUsed: 0,
      roundsCleared: 0,
    };
  }

  private onCreateRoom(ws: WebSocket, msg: Record<string, unknown>) {
    this.detachSocket(ws, true);
    if (this.rooms.size >= MAX_ROOMS) {
      this.pruneRooms();
      if (this.rooms.size >= MAX_ROOMS) {
        safeSend(ws, { type: 'error', message: '현재 대기 방이 가득 찼습니다. 잠시 후 다시 시도하세요.' });
        return;
      }
    }

    const code = generateRoomCode(this.rooms);
    const name = sanitizeName(msg.name);
    const mode: GameMode = msg.mode === 'double_or_nothing' ? 'double_or_nothing' : 'classic';
    const host = this.makeSeatClient(0, name, ws);

    const room: RoomState = {
      code,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      mode,
      started: false,
      seats: [host, null],
      runToken: 0,
      timers: [],
      phase: 'menu',
      round: 1,
      doubleStreak: 0,
      currentCash: BASE_PRIZE,
      charges: [2, 2],
      maxCharges: 2,
      defibCut: [false, false],
      cuffed: [false, false],
      justUncuffed: [false, false],
      sawedOff: false,
      turnSeat: 0,
      shells: [],
      shellReveal: null,
      knownLiveTotal: 0,
      knownBlankTotal: 0,
      magCursor: 0,
      items: [[], []],
      inspectedForSeat: [null, null],
      phoneKnowledge: [new Map(), new Map()],
      phoneHintForSeat: [null, null],
      phoneHistory: [[], []],
      lastEjectedShell: null,
      ejectCounter: 0,
      shakeCounter: 0,
      bannerCounter: 0,
      banners: [null, null],
      damageFlash: ['none', 'none'],
      cameraPoseHost: 'overview',
      dealerEyeMode: ['normal', 'normal'],
      isBusy: false,
      winnerSeat: null,
      rematchReady: [false, false],
    };

    this.rooms.set(code, room);
    this.socketMeta.set(ws, { roomCode: code, seat: 0, token: host.token });

    safeSend(ws, {
      type: 'room_joined',
      roomCode: code,
      seat: 0,
      token: host.token,
      lobby: this.buildLobbyPayload(room, 0),
    });
  }

  private onJoinRoom(ws: WebSocket, msg: Record<string, unknown>) {
    const code = sanitizeRoomCode(msg.roomCode);
    if (!code) {
      safeSend(ws, { type: 'error', message: '유효한 4자리 방 코드를 입력하세요.' });
      return;
    }
    const room = this.rooms.get(code);
    if (!room) {
      safeSend(ws, { type: 'error', message: '존재하지 않거나 만료된 방 코드입니다.' });
      return;
    }

    const name = sanitizeName(msg.name);
    const reconnectToken = typeof msg.token === 'string' ? msg.token : '';

    // Check reconnect token first
    if (reconnectToken) {
      for (const s of [0, 1] as Seat[]) {
        const existing = room.seats[s];
        if (existing && existing.token === reconnectToken) {
          this.detachSocket(ws, true);
          existing.ws = ws;
          existing.connected = true;
          existing.disconnectedAt = null;
          existing.name = name || existing.name;
          room.updatedAt = Date.now();
          this.socketMeta.set(ws, { roomCode: code, seat: s, token: existing.token });
          safeSend(ws, {
            type: 'room_joined',
            roomCode: code,
            seat: s,
            token: existing.token,
            lobby: this.buildLobbyPayload(room, s),
          });
          this.broadcastLobby(room);
          if (room.started) {
            this.emitSnapshots(room);
            this.setBannerForSeat(room, otherSeat(s), `${existing.name}님이 재접속했습니다.`, 'heal');
          }
          return;
        }
      }
    }

    // Normal join into an open seat
    const openSeat: Seat | null = !room.seats[0]
      ? 0
      : !room.seats[1]
        ? 1
        : null;

    if (openSeat === null) {
      safeSend(ws, { type: 'error', message: '이미 2명이 모두 입장한 방입니다.' });
      return;
    }

    this.detachSocket(ws, true);
    const joiner = this.makeSeatClient(openSeat, name, ws);
    room.seats[openSeat] = joiner;
    room.updatedAt = Date.now();
    this.socketMeta.set(ws, { roomCode: code, seat: openSeat, token: joiner.token });

    safeSend(ws, {
      type: 'room_joined',
      roomCode: code,
      seat: openSeat,
      token: joiner.token,
      lobby: this.buildLobbyPayload(room, openSeat),
    });
    this.broadcastLobby(room);
    if (room.started) {
      this.emitSnapshots(room);
    }
  }

  private detachSocket(ws: WebSocket, explicitLeave: boolean) {
    const meta = this.socketMeta.get(ws);
    if (!meta) return;
    this.socketMeta.delete(ws);

    const room = this.rooms.get(meta.roomCode);
    if (!room) return;
    const client = room.seats[meta.seat];
    if (!client || client.token !== meta.token) return;

    client.ws = null;
    client.connected = false;
    client.disconnectedAt = Date.now();
    room.updatedAt = Date.now();

    if (explicitLeave) {
      room.seats[meta.seat] = null;
      if (room.started) {
        room.runToken++;
        this.clearRoomTimers(room);
        room.started = false;
        room.phase = 'menu';
        room.isBusy = false;
        room.rematchReady = [false, false];
      }
    }

    const other = room.seats[otherSeat(meta.seat)];
    if (other?.connected) {
      this.broadcastLobby(room);
      if (room.started) {
        this.setBannerForSeat(
          room,
          otherSeat(meta.seat),
          `${client.name}님의 연결이 잠시 끊겼습니다.`,
          'warn',
          '재접속을 기다리는 중입니다...'
        );
      } else if (explicitLeave) {
        safeSend(other.ws, { type: 'opponent_left', name: client.name });
      }
    } else if (!room.seats[0]?.connected && !room.seats[1]?.connected) {
      // Both left cleanly
      if (explicitLeave) {
        this.clearRoomTimers(room);
        this.rooms.delete(room.code);
      }
    }
  }

  private onSetMode(ws: WebSocket, msg: Record<string, unknown>) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx || ctx.seat !== 0 || ctx.room.started) return;
    const mode: GameMode = msg.mode === 'double_or_nothing' ? 'double_or_nothing' : 'classic';
    ctx.room.mode = mode;
    this.broadcastSfx(ctx.room, 'click');
    this.broadcastLobby(ctx.room);
  }

  private onStartGame(ws: WebSocket) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx || ctx.seat !== 0 || ctx.room.started) return;
    const { room } = ctx;
    if (!room.seats[0]?.connected || !room.seats[1]?.connected) {
      safeSend(ws, { type: 'error', message: '상대 플레이어가 입장하면 시작할 수 있습니다.' });
      return;
    }

    this.broadcastSfx(room, 'waiver_stamp');
    this.broadcastEvent(room, { type: 'waiver_stamp' });
    this.resetMatchStats(room);
    room.started = true;
    room.runToken++;
    this.clearRoomTimers(room);
    room.doubleStreak = 0;
    room.currentCash = BASE_PRIZE;
    room.winnerSeat = null;
    room.rematchReady = [false, false];
    this.broadcastLobby(room);
    void this.startRound(room, 1, room.runToken);
  }

  private onRematch(ws: WebSocket) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (room.phase !== 'victory' && room.phase !== 'gameover') return;
    if (!room.seats[0]?.connected || !room.seats[1]?.connected) {
      safeSend(ws, { type: 'error', message: '상대 플레이어가 아직 접속해 있지 않습니다.' });
      return;
    }

    room.rematchReady[seat] = true;
    this.broadcastLobby(room);

    if (room.rematchReady[0] && room.rematchReady[1]) {
      this.broadcastSfx(room, 'waiver_stamp');
      this.resetMatchStats(room);
      room.runToken++;
      this.clearRoomTimers(room);
      room.winnerSeat = null;
      room.rematchReady = [false, false];
      room.doubleStreak = 0;
      room.currentCash = BASE_PRIZE;
      void this.startRound(room, 1, room.runToken);
    } else {
      const opp = otherSeat(seat);
      this.setBannerForSeat(room, opp, `${ctx.client.name}님이 재대결을 요청했습니다.`, 'warn');
      this.setBannerForSeat(room, seat, '상대방의 재대결 수락을 기다리는 중...', 'neutral');
    }
  }

  private resetMatchStats(room: RoomState) {
    for (const c of room.seats) {
      if (!c) continue;
      c.shotsFired = 0;
      c.liveHitsTaken = 0;
      c.hitsDealt = 0;
      c.itemsUsed = 0;
      c.roundsCleared = 0;
    }
  }

  private onPickGun(ws: WebSocket) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (!room.started || room.isBusy || room.turnSeat !== seat || room.phase !== 'player_turn') return;

    room.phase = 'player_aim';
    room.cameraPoseHost = 'aim_dealer';
    this.broadcastSfx(room, 'pickup_gun');
    this.setBannerForSeat(room, seat, '누구에게 쏘시겠습니까?', 'warn', '공포탄으로 자신을 쏘면 턴이 유지됩니다.');
    this.setBannerForSeat(
      room,
      otherSeat(seat),
      `${ctx.client.name}이(가) 산탄총을 들었습니다...`,
      'dealer'
    );
  }

  private onPutDownGun(ws: WebSocket) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (!room.started || room.isBusy || room.turnSeat !== seat) return;

    if (room.phase === 'player_aim') {
      room.phase = 'player_turn';
      room.cameraPoseHost = 'overview';
      this.broadcastSfx(room, 'putdown_gun');
      this.setBannerForSeat(room, seat, '당신의 턴', 'neutral');
      this.setBannerForSeat(room, otherSeat(seat), `${ctx.client.name}의 턴...`, 'dealer');
    } else if (room.phase === 'player_steal') {
      room.phase = 'player_turn';
      room.cameraPoseHost = 'overview';
      this.broadcastSfx(room, 'click');
      this.setBannerForSeat(room, seat, '강탈 취소', 'neutral');
    }
  }

  private onPreviewAim(ws: WebSocket, msg: Record<string, unknown>) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (!room.started || room.isBusy || room.turnSeat !== seat || room.phase !== 'player_aim') return;
    const targetActor = msg.target === 'player' ? 'player' : 'dealer';
    room.cameraPoseHost = targetActor === 'dealer' ? 'aim_dealer' : 'aim_self';
    this.emitSnapshots(room);
  }

  private async onFire(ws: WebSocket, msg: Record<string, unknown>) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (!room.started || room.isBusy || room.turnSeat !== seat) return;
    if (room.phase !== 'player_aim' && room.phase !== 'player_turn') return;

    const targetSeat: Seat = msg.target === 'player' ? seat : otherSeat(seat);
    room.isBusy = true;
    room.phase = 'action_anim';
    await this.executeShot(room, seat, targetSeat, room.runToken);
  }

  private async onUseItem(ws: WebSocket, msg: Record<string, unknown>) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx) return;
    const { room, seat, client } = ctx;
    if (!room.started || room.isBusy || room.turnSeat !== seat || room.phase !== 'player_turn') return;
    const itemUid = typeof msg.uid === 'string' ? msg.uid : '';
    if (!itemUid) return;

    const tray = room.items[seat];
    const idx = tray.findIndex((i) => i.uid === itemUid);
    if (idx === -1) return;
    const item = tray[idx];
    const opp = otherSeat(seat);

    if (item.id === 'handcuffs' && (room.cuffed[opp] || room.justUncuffed[opp])) {
      safeSend(ws, { type: 'sfx', name: 'hover' });
      this.setBannerForSeat(
        room,
        seat,
        '수갑을 지금은 사용할 수 없습니다.',
        'warn',
        room.cuffed[opp] ? '상대에게 이미 수갑이 채워져 있습니다.' : '방금 풀린 상대는 연속 구속할 수 없습니다.'
      );
      return;
    }
    if (item.id === 'handsaw' && room.sawedOff) {
      safeSend(ws, { type: 'sfx', name: 'hover' });
      this.setBannerForSeat(room, seat, '총열이 이미 잘려 있습니다!', 'warn');
      return;
    }
    if (item.id === 'adrenaline') {
      const stealable = room.items[opp].filter((i) => {
        if (i.id === 'adrenaline') return false;
        if (i.id === 'handcuffs' && (room.cuffed[opp] || room.justUncuffed[opp])) return false;
        if (i.id === 'handsaw' && room.sawedOff) return false;
        return true;
      });
      if (stealable.length === 0) {
        safeSend(ws, { type: 'sfx', name: 'hover' });
        this.setBannerForSeat(room, seat, '상대에게 훔칠 수 있는 아이템이 없습니다.', 'warn');
        return;
      }
      tray.splice(idx, 1);
      client.itemsUsed += 1;
      this.broadcastSfx(room, 'adrenaline');
      this.broadcastEventForSource(room, seat, (actor) => ({
        type: 'item_use',
        actor,
        itemId: 'adrenaline',
        slot: item.slot,
      }));
      room.phase = 'player_steal';
      room.cameraPoseHost = 'dealer_turn';
      this.setBannerForSeat(room, seat, '강탈할 상대의 아이템을 선택하세요!', 'warn', '아드레날린 제외 즉시 사용됩니다.');
      this.setBannerForSeat(room, opp, `${client.name}이(가) 아드레날린을 사용했습니다!`, 'live');
      return;
    }

    room.isBusy = true;
    tray.splice(idx, 1);
    client.itemsUsed += 1;
    await this.applyItemEffect(room, seat, item.id, item.slot, room.runToken);
  }

  private async onStealItem(ws: WebSocket, msg: Record<string, unknown>) {
    const ctx = this.getValidatedContext(ws);
    if (!ctx) return;
    const { room, seat, client } = ctx;
    if (!room.started || room.isBusy || room.turnSeat !== seat || room.phase !== 'player_steal') return;
    const targetUid = typeof msg.uid === 'string' ? msg.uid : '';
    if (!targetUid) return;

    const opp = otherSeat(seat);
    const idx = room.items[opp].findIndex((i) => i.uid === targetUid);
    if (idx === -1) return;
    const item = room.items[opp][idx];
    if (item.id === 'adrenaline') return;
    if (item.id === 'handcuffs' && (room.cuffed[opp] || room.justUncuffed[opp])) return;
    if (item.id === 'handsaw' && room.sawedOff) return;

    room.isBusy = true;
    room.items[opp].splice(idx, 1);
    this.setBannerForSeat(room, opp, `${client.name}이(가) 당신의 [${ITEM_DEFS[item.id].name}]을(를) 강탈했습니다!`, 'live');
    await this.applyItemEffect(room, seat, item.id, item.slot, room.runToken);
  }

  private buildLobbyPayload(room: RoomState, mySeat: Seat): RoomLobbyPayload {
    return {
      code: room.code,
      mode: room.mode,
      mySeat,
      players: [
        room.seats[0] ? { seat: 0, name: room.seats[0].name, connected: room.seats[0].connected } : null,
        room.seats[1] ? { seat: 1, name: room.seats[1].name, connected: room.seats[1].connected } : null,
      ],
      started: room.started,
      rematchReady: [room.rematchReady[0], room.rematchReady[1]],
    };
  }

  private broadcastLobby(room: RoomState) {
    for (const s of [0, 1] as Seat[]) {
      const c = room.seats[s];
      if (c?.connected) {
        safeSend(c.ws, {
          type: 'lobby_update',
          lobby: this.buildLobbyPayload(room, s),
        });
      }
    }
  }

  private broadcastSfx(room: RoomState, name: string) {
    for (const s of [0, 1] as Seat[]) {
      safeSend(room.seats[s]?.ws ?? null, { type: 'sfx', name });
    }
  }

  private broadcastEvent(room: RoomState, event: SceneVisualEvent) {
    for (const s of [0, 1] as Seat[]) {
      safeSend(room.seats[s]?.ws ?? null, { type: 'visual_event', event });
    }
  }

  private broadcastEventForSource(
    room: RoomState,
    sourceSeat: Seat,
    makeEvent: (actor: Actor, otherActor: Actor) => SceneVisualEvent
  ) {
    for (const viewer of [0, 1] as Seat[]) {
      const actor = seatToActor(sourceSeat, viewer);
      const otherActor = actor === 'player' ? 'dealer' : 'player';
      safeSend(room.seats[viewer]?.ws ?? null, {
        type: 'visual_event',
        event: makeEvent(actor, otherActor),
      });
    }
  }

  private setBannerBoth(
    room: RoomState,
    text: string,
    tone: BannerMessage['tone'] = 'neutral',
    subtext?: string
  ) {
    const id = ++room.bannerCounter;
    room.banners[0] = { id, text, tone, subtext };
    room.banners[1] = { id, text, tone, subtext };
    this.emitSnapshots(room);
  }

  private setBannerForSeat(
    room: RoomState,
    seat: Seat,
    text: string,
    tone: BannerMessage['tone'] = 'neutral',
    subtext?: string
  ) {
    room.banners[seat] = { id: ++room.bannerCounter, text, tone, subtext };
    this.emitSnapshots(room);
  }

  private flashSeat(room: RoomState, seat: Seat, kind: 'player' | 'dealer' | 'blank') {
    room.damageFlash[seat] = kind;
    this.emitSnapshots(room);
    const t = setTimeout(() => {
      if (this.rooms.has(room.code) && room.damageFlash[seat] === kind) {
        room.damageFlash[seat] = 'none';
        this.emitSnapshots(room);
      }
    }, kind === 'blank' ? 220 : 420);
    room.timers.push(t);
  }

  private buildSnapshotForSeat(room: RoomState, viewer: Seat): GameSnapshot {
    const opp = otherSeat(viewer);
    const me = room.seats[viewer];
    const opponent = room.seats[opp];

    let viewPhase: GamePhase = room.phase;
    if (room.phase === 'victory' || room.phase === 'gameover') {
      viewPhase = room.winnerSeat === viewer ? 'victory' : 'gameover';
    } else if (room.turnSeat !== viewer) {
      if (room.phase === 'player_turn' || room.phase === 'player_aim' || room.phase === 'player_steal') {
        viewPhase = 'dealer_turn';
      }
    }

    let runSummary: RunSummary | null = null;
    if ((room.phase === 'victory' || room.phase === 'gameover') && me) {
      const won = room.winnerSeat === viewer;
      runSummary = {
        won,
        cashedOut: false,
        mode: room.mode,
        cashEarned: won ? room.currentCash : 0,
        shotsFired: me.shotsFired,
        liveHitsTaken: me.liveHitsTaken,
        dealerHitsDealt: me.hitsDealt,
        itemsUsed: me.itemsUsed,
        roundsCleared: me.roundsCleared,
        doubleStreak: room.doubleStreak,
      };
    }

    return {
      mode: room.mode,
      phase: viewPhase,
      round: room.round,
      doubleStreak: room.doubleStreak,
      currentCash: room.currentCash,
      playerName: me?.name || 'YOU',
      playerCharges: room.charges[viewer],
      dealerCharges: room.charges[opp],
      maxCharges: room.maxCharges,
      playerDefibCut: room.defibCut[viewer],
      dealerDefibCut: room.defibCut[opp],
      playerCuffed: room.cuffed[viewer],
      dealerCuffed: room.cuffed[opp],
      playerJustUncuffed: room.justUncuffed[viewer],
      dealerJustUncuffed: room.justUncuffed[opp],
      sawedOff: room.sawedOff,
      currentActor: seatToActor(room.turnSeat, viewer),
      shellsRemaining: room.shells.length,
      shellReveal: room.shellReveal,
      knownLiveTotal: room.knownLiveTotal,
      knownBlankTotal: room.knownBlankTotal,
      playerItems: [...room.items[viewer]],
      dealerItems: [...room.items[opp]],
      // STRICT hidden info isolation!
      inspectedCurrentShell: room.inspectedForSeat[viewer],
      burnerPhoneHint: room.phoneHintForSeat[viewer],
      lastEjectedShell: room.lastEjectedShell,
      banner: room.banners[viewer],
      hoveredItem: null,
      hoveredGun: false,
      muted: false,
      isBusy: room.isBusy || room.turnSeat !== viewer,
      cameraPose: mirrorPoseForViewer(room.cameraPoseHost, room.turnSeat, viewer, room.phase),
      damageFlash: room.damageFlash[viewer],
      runSummary,
      stats: {
        playerName: me?.name || 'PLAYER',
        classicWins: 0,
        bestCash: 0,
        totalRuns: 0,
        totalShotsFired: me?.shotsFired || 0,
      },
      phoneHistory: [...room.phoneHistory[viewer]],
      screenShakeId: room.shakeCounter,
      dealerEyeMode: room.dealerEyeMode[viewer],
    };
  }

  private emitSnapshots(room: RoomState) {
    for (const viewer of [0, 1] as Seat[]) {
      const c = room.seats[viewer];
      if (!c?.connected) continue;
      safeSend(c.ws, {
        type: 'snapshot',
        snapshot: this.buildSnapshotForSeat(room, viewer),
        opponentName: room.seats[otherSeat(viewer)]?.name || '상대방',
        rematchReady: [room.rematchReady[0], room.rematchReady[1]],
      });
    }
  }

  private getItemsPerLoad(room: RoomState): number {
    if (room.mode === 'double_or_nothing') return 2 + crypto.randomInt(0, 3);
    if (room.round === 1) return 0;
    if (room.round === 2) return 2;
    return 4;
  }

  private pickItemForTray(room: RoomState, tray: ItemInstance[]): ItemId {
    const pool = room.mode === 'double_or_nothing' ? DOUBLE_ITEM_POOL : CLASSIC_ITEM_POOL;
    for (let attempt = 0; attempt < 24; attempt++) {
      const candidate = pool[crypto.randomInt(0, pool.length)];
      const maxCap = ITEM_DEFS[candidate].maxPerTray;
      if (maxCap !== undefined && tray.filter((i) => i.id === candidate).length >= maxCap) {
        continue;
      }
      if (candidate === 'adrenaline' && tray.filter((i) => i.id === 'adrenaline').length >= 2) {
        continue;
      }
      return candidate;
    }
    return 'magnifying_glass';
  }

  private dealItems(room: RoomState, seat: Seat, count: number): ItemInstance[] {
    const tray = room.items[seat];
    const added: ItemInstance[] = [];
    const usedSlots = new Set(tray.map((i) => i.slot));
    const freeSlots: number[] = [];
    for (let s = 0; s < MAX_TRAY_SLOTS; s++) {
      if (!usedSlots.has(s)) freeSlots.push(s);
    }
    for (let i = 0; i < count && freeSlots.length > 0; i++) {
      const slot = freeSlots.shift()!;
      const id = this.pickItemForTray(room, tray);
      const inst: ItemInstance = { uid: uid(id), id, slot };
      tray.push(inst);
      added.push(inst);
    }
    return added;
  }

  private generateShellBatch(room: RoomState): ShellType[] {
    let live = 1;
    let blank = 1;
    if (room.mode === 'double_or_nothing') {
      const total = 2 + crypto.randomInt(0, 7);
      live = Math.max(1, Math.min(total - 1, Math.round(total * (0.35 + Math.random() * 0.3))));
      blank = total - live;
    } else if (room.round === 1) {
      const presets: [number, number][] = [
        [1, 2],
        [2, 1],
        [2, 2],
        [3, 2],
      ];
      [live, blank] = presets[crypto.randomInt(0, presets.length)];
    } else if (room.round === 2) {
      const presets: [number, number][] = [
        [2, 2],
        [3, 2],
        [2, 3],
        [3, 3],
        [4, 2],
      ];
      [live, blank] = presets[crypto.randomInt(0, presets.length)];
    } else {
      const presets: [number, number][] = [
        [3, 2],
        [3, 3],
        [4, 2],
        [4, 3],
        [4, 4],
      ];
      [live, blank] = presets[crypto.randomInt(0, presets.length)];
    }

    const ordered: ShellType[] = [];
    for (let i = 0; i < live; i++) ordered.push('live');
    for (let i = 0; i < blank; i++) ordered.push('blank');
    return ordered;
  }

  private async startRound(room: RoomState, roundNum: number, token: number) {
    room.round = roundNum;
    room.isBusy = true;
    room.phase = 'round_intro';
    room.cuffed = [false, false];
    room.justUncuffed = [false, false];
    room.sawedOff = false;
    room.defibCut = [false, false];
    room.items = [[], []];
    room.shells = [];
    room.shellReveal = null;
    room.inspectedForSeat = [null, null];
    room.phoneHintForSeat = [null, null];
    room.phoneKnowledge = [new Map(), new Map()];
    room.phoneHistory = [[], []];
    room.dealerEyeMode = ['normal', 'normal'];

    if (room.mode === 'double_or_nothing') {
      const hp = 2 + crypto.randomInt(0, 3);
      room.maxCharges = hp;
      room.charges = [hp, hp];
    } else {
      room.maxCharges = roundNum === 1 ? 2 : roundNum === 2 ? 4 : 6;
      room.charges = [room.maxCharges, room.maxCharges];
    }

    room.cameraPoseHost = roundNum === 3 ? 'sudden_death' : 'overview';
    const subtitle =
      room.mode === 'double_or_nothing'
        ? `확장 아이템 전체 활성화 · 실시간 1대1 대전`
        : roundNum === 1
          ? '충전량 2 · 기본 라운드 (아이템 없음)'
          : roundNum === 2
            ? '충전량 4 · 아이템 상자 배급 시작!'
            : '충전량 6 · 서든 데스 (체력 2 이하 시 선 절단!)';

    this.setBannerBoth(room, `ROUND ${roundNum}`, roundNum === 3 ? 'warn' : 'neutral', subtitle);
    this.broadcastSfx(room, 'defib');

    if (!(await this.wait(room, 1950, token))) return;
    await this.loadNewMagazine(room, token, true);
  }

  private async loadNewMagazine(room: RoomState, token: number, isFirstLoadOfRound: boolean) {
    room.isBusy = true;
    room.inspectedForSeat = [null, null];
    room.phoneHintForSeat = [null, null];
    room.phoneKnowledge = [new Map(), new Map()];
    room.magCursor = 0;
    room.sawedOff = false;

    const itemCount = this.getItemsPerLoad(room);
    if (itemCount > 0) {
      const added0 = this.dealItems(room, 0, itemCount);
      const added1 = this.dealItems(room, 1, itemCount);
      if (added0.length > 0 || added1.length > 0) {
        room.cameraPoseHost = 'item_box_view';
        for (const viewer of [0, 1] as Seat[]) {
          const opp = otherSeat(viewer);
          safeSend(room.seats[viewer]?.ws ?? null, {
            type: 'visual_event',
            event: {
              type: 'item_box_reveal',
              playerAdded: viewer === 0 ? added0 : added1,
              dealerAdded: opp === 0 ? added0 : added1,
            },
          });
        }
        this.setBannerBoth(
          room,
          `아이템 ${itemCount}개씩 배급`,
          'neutral',
          isFirstLoadOfRound ? '상자가 열리며 양쪽 테이블로 배치됩니다.' : '탄창 소진으로 추가 상자가 열립니다.'
        );
        const maxAdded = Math.max(added0.length, added1.length);
        const boxMs = Math.max(2550, 1550 + maxAdded * 420);
        if (!(await this.wait(room, boxMs, token))) return;
      }
    }

    const ordered = this.generateShellBatch(room);
    const liveCount = ordered.filter((s) => s === 'live').length;
    const blankCount = ordered.length - liveCount;
    room.knownLiveTotal = liveCount;
    room.knownBlankTotal = blankCount;
    room.shellReveal = { shells: ordered, liveCount, blankCount };
    room.shells = shuffle(ordered);

    room.phase = 'loading_show';
    room.cameraPoseHost = 'load_view';
    this.setBannerBoth(room, `실탄 ${liveCount}발 · 공포탄 ${blankCount}발`, 'neutral', '무작위 순서로 약실에 장전됩니다.');
    this.broadcastSfx(room, 'shell_load');
    if (!(await this.wait(room, 2100, token))) return;

    room.phase = 'loading_rack';
    room.shellReveal = null;
    this.setBannerBoth(room, '장전 중...', 'neutral');
    for (let i = 0; i < room.shells.length; i++) {
      this.broadcastSfx(room, 'shell_load');
      this.broadcastEvent(room, { type: 'load_rack_step', index: i, total: room.shells.length });
      if (!(await this.wait(room, 240, token))) return;
    }

    this.broadcastSfx(room, 'rack');
    if (!(await this.wait(room, 520, token))) return;

    room.justUncuffed = [false, false];
    await this.beginSeatTurn(room, 0, token);
  }

  private async beginSeatTurn(room: RoomState, seat: Seat, token: number) {
    room.turnSeat = seat;
    room.inspectedForSeat = [null, null];
    room.sawedOff = false;
    const opp = otherSeat(seat);
    const name = room.seats[seat]?.name || '상대방';

    if (room.cuffed[seat]) {
      room.cuffed[seat] = false;
      room.justUncuffed[seat] = true;
      room.dealerEyeMode[opp] = 'normal';
      this.broadcastEventForSource(room, seat, (actor) => ({ type: 'cuff_break', target: actor }));
      this.broadcastSfx(room, 'handcuffs');
      this.setBannerForSeat(room, seat, '수갑 때문에 턴을 건너뜁니다!', 'warn');
      this.setBannerForSeat(room, opp, `${name}이(가) 수갑에 묶여 턴을 건너뜁니다.`, 'blank', '당신의 연속 턴입니다!');
      if (!(await this.wait(room, 1450, token))) return;
      await this.beginSeatTurn(room, opp, token);
      return;
    }

    room.isBusy = false;
    room.phase = 'player_turn';
    room.cameraPoseHost = 'overview';
    room.dealerEyeMode[seat] = room.cuffed[opp] ? 'cuffed' : 'normal';
    room.dealerEyeMode[opp] = room.cuffed[seat] ? 'cuffed' : 'normal';

    const phoneHit = room.phoneKnowledge[seat].get(room.magCursor);
    if (phoneHit) {
      room.phoneHintForSeat[seat] = { indexFromNow: 1, shell: phoneHit };
    }

    this.setBannerForSeat(room, seat, '당신의 턴', 'neutral', '총을 들거나 아이템을 사용하세요.');
    this.setBannerForSeat(room, opp, `${name}의 턴...`, 'dealer');
  }

  private async applyItemEffect(room: RoomState, actorSeat: Seat, itemId: ItemId, slot: number, token: number) {
    const opp = otherSeat(actorSeat);
    const actorName = room.seats[actorSeat]?.name || '상대방';
    room.phase = 'action_anim';

    switch (itemId) {
      case 'magnifying_glass': {
        this.broadcastSfx(room, 'magnify');
        const current = room.shells[0];
        this.broadcastEventForSource(room, actorSeat, (actor) => ({
          type: 'item_use',
          actor,
          itemId,
          slot,
        }));
        // Only reveal the shell to actorSeat!
        room.inspectedForSeat[actorSeat] = current;
        room.cameraPoseHost = 'inspect_shell';
        this.setBannerForSeat(
          room,
          actorSeat,
          current === 'live' ? '현재 탄환: 실탄 (LIVE)' : '현재 탄환: 공포탄 (BLANK)',
          current === 'live' ? 'live' : 'blank',
          '상대는 결과를 볼 수 없습니다.'
        );
        this.setBannerForSeat(room, opp, `${actorName}이(가) 돋보기로 약실을 확인합니다.`, 'dealer');
        if (!(await this.wait(room, 1650, token))) return;
        room.cameraPoseHost = 'overview';
        room.inspectedForSeat[actorSeat] = null;
        break;
      }

      case 'cigarettes': {
        this.broadcastSfx(room, 'cigarette');
        this.broadcastEventForSource(room, actorSeat, (actor) => ({ type: 'item_use', actor, itemId, slot }));
        if (room.defibCut[actorSeat]) {
          this.setBannerForSeat(room, actorSeat, '제세동기 선이 끊겨 회복되지 않았습니다.', 'warn');
          this.setBannerForSeat(room, opp, `${actorName}은(는) 선이 절단되어 회복 불가입니다.`, 'dealer');
        } else {
          room.charges[actorSeat] = Math.min(room.maxCharges, room.charges[actorSeat] + 1);
          this.setBannerForSeat(room, actorSeat, '담배 한 개비 · 충전량 +1', 'heal');
          this.setBannerForSeat(room, opp, `${actorName}이(가) 담배를 피워 +1 회복했습니다.`, 'dealer');
        }
        if (!(await this.wait(room, 1400, token))) return;
        break;
      }

      case 'beer': {
        this.broadcastSfx(room, 'beer');
        this.broadcastEventForSource(room, actorSeat, (actor) => ({ type: 'item_use', actor, itemId, slot }));
        if (!(await this.wait(room, 480, token))) return;
        const ejected = room.shells.shift();
        if (ejected) {
          room.magCursor += 1;
          room.inspectedForSeat = [null, null];
          room.phoneHintForSeat = [null, null];
          if (ejected === 'live') room.knownLiveTotal = Math.max(0, room.knownLiveTotal - 1);
          else room.knownBlankTotal = Math.max(0, room.knownBlankTotal - 1);
          room.lastEjectedShell = { shell: ejected, id: ++room.ejectCounter };
          this.broadcastSfx(room, 'rack');
          this.broadcastEventForSource(room, actorSeat, (actor) => ({
            type: 'eject_shell',
            shell: ejected,
            fromActor: actor,
          }));
          this.setBannerBoth(
            room,
            `배출된 탄환: ${ejected === 'live' ? '실탄!' : '공포탄'}`,
            ejected === 'live' ? 'live' : 'blank',
            `${actorName}이(가) 맥주로 탄환을 뺐습니다.`
          );
          if (!(await this.wait(room, 1500, token))) return;
        }
        if (room.shells.length === 0) {
          await this.loadNewMagazine(room, token, false);
          return;
        }
        break;
      }

      case 'handcuffs': {
        this.broadcastSfx(room, 'handcuffs');
        room.cuffed[opp] = true;
        room.dealerEyeMode[actorSeat] = 'cuffed';
        this.broadcastEventForSource(room, opp, (actor) => ({ type: 'cuff_apply', target: actor }));
        this.setBannerForSeat(room, actorSeat, `${room.seats[opp]?.name || '상대'}에게 수갑을 채웠습니다!`, 'heal', '상대의 다음 턴을 건너뜁니다.');
        this.setBannerForSeat(room, opp, `${actorName}이(가) 당신에게 수갑을 채웠습니다!`, 'live', '다음 턴을 건너뛰게 됩니다.');
        if (!(await this.wait(room, 1350, token))) return;
        break;
      }

      case 'handsaw': {
        this.broadcastSfx(room, 'handsaw');
        room.sawedOff = true;
        this.broadcastEvent(room, { type: 'saw_cut' });
        this.setBannerBoth(room, `${actorName} 총열 절단! (다음 발사 2 데미지)`, 'warn');
        if (!(await this.wait(room, 1450, token))) return;
        break;
      }

      case 'inverter': {
        this.broadcastSfx(room, 'inverter');
        if (room.shells.length > 0) {
          const oldShell = room.shells[0];
          const newShell: ShellType = oldShell === 'live' ? 'blank' : 'live';
          room.shells[0] = newShell;
          if (oldShell === 'live') {
            room.knownLiveTotal = Math.max(0, room.knownLiveTotal - 1);
            room.knownBlankTotal += 1;
          } else {
            room.knownBlankTotal = Math.max(0, room.knownBlankTotal - 1);
            room.knownLiveTotal += 1;
          }
          for (const s of [0, 1] as Seat[]) {
            if (room.inspectedForSeat[s]) room.inspectedForSeat[s] = newShell;
            if (room.phoneHintForSeat[s]?.indexFromNow === 1) {
              room.phoneHintForSeat[s] = { indexFromNow: 1, shell: newShell };
            }
            if (room.phoneKnowledge[s].has(room.magCursor)) {
              room.phoneKnowledge[s].set(room.magCursor, newShell);
            }
          }
        }
        this.broadcastEventForSource(room, actorSeat, (actor) => ({ type: 'item_use', actor, itemId, slot }));
        this.setBannerBoth(room, '인버터 작동! 탄환 극성 반전', 'warn', '실탄 ↔ 공포탄이 뒤바뀌었습니다.');
        if (!(await this.wait(room, 1350, token))) return;
        break;
      }

      case 'burner_phone': {
        this.broadcastSfx(room, 'burner_phone');
        this.broadcastEventForSource(room, actorSeat, (actor) => ({ type: 'item_use', actor, itemId, slot }));
        if (room.shells.length <= 1) {
          this.setBannerForSeat(room, actorSeat, '불길한 잡음만 들립니다...', 'neutral', '남은 탄환이 부족합니다.');
          this.setBannerForSeat(room, opp, `${actorName}이(가) 대포폰에 귀를 기울입니다...`, 'dealer');
        } else {
          const offset = 1 + crypto.randomInt(0, room.shells.length - 1);
          const revealed = room.shells[offset];
          const orderNum = offset + 1;
          room.phoneKnowledge[actorSeat].set(room.magCursor + offset, revealed);
          room.phoneHintForSeat[actorSeat] = { indexFromNow: orderNum, shell: revealed };
          const msg = `${orderNum}번째 탄환... ${revealed === 'live' ? '실탄.' : '공포탄.'}`;
          room.phoneHistory[actorSeat] = [msg, ...room.phoneHistory[actorSeat]].slice(0, 3);
          this.setBannerForSeat(room, actorSeat, `"${msg}"`, revealed === 'live' ? 'live' : 'blank', '상대는 이 정보를 모릅니다.');
          this.setBannerForSeat(room, opp, `${actorName}이(가) 대포폰에 귀를 기울입니다...`, 'dealer');
        }
        if (!(await this.wait(room, 1850, token))) return;
        break;
      }

      case 'expired_medicine': {
        const lucky = crypto.randomInt(0, 2) === 0;
        this.broadcastEventForSource(room, actorSeat, (actor) => ({ type: 'item_use', actor, itemId, slot }));
        if (lucky) {
          this.broadcastSfx(room, 'medicine_good');
          if (room.defibCut[actorSeat]) {
            this.setBannerBoth(room, `${actorName}: 약 효과 있었으나 선 절단으로 회복 불가!`, 'warn');
          } else {
            room.charges[actorSeat] = Math.min(room.maxCharges, room.charges[actorSeat] + 2);
            this.setBannerForSeat(room, actorSeat, '운이 좋았습니다! 충전량 +2 회복', 'heal');
            this.setBannerForSeat(room, opp, `${actorName}이(가) 약으로 +2 회복했습니다.`, 'dealer');
          }
          if (!(await this.wait(room, 1500, token))) return;
        } else {
          this.broadcastSfx(room, 'medicine_bad');
          room.shakeCounter++;
          this.broadcastEvent(room, { type: 'screen_shake', strength: 0.5 });
          room.charges[actorSeat] = Math.max(0, room.charges[actorSeat] - 1);
          this.flashSeat(room, actorSeat, 'player');
          this.flashSeat(room, opp, 'dealer');
          this.setBannerForSeat(room, actorSeat, '부작용! 1 데미지를 입었습니다!', 'live');
          this.setBannerForSeat(room, opp, `${actorName}이(가) 약 부작용으로 1 데미지!`, 'heal');
          this.checkSuddenDeathCut(room);
          if (!(await this.wait(room, 1550, token))) return;
          if (await this.checkRoundOrMatchEnd(room, token)) return;
        }
        break;
      }

      default:
        break;
    }

    room.isBusy = false;
    room.phase = 'player_turn';
    room.cameraPoseHost = 'overview';
    this.emitSnapshots(room);
  }

  private checkSuddenDeathCut(room: RoomState) {
    if (room.round === 3 && room.mode === 'classic') {
      let cut = false;
      for (const s of [0, 1] as Seat[]) {
        if (room.charges[s] <= 2 && room.charges[s] > 0 && !room.defibCut[s]) {
          room.defibCut[s] = true;
          cut = true;
        }
      }
      if (cut) {
        this.broadcastSfx(room, 'defib_cut');
      }
    }
  }

  private async executeShot(room: RoomState, shooterSeat: Seat, targetSeat: Seat, token: number) {
    const isSelfShot = shooterSeat === targetSeat;
    const oppSeat = otherSeat(shooterSeat);
    const shell = room.shells.shift();
    if (!shell) {
      await this.loadNewMagazine(room, token, false);
      return;
    }

    room.cameraPoseHost = isSelfShot ? 'aim_self' : 'aim_dealer';
    room.dealerEyeMode[oppSeat] = 'angry';
    this.emitSnapshots(room);

    if (!(await this.wait(room, 720, token))) return;

    room.magCursor += 1;
    room.inspectedForSeat = [null, null];
    room.phoneHintForSeat = [null, null];
    if (shell === 'live') room.knownLiveTotal = Math.max(0, room.knownLiveTotal - 1);
    else room.knownBlankTotal = Math.max(0, room.knownBlankTotal - 1);

    const dmg = room.sawedOff ? 2 : 1;
    const wasSawed = room.sawedOff;
    room.sawedOff = false;

    const shooter = room.seats[shooterSeat];
    const target = room.seats[targetSeat];
    if (shooter) shooter.shotsFired += 1;

    this.broadcastEventForSource(room, shooterSeat, (sActor, oActor) => ({
      type: 'shot_fire',
      shooter: sActor,
      target: isSelfShot ? sActor : oActor,
      shell,
      sawed: wasSawed,
    }));

    if (shell === 'live') {
      this.broadcastSfx(room, wasSawed ? 'live_shot_sawed' : 'live_shot');
      room.shakeCounter++;
      this.broadcastEvent(room, { type: 'screen_shake', strength: wasSawed ? 1.35 : 1.0 });

      room.charges[targetSeat] = Math.max(0, room.charges[targetSeat] - dmg);
      if (target) target.liveHitsTaken += dmg;
      if (!isSelfShot && shooter) shooter.hitsDealt += dmg;

      const survivorSeat = otherSeat(targetSeat);
      this.flashSeat(room, targetSeat, 'player');
      this.flashSeat(room, survivorSeat, 'dealer');
      safeSend(room.seats[targetSeat]?.ws ?? null, { type: 'sfx', name: 'player_ring' });
      room.dealerEyeMode[targetSeat] = 'grin';
      room.dealerEyeMode[survivorSeat] = 'angry';

      this.setBannerForSeat(
        room,
        targetSeat,
        `실탄! ${wasSawed ? '치명타 ' : ''}-${dmg} 데미지`,
        'live',
        isSelfShot ? '자신에게 실탄이 발사되었습니다...' : '상대의 사격에 명중했습니다.'
      );
      this.setBannerForSeat(
        room,
        survivorSeat,
        `실탄! ${target?.name || '상대'}에게 ${dmg} 데미지!`,
        'heal',
        isSelfShot ? '상대가 스스로 실탄을 쐈습니다!' : '정통으로 명중했습니다!'
      );
      this.checkSuddenDeathCut(room);
    } else {
      this.broadcastSfx(room, 'blank_shot');
      this.flashSeat(room, 0, 'blank');
      this.flashSeat(room, 1, 'blank');
      room.dealerEyeMode[0] = 'normal';
      room.dealerEyeMode[1] = 'normal';
      this.setBannerForSeat(
        room,
        shooterSeat,
        '공포탄 (CLICK)',
        'blank',
        isSelfShot ? '운이 좋았습니다! 한 번 더 당신의 턴입니다.' : '아무 일도 일어나지 않았습니다.'
      );
      this.setBannerForSeat(
        room,
        oppSeat,
        '공포탄 (CLICK)',
        'blank',
        isSelfShot ? `${shooter?.name || '상대'}가 살아남아 연속 턴을 가집니다!` : '아무 일도 일어나지 않았습니다.'
      );
    }

    room.lastEjectedShell = { shell, id: ++room.ejectCounter };
    if (!(await this.wait(room, 420, token))) return;
    this.broadcastSfx(room, 'rack');
    this.broadcastEventForSource(room, shooterSeat, (actor) => ({
      type: 'eject_shell',
      shell,
      fromActor: actor,
    }));

    if (!(await this.wait(room, shell === 'live' ? 1450 : 1080, token))) return;
    if (await this.checkRoundOrMatchEnd(room, token)) return;

    if (room.shells.length === 0) {
      await this.loadNewMagazine(room, token, false);
      return;
    }

    const keepTurn = shell === 'blank' && isSelfShot;
    const nextSeat: Seat = keepTurn ? shooterSeat : oppSeat;
    await this.beginSeatTurn(room, nextSeat, token);
  }

  private async checkRoundOrMatchEnd(room: RoomState, token: number): Promise<boolean> {
    const dead0 = room.charges[0] <= 0;
    const dead1 = room.charges[1] <= 0;
    if (!dead0 && !dead1) return false;

    const loser: Seat = dead0 ? 0 : 1;
    const winner: Seat = otherSeat(loser);
    const winClient = room.seats[winner];
    const loseClient = room.seats[loser];
    if (winClient) winClient.roundsCleared += 1;

    if (room.mode === 'classic' && room.round < 3) {
      this.broadcastSfx(room, 'round_clear');
      room.phase = 'round_clear';
      room.cameraPoseHost = 'overview';
      this.setBannerForSeat(room, winner, `ROUND ${room.round} 승리!`, 'heal', '다음 라운드로 진입합니다.');
      this.setBannerForSeat(room, loser, `ROUND ${room.round} 패배`, 'live', '제세동기 재가동 후 다음 라운드가 시작됩니다.');
      if (!(await this.wait(room, 2100, token))) return true;
      await this.startRound(room, room.round + 1, token);
      return true;
    }

    // Match finished!
    room.winnerSeat = winner;
    room.phase = 'victory';
    room.isBusy = false;
    room.cameraPoseHost = 'overview';
    room.rematchReady = [false, false];

    safeSend(winClient?.ws ?? null, { type: 'sfx', name: 'victory' });
    safeSend(loseClient?.ws ?? null, { type: 'sfx', name: 'gameover' });

    this.setBannerForSeat(room, winner, '최종 승리!', 'heal', `상금 $${room.currentCash.toLocaleString()} 확보!`);
    this.setBannerForSeat(room, loser, '패배 (사망)', 'live', '재대결 버튼으로 다시 붙을 수 있습니다.');
    this.emitSnapshots(room);
    return true;
  }
}
