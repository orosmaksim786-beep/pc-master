export type PartCategory =
  | 'case'
  | 'mobo'
  | 'cpu'
  | 'cooler'
  | 'ram'
  | 'gpu'
  | 'psu'
  | 'ssd';

export type WorkMode = 'build' | 'paste' | 'cables' | 'repair';

export type CameraPreset = 'overview' | 'mobo' | 'cables' | 'gpu' | 'monitor';

export type PowerState =
  | 'off'
  | 'booting'
  | 'os'
  | 'bios'
  | 'bsod'
  | 'exploded'
  | 'beep_error'
  | 'no_power';

export type MonitorApp = 'desktop' | 'bios' | 'benchmark' | 'diagnostics' | 'shop';

export type FanCurve = 'quiet' | 'balanced' | 'turbo';

export interface PartSpec {
  id: string;
  category: PartCategory;
  name: string;
  brand: string;
  price: number;
  tier: 1 | 2 | 3 | 4;
  watts: number; // TDP / power draw (for PSU this is rated capacity)
  score: number; // contribution to benchmark performance
  coolingPower?: number; // cooler thermal dissipation (higher = cooler)
  ramCount?: 2 | 4; // number of DIMM sticks
  ramGb?: number;
  baseClockGhz?: number;
  maxClockGhz?: number;
  baseVoltage?: number;
  accentColor: string;
  bodyColor: string;
  coolerType?: 'stock' | 'tower' | 'aio';
  description: string;
  shortSpec: string;
  riskyUnderLoad?: boolean; // e.g. cheap 450W PSU
}

export interface CableState {
  atx24: boolean;
  cpu8: boolean;
  cpuFan: boolean;
  gpuPower: boolean;
  frontPanel: boolean;
}

export interface BiosSettings {
  cpuClockGhz: number;
  cpuVoltage: number;
  xmpEnabled: boolean;
  fanCurve: FanCurve;
}

export interface DamagedParts {
  cpu: boolean;
  psu: boolean;
  mobo: boolean;
}

export interface PastePoint {
  x: number; // -1..1 on CPU IHS
  y: number; // -1..1 on CPU IHS
  r: number;
}

export interface BuildState {
  caseId: string;
  moboId: string | null;
  cpuId: string | null;
  coolerId: string | null;
  ramId: string | null;
  gpuId: string | null;
  psuId: string | null;
  ssdId: string | null;

  sidePanelOpen: boolean;
  moboScrews: boolean[]; // 4 corner screws
  socketLeverOpen: boolean;
  cpuPinsBent: boolean;
  pastePoints: PastePoint[];
  pasteCoverage: number; // 0..100
  ramLatchesOpen: boolean;
  ramInstalledCount: number; // 0..target
  ramUnseated: boolean;
  gpuBracketRemoved: boolean;
  gpuSeated: boolean;
  cables: CableState;
  dustLevel: number; // 0..100 (for client repair orders)
  damaged: DamagedParts;
  bios: BiosSettings;
}

export interface RepairOrder {
  id: string;
  clientName: string;
  title: string;
  symptom: string;
  reward: number;
  difficulty: 'Базовый' | 'Средний' | 'Сложный';
  initialState: BuildState;
  checklist: string[];
  requiredFaults: Array<
    'dust' | 'paste' | 'psu' | 'pins' | 'ram' | 'cable_fan' | 'cable_gpu' | 'cable_24' | 'cpu_burn'
  >;
}

export interface TelemetryState {
  powerState: PowerState;
  cpuTemp: number;
  gpuTemp: number;
  fanRpm: number;
  powerDrawW: number;
  psuCapacityW: number;
  bootProgress: number; // 0..100
  benchmarkRunning: boolean;
  benchmarkProgress: number; // 0..100
  benchmarkScore: number;
  benchmarkFps: number;
  lastBenchmarkPayout: number;
  faultTitle: string;
  faultDetail: string;
  beepCode: string;
  stressTestActive: boolean;
}

export interface PersistentSave {
  money: number;
  ownedPartIds: string[];
  completedOrders: string[];
  bestBenchmarkScore: number;
  build: BuildState;
  muted: boolean;
}

export interface HoverTargetInfo {
  id: string;
  label: string;
  hint: string;
  status?: 'ok' | 'warn' | 'error' | 'action';
}

export interface ToastItem {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'warn' | 'error';
}

export const CATEGORY_LABELS: Record<PartCategory, string> = {
  case: 'Корпуса',
  mobo: 'Платы',
  cpu: 'Процессоры',
  cooler: 'Охлаждение',
  ram: 'ОЗУ',
  gpu: 'Видеокарты',
  psu: 'Блоки питания',
  ssd: 'SSD M.2',
};

export const CABLE_LABELS: Record<keyof CableState, { title: string; desc: string }> = {
  atx24: { title: '24-pin ATX', desc: 'Основное питание материнской платы' },
  cpu8: { title: '8-pin CPU', desc: 'Питание процессора (EPS12V)' },
  cpuFan: { title: 'CPU_FAN', desc: 'Питание и ШИМ кулера процессора' },
  gpuPower: { title: 'PCIe / 12VHPWR', desc: 'Дополнительное питание видеокарты' },
  frontPanel: { title: 'F_PANEL', desc: 'Кнопка включения PWR_SW корпуса' },
};
