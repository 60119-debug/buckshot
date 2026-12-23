export type ShellType = 'live' | 'blank';

export type ItemId =
  | 'magnifying_glass'
  | 'cigarettes'
  | 'beer'
  | 'handcuffs'
  | 'handsaw'
  | 'inverter'
  | 'burner_phone'
  | 'adrenaline'
  | 'expired_medicine';

export type GameMode = 'classic' | 'double_or_nothing';

export type GamePhase =
  | 'menu'
  | 'waiver'
  | 'round_intro'
  | 'loading_show'
  | 'loading_rack'
  | 'player_turn'
  | 'player_aim'
  | 'player_steal'
  | 'action_anim'
  | 'dealer_turn'
  | 'round_clear'
  | 'double_offer'
  | 'victory'
  | 'gameover';

export type Actor = 'player' | 'dealer';

export type CameraPose =
  | 'menu'
  | 'overview'
  | 'aim_dealer'
  | 'aim_self'
  | 'inspect_shell'
  | 'dealer_turn'
  | 'load_view'
  | 'dealer_aim_player'
  | 'dealer_aim_self'
  | 'sudden_death'
  | 'item_box_view';

export interface ItemInstance {
  uid: string;
  id: ItemId;
  slot: number; // 0..7
}

export interface ItemDefinition {
  id: ItemId;
  name: string;
  english: string;
  shortDesc: string;
  detailDesc: string;
  accent: string;
  doubleOnly?: boolean;
  maxPerTray?: number;
}

export const ITEM_DEFS: Record<ItemId, ItemDefinition> = {
  magnifying_glass: {
    id: 'magnifying_glass',
    name: '돋보기',
    english: 'MAGNIFYING GLASS',
    shortDesc: '현재 탄환 확인',
    detailDesc: '약실에 장전된 현재 탄환이 실탄인지 공포탄인지 몰래 확인합니다.',
    accent: '#c8b88a',
  },
  cigarettes: {
    id: 'cigarettes',
    name: '담배',
    english: 'CIGARETTES',
    shortDesc: '충전량 +1 회복',
    detailDesc: '담배를 한 개비 피워 체력(충전량)을 1 회복합니다. 선 절단 시 효과 없음.',
    accent: '#d6cfc2',
  },
  beer: {
    id: 'beer',
    name: '맥주',
    english: 'BEER',
    shortDesc: '현재 탄환 배출',
    detailDesc: '맥주를 마시고 펌프를 당겨 현재 탄환을 쏘지 않고 배출합니다.',
    accent: '#6f9c7e',
  },
  handcuffs: {
    id: 'handcuffs',
    name: '수갑',
    english: 'HANDCUFFS',
    shortDesc: '상대 1턴 건너뛰기',
    detailDesc: '상대방의 다음 턴을 건너뛰게 합니다. 이미 채워져 있으면 사용 불가.',
    accent: '#9da7b0',
    maxPerTray: 2,
  },
  handsaw: {
    id: 'handsaw',
    name: '쇠톱',
    english: 'HAND SAW',
    shortDesc: '다음 발사 2 데미지',
    detailDesc: '총열을 잘라내어 이번 발사의 데미지를 2배(2 데미지)로 만듭니다.',
    accent: '#c46c4e',
    maxPerTray: 2,
  },
  inverter: {
    id: 'inverter',
    name: '인버터',
    english: 'INVERTER',
    shortDesc: '현재 탄환 반전',
    detailDesc: '약실 속 현재 탄환의 극성을 반전시킵니다 (실탄 ↔ 공포탄).',
    accent: '#c4453c',
    doubleOnly: true,
  },
  burner_phone: {
    id: 'burner_phone',
    name: '대포폰',
    english: 'BURNER PHONE',
    shortDesc: '무작위 탄환 위치 확인',
    detailDesc: '앞으로 장전된 탄환 중 무작위 한 발의 순서와 종류를 알려줍니다.',
    accent: '#8ca0ab',
    doubleOnly: true,
  },
  adrenaline: {
    id: 'adrenaline',
    name: '아드레날린',
    english: 'ADRENALINE',
    shortDesc: '상대 아이템 강탈 사용',
    detailDesc: '상대방 테이블의 아이템 하나를 훔쳐 즉시 사용합니다. 아드레날린 제외.',
    accent: '#d99638',
    doubleOnly: true,
  },
  expired_medicine: {
    id: 'expired_medicine',
    name: '유통기한 지난 약',
    english: 'EXPIRED MEDICINE',
    shortDesc: '50% +2 회복 / 50% -1 피해',
    detailDesc: '50% 확률로 충전량 +2 회복, 50% 확률로 1 데미지를 입습니다.',
    accent: '#cf7430',
    doubleOnly: true,
  },
};

