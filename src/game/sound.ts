/**
 * High-fidelity procedural Web Audio API synthesizer for Buckshot Roulette.
 * Includes concrete warehouse convolution reverb, waveshaper industrial saturation,
 * master bus compression, sidechain shot ducking, and a dynamic 4-tier 16-step
 * industrial club soundtrack (Menu muffled bleed -> R1 dark tension -> R2 club groove -> R3 sudden death).
 * Zero external audio files — 100% real-time Web Audio synthesis.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private musicBus: GainNode | null = null;
  private musicFilter: BiquadFilterNode | null = null;
  private sfxBus: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private driveCurve: Float32Array<ArrayBuffer> | null = null;

  private humNode: OscillatorNode | null = null;
  private humSubNode: OscillatorNode | null = null;
  private humGain: GainNode | null = null;

  private pulseTimer: number | null = null;
  private pulseStep = 0;
  private intensity = 0; // 0 = menu muffled club bleed, 1 = R1 dark tension, 2 = R2 club groove, 3 = R3 sudden death
  public muted = false;

  private makeDriveCurve(amount: number): Float32Array<ArrayBuffer> {
    const samples = 1024;
    const buffer = new ArrayBuffer(samples * 4);
    const curve = new Float32Array(buffer);
    const k = amount;
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  private buildReverbImpulse(durationSec: number, decay: number): AudioBuffer | null {
    if (!this.ctx) return null;
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const impulse = this.ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        // Subtle metallic concrete room coloration
        const white = Math.random() * 2 - 1;
        lp = lp * 0.62 + white * 0.38;
        data[i] = lp * env;
      }
    }
    return impulse;
  }

  public unlock() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      // Master bus compressor so brutal 12-gauge blasts hit hard without clipping
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 8;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.78;
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      // Concrete warehouse reverb bus
      this.reverbNode = this.ctx.createConvolver();
      const impulse = this.buildReverbImpulse(1.9, 2.8);
      if (impulse) this.reverbNode.buffer = impulse;
      const revTone = this.ctx.createBiquadFilter();
      revTone.type = 'lowpass';
      revTone.frequency.value = 2600;
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.42;
      this.reverbSend.connect(this.reverbNode);
      this.reverbNode.connect(revTone);
      revTone.connect(this.compressor);

      // Dedicated music bus (muffled in menu, wide open in rounds, duckable on shots!)
      this.musicFilter = this.ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 340; // Menu: club sound bleeding through steel door!
      this.musicFilter.Q.value = 1.2;

      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.56;
      this.musicBus.connect(this.musicFilter);
      this.musicFilter.connect(this.compressor);

      // Dedicated crisp SFX bus
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 1.0;
      this.sfxBus.connect(this.compressor);

      this.driveCurve = this.makeDriveCurve(48);
      this.buildNoiseBuffer();
      this.startAmbienceAndMusic();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.78, this.ctx.currentTime, 0.04);
    }
  }

  public setMusicIntensity(level: number) {
    const prev = this.intensity;
    this.intensity = Math.max(0, Math.min(3, level));
    if (!this.ctx || !this.musicFilter || !this.musicBus || !this.humGain) return;
    const t = this.ctx.currentTime;

    if (this.intensity === 0) {
      // Muffled bathroom/hallway underground club bleed
      this.musicFilter.frequency.setTargetAtTime(340, t, 0.45);
      this.musicBus.gain.setTargetAtTime(0.48, t, 0.45);
      this.humGain.gain.setTargetAtTime(0.032, t, 0.4);
    } else if (this.intensity === 1) {
      // Round 1: tense open sub & dark groove
      this.musicFilter.frequency.setTargetAtTime(2200, t, 0.35);
      this.musicBus.gain.setTargetAtTime(0.58, t, 0.35);
      this.humGain.gain.setTargetAtTime(0.045, t, 0.4);
    } else if (this.intensity === 2) {
      // Round 2 / Double-or-Nothing: gritty warehouse club techno!
      this.musicFilter.frequency.setTargetAtTime(4800, t, 0.3);
      this.musicBus.gain.setTargetAtTime(0.68, t, 0.3);
      this.humGain.gain.setTargetAtTime(0.052, t, 0.4);
    } else {
      // Round 3 Sudden Death: raw aggressive full-spectrum industrial pulse
      this.musicFilter.frequency.setTargetAtTime(7200, t, 0.25);
      this.musicBus.gain.setTargetAtTime(0.74, t, 0.25);
      this.humGain.gain.setTargetAtTime(0.06, t, 0.3);
    }

    if (prev !== this.intensity) {
      this.startSequencerInterval();
    }
  }

  private duckMusic(depth = 0.14, recoverSec = 0.9, muffleHz = 420) {
    if (!this.ctx || !this.musicBus || !this.musicFilter) return;
    const t = this.ctx.currentTime;
    const targetGain = this.intensity === 0 ? 0.48 : this.intensity === 1 ? 0.58 : this.intensity === 2 ? 0.68 : 0.74;
    const targetHz = this.intensity === 0 ? 340 : this.intensity === 1 ? 2200 : this.intensity === 2 ? 4800 : 7200;

    this.musicBus.gain.cancelScheduledValues(t);
    this.musicBus.gain.setValueAtTime(depth, t);
    this.musicBus.gain.exponentialRampToValueAtTime(targetGain, t + recoverSec);

    this.musicFilter.frequency.cancelScheduledValues(t);
    this.musicFilter.frequency.setValueAtTime(muffleHz, t);
    this.musicFilter.frequency.exponentialRampToValueAtTime(targetHz, t + recoverSec * 1.15);
  }

  private buildNoiseBuffer() {
    if (!this.ctx) return;
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  private startAmbienceAndMusic() {
    if (!this.ctx || !this.compressor) return;

    // Overhead fluorescent ballast buzz (60Hz + 120Hz harmonic hum)
    const hum = this.ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 60;
    const humSub = this.ctx.createOscillator();
    humSub.type = 'triangle';
    humSub.frequency.value = 120;
    const humFilter = this.ctx.createBiquadFilter();
    humFilter.type = 'bandpass';
    humFilter.frequency.value = 125;
    humFilter.Q.value = 1.6;
    const humGain = this.ctx.createGain();
    humGain.gain.value = 0.032;
    hum.connect(humFilter);
    humSub.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(this.compressor);
    hum.start();
    humSub.start();
    this.humNode = hum;
    this.humSubNode = humSub;
    this.humGain = humGain;

    this.startSequencerInterval();
  }

  private startSequencerInterval() {
    if (this.pulseTimer !== null) {
      window.clearInterval(this.pulseTimer);
      this.pulseTimer = null;
    }
    // 16th-note tempo: 118 BPM (menu/R1) -> 122 BPM (R2) -> 128 BPM (R3 sudden death)
    const stepMs = this.intensity >= 3 ? 117 : this.intensity === 2 ? 123 : 128;
    this.pulseTimer = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
      this.playSequencerStep(this.pulseStep, this.intensity);
      this.pulseStep = (this.pulseStep + 1) % 16;
    }, stepMs);
  }

  // Dark industrial underground techno groove (F minor / Phrygian flat-2 tension: F1, Gb1, Ab1, E1)
  private playSequencerStep(step: number, level: number) {
    if (!this.ctx || !this.musicBus) return;
    const t = this.ctx.currentTime;

    // 1. Industrial Four-on-the-Floor Kick (with brutal crunch on R2/R3)
    const isKick =
      step === 0 ||
      step === 4 ||
      step === 8 ||
      step === 12 ||
      (level >= 3 && step === 14);
    if (isKick) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const punch = level >= 2 ? 128 : 98;
      osc.frequency.setValueAtTime(punch, t);
      osc.frequency.exponentialRampToValueAtTime(level >= 3 ? 32 : 28, t + 0.14);

      const amp = level === 0 ? 0.28 : level === 1 ? 0.28 : level === 2 ? 0.42 : 0.48;
      g.gain.setValueAtTime(amp, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);

      if (level >= 2 && this.driveCurve) {
        const shaper = this.ctx.createWaveShaper();
        shaper.curve = this.driveCurve;
        const pre = this.ctx.createGain();
        pre.gain.value = level >= 3 ? 1.45 : 1.15;
        osc.connect(pre);
        pre.connect(shaper);
        shaper.connect(g);
      } else {
        osc.connect(g);
      }
      g.connect(this.musicBus);
      osc.start(t);
      osc.stop(t + 0.25);

      // Subtle punchy click transient on kick attack (R1+)
      if (level >= 1 && this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = level >= 2 ? 1800 : 900;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(level >= 2 ? 0.08 : 0.04, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.028);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(this.musicBus);
        src.start(t);
        src.stop(t + 0.032);
      }
    }

    // 2. Brooding Acid/Industrial Bassline (16th-note pulse on F1 / Gb1 / E1 / Ab1)
    const bassPatternR1 = [43.65, 0, 0, 43.65, 0, 0, 46.25, 0, 43.65, 0, 0, 41.2, 0, 0, 43.65, 0];
    const bassPatternR2 = [43.65, 43.65, 0, 46.25, 43.65, 0, 51.91, 43.65, 43.65, 43.65, 0, 41.2, 43.65, 0, 46.25, 41.2];
    const bassFreq = level === 0 ? (step === 0 || step === 8 ? 43.65 : 0) : level === 1 ? bassPatternR1[step] : bassPatternR2[step];

    if (bassFreq > 0) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(bassFreq, t);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      const cutoff = level >= 3 ? 620 : level === 2 ? 440 : 220;
      lp.Q.value = level >= 2 ? 6.5 : 3.2;
      lp.frequency.setValueAtTime(cutoff, t);
      lp.frequency.exponentialRampToValueAtTime(85, t + 0.14);

      const g = this.ctx.createGain();
      const bAmp = level === 0 ? 0.14 : level === 1 ? 0.12 : level === 2 ? 0.17 : 0.21;
      g.gain.setValueAtTime(bAmp, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + (level >= 2 ? 0.15 : 0.22));

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.musicBus);
      osc.start(t);
      osc.stop(t + 0.24);
    }

    // 3. Sharp Industrial Snare / Pipe Clap on 4 & 12 (R2+)
    if (level >= 2 && (step === 4 || step === 12) && this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = level >= 3 ? 1650 : 1280;
      bp.Q.value = 1.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(level >= 3 ? 0.18 : 0.13, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.musicBus);
      if (this.reverbSend) g.connect(this.reverbSend);
      src.start(t);
      src.stop(t + 0.12);
    }

    // 4. Crisp Offbeat Metallic Hi-Hat & Tension Tick
    if (level >= 1 && this.noiseBuffer) {
      const isOffbeat = step % 4 === 2;
      const isSubTick = level >= 2 && step % 2 === 1;
      const isRoll = level >= 3 && step >= 12;
      if (isOffbeat || isSubTick || isRoll) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = isOffbeat ? 5200 : 6800;
        const g = this.ctx.createGain();
        const dur = isOffbeat ? 0.065 : 0.032;
        const vol = isOffbeat ? (level >= 2 ? 0.075 : 0.038) : 0.03;
        g.gain.setValueAtTime(vol, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        src.connect(hp);
        hp.connect(g);
        g.connect(this.musicBus);
        src.start(t);
        src.stop(t + dur + 0.01);
      }
    }

    // 5. Haunting Dark Warehouse Synth Stab / Metallic Clang (downbeat of every bar)
    if (level >= 1 && step === 0) {
      const oscA = this.ctx.createOscillator();
      const oscB = this.ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscB.type = 'sawtooth';
      // Minor 2nd dark tension chord (F2 + Gb2 / C3 on R3)
      oscA.frequency.setValueAtTime(level >= 3 ? 87.31 : 87.31, t);
      oscB.frequency.setValueAtTime(level >= 3 ? 92.5 : 130.81, t);
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = level >= 3 ? 680 : 380;
      filt.Q.value = 3.5;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(level >= 3 ? 0.085 : 0.048, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.35);
      oscA.connect(filt);
      oscB.connect(filt);
      filt.connect(g);
      g.connect(this.musicBus);
      if (this.reverbSend) g.connect(this.reverbSend);
      oscA.start(t);
      oscB.start(t);
      oscA.stop(t + 1.4);
      oscB.stop(t + 1.4);
    }

    // 6. Sudden Death eerie sonar/alarm metallic ping on step 8
    if (level >= 3 && step === 8) {
      const ping = this.ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(980, t);
      ping.frequency.exponentialRampToValueAtTime(920, t + 0.35);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.032, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      ping.connect(g);
      g.connect(this.musicBus);
      if (this.reverbSend) g.connect(this.reverbSend);
      ping.start(t);
      ping.stop(t + 0.44);
    }
  }

  private playNoiseBurst(
    duration: number,
    freq: number,
    type: BiquadFilterType,
    vol: number,
    delay = 0,
    q = 1,
    reverbAmt = 0
  ) {
    if (!this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxBus);
    if (reverbAmt > 0 && this.reverbSend) {
      const rg = this.ctx.createGain();
      rg.gain.value = reverbAmt;
      g.connect(rg);
      rg.connect(this.reverbSend);
    }
    src.start(t);
    src.stop(t + duration + 0.02);
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    wave: OscillatorType,
    vol: number,
    delay = 0,
    reverbAmt = 0
  ) {
    if (!this.ctx || !this.sfxBus) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(freqStart, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + duration);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(g);
    g.connect(this.sfxBus);
    if (reverbAmt > 0 && this.reverbSend) {
      const rg = this.ctx.createGain();
      rg.gain.value = reverbAmt;
      g.connect(rg);
      rg.connect(this.reverbSend);
    }
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  private fireShotgunBlast(sawed: boolean) {
    if (!this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;

    // Dramatic club music ducking right on detonation!
    this.duckMusic(0.08, sawed ? 1.45 : 1.05, 260);

    // 1. Massive distorted chest-thump sub drop
    const sub = this.ctx.createOscillator();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(sawed ? 132 : 155, t);
    sub.frequency.exponentialRampToValueAtTime(22, t + (sawed ? 0.68 : 0.52));
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(sawed ? 1.0 : 0.88, t);
    subG.gain.exponentialRampToValueAtTime(0.001, t + (sawed ? 0.72 : 0.56));
    if (this.driveCurve) {
      const sh = this.ctx.createWaveShaper();
      sh.curve = this.driveCurve;
      sub.connect(sh);
      sh.connect(subG);
    } else {
      sub.connect(subG);
    }
    subG.connect(this.sfxBus);
    sub.start(t);
    sub.stop(t + 0.75);

    // 2. Pure low sine cannon punch
    this.playTone(sawed ? 98 : 112, 24, sawed ? 0.72 : 0.58, 'sine', 0.95, 0, 0.28);

    // 3. Harsh tearing propellant roar through concrete reverb!
    this.playNoiseBurst(sawed ? 0.62 : 0.44, sawed ? 920 : 1180, 'lowpass', 1.0, 0, 0.6, 0.85);
    this.playNoiseBurst(0.28, 3200, 'bandpass', 0.72, 0.008, 0.75, 0.55);
    this.playNoiseBurst(0.06, 5600, 'highpass', 0.62, 0, 0.9, 0.25);

    // 4. Distant steel room slapback echo
    this.playNoiseBurst(0.82, 460, 'lowpass', 0.36, 0.09, 0.7, 0.9);
  }

  public play(name: string) {
    this.unlock();
    if (!this.ctx || !this.sfxBus || this.muted) return;

    switch (name) {
      case 'hover':
        this.playTone(420, 290, 0.028, 'triangle', 0.055);
        break;
      case 'click':
        this.playTone(620, 190, 0.045, 'square', 0.085);
        this.playNoiseBurst(0.025, 2200, 'highpass', 0.065);
        break;
      case 'waiver_stamp':
        // Heavy stamp slam + steel basement door latch thud
        this.playTone(135, 38, 0.28, 'sawtooth', 0.42, 0, 0.35);
        this.playNoiseBurst(0.16, 780, 'lowpass', 0.36, 0, 0.9, 0.4);
        this.playTone(68, 42, 0.52, 'triangle', 0.24, 0.14, 0.55);
        break;
      case 'pickup_gun':
        // Heavy steel-and-walnut lift rattle
        this.playTone(180, 90, 0.14, 'triangle', 0.24);
        this.playNoiseBurst(0.09, 680, 'bandpass', 0.22, 0.01, 2.2, 0.18);
        this.playTone(920, 520, 0.045, 'square', 0.06, 0.09);
        break;
      case 'putdown_gun':
        this.playTone(145, 58, 0.14, 'triangle', 0.26, 0, 0.2);
        this.playNoiseBurst(0.08, 480, 'lowpass', 0.22, 0.01, 1.0, 0.2);
        break;
      case 'rack':
        // Authentic heavy CHK-CLACK pump-action cycle with warehouse echo!
        this.playNoiseBurst(0.075, 2100, 'bandpass', 0.38, 0, 2.2, 0.35);
        this.playTone(460, 210, 0.065, 'square', 0.16, 0.008, 0.25);
        this.playNoiseBurst(0.09, 1520, 'bandpass', 0.44, 0.13, 1.9, 0.42);
        this.playTone(340, 118, 0.085, 'sawtooth', 0.22, 0.13, 0.32);
        this.playTone(1120, 680, 0.032, 'sine', 0.08, 0.19, 0.2);
        break;
      case 'shell_load':
        // Plastic hull slide + heavy brass rim seat
        this.playNoiseBurst(0.055, 2250, 'bandpass', 0.24, 0, 2.8, 0.22);
        this.playTone(980, 580, 0.045, 'triangle', 0.13, 0.01, 0.18);
        break;
      case 'shell_bounce':
        // Authentic 12-gauge brass rim bouncing on bolted steel table
        this.playTone(2320, 1980, 0.058, 'sine', 0.16, 0, 0.45);
        this.playTone(4640, 3960, 0.03, 'sine', 0.045, 0, 0.3);
        this.playTone(2180, 1860, 0.045, 'sine', 0.1, 0.095, 0.38);
        this.playTone(2090, 1780, 0.032, 'sine', 0.06, 0.175, 0.3);
        this.playTone(2010, 1740, 0.025, 'sine', 0.035, 0.24, 0.22);
        break;
      case 'live_shot':
        this.fireShotgunBlast(false);
        break;
      case 'live_shot_sawed':
        this.fireShotgunBlast(true);
        break;
      case 'player_ring':
        // Authentic post-blast muffled club + tinnitus ring
        this.duckMusic(0.08, 1.5, 220);
        this.playTone(3050, 2940, 1.65, 'sine', 0.055, 0.08, 0.3);
        break;
      case 'blank_shot':
        // Dread-filled hollow firing-pin CLICK in silent room
        this.duckMusic(0.35, 0.35, 1100);
        this.playTone(1080, 260, 0.038, 'square', 0.26, 0, 0.35);
        this.playNoiseBurst(0.045, 3600, 'highpass', 0.32, 0, 1.2, 0.42);
        this.playTone(390, 185, 0.075, 'triangle', 0.14, 0.035, 0.28);
        break;
      case 'magnify':
        // Lifting lens + ominous suspense swell
        this.playTone(720, 1080, 0.14, 'sine', 0.15, 0, 0.38);
        this.playTone(1180, 1620, 0.22, 'triangle', 0.1, 0.06, 0.45);
        this.playTone(110, 96, 0.35, 'sine', 0.14, 0.05);
        break;
      case 'cigarette':
        // Zippo metal lid clink + spark + deep draw + exhale + warm heal tone
        this.playTone(1880, 1240, 0.045, 'square', 0.11, 0, 0.25);
        this.playNoiseBurst(0.038, 4600, 'highpass', 0.26, 0.045, 1.0, 0.15);
        this.playNoiseBurst(0.36, 1150, 'bandpass', 0.16, 0.12, 1.4, 0.18);
        this.playNoiseBurst(0.28, 860, 'lowpass', 0.12, 0.54, 0.9, 0.22);
        this.playTone(220, 330, 0.32, 'sine', 0.15, 0.36, 0.4);
        this.playTone(330, 440, 0.28, 'triangle', 0.12, 0.48, 0.42);
        break;
      case 'beer':
        // Pull-tab crack + pressurized fizz + resonant gulps + empty can clunk
        this.playNoiseBurst(0.05, 5100, 'highpass', 0.32, 0, 1.1, 0.2);
        this.playTone(1420, 960, 0.035, 'square', 0.12, 0.015);
        this.playNoiseBurst(0.3, 3400, 'bandpass', 0.22, 0.05, 1.6, 0.24);
        this.playTone(210, 108, 0.13, 'sine', 0.2, 0.2, 0.15);
        this.playTone(248, 126, 0.12, 'sine', 0.17, 0.36, 0.15);
        this.playTone(620, 440, 0.06, 'triangle', 0.09, 0.54, 0.3);
        break;
      case 'handcuffs':
        // Heavy steel ratchet clicks + chain rattle echoing in room
        this.playTone(1860, 1140, 0.06, 'square', 0.15, 0, 0.45);
        this.playNoiseBurst(0.055, 4200, 'highpass', 0.26, 0.01, 1.4, 0.48);
        this.playTone(1520, 920, 0.08, 'square', 0.18, 0.11, 0.45);
        this.playNoiseBurst(0.065, 3400, 'highpass', 0.28, 0.12, 1.2, 0.48);
        this.playTone(2420, 1980, 0.04, 'sine', 0.1, 0.22, 0.4);
        break;
      case 'handsaw':
        // Harsh reciprocating steel hacksaw strokes + barrel tip falling CLANG!
        for (let i = 0; i < 3; i++) {
          const d = i * 0.19;
          this.playNoiseBurst(0.15, 1780 + i * 210, 'bandpass', 0.38, d, 2.6, 0.32);
          this.playTone(290 + i * 28, 185, 0.14, 'sawtooth', 0.2, d, 0.22);
        }
        // Severed barrel piece clanging onto steel floor grate
        this.playTone(480, 165, 0.14, 'triangle', 0.26, 0.6, 0.55);
        this.playTone(1180, 960, 0.1, 'sine', 0.12, 0.62, 0.55);
        this.playTone(940, 820, 0.06, 'sine', 0.07, 0.74, 0.42);
        break;
      case 'inverter':
        // Toggle switch snap + high-voltage polarity inversion zap
        this.playTone(1240, 560, 0.032, 'square', 0.14, 0);
        this.playTone(84, 980, 0.2, 'sawtooth', 0.32, 0.04, 0.42);
        this.playTone(1620, 160, 0.25, 'square', 0.2, 0.15, 0.46);
        this.playNoiseBurst(0.14, 3600, 'highpass', 0.24, 0.09, 1.3, 0.38);
        break;
      case 'burner_phone':
        // Classic retro flip-phone ring + eerie low-fi modulated whisper static
        this.playTone(932, 932, 0.085, 'square', 0.15, 0, 0.32);
        this.playTone(1244, 1244, 0.085, 'square', 0.15, 0.11, 0.32);
        this.playTone(932, 932, 0.085, 'square', 0.15, 0.22, 0.32);
        this.playNoiseBurst(0.32, 1800, 'bandpass', 0.14, 0.36, 4.0, 0.38);
        this.playTone(480, 210, 0.42, 'sawtooth', 0.1, 0.38, 0.48);
        break;
      case 'adrenaline':
        // Glass snap + pressurized plunge + rapid racing heartbeat
        this.playNoiseBurst(0.035, 5200, 'highpass', 0.22, 0, 1.5, 0.2);
        this.playTone(580, 1540, 0.18, 'sine', 0.22, 0.04, 0.28);
        this.playTone(76, 32, 0.14, 'triangle', 0.42, 0.2, 0.2);
        this.playTone(80, 32, 0.12, 'triangle', 0.36, 0.34, 0.2);
        this.playTone(78, 32, 0.12, 'triangle', 0.28, 0.56, 0.2);
        break;
      case 'medicine_good':
        // Pill bottle rattle + pop + soothing chord
        this.playNoiseBurst(0.075, 2900, 'bandpass', 0.2, 0, 3.2, 0.2);
        this.playNoiseBurst(0.07, 3200, 'bandpass', 0.16, 0.09, 3.2, 0.2);
        this.playTone(330, 554, 0.28, 'sine', 0.22, 0.18, 0.42);
        this.playTone(440, 659, 0.34, 'triangle', 0.18, 0.3, 0.48);
        break;
      case 'medicine_bad':
        // Pill bottle rattle + dissonant sour crash
        this.playNoiseBurst(0.075, 2900, 'bandpass', 0.2, 0, 3.2, 0.2);
        this.playTone(230, 68, 0.44, 'sawtooth', 0.32, 0.16, 0.48);
        this.playNoiseBurst(0.28, 420, 'lowpass', 0.26, 0.2, 1.0, 0.4);
        break;
      case 'defib':
        // Iconic defibrillator capacitor whine -> brutal chest-shock THUMP!
        this.playTone(280, 1280, 0.42, 'sawtooth', 0.2, 0, 0.38);
        this.playTone(420, 1920, 0.38, 'sine', 0.08, 0.04, 0.32);
        this.playNoiseBurst(0.28, 1750, 'bandpass', 0.52, 0.44, 1.0, 0.52);
        this.playTone(124, 34, 0.36, 'sine', 0.62, 0.44, 0.48);
        break;
      case 'defib_cut':
        // Sharp wire snip + sparking arc + ominous flatline warning beep
        this.playNoiseBurst(0.04, 4800, 'highpass', 0.35, 0, 1.5, 0.32);
        this.playTone(1680, 180, 0.18, 'sawtooth', 0.24, 0.02, 0.42);
        this.playTone(1046, 1046, 0.72, 'sine', 0.14, 0.18, 0.5);
        break;
      case 'round_clear':
        // Heavy power relay drop + ominous industrial chord shift
        this.playTone(110, 55, 0.28, 'sawtooth', 0.2, 0, 0.45);
        this.playTone(220, 220, 0.26, 'sawtooth', 0.12, 0.06, 0.48);
        this.playTone(329.6, 329.6, 0.32, 'triangle', 0.14, 0.22, 0.52);
        this.playTone(440, 440, 0.52, 'triangle', 0.16, 0.4, 0.62);
        break;
      case 'gameover':
        // Flatline monitor + crushing sub bass slam
        this.duckMusic(0.06, 2.2, 180);
        this.playTone(190, 46, 0.95, 'sawtooth', 0.36, 0, 0.68);
        this.playNoiseBurst(0.75, 360, 'lowpass', 0.32, 0.08, 0.9, 0.62);
        this.playTone(990, 990, 1.65, 'sine', 0.12, 0.25, 0.5);
        break;
      case 'victory':
        // Heavy steel briefcase latch unlock + warm gritty synth chord
        this.playTone(1380, 740, 0.06, 'square', 0.12, 0, 0.25);
        this.playTone(261.6, 261.6, 0.24, 'triangle', 0.19, 0.08, 0.45);
        this.playTone(329.6, 329.6, 0.28, 'triangle', 0.2, 0.22, 0.48);
        this.playTone(392.0, 392.0, 0.32, 'triangle', 0.21, 0.38, 0.52);
        this.playTone(523.25, 523.25, 0.85, 'triangle', 0.24, 0.54, 0.62);
        break;
      case 'box_drop':
        this.playTone(88, 36, 0.24, 'triangle', 0.42, 0, 0.35);
        this.playNoiseBurst(0.15, 440, 'lowpass', 0.28, 0.02, 0.9, 0.36);
        this.playTone(150, 72, 0.1, 'square', 0.09, 0.12, 0.25);
        break;
      case 'box_open':
        this.playNoiseBurst(0.045, 3400, 'highpass', 0.28, 0, 1.2, 0.32);
        this.playTone(1240, 680, 0.06, 'square', 0.13, 0.01, 0.28);
        this.playNoiseBurst(0.05, 3100, 'highpass', 0.26, 0.09, 1.2, 0.32);
        this.playTone(1080, 560, 0.06, 'square', 0.12, 0.1, 0.28);
        this.playTone(310, 480, 0.24, 'sawtooth', 0.065, 0.16, 0.36);
        this.playNoiseBurst(0.22, 950, 'bandpass', 0.14, 0.16, 2.2, 0.36);
        break;
      case 'item_pop':
        this.playTone(260, 640, 0.095, 'triangle', 0.19, 0, 0.28);
        this.playNoiseBurst(0.045, 1950, 'bandpass', 0.15, 0, 2.0, 0.24);
        break;
      case 'box_close':
        this.playTone(135, 40, 0.2, 'triangle', 0.38, 0, 0.38);
        this.playNoiseBurst(0.13, 660, 'lowpass', 0.32, 0, 0.8, 0.36);
        this.playNoiseBurst(0.04, 2900, 'highpass', 0.2, 0.04, 1.0, 0.25);
        break;
    }
  }

  public dispose() {
    if (this.pulseTimer !== null) {
      window.clearInterval(this.pulseTimer);
      this.pulseTimer = null;
    }
    if (this.humNode) {
      try {
        this.humNode.stop();
      } catch {
        // ignore
      }
      this.humNode = null;
    }
    if (this.humSubNode) {
      try {
        this.humSubNode.stop();
      } catch {
        // ignore
      }
      this.humSubNode = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

export const sound = new SoundEngine();
