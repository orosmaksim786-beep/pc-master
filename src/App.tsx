import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Wrench,
  Cable,
  Droplet,
  Power,
  ShoppingBag,
  Monitor,
  Volume2,
  VolumeX,
  ChevronDown,
  ChevronUp,
  Layers,
  ClipboardList,
  Wind,
  RotateCcw,
  Camera,
  Check,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import {
  BiosSettings,
  BuildState,
  CABLE_LABELS,
  CameraPreset,
  HoverTargetInfo,
  MonitorApp,
  PartSpec,
  RepairOrder,
  TelemetryState,
  ToastItem,
  WorkMode,
} from './game/types';
import { getPartById, getPartsByCategory } from './game/catalog';
import { REPAIR_ORDERS, cloneBuild, createEmptyBuild } from './game/orders';
import { loadSave, writeSave } from './game/storage';
import { soundEngine } from './game/sound';
import { PcLabSceneEngine } from './game/sceneEngine';
import { ShopModal } from './components/ShopModal';
import { OrdersModal } from './components/OrdersModal';
import { MonitorModal } from './components/MonitorModal';

function makeInitialTelemetry(): TelemetryState {
  return {
    powerState: 'off',
    cpuTemp: 28,
    gpuTemp: 26,
    fanRpm: 0,
    powerDrawW: 0,
    psuCapacityW: 750,
    bootProgress: 0,
    benchmarkRunning: false,
    benchmarkProgress: 0,
    benchmarkScore: 0,
    benchmarkFps: 0,
    lastBenchmarkPayout: 0,
    faultTitle: '',
    faultDetail: '',
    beepCode: '',
    stressTestActive: false,
  };
}

function estimatePasteCoverage(points: Array<{ x: number; y: number; r: number }>): number {
  if (points.length === 0) return 0;
  // Approximate grid coverage on [-0.85..0.85]
  let covered = 0;
  const steps = 9;
  for (let iy = 0; iy < steps; iy++) {
    for (let ix = 0; ix < steps; ix++) {
      const gx = -0.78 + (ix / (steps - 1)) * 1.56;
      const gy = -0.78 + (iy / (steps - 1)) * 1.56;
      for (const p of points) {
        if (Math.hypot(gx - p.x, gy - p.y) <= p.r * 1.15) {
          covered++;
          break;
        }
      }
    }
  }
  return Math.min(100, Math.round((covered / (steps * steps)) * 100));
}