export const CLASSIC_ITEM_POOL: ItemId[] = [
  'magnifying_glass',
  'cigarettes',
  'beer',
  'handcuffs',
  'handsaw',
];

export const DOUBLE_ITEM_POOL: ItemId[] = [
  'magnifying_glass',
  'cigarettes',
  'beer',
  'handcuffs',
  'handsaw',
  'inverter',
  'burner_phone',
  'adrenaline',
  'expired_medicine',
];

export interface PersistedStats {
  playerName: string;
  classicWins: number;
  bestCash: number;
  totalRuns: number;
  totalShotsFired: number;
}

export interface BannerMessage {
  id: number;
  text: string;
  subtext?: string;
  tone: 'neutral' | 'live' | 'blank' | 'warn' | 'heal' | 'dealer';
}

export interface ShellRevealInfo {
  shells: ShellType[]; // Displayed in order before shuffling (lives first, then blanks)
  liveCount: number;
  blankCount: number;
}

export interface RunSummary {
  won: boolean;
  cashedOut: boolean;
  mode: GameMode;
  cashEarned: number;
  shotsFired: number;
  liveHitsTaken: number;
  dealerHitsDealt: number;
  itemsUsed: number;
  roundsCleared: number;
  doubleStreak: number;
}

export interface GameSnapshot {
  mode: GameMode;
  phase: GamePhase;
  round: number; // 1, 2, 3
  doubleStreak: number; // 0 = base 3 rounds, 1 = 1st double, ...
  currentCash: number;
  playerName: string;
  playerCharges: number;
  dealerCharges: number;
  maxCharges: number;
  playerDefibCut: boolean;
  dealerDefibCut: boolean;
  playerCuffed: boolean;
  dealerCuffed: boolean;
  playerJustUncuffed: boolean;
  dealerJustUncuffed: boolean;
  sawedOff: boolean;
  currentActor: Actor;
  shellsRemaining: number;
  shellReveal: ShellRevealInfo | null;
  knownLiveTotal: number;
  knownBlankTotal: number;
  playerItems: ItemInstance[];
  dealerItems: ItemInstance[];
  inspectedCurrentShell: ShellType | null;
  burnerPhoneHint: { indexFromNow: number; shell: ShellType } | null;
  lastEjectedShell: { shell: ShellType; id: number } | null;
  banner: BannerMessage | null;
  hoveredItem: { owner: Actor; uid: string; id: ItemId } | null;
  hoveredGun: boolean;
  muted: boolean;
  isBusy: boolean;
  cameraPose: CameraPose;
  damageFlash: 'none' | 'player' | 'dealer' | 'blank';
  runSummary: RunSummary | null;
  stats: PersistedStats;
  phoneHistory: string[];
  screenShakeId: number;
  dealerEyeMode: 'normal' | 'angry' | 'grin' | 'cuffed';
}

export interface EngineCallbacks {
  onSnapshot: (snap: GameSnapshot) => void;
  onSound?: (sfx: string) => void;
  onVisualEvent?: (event: SceneVisualEvent) => void;
}

export type SceneVisualEvent =
  | { type: 'load_rack_step'; index: number; total: number }
  | { type: 'shot_fire'; shooter: Actor; target: Actor; shell: ShellType; sawed: boolean }
  | { type: 'eject_shell'; shell: ShellType; fromActor: Actor }
  | { type: 'item_use'; actor: Actor; itemId: ItemId; slot: number; shell?: ShellType }
  | { type: 'saw_cut' }
  | { type: 'cuff_apply'; target: Actor }
  | { type: 'cuff_break'; target: Actor }
  | { type: 'defib_shock'; target: Actor }
  | { type: 'waiver_stamp' }
  | { type: 'screen_shake'; strength: number }
  | { type: 'item_box_reveal'; playerAdded: ItemInstance[]; dealerAdded: ItemInstance[] };
