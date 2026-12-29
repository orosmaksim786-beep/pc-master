import * as THREE from 'three';
import { BuildState, MonitorApp, TelemetryState } from './types';
import { getPartById } from './catalog';

function applySharpness(tex: THREE.CanvasTexture, maxAnisotropy: number, srgb = true) {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

export function createWorkbenchTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Dark matte technical carbon/slate desk surface
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#121822');
  grad.addColorStop(1, '#0d121a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  // Subtle woven micro texture
  ctx.strokeStyle = 'rgba(255,255,255,0.02)';
  ctx.lineWidth = 1;
  for (let x = 0; x < 1024; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (let y = 0; y < 512; y += 8) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1024, y);
    ctx.stroke();
  }

  // Calibration grid lines
  ctx.strokeStyle = 'rgba(6, 214, 240, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 32; x < 1024; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (let y = 32; y < 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1024, y);
    ctx.stroke();
  }

  // Subtle corner framing marks on anti-static mat zone
  ctx.strokeStyle = 'rgba(6, 214, 240, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, 988, 476);

  ctx.fillStyle = 'rgba(6, 214, 240, 0.22)';
  ctx.font = '600 18px "JetBrains Mono", monospace';
  ctx.fillText('FLUX LAB // ESD BENCH 01', 42, 480);

  return applySharpness(new THREE.CanvasTexture(c), maxAnisotropy);
}

export function createWallHexTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#0c1119';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle hexagonal acoustic paneling
  const r = 36;
  const h = Math.sqrt(3) * r;
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
  ctx.lineWidth = 1.5;

  for (let row = -1; row < 10; row++) {
    for (let col = -1; col < 10; col++) {
      const cx = col * r * 1.5;
      const cy = row * h + (col % 2 ? h / 2 : 0);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI / 3) * i;
        const px = cx + (r - 2) * Math.cos(ang);
        const py = cy + (r - 2) * Math.sin(ang);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = (row + col) % 3 === 0 ? 'rgba(18, 25, 38, 0.9)' : 'rgba(12, 17, 26, 0.95)';
      ctx.fill();
      ctx.stroke();
    }
  }

  const tex = applySharpness(new THREE.CanvasTexture(c), maxAnisotropy);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  return tex;
}

export function createFluxSignTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 1024, 256);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Soft outer glow
  ctx.shadowColor = '#06d6f0';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#d8fbff';
  ctx.font = '700 108px "Exo 2", sans-serif';
  ctx.fillText('FLUX LAB', 512, 108);

  ctx.shadowColor = '#7c3aed';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#c4b5fd';
  ctx.font = '500 32px "JetBrains Mono", monospace';
  ctx.fillText('PC MASTER LAB 3D', 512, 188);

  return applySharpness(new THREE.CanvasTexture(c), maxAnisotropy);
}

export function createMotherboardTexture(
  maxAnisotropy: number,
  bodyColor: string,
  accentColor: string,
  name: string
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = bodyColor;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle matte fiberglass grain
  ctx.strokeStyle = 'rgba(255,255,255,0.025)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 1024; i += 6) {
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(1024, i);
    ctx.stroke();
  }

  // Diagonal PCB copper traces
  ctx.strokeStyle = accentColor;
  ctx.globalAlpha = 0.2;
  ctx.lineWidth = 2;
  for (let i = 0; i < 36; i++) {
    const startY = 80 + i * 24;
    ctx.beginPath();
    ctx.moveTo(40, startY);
    ctx.lineTo(180 + (i % 6) * 40, startY);
    ctx.lineTo(280 + (i % 6) * 40, startY + (i % 2 === 0 ? 45 : -45));
    ctx.lineTo(940, startY + (i % 2 === 0 ? 45 : -45));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Silkscreen zones & markings
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.28)';
  ctx.lineWidth = 3;
  // Socket area outline
  ctx.strokeRect(270, 175, 290, 290);
  // Standoff hole rings
  const holes = [
    [60, 60],
    [964, 60],
    [60, 964],
    [964, 964],
  ];
  for (const [hx, hy] of holes) {
    ctx.beginPath();
    ctx.arc(hx, hy, 22, 0, Math.PI * 2);
    ctx.fillStyle = '#d4af37';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(hx, hy, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#090d14';
    ctx.fill();
  }

  // Labels
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 28px "JetBrains Mono", monospace';
  ctx.fillText(name.toUpperCase(), 80, 910);

  ctx.fillStyle = accentColor;
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.fillText('24-PIN', 835, 340);
  ctx.fillText('CPU_FAN', 440, 125);
  ctx.fillText('8-PIN EPS', 130, 105);
  ctx.fillText('PCIe 5.0', 180, 625);
  ctx.fillText('M.2 GEN5', 380, 560);
  ctx.fillText('F_PANEL', 780, 915);

  return applySharpness(new THREE.CanvasTexture(c), maxAnisotropy);
}

