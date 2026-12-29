import React, { useState } from 'react';
import { X, Check, ShoppingBag, Wrench, AlertTriangle } from 'lucide-react';
import { CATEGORY_LABELS, BuildState, PartCategory, PartSpec } from '../game/types';
import { getPartsByCategory } from '../game/catalog';

interface ShopModalProps {
  open: boolean;
  onClose: () => void;
  money: number;
  ownedPartIds: string[];
  build: BuildState;
  onBuyPart: (part: PartSpec) => void;
  onEquipPart: (part: PartSpec) => void;
  onReplaceDamaged: (kind: 'cpu' | 'psu') => void;
}

const CATEGORIES: PartCategory[] = ['cpu', 'gpu', 'psu', 'cooler', 'ram', 'mobo', 'ssd', 'case'];

export const ShopModal: React.FC<ShopModalProps> = ({
  open,
  onClose,
  money,
  ownedPartIds,
  build,
  onBuyPart,
  onEquipPart,
  onReplaceDamaged,
}) => {
  const [category, setCategory] = useState<PartCategory>('gpu');

  if (!open) return null;

  const parts = getPartsByCategory(category);

  const getEquippedId = (cat: PartCategory): string | null => {
    switch (cat) {
      case 'case':
        return build.caseId;
      case 'mobo':
        return build.moboId;
      case 'cpu':
        return build.cpuId;
      case 'cooler':
        return build.coolerId;
      case 'ram':
        return build.ramId;
      case 'gpu':
        return build.gpuId;
      case 'psu':
        return build.psuId;
      case 'ssd':
        return build.ssdId;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(5, 8, 15, 0.82)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[84vh] flex flex-col rounded-xl border border-slate-700/70 bg-[#0d131f] text-slate-100 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <ShoppingBag className="w-5 h-5 text-cyan-400" />
            <h2 className="text-lg font-semibold tracking-wide">Магазин комплектующих FLUX</h2>
          </div>
          <div className="flex items-center gap-5">
            <div className="font-mono text-sm tabular-nums text-emerald-400">
              Баланс: <span className="font-semibold">${money.toLocaleString('ru-RU')}</span>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Закрыть магазин"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Category tabs */}
        <div className="flex items-center gap-1.5 px-6 py-3 border-b border-slate-800 overflow-x-auto lab-scroll">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                category === cat
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/50'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/80 border border-transparent'
              }`}
            >
              {CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>

        {/* Repair damaged quick banner if relevant */}
        {(build.damaged.cpu || build.damaged.psu) && (
          <div className="mx-6 mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/40 text-sm">
            <div className="flex items-center gap-2.5 text-red-200">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <span>
                Обнаружена сгоревшая деталь:{' '}
                <strong>
                  {[build.damaged.cpu && 'CPU', build.damaged.psu && 'Блок питания'].filter(Boolean).join(', ')}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              {build.damaged.cpu && (
                <button
                  onClick={() => onReplaceDamaged('cpu')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-red-500/25 hover:bg-red-500/40 text-red-100 border border-red-400/40 cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Wrench className="w-3.5 h-3.5" /> Заменить CPU ($160)
                </button>
              )}
              {build.damaged.psu && (
                <button
                  onClick={() => onReplaceDamaged('psu')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-red-500/25 hover:bg-red-500/40 text-red-100 border border-red-400/40 cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Wrench className="w-3.5 h-3.5" /> Заменить БП ($95)
                </button>
              )}
            </div>
          </div>
        )}

        {/* Parts grid */}
        <div className="p-6 overflow-y-auto lab-scroll grid grid-cols-1 md:grid-cols-2 gap-4">
          {parts.map((part) => {
            const owned = ownedPartIds.includes(part.id);
            const equipped = getEquippedId(part.category) === part.id;
            const canAfford = money >= part.price;

            return (
              <div
                key={part.id}
                className={`flex flex-col justify-between p-4 rounded-xl border transition-colors ${
                  equipped
                    ? 'bg-cyan-950/20 border-cyan-500/50'
                    : 'bg-[#121927] border-slate-800 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <span>{part.brand}</span>
                        <span aria-hidden="true">·</span>
                        <span>{part.shortSpec}</span>
                      </div>
                      <h3 className="mt-1 text-base font-semibold text-white">{part.name}</h3>
                    </div>
                    <span
                      className="w-3.5 h-3.5 rounded-sm shrink-0 mt-1"
                      style={{ backgroundColor: part.accentColor }}
                      title="Цветовой акцент"
                    />
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">{part.description}</p>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-300">
                    {part.category === 'psu' ? (
                      <span>{part.watts}W</span>
                    ) : part.watts > 0 ? (
                      <span>{part.watts}W TDP</span>
                    ) : null}
                    {part.score > 0 && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="text-cyan-300">+{part.score} очк.</span>
                      </>
                    )}
                    {part.riskyUnderLoad && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="text-red-400">Риск перегрузки</span>
                      </>
                    )}
                  </div>

                  {equipped ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-cyan-300">
                      <Check className="w-3.5 h-3.5" /> Установлено
                    </span>
                  ) : owned ? (
                    <button
                      onClick={() => onEquipPart(part)}
                      className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-600 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Установить
                    </button>
                  ) : (
                    <button
                      disabled={!canAfford}
                      onClick={() => onBuyPart(part)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap tabular-nums ${
                        canAfford
                          ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 cursor-pointer'
                          : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      Купить · ${part.price}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
