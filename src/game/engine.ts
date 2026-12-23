import { sound } from './sound';
import {
  CLASSIC_ITEM_POOL,
  DOUBLE_ITEM_POOL,
  ITEM_DEFS,
  type Actor,
  type BannerMessage,
  type CameraPose,
  type EngineCallbacks,
  type GameMode,
  type GamePhase,
  type GameSnapshot,
  type ItemId,
  type ItemInstance,
  type PersistedStats,
  type RunSummary,
  type ShellRevealInfo,
  type ShellType,
} from './types';

const STATS_KEY = 'buckshot_roulette_stats_v1';
const BASE_PRIZE = 70000;
const MAX_TRAY_SLOTS = 8;

function loadStats(): PersistedStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedStats>;
      return {
        playerName: typeof parsed.playerName === 'string' && parsed.playerName.trim() ? parsed.playerName.trim().slice(0, 6).toUpperCase() : 'PLAYER',
        classicWins: Number(parsed.classicWins) || 0,
        bestCash: Number(parsed.bestCash) || 0,
        totalRuns: Number(parsed.totalRuns) || 0,
        totalShotsFired: Number(parsed.totalShotsFired) || 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    playerName: 'PLAYER',
    classicWins: 0,
    bestCash: 0,
    totalRuns: 0,
    totalShotsFired: 0,
  };
}

