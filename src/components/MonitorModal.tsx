import React, { useEffect, useRef } from 'react';
import {
  X,
  Cpu,
  Gauge,
  Activity,
  ShoppingBag,
  Power,
  Flame,
  AlertTriangle,
  CheckCircle2,
  Play,
  Square,
} from 'lucide-react';
import {
  BiosSettings,
  BuildState,
  CABLE_LABELS,
  FanCurve,
  MonitorApp,
  TelemetryState,
} from '../game/types';
import { getPartById } from '../game/catalog';

interface MonitorModalProps {
  open: boolean;
  onClose: () => void;
  app: MonitorApp;
  onChangeApp: (app: MonitorApp) => void;
  build: BuildState;
  telemetry: TelemetryState;
  bestBenchmarkScore: number;
  onUpdateBios: (patch: Partial<BiosSettings>) => void;
  onStartBenchmark: () => void;
  onToggleStressTest: () => void;
  onOpenShop: () => void;
  onTogglePower: () => void;
}

export const MonitorModal: React.FC<MonitorModalProps> = ({
  open,
  onClose,
  app,
  onChangeApp,
  build,
  telemetry,
  bestBenchmarkScore,
  onUpdateBios,
  onStartBenchmark,
  onToggleStressTest,
  onOpenShop,
  onTogglePower,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Live animated wireframe 3D torus/cube visualizer inside Benchmark tab
  useEffect(() => {
    if (!open || app !== 'benchmark') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let angle = 0;
    const verts = [
      [-1, -1, -1],
      [1, -1, -1],
      [1, 1, -1],
      [-1, 1, -1],
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
    ];
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];

    const render = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, w, h);

      // Subtle horizon grid
      ctx.strokeStyle = 'rgba(6, 214, 240, 0.1)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 36) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 36) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const speed = telemetry.benchmarkRunning ? 0.042 : 0.008;
      angle += speed;

      const drawCube = (scale: number, rotOff: number, color: string, lw: number) => {
        const a = angle + rotOff;
        const b = angle * 0.72 + rotOff * 0.6;
        const proj = verts.map(([x, y, z]) => {
          const x1 = x * Math.cos(a) - z * Math.sin(a);
          const z1 = x * Math.sin(a) + z * Math.cos(a);
          const y2 = y * Math.cos(b) - z1 * Math.sin(b);
          const z2 = y * Math.sin(b) + z1 * Math.cos(b) + 3.8;
          const f = (scale * Math.min(w, h)) / z2;
          return [w / 2 + x1 * f, h / 2 + y2 * f];
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (const [i, j] of edges) {
          ctx.moveTo(proj[i][0], proj[i][1]);
          ctx.lineTo(proj[j][0], proj[j][1]);
        }
        ctx.stroke();
      };

      drawCube(0.82, 0, telemetry.cpuTemp > 90 ? '#ef4444' : '#06d6f0', 2.4);
      drawCube(0.52, 0.8, '#a855f7', 1.8);
      drawCube(0.28, -1.1, '#f59e0b', 1.4);

      if (telemetry.benchmarkRunning) {
        ctx.fillStyle = '#eef3fb';
        ctx.font = '600 18px "JetBrains Mono", monospace';
        ctx.fillText(`FPS ${Math.round(telemetry.benchmarkFps)}`, 20, 32);
        ctx.fillStyle = '#38bdf8';
        ctx.fillText(`${Math.round(telemetry.benchmarkProgress)}%`, w - 70, 32);
      }

      raf = requestAnimationFrame(render);
    };
    render();
    return () => cancelAnimationFrame(raf);
  }, [open, app, telemetry.benchmarkRunning, telemetry.benchmarkFps, telemetry.benchmarkProgress, telemetry.cpuTemp]);

  if (!open) return null;

  const cpu = getPartById(build.cpuId);
  const gpu = getPartById(build.gpuId);
  const ram = getPartById(build.ramId);
  const psu = getPartById(build.psuId);
  const cooler = getPartById(build.coolerId);
  const isPowered =
    telemetry.powerState === 'os' || telemetry.powerState === 'bios' || telemetry.powerState === 'booting';
  const isBsod = telemetry.powerState === 'bsod';
  const isDead =
    telemetry.powerState === 'off' ||
    telemetry.powerState === 'no_power' ||
    telemetry.powerState === 'exploded' ||
    telemetry.powerState === 'beep_error';

  const maxClock = cpu?.maxClockGhz ?? 5.0;
  const baseClock = cpu?.baseClockGhz ?? 3.6;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(5, 8, 15, 0.82)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl h-[80vh] flex flex-col rounded-xl border-2 border-slate-700 bg-[#090e18] text-slate-100 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Monitor bezel top bar */}
        <div className="flex items-center justify-between px-5 py-3 bg-[#0f1624] border-b border-slate-800">
          <div className="flex items-center gap-3">
            <span className="font-display font-semibold tracking-wide text-cyan-300">FLUX OS</span>
            <span className="text-xs text-slate-500">·</span>
            <span className="text-xs font-mono tabular-nums text-slate-300">
              CPU {Math.round(telemetry.cpuTemp)}°C
            </span>
            <span className="text-xs text-slate-500">·</span>
            <span className="text-xs font-mono tabular-nums text-slate-300">
              GPU {Math.round(telemetry.gpuTemp)}°C
            </span>
            <span className="text-xs text-slate-500">·</span>
            <span className="text-xs font-mono tabular-nums text-slate-300">
              {Math.round(telemetry.powerDrawW)}W / {telemetry.psuCapacityW}W
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onTogglePower}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Power className="w-3.5 h-3.5" />
              {isPowered || isBsod ? 'Выключить' : 'Запустить'}
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label="Закрыть монитор"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* OS Body */}
        {isBsod ? (
          <div className="flex-1 flex flex-col justify-center px-12 bg-[#0056b3] text-white">
            <div className="text-7xl font-light mb-6">:(</div>
            <h2 className="text-2xl font-semibold">Критическая ошибка: перегрев процессора</h2>
            <p className="mt-3 text-blue-100 max-w-xl">
              {telemetry.faultDetail || 'Температура CPU превысила 105°C. Проверьте нанесение термопасты и подключение кабеля CPU_FAN.'}
            </p>
            <div className="mt-6 font-mono text-xs text-blue-200 space-y-1">
              <div>STOP CODE: CRITICAL_THERMAL_OVERHEAT (0x00000101)</div>
              <div>
                CPU TEMP: {Math.round(telemetry.cpuTemp)}°C · COOLER FAN: {Math.round(telemetry.fanRpm)} RPM
              </div>
            </div>
            <div className="mt-8">
              <button
                onClick={() => {
                  onTogglePower();
                  onClose();
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-white text-blue-900 hover:bg-blue-50 cursor-pointer"
              >
                Обесточить и устранить проблему
              </button>
            </div>
          </div>
        ) : isDead ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#06090f]">
            <AlertTriangle
              className={`w-12 h-12 mb-4 ${
                telemetry.powerState === 'exploded' ? 'text-red-500' : telemetry.powerState === 'beep_error' ? 'text-amber-400' : 'text-slate-600'
              }`}
            />
            <h2 className="text-xl font-semibold text-white">
              {telemetry.powerState === 'exploded'
                ? 'Блок питания взорвался'
                : telemetry.powerState === 'beep_error'
                  ? `Нет сигнала · ${telemetry.beepCode}`
                  : telemetry.powerState === 'no_power'
                    ? 'Питание не поступает'
                    : 'ПК выключен'}
            </h2>
            <p className="mt-2 text-sm text-slate-400 max-w-md">
              {telemetry.faultDetail || 'Завершите сборку, проверьте кабели и нажмите кнопку питания.'}
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                onClick={onTogglePower}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 cursor-pointer"
              >
                Попробовать включить
              </button>
              <button
                onClick={() => onChangeApp('diagnostics')}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              >
                Диагностика
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* App Navigation */}
            <div className="flex items-center gap-1.5 px-5 py-2.5 bg-[#0b111d] border-b border-slate-800">
              {[
                { id: 'desktop', label: 'Обзор', icon: Activity },
                { id: 'bios', label: 'BIOS / Разгон', icon: Cpu },
                { id: 'benchmark', label: '3D Бенчмарк', icon: Gauge },
                { id: 'diagnostics', label: 'Диагностика', icon: AlertTriangle },
              ].map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => onChangeApp(id as MonitorApp)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                    app === id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800 border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
              <div className="flex-1" />
              <button
                onClick={onOpenShop}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5" /> Магазин
              </button>
            </div>

            {/* App Content */}
            <div className="flex-1 p-6 overflow-y-auto lab-scroll">
              {app === 'desktop' && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-xl font-semibold text-white">Рабочая станция FLUX</h3>
                    <p className="mt-1 text-sm text-slate-400">
                      Система загружена. Можно разогнать CPU в BIOS или запустить 3D-бенчмарк для заработка.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="p-4 rounded-xl bg-[#111827] border border-slate-800">
                      <div className="text-xs text-slate-400">Процессор</div>
                      <div className="mt-1 text-sm font-semibold text-white truncate">{cpu?.name ?? '—'}</div>
                      <div className="mt-2 font-mono text-xs text-cyan-300 tabular-nums">
                        {build.bios.cpuClockGhz.toFixed(2)} ГГц · {Math.round(telemetry.cpuTemp)}°C
                      </div>
                    </div>
                    <div className="p-4 rounded-xl bg-[#111827] border border-slate-800">
                      <div className="text-xs text-slate-400">Видеокарта</div>
                      <div className="mt-1 text-sm font-semibold text-white truncate">{gpu?.name ?? '—'}</div>
                      <div className="mt-2 font-mono text-xs text-purple-300 tabular-nums">
                        {Math.round(telemetry.gpuTemp)}°C · {gpu?.watts ?? 0}W
                      </div>
                    </div>
                    <div className="p-4 rounded-xl bg-[#111827] border border-slate-800">
                      <div className="text-xs text-slate-400">Питание</div>
                      <div className="mt-1 text-sm font-semibold text-white truncate">{psu?.name ?? '—'}</div>
                      <div
                        className={`mt-2 font-mono text-xs tabular-nums ${
                          telemetry.powerDrawW > telemetry.psuCapacityW * 0.9 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {Math.round(telemetry.powerDrawW)}W / {telemetry.psuCapacityW}W
                      </div>
                    </div>
                    <div className="p-4 rounded-xl bg-[#111827] border border-slate-800">
                      <div className="text-xs text-slate-400">Рекорд теста</div>
                      <div className="mt-1 text-sm font-semibold text-white tabular-nums">
                        {bestBenchmarkScore.toLocaleString('ru-RU')} очк.
                      </div>
                      <div className="mt-2 font-mono text-xs text-amber-300 tabular-nums">
                        Кулер {Math.round(telemetry.fanRpm)} RPM
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <button
                      onClick={() => onChangeApp('benchmark')}
                      className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 cursor-pointer flex items-center gap-2"
                    >
                      <Gauge className="w-4 h-4" /> Запустить бенчмарк ($)
                    </button>
                    <button
                      onClick={onToggleStressTest}
                      className={`px-4 py-2.5 text-sm font-medium rounded-lg border cursor-pointer flex items-center gap-2 ${
                        telemetry.stressTestActive
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                      }`}
                    >
                      <Flame className="w-4 h-4" />
                      {telemetry.stressTestActive ? 'Остановить стресс-тест' : 'Стресс-тест питания'}
                    </button>
                  </div>
                </div>
              )}

              {app === 'bios' && (
                <div className="space-y-6 max-w-2xl">
                  <div>
                    <h3 className="text-lg font-semibold text-white">UEFI BIOS · Разгон и охлаждение</h3>
                    <p className="mt-1 text-xs text-slate-400">
                      Повышение частоты и напряжения увеличивает результат в бенчмарке, но сильно повышает нагрев и потребление.
                    </p>
                  </div>

                  <div className="space-y-5 p-5 rounded-xl bg-[#111827] border border-slate-800">
                    <div>
                      <div className="flex justify-between text-xs mb-2">
                        <span className="text-slate-300">Множитель / частота CPU</span>
                        <span className="font-mono text-cyan-300 tabular-nums">
                          {build.bios.cpuClockGhz.toFixed(2)} ГГц
                        </span>
                      </div>
                      <input
                        type="range"
                        min={Math.max(3.2, baseClock - 0.6)}
                        max={maxClock}
                        step={0.1}
                        value={build.bios.cpuClockGhz}
                        onChange={(e) => onUpdateBios({ cpuClockGhz: parseFloat(e.target.value) })}
                        className="w-full lab-slider"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-2">
                        <span className="text-slate-300">Напряжение ядра (Vcore)</span>
                        <span
                          className={`font-mono tabular-nums ${
                            build.bios.cpuVoltage > 1.42 ? 'text-red-400' : 'text-amber-300'
                          }`}
                        >
                          {build.bios.cpuVoltage.toFixed(2)} V
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1.05}
                        max={1.55}
                        step={0.02}
                        value={build.bios.cpuVoltage}
                        onChange={(e) => onUpdateBios({ cpuVoltage: parseFloat(e.target.value) })}
                        className="w-full lab-slider"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                      <div>
                        <div className="text-xs font-medium text-slate-200">Профиль памяти XMP DDR5</div>
                        <div className="text-[11px] text-slate-500">
                          {ram ? `${ram.name} · прирост FPS и очков бенчмарка` : 'ОЗУ не установлена'}
                        </div>
                      </div>
                      <button
                        onClick={() => onUpdateBios({ xmpEnabled: !build.bios.xmpEnabled })}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                          build.bios.xmpEnabled
                            ? 'bg-cyan-500 text-slate-950'
                            : 'bg-slate-800 text-slate-300 border border-slate-600'
                        }`}
                      >
                        {build.bios.xmpEnabled ? 'Включено' : 'Выключено'}
                      </button>
                    </div>

                    <div className="pt-2 border-t border-slate-800">
                      <div className="text-xs font-medium text-slate-200 mb-2">Профиль вентиляторов</div>
                      <div className="flex gap-2">
                        {(['quiet', 'balanced', 'turbo'] as FanCurve[]).map((mode) => (
                          <button
                            key={mode}
                            onClick={() => onUpdateBios({ fanCurve: mode })}
                            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                              build.bios.fanCurve === mode
                                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/50'
                                : 'bg-slate-800 text-slate-400 hover:text-white border border-transparent'
                            }`}
                          >
                            {mode === 'quiet' ? 'Тихий' : mode === 'balanced' ? 'Баланс' : 'Турбо'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>
                      Охлаждение: <strong className="text-slate-200">{cooler?.name ?? 'Отсутствует'}</strong>
                    </span>
                    <span className="font-mono tabular-nums">
                      Паста: {Math.round(build.pasteCoverage)}%
                    </span>
                  </div>
                </div>
              )}

              {app === 'benchmark' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-semibold text-white">FLUX 3D Benchmark</h3>
                      <p className="text-xs text-slate-400">
                        Нагружает CPU, GPU и блок питания. После завершения начисляет награду в долларах.
                      </p>
                    </div>
                    <button
                      disabled={telemetry.benchmarkRunning}
                      onClick={onStartBenchmark}
                      className={`px-5 py-2 text-xs font-semibold rounded-lg flex items-center gap-2 ${
                        telemetry.benchmarkRunning
                          ? 'bg-slate-800 text-slate-400 cursor-not-allowed'
                          : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 cursor-pointer'
                      }`}
                    >
                      {telemetry.benchmarkRunning ? (
                        <>
                          <Square className="w-3.5 h-3.5" /> Тест идет... {Math.round(telemetry.benchmarkProgress)}%
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" /> Запустить тест
                        </>
                      )}
                    </button>
                  </div>

                  <canvas
                    ref={canvasRef}
                    width={760}
                    height={270}
                    className="w-full h-56 md:h-64 rounded-xl border border-slate-800 bg-[#070b14]"
                  />

                  <div className="grid grid-cols-3 gap-4 text-center">
                    <div className="p-3 rounded-lg bg-[#111827] border border-slate-800">
                      <div className="text-xs text-slate-400">Последний счет</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-cyan-300 tabular-nums">
                        {telemetry.benchmarkScore.toLocaleString('ru-RU')}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111827] border border-slate-800">
                      <div className="text-xs text-slate-400">Средний FPS</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-purple-300 tabular-nums">
                        {Math.round(telemetry.benchmarkFps)}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111827] border border-slate-800">
                      <div className="text-xs text-slate-400">Награда</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-emerald-400 tabular-nums">
                        +${telemetry.lastBenchmarkPayout}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {app === 'diagnostics' && (
                <div className="space-y-4">
                  <h3 className="text-lg font-semibold text-white">Диагностика системы</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {[
                      {
                        label: 'Ножки сокета CPU',
                        ok: !build.cpuPinsBent,
                        val: build.cpuPinsBent ? 'Погнуты! Выпрямите в «Ремонт»' : 'В норме',
                      },
                      {
                        label: 'Термопаста на CPU',
                        ok: build.pasteCoverage >= 55,
                        val: `${Math.round(build.pasteCoverage)}% покрытия`,
                      },
                      {
                        label: 'Посадка ОЗУ',
                        ok: !build.ramUnseated && build.ramInstalledCount >= 2,
                        val: build.ramUnseated ? 'Не до конца вставлена!' : `${build.ramInstalledCount} шт.`,
                      },
                      {
                        label: 'Загрязнение пылью',
                        ok: build.dustLevel <= 20,
                        val: `${Math.round(build.dustLevel)}%`,
                      },
                      {
                        label: 'Исправность CPU',
                        ok: !build.damaged.cpu,
                        val: build.damaged.cpu ? 'Сгорел' : 'Исправен',
                      },
                      {
                        label: 'Исправность БП',
                        ok: !build.damaged.psu,
                        val: build.damaged.psu ? 'Сгорел' : `${psu?.watts ?? 0}W`,
                      },
                      ...(Object.keys(CABLE_LABELS) as Array<keyof BuildState['cables']>).map((k) => ({
                        label: `Кабель ${CABLE_LABELS[k].title}`,
                        ok: build.cables[k],
                        val: build.cables[k] ? 'Подключен' : 'Не подключен',
                      })),
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between px-4 py-2.5 rounded-lg bg-[#111827] border border-slate-800"
                      >
                        <span className="text-slate-300">{row.label}</span>
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono ${
                            row.ok ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {row.ok ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          )}
                          {row.val}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
