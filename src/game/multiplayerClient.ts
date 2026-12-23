import { sound } from './sound';
import type { Actor, GameMode, GameSnapshot, SceneVisualEvent } from './types';

export interface LobbyPlayer {
  seat: 0 | 1;
  name: string;
  connected: boolean;
}

export interface RoomLobbyState {
  code: string;
  mode: GameMode;
  mySeat: 0 | 1;
  players: [LobbyPlayer | null, LobbyPlayer | null];
  started: boolean;
  rematchReady: [boolean, boolean];
}

export interface MultiplayerCallbacks {
  onStatus: (status: 'disconnected' | 'connecting' | 'connected') => void;
  onLobby: (lobby: RoomLobbyState | null) => void;
  onSnapshot: (snap: GameSnapshot, opponentName: string, rematchReady: [boolean, boolean]) => void;
  onVisualEvent: (ev: SceneVisualEvent) => void;
  onError: (message: string) => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private cb: MultiplayerCallbacks;
  private roomCode: string | null = null;
  private seatToken: string | null = null;
  private myName = 'PLAYER';
  private closedManually = false;
  private reconnectTimer: number | null = null;
  private lastSnapshot: GameSnapshot | null = null;

  constructor(cb: MultiplayerCallbacks) {
    this.cb = cb;
  }

  private getWsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  private connect(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve(this.ws);
    }
    this.closedManually = false;
    this.cb.onStatus('connecting');

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.getWsUrl());
      this.ws = ws;

      const onOpen = () => {
        ws.removeEventListener('error', onErr);
        this.cb.onStatus('connected');
        resolve(ws);
      };

      const onErr = () => {
        ws.removeEventListener('open', onOpen);
        this.cb.onStatus('disconnected');
        reject(new Error('서버 연결에 실패했습니다.'));
      };

      ws.addEventListener('open', onOpen);
      ws.addEventListener('error', onErr);

      ws.addEventListener('message', (e) => {
        try {
          const msg = JSON.parse(String(e.data));
          this.handleMessage(msg);
        } catch {
          // ignore invalid server frame
        }
      });

      ws.addEventListener('close', () => {
        this.cb.onStatus('disconnected');
        if (!this.closedManually && this.roomCode && this.seatToken) {
          if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
          this.reconnectTimer = window.setTimeout(() => {
            this.attemptReconnect();
          }, 1500);
        }
      });
    });
  }

  private attemptReconnect() {
    if (this.closedManually || !this.roomCode || !this.seatToken) return;
    this.connect()
      .then((ws) => {
        ws.send(
          JSON.stringify({
            type: 'join_room',
            roomCode: this.roomCode,
            name: this.myName,
            token: this.seatToken,
          })
        );
      })
      .catch(() => {
        if (!this.closedManually) {
          this.reconnectTimer = window.setTimeout(() => this.attemptReconnect(), 2500);
        }
      });
  }

  private handleMessage(msg: Record<string, unknown>) {
    switch (msg.type) {
      case 'room_joined':
        this.roomCode = String(msg.roomCode || '');
        this.seatToken = typeof msg.token === 'string' ? msg.token : null;
        this.cb.onLobby(msg.lobby as RoomLobbyState);
        // Update URL cleanly without page reload for easy link sharing
        if (this.roomCode) {
          const nextUrl = `${window.location.pathname}?room=${encodeURIComponent(this.roomCode)}`;
          window.history.replaceState({}, '', nextUrl);
        }
        break;
      case 'lobby_update':
        this.cb.onLobby(msg.lobby as RoomLobbyState);
        break;
      case 'snapshot': {
        const snap = msg.snapshot as GameSnapshot;
        snap.muted = sound.muted;
        this.lastSnapshot = snap;
        this.cb.onSnapshot(
          snap,
          typeof msg.opponentName === 'string' ? msg.opponentName : '상대방',
          Array.isArray(msg.rematchReady)
            ? [Boolean(msg.rematchReady[0]), Boolean(msg.rematchReady[1])]
            : [false, false]
        );
        break;
      }
      case 'sfx':
        if (typeof msg.name === 'string') {
          sound.play(msg.name);
        }
        break;
      case 'visual_event':
        if (msg.event && typeof msg.event === 'object') {
          this.cb.onVisualEvent(msg.event as SceneVisualEvent);
        }
        break;
      case 'opponent_left':
        this.cb.onError(`${String(msg.name || '상대방')}님이 방을 나갔습니다.`);
        break;
      case 'error':
        this.cb.onError(typeof msg.message === 'string' ? msg.message : '요청을 처리할 수 없습니다.');
        break;
      default:
        break;
    }
  }

  private send(payload: Record<string, unknown>) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(payload));
  }

  public async createRoom(name: string, mode: GameMode) {
    sound.unlock();
    this.myName = name.trim().toUpperCase().slice(0, 6) || 'PLAYER';
    const ws = await this.connect();
    ws.send(JSON.stringify({ type: 'create_room', name: this.myName, mode }));
  }

  public async joinRoom(roomCode: string, name: string) {
    sound.unlock();
    this.myName = name.trim().toUpperCase().slice(0, 6) || 'PLAYER';
    const cleanedCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (!cleanedCode) {
      this.cb.onError('방 코드를 입력해 주세요.');
      return;
    }
    const ws = await this.connect();
    ws.send(JSON.stringify({ type: 'join_room', roomCode: cleanedCode, name: this.myName }));
  }

  public leaveRoom() {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ type: 'leave_room' });
    }
    this.ws?.close();
    this.ws = null;
    this.roomCode = null;
    this.seatToken = null;
    this.lastSnapshot = null;
    this.cb.onLobby(null);
    if (window.location.search.includes('room=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }

  public setMode(mode: GameMode) {
    this.send({ type: 'set_mode', mode });
  }

  public startGame() {
    sound.unlock();
    this.send({ type: 'start_game' });
  }

  public rematch() {
    sound.unlock();
    this.send({ type: 'rematch' });
  }

  public pickUpGun() {
    this.send({ type: 'pick_gun' });
  }

  public putDownGun() {
    this.send({ type: 'put_down_gun' });
  }

  public previewAimTarget(target: Actor) {
    this.send({ type: 'preview_aim', target });
  }

  public fire(target: Actor) {
    this.send({ type: 'fire', target });
  }

  public useItem(uid: string) {
    this.send({ type: 'use_item', uid });
  }

  public stealItem(uid: string) {
    this.send({ type: 'steal_item', uid });
  }

  public getLastSnapshot(): GameSnapshot | null {
    return this.lastSnapshot;
  }

  public dispose() {
    this.leaveRoom();
  }
}
