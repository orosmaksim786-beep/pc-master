import { STARTER_OWNED_IDS } from './catalog';
import { createShowcaseBuild } from './orders';
import { PersistentSave } from './types';

const SAVE_KEY = 'pc_master_lab_3d_save_v1';

export function getDefaultSave(): PersistentSave {
  return {
    money: 650,
    ownedPartIds: [...STARTER_OWNED_IDS, 'cooler_tower_rgb', 'ram_32_rgb', 'gpu_4070ti', 'psu_750_gold', 'ssd_1tb_gen4'],
    completedOrders: [],
    bestBenchmarkScore: 0,
    build: createShowcaseBuild(),
    muted: false,
  };
}

export function loadSave(): PersistentSave {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return getDefaultSave();
    const parsed = JSON.parse(raw) as Partial<PersistentSave>;
    const def = getDefaultSave();
    if (!parsed || typeof parsed !== 'object' || !parsed.build) return def;
    return {
      money: typeof parsed.money === 'number' ? parsed.money : def.money,
      ownedPartIds: Array.isArray(parsed.ownedPartIds)
        ? Array.from(new Set([...STARTER_OWNED_IDS, ...parsed.ownedPartIds]))
        : def.ownedPartIds,
      completedOrders: Array.isArray(parsed.completedOrders) ? parsed.completedOrders : [],
      bestBenchmarkScore: typeof parsed.bestBenchmarkScore === 'number' ? parsed.bestBenchmarkScore : 0,
      build: {
        ...def.build,
        ...parsed.build,
        cables: { ...def.build.cables, ...(parsed.build.cables ?? {}) },
        damaged: { ...def.build.damaged, ...(parsed.build.damaged ?? {}) },
        bios: { ...def.build.bios, ...(parsed.build.bios ?? {}) },
        moboScrews:
          Array.isArray(parsed.build.moboScrews) && parsed.build.moboScrews.length === 4
            ? parsed.build.moboScrews
            : def.build.moboScrews,
        pastePoints: Array.isArray(parsed.build.pastePoints) ? parsed.build.pastePoints : def.build.pastePoints,
      },
      muted: Boolean(parsed.muted),
    };
  } catch {
    return getDefaultSave();
  }
}

export function writeSave(save: PersistentSave) {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // storage quota ignored
  }
}
