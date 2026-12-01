import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  Cloud,
  CloudOff,
  GraduationCap,
  KeyRound,
  LogIn,
  RotateCcw,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { StudentRecord, UserAccount } from '../types/assessment';
import { CloudSyncStatus } from '../services/cloudSyncService';

interface GrenadeLoginScreenProps {
  schoolYear: string;
  accounts: UserAccount[];
  students: StudentRecord[];
  firebaseUser: User | null;
  cloudStatus: CloudSyncStatus;
  authLoading: boolean;
  authError: string | null;
  onGoogleSignIn: () => Promise<User | null>;
  onGoogleSignOut: () => Promise<void>;
  onEnterAsStaff: (accountId: string) => void;
  onEnterAsStudent: (student: StudentRecord) => void;
}

type GrenadePhase = 'armed' | 'detonating' | 'revealed';

interface BlastParticle {
  id: number;
  angle: number;
  distance: number;
  size: number;
  color: string;
  duration: number;
  delay: number;
  rotation: number;
  shape: 'shard' | 'spark' | 'ember';
}

const PULL_THRESHOLD_PX = 108;

function playTacticalBlastAudio(muted: boolean) {
  if (muted || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    // 1. Metallic pin pull clink
    const clinkOsc = ctx.createOscillator();
    const clinkGain = ctx.createGain();
    clinkOsc.type = 'triangle';
    clinkOsc.frequency.setValueAtTime(1420, now);
    clinkOsc.frequency.exponentialRampToValueAtTime(580, now + 0.08);
    clinkGain.gain.setValueAtTime(0.18, now);
    clinkGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    clinkOsc.connect(clinkGain).connect(ctx.destination);
    clinkOsc.start(now);
    clinkOsc.stop(now + 0.1);

    // 2. Lever spring snap
    const snapOsc = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snapOsc.type = 'sine';
    snapOsc.frequency.setValueAtTime(920, now + 0.14);
    snapOsc.frequency.exponentialRampToValueAtTime(240, now + 0.22);
    snapGain.gain.setValueAtTime(0.14, now + 0.14);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
    snapOsc.connect(snapGain).connect(ctx.destination);
    snapOsc.start(now + 0.14);
    snapOsc.stop(now + 0.24);

    // 3. Controlled cinematic bass boom + crisp filtered noise burst
    const boomStart = now + 0.28;
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(135, boomStart);
    subOsc.frequency.exponentialRampToValueAtTime(32, boomStart + 0.45);
    subGain.gain.setValueAtTime(0.32, boomStart);
    subGain.gain.exponentialRampToValueAtTime(0.001, boomStart + 0.5);
    subOsc.connect(subGain).connect(ctx.destination);
    subOsc.start(boomStart);
    subOsc.stop(boomStart + 0.52);

    const bufferSize = Math.floor(ctx.sampleRate * 0.42);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.11));
    }
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(980, boomStart);
    filter.frequency.exponentialRampToValueAtTime(160, boomStart + 0.38);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.24, boomStart);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, boomStart + 0.4);
    noiseSrc.connect(filter).connect(noiseGain).connect(ctx.destination);
    noiseSrc.start(boomStart);

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1100);
  } catch {
    // Gracefully ignore audio autoplay restrictions
  }
}