export default function App() {
  const initialSave = useMemo(() => loadSave(), []);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<PcLabSceneEngine | null>(null);

  // Core game state
  const [money, setMoney] = useState(initialSave.money);
  const [ownedPartIds, setOwnedPartIds] = useState<string[]>(initialSave.ownedPartIds);
  const [completedOrders, setCompletedOrders] = useState<string[]>(initialSave.completedOrders);
  const [bestBenchmarkScore, setBestBenchmarkScore] = useState(initialSave.bestBenchmarkScore);
  const [build, setBuild] = useState<BuildState>(initialSave.build);
  const [savedPersonalBuild, setSavedPersonalBuild] = useState<BuildState | null>(null);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [muted, setMuted] = useState(initialSave.muted);

  // UI state
  const [workMode, setWorkMode] = useState<WorkMode>('build');
  const [dockOpen, setDockOpen] = useState(true);
  const [shopOpen, setShopOpen] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [monitorApp, setMonitorApp] = useState<MonitorApp>('desktop');
  const [telemetry, setTelemetry] = useState<TelemetryState>(makeInitialTelemetry);
  const [hoverInfo, setHoverInfo] = useState<{ info: HoverTargetInfo; x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toastSeq = useRef(1);
  const buildRef = useRef(build);
  const telemetryRef = useRef(telemetry);
  const workModeRef = useRef(workMode);
  const monitorAppRef = useRef(monitorApp);
  const explodeCountdownRef = useRef(0);
  const burnTimerRef = useRef(0);

  buildRef.current = build;
  telemetryRef.current = telemetry;
  workModeRef.current = workMode;
  monitorAppRef.current = monitorApp;

  const pushToast = useCallback((text: string, tone: ToastItem['tone'] = 'info') => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  // Persist save when personal progress changes (avoid overwriting personal build during a client repair order)
  useEffect(() => {
    soundEngine.setMuted(muted);
    writeSave({
      money,
      ownedPartIds,
      completedOrders,
      bestBenchmarkScore,
      build: activeOrderId && savedPersonalBuild ? savedPersonalBuild : build,
      muted,
    });
  }, [money, ownedPartIds, completedOrders, bestBenchmarkScore, build, activeOrderId, savedPersonalBuild, muted]);

  // Power toggle & real POST diagnostic checks
  const handleTogglePower = useCallback(() => {
    soundEngine.unlock();
    const curTel = telemetryRef.current;
    const b = buildRef.current;

    if (curTel.powerState === 'booting' || curTel.powerState === 'os' || curTel.powerState === 'bios' || curTel.powerState === 'bsod' || curTel.powerState === 'beep_error') {
      soundEngine.playLatchClick();
      explodeCountdownRef.current = 0;
      burnTimerRef.current = 0;
      setTelemetry((prev) => ({
        ...prev,
        powerState: 'off',
        bootProgress: 0,
        benchmarkRunning: false,
        stressTestActive: false,
        faultTitle: '',
        faultDetail: '',
        beepCode: '',
      }));
      pushToast('Питание ПК отключено', 'info');
      return;
    }

    // 1. Check PSU / exploded / missing motherboard / unplugged power cables
    if (b.damaged.psu) {
      soundEngine.playSpark();
      setTelemetry((prev) => ({
        ...prev,
        powerState: 'exploded',
        faultTitle: 'Сгоревший блок питания',
        faultDetail: 'БП неисправен после перегрузки. Замените его в магазине или вкладке «Ремонт».',
      }));
      pushToast('Блок питания сгорел — замените его!', 'error');
      return;
    }

    if (!b.moboId || !b.psuId || !b.cables.atx24 || !b.cables.cpu8 || !b.cables.frontPanel) {
      const missing: string[] = [];
      if (!b.moboId) missing.push('материнская плата');
      if (!b.psuId) missing.push('блок питания');
      if (!b.cables.atx24) missing.push('кабель 24-pin ATX');
      if (!b.cables.cpu8) missing.push('кабель 8-pin CPU');
      if (!b.cables.frontPanel) missing.push('кабель F_PANEL');
      setTelemetry((prev) => ({
        ...prev,
        powerState: 'no_power',
        faultTitle: 'ПК не включается',
        faultDetail: `Отсутствует: ${missing.join(', ')}.`,
      }));
      pushToast(`Не запускается: проверьте ${missing[0]}`, 'warn');
      return;
    }

    if (b.damaged.cpu || !b.cpuId) {
      soundEngine.playBeep('pins');
      setTelemetry((prev) => ({
        ...prev,
        powerState: 'beep_error',
        beepCode: '3 длинных (CPU)',
        faultTitle: 'Ошибка процессора',
        faultDetail: b.damaged.cpu ? 'Процессор сгорел от перегрева! Замените CPU.' : 'Процессор не установлен.',
      }));
      pushToast(b.damaged.cpu ? 'Процессор сгорел — требуется замена!' : 'Установите процессор', 'error');
      return;
    }

    // 2. Bent socket pins -> POST beep error
    if (b.cpuPinsBent) {
      soundEngine.playBeep('pins');
      setTelemetry((prev) => ({
        ...prev,
        powerState: 'beep_error',
        beepCode: '3 длинных (погнуты ножки сокета)',
        faultTitle: 'Нет инициализации CPU',
        faultDetail: 'В сокете погнуты ножки! Снимите кулер и выпрямите контакты в режиме «Ремонт».',
      }));
      pushToast('Спикер: 3 длинных сигнала — погнуты ножки сокета!', 'error');
      return;
    }

    // 3. RAM missing / unseated -> 1 long, 2 short beeps
    if (!b.ramId || b.ramInstalledCount < 2 || b.ramUnseated) {
      soundEngine.playBeep('ram');
      setTelemetry((prev) => ({
        ...prev,
        powerState: 'beep_error',
        beepCode: '1 длинный, 2 коротких (ОЗУ)',
        faultTitle: 'Ошибка памяти DDR5',
        faultDetail: b.ramUnseated
          ? 'Планки ОЗУ вставлены не до конца! Дощелкните их в корпусе или режиме «Ремонт».'
          : 'Установите минимум 2 планки оперативной памяти.',
      }));
      pushToast('Спикер: ошибка ОЗУ — проверьте защелки памяти!', 'error');
      return;
    }

    // 4. GPU missing / unseated / GPU power unplugged
    if (!b.gpuId || !b.gpuSeated || !b.cables.gpuPower) {
      soundEngine.playBeep('ram');
      setTelemetry((prev) => ({
        ...prev,
        powerState: 'beep_error',
        beepCode: '1 длинный, 3 коротких (GPU)',
        faultTitle: 'Нет сигнала с видеокарты',
        faultDetail: !b.cables.gpuPower
          ? 'Не подключен кабель питания видеокарты PCIe / 12VHPWR.'
          : 'Установите и дощелкните видеокарту в слот PCIe.',
      }));
      pushToast('Нет видеосигнала: проверьте GPU и кабель питания!', 'warn');
      return;
    }

    // All POST checks passed — boot!
    soundEngine.playPowerUp();
    soundEngine.playBeep('ok');
    explodeCountdownRef.current = 0;
    burnTimerRef.current = 0;
    setTelemetry((prev) => ({
      ...prev,
      powerState: 'booting',
      bootProgress: 0,
      faultTitle: '',
      faultDetail: '',
      beepCode: '',
    }));
    pushToast('POST пройден — загрузка FLUX OS...', 'success');
  }, [pushToast]);

  // 3D Scene interaction handler
  const handleSceneInteract = useCallback(
    (targetId: string, hitLocal?: { x: number; y: number }) => {
      soundEngine.unlock();
      const b = buildRef.current;

      if (targetId === 'side_panel') {
        soundEngine.playLatchClick();
        setBuild((prev) => ({ ...prev, sidePanelOpen: !prev.sidePanelOpen }));
        return;
      }

      if (targetId === 'power_button') {
        handleTogglePower();
        return;
      }

      // Corner mobo screw tightening
      if (targetId.startsWith('mobo_screw_')) {
        const idx = Number(targetId.replace('mobo_screw_', ''));
        if (!b.moboId) return;
        soundEngine.playScrewdriver();
        setBuild((prev) => {
          const screws = [...prev.moboScrews];
          screws[idx] = true;
          return { ...prev, moboScrews: screws };
        });
        pushToast(`Винт #${idx + 1} затянут`, 'success');
        return;
      }

      if (targetId === 'socket_lever') {
        soundEngine.playLatchClick();
        setBuild((prev) => ({ ...prev, socketLeverOpen: !prev.socketLeverOpen }));
        return;
      }

      if (targetId === 'cpu_socket') {
        if (b.cpuPinsBent && workModeRef.current === 'repair') {
          soundEngine.playLatchClick();
          setBuild((prev) => ({ ...prev, cpuPinsBent: false }));
          pushToast('Ножки сокета аккуратно выпрямлены!', 'success');
          return;
        }
        if (!b.socketLeverOpen && !b.cpuId) {
          soundEngine.playLatchClick();
          setBuild((prev) => ({ ...prev, socketLeverOpen: true }));
          pushToast('Крышка сокета открыта — установите CPU внизу', 'info');
        }
        return;
      }

      if (targetId === 'cpu_paste_surface' && hitLocal) {
        if (b.coolerId) {
          pushToast('Сначала снимите кулер, чтобы нанести термопасту', 'warn');
          return;
        }
        soundEngine.playPasteSquish();
        setBuild((prev) => {
          const nextPts = [
            ...prev.pastePoints.slice(-28),
            { x: hitLocal.x, y: hitLocal.y, r: 0.24 + Math.random() * 0.1 },
          ];
          return {
            ...prev,
            pastePoints: nextPts,
            pasteCoverage: estimatePasteCoverage(nextPts),
          };
        });
        return;
      }

      if (targetId === 'cooler_unit') {
        if (workModeRef.current === 'build' || workModeRef.current === 'repair') {
          soundEngine.playScrewdriver();
          setBuild((prev) => ({ ...prev, coolerId: null }));
          pushToast('Кулер снят — открыт доступ к процессору и пасте', 'info');
        }
        return;
      }

      if (targetId === 'ram_slots') {
        if (b.ramUnseated) {
          soundEngine.playPartSnap();
          setBuild((prev) => ({ ...prev, ramUnseated: false, ramLatchesOpen: false }));
          pushToast('ОЗУ дощелкнута до упора!', 'success');
          return;
        }
        soundEngine.playLatchClick();
        setBuild((prev) => ({ ...prev, ramLatchesOpen: !prev.ramLatchesOpen }));
        return;
      }

      if (targetId === 'gpu_bracket') {
        soundEngine.playScrewdriver();
        setBuild((prev) => ({ ...prev, gpuBracketRemoved: true }));
        pushToast('Заглушка PCIe снята — можно ставить видеокарту', 'success');
        return;
      }

      if (targetId === 'gpu_slot' || targetId === 'gpu_unit') {
        if (b.gpuId && !b.gpuSeated) {
          soundEngine.playPartSnap();
          setBuild((prev) => ({ ...prev, gpuSeated: true }));
          pushToast('Видеокарта вставлена в слот до щелчка!', 'success');
          return;
        }
        if (b.gpuId && workModeRef.current === 'build') {
          soundEngine.playLatchClick();
          setBuild((prev) => ({ ...prev, gpuId: null, gpuSeated: false }));
          pushToast('Видеокарта извлечена', 'info');
        }
        return;
      }

      if (targetId.startsWith('cable_')) {
        const key = targetId.replace('cable_', '') as keyof BuildState['cables'];
        soundEngine.playCablePlug();
        setBuild((prev) => ({
          ...prev,
          cables: { ...prev.cables, [key]: !prev.cables[key] },
        }));
        pushToast(`${CABLE_LABELS[key].title}: ${!b.cables[key] ? 'подключен' : 'отключен'}`, !b.cables[key] ? 'success' : 'info');
        return;
      }

      if (targetId === 'dust_zone') {
        soundEngine.playAirDust();
        setBuild((prev) => {
          const next = Math.max(0, prev.dustLevel - 14);
          return { ...prev, dustLevel: next };
        });
        return;
      }

      if (targetId === 'psu_slot') {
        engineRef.current?.setCameraPreset('gpu');
        setShopOpen(b.damaged.psu);
      }
    },
    [handleTogglePower, pushToast]
  );

  // Mount Three.js scene engine once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new PcLabSceneEngine(el, buildRef.current, telemetryRef.current, {
      onInteract: handleSceneInteract,
      onHoverChange: (info, x, y) => {
        setHoverInfo(info ? { info, x, y } : null);
      },
      onOpenMonitor: () => {
        soundEngine.unlock();
        soundEngine.playLatchClick();
        setMonitorOpen(true);
      },
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [handleSceneInteract]);

  // Sync React state into Three.js engine without recreating canvas
  useEffect(() => {
    engineRef.current?.syncState(build, telemetry, workMode, monitorApp);
  }, [build, telemetry, workMode, monitorApp]);

  // Keyboard shortcuts (H hide dock, P toggle glass panel, 1-5 camera views, Escape close modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShopOpen(false);
        setOrdersOpen(false);
        setMonitorOpen(false);
        return;
      }
      if (shopOpen || ordersOpen || monitorOpen) return;
      const k = e.key.toLowerCase();
      if (k === 'h') setDockOpen((v) => !v);
      else if (k === 'p') {
        soundEngine.playLatchClick();
        setBuild((prev) => ({ ...prev, sidePanelOpen: !prev.sidePanelOpen }));
      } else if (k === '1') engineRef.current?.setCameraPreset('overview');
      else if (k === '2') engineRef.current?.setCameraPreset('mobo');
      else if (k === '3') engineRef.current?.setCameraPreset('cables');
      else if (k === '4') engineRef.current?.setCameraPreset('gpu');
      else if (k === '5') engineRef.current?.setCameraPreset('monitor');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shopOpen, ordersOpen, monitorOpen]);

  // Real-time Thermal, Power, Benchmark & Fault simulation loop (100ms tick)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const b = buildRef.current;
      const cur = telemetryRef.current;

      const cpu = getPartById(b.cpuId);
      const gpu = getPartById(b.gpuId);
      const ram = getPartById(b.ramId);
      const mobo = getPartById(b.moboId);
      const cooler = getPartById(b.coolerId);
      const ssd = getPartById(b.ssdId);
      const psu = getPartById(b.psuId);

      const active = cur.powerState === 'booting' || cur.powerState === 'os' || cur.powerState === 'bios';
      const ocRatio = cpu ? b.bios.cpuClockGhz / (cpu.baseClockGhz ?? 4.0) : 1;
      const voltFactor = cpu ? b.bios.cpuVoltage / (cpu.baseVoltage ?? 1.2) : 1;

      const loadFactor = cur.benchmarkRunning || cur.stressTestActive ? 1.0 : cur.powerState === 'bios' ? 0.25 : 0.18;
      const cpuDraw = cpu ? cpu.watts * (0.28 + loadFactor * 0.85) * ocRatio * voltFactor * voltFactor : 0;
      const gpuDraw = gpu ? gpu.watts * (0.14 + loadFactor * 0.92) : 0;
      const baseDraw = (mobo?.watts ?? 0) + (ram?.watts ?? 0) + (cooler?.watts ?? 0) + (ssd?.watts ?? 0);
      const totalDraw = active ? cpuDraw + gpuDraw + baseDraw : 0;
      const psuCap = psu?.watts ?? 0;

      // Update cooling & temperature physics
      const hasPaste = b.pasteCoverage >= 35;
      const hasFanSpin = Boolean(b.coolerId && b.cables.cpuFan);
      const curveMult = b.bios.fanCurve === 'turbo' ? 1.28 : b.bios.fanCurve === 'quiet' ? 0.78 : 1.0;
      const dustPenalty = 1 + (b.dustLevel / 100) * 0.38;

      let nextCpuTemp = cur.cpuTemp;
      let nextGpuTemp = cur.gpuTemp;
      let nextRpm = 0;

      if (active) {
        const coolingEff = hasFanSpin
          ? (cooler?.coolingPower ?? 0.5) * (hasPaste ? 0.65 + (b.pasteCoverage / 100) * 0.45 : 0.14) * curveMult / dustPenalty
          : 0.08;

        const targetCpuTemp = !hasFanSpin || !hasPaste || !b.coolerId
          ? 112
          : Math.min(108, 30 + (cpuDraw * 0.52) / Math.max(0.2, coolingEff));

        const cpuRiseRate = !hasFanSpin || !b.coolerId ? 1.85 : !hasPaste ? 1.35 : 0.22;
        nextCpuTemp = cur.cpuTemp + (targetCpuTemp - cur.cpuTemp) * Math.min(1, cpuRiseRate * 0.14);

        const targetGpuTemp = 28 + (gpuDraw * 0.14) * dustPenalty;
        nextGpuTemp = cur.gpuTemp + (targetGpuTemp - cur.gpuTemp) * 0.12;

        nextRpm = hasFanSpin
          ? Math.min(3100, Math.round((850 + Math.max(0, nextCpuTemp - 35) * 32) * curveMult))
          : 0;
      } else {
        nextCpuTemp = cur.cpuTemp + (27 - cur.cpuTemp) * 0.08;
        nextGpuTemp = cur.gpuTemp + (25 - cur.gpuTemp) * 0.08;
        nextRpm = 0;
      }

      // Sync continuous fan acoustics
      soundEngine.updateFan(active ? Math.max(500, nextRpm) : 0, active, nextCpuTemp);

      let nextState = cur.powerState;
      let nextBoot = cur.bootProgress;
      let nextBenchRun = cur.benchmarkRunning;
      let nextBenchProg = cur.benchmarkProgress;
      let nextBenchScore = cur.benchmarkScore;
      let nextBenchFps = cur.benchmarkFps;
      let nextPayout = cur.lastBenchmarkPayout;
      let faultTitle = cur.faultTitle;
      let faultDetail = cur.faultDetail;

      // Boot progress
      if (cur.powerState === 'booting') {
        nextBoot = Math.min(100, cur.bootProgress + 7.5);
        if (nextBoot >= 100) {
          nextState = 'os';
        }
      }

      // Thermal overheat -> BSOD & CPU burn
      if (active && nextCpuTemp >= 104) {
        soundEngine.playSpark();
        nextState = 'bsod';
        nextBenchRun = false;
        faultTitle = 'CRITICAL_THERMAL_OVERHEAT';
        faultDetail = !b.cables.cpuFan
          ? 'Кабель CPU_FAN не был подключен — кулер не крутился!'
          : !hasPaste
            ? 'Недостаточно термопасты на процессоре — перегрев до 105°C!'
            : 'Охлаждение не справилось с разгоном и напряжением CPU.';
        burnTimerRef.current += 1;
        if (burnTimerRef.current >= 1 && !b.damaged.cpu) {
          setBuild((prev) => ({ ...prev, damaged: { ...prev.damaged, cpu: true } }));
          pushToast('Процессор сгорел от перегрева с дымом и искрами!', 'error');
        }
      }

      // PSU overload -> sparks & explosion!
      const isRiskyOverload =
        active &&
        psuCap > 0 &&
        ((totalDraw > psuCap * 0.96) || (psu?.riskyUnderLoad && (gpu?.tier ?? 1) >= 2 && loadFactor >= 0.9));

      if (isRiskyOverload) {
        explodeCountdownRef.current += 0.1;
        if (Math.random() < 0.4) soundEngine.playSpark();
        if (explodeCountdownRef.current >= 2.2) {
          explodeCountdownRef.current = 0;
          soundEngine.playExplosion();
          engineRef.current?.triggerExplosionBurst();
          nextState = 'exploded';
          nextBenchRun = false;
          faultTitle = 'Взрыв блока питания!';
          faultDetail = `Слабый БП (${psuCap}W) не выдержал нагрузку ${Math.round(totalDraw)}W и сгорел с дымом.`;
          setBuild((prev) => ({ ...prev, damaged: { ...prev.damaged, psu: true } }));
          pushToast('БАБАХ! Блок питания взорвался от перегрузки!', 'error');
        }
      } else {
        explodeCountdownRef.current = Math.max(0, explodeCountdownRef.current - 0.15);
      }

      // Benchmark progression & payout
      if (nextBenchRun && nextState === 'os') {
        nextBenchProg = Math.min(100, cur.benchmarkProgress + 2.6);
        const hwScore =
          (cpu?.score ?? 0) * ocRatio +
          (gpu?.score ?? 0) +
          (ram?.score ?? 0) * (b.bios.xmpEnabled ? 1.18 : 1.0) +
          (mobo?.score ?? 0) +
          (ssd?.score ?? 0) +
          (cooler?.score ?? 0);
        nextBenchScore = Math.round(hwScore);
        nextBenchFps = Math.max(18, Math.round(hwScore / 34 + (Math.random() * 8 - 4)));

        if (nextBenchProg >= 100) {
          nextBenchRun = false;
          const payout = Math.max(55, Math.round(nextBenchScore / 18));
          nextPayout = payout;
          setMoney((m) => m + payout);
          setBestBenchmarkScore((best) => Math.max(best, nextBenchScore));
          soundEngine.playBuy();
          pushToast(`Бенчмарк завершен: ${nextBenchScore} очк. · +$${payout}`, 'success');
        }
      }

      setTelemetry({
        powerState: nextState,
        cpuTemp: nextCpuTemp,
        gpuTemp: nextGpuTemp,
        fanRpm: nextRpm,
        powerDrawW: totalDraw,
        psuCapacityW: psuCap,
        bootProgress: nextBoot,
        benchmarkRunning: nextBenchRun,
        benchmarkProgress: nextBenchProg,
        benchmarkScore: nextBenchScore,
        benchmarkFps: nextBenchFps,
        lastBenchmarkPayout: nextPayout,
        faultTitle,
        faultDetail,
        beepCode: cur.beepCode,
        stressTestActive: nextState === 'os' ? cur.stressTestActive : false,
      });
    }, 100);

    return () => window.clearInterval(timer);
  }, [pushToast]);

  // Buy & equip handlers
  const handleBuyPart = useCallback(
    (part: PartSpec) => {
      soundEngine.unlock();
      if (money < part.price) {
        pushToast('Недостаточно средств ($)', 'warn');
        return;
      }
      soundEngine.playBuy();
      setMoney((m) => m - part.price);
      setOwnedPartIds((prev) => Array.from(new Set([...prev, part.id])));
      pushToast(`Куплено: ${part.name}`, 'success');
    },
    [money, pushToast]
  );

  const handleEquipPart = useCallback(
    (part: PartSpec) => {
      soundEngine.unlock();
      // Fun realism: installing CPU carefully vs risk of bending pins if lever wasn't opened
      if (part.category === 'cpu') {
        if (!build.moboId) {
          pushToast('Сначала установите материнскую плату!', 'warn');
          return;
        }
        if (build.coolerId) {
          pushToast('Снимите кулер перед заменой процессора', 'warn');
          return;
        }
        if (!build.socketLeverOpen) {
          soundEngine.playDropError();
          setBuild((prev) => ({ ...prev, cpuPinsBent: true, socketLeverOpen: true, cpuId: part.id }));
          pushToast('Вы уронили CPU на закрытый сокет — погнулись ножки!', 'error');
          return;
        }
        soundEngine.playPartSnap();
        setBuild((prev) => ({
          ...prev,
          cpuId: part.id,
          damaged: { ...prev.damaged, cpu: false },
          bios: { ...prev.bios, cpuClockGhz: part.baseClockGhz ?? 4.0, cpuVoltage: part.baseVoltage ?? 1.2 },
        }));
        pushToast(`Установлен ${part.name}`, 'success');
        return;
      }

      if (part.category === 'gpu') {
        if (!build.moboId) {
          pushToast('Сначала установите материнскую плату!', 'warn');
          return;
        }
        if (!build.gpuBracketRemoved) {
          setBuild((prev) => ({ ...prev, gpuBracketRemoved: true, gpuId: part.id, gpuSeated: true }));
          soundEngine.playPartSnap();
          pushToast(`Заглушка снята и установлена ${part.name}`, 'success');
          return;
        }
        soundEngine.playPartSnap();
        setBuild((prev) => ({ ...prev, gpuId: part.id, gpuSeated: true }));
        pushToast(`Установлена ${part.name}`, 'success');
        return;
      }

      if (part.category === 'cooler') {
        if (!build.cpuId) {
          pushToast('Сначала установите процессор!', 'warn');
          return;
        }
        soundEngine.playScrewdriver();
        setBuild((prev) => ({ ...prev, coolerId: part.id }));
        if (build.pasteCoverage < 35) {
          pushToast('Осторожно: термопаста почти не нанесена! Риск перегрева.', 'warn');
        } else {
          pushToast(`Охлаждение ${part.name} установлено`, 'success');
        }
        return;
      }

      if (part.category === 'ram') {
        if (!build.moboId) {
          pushToast('Сначала установите материнскую плату!', 'warn');
          return;
        }
        soundEngine.playPartSnap();
        setBuild((prev) => ({
          ...prev,
          ramId: part.id,
          ramInstalledCount: part.ramCount ?? 2,
          ramLatchesOpen: false,
          ramUnseated: false,
        }));
        pushToast(`Память ${part.name} защелкнута`, 'success');
        return;
      }

      if (part.category === 'mobo') {
        soundEngine.playScrewdriver();
        setBuild((prev) => ({ ...prev, moboId: part.id, moboScrews: [false, false, false, false] }));
        pushToast(`${part.name} установлена — закрутите 4 винта!`, 'info');
        return;
      }

      if (part.category === 'psu') {
        soundEngine.playScrewdriver();
        setBuild((prev) => ({ ...prev, psuId: part.id, damaged: { ...prev.damaged, psu: false } }));
        if (telemetry.powerState === 'exploded') {
          setTelemetry((prev) => ({ ...prev, powerState: 'off', faultTitle: '', faultDetail: '' }));
        }
        pushToast(`Установлен БП ${part.name}`, 'success');
        return;
      }

      if (part.category === 'ssd') {
        soundEngine.playScrewdriver();
        setBuild((prev) => ({ ...prev, ssdId: part.id }));
        pushToast(`Накопитель ${part.name} установлен`, 'success');
        return;
      }

      if (part.category === 'case') {
        soundEngine.playPartSnap();
        setBuild((prev) => ({ ...prev, caseId: part.id }));
        pushToast(`Корпус заменен на ${part.name}`, 'success');
      }
    },
    [build, telemetry.powerState, pushToast]
  );

  const handleReplaceDamaged = useCallback(
    (kind: 'cpu' | 'psu') => {
      const cost = kind === 'cpu' ? 160 : 95;
      if (money < cost) {
        pushToast(`Нужно $${cost} на замену`, 'warn');
        return;
      }
      soundEngine.playBuy();
      setMoney((m) => m - cost);
      setBuild((prev) => ({
        ...prev,
        damaged: { ...prev.damaged, [kind]: false },
        psuId: kind === 'psu' && prev.psuId === 'psu_450_cheap' ? 'psu_750_gold' : prev.psuId,
      }));
      if (kind === 'psu') {
        setOwnedPartIds((prev) => Array.from(new Set([...prev, 'psu_750_gold'])));
        setTelemetry((prev) => ({ ...prev, powerState: 'off', faultTitle: '', faultDetail: '' }));
      } else {
        setTelemetry((prev) => ({ ...prev, powerState: 'off', cpuTemp: 30, faultTitle: '', faultDetail: '' }));
      }
      pushToast(kind === 'cpu' ? 'CPU заменен на новый' : 'Установлен исправный БП 750W', 'success');
    },
    [money, pushToast]
  );

  // Repair Orders logic
  const activeOrder = useMemo(
    () => REPAIR_ORDERS.find((o) => o.id === activeOrderId) ?? null,
    [activeOrderId]
  );

  const missingOrderRequirements = useMemo(() => {
    if (!activeOrder) return [];
    const list: string[] = [];
    for (const req of activeOrder.requiredFaults) {
      if (req === 'dust' && build.dustLevel > 15) list.push('продуть пыль (<15%)');
      if (req === 'paste' && build.pasteCoverage < 55) list.push('нанести термопасту (≥55%)');
      if (req === 'psu' && (build.damaged.psu || build.psuId === 'psu_450_cheap')) list.push('заменить БП на 750W+');
      if (req === 'pins' && build.cpuPinsBent) list.push('выпрямить ножки сокета');
      if (req === 'ram' && build.ramUnseated) list.push('дощелкнуть ОЗУ');
      if (req === 'cable_fan' && !build.cables.cpuFan) list.push('подключить CPU_FAN');
      if (req === 'cable_gpu' && !build.cables.gpuPower) list.push('подключить кабель GPU');
      if (req === 'cable_24' && !build.cables.atx24) list.push('подключить 24-pin ATX');
      if (req === 'cpu_burn' && build.damaged.cpu) list.push('заменить CPU');
    }
    if (!build.coolerId) list.push('установить кулер');
    if (telemetry.powerState !== 'os') list.push('загрузить ПК в FLUX OS');
    return list;
  }, [activeOrder, build, telemetry.powerState]);

  const handleAcceptOrder = (order: RepairOrder) => {
    soundEngine.playLatchClick();
    if (!activeOrderId) {
      setSavedPersonalBuild(cloneBuild(build));
    }
    setActiveOrderId(order.id);
    setBuild(cloneBuild(order.initialState));
    setTelemetry(makeInitialTelemetry());
    setWorkMode('repair');
    setOrdersOpen(false);
    engineRef.current?.setCameraPreset('overview');
    pushToast(`Принят заказ: ${order.title}`, 'info');
  };

  const handleDeliverOrder = () => {
    if (!activeOrder || missingOrderRequirements.length > 0) return;
    soundEngine.playBuy();
    setMoney((m) => m + activeOrder.reward);
    setCompletedOrders((prev) => Array.from(new Set([...prev, activeOrder.id])));
    if (savedPersonalBuild) setBuild(savedPersonalBuild);
    setSavedPersonalBuild(null);
    setActiveOrderId(null);
    setTelemetry(makeInitialTelemetry());
    setOrdersOpen(false);
    pushToast(`Заказ выполнен! Получено +$${activeOrder.reward}`, 'success');
  };

  const handleCancelOrder = () => {
    if (savedPersonalBuild) setBuild(savedPersonalBuild);
    setSavedPersonalBuild(null);
    setActiveOrderId(null);
    setTelemetry(makeInitialTelemetry());
    setOrdersOpen(false);
    pushToast('Вы вернулись к своей сборке', 'info');
  };

  const handleStartEmptyBuild = () => {
    soundEngine.playLatchClick();
    setActiveOrderId(null);
    setBuild(createEmptyBuild());
    setTelemetry(makeInitialTelemetry());
    setWorkMode('build');
    engineRef.current?.setCameraPreset('overview');
    pushToast('Корпус очищен — начните пошаговую сборку с нуля!', 'info');
  };

  const handleUpdateBios = (patch: Partial<BiosSettings>) => {
    setBuild((prev) => ({ ...prev, bios: { ...prev.bios, ...patch } }));
  };

  // Next guided build step text
  const buildGuideText = useMemo(() => {
    if (activeOrder) {
      return missingOrderRequirements.length === 0
        ? 'Все исправлено — откройте «Заказы» и сдайте ПК!'
        : `Заказ: ${missingOrderRequirements[0]}`;
    }
    if (!build.sidePanelOpen) return '1. Снимите боковое стекло корпуса (P или клик по стеклу)';
    if (!build.moboId) return '1. Установите материнскую плату со склада ниже';
    if (build.moboScrews.some((s) => !s)) return '1. Закрутите все 4 угловых винта платы в 3D-корпусе';
    if (build.cpuPinsBent) return 'Погнуты ножки сокета! Перейдите в «Ремонт» и выпрямите их';
    if (!build.cpuId) return '2. Откройте рычаг сокета и установите процессор (CPU)';
    if (build.pasteCoverage < 45) return '3. Перейдите в «Термопаста» и нанесите каплю на CPU мышкой';
    if (!build.coolerId) return '4. Установите кулер или водянку AIO';
    if (!build.ramId || build.ramInstalledCount < 2 || build.ramUnseated) return '5. Вставьте и защелкните планки ОЗУ';
    if (!build.gpuId || !build.gpuSeated) return '6. Снимите заглушку и установите видеокарту GPU';
    if (!build.psuId || !build.ssdId) return '7. Установите блок питания (PSU) и SSD M.2';
    const unplugged = (Object.keys(CABLE_LABELS) as Array<keyof BuildState['cables']>).filter((k) => !build.cables[k]);
    if (unplugged.length > 0) return `Подключите кабели во вкладке «Кабели»: ${unplugged.length} шт.`;
    return 'Сборка готова! Нажмите «Запустить ПК» или откройте 3D-монитор.';
  }, [activeOrder, missingOrderRequirements, build]);

  // Parts owned for quick tray strip inside Build mode
  const quickTrayParts = useMemo(() => {
    const order: Array<{ cat: Parameters<typeof getPartsByCategory>[0]; currentId: string | null }> = [
      { cat: 'mobo', currentId: build.moboId },
      { cat: 'cpu', currentId: build.cpuId },
      { cat: 'cooler', currentId: build.coolerId },
      { cat: 'ram', currentId: build.ramId },
      { cat: 'gpu', currentId: build.gpuId },
      { cat: 'psu', currentId: build.psuId },
      { cat: 'ssd', currentId: build.ssdId },
    ];
    return order.map((row) => ({
      cat: row.cat,
      currentId: row.currentId,
      options: getPartsByCategory(row.cat).filter((p) => ownedPartIds.includes(p.id)),
    }));
  }, [build, ownedPartIds]);

  const isRunning =
    telemetry.powerState === 'os' || telemetry.powerState === 'bios' || telemetry.powerState === 'booting';

  const tempColor = (t: number) =>
    t >= 90 ? 'text-red-400' : t >= 75 ? 'text-amber-300' : 'text-cyan-300';

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#090d14]">
      {/* Dedicated isolated WebGL canvas mount */}
      <div ref={mountRef} className="fixed inset-0 z-0" />

      {/* Top Minimal HUD Bar (no backdrop-blur over WebGL, solid translucent rgba) */}
      <header
        className="fixed top-0 left-0 right-0 z-20 flex items-center justify-between gap-4 px-5 py-3 border-b border-slate-800/80"
        style={{ backgroundColor: 'rgba(9, 14, 23, 0.86)' }}
      >
        {/* Zone 1: Brand wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <h1 className="font-display text-lg font-bold tracking-wide text-white whitespace-nowrap">
            PC Master Lab 3D
          </h1>
          <span className="hidden sm:inline text-xs text-slate-500">·</span>
          <span className="hidden sm:inline text-xs font-mono text-cyan-400 whitespace-nowrap">FLUX</span>
        </div>

        {/* Zone 2: Essential telemetry (clean unboxed text) */}
        <div className="flex items-center gap-4 text-xs font-mono tabular-nums whitespace-nowrap overflow-hidden">
          <span className="text-emerald-400 font-semibold">${money.toLocaleString('ru-RU')}</span>
          <span className="text-slate-600" aria-hidden="true">|</span>
          <span className={tempColor(telemetry.cpuTemp)}>
            CPU {Math.round(telemetry.cpuTemp)}°C
          </span>
          <span className="hidden md:inline text-slate-600" aria-hidden="true">·</span>
          <span className={`hidden md:inline ${tempColor(telemetry.gpuTemp)}`}>
            GPU {Math.round(telemetry.gpuTemp)}°C
          </span>
          <span className="hidden lg:inline text-slate-600" aria-hidden="true">·</span>
          <span className="hidden lg:inline text-slate-300">
            {Math.round(telemetry.powerDrawW)}W / {telemetry.psuCapacityW}W
          </span>
        </div>

        {/* Zone 3: Quick actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setOrdersOpen(true)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeOrderId
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{activeOrderId ? 'Заказ в работе' : 'Заказы'}</span>
          </button>
          <button
            onClick={() => setShopOpen(true)}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Магазин
          </button>
          <button
            onClick={() => setMuted((m) => !m)}
            className="p-1.5 rounded-lg bg-slate-800/80 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
            title={muted ? 'Включить звук' : 'Выключить звук'}
            aria-label="Переключить звук"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Subtle Toast Stack */}
      <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-2 rounded-lg border text-xs font-medium shadow-lg whitespace-nowrap ${
              t.tone === 'error'
                ? 'bg-red-950/95 border-red-500/60 text-red-100'
                : t.tone === 'warn'
                  ? 'bg-amber-950/95 border-amber-500/60 text-amber-100'
                  : t.tone === 'success'
                    ? 'bg-emerald-950/95 border-emerald-500/60 text-emerald-100'
                    : 'bg-slate-900/95 border-slate-700 text-slate-100'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>

      {/* 3D Cursor Hover Tooltip */}
      {hoverInfo && !shopOpen && !ordersOpen && !monitorOpen && (
        <div
          className="fixed z-20 pointer-events-none px-3 py-1.5 rounded-lg border border-slate-700 shadow-xl max-w-xs"
          style={{
            left: Math.min(window.innerWidth - 260, hoverInfo.x + 16),
            top: Math.max(60, hoverInfo.y - 12),
            backgroundColor: 'rgba(11, 16, 26, 0.94)',
          }}
        >
          <div className="text-xs font-semibold text-white">{hoverInfo.info.label}</div>
          {hoverInfo.info.hint && (
            <div className="text-[11px] text-slate-400 mt-0.5">{hoverInfo.info.hint}</div>
          )}
        </div>
      )}

      {/* Collapsible Unified Bottom Control Dock */}
      <div
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center transition-transform duration-200 ease-out"
        style={{
          width: 'min(960px, 95vw)',
          transform: dockOpen ? 'translate(-50%, 0)' : 'translate(-50%, calc(100% - 34px))',
        }}
      >
        {/* Collapse Toggle Tab */}
        <button
          onClick={() => setDockOpen((v) => !v)}
          className="px-4 py-1 text-[11px] font-medium text-slate-300 hover:text-white rounded-t-lg border border-b-0 border-slate-700/80 flex items-center gap-1.5 cursor-pointer"
          style={{ backgroundColor: 'rgba(11, 16, 27, 0.92)' }}
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          {dockOpen ? 'Скрыть панель (H)' : 'Панель управления (H)'}
        </button>

        {/* Main Dock Body */}
        <div
          className="w-full rounded-xl border border-slate-700/80 shadow-2xl overflow-hidden"
          style={{ backgroundColor: 'rgba(11, 16, 27, 0.94)' }}
        >
          {/* Row 1: Modes + Power & Monitor Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-800/90">
            <div className="flex items-center gap-1">
              {[
                { id: 'build', label: 'Сборка', icon: Layers, cam: 'overview' as CameraPreset },
                { id: 'paste', label: 'Термопаста', icon: Droplet, cam: 'mobo' as CameraPreset },
                { id: 'cables', label: 'Кабели', icon: Cable, cam: 'cables' as CameraPreset },
                { id: 'repair', label: 'Ремонт', icon: Wrench, cam: 'overview' as CameraPreset },
              ].map(({ id, label, icon: Icon, cam }) => (
                <button
                  key={id}
                  onClick={() => {
                    soundEngine.unlock();
                    setWorkMode(id as WorkMode);
                    engineRef.current?.setCameraPreset(cam);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                    workMode === id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/50'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {/* Camera presets */}
              <div className="hidden md:flex items-center gap-1 mr-1 text-[11px]">
                <Camera className="w-3.5 h-3.5 text-slate-500 mr-0.5" />
                {[
                  { id: 'overview', label: 'Общий' },
                  { id: 'mobo', label: 'Плата' },
                  { id: 'gpu', label: 'GPU/БП' },
                ].map((c) => (
                  <button
                    key={c.id}
                    onClick={() => engineRef.current?.setCameraPreset(c.id as CameraPreset)}
                    className="px-2 py-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <button
                onClick={() => {
                  soundEngine.playLatchClick();
                  setMonitorOpen(true);
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <Monitor className="w-3.5 h-3.5 text-cyan-400" /> Монитор
              </button>

              <button
                onClick={handleTogglePower}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  isRunning || telemetry.powerState === 'bsod'
                    ? 'bg-red-500/85 hover:bg-red-500 text-white'
                    : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                {isRunning || telemetry.powerState === 'bsod' ? 'Выключить' : 'Запустить ПК'}
              </button>
            </div>
          </div>

          {/* Row 2: Active mode contextual workspace */}
          <div className="px-3.5 py-2.5 flex flex-col gap-2">
            {/* Step guidance line */}
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-300 truncate">{buildGuideText}</span>
              <button
                onClick={() => {
                  soundEngine.playLatchClick();
                  setBuild((prev) => ({ ...prev, sidePanelOpen: !prev.sidePanelOpen }));
                }}
                className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200 whitespace-nowrap cursor-pointer shrink-0"
              >
                {build.sidePanelOpen ? 'Закрыть стекло (P)' : 'Снять стекло (P)'}
              </button>
            </div>

            {workMode === 'build' && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1 lab-scroll">
                {quickTrayParts.map(({ cat, currentId, options }) => {
                  const labelMap: Record<string, string> = {
                    mobo: 'Плата',
                    cpu: 'CPU',
                    cooler: 'Кулер',
                    ram: 'ОЗУ',
                    gpu: 'GPU',
                    psu: 'БП',
                    ssd: 'SSD',
                  };
                  const activePart = getPartById(currentId);
                  const nextOption =
                    options.find((o) => o.id !== currentId) ?? options[0];

                  return (
                    <div
                      key={cat}
                      className="flex flex-col gap-1 p-2 rounded-lg bg-slate-900/90 border border-slate-800 shrink-0 min-w-[116px]"
                    >
                      <div className="flex items-center justify-between text-[10px] text-slate-400">
                        <span>{labelMap[cat]}</span>
                        {activePart && <Check className="w-3 h-3 text-emerald-400" />}
                      </div>
                      <button
                        onClick={() => {
                          if (!activePart && options[0]) {
                            handleEquipPart(options[0]);
                          } else if (nextOption && nextOption.id !== currentId) {
                            handleEquipPart(nextOption);
                          } else {
                            setShopOpen(true);
                          }
                        }}
                        className="text-left text-[11px] font-medium text-slate-100 hover:text-cyan-300 truncate cursor-pointer"
                        title="Нажмите, чтобы установить или сменить деталь"
                      >
                        {activePart ? activePart.name : '+ Установить'}
                      </button>
                    </div>
                  );
                })}
                <button
                  onClick={handleStartEmptyBuild}
                  className="px-2.5 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-[11px] shrink-0 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  title="Разобрать ПК и начать сборку с нуля"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> С нуля
                </button>
              </div>
            )}

            {workMode === 'paste' && (
              <div className="flex flex-wrap items-center justify-between gap-3 py-1">
                <div className="flex items-center gap-4 text-xs">
                  <span className="font-mono tabular-nums text-cyan-300">
                    Покрытие: <strong>{Math.round(build.pasteCoverage)}%</strong>
                  </span>
                  <span className="text-slate-400">
                    {build.coolerId
                      ? 'Сначала снимите кулер, чтобы увидеть крышку процессора.'
                      : !build.cpuId
                        ? 'Сначала установите процессор в сокет.'
                        : 'Зажмите ЛКМ и нарисуйте каплю термопасты прямо на крышке CPU в 3D.'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {build.coolerId && (
                    <button
                      onClick={() => {
                        soundEngine.playScrewdriver();
                        setBuild((prev) => ({ ...prev, coolerId: null }));
                      }}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-500/20 text-amber-200 border border-amber-400/40 cursor-pointer"
                    >
                      Снять кулер
                    </button>
                  )}
                  <button
                    onClick={() => {
                      soundEngine.playPasteSquish();
                      setBuild((prev) => ({ ...prev, pastePoints: [], pasteCoverage: 0 }));
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  >
                    Стереть
                  </button>
                  <button
                    disabled={!build.cpuId || Boolean(build.coolerId)}
                    onClick={() => {
                      soundEngine.playPasteSquish();
                      const pts = [
                        { x: 0, y: 0, r: 0.42 },
                        { x: -0.25, y: 0.25, r: 0.28 },
                        { x: 0.25, y: -0.25, r: 0.28 },
                      ];
                      setBuild((prev) => ({ ...prev, pastePoints: pts, pasteCoverage: 86 }));
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-500/20 hover:bg-cyan-500/35 text-cyan-200 border border-cyan-400/40 disabled:opacity-40 cursor-pointer"
                  >
                    Авто-капля
                  </button>
                </div>
              </div>
            )}

            {workMode === 'cables' && (
              <div className="flex flex-wrap items-center gap-2 py-0.5">
                {(Object.keys(CABLE_LABELS) as Array<keyof BuildState['cables']>).map((key) => {
                  const plugged = build.cables[key];
                  return (
                    <button
                      key={key}
                      onClick={() => {
                        soundEngine.playCablePlug();
                        setBuild((prev) => ({
                          ...prev,
                          cables: { ...prev.cables, [key]: !prev.cables[key] },
                        }));
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border flex items-center gap-1.5 cursor-pointer transition-colors ${
                        plugged
                          ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-500/45 text-amber-200 hover:bg-amber-500/25'
                      }`}
                      title={CABLE_LABELS[key].desc}
                    >
                      {plugged ? <Check className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                      {CABLE_LABELS[key].title}
                    </button>
                  );
                })}
              </div>
            )}

            {workMode === 'repair' && (
              <div className="flex flex-wrap items-center gap-2 py-0.5">
                <button
                  disabled={build.dustLevel <= 0}
                  onClick={() => {
                    soundEngine.playAirDust();
                    engineRef.current?.triggerAirBurst();
                    setBuild((prev) => ({ ...prev, dustLevel: Math.max(0, prev.dustLevel - 35) }));
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer flex items-center gap-1.5"
                >
                  <Wind className="w-3.5 h-3.5 text-cyan-400" />
                  Продуть пыль ({Math.round(build.dustLevel)}%)
                </button>
                <button
                  disabled={!build.cpuPinsBent}
                  onClick={() => {
                    soundEngine.playLatchClick();
                    setBuild((prev) => ({ ...prev, cpuPinsBent: false }));
                    pushToast('Ножки сокета выпрямлены!', 'success');
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 ${
                    build.cpuPinsBent
                      ? 'bg-red-500/25 border border-red-400/50 text-red-100 cursor-pointer'
                      : 'bg-slate-800/50 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Выпрямить ножки сокета
                </button>
                <button
                  disabled={!build.ramUnseated}
                  onClick={() => {
                    soundEngine.playPartSnap();
                    setBuild((prev) => ({ ...prev, ramUnseated: false, ramLatchesOpen: false }));
                    pushToast('Планки ОЗУ защелкнуты до конца!', 'success');
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
                    build.ramUnseated
                      ? 'bg-amber-500/25 border border-amber-400/50 text-amber-100 cursor-pointer'
                      : 'bg-slate-800/50 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  Дощелкнуть ОЗУ
                </button>
                {build.damaged.cpu && (
                  <button
                    onClick={() => handleReplaceDamaged('cpu')}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-500/25 hover:bg-red-500/40 text-red-100 border border-red-400/40 cursor-pointer"
                  >
                    Заменить CPU ($160)
                  </button>
                )}
                {build.damaged.psu && (
                  <button
                    onClick={() => handleReplaceDamaged('psu')}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-500/25 hover:bg-red-500/40 text-red-100 border border-red-400/40 cursor-pointer"
                  >
                    Заменить БП ($95)
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modals */}
      <ShopModal
        open={shopOpen}
        onClose={() => setShopOpen(false)}
        money={money}
        ownedPartIds={ownedPartIds}
        build={build}
        onBuyPart={handleBuyPart}
        onEquipPart={handleEquipPart}
        onReplaceDamaged={handleReplaceDamaged}
      />

      <OrdersModal
        open={ordersOpen}
        onClose={() => setOrdersOpen(false)}
        orders={REPAIR_ORDERS}
        activeOrderId={activeOrderId}
        completedOrderIds={completedOrders}
        canDeliverActive={missingOrderRequirements.length === 0}
        missingRequirements={missingOrderRequirements}
        onAcceptOrder={handleAcceptOrder}
        onDeliverOrder={handleDeliverOrder}
        onCancelOrder={handleCancelOrder}
      />

      <MonitorModal
        open={monitorOpen}
        onClose={() => setMonitorOpen(false)}
        app={monitorApp}
        onChangeApp={(next) => {
          setMonitorApp(next);
          if (next === 'bios' && telemetry.powerState === 'os') {
            setTelemetry((prev) => ({ ...prev, powerState: 'bios' }));
          } else if (next !== 'bios' && telemetry.powerState === 'bios') {
            setTelemetry((prev) => ({ ...prev, powerState: 'os' }));
          }
        }}
        build={build}
        telemetry={telemetry}
        bestBenchmarkScore={bestBenchmarkScore}
        onUpdateBios={handleUpdateBios}
        onStartBenchmark={() => {
          if (telemetry.powerState !== 'os') {
            pushToast('Сначала загрузите ПК в FLUX OS', 'warn');
            return;
          }
          soundEngine.playPowerUp();
          setTelemetry((prev) => ({
            ...prev,
            benchmarkRunning: true,
            benchmarkProgress: 0,
            stressTestActive: true,
          }));
        }}
        onToggleStressTest={() => {
          setTelemetry((prev) => ({ ...prev, stressTestActive: !prev.stressTestActive }));
        }}
        onOpenShop={() => {
          setMonitorOpen(false);
          setShopOpen(true);
        }}
        onTogglePower={handleTogglePower}
      />
    </div>
  );
}