export function createSocketPinsTexture(maxAnisotropy: number, bent: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#1b2029';
  ctx.fillRect(0, 0, 256, 256);

  const step = 12;
  for (let y = 16; y < 240; y += step) {
    for (let x = 16; x < 240; x += step) {
      const distCenter = Math.hypot(x - 128, y - 128);
      if (distCenter < 20) continue; // center SMD cap cutout
      const isBentPin = bent && x > 110 && x < 210 && y > 60 && y < 190 && (x + y) % 24 === 0;
      if (isBentPin) {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 7, y + 6);
        ctx.stroke();
        ctx.fillStyle = '#fca5a5';
        ctx.fillRect(x - 2, y - 2, 4, 4);
      } else {
        ctx.fillStyle = bent && x > 130 && y < 170 && ((x * 7 + y) % 5 === 0) ? '#b45309' : '#eab308';
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  return applySharpness(new THREE.CanvasTexture(c), maxAnisotropy);
}

export function createCpuIhsTexture(maxAnisotropy: number, label: string, sub: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#cfd6df');
  grad.addColorStop(0.5, '#9ea7b4');
  grad.addColorStop(1, '#bcc4cf');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 236, 236);

  ctx.fillStyle = '#1e293b';
  ctx.textAlign = 'center';
  ctx.font = '700 28px "Exo 2", sans-serif';
  ctx.fillText(label, 128, 118);
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText(sub, 128, 152);

  // Pin-1 triangle marker
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.moveTo(24, 232);
  ctx.lineTo(44, 232);
  ctx.lineTo(24, 212);
  ctx.closePath();
  ctx.fill();

  return applySharpness(new THREE.CanvasTexture(c), maxAnisotropy);
}

export function createThermalPasteCanvas(): { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { canvas, texture };
}

export function redrawThermalPasteCanvas(
  canvas: HTMLCanvasElement,
  texture: THREE.CanvasTexture,
  points: Array<{ x: number; y: number; r: number }>
) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  for (const pt of points) {
    const cx = 128 + pt.x * 96;
    const cy = 128 + pt.y * 96;
    const rad = Math.max(14, pt.r * 92);
    const g = ctx.createRadialGradient(cx - rad * 0.25, cy - rad * 0.25, rad * 0.1, cx, cy, rad);
    g.addColorStop(0, '#c8d0dc');
    g.addColorStop(0.55, '#8c96a4');
    g.addColorStop(0.88, '#5f6773');
    g.addColorStop(1, 'rgba(95,103,115,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  texture.needsUpdate = true;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 18, 128, 128, 120);
  g.addColorStop(0, 'rgba(0,0,0,0.72)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

export function createPsuLabelTexture(maxAnisotropy: number, watts: number, name: string, accent: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#11161f';
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.strokeRect(14, 14, 484, 228);

  ctx.fillStyle = accent;
  ctx.font = '700 76px "Exo 2", sans-serif';
  ctx.fillText(`${watts}W`, 40, 124);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 28px "Manrope", sans-serif';
  ctx.fillText(name, 40, 178);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 20px "JetBrains Mono", monospace';
  ctx.fillText('MODULAR · OCP · OVP', 40, 214);

  return applySharpness(new THREE.CanvasTexture(c), maxAnisotropy);
}

export function drawMonitorScreen(
  canvas: HTMLCanvasElement,
  texture: THREE.CanvasTexture,
  build: BuildState,
  telemetry: TelemetryState,
  monitorApp: MonitorApp,
  timeSec: number
) {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;

  // OFF / No Power / Exploded
  if (telemetry.powerState === 'off' || telemetry.powerState === 'no_power' || telemetry.powerState === 'exploded') {
    ctx.fillStyle = '#070a0f';
    ctx.fillRect(0, 0, w, h);
    if (telemetry.powerState === 'no_power' || telemetry.powerState === 'exploded') {
      ctx.fillStyle = telemetry.powerState === 'exploded' ? '#ef4444' : '#64748b';
      ctx.textAlign = 'center';
      ctx.font = '600 28px "JetBrains Mono", monospace';
      ctx.fillText(
        telemetry.powerState === 'exploded' ? 'POWER FAILURE // PSU OFFLINE' : 'NO SIGNAL',
        w / 2,
        h / 2
      );
    } else {
      // Subtle standby dot
      ctx.fillStyle = 'rgba(6, 214, 240, 0.35)';
      ctx.textAlign = 'center';
      ctx.font = '500 22px "JetBrains Mono", monospace';
      ctx.fillText('FLUX DISPLAY · STANDBY', w / 2, h / 2);
    }
    texture.needsUpdate = true;
    return;
  }

  // Beep Error (no video signal)
  if (telemetry.powerState === 'beep_error') {
    ctx.fillStyle = '#090c12';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f59e0b';
    ctx.font = '700 32px "JetBrains Mono", monospace';
    ctx.fillText('NO VIDEO SIGNAL', w / 2, h / 2 - 22);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 20px "JetBrains Mono", monospace';
    ctx.fillText(telemetry.beepCode || 'POST ERROR', w / 2, h / 2 + 22);
    texture.needsUpdate = true;
    return;
  }

  // BSOD Blue Screen of Death
  if (telemetry.powerState === 'bsod') {
    ctx.fillStyle = '#0056b3';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '400 84px "Manrope", sans-serif';
    ctx.fillText(':(', 64, 130);
    ctx.font = '600 28px "Manrope", sans-serif';
    ctx.fillText('Критическая ошибка системы: перегрев CPU', 64, 200);
    ctx.font = '400 20px "JetBrains Mono", monospace';
    ctx.fillStyle = '#dbeafe';
    ctx.fillText(`STOP CODE: CRITICAL_THERMAL_OVERHEAT (0x00000101)`, 64, 255);
    ctx.fillText(`CPU TEMP: ${Math.round(telemetry.cpuTemp)}°C  |  FAN: ${Math.round(telemetry.fanRpm)} RPM`, 64, 295);
    ctx.fillText('Проверьте термопасту и кабель CPU_FAN.', 64, 345);
    texture.needsUpdate = true;
    return;
  }

  // Booting splash
  if (telemetry.powerState === 'booting') {
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#06d6f0';
    ctx.font = '700 48px "Exo 2", sans-serif';
    ctx.fillText('FLUX OS', w / 2, h / 2 - 26);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(w / 2 - 140, h / 2 + 16, 280, 10);
    ctx.fillStyle = '#06d6f0';
    ctx.fillRect(w / 2 - 140, h / 2 + 16, (280 * telemetry.bootProgress) / 100, 10);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 18px "JetBrains Mono", monospace';
    ctx.fillText('POST OK · LOADING KERNEL...', w / 2, h / 2 + 56);
    texture.needsUpdate = true;
    return;
  }

  // BIOS view on 3D monitor
  if (monitorApp === 'bios' || telemetry.powerState === 'bios') {
    ctx.fillStyle = '#0d1524';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#06d6f0';
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, w - 36, h - 36);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#06d6f0';
    ctx.font = '700 28px "Exo 2", sans-serif';
    ctx.fillText('FLUX UEFI BIOS UTILITY', 44, 68);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '500 22px "JetBrains Mono", monospace';
    ctx.fillText(`CPU CLOCK:  ${build.bios.cpuClockGhz.toFixed(2)} GHz`, 44, 145);
    ctx.fillText(`VCORE:      ${build.bios.cpuVoltage.toFixed(2)} V`, 44, 188);
    ctx.fillText(`XMP DDR5:   ${build.bios.xmpEnabled ? 'ENABLED' : 'DISABLED'}`, 44, 231);
    ctx.fillText(`FAN CURVE:  ${build.bios.fanCurve.toUpperCase()}`, 44, 274);
    ctx.fillStyle = telemetry.cpuTemp > 85 ? '#ef4444' : '#22d3ee';
    ctx.fillText(`CPU TEMP:   ${Math.round(telemetry.cpuTemp)}°C`, 420, 145);
    ctx.fillText(`GPU TEMP:   ${Math.round(telemetry.gpuTemp)}°C`, 420, 188);
    ctx.fillText(`POWER:      ${Math.round(telemetry.powerDrawW)}W`, 420, 231);
    ctx.fillText(`FAN RPM:    ${Math.round(telemetry.fanRpm)}`, 420, 274);
    texture.needsUpdate = true;
    return;
  }

  // OS Desktop / Benchmark preview
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#09111e');
  bg.addColorStop(0.55, '#0f172a');
  bg.addColorStop(1, '#1a1130');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Abstract animated 3D wireframe ring when benchmarking
  ctx.save();
  ctx.translate(w / 2, h / 2 - 10);
  const rings = telemetry.benchmarkRunning ? 5 : 2;
  for (let i = 0; i < rings; i++) {
    ctx.rotate(timeSec * (telemetry.benchmarkRunning ? 0.7 : 0.12) + i * 0.6);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(6, 214, 240, 0.55)' : 'rgba(168, 85, 247, 0.45)';
    ctx.lineWidth = telemetry.benchmarkRunning ? 3 : 1.5;
    const rad = 60 + i * 24;
    ctx.strokeRect(-rad / 2, -rad / 2, rad, rad);
  }
  ctx.restore();

  // Header & live metrics on virtual screen
  ctx.textAlign = 'left';
  ctx.fillStyle = '#eef3fb';
  ctx.font = '700 26px "Exo 2", sans-serif';
  ctx.fillText(telemetry.benchmarkRunning ? 'FLUX 3D BENCHMARK' : 'FLUX OS', 34, 48);

  const cpu = getPartById(build.cpuId);
  const gpu = getPartById(build.gpuId);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 16px "JetBrains Mono", monospace';
  ctx.fillText(`${cpu?.name ?? 'NO CPU'} · ${gpu?.name ?? 'NO GPU'}`, 34, 78);

  // Bottom bar metrics
  ctx.fillStyle = 'rgba(7, 11, 20, 0.85)';
  ctx.fillRect(0, h - 56, w, 56);
  ctx.fillStyle = telemetry.cpuTemp > 85 ? '#f87171' : '#38bdf8';
  ctx.font = '600 19px "JetBrains Mono", monospace';
  ctx.fillText(`CPU ${Math.round(telemetry.cpuTemp)}°C`, 30, h - 22);
  ctx.fillStyle = '#c084fc';
  ctx.fillText(`GPU ${Math.round(telemetry.gpuTemp)}°C`, 190, h - 22);
  ctx.fillStyle = '#e2e8f0';
  if (telemetry.benchmarkRunning) {
    ctx.fillText(`FPS ${Math.round(telemetry.benchmarkFps)} · ${Math.round(telemetry.benchmarkProgress)}%`, 360, h - 22);
  } else {
    ctx.fillText(`${Math.round(telemetry.powerDrawW)}W / ${telemetry.psuCapacityW}W`, 360, h - 22);
  }

  texture.needsUpdate = true;
}