export const GrenadeLoginScreen: React.FC<GrenadeLoginScreenProps> = ({
  schoolYear,
  accounts,
  students,
  firebaseUser,
  cloudStatus,
  authLoading,
  authError,
  onGoogleSignIn,
  onGoogleSignOut,
  onEnterAsStaff,
  onEnterAsStudent,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<GrenadePhase>('armed');
  const [pullPx, setPullPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [muted, setMuted] = useState(false);

  // Login Form state
  const [loginMode, setLoginMode] = useState<'staff' | 'student'>('staff');
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    accounts[0]?.id || 'admin-principal'
  );
  const [lrnInput, setLrnInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [studentError, setStudentError] = useState<string | null>(null);

  const dragStartXRef = useRef<number>(0);
  const draggedDistanceRef = useRef<number>(0);
  const detonationTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      accounts.length > 0 &&
      !accounts.some((a) => a.id === selectedAccountId)
    ) {
      setSelectedAccountId(accounts[0].id);
    }
  }, [accounts, selectedAccountId]);

  useEffect(() => {
    return () => {
      if (detonationTimerRef.current) {
        window.clearTimeout(detonationTimerRef.current);
      }
    };
  }, []);

  const particles: BlastParticle[] = useMemo(() => {
    const palette = ['#F6C84C', '#E8A317', '#FF6B4A', '#9E1F38', '#FFF4CC', '#D49B2A'];
    return Array.from({ length: 34 }, (_, idx) => {
      const angle = (idx / 34) * Math.PI * 2 + (idx % 3) * 0.08;
      const distance = 135 + ((idx * 47) % 210);
      const size = idx % 4 === 0 ? 11 : idx % 2 === 0 ? 7 : 5;
      const shape: BlastParticle['shape'] =
        idx % 3 === 0 ? 'shard' : idx % 3 === 1 ? 'spark' : 'ember';
      return {
        id: idx,
        angle,
        distance,
        size,
        color: palette[idx % palette.length],
        duration: 0.55 + (idx % 5) * 0.09,
        delay: 0.18 + (idx % 4) * 0.025,
        rotation: (idx % 2 === 0 ? 1 : -1) * (120 + (idx * 37) % 240),
        shape,
      };
    });
  }, []);

  const triggerDetonation = () => {
    if (phase !== 'armed') return;
    setPullPx(PULL_THRESHOLD_PX + 18);
    setIsDragging(false);

    if (prefersReducedMotion) {
      setPhase('revealed');
      return;
    }

    playTacticalBlastAudio(muted);
    setPhase('detonating');
    detonationTimerRef.current = window.setTimeout(() => {
      setPhase('revealed');
    }, 880);
  };

  const handleRearm = () => {
    if (detonationTimerRef.current) {
      window.clearTimeout(detonationTimerRef.current);
    }
    setPullPx(0);
    setIsDragging(false);
    setPhase('armed');
  };

  const handlePinPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'armed') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartXRef.current = e.clientX;
    draggedDistanceRef.current = 0;
    setIsDragging(true);
  };

  const handlePinPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || phase !== 'armed') return;
    const dx = Math.max(0, e.clientX - dragStartXRef.current);
    draggedDistanceRef.current = Math.max(draggedDistanceRef.current, dx);
    const clamped = Math.min(dx, PULL_THRESHOLD_PX + 24);
    setPullPx(clamped);

    if (dx >= PULL_THRESHOLD_PX) {
      triggerDetonation();
    }
  };

  const handlePinPointerUp = () => {
    if (!isDragging || phase !== 'armed') return;
    setIsDragging(false);

    // Quick click/tap on the gold safety pin ring also pulls the pin smoothly
    if (draggedDistanceRef.current < 14) {
      triggerDetonation();
    } else if (pullPx >= PULL_THRESHOLD_PX * 0.82) {
      triggerDetonation();
    } else {
      setPullPx(0);
    }
  };

  const pullProgress = Math.min(1, pullPx / PULL_THRESHOLD_PX);
  const tensionShake =
    isDragging && pullProgress > 0.15
      ? (Math.sin(pullPx * 0.7) * 2.5 * pullProgress)
      : 0;

  const handleStaffContinueWithCloud = async () => {
    if (firebaseUser) {
      onEnterAsStaff(selectedAccountId);
      return;
    }
    const user = await onGoogleSignIn();
    if (user) {
      onEnterAsStaff(selectedAccountId);
    }
  };

  const handleStudentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setStudentError(null);
    const cleanedLrn = lrnInput.replace(/\D/g, '');
    const match = students.find(
      (s) => s.lrn === cleanedLrn && s.password === passwordInput.trim()
    );
    if (!match) {
      setStudentError(
        'Invalid 12-digit LRN or Password. Please verify with your Class Adviser or pick a registered sample learner below.'
      );
      return;
    }
    onEnterAsStudent(match);
  };

  return (
    <div className="min-h-screen w-full relative overflow-hidden bg-[#14070B] text-stone-100 flex flex-col justify-between selection:bg-[#C99422]/30">
      {/* Subtle architectural radial lighting backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(122, 22, 44, 0.42) 0%, rgba(36, 11, 18, 0.85) 52%, rgba(16, 6, 9, 1) 100%)',
        }}
      />
      {/* Faint precision tactical grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(251, 241, 214, 0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(251, 241, 214, 0.35) 1px, transparent 1px)',
          backgroundSize: '44px 44px',
        }}
      />

      {/* Top Institutional Bar */}
      <header className="relative z-20 px-4 sm:px-8 py-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/assets/aistudio/BNHS_LOGO_29bb7e4c.jpg"
            alt="Barobo National High School Seal"
            className="w-10 h-10 rounded-full object-cover border border-[#C99422]/60 bg-white shrink-0"
          />
          <div className="min-w-0">
            <div className="text-sm font-extrabold tracking-tight text-white leading-tight">
              SUKOD Portal
            </div>
            <div className="text-[11px] text-[#E6D3A3]/80 truncate">
              Barobo National High School · {schoolYear}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Live Auto Cloud Sync Status */}
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.06] border border-white/10 text-[11px] font-medium text-stone-200">
            {firebaseUser ? (
              <>
                <Cloud className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {cloudStatus === 'syncing'
                    ? 'Cloud Syncing...'
                    : 'Auto Cloud Sync Ready'}
                </span>
              </>
            ) : (
              <>
                <CloudOff className="w-3.5 h-3.5 text-amber-300/80 shrink-0" />
                <span>Cloud Sync Available</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
            className="p-2 rounded-md bg-white/[0.06] border border-white/10 text-stone-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Centered Content Title Banner */}
      <div className="relative z-20 px-4 sm:px-8 pt-1 pb-2 text-center">
        <p className="max-w-3xl mx-auto text-xs sm:text-sm md:text-base font-semibold tracking-tight text-[#FBF1D6] leading-snug">
          Development and Implementation of an Online Assessment and Academic Performance Monitoring Tool for The Three-Term Examinations at Barobo National High School
        </p>
      </div>

      {/* Main Center Stage */}
      <main className="relative z-20 flex-1 flex items-center justify-center px-4 py-4">
        <AnimatePresence mode="wait">
          {phase !== 'revealed' ? (
            <motion.section
              key="grenade-stage"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={
                phase === 'detonating'
                  ? {
                      x: [0, -10, 12, -8, 6, -3, 0],
                      y: [0, 7, -9, 6, -4, 0],
                      opacity: 1,
                    }
                  : { opacity: 1, scale: 1 }
              }
              exit={{ opacity: 0, scale: 1.06 }}
              transition={{
                duration: phase === 'detonating' ? 0.5 : 0.35,
                ease: 'easeOut',
              }}
              className="relative flex flex-col items-center justify-center w-full max-w-lg text-center"
            >
              {/* Detonation Flash, Shockwaves & Particle Burst */}
              {phase === 'detonating' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center overflow-hidden"
                >
                  {/* Warm flash */}
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: [0, 0.85, 0.35, 0] }}
                    transition={{ duration: 0.72, times: [0, 0.25, 0.55, 1] }}
                    className="absolute inset-0 bg-gradient-to-tr from-[#661224] via-[#F6C84C] to-white"
                  />

                  {/* Expanding Primary Shockwave Ring */}
                  <motion.div
                    initial={{ scale: 0.15, opacity: 0.95 }}
                    animate={{ scale: 4.8, opacity: 0 }}
                    transition={{ duration: 0.72, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute w-44 h-44 rounded-full border-[5px] border-[#F6C84C] shadow-[0_0_60px_rgba(246,200,76,0.9)]"
                  />

                  {/* Secondary Crimson Shockwave Ring */}
                  <motion.div
                    initial={{ scale: 0.1, opacity: 0.9 }}
                    animate={{ scale: 3.6, opacity: 0 }}
                    transition={{ duration: 0.65, delay: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute w-44 h-44 rounded-full border-[3px] border-[#FF785A]"
                  />

                  {/* Central Core Bloom */}
                  <motion.div
                    initial={{ scale: 0.2, opacity: 0 }}
                    animate={{ scale: [0.2, 2.5, 3.2], opacity: [0, 1, 0] }}
                    transition={{ duration: 0.68, delay: 0.14 }}
                    className="absolute w-36 h-36 rounded-full bg-radial from-white via-[#F6C84C] to-[#9E1F38] blur-md"
                  />

                  {/* 34 Radial Shards & Sparks */}
                  {particles.map((p) => {
                    const tx = Math.cos(p.angle) * p.distance;
                    const ty = Math.sin(p.angle) * p.distance;
                    return (
                      <motion.span
                        key={p.id}
                        initial={{ x: 0, y: 0, scale: 0.4, opacity: 1, rotate: 0 }}
                        animate={{
                          x: tx,
                          y: ty,
                          scale: [0.6, 1.35, 0.1],
                          opacity: [1, 1, 0],
                          rotate: p.rotation,
                        }}
                        transition={{
                          duration: p.duration,
                          delay: p.delay,
                          ease: [0.12, 0.85, 0.25, 1],
                        }}
                        style={{
                          width: p.shape === 'spark' ? p.size * 2.2 : p.size,
                          height: p.shape === 'spark' ? 3 : p.size,
                          backgroundColor: p.color,
                          borderRadius: p.shape === 'ember' ? '9999px' : '2px',
                          boxShadow: `0 0 12px ${p.color}`,
                        }}
                        className="absolute"
                      />
                    );
                  })}
                </div>
              )}

              {/* Heading Above Grenade */}
              <div className="mb-4 sm:mb-6 space-y-1.5">
                <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#E8B84B]">
                  Interactive Portal Access
                </p>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  Pull the Safety Pin to Enter
                </h1>
                <p className="text-xs sm:text-sm text-stone-300/85 max-w-md mx-auto">
                  Drag the gold safety ring to the right — or click it — to detonate and reveal the SUKOD Portal login form.
                </p>
              </div>

              {/* Interactive Grenade Assembly */}
              <div className="relative flex items-center justify-center py-4 select-none">
                <motion.div
                  animate={
                    phase === 'detonating'
                      ? {
                          scale: [1, 1.14, 1.35, 0],
                          opacity: [1, 1, 0.9, 0],
                        }
                      : {
                          x: tensionShake,
                          rotate: tensionShake * 0.65,
                        }
                  }
                  transition={
                    phase === 'detonating'
                      ? { duration: 0.34, times: [0, 0.35, 0.65, 1] }
                      : { type: 'spring', stiffness: 500, damping: 25 }
                  }
                  className="relative w-[300px] sm:w-[340px] h-[300px] sm:h-[320px] flex items-center justify-center"
                >
                  {/* Ambient glow behind grenade that intensifies as pin is pulled */}
                  <div
                    aria-hidden="true"
                    className="absolute w-52 h-52 rounded-full blur-3xl transition-opacity duration-150"
                    style={{
                      background:
                        'radial-gradient(circle, rgba(234,179,56,0.55) 0%, rgba(138,24,48,0.45) 55%, transparent 75%)',
                      opacity:
                        phase === 'detonating'
                          ? 1
                          : 0.38 + pullProgress * 0.55,
                    }}
                  />

                  {/* Main Grenade SVG */}
                  <svg
                    viewBox="0 0 320 320"
                    className="relative z-10 w-full h-full drop-shadow-[0_24px_38px_rgba(0,0,0,0.68)]"
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient id="bodyShell" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#6D1629" />
                        <stop offset="48%" stopColor="#450D1A" />
                        <stop offset="100%" stopColor="#23060D" />
                      </linearGradient>
                      <linearGradient id="fuseMetal" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="#5C5356" />
                        <stop offset="45%" stopColor="#9E9496" />
                        <stop offset="100%" stopColor="#3B3336" />
                      </linearGradient>
                      <linearGradient id="goldTrim" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#FCE29C" />
                        <stop offset="50%" stopColor="#D49B2A" />
                        <stop offset="100%" stopColor="#8E620D" />
                      </linearGradient>
                      <radialGradient id="coreHeat" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="#FFF7D6" />
                        <stop offset="45%" stopColor="#F6B83B" />
                        <stop offset="100%" stopColor="#B81D38" stopOpacity="0" />
                      </radialGradient>
                    </defs>

                    {/* Safety Lever / Spoon (springs away left on detonation) */}
                    <motion.g
                      animate={
                        phase === 'detonating'
                          ? { x: -75, y: -40, rotate: -58, opacity: 0 }
                          : { x: 0, y: 0, rotate: -pullProgress * 8, opacity: 1 }
                      }
                      transition={{ duration: 0.28, ease: 'easeOut' }}
                      style={{ transformOrigin: '148px 56px' }}
                    >
                      <path
                        d="M150 48 L112 52 C98 54 90 68 88 94 L83 184 C82 195 94 200 100 190 L105 98 C106 80 112 72 124 70 L152 68 Z"
                        fill="url(#fuseMetal)"
                        stroke="#231D1F"
                        strokeWidth="2.5"
                      />
                      <path
                        d="M106 78 L100 176"
                        stroke="#D4CACD"
                        strokeOpacity="0.45"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </motion.g>

                    {/* Neck / Collar Assembly */}
                    <rect
                      x="130"
                      y="72"
                      width="52"
                      height="24"
                      rx="5"
                      fill="url(#fuseMetal)"
                      stroke="#1D1618"
                      strokeWidth="2.5"
                    />
                    {/* Gold collar band */}
                    <rect
                      x="126"
                      y="90"
                      width="60"
                      height="9"
                      rx="3"
                      fill="url(#goldTrim)"
                      stroke="#4D3405"
                      strokeWidth="1.5"
                    />

                    {/* Top Striker Fuse Head */}
                    <path
                      d="M138 42 H176 C181 42 184 46 184 52 V74 H130 V52 C130 46 133 42 138 42 Z"
                      fill="url(#fuseMetal)"
                      stroke="#1D1618"
                      strokeWidth="2.5"
                    />
                    {/* Pin Bore Hole */}
                    <circle
                      cx="171"
                      cy="58"
                      r="5.5"
                      fill="#16090D"
                      stroke="#D49B2A"
                      strokeWidth="1.8"
                    />

                    {/* Main Fragmentation Body */}
                    <path
                      d="M156 99 C198 99 224 134 224 186 C224 238 196 278 156 282 C116 278 88 238 88 186 C88 134 114 99 156 99 Z"
                      fill="url(#bodyShell)"
                      stroke="#1B050A"
                      strokeWidth="3"
                    />

                    {/* Waffle Segmentation Grid Lines (glow amber as pin pulls / detonates) */}
                    <g
                      stroke={
                        phase === 'detonating' || pullProgress > 0.35
                          ? '#F6C84C'
                          : '#26070F'
                      }
                      strokeOpacity={
                        phase === 'detonating'
                          ? 0.95
                          : 0.72 + pullProgress * 0.25
                      }
                      strokeWidth={phase === 'detonating' ? 3 : 2.2}
                    >
                      {/* Horizontal grooves */}
                      <path d="M97 140 Q156 150 215 140" fill="none" />
                      <path d="M89 178 Q156 189 223 178" fill="none" />
                      <path d="M93 218 Q156 229 219 218" fill="none" />
                      <path d="M108 253 Q156 262 204 253" fill="none" />
                      {/* Vertical grooves */}
                      <path d="M126 106 Q113 186 128 273" fill="none" />
                      <path d="M156 100 L156 281" fill="none" />
                      <path d="M186 106 Q199 186 184 273" fill="none" />
                    </g>

                    {/* Specular left metallic highlight */}
                    <path
                      d="M112 126 C100 156 100 208 112 242"
                      fill="none"
                      stroke="#FFFFFF"
                      strokeOpacity="0.16"
                      strokeWidth="6"
                      strokeLinecap="round"
                    />

                    {/* Incandescent core glow on pull / detonation */}
                    <circle
                      cx="156"
                      cy="188"
                      r={phase === 'detonating' ? 76 : 46}
                      fill="url(#coreHeat)"
                      opacity={phase === 'detonating' ? 0.95 : pullProgress * 0.55}
                    />

                    {/* Center Gold Seal Medallion */}
                    <circle
                      cx="156"
                      cy="188"
                      r="33"
                      fill="#1E080E"
                      stroke="url(#goldTrim)"
                      strokeWidth="3.5"
                    />
                    <circle
                      cx="156"
                      cy="188"
                      r="27"
                      fill="none"
                      stroke="#FCE29C"
                      strokeOpacity="0.35"
                      strokeWidth="1"
                    />
                    <text
                      x="156"
                      y="185"
                      textAnchor="middle"
                      fill="#FCE29C"
                      fontSize="12"
                      fontWeight="800"
                      letterSpacing="1.6"
                    >
                      SUKOD
                    </text>
                    <text
                      x="156"
                      y="200"
                      textAnchor="middle"
                      fill="#D49B2A"
                      fontSize="8.5"
                      fontWeight="700"
                      letterSpacing="1.1"
                    >
                      BNHS
                    </text>

                    {/* Base Cap */}
                    <rect
                      x="138"
                      y="278"
                      width="36"
                      height="11"
                      rx="4"
                      fill="url(#fuseMetal)"
                      stroke="#1D1618"
                      strokeWidth="2"
                    />
                  </svg>

                  {/* Interactive Draggable / Clickable Gold Safety Pin + Pull Ring */}
                  <motion.div
                    role="button"
                    tabIndex={0}
                    aria-label="Pull safety pin to open login form"
                    onPointerDown={handlePinPointerDown}
                    onPointerMove={handlePinPointerMove}
                    onPointerUp={handlePinPointerUp}
                    onPointerCancel={handlePinPointerUp}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        triggerDetonation();
                      }
                    }}
                    animate={
                      phase === 'detonating'
                        ? { x: 185, y: -38, rotate: 95, opacity: 0 }
                        : { x: pullPx, y: 0, rotate: pullProgress * 16, opacity: 1 }
                    }
                    transition={
                      isDragging
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 320, damping: 24 }
                    }
                    className="absolute z-20 top-[36px] sm:top-[41px] left-[164px] sm:left-[183px] flex items-center touch-none cursor-grab active:cursor-grabbing group focus:outline-none"
                  >
                    {/* Cotter Pin Shaft sliding out of fuse bore */}
                    <div className="w-11 sm:w-12 h-2 rounded-full bg-gradient-to-b from-[#FFF1BD] via-[#D49B2A] to-[#8C5E0B] shadow-md -mr-1.5 border border-[#5B3D06]" />
                    {/* Pull Ring Handle */}
                    <div className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-full border-[6px] border-[#E8B84B] shadow-[0_0_24px_rgba(232,184,75,0.55),inset_0_2px_6px_rgba(255,255,255,0.45)] group-hover:border-[#FCE29C] group-hover:scale-105 transition-transform flex items-center justify-center bg-[#E8B84B]/10">
                      <span className="text-[9px] font-mono font-bold uppercase tracking-wider text-[#FCE29C]">
                        PULL
                      </span>
                    </div>
                  </motion.div>
                </motion.div>
              </div>

              {/* Pin Pull Tension Meter & Accessible Action Button */}
              <div className="w-full max-w-xs space-y-3.5 mt-1">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono text-stone-400">
                    <span>Safety Pin Tension</span>
                    <span className="text-[#E8B84B] font-semibold">
                      {Math.round(pullProgress * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#C99422] via-[#F6C84C] to-[#FF6B4A] transition-all duration-75"
                      style={{ width: `${Math.round(pullProgress * 100)}%` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={triggerDetonation}
                  className="w-full py-2.5 px-5 rounded-md bg-gradient-to-r from-[#C99422] to-[#DFA72C] hover:from-[#D7A22D] hover:to-[#EAB844] text-[#1A080D] font-bold text-xs tracking-wide shadow-lg shadow-black/30 transition-all cursor-pointer"
                >
                  Pull Safety Pin &amp; Reveal Login
                </button>
              </div>
            </motion.section>
          ) : (
            /* ==================== REVEALED LOGIN CARD ==================== */
            <motion.section
              key="login-form-card"
              initial={{ opacity: 0, scale: 0.9, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-lg bg-white text-stone-900 rounded-xl shadow-2xl shadow-black/60 border border-[#C99422]/35 overflow-hidden"
            >
              {/* Maroon Institutional Header */}
              <div className="bg-[#661224] px-5 sm:px-6 py-4 sm:py-5 text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <img
                    src="/assets/aistudio/BNHS_LOGO_29bb7e4c.jpg"
                    alt="Barobo National High School Seal"
                    className="w-12 h-12 rounded-full object-cover border-2 border-[#FEFAEE]/45 bg-white shrink-0"
                  />
                  <div className="min-w-0">
                    <h1 className="text-base sm:text-lg font-extrabold tracking-tight leading-tight">
                      SUKOD Portal Sign In
                    </h1>
                    <p className="text-[11px] sm:text-xs text-[#FBF1D6] truncate">
                      Barobo National High School · {schoolYear}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRearm}
                  title="Re-arm grenade lock screen"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#FBF1D6] bg-white/10 hover:bg-white/20 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Re-arm</span>
                </button>
              </div>

              {/* Auto Cloud Sync Status & Google Sign-In Strip */}
              <div className="px-5 sm:px-6 py-3 bg-[#FEFAEE] border-b border-[#E8D5A3] flex flex-wrap items-center justify-between gap-2.5">
                {firebaseUser ? (
                  <>
                    <div className="flex items-center gap-2 min-w-0">
                      <Cloud className="w-4 h-4 text-emerald-700 shrink-0" />
                      <div className="min-w-0 text-xs">
                        <span className="font-bold text-emerald-800">
                          Auto Cloud Sync Active
                        </span>
                        <p className="text-[11px] text-stone-600 truncate">
                          {firebaseUser.displayName || firebaseUser.email} · Synced across Preview &amp; Live Publish
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onGoogleSignOut()}
                      className="text-[11px] font-semibold text-[#661224] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Switch Google Account
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2 min-w-0">
                      <Cloud className="w-4 h-4 text-[#93640C] shrink-0" />
                      <div className="text-xs">
                        <span className="font-bold text-[#6B4605]">
                          Auto Cloud Sync
                        </span>
                        <p className="text-[11px] text-[#7A5107]">
                          Sign in with Google to sync changes live between Preview &amp; Live Publish.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={() => void onGoogleSignIn()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      {authLoading ? 'Connecting...' : 'Connect Google Cloud'}
                    </button>
                  </>
                )}
              </div>

              {authError && (
                <div className="mx-5 sm:mx-6 mt-4 flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              {/* Role Mode Tabs */}
              <div className="px-5 sm:px-6 pt-4">
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-100 rounded-lg border border-stone-200">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMode('staff');
                      setStudentError(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      loginMode === 'staff'
                        ? 'bg-[#661224] text-white shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Admin / Teacher
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMode('student');
                      setStudentError(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      loginMode === 'student'
                        ? 'bg-[#661224] text-white shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    <GraduationCap className="w-3.5 h-3.5" />
                    Student (LRN)
                  </button>
                </div>
              </div>

              {/* Staff / Super Admin Login Panel */}
              {loginMode === 'staff' ? (
                <div className="p-5 sm:p-6 space-y-4">
                  <div>
                    <label
                      htmlFor="grenade-staff-select"
                      className="block text-xs font-semibold text-stone-700 mb-1.5"
                    >
                      Select School Role / Faculty Account
                    </label>
                    <select
                      id="grenade-staff-select"
                      value={selectedAccountId}
                      onChange={(e) => setSelectedAccountId(e.target.value)}
                      className="w-full px-3 py-2.5 text-xs font-medium bg-[#FAF8F8] border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                    >
                      <optgroup label="Super Admin">
                        {accounts
                          .filter((a) => a.role === 'super_admin')
                          .map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name} — Super Admin
                            </option>
                          ))}
                      </optgroup>
                      <optgroup label="JHS Teacher / Class Adviser">
                        {accounts
                          .filter((a) => a.role === 'teacher' && a.department === 'JHS')
                          .map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name} ({acc.assignedSubjects[0] || 'JHS'})
                            </option>
                          ))}
                      </optgroup>
                      <optgroup label="SHS Teacher / Class Adviser">
                        {accounts
                          .filter((a) => a.role === 'teacher' && a.department === 'SHS')
                          .map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name} (SHS)
                            </option>
                          ))}
                      </optgroup>
                    </select>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={() => void handleStaffContinueWithCloud()}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <Cloud className="w-4 h-4" />
                      {firebaseUser
                        ? 'Enter SUKOD Portal (Auto Cloud Synced)'
                        : authLoading
                        ? 'Signing in with Google...'
                        : 'Sign in with Google & Enter Portal'}
                    </button>

                    {!firebaseUser && (
                      <button
                        type="button"
                        onClick={() => onEnterAsStaff(selectedAccountId)}
                        className="w-full py-2 px-4 text-xs font-semibold text-stone-600 bg-stone-50 border border-stone-200 rounded-md hover:bg-stone-100 hover:text-stone-900 transition-colors cursor-pointer"
                      >
                        Continue on this device (Local Mode)
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                /* Student LRN + Password Login Panel */
                <form onSubmit={handleStudentSubmit} className="p-5 sm:p-6 space-y-4">
                  {studentError && (
                    <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{studentError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        12-Digit LRN
                      </label>
                      <input
                        type="text"
                        required
                        value={lrnInput}
                        onChange={(e) => setLrnInput(e.target.value)}
                        placeholder="e.g. 132601202601"
                        className="w-full px-3 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Password
                      </label>
                      <input
                        type="password"
                        required
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder="Adviser-issued password"
                        className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                      />
                    </div>
                  </div>

                  {students.length > 0 && (
                    <div className="bg-[#FAF8F8] border border-stone-200 rounded-md p-2.5 space-y-1.5">
                      <p className="text-[11px] font-semibold text-stone-500">
                        Quick-fill registered learner:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {students.slice(0, 3).map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => {
                              setLrnInput(st.lrn);
                              setPasswordInput(st.password);
                              setStudentError(null);
                            }}
                            className="px-2 py-1 text-[11px] font-mono font-medium text-[#661224] bg-white border border-[#661224]/25 rounded hover:bg-[#FDF5F7] cursor-pointer"
                          >
                            {st.fullName.split(',')[0]} ({st.lrn})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    Sign In with LRN
                  </button>
                </form>
              )}
            </motion.section>
          )}
        </AnimatePresence>
      </main>

      {/* Subtle Footer */}
      <footer className="relative z-20 px-4 py-3 text-center text-[11px] text-stone-400/80">
        Barobo National High School · SUKOD (Student Understanding, Knowledge, Outcomes, and Data) Assessment and Academic Performance Monitoring Tool Developed by: Bless T. Tajale
      </footer>
    </div>
  );
};
