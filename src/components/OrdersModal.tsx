import React from 'react';
import { X, Wrench, CheckCircle2, ArrowRight, RotateCcw } from 'lucide-react';
import { RepairOrder } from '../game/types';

interface OrdersModalProps {
  open: boolean;
  onClose: () => void;
  orders: RepairOrder[];
  activeOrderId: string | null;
  completedOrderIds: string[];
  canDeliverActive: boolean;
  missingRequirements: string[];
  onAcceptOrder: (order: RepairOrder) => void;
  onDeliverOrder: () => void;
  onCancelOrder: () => void;
}

export const OrdersModal: React.FC<OrdersModalProps> = ({
  open,
  onClose,
  orders,
  activeOrderId,
  completedOrderIds,
  canDeliverActive,
  missingRequirements,
  onAcceptOrder,
  onDeliverOrder,
  onCancelOrder,
}) => {
  if (!open) return null;

  const activeOrder = orders.find((o) => o.id === activeOrderId) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(5, 8, 15, 0.82)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[82vh] flex flex-col rounded-xl border border-slate-700/70 bg-[#0d131f] text-slate-100 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <Wrench className="w-5 h-5 text-amber-400" />
            <h2 className="text-lg font-semibold tracking-wide">Заказы на ремонт ПК</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            aria-label="Закрыть заказы"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto lab-scroll space-y-4">
          {/* Active order banner */}
          {activeOrder && (
            <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-500/40">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs text-amber-300 font-medium">
                    Текущий заказ · {activeOrder.clientName} · {activeOrder.difficulty}
                  </div>
                  <h3 className="mt-0.5 text-base font-semibold text-white">{activeOrder.title}</h3>
                  <p className="mt-1 text-xs text-slate-300">{activeOrder.symptom}</p>
                </div>
                <div className="font-mono text-base font-semibold text-emerald-400 tabular-nums">
                  +${activeOrder.reward}
                </div>
              </div>

              <ul className="mt-3 space-y-1 text-xs text-slate-300">
                {activeOrder.checklist.map((item, idx) => (
                  <li key={idx} className="flex items-center gap-2">
                    <span className="text-amber-400">—</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              {missingRequirements.length > 0 && (
                <div className="mt-3 pt-3 border-t border-amber-500/20 text-xs text-amber-200">
                  Осталось исправить: {missingRequirements.join(' · ')}
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  disabled={!canDeliverActive}
                  onClick={onDeliverOrder}
                  className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    canDeliverActive
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer'
                      : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  Сдать готовый ПК (+${activeOrder.reward})
                </button>
                <button
                  onClick={onCancelOrder}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Вернуться к своему ПК
                </button>
              </div>
            </div>
          )}

          {/* Available orders list */}
          <div className="space-y-3">
            {orders.map((order) => {
              const isDone = completedOrderIds.includes(order.id);
              const isActive = activeOrderId === order.id;

              return (
                <div
                  key={order.id}
                  className={`p-4 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    isActive
                      ? 'bg-slate-800/40 border-amber-500/40'
                      : 'bg-[#121927] border-slate-800'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span>{order.clientName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{order.difficulty}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-emerald-400 tabular-nums">${order.reward}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-white">{order.title}</h3>
                    <p className="text-xs text-slate-400">{order.symptom}</p>
                  </div>

                  <div className="shrink-0">
                    {isActive ? (
                      <span className="text-xs font-medium text-amber-300">В работе</span>
                    ) : (
                      <button
                        onClick={() => onAcceptOrder(order)}
                        className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-cyan-500 hover:text-slate-950 text-slate-100 border border-slate-600 transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {isDone ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Повторить
                          </>
                        ) : (
                          <>
                            Принять <ArrowRight className="w-3.5 h-3.5" />
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
