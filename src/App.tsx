import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crosshair,
  HelpCircle,
  Home,
  RotateCcw,
  ShieldAlert,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { ItemIcon } from './components/ItemIcon';
import { BuckshotEngine } from './game/engine';
import { MultiplayerClient, type RoomLobbyState } from './game/multiplayerClient';
import { BuckshotScene3D } from './game/scene3d';
import { sound } from './game/sound';
import {
  ITEM_DEFS,
  type Actor,
  type GameMode,
  type GameSnapshot,
  type ItemId,
  type SceneVisualEvent,
} from './game/types';

function ChargePips({
  label,
  charges,
  max,
  cut,
  cuffed,
  active,
  round,
  align = 'left',
}: {
  label: string;
  charges: number;
  max: number;
  cut: boolean;
  cuffed: boolean;
  active: boolean;
  round: number;
  align?: 'left' | 'right';
}) {
  return (
    <div className={`flex flex-col gap-1 ${align === 'right' ? 'items-end' : 'items-start'}`}>
      <div className="flex items-center gap-2 text-xs font-mono tracking-wider">
        <span className={active ? 'text-[#f2e8bd] font-bold' : cut ? 'text-[#e0574a] font-bold' : 'text-[#a5b59d]'}>
          {active ? '▶ ' : ''}
          {label}
        </span>
        {cuffed && (
          <span className="text-[#d99d3b] font-semibold">구속됨</span>
        )}
        {cut && (
          <span className="text-[#ef5244] font-semibold">선 절단</span>
        )}
      </div>
      <div className="flex items-center gap-1">
        {Array.from({ length: max }).map((_, i) => {
          const filled = i < charges;
          const isCutZone = round === 3 && i < 2;
          return (
            <div
              key={i}
              className={`w-5 h-6 flex items-center justify-center border transition-colors ${
                filled
                  ? isCutZone && cut
                    ? 'bg-[#a8261e] border-[#ef6c5e] text-[#ffd4cf]'
                    : 'bg-[#3c6e46] border-[#8ce09b] text-[#e4ffe8]'
                  : 'bg-[#121612]/80 border-[#364236] text-[#283028]'
              }`}
            >
              <Zap className="w-3 h-3" strokeWidth={2.4} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<BuckshotEngine | null>(null);
  const mpRef = useRef<MultiplayerClient | null>(null);
  const mpActiveRef = useRef(false);
  const sceneRef = useRef<BuckshotScene3D | null>(null);

  const [snap, setSnap] = useState<GameSnapshot | null>(null);
  const [waiverName, setWaiverName] = useState('PLAYER');
  const [showHelp, setShowHelp] = useState(false);

  // Multiplayer state
  const [showMpModal, setShowMpModal] = useState(false);
  const [mpLobby, setMpLobby] = useState<RoomLobbyState | null>(null);
  const [mpStatus, setMpStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [mpError, setMpError] = useState<string | null>(null);
  const [mpOpponentName, setMpOpponentName] = useState('상대방');
  const [mpRematchReady, setMpRematchReady] = useState<[boolean, boolean]>([false, false]);
  const [mpMode, setMpMode] = useState<GameMode>('classic');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [isMuted, setIsMuted] = useState(sound.muted);
  const [localHoverItem, setLocalHoverItem] = useState<{ owner: Actor; uid: string; id: ItemId } | null>(null);
  const [localHoverGun, setLocalHoverGun] = useState(false);

  const isMpGame = Boolean(mpLobby?.started);

  useEffect(() => {
    mpActiveRef.current = Boolean(mpLobby?.started);
  }, [mpLobby]);

  useEffect(() => {
    const engine = new BuckshotEngine({
      onSnapshot: (next) => {
        if (mpActiveRef.current) return;
        setSnap(next);
        setIsMuted(next.muted);
        sceneRef.current?.updateSnapshot(next);
      },
      onVisualEvent: (ev: SceneVisualEvent) => {
        if (mpActiveRef.current) return;
        sceneRef.current?.triggerVisualEvent(ev);
      },
    });
    engineRef.current = engine;

    const mp = new MultiplayerClient({
      onStatus: (st) => setMpStatus(st),
      onLobby: (lobby) => {
        setMpLobby(lobby);
        if (lobby) {
          setMpMode(lobby.mode);
          setMpError(null);
          if (lobby.started) {
            setShowMpModal(false);
          }
        } else {
          setMpRematchReady([false, false]);
          setLocalHoverItem(null);
          setLocalHoverGun(false);
        }
      },
      onSnapshot: (next, oppName, rematchReady) => {
        mpActiveRef.current = true;
        next.muted = sound.muted;
        setSnap(next);
        setMpOpponentName(oppName);
        setMpRematchReady(rematchReady);
        sceneRef.current?.updateSnapshot(next);
        if (next.phase === 'victory' || next.phase === 'gameover') {
          sound.setMusicIntensity(0);
        } else if (next.mode === 'double_or_nothing') {
          sound.setMusicIntensity(2);
        } else {
          sound.setMusicIntensity(next.round >= 3 ? 3 : next.round === 2 ? 2 : 1);
        }
      },
      onVisualEvent: (ev) => {
        sceneRef.current?.triggerVisualEvent(ev);
      },
      onError: (msg) => {
        setMpError(msg);
      },
    });
    mpRef.current = mp;

    const initial = engine.getSnapshot();
    setSnap(initial);
    setWaiverName(initial.stats.playerName || 'PLAYER');

    if (mountRef.current) {
      const scene = new BuckshotScene3D(mountRef.current, initial, {
        onClickGun: () => {
          if (mpActiveRef.current) mp.pickUpGun();
          else engine.pickUpGun();
        },
        onClickItem: (owner: Actor, uid: string) => {
          if (mpActiveRef.current) {
            if (owner === 'player') mp.useItem(uid);
            else mp.stealItem(uid);
          } else {
            if (owner === 'player') void engine.playerUseItem(uid);
            else void engine.playerStealItem(uid);
          }
        },
        onHoverItem: (info) => {
          if (mpActiveRef.current) {
            if (info) sound.play('hover');
            setLocalHoverItem(info);
          } else {
            engine.setHoveredItem(info);
          }
        },
        onHoverGun: (h) => {
          if (mpActiveRef.current) {
            if (h) sound.play('hover');
            setLocalHoverGun(h);
          } else {
            engine.setHoveredGun(h);
          }
        },
      });
      sceneRef.current = scene;
    }

    // Auto-open multiplayer lobby when user visits an invite link (?room=XXXX)
    const params = new URLSearchParams(window.location.search);
    const invitedCode = params.get('room');
    if (invitedCode) {
      const clean = invitedCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (clean) {
        setJoinCodeInput(clean);
        setShowMpModal(true);
      }
    }

    return () => {
      mp.dispose();
      mpRef.current = null;
      sceneRef.current?.dispose();
      sceneRef.current = null;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleToggleMute = () => {
    const nextMuted = !sound.muted;
    sound.setMuted(nextMuted);
    setIsMuted(nextMuted);
    if (!isMpGame) {
      engineRef.current?.toggleMute();
    }
  };

  const handlePickGun = () => {
    if (isMpGame) mpRef.current?.pickUpGun();
    else engineRef.current?.pickUpGun();
  };

  const handlePutDownGun = () => {
    if (isMpGame) mpRef.current?.putDownGun();
    else engineRef.current?.putDownGun();
  };

  const handlePreviewAim = (target: Actor) => {
    if (isMpGame) mpRef.current?.previewAimTarget(target);
    else engineRef.current?.previewAimTarget(target);
  };

  const handleFire = (target: Actor) => {
    if (isMpGame) mpRef.current?.fire(target);
    else void engineRef.current?.playerFire(target);
  };

  const handleUseItem = (uid: string) => {
    if (isMpGame) mpRef.current?.useItem(uid);
    else void engineRef.current?.playerUseItem(uid);
  };

  const handleStealItem = (uid: string) => {
    if (isMpGame) mpRef.current?.stealItem(uid);
    else void engineRef.current?.playerStealItem(uid);
  };

  const handleReturnHome = () => {
    if (mpLobby || isMpGame) {
      mpRef.current?.leaveRoom();
      mpActiveRef.current = false;
      setMpLobby(null);
      setShowMpModal(false);
    }
    engineRef.current?.returnToMenu();
    const fresh = engineRef.current?.getSnapshot();
    if (fresh) {
      setSnap(fresh);
      sceneRef.current?.updateSnapshot(fresh);
    }
  };

  const handleCreateRoom = () => {
    setMpError(null);
    void mpRef.current?.createRoom(waiverName, mpMode).catch((err: unknown) => {
      setMpError(err instanceof Error ? err.message : '방 생성에 실패했습니다.');
    });
  };

  const handleJoinRoom = () => {
    setMpError(null);
    void mpRef.current?.joinRoom(joinCodeInput, waiverName).catch((err: unknown) => {
      setMpError(err instanceof Error ? err.message : '방 입장에 실패했습니다.');
    });
  };

  const handleCopyInviteLink = () => {
    if (!mpLobby) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(mpLobby.code)}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
    }
    setCopiedInvite(true);
    sound.play('click');
    window.setTimeout(() => setCopiedInvite(false), 1800);
  };

  // Keyboard shortcuts for crisp responsiveness
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cur = snap;
      if (!cur) return;
      if (e.key === 'Escape') {
        if (showHelp) setShowHelp(false);
        else if (showMpModal && !isMpGame) setShowMpModal(false);
        else if (cur.phase === 'player_aim' || cur.phase === 'player_steal') handlePutDownGun();
      } else if (e.key === ' ' && cur.phase === 'player_turn' && !showMpModal) {
        e.preventDefault();
        handlePickGun();
      } else if ((e.key === '1' || e.key === 'ArrowUp') && cur.phase === 'player_aim') {
        handleFire('dealer');
      } else if ((e.key === '2' || e.key === 'ArrowDown') && cur.phase === 'player_aim') {
        handleFire('player');
      } else if (e.key.toLowerCase() === 'm') {
        handleToggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [snap, showHelp, showMpModal, isMpGame]);

  const eng = engineRef.current;

  const isInGame =
    snap !== null &&
    snap.phase !== 'menu' &&
    snap.phase !== 'waiver';

  const opponentLabel = isMpGame ? mpOpponentName : '딜러 (DEALER)';
  const opponentShort = isMpGame ? mpOpponentName : '딜러';
  const activeHoveredItem = isMpGame ? localHoverItem : snap?.hoveredItem ?? null;
  const activeHoveredGun = isMpGame ? localHoverGun : Boolean(snap?.hoveredGun);
  const hoveredDef = activeHoveredItem ? ITEM_DEFS[activeHoveredItem.id] : null;
  const isShakeActive = snap?.damageFlash === 'player' || snap?.damageFlash === 'dealer';

  const bannerToneClass =
    snap?.banner?.tone === 'live'
      ? 'bg-[#1c0b09]/92 border-[#a83228] text-[#ffb5ad]'
      : snap?.banner?.tone === 'blank'
        ? 'bg-[#0b1619]/92 border-[#477e94] text-[#b8e2f0]'
        : snap?.banner?.tone === 'heal'
          ? 'bg-[#0b170e]/92 border-[#4e995c] text-[#b9f2c2]'
          : snap?.banner?.tone === 'warn'
            ? 'bg-[#1c150a]/92 border-[#b58134] text-[#f2d094]'
            : snap?.banner?.tone === 'dealer'
              ? 'bg-[#141010]/92 border-[#6e5652] text-[#dfd1cf]'
              : 'bg-[#101310]/90 border-[#4b5649] text-[#dce4d6]';

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#090a09]">
      {/* Dedicated WebGL Mount Container (always mounted & never keyed/remounted) */}
      <div
        ref={mountRef}
        className={`absolute inset-0 w-full h-full ${isShakeActive ? 'animate-shake' : ''}`}
      />

      {/* Atmospheric CRT Scanlines & Vignette (pointer-events-none, no backdrop-filter) */}
      <div className="pointer-events-none absolute inset-0 crt-scanlines opacity-55" />
      <div className="pointer-events-none absolute inset-0 crt-vignette" />
      <div className="pointer-events-none absolute inset-0 grit-grain" />

      {snap && eng && (
        <>

      {/* Impact / Damage Flash Overlay */}
      {snap.damageFlash === 'player' && (
        <div className="pointer-events-none absolute inset-0 hit-vignette transition-opacity duration-200" />
      )}
      {snap.damageFlash === 'dealer' && (
        <div className="pointer-events-none absolute inset-0 bg-[#d9c5a2]/12 transition-opacity duration-150" />
      )}
      {snap.damageFlash === 'blank' && (
        <div className="pointer-events-none absolute inset-0 blank-flash transition-opacity duration-150" />
      )}

      {/* ===================== TITLE MENU ===================== */}
      {snap.phase === 'menu' && (
        <div className="absolute inset-0 z-20 flex flex-col justify-between p-6 md:p-10 pointer-events-none">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3 text-xs font-mono text-[#9ba896] tracking-widest">
              <span>12-GAUGE TABLETOP</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">최고 상금 ${snap.stats.bestCash.toLocaleString()}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">생존 {snap.stats.classicWins}회</span>
            </div>
            <div className="flex items-center gap-2 pointer-events-auto">
              <button
                onClick={() => setShowHelp(true)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-mono bg-[#111411]/88 border border-[#444e42] text-[#c9d4c2] hover:bg-[#1e241e] transition-colors cursor-pointer whitespace-nowrap"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>규칙</span>
              </button>
              <button
                onClick={handleToggleMute}
                className="p-2 bg-[#111411]/88 border border-[#444e42] text-[#c9d4c2] hover:bg-[#1e241e] transition-colors cursor-pointer"
                aria-label={isMuted ? '소리 켜기' : '소리 끄기'}
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex flex-col items-start max-w-xl gap-5 mb-4 pointer-events-auto animate-fade-up">
            <div>
              <h1
                className="font-display title-flicker text-[clamp(3rem,7vw,5.4rem)] font-bold leading-[0.95] tracking-tight text-[#e8e3d3]"
                style={{ textShadow: '0 4px 28px rgba(0,0,0,0.92)' }}
              >
                벅샷 룰렛
              </h1>
              <p className="mt-1.5 font-mono text-sm tracking-[0.28em] text-[#a39f8c]">
                BUCKSHOT ROULETTE
              </p>
            </div>

            {/* Mode Selector (Clean Segmented Buttons) */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => eng.setMode('classic')}
                className={`px-4 py-2 text-xs font-mono border transition-colors cursor-pointer whitespace-nowrap ${
                  snap.mode === 'classic'
                    ? 'bg-[#e3dac0] text-[#11120e] border-[#e3dac0] font-bold'
                    : 'bg-[#111411]/88 text-[#aeb8a9] border-[#424d40] hover:border-[#788773]'
                }`}
              >
                일반 모드 (3라운드)
              </button>
              <button
                onClick={() => eng.setMode('double_or_nothing')}
                className={`px-4 py-2 text-xs font-mono border transition-colors cursor-pointer whitespace-nowrap ${
                  snap.mode === 'double_or_nothing'
                    ? 'bg-[#b33228] text-[#fff2ee] border-[#db5448] font-bold'
                    : 'bg-[#111411]/88 text-[#c99b95] border-[#593330] hover:border-[#9e453e]'
                }`}
              >
                더블 오어 낫씽
              </button>
            </div>

            <p className="text-sm text-[#c4ccc0] leading-relaxed max-w-md bg-[#0b0d0b]/70 px-3 py-2 border border-[#2b332a]">
              {snap.mode === 'classic'
                ? '12게이지 산탄총으로 딜러와 3라운드 승부를 겨룹니다. 3라운드에서 체력이 2 이하로 떨어지면 제세동기 선이 절단되어 회복할 수 없습니다.'
                : '확장 아이템(인버터·대포폰·아드레날린·유통기한 지난 약)이 모두 등장하며, 승리할 때마다 상금을 걸고 2배 도전에 나설 수 있습니다.'}
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => eng.openWaiver()}
                className="px-10 py-3.5 text-base font-bold tracking-wider bg-[#d6ccb0] text-[#0d0e0c] hover:bg-[#f0e7cf] active:scale-[0.98] transition-all border border-[#fff2cf] shadow-[0_10px_32px_rgba(0,0,0,0.65)] cursor-pointer whitespace-nowrap"
              >
                혼자 하기
              </button>
              <button
                onClick={() => {
                  setMpError(null);
                  setMpMode(snap.mode);
                  setShowMpModal(true);
                }}
                className="flex items-center gap-2 px-6 py-3.5 text-base font-bold tracking-wider bg-[#1d2d21]/92 text-[#d5f5d9] hover:bg-[#29402e] active:scale-[0.98] transition-all border border-[#6ca876] shadow-[0_10px_32px_rgba(0,0,0,0.65)] cursor-pointer whitespace-nowrap"
              >
                <Users className="w-5 h-5" />
                <span>친구와 대전 (링크 초대)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== WAIVER SIGNING ===================== */}
      {snap.phase === 'waiver' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-black/72">
          <div className="paper-waiver w-full max-w-md p-6 md:p-8 text-[#1c1813] border border-[#6b5c46] animate-fade-up">
            <div className="border-b-2 border-[#2a2219] pb-3 mb-4 flex items-end justify-between">
              <div>
                <h2 className="font-display text-2xl font-bold tracking-wide text-[#17120e]">
                  면책 동의 각서
                </h2>
                <p className="font-mono text-[11px] tracking-widest text-[#4d4030]">
                  GENERAL RELEASE OF LIABILITY
                </p>
              </div>
              <span className="font-mono text-xs text-[#69221c] font-bold">
                {snap.mode === 'double_or_nothing' ? 'DOUBLE OR NOTHING' : 'STANDARD'}
              </span>
            </div>

            <p className="text-xs leading-relaxed text-[#2e261d] mb-5">
              본인은 본 시설에서 진행되는 12게이지 산탄총 게임에 자발적으로 참여하며,
              발생할 수 있는 신체적 손상 및 사망에 대해 시설과 딜러에게 어떠한 법적
              책임도 묻지 않을 것에 서명합니다.
            </p>

            <label className="block mb-2 font-mono text-xs font-bold text-[#2b2218]">
              참가자 서명 (최대 6자)
            </label>
            <input
              type="text"
              maxLength={6}
              value={waiverName}
              onChange={(e) => setWaiverName(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') eng.signWaiverAndStart(waiverName);
              }}
              placeholder="PLAYER"
              className="w-full px-3 py-2.5 mb-5 font-mono text-xl font-bold tracking-[0.22em] text-center uppercase bg-[#ebe5d5] border-2 border-[#2c241b] text-[#17120e] focus:outline-none focus:border-[#9e261e]"
              autoFocus
            />

            <div className="flex items-center gap-3">
              <button
                onClick={() => eng.returnToMenu()}
                className="px-4 py-2.5 text-xs font-mono font-semibold border border-[#5c4f3d] text-[#2e251c] hover:bg-[#c9bfa6] transition-colors cursor-pointer whitespace-nowrap"
              >
                취소
              </button>
              <button
                onClick={() => eng.signWaiverAndStart(waiverName)}
                className="flex-1 py-2.5 text-sm font-bold tracking-wider bg-[#1d1712] text-[#ede5d1] hover:bg-[#8f241c] transition-colors cursor-pointer whitespace-nowrap"
              >
                서명 및 시작
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== IN-GAME MINIMAL TOP HUD ===================== */}
      {isInGame && (
        <div className="pointer-events-none absolute top-0 left-0 right-0 z-10 px-4 py-3 md:px-6 md:py-4 flex items-start justify-between gap-4">
          {/* Left: Dealer Charges */}
          <div className="bg-[#0d100d]/82 border border-[#3a4238] px-3 py-2">
            <ChargePips
              label={opponentLabel}
              charges={snap.dealerCharges}
              max={snap.maxCharges}
              cut={snap.dealerDefibCut}
              cuffed={snap.dealerCuffed}
              active={snap.currentActor === 'dealer'}
              round={snap.round}
              align="left"
            />
          </div>

          {/* Center: Minimal Round / Shell Tally */}
          <div className="hidden sm:flex flex-col items-center gap-1 bg-[#0d100d]/84 border border-[#3a4238] px-4 py-1.5 font-mono">
            <div className="flex items-center gap-2 text-xs text-[#c7d1bf] tabular-nums">
              <span>
                {isMpGame && mpLobby ? `ROOM ${mpLobby.code} · ` : ''}
                {snap.mode === 'double_or_nothing'
                  ? `세트 ${snap.doubleStreak + 1} · R${snap.round}`
                  : `ROUND ${snap.round}/3`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-[#e3cf8e] font-bold">${snap.currentCash.toLocaleString()}</span>
            </div>
            <div className="flex items-center gap-3 text-xs tabular-nums">
              <span className="text-[#e6695e]">실탄 {snap.knownLiveTotal}</span>
              <span className="text-[#7ec3d9]">공포탄 {snap.knownBlankTotal}</span>
              <span className="text-[#99a693]">잔탄 {snap.shellsRemaining}</span>
            </div>
          </div>

          {/* Right: Player Charges + Utility */}
          <div className="flex items-start gap-2">
            <div className="bg-[#0d100d]/82 border border-[#3a4238] px-3 py-2">
              <ChargePips
                label={snap.playerName}
                charges={snap.playerCharges}
                max={snap.maxCharges}
                cut={snap.playerDefibCut}
                cuffed={snap.playerCuffed}
                active={snap.currentActor === 'player'}
                round={snap.round}
                align="right"
              />
            </div>
            <div className="flex flex-col gap-1.5 pointer-events-auto">
              <button
                onClick={handleToggleMute}
                className="p-2 bg-[#0d100d]/86 border border-[#3a4238] text-[#b9c4b2] hover:bg-[#1b211b] cursor-pointer"
                aria-label={isMuted ? '소리 켜기' : '소리 끄기'}
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              <button
                onClick={() => setShowHelp(true)}
                className="p-2 bg-[#0d100d]/86 border border-[#3a4238] text-[#b9c4b2] hover:bg-[#1b211b] cursor-pointer"
                aria-label="규칙 보기"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleReturnHome}
                className="p-2 bg-[#0d100d]/86 border border-[#3a4238] text-[#b9c4b2] hover:bg-[#1b211b] cursor-pointer"
                aria-label="메인 메뉴"
              >
                <Home className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle Active Modifiers Strip (Top-Left below Dealer bar) */}
      {isInGame && (snap.sawedOff || snap.burnerPhoneHint) && (
        <div className="pointer-events-none absolute top-[84px] left-4 md:left-6 z-10 flex flex-col gap-1.5 font-mono text-xs">
          {snap.sawedOff && (
            <div className="bg-[#29120d]/92 border border-[#c75534] text-[#ffb899] px-2.5 py-1 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>총열 절단됨 · 다음 발사 2 데미지</span>
            </div>
          )}
          {snap.burnerPhoneHint && (
            <div className="bg-[#101c1f]/92 border border-[#5694a8] text-[#b8e6f5] px-2.5 py-1">
              대포폰: {snap.burnerPhoneHint.indexFromNow}번째 탄환 ={' '}
              <strong className={snap.burnerPhoneHint.shell === 'live' ? 'text-[#ff786b]' : 'text-[#87d8f0]'}>
                {snap.burnerPhoneHint.shell === 'live' ? '실탄' : '공포탄'}
              </strong>
            </div>
          )}
        </div>
      )}

      {/* Center Shell Loading Preview Strip */}
      {snap.shellReveal && (
        <div className="pointer-events-none absolute top-[24%] left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-2 bg-[#0b0e0b]/88 border border-[#4a5448] px-5 py-3 animate-fade-up">
          <div className="flex items-center gap-2">
            {snap.shellReveal.shells.map((sh, i) => (
              <div
                key={i}
                className={`w-6 h-12 flex flex-col justify-end border ${
                  sh === 'live'
                    ? 'bg-[#b3271e] border-[#f06e65]'
                    : 'bg-[#356b80] border-[#7fc4db]'
                }`}
              >
                <div className="h-3.5 w-full bg-[#c9a24b] border-t border-[#3b2c0c]" />
              </div>
            ))}
          </div>
          <div className="font-mono text-xs text-[#d6dfd0] flex items-center gap-3 tabular-nums">
            <span className="text-[#f27c72] font-bold">실탄 {snap.shellReveal.liveCount}</span>
            <span>/</span>
            <span className="text-[#8ad0e6] font-bold">공포탄 {snap.shellReveal.blankCount}</span>
          </div>
        </div>
      )}

      {/* Diegetic Action Banner */}
      {isInGame && snap.banner && snap.phase !== 'double_offer' && snap.phase !== 'victory' && snap.phase !== 'gameover' && (
        <div
          key={snap.banner.id}
          className={`pointer-events-none absolute bottom-[124px] md:bottom-[132px] left-1/2 z-20 px-5 py-2.5 border text-center max-w-[92vw] animate-banner-in ${bannerToneClass}`}
        >
          <div className="text-sm md:text-base font-bold tracking-wide whitespace-nowrap">
            {snap.banner.text}
          </div>
          {snap.banner.subtext && (
            <div className="mt-0.5 text-[11px] font-mono opacity-85 whitespace-nowrap">
              {snap.banner.subtext}
            </div>
          )}
        </div>
      )}

      {/* Hover Tooltip when hovering 3D prop or shotgun */}
      {hoveredDef && (snap.phase === 'player_turn' || snap.phase === 'player_steal') && (
        <div className="pointer-events-none absolute top-[18%] left-1/2 -translate-x-1/2 z-20 bg-[#0d100d]/92 border border-[#72806d] px-4 py-2 text-center max-w-xs">
          <div className="text-xs font-bold text-[#f0e9d2]">
            {hoveredDef.name} <span className="font-mono font-normal text-[#96a690]">({hoveredDef.shortDesc})</span>
          </div>
          <div className="text-[11px] text-[#c2ccc0] mt-0.5">{hoveredDef.detailDesc}</div>
        </div>
      )}
      {activeHoveredGun && snap.phase === 'player_turn' && (
        <div className="pointer-events-none absolute top-[44%] left-1/2 -translate-x-1/2 z-20 bg-[#17140d]/90 border border-[#c2b28a] px-3 py-1.5 text-xs font-mono font-bold text-[#f2e8cc] whitespace-nowrap">
          클릭하여 12게이지 산탄총 들기
        </div>
      )}

      {/* ===================== BOTTOM UNIFIED CONTROL DOCK ===================== */}
      {(snap.phase === 'player_turn' || snap.phase === 'player_aim' || snap.phase === 'player_steal') && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(940px,96vw)] flex flex-col items-center gap-2 pointer-events-auto">
          {/* Player Turn: Primary Pickup Gun + Compact Item Tray */}
          {snap.phase === 'player_turn' && (
            <div className="w-full bg-[#0d100d]/90 border border-[#444f41] px-3 py-2.5 flex flex-wrap md:flex-nowrap items-center justify-between gap-2.5 shadow-[0_12px_36px_rgba(0,0,0,0.75)]">
              <button
                onClick={handlePickGun}
                className="flex items-center gap-2 px-5 py-2.5 text-sm font-bold bg-[#d9cfb2] text-[#11120e] hover:bg-[#f2e8cc] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <Crosshair className="w-4 h-4" />
                <span>총 들기</span>
              </button>

              <div className="flex items-center gap-1.5 overflow-x-auto max-w-full py-0.5 custom-scroll">
                {snap.playerItems.length === 0 ? (
                  <span className="font-mono text-xs text-[#7c8a77] px-2 whitespace-nowrap">
                    보유 아이템 없음
                  </span>
                ) : (
                  snap.playerItems.map((item) => {
                    const def = ITEM_DEFS[item.id];
                    const disabled =
                      (item.id === 'handcuffs' && (snap.dealerCuffed || snap.dealerJustUncuffed)) ||
                      (item.id === 'handsaw' && snap.sawedOff) ||
                      (item.id === 'adrenaline' &&
                        snap.dealerItems.filter((d) => {
                          if (d.id === 'adrenaline') return false;
                          if (d.id === 'handcuffs' && (snap.dealerCuffed || snap.dealerJustUncuffed)) return false;
                          if (d.id === 'handsaw' && snap.sawedOff) return false;
                          return true;
                        }).length === 0);
                    return (
                      <button
                        key={item.uid}
                        onClick={() => handleUseItem(item.uid)}
                        onMouseEnter={() => {
                          if (isMpGame) setLocalHoverItem({ owner: 'player', uid: item.uid, id: item.id });
                          else eng.setHoveredItem({ owner: 'player', uid: item.uid, id: item.id });
                        }}
                        onMouseLeave={() => {
                          if (isMpGame) setLocalHoverItem(null);
                          else eng.setHoveredItem(null);
                        }}
                        disabled={disabled}
                        title={def.detailDesc}
                        className={`flex items-center gap-1.5 px-2.5 py-2 text-xs border transition-colors whitespace-nowrap shrink-0 ${
                          disabled
                            ? 'bg-[#141714] border-[#2b302a] text-[#5c6659] cursor-not-allowed'
                            : 'bg-[#181d18] border-[#4b5748] text-[#dde6d8] hover:bg-[#283128] hover:border-[#b5c2a8] cursor-pointer'
                        }`}
                      >
                        <ItemIcon id={item.id} className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-medium">{def.name}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Aiming Phase: Choose Dealer/Opponent or Self */}
          {snap.phase === 'player_aim' && (
            <div className="bg-[#0d100d]/92 border border-[#5b6656] px-3 py-2.5 flex items-center gap-2.5 shadow-[0_12px_36px_rgba(0,0,0,0.75)]">
              <button
                onMouseEnter={() => handlePreviewAim('dealer')}
                onClick={() => handleFire('dealer')}
                className="flex items-center gap-2 px-6 py-2.5 text-sm font-bold bg-[#b52c24] text-[#fff4f2] hover:bg-[#d6382f] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <Crosshair className="w-4 h-4" />
                <span>{opponentShort}에게 발사 [1]</span>
              </button>
              <button
                onMouseEnter={() => handlePreviewAim('player')}
                onClick={() => handleFire('player')}
                className="flex items-center gap-2 px-5 py-2.5 text-sm font-bold bg-[#2c4e5e] text-[#ebf8fc] hover:bg-[#38657a] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <span>나에게 발사 [2]</span>
              </button>
              <button
                onClick={handlePutDownGun}
                className="px-3.5 py-2.5 text-xs font-mono border border-[#4a5448] text-[#b8c4b2] hover:bg-[#1e241e] transition-colors cursor-pointer whitespace-nowrap"
              >
                내려놓기
              </button>
            </div>
          )}

          {/* Adrenaline Steal Mode */}
          {snap.phase === 'player_steal' && (
            <div className="w-full bg-[#1a130b]/94 border border-[#c98b32] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-[0_12px_36px_rgba(0,0,0,0.78)]">
              <span className="font-mono text-xs text-[#f2c983] font-bold whitespace-nowrap px-1">
                강탈할 {opponentShort} 아이템:
              </span>
              <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
                {snap.dealerItems
                  .filter((d) => d.id !== 'adrenaline')
                  .map((item) => {
                    const def = ITEM_DEFS[item.id];
                    return (
                      <button
                        key={item.uid}
                        onClick={() => handleStealItem(item.uid)}
                        onMouseEnter={() => {
                          if (isMpGame) setLocalHoverItem({ owner: 'dealer', uid: item.uid, id: item.id });
                          else eng.setHoveredItem({ owner: 'dealer', uid: item.uid, id: item.id });
                        }}
                        onMouseLeave={() => {
                          if (isMpGame) setLocalHoverItem(null);
                          else eng.setHoveredItem(null);
                        }}
                        className="flex items-center gap-1.5 px-3 py-2 text-xs bg-[#2c1f10] border border-[#b57c2d] text-[#fce0b0] hover:bg-[#473016] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <ItemIcon id={item.id} className="w-3.5 h-3.5" />
                        <span>{def.name}</span>
                      </button>
                    );
                  })}
              </div>
              <button
                onClick={handlePutDownGun}
                className="px-3 py-2 text-xs font-mono border border-[#6e522d] text-[#d6be96] hover:bg-[#2e2214] cursor-pointer whitespace-nowrap"
              >
                취소
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===================== DOUBLE OR NOTHING OFFER ===================== */}
      {snap.phase === 'double_offer' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-black/72">
          <div className="w-full max-w-md bg-[#111310] border border-[#7c8c72] p-6 text-center shadow-2xl animate-fade-up">
            <h2 className="font-display text-3xl font-bold text-[#e6d69c] tracking-wide">
              더블 오어 낫씽
            </h2>
            <p className="mt-2 font-mono text-2xl font-bold text-[#88eb96] tabular-nums">
              현재 상금: ${snap.currentCash.toLocaleString()}
            </p>
            <p className="mt-3 text-xs text-[#b8c4b2] leading-relaxed">
              지금 돈을 챙겨 나갈 수도 있고, 목숨을 걸고 한 번 더 승리해 상금을{' '}
              <strong className="text-[#f2d085]">${(snap.currentCash * 2).toLocaleString()}</strong>으로
              2배 불릴 수도 있습니다.
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                onClick={() => eng.cashOutDouble()}
                className="flex-1 py-3 text-sm font-bold bg-[#d9cfb2] text-[#11120e] hover:bg-[#f2e8cc] transition-colors cursor-pointer"
              >
                현금 인출
              </button>
              <button
                onClick={() => eng.acceptDoubleOrNothing()}
                className="flex-1 py-3 text-sm font-bold bg-[#b32e25] text-[#fff2ee] hover:bg-[#d4392f] transition-colors cursor-pointer"
              >
                2배 도전
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== VICTORY / GAME OVER ===================== */}
      {(snap.phase === 'victory' || snap.phase === 'gameover') && snap.runSummary && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-black/76">
          <div
            className={`w-full max-w-md p-7 border shadow-2xl animate-fade-up ${
              snap.runSummary.won
                ? 'bg-[#0e140f] border-[#61a86d]'
                : 'bg-[#170c0b] border-[#a33129]'
            }`}
          >
            <h2
              className={`font-display text-4xl font-bold tracking-wide ${
                snap.runSummary.won ? 'text-[#9bf0a8]' : 'text-[#f0695d]'
              }`}
            >
              {snap.runSummary.won ? '생존 성공' : '사망'}
            </h2>
            <p className="mt-1 font-mono text-sm text-[#c7d1bf] tabular-nums">
              {snap.runSummary.won
                ? `최종 상금 $${snap.runSummary.cashEarned.toLocaleString()}`
                : '제세동기 재부팅 실패'}
            </p>

            <div className="mt-5 grid grid-cols-2 gap-y-2.5 gap-x-4 border-y border-white/10 py-4 font-mono text-xs tabular-nums">
              <div className="text-[#99a693]">발사 횟수</div>
              <div className="text-right text-[#e0e8da] font-bold">{snap.runSummary.shotsFired}발</div>
              <div className="text-[#99a693]">{opponentShort} 명중 피해</div>
              <div className="text-right text-[#e0e8da] font-bold">{snap.runSummary.dealerHitsDealt}</div>
              <div className="text-[#99a693]">받은 실탄 피해</div>
              <div className="text-right text-[#e0e8da] font-bold">{snap.runSummary.liveHitsTaken}</div>
              <div className="text-[#99a693]">사용 아이템</div>
              <div className="text-right text-[#e0e8da] font-bold">{snap.runSummary.itemsUsed}개</div>
            </div>

            <div className="mt-6 flex items-center gap-3">
              <button
                onClick={handleReturnHome}
                className="px-4 py-2.5 text-xs font-mono border border-[#4f594c] text-[#c2ccc0] hover:bg-white/5 transition-colors cursor-pointer whitespace-nowrap"
              >
                {isMpGame ? '방 나가기' : '메인 메뉴'}
              </button>
              <button
                onClick={() => {
                  if (isMpGame) mpRef.current?.rematch();
                  else eng.openWaiver();
                }}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-bold bg-[#d9cfb2] text-[#11120e] hover:bg-[#f2e8cc] transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                <span>
                  {isMpGame
                    ? `재대결 (${(mpRematchReady[0] ? 1 : 0) + (mpRematchReady[1] ? 1 : 0)}/2)`
                    : '다시 도전'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MULTIPLAYER LOBBY MODAL ===================== */}
      {showMpModal && (
        <div className="absolute inset-0 z-40 flex items-center justify-center p-4 bg-black/78">
          <div className="w-full max-w-md bg-[#101310] border border-[#5f785c] p-6 shadow-2xl animate-fade-up">
            <div className="flex items-center justify-between border-b border-[#2b3429] pb-3 mb-4">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-[#87d992]" />
                <h2 className="font-display text-2xl font-bold text-[#e6e0cc] tracking-wide">
                  친구와 1대1 온라인 대전
                </h2>
              </div>
              <button
                onClick={() => {
                  if (mpLobby && !mpLobby.started) mpRef.current?.leaveRoom();
                  setShowMpModal(false);
                }}
                className="p-1 text-[#98a692] hover:text-white cursor-pointer"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {mpError && (
              <div className="mb-4 px-3 py-2 text-xs font-mono bg-[#29110f] border border-[#b3392e] text-[#ffb8b0]">
                {mpError}
              </div>
            )}

            {!mpLobby ? (
              <div className="flex flex-col gap-4">
                <div>
                  <label className="block mb-1.5 text-xs font-mono text-[#aebaa8]">
                    닉네임 (최대 6자)
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    value={waiverName}
                    onChange={(e) => setWaiverName(e.target.value.toUpperCase())}
                    placeholder="PLAYER"
                    className="w-full px-3 py-2 font-mono text-sm font-bold tracking-widest uppercase bg-[#171c17] border border-[#495746] text-[#e8e3d3] focus:outline-none focus:border-[#87d992]"
                  />
                </div>

                <div>
                  <label className="block mb-1.5 text-xs font-mono text-[#aebaa8]">
                    방 규칙 선택
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setMpMode('classic')}
                      className={`py-2 text-xs font-mono border cursor-pointer ${
                        mpMode === 'classic'
                          ? 'bg-[#e3dac0] text-[#11120e] border-[#e3dac0] font-bold'
                          : 'bg-[#151915] text-[#aeb8a9] border-[#3d473b]'
                      }`}
                    >
                      일반 3라운드
                    </button>
                    <button
                      onClick={() => setMpMode('double_or_nothing')}
                      className={`py-2 text-xs font-mono border cursor-pointer ${
                        mpMode === 'double_or_nothing'
                          ? 'bg-[#b33228] text-[#fff2ee] border-[#db5448] font-bold'
                          : 'bg-[#151915] text-[#c99b95] border-[#593330]'
                      }`}
                    >
                      더블 오어 낫씽
                    </button>
                  </div>
                </div>

                <button
                  onClick={handleCreateRoom}
                  disabled={mpStatus === 'connecting'}
                  className="w-full py-3 text-sm font-bold bg-[#d9cfb2] text-[#11120e] hover:bg-[#f2e8cc] disabled:opacity-50 cursor-pointer"
                >
                  {mpStatus === 'connecting' ? '서버 연결 중...' : '새 방 만들기 (초대 링크 생성)'}
                </button>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-[#2d362b]" />
                  <span className="px-3 text-[11px] font-mono text-[#7c8c77]">또는 코드로 입장</span>
                  <div className="flex-grow border-t border-[#2d362b]" />
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={6}
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleJoinRoom();
                    }}
                    placeholder="방 코드 (예: K7M2)"
                    className="flex-1 px-3 py-2 font-mono text-sm font-bold tracking-[0.22em] uppercase text-center bg-[#171c17] border border-[#495746] text-[#f0e9d2] focus:outline-none focus:border-[#87d992]"
                  />
                  <button
                    onClick={handleJoinRoom}
                    disabled={mpStatus === 'connecting' || !joinCodeInput.trim()}
                    className="px-5 py-2 text-sm font-bold bg-[#2c5234] text-[#e8ffec] border border-[#6ca876] hover:bg-[#386942] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                  >
                    입장
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="bg-[#151a15] border border-[#445441] p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-mono text-[#8fa18a]">방 코드</div>
                    <div className="font-mono text-3xl font-bold tracking-[0.26em] text-[#f2e8cc]">
                      {mpLobby.code}
                    </div>
                  </div>
                  <button
                    onClick={handleCopyInviteLink}
                    className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-mono font-bold bg-[#233326] border border-[#6ca876] text-[#d6f5da] hover:bg-[#2f4533] cursor-pointer whitespace-nowrap"
                  >
                    {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedInvite ? '복사됨!' : '초대 링크 복사'}</span>
                  </button>
                </div>

                <div className="flex flex-col gap-2">
                  {[0, 1].map((s) => {
                    const p = mpLobby.players[s as 0 | 1];
                    const isMe = mpLobby.mySeat === s;
                    return (
                      <div
                        key={s}
                        className={`px-3.5 py-2.5 border flex items-center justify-between text-xs font-mono ${
                          p?.connected
                            ? 'bg-[#161f17] border-[#4e7a54] text-[#e2f2e4]'
                            : 'bg-[#131513] border-[#30362f] text-[#7c8778]'
                        }`}
                      >
                        <span>
                          {s === 0 ? '방장' : '게스트'} · {p ? p.name : '친구 대기 중...'}
                          {isMe && p ? ' (나)' : ''}
                        </span>
                        <span className={p?.connected ? 'text-[#87e094] font-bold' : 'text-[#8a9187]'}>
                          {p?.connected ? '접속됨' : '대기'}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {mpLobby.mySeat === 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => mpRef.current?.setMode('classic')}
                      className={`py-2 text-xs font-mono border cursor-pointer ${
                        mpLobby.mode === 'classic'
                          ? 'bg-[#e3dac0] text-[#11120e] border-[#e3dac0] font-bold'
                          : 'bg-[#151915] text-[#aeb8a9] border-[#3d473b]'
                      }`}
                    >
                      일반 3라운드
                    </button>
                    <button
                      onClick={() => mpRef.current?.setMode('double_or_nothing')}
                      className={`py-2 text-xs font-mono border cursor-pointer ${
                        mpLobby.mode === 'double_or_nothing'
                          ? 'bg-[#b33228] text-[#fff2ee] border-[#db5448] font-bold'
                          : 'bg-[#151915] text-[#c99b95] border-[#593330]'
                      }`}
                    >
                      더블 오어 낫씽
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() => {
                      mpRef.current?.leaveRoom();
                      setShowMpModal(false);
                    }}
                    className="px-4 py-2.5 text-xs font-mono border border-[#4a5448] text-[#c0ccba] hover:bg-white/5 cursor-pointer"
                  >
                    나가기
                  </button>
                  {mpLobby.mySeat === 0 ? (
                    <button
                      onClick={() => mpRef.current?.startGame()}
                      disabled={!mpLobby.players[0]?.connected || !mpLobby.players[1]?.connected}
                      className="flex-1 py-2.5 text-sm font-bold bg-[#d9cfb2] text-[#11120e] hover:bg-[#f2e8cc] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {mpLobby.players[1]?.connected ? '게임 시작' : '상대 입장 대기 중...'}
                    </button>
                  ) : (
                    <div className="flex-1 py-2.5 text-xs font-mono text-center bg-[#151a15] border border-[#3a4538] text-[#b8c9b5]">
                      방장이 게임을 시작하길 기다리는 중...
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================== RULES / ITEM GUIDE MODAL ===================== */}
      {showHelp && (
        <div className="absolute inset-0 z-40 flex items-center justify-center p-4 bg-black/78">
          <div className="w-full max-w-lg max-h-[84vh] flex flex-col bg-[#101310] border border-[#566353] shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#2e362c]">
              <h3 className="font-display text-xl font-bold text-[#e6dfc8]">규칙 및 아이템 설명</h3>
              <button
                onClick={() => setShowHelp(false)}
                className="p-1 text-[#9aa895] hover:text-white cursor-pointer"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto custom-scroll flex flex-col gap-4 text-xs leading-relaxed text-[#c9d4c2]">
              <div>
                <h4 className="font-bold text-[#e8dfbf] mb-1">기본 규칙</h4>
                <p>
                  탄창이 장전될 때마다 실탄(빨간색)과 공포탄(파란색)의 개수가 공개된 뒤 무작위 순서로 섞입니다.
                  <strong className="text-[#8ad0e6]"> 공포탄으로 자신을 쏘면 턴이 한 번 더 주어집니다.</strong> 실탄에 맞거나
                  딜러를 쏘면(또는 공포탄으로 딜러를 쏘면) 턴이 넘어갑니다.
                </p>
              </div>
              <div>
                <h4 className="font-bold text-[#e8dfbf] mb-2">아이템 목록</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(Object.keys(ITEM_DEFS) as ItemId[]).map((id) => {
                    const def = ITEM_DEFS[id];
                    return (
                      <div key={id} className="bg-[#161a16] border border-[#30382e] p-2.5 flex items-start gap-2.5">
                        <div className="p-1.5 bg-[#0e110e] border border-[#455042] text-[#dfd7bd] shrink-0">
                          <ItemIcon id={id} className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="font-bold text-[#e8e3d3]">
                            {def.name}{' '}
                            {def.doubleOnly && (
                              <span className="font-mono text-[10px] text-[#e07b6e] font-normal">확장</span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#a7b3a1] mt-0.5">{def.detailDesc}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="font-mono text-[11px] text-[#8d9c87] border-t border-[#283026] pt-3">
                단축키: Space(총 들기) · 1(딜러에게 발사) · 2(나에게 발사) · Esc(내려놓기/취소) · M(음소거)
              </div>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

export default App;