function saveStats(stats: PersistedStats) {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // ignore storage errors
  }
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export class BuckshotEngine {
  private cb: EngineCallbacks;
  private mode: GameMode = 'classic';
  private phase: GamePhase = 'menu';
  private round = 1;
  private doubleStreak = 0;
  private currentCash = BASE_PRIZE;
  private stats: PersistedStats = loadStats();
  private playerName: string = this.stats.playerName;

  private playerCharges = 2;
  private dealerCharges = 2;
  private maxCharges = 2;
  private playerDefibCut = false;
  private dealerDefibCut = false;

  private playerCuffed = false;
  private dealerCuffed = false;
  private playerJustUncuffed = false;
  private dealerJustUncuffed = false;
  private sawedOff = false;

  private currentActor: Actor = 'player';
  private shells: ShellType[] = [];
  private shellReveal: ShellRevealInfo | null = null;
  private knownLiveTotal = 0;
  private knownBlankTotal = 0;

  private playerItems: ItemInstance[] = [];
  private dealerItems: ItemInstance[] = [];

  private inspectedCurrentShell: ShellType | null = null;
  private burnerPhoneHint: { indexFromNow: number; shell: ShellType } | null = null;
  private phoneHistory: string[] = [];
  private lastEjectedShell: { shell: ShellType; id: number } | null = null;

  // Dealer AI memory
  private dealerKnownCurrent: ShellType | null = null;
  private dealerKnownAt: Map<number, ShellType> = new Map(); // offset from shells.length-1? We store exact shell index in current magazine (0..magLen-1), popping from index 0
  private magCursor = 0; // total ejected/fired since load, helps track exact index
  private playerPhoneKnowledge: Map<number, ShellType> = new Map();

  private banner: BannerMessage | null = null;
  private bannerCounter = 0;
  private ejectCounter = 0;
  private shakeCounter = 0;
  private hoveredItem: { owner: Actor; uid: string; id: ItemId } | null = null;
  private hoveredGun = false;

  private cameraPose: CameraPose = 'menu';
  private damageFlash: 'none' | 'player' | 'dealer' | 'blank' = 'none';
  private dealerEyeMode: 'normal' | 'angry' | 'grin' | 'cuffed' = 'normal';
  private isBusy = false;

  private runSummary: RunSummary | null = null;
  private shotsFired = 0;
  private liveHitsTaken = 0;
  private dealerHitsDealt = 0;
  private itemsUsed = 0;
  private roundsCleared = 0;

  private timers: number[] = [];
  private runToken = 0;

  constructor(cb: EngineCallbacks) {
    this.cb = cb;
  }

  private clearTimers() {
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers = [];
  }

  private wait(ms: number, token: number): Promise<boolean> {
    return new Promise((resolve) => {
      const id = window.setTimeout(() => {
        resolve(this.runToken === token);
      }, ms);
      this.timers.push(id);
    });
  }

  private showBanner(text: string, tone: BannerMessage['tone'] = 'neutral', subtext?: string) {
    this.banner = {
      id: ++this.bannerCounter,
      text,
      subtext,
      tone,
    };
    this.emit();
  }

  private flashDamage(kind: 'none' | 'player' | 'dealer' | 'blank') {
    this.damageFlash = kind;
    this.emit();
    if (kind !== 'none') {
      const id = window.setTimeout(() => {
        if (this.damageFlash === kind) {
          this.damageFlash = 'none';
          this.emit();
        }
      }, kind === 'blank' ? 220 : 420);
      this.timers.push(id);
    }
  }

  private emitSfx(name: string) {
    sound.play(name);
    this.cb.onSound?.(name);
  }

  public getSnapshot(): GameSnapshot {
    return {
      mode: this.mode,
      phase: this.phase,
      round: this.round,
      doubleStreak: this.doubleStreak,
      currentCash: this.currentCash,
      playerName: this.playerName,
      playerCharges: this.playerCharges,
      dealerCharges: this.dealerCharges,
      maxCharges: this.maxCharges,
      playerDefibCut: this.playerDefibCut,
      dealerDefibCut: this.dealerDefibCut,
      playerCuffed: this.playerCuffed,
      dealerCuffed: this.dealerCuffed,
      playerJustUncuffed: this.playerJustUncuffed,
      dealerJustUncuffed: this.dealerJustUncuffed,
      sawedOff: this.sawedOff,
      currentActor: this.currentActor,
      shellsRemaining: this.shells.length,
      shellReveal: this.shellReveal,
      knownLiveTotal: this.knownLiveTotal,
      knownBlankTotal: this.knownBlankTotal,
      playerItems: [...this.playerItems],
      dealerItems: [...this.dealerItems],
      inspectedCurrentShell: this.inspectedCurrentShell,
      burnerPhoneHint: this.burnerPhoneHint,
      lastEjectedShell: this.lastEjectedShell,
      banner: this.banner,
      hoveredItem: this.hoveredItem,
      hoveredGun: this.hoveredGun,
      muted: sound.muted,
      isBusy: this.isBusy,
      cameraPose: this.cameraPose,
      damageFlash: this.damageFlash,
      runSummary: this.runSummary,
      stats: { ...this.stats },
      phoneHistory: [...this.phoneHistory],
      screenShakeId: this.shakeCounter,
      dealerEyeMode: this.dealerEyeMode,
    };
  }

  private emit() {
    this.cb.onSnapshot(this.getSnapshot());
  }

  public setMode(mode: GameMode) {
    this.emitSfx('click');
    this.mode = mode;
    this.emit();
  }

  public toggleMute() {
    sound.setMuted(!sound.muted);
    this.emit();
  }

  public setHoveredItem(info: { owner: Actor; uid: string; id: ItemId } | null) {
    const prev = this.hoveredItem;
    if (prev?.uid === info?.uid && prev?.owner === info?.owner) return;
    if (info) this.emitSfx('hover');
    this.hoveredItem = info;
    this.emit();
  }

  public setHoveredGun(hovered: boolean) {
    if (this.hoveredGun === hovered) return;
    if (hovered) this.emitSfx('hover');
    this.hoveredGun = hovered;
    this.emit();
  }

  public openWaiver() {
    sound.unlock();
    this.emitSfx('click');
    this.phase = 'waiver';
    this.cameraPose = 'overview';
    this.banner = null;
    this.emit();
  }

  public returnToMenu() {
    this.runToken++;
    this.clearTimers();
    this.isBusy = false;
    this.phase = 'menu';
    this.cameraPose = 'menu';
    this.banner = null;
    this.shellReveal = null;
    this.hoveredItem = null;
    this.hoveredGun = false;
    this.damageFlash = 'none';
    this.dealerEyeMode = 'normal';
    sound.setMusicIntensity(0);
    this.emit();
  }

  public signWaiverAndStart(name: string) {
    sound.unlock();
    const cleaned = (name.trim().toUpperCase().replace(/[^A-Z0-9가-힣]/g, '').slice(0, 6)) || 'PLAYER';
    this.playerName = cleaned;
    this.stats.playerName = cleaned;
    this.stats.totalRuns += 1;
    saveStats(this.stats);

    this.emitSfx('waiver_stamp');
    this.cb.onVisualEvent?.({ type: 'waiver_stamp' });

    this.runToken++;
    this.clearTimers();
    this.doubleStreak = 0;
    this.currentCash = BASE_PRIZE;
    this.shotsFired = 0;
    this.liveHitsTaken = 0;
    this.dealerHitsDealt = 0;
    this.itemsUsed = 0;
    this.roundsCleared = 0;
    this.runSummary = null;
    this.startRound(1, this.runToken);
  }

  public acceptDoubleOrNothing() {
    this.emitSfx('click');
    this.doubleStreak += 1;
    this.currentCash *= 2;
    this.runToken++;
    this.clearTimers();
    this.startRound(1, this.runToken);
  }

  public cashOutDouble() {
    this.emitSfx('victory');
    this.stats.bestCash = Math.max(this.stats.bestCash, this.currentCash);
    saveStats(this.stats);
    this.runSummary = {
      won: true,
      cashedOut: true,
      mode: this.mode,
      cashEarned: this.currentCash,
      shotsFired: this.shotsFired,
      liveHitsTaken: this.liveHitsTaken,
      dealerHitsDealt: this.dealerHitsDealt,
      itemsUsed: this.itemsUsed,
      roundsCleared: this.roundsCleared,
      doubleStreak: this.doubleStreak,
    };
    this.phase = 'victory';
    this.cameraPose = 'overview';
    this.showBanner(`$${this.currentCash.toLocaleString()} 인출 완료`, 'heal', '살아남아 돈을 챙겼습니다.');
  }

  private async startRound(roundNum: number, token: number) {
    this.round = roundNum;
    this.isBusy = true;
    this.phase = 'round_intro';
    this.playerCuffed = false;
    this.dealerCuffed = false;
    this.playerJustUncuffed = false;
    this.dealerJustUncuffed = false;
    this.sawedOff = false;
    this.playerDefibCut = false;
    this.dealerDefibCut = false;
    this.playerItems = [];
    this.dealerItems = [];
    this.shells = [];
    this.shellReveal = null;
    this.inspectedCurrentShell = null;
    this.burnerPhoneHint = null;
    this.phoneHistory = [];
    this.dealerKnownCurrent = null;
    this.dealerKnownAt.clear();
    this.playerPhoneKnowledge.clear();
    this.dealerEyeMode = 'normal';

    if (this.mode === 'double_or_nothing') {
      const hp = 2 + Math.floor(Math.random() * 3); // 2..4 charges random
      this.maxCharges = hp;
      this.playerCharges = hp;
      this.dealerCharges = hp;
      sound.setMusicIntensity(this.doubleStreak >= 1 ? 3 : 2);
    } else {
      if (roundNum === 1) {
        this.maxCharges = 2;
        sound.setMusicIntensity(1);
      } else if (roundNum === 2) {
        this.maxCharges = 4;
        sound.setMusicIntensity(2);
      } else {
        this.maxCharges = 6;
        sound.setMusicIntensity(3);
      }
      this.playerCharges = this.maxCharges;
      this.dealerCharges = this.maxCharges;
    }

    this.cameraPose = roundNum === 3 ? 'sudden_death' : 'overview';
    const subtitle =
      this.mode === 'double_or_nothing'
        ? `세트 ${this.doubleStreak + 1} · 판돈 $${this.currentCash.toLocaleString()} · 모든 아이템 활성화`
        : roundNum === 1
          ? '충전량 2 · 기본 라운드 (아이템 없음)'
          : roundNum === 2
            ? '충전량 4 · 아이템 배급 시작 (턴마다 2개)'
            : '충전량 6 · 마지막 승부 (체력 2 이하 시 제세동기 선 절단!)';

    this.showBanner(`ROUND ${roundNum}`, roundNum === 3 ? 'warn' : 'neutral', subtitle);
    this.emitSfx('defib');

    if (!(await this.wait(1950, token))) return;
    await this.loadNewMagazine(token, true);
  }

  private getItemsPerLoad(): number {
    if (this.mode === 'double_or_nothing') {
      return 2 + Math.floor(Math.random() * 3); // 2..4
    }
    if (this.round === 1) return 0;
    if (this.round === 2) return 2;
    return 4;
  }

  private pickItemForTray(tray: ItemInstance[]): ItemId {
    const pool = this.mode === 'double_or_nothing' ? DOUBLE_ITEM_POOL : CLASSIC_ITEM_POOL;
    for (let attempt = 0; attempt < 24; attempt++) {
      const candidate = pool[Math.floor(Math.random() * pool.length)];
      const maxCap = ITEM_DEFS[candidate].maxPerTray;
      if (maxCap !== undefined) {
        const count = tray.filter((it) => it.id === candidate).length;
        if (count >= maxCap) continue;
      }
      // Avoid excessive adrenaline spam
      if (candidate === 'adrenaline' && tray.filter((it) => it.id === 'adrenaline').length >= 2) {
        continue;
      }
      return candidate;
    }
    return 'magnifying_glass';
  }

  private dealItems(tray: ItemInstance[], count: number): ItemInstance[] {
    const added: ItemInstance[] = [];
    const usedSlots = new Set(tray.map((i) => i.slot));
    const freeSlots: number[] = [];
    for (let s = 0; s < MAX_TRAY_SLOTS; s++) {
      if (!usedSlots.has(s)) freeSlots.push(s);
    }
    for (let i = 0; i < count && freeSlots.length > 0; i++) {
      const slot = freeSlots.shift()!;
      const id = this.pickItemForTray(tray);
      const inst: ItemInstance = { uid: uid(id), id, slot };
      tray.push(inst);
      added.push(inst);
    }
    return added;
  }

  private generateShellBatch(): ShellType[] {
    let live = 1;
    let blank = 1;
    if (this.mode === 'double_or_nothing') {
      const total = 2 + Math.floor(Math.random() * 7); // 2..8
      live = Math.max(1, Math.min(total - 1, Math.round(total * (0.35 + Math.random() * 0.3))));
      blank = total - live;
    } else if (this.round === 1) {
      // Classic Round 1 feel: clean 3 to 5 shells
      const presets: [number, number][] = [
        [1, 2],
        [2, 1],
        [2, 2],
        [3, 2],
      ];
      [live, blank] = presets[Math.floor(Math.random() * presets.length)];
    } else if (this.round === 2) {
      const presets: [number, number][] = [
        [2, 2],
        [3, 2],
        [2, 3],
        [3, 3],
        [4, 2],
      ];
      [live, blank] = presets[Math.floor(Math.random() * presets.length)];
    } else {
      const presets: [number, number][] = [
        [3, 2],
        [3, 3],
        [4, 2],
        [4, 3],
        [4, 4],
      ];
      [live, blank] = presets[Math.floor(Math.random() * presets.length)];
    }

    const ordered: ShellType[] = [];
    for (let i = 0; i < live; i++) ordered.push('live');
    for (let i = 0; i < blank; i++) ordered.push('blank');
    return ordered;
  }

  private async loadNewMagazine(token: number, isFirstLoadOfRound: boolean) {
    this.isBusy = true;
    this.inspectedCurrentShell = null;
    this.burnerPhoneHint = null;
    this.dealerKnownCurrent = null;
    this.dealerKnownAt.clear();
    this.playerPhoneKnowledge.clear();
    this.magCursor = 0;
    this.sawedOff = false;

    const itemCount = this.getItemsPerLoad();
    if (itemCount > 0) {
      const pAdded = this.dealItems(this.playerItems, itemCount);
      const dAdded = this.dealItems(this.dealerItems, itemCount);
      if (pAdded.length > 0 || dAdded.length > 0) {
        this.cameraPose = 'item_box_view';
        this.cb.onVisualEvent?.({ type: 'item_box_reveal', playerAdded: pAdded, dealerAdded: dAdded });
        this.showBanner(
          `아이템 ${itemCount}개씩 배급`,
          'neutral',
          isFirstLoadOfRound ? '상자가 열리며 아이템이 테이블로 배치됩니다.' : '탄창 소진으로 추가 아이템 상자가 열립니다.'
        );
        const maxAdded = Math.max(pAdded.length, dAdded.length);
        const boxTotalMs = Math.max(2550, 1550 + maxAdded * 420);
        if (!(await this.wait(boxTotalMs, token))) return;
      }
    }

    const ordered = this.generateShellBatch();
    const liveCount = ordered.filter((s) => s === 'live').length;
    const blankCount = ordered.length - liveCount;
    this.knownLiveTotal = liveCount;
    this.knownBlankTotal = blankCount;
    this.shellReveal = { shells: ordered, liveCount, blankCount };
    this.shells = shuffle(ordered);

    this.phase = 'loading_show';
    this.cameraPose = 'load_view';
    this.showBanner(`실탄 ${liveCount}발 · 공포탄 ${blankCount}발`, 'neutral', '무작위 순서로 약실에 장전됩니다.');
    this.emitSfx('shell_load');
    if (!(await this.wait(2100, token))) return;

    this.phase = 'loading_rack';
    this.shellReveal = null;
    this.showBanner('장전 중...', 'neutral');
    for (let i = 0; i < this.shells.length; i++) {
      this.emitSfx('shell_load');
      this.cb.onVisualEvent?.({ type: 'load_rack_step', index: i, total: this.shells.length });
      if (!(await this.wait(240, token))) return;
    }

    this.emitSfx('rack');
    if (!(await this.wait(520, token))) return;

    // Player always starts each fresh magazine load unless Dealer kept turn? Classic: always player starts fresh magazine load
    this.currentActor = 'player';
    this.playerJustUncuffed = false;
    this.dealerJustUncuffed = false;
    this.beginActorTurn('player', token);
  }

  private async beginActorTurn(actor: Actor, token: number) {
    this.currentActor = actor;
    this.inspectedCurrentShell = null;
    this.sawedOff = false;

    // Handle handcuffs skip
    if (actor === 'player' && this.playerCuffed) {
      this.playerCuffed = false;
      this.playerJustUncuffed = true;
      this.cb.onVisualEvent?.({ type: 'cuff_break', target: 'player' });
      this.emitSfx('handcuffs');
      this.showBanner('수갑 때문에 턴을 건너뜁니다!', 'warn', '다음 턴부터 다시 움직일 수 있습니다.');
      if (!(await this.wait(1500, token))) return;
      this.beginActorTurn('dealer', token);
      return;
    }

    if (actor === 'dealer' && this.dealerCuffed) {
      this.dealerCuffed = false;
      this.dealerJustUncuffed = true;
      this.dealerEyeMode = 'normal';
      this.cb.onVisualEvent?.({ type: 'cuff_break', target: 'dealer' });
      this.emitSfx('handcuffs');
      this.showBanner('딜러가 수갑에 묶여 턴을 건너뜁니다.', 'blank', '당신의 연속 턴입니다!');
      if (!(await this.wait(1450, token))) return;
      this.beginActorTurn('player', token);
      return;
    }

    if (actor === 'player') {
      this.isBusy = false;
      this.phase = 'player_turn';
      this.cameraPose = 'overview';
      this.dealerEyeMode = this.dealerCuffed ? 'cuffed' : 'normal';
      // Check if player had a burner phone hint matching current shell
      const phoneHit = this.playerPhoneKnowledge.get(this.magCursor);
      if (phoneHit) {
        this.burnerPhoneHint = { indexFromNow: 1, shell: phoneHit };
      }
      this.showBanner('당신의 턴', 'neutral', '테이블의 총을 들거나 아이템을 사용하세요.');
    } else {
      this.isBusy = true;
      this.phase = 'dealer_turn';
      this.cameraPose = 'dealer_turn';
      this.dealerEyeMode = 'normal';
      this.showBanner('딜러의 턴...', 'dealer');
      if (!(await this.wait(950, token))) return;
      await this.runDealerAI(token);
    }
  }

  public pickUpGun() {
    if (this.phase !== 'player_turn' || this.isBusy) return;
    this.emitSfx('pickup_gun');
    this.phase = 'player_aim';
    this.cameraPose = 'aim_dealer';
    this.showBanner('누구에게 쏘시겠습니까?', 'warn', '공포탄으로 자신을 쏘면 턴이 유지됩니다.');
  }

  public putDownGun() {
    if (this.phase === 'player_aim') {
      this.emitSfx('putdown_gun');
      this.phase = 'player_turn';
      this.cameraPose = 'overview';
      this.showBanner('당신의 턴', 'neutral');
    } else if (this.phase === 'player_steal') {
      this.emitSfx('click');
      this.phase = 'player_turn';
      this.cameraPose = 'overview';
      this.showBanner('강탈 취소', 'neutral');
    }
  }

  public previewAimTarget(target: Actor) {
    if (this.phase !== 'player_aim') return;
    this.cameraPose = target === 'dealer' ? 'aim_dealer' : 'aim_self';
    this.emit();
  }

  public async playerFire(target: Actor) {
    if (this.phase !== 'player_aim' && this.phase !== 'player_turn') return;
    if (this.isBusy) return;
    const token = this.runToken;
    this.isBusy = true;
    this.phase = 'action_anim';
    await this.executeShot('player', target, token);
  }

  public async playerUseItem(uidToUse: string) {
    if (this.phase !== 'player_turn' || this.isBusy) return;
    const idx = this.playerItems.findIndex((i) => i.uid === uidToUse);
    if (idx === -1) return;
    const item = this.playerItems[idx];

    // Check constraints before consuming!
    if (item.id === 'handcuffs') {
      if (this.dealerCuffed || this.dealerJustUncuffed) {
        this.emitSfx('hover');
        this.showBanner('수갑을 지금은 사용할 수 없습니다.', 'warn', this.dealerCuffed ? '딜러에게 이미 수갑이 채워져 있습니다.' : '방금 수갑에서 풀린 상대는 연속 구속할 수 없습니다.');
        return;
      }
    }
    if (item.id === 'handsaw' && this.sawedOff) {
      this.emitSfx('hover');
      this.showBanner('총열이 이미 잘려 있습니다!', 'warn');
      return;
    }
    if (item.id === 'adrenaline') {
      const stealable = this.dealerItems.filter((i) => {
        if (i.id === 'adrenaline') return false;
        if (i.id === 'handcuffs' && (this.dealerCuffed || this.dealerJustUncuffed)) return false;
        if (i.id === 'handsaw' && this.sawedOff) return false;
        return true;
      });
      if (stealable.length === 0) {
        this.emitSfx('hover');
        this.showBanner('딜러에게 지금 훔칠 수 있는 아이템이 없습니다.', 'warn');
        return;
      }
      // Consume adrenaline and enter steal selection mode
      this.playerItems.splice(idx, 1);
      this.itemsUsed += 1;
      this.emitSfx('adrenaline');
      this.cb.onVisualEvent?.({ type: 'item_use', actor: 'player', itemId: 'adrenaline', slot: item.slot });
      this.phase = 'player_steal';
      this.cameraPose = 'dealer_turn';
      this.showBanner('강탈할 딜러의 아이템을 선택하세요!', 'warn', '아드레날린을 제외한 아이템을 즉시 사용합니다.');
      return;
    }

    const token = this.runToken;
    this.isBusy = true;
    this.playerItems.splice(idx, 1);
    this.itemsUsed += 1;
    await this.applyItemEffect('player', item.id, item.slot, token);
  }

  public async playerStealItem(dealerItemUid: string) {
    if (this.phase !== 'player_steal' || this.isBusy) return;
    const idx = this.dealerItems.findIndex((i) => i.uid === dealerItemUid);
    if (idx === -1) return;
    const item = this.dealerItems[idx];
    if (item.id === 'adrenaline') {
      this.emitSfx('hover');
      this.showBanner('아드레날린은 훔칠 수 없습니다!', 'warn');
      return;
    }
    if (item.id === 'handcuffs' && (this.dealerCuffed || this.dealerJustUncuffed)) {
      this.emitSfx('hover');
      this.showBanner('지금은 수갑을 사용할 수 없습니다.', 'warn');
      return;
    }
    if (item.id === 'handsaw' && this.sawedOff) {
      this.emitSfx('hover');
      this.showBanner('총열이 이미 잘려 있습니다!', 'warn');
      return;
    }

    const token = this.runToken;
    this.isBusy = true;
    this.dealerItems.splice(idx, 1);
    await this.applyItemEffect('player', item.id, item.slot, token);
  }

  private async applyItemEffect(actor: Actor, itemId: ItemId, slot: number, token: number) {
    const isPlayer = actor === 'player';
    const prevPhase: GamePhase = isPlayer ? 'player_turn' : 'dealer_turn';
    this.phase = 'action_anim';

    switch (itemId) {
      case 'magnifying_glass': {
        this.emitSfx('magnify');
        const current = this.shells[0];
        this.cb.onVisualEvent?.({ type: 'item_use', actor, itemId, slot, shell: current });
        if (isPlayer) {
          this.cameraPose = 'inspect_shell';
          this.inspectedCurrentShell = current;
          this.showBanner(
            current === 'live' ? '현재 탄환: 실탄 (LIVE)' : '현재 탄환: 공포탄 (BLANK)',
            current === 'live' ? 'live' : 'blank',
            '약실을 몰래 확인했습니다.'
          );
          if (!(await this.wait(1650, token))) return;
          this.cameraPose = 'overview';
        } else {
          this.dealerKnownCurrent = current;
          this.showBanner('딜러가 돋보기로 약실을 확인합니다.', 'dealer');
          if (!(await this.wait(1350, token))) return;
        }
        break;
      }

      case 'cigarettes': {
        this.emitSfx('cigarette');
        this.cb.onVisualEvent?.({ type: 'item_use', actor, itemId, slot });
        const cut = isPlayer ? this.playerDefibCut : this.dealerDefibCut;
        if (cut) {
          this.showBanner(
            isPlayer ? '제세동기 선이 끊겨 회복되지 않았습니다.' : '딜러는 회복할 수 없습니다. (선 절단)',
            'warn'
          );
        } else {
          if (isPlayer) {
            this.playerCharges = Math.min(this.maxCharges, this.playerCharges + 1);
            this.showBanner('담배 한 개비 · 충전량 +1', 'heal');
          } else {
            this.dealerCharges = Math.min(this.maxCharges, this.dealerCharges + 1);
            this.showBanner('딜러가 담배를 피워 +1 회복했습니다.', 'dealer');
          }
        }
        if (!(await this.wait(1400, token))) return;
        break;
      }

      case 'beer': {
        this.emitSfx('beer');
        this.cb.onVisualEvent?.({ type: 'item_use', actor, itemId, slot });
        if (!(await this.wait(480, token))) return;

        const ejected = this.shells.shift();
        if (ejected) {
          this.magCursor += 1;
          this.dealerKnownCurrent = null;
          this.inspectedCurrentShell = null;
          this.burnerPhoneHint = null;
          if (ejected === 'live') this.knownLiveTotal = Math.max(0, this.knownLiveTotal - 1);
          else this.knownBlankTotal = Math.max(0, this.knownBlankTotal - 1);
          this.lastEjectedShell = { shell: ejected, id: ++this.ejectCounter };
          this.emitSfx('rack');
          this.cb.onVisualEvent?.({ type: 'eject_shell', shell: ejected, fromActor: actor });
          this.showBanner(
            `배출된 탄환: ${ejected === 'live' ? '실탄!' : '공포탄'}`,
            ejected === 'live' ? 'live' : 'blank',
            isPlayer ? '맥주를 마시고 탄환을 뺐습니다.' : '딜러가 맥주로 탄환을 뺐습니다.'
          );
          if (!(await this.wait(1500, token))) return;
        }

        // If magazine is now empty, reload immediately!
        if (this.shells.length === 0) {
          await this.loadNewMagazine(token, false);
          return;
        }
        break;
      }

      case 'handcuffs': {
        this.emitSfx('handcuffs');
        const target: Actor = isPlayer ? 'dealer' : 'player';
        if (target === 'dealer') {
          this.dealerCuffed = true;
          this.dealerEyeMode = 'cuffed';
          this.showBanner('딜러에게 수갑을 채웠습니다!', 'heal', '딜러의 다음 턴을 건너뜁니다.');
        } else {
          this.playerCuffed = true;
          this.showBanner('딜러가 당신에게 수갑을 채웠습니다!', 'live', '다음 턴을 건너뛰게 됩니다.');
        }
        this.cb.onVisualEvent?.({ type: 'cuff_apply', target });
        if (!(await this.wait(1350, token))) return;
        break;
      }

      case 'handsaw': {
        this.emitSfx('handsaw');
        this.sawedOff = true;
        this.cb.onVisualEvent?.({ type: 'saw_cut' });
        this.showBanner(
          isPlayer ? '총열 절단! 다음 발사 2 데미지' : '딜러가 총열을 잘라냈습니다! (2 데미지)',
          'warn'
        );
        if (!(await this.wait(1450, token))) return;
        break;
      }

      case 'inverter': {
        this.emitSfx('inverter');
        if (this.shells.length > 0) {
          const oldShell = this.shells[0];
          const newShell: ShellType = oldShell === 'live' ? 'blank' : 'live';
          this.shells[0] = newShell;
          if (oldShell === 'live') {
            this.knownLiveTotal = Math.max(0, this.knownLiveTotal - 1);
            this.knownBlankTotal += 1;
          } else {
            this.knownBlankTotal = Math.max(0, this.knownBlankTotal - 1);
            this.knownLiveTotal += 1;
          }
          if (this.inspectedCurrentShell) this.inspectedCurrentShell = newShell;
          if (this.dealerKnownCurrent) this.dealerKnownCurrent = newShell;
          if (this.burnerPhoneHint && this.burnerPhoneHint.indexFromNow === 1) {
            this.burnerPhoneHint = { indexFromNow: 1, shell: newShell };
          }
          if (this.playerPhoneKnowledge.has(this.magCursor)) {
            this.playerPhoneKnowledge.set(this.magCursor, newShell);
          }
          if (this.dealerKnownAt.has(this.magCursor)) {
            this.dealerKnownAt.set(this.magCursor, newShell);
          }
        }
        this.cb.onVisualEvent?.({ type: 'item_use', actor, itemId, slot });
        this.showBanner(
          isPlayer ? '인버터 작동! 탄환 극성 반전' : '딜러가 인버터로 탄환을 반전시켰습니다!',
          'warn',
          '실탄 ↔ 공포탄이 뒤바뀌었습니다.'
        );
        if (!(await this.wait(1350, token))) return;
        break;
      }

      case 'burner_phone': {
        this.emitSfx('burner_phone');
        this.cb.onVisualEvent?.({ type: 'item_use', actor, itemId, slot });
        if (this.shells.length <= 1) {
          this.showBanner('불길한 잡음만 들립니다...', 'neutral', '남은 탄환이 부족합니다.');
        } else {
          const offset = 1 + Math.floor(Math.random() * (this.shells.length - 1));
          const revealed = this.shells[offset];
          const orderNum = offset + 1;
          if (isPlayer) {
            this.playerPhoneKnowledge.set(this.magCursor + offset, revealed);
            this.burnerPhoneHint = { indexFromNow: orderNum, shell: revealed };
            const msg = `${orderNum}번째 탄환... ${revealed === 'live' ? '실탄.' : '공포탄.'}`;
            this.phoneHistory = [msg, ...this.phoneHistory].slice(0, 3);
            this.showBanner(`"${msg}"`, revealed === 'live' ? 'live' : 'blank', '대포폰의 기괴한 목소리가 속삭입니다.');
          } else {
            this.dealerKnownAt.set(this.magCursor + offset, revealed);
            this.showBanner('딜러가 대포폰에 귀를 기울입니다...', 'dealer');
          }
        }
        if (!(await this.wait(1850, token))) return;
        break;
      }

      case 'expired_medicine': {
        const lucky = Math.random() < 0.5;
        this.cb.onVisualEvent?.({ type: 'item_use', actor, itemId, slot });
        const cut = isPlayer ? this.playerDefibCut : this.dealerDefibCut;
        if (lucky) {
          this.emitSfx('medicine_good');
          if (cut) {
            this.showBanner('약이 효과가 있었지만 선이 끊겨 회복 불가!', 'warn');
          } else if (isPlayer) {
            this.playerCharges = Math.min(this.maxCharges, this.playerCharges + 2);
            this.showBanner('운이 좋았습니다! 충전량 +2 회복', 'heal');
          } else {
            this.dealerCharges = Math.min(this.maxCharges, this.dealerCharges + 2);
            this.showBanner('딜러가 유통기한 지난 약으로 +2 회복했습니다.', 'dealer');
          }
          if (!(await this.wait(1500, token))) return;
        } else {
          this.emitSfx('medicine_bad');
          this.shakeCounter++;
          this.cb.onVisualEvent?.({ type: 'screen_shake', strength: 0.5 });
          if (isPlayer) {
            this.playerCharges = Math.max(0, this.playerCharges - 1);
            this.flashDamage('player');
            this.showBanner('부작용! 1 데미지를 입었습니다!', 'live');
          } else {
            this.dealerCharges = Math.max(0, this.dealerCharges - 1);
            this.flashDamage('dealer');
            this.showBanner('딜러가 부작용으로 1 데미지를 입었습니다!', 'heal');
          }
          this.checkSuddenDeathCut();
          if (!(await this.wait(1550, token))) return;
          if (await this.checkVictoryOrDefeat(token)) return;
        }
        break;
      }

      default:
        break;
    }

    // Resume actor's turn after using item
    if (isPlayer) {
      this.isBusy = false;
      this.phase = prevPhase;
      this.cameraPose = 'overview';
      this.emit();
    } else {
      await this.runDealerAI(token);
    }
  }

  private checkSuddenDeathCut() {
    if (this.round === 3 && this.mode === 'classic') {
      let justCut = false;
      if (this.playerCharges <= 2 && this.playerCharges > 0 && !this.playerDefibCut) {
        this.playerDefibCut = true;
        justCut = true;
      }
      if (this.dealerCharges <= 2 && this.dealerCharges > 0 && !this.dealerDefibCut) {
        this.dealerDefibCut = true;
        justCut = true;
      }
      if (justCut) {
        this.emitSfx('defib_cut');
      }
    }
  }

  private async executeShot(shooter: Actor, target: Actor, token: number) {
    const isPlayerShooter = shooter === 'player';
    const isSelfShot = shooter === target;
    const shell = this.shells.shift();
    if (!shell) {
      await this.loadNewMagazine(token, false);
      return;
    }

    // Aim camera beat
    if (isPlayerShooter) {
      this.cameraPose = isSelfShot ? 'aim_self' : 'aim_dealer';
    } else {
      this.cameraPose = isSelfShot ? 'dealer_aim_self' : 'dealer_aim_player';
      this.dealerEyeMode = 'angry';
    }
    this.emit();

    // Dramatic suspense beat before pulling the trigger
    if (!(await this.wait(isPlayerShooter ? 620 : 1050, token))) return;

    this.magCursor += 1;
    this.inspectedCurrentShell = null;
    this.burnerPhoneHint = null;
    this.dealerKnownCurrent = null;
    if (shell === 'live') this.knownLiveTotal = Math.max(0, this.knownLiveTotal - 1);
    else this.knownBlankTotal = Math.max(0, this.knownBlankTotal - 1);

    const dmg = this.sawedOff ? 2 : 1;
    const wasSawed = this.sawedOff;
    this.sawedOff = false;

    if (isPlayerShooter) {
      this.shotsFired += 1;
      this.stats.totalShotsFired += 1;
      saveStats(this.stats);
    }

    this.cb.onVisualEvent?.({ type: 'shot_fire', shooter, target, shell, sawed: wasSawed });

    if (shell === 'live') {
      this.emitSfx(wasSawed ? 'live_shot_sawed' : 'live_shot');
      this.shakeCounter++;
      this.cb.onVisualEvent?.({ type: 'screen_shake', strength: wasSawed ? 1.35 : 1.0 });

      if (target === 'player') {
        this.playerCharges = Math.max(0, this.playerCharges - dmg);
        this.liveHitsTaken += dmg;
        this.flashDamage('player');
        this.emitSfx('player_ring');
        this.dealerEyeMode = 'grin';
        this.showBanner(
          `실탄! ${wasSawed ? '치명타 ' : ''}-${dmg} 데미지`,
          'live',
          isSelfShot ? '자신에게 실탄이 발사되었습니다...' : '딜러의 사격에 명중했습니다.'
        );
      } else {
        this.dealerCharges = Math.max(0, this.dealerCharges - dmg);
        this.dealerHitsDealt += dmg;
        this.flashDamage('dealer');
        this.dealerEyeMode = 'angry';
        this.showBanner(
          `실탄! 딜러에게 ${dmg} 데미지!`,
          'heal',
          isSelfShot ? '딜러가 스스로 실탄을 쐈습니다!' : '정통으로 명중했습니다!'
        );
      }
      this.checkSuddenDeathCut();
    } else {
      this.emitSfx('blank_shot');
      this.flashDamage('blank');
      this.dealerEyeMode = isSelfShot && !isPlayerShooter ? 'grin' : 'normal';
      this.showBanner(
        '공포탄 (CLICK)',
        'blank',
        isSelfShot
          ? isPlayerShooter
            ? '운이 좋았습니다! 한 번 더 당신의 턴입니다.'
            : '딜러가 살아남았습니다. 딜러의 연속 턴!'
          : '아무 일도 일어나지 않았습니다.'
      );
    }

    this.lastEjectedShell = { shell, id: ++this.ejectCounter };
    if (!(await this.wait(420, token))) return;
    this.emitSfx('rack');
    this.cb.onVisualEvent?.({ type: 'eject_shell', shell, fromActor: shooter });

    if (!(await this.wait(shell === 'live' ? 1450 : 1080, token))) return;

    // Check death / round win
    if (await this.checkVictoryOrDefeat(token)) return;

    // Reload if magazine empty
    if (this.shells.length === 0) {
      await this.loadNewMagazine(token, false);
      return;
    }

    // Decide next turn
    const keepTurn = shell === 'blank' && isSelfShot;
    const nextActor: Actor = keepTurn ? shooter : shooter === 'player' ? 'dealer' : 'player';
    await this.beginActorTurn(nextActor, token);
  }

  private async checkVictoryOrDefeat(token: number): Promise<boolean> {
    if (this.playerCharges <= 0) {
      this.emitSfx('gameover');
      this.phase = 'gameover';
      this.isBusy = false;
      this.cameraPose = 'overview';
      this.dealerEyeMode = 'grin';
      this.runSummary = {
        won: false,
        cashedOut: false,
        mode: this.mode,
        cashEarned: 0,
        shotsFired: this.shotsFired,
        liveHitsTaken: this.liveHitsTaken,
        dealerHitsDealt: this.dealerHitsDealt,
        itemsUsed: this.itemsUsed,
        roundsCleared: this.roundsCleared,
        doubleStreak: this.doubleStreak,
      };
      this.showBanner('사망', 'live', '계약서에 따라 당신의 몫은 사라졌습니다.');
      return true;
    }

    if (this.dealerCharges <= 0) {
      this.roundsCleared += 1;
      if (this.round < 3) {
        this.emitSfx('round_clear');
        this.phase = 'round_clear';
        this.cameraPose = 'overview';
        this.showBanner(`ROUND ${this.round} 승리!`, 'heal', '다음 라운드로 진입합니다.');
        if (!(await this.wait(2100, token))) return true;
        await this.startRound(this.round + 1, token);
        return true;
      } else {
        // Won all 3 rounds!
        if (this.mode === 'double_or_nothing') {
          this.emitSfx('victory');
          this.phase = 'double_offer';
          this.isBusy = false;
          this.cameraPose = 'overview';
          this.showBanner(`$${this.currentCash.toLocaleString()} 확보!`, 'heal', '계속해서 판돈을 2배로 걸겠습니까?');
          return true;
        }
        this.emitSfx('victory');
        this.stats.classicWins += 1;
        this.stats.bestCash = Math.max(this.stats.bestCash, this.currentCash);
        saveStats(this.stats);
        this.phase = 'victory';
        this.isBusy = false;
        this.cameraPose = 'overview';
        this.runSummary = {
          won: true,
          cashedOut: false,
          mode: this.mode,
          cashEarned: this.currentCash,
          shotsFired: this.shotsFired,
          liveHitsTaken: this.liveHitsTaken,
          dealerHitsDealt: this.dealerHitsDealt,
          itemsUsed: this.itemsUsed,
          roundsCleared: this.roundsCleared,
          doubleStreak: this.doubleStreak,
        };
        this.showBanner('생존 성공!', 'heal', `상금 $${this.currentCash.toLocaleString()} 획득`);
        return true;
      }
    }
    return false;
  }

  private async runDealerAI(token: number) {
    if (this.shells.length === 0) {
      await this.loadNewMagazine(token, false);
      return;
    }

    // Check burner phone memory for current index
    const remembered = this.dealerKnownAt.get(this.magCursor);
    if (remembered && !this.dealerKnownCurrent) {
      this.dealerKnownCurrent = remembered;
    }

    const totalLeft = this.shells.length;
    const liveLeft = this.shells.filter((s) => s === 'live').length;
    const blankLeft = totalLeft - liveLeft;
    const onlyLive = blankLeft === 0;
    const onlyBlank = liveLeft === 0;

    let known: ShellType | null = this.dealerKnownCurrent;
    if (onlyLive) known = 'live';
    if (onlyBlank) known = 'blank';

    // Helper to consume & execute a dealer item
    const useDealerItem = async (item: ItemInstance) => {
      const idx = this.dealerItems.findIndex((x) => x.uid === item.uid);
      if (idx === -1) return;
      this.dealerItems.splice(idx, 1);
      await this.applyItemEffect('dealer', item.id, item.slot, token);
    };

    const findItem = (id: ItemId) => this.dealerItems.find((i) => i.id === id);

    // 1. Heal with Cigarettes if hurt & not cut
    if (!this.dealerDefibCut && this.dealerCharges < this.maxCharges) {
      const cig = findItem('cigarettes');
      if (cig) {
        await useDealerItem(cig);
        return;
      }
    }

    // 2. Expired medicine if low HP and not cut
    if (!this.dealerDefibCut && this.dealerCharges <= 2 && this.dealerCharges < this.maxCharges) {
      const med = findItem('expired_medicine');
      if (med) {
        await useDealerItem(med);
        return;
      }
    }

    // 3. Handcuffs player if allowed
    if (!this.playerCuffed && !this.playerJustUncuffed && totalLeft > 1) {
      const cuffs = findItem('handcuffs');
      if (cuffs) {
        await useDealerItem(cuffs);
        return;
      }
    }

    // 4. Magnifying glass if current shell unknown and mixed
    if (!known && liveLeft > 0 && blankLeft > 0) {
      const mag = findItem('magnifying_glass');
      if (mag) {
        await useDealerItem(mag);
        return;
      }
    }

    // 5. Burner phone if remaining > 2 and not already known
    if (totalLeft > 2 && this.dealerKnownAt.size === 0) {
      const phone = findItem('burner_phone');
      if (phone) {
        await useDealerItem(phone);
        return;
      }
    }

    // 6. Adrenaline steal smart item from player!
    const adren = findItem('adrenaline');
    if (adren) {
      const stealPriority: ItemId[] = [
        ...(!this.dealerDefibCut && this.dealerCharges < this.maxCharges ? (['cigarettes'] as ItemId[]) : []),
        ...(!known && liveLeft > 0 && blankLeft > 0 ? (['magnifying_glass'] as ItemId[]) : []),
        ...(known === 'live' && !this.sawedOff ? (['handsaw'] as ItemId[]) : []),
        ...(known === 'blank' ? (['inverter', 'beer'] as ItemId[]) : []),
        ...(!this.playerCuffed && !this.playerJustUncuffed ? (['handcuffs'] as ItemId[]) : []),
        'beer',
        'handsaw',
      ];
      for (const targetId of stealPriority) {
        const pIdx = this.playerItems.findIndex((i) => i.id === targetId);
        if (pIdx !== -1) {
          const adrenIdx = this.dealerItems.findIndex((i) => i.uid === adren.uid);
          if (adrenIdx !== -1) this.dealerItems.splice(adrenIdx, 1);
          const stolen = this.playerItems.splice(pIdx, 1)[0];
          this.emitSfx('adrenaline');
          this.showBanner(`딜러가 당신의 [${ITEM_DEFS[stolen.id].name}]을(를) 강탈했습니다!`, 'live');
          if (!(await this.wait(1100, token))) return;
          await this.applyItemEffect('dealer', stolen.id, stolen.slot, token);
          return;
        }
      }
    }

    // 7. Inverter if known BLANK (flips to LIVE!)
    if (known === 'blank') {
      const inv = findItem('inverter');
      if (inv) {
        await useDealerItem(inv);
        return;
      }
    }

    // 8. Handsaw if known LIVE (or strong majority) and not already sawed
    if (!this.sawedOff && (known === 'live' || (!known && liveLeft >= blankLeft + 1))) {
      const saw = findItem('handsaw');
      if (saw) {
        await useDealerItem(saw);
        return;
      }
    }

    // 9. Beer if known BLANK (and no inverter) or uncertain & risky
    if (totalLeft > 1 && (known === 'blank' || (!known && liveLeft === blankLeft && Math.random() < 0.35))) {
      const beer = findItem('beer');
      if (beer) {
        await useDealerItem(beer);
        return;
      }
    }

    // Choose shot target!
    let target: Actor;
    if (known === 'live') {
      target = 'player';
    } else if (known === 'blank') {
      target = 'dealer';
    } else if (liveLeft > blankLeft) {
      target = 'player';
    } else if (blankLeft > liveLeft) {
      target = 'dealer';
    } else {
      // Exact 50/50 toss-up
      target = Math.random() < 0.52 ? 'player' : 'dealer';
    }

    await this.executeShot('dealer', target, token);
  }

  public dispose() {
    this.runToken++;
    this.clearTimers();
  }
}
