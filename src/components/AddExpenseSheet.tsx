import { Minus, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import {
  computeExpenseConsumption,
  formatINR,
  paiseToInputString,
  rupeesToPaise,
  splitProportionalPaise,
} from '../lib/money.ts';
import { createId } from '../lib/storage.ts';
import type {
  Expense,
  ExpenseMode,
  FeeSplitMode,
  LineItem,
  Member,
  SplitMethod,
} from '../types/ledger.ts';

interface AddExpenseSheetProps {
  members: Member[];
  viewerId: string;
  editingExpense: Expense | null;
  onClose: () => void;
  onSave: (expenseData: {
    id?: string;
    title: string;
    mode: ExpenseMode;
    splitMethod?: SplitMethod;
    totalPaise: number;
    paidBy: string;
    sharedBy: string[];
    customSplitsPaise?: Record<string, number>;
    splitWeights?: Record<string, number>;
    lineItems?: LineItem[];
    feePaise?: number;
    feeSplitMode?: FeeSplitMode;
  }) => void;
}

interface DraftLineItem {
  id: string;
  name: string;
  amountStr: string;
  sharedBy: string[];
}

const TITLE_PRESETS = ['Dinner', 'Groceries', 'Cab', 'Chai & Snacks', 'Rent', 'Drinks'];

export function AddExpenseSheet({
  members,
  viewerId,
  editingExpense,
  onClose,
  onSave,
}: AddExpenseSheetProps) {
  const allMemberIds = members.map((m) => m.id);

  const [mode, setMode] = useState<ExpenseMode>(
    editingExpense?.mode ?? 'quick'
  );
  const [splitMethod, setSplitMethod] = useState<SplitMethod>(
    editingExpense?.splitMethod ?? 'equal'
  );
  const [title, setTitle] = useState(editingExpense?.title ?? '');
  const [paidBy, setPaidBy] = useState(editingExpense?.paidBy ?? viewerId);

  const [quickAmountStr, setQuickAmountStr] = useState(
    editingExpense && editingExpense.mode === 'quick'
      ? paiseToInputString(editingExpense.totalPaise)
      : ''
  );
  const [quickSharedBy, setQuickSharedBy] = useState<string[]>(
    editingExpense?.sharedBy ?? allMemberIds
  );

  const [exactInputs, setExactInputs] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    if (editingExpense?.customSplitsPaise) {
      for (const [id, p] of Object.entries(editingExpense.customSplitsPaise)) {
        initial[id] = paiseToInputString(p);
      }
    }
    return initial;
  });

  const [shareWeights, setShareWeights] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const m of members) {
      initial[m.id] = editingExpense?.splitWeights?.[m.id] ?? 1;
    }
    return initial;
  });

  const [draftItems, setDraftItems] = useState<DraftLineItem[]>(() => {
    if (
      editingExpense?.mode === 'itemized' &&
      editingExpense.lineItems &&
      editingExpense.lineItems.length > 0
    ) {
      return editingExpense.lineItems.map((li) => ({
        id: li.id,
        name: li.name,
        amountStr: paiseToInputString(li.amountPaise),
        sharedBy: li.sharedBy,
      }));
    }
    return [
      {
        id: createId('item'),
        name: '',
        amountStr: '',
        sharedBy: allMemberIds,
      },
    ];
  });
  const [feeAmountStr, setFeeAmountStr] = useState(
    editingExpense?.feePaise ? paiseToInputString(editingExpense.feePaise) : ''
  );
  const [feeSplitMode, setFeeSplitMode] = useState<FeeSplitMode>(
    editingExpense?.feeSplitMode ?? 'proportional'
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isAllQuickSelected =
    allMemberIds.length > 0 &&
    allMemberIds.every((id) => quickSharedBy.includes(id));

  const toggleQuickAll = () => {
    setErrorMsg(null);
    if (isAllQuickSelected) {
      setQuickSharedBy([]);
    } else {
      setQuickSharedBy(allMemberIds);
    }
  };

  const toggleQuickMember = (memberId: string) => {
    setErrorMsg(null);
    setQuickSharedBy((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId]
    );
  };

  const quickTotalPaise = rupeesToPaise(quickAmountStr);
  const quickPerPersonPaise =
    quickSharedBy.length > 0
      ? Math.floor(quickTotalPaise / quickSharedBy.length)
      : 0;

  const exactAssignedPaise = quickSharedBy.reduce(
    (sum, id) => sum + rupeesToPaise(exactInputs[id] ?? ''),
    0
  );
  const exactRemainingPaise = quickTotalPaise - exactAssignedPaise;

  const activeWeightsMap: Record<string, number> = {};
  for (const id of quickSharedBy) {
    activeWeightsMap[id] = Math.max(0, Math.round(shareWeights[id] ?? 1));
  }
  const totalSharesCount = Object.values(activeWeightsMap).reduce(
    (sum, w) => sum + w,
    0
  );
  const sharesPreviewMap =
    quickTotalPaise > 0 && quickSharedBy.length > 0 && totalSharesCount > 0
      ? splitProportionalPaise(quickTotalPaise, activeWeightsMap, quickSharedBy)
      : {};

  const parsedLineItems: LineItem[] = draftItems
    .map((item) => ({
      id: item.id,
      name: item.name.trim(),
      amountPaise: rupeesToPaise(item.amountStr),
      sharedBy: item.sharedBy,
    }))
    .filter((item) => item.amountPaise > 0 || item.name.length > 0);

  const itemsSubtotalPaise = draftItems.reduce(
    (sum, item) => sum + rupeesToPaise(item.amountStr),
    0
  );
  const feePaise = rupeesToPaise(feeAmountStr);
  const itemizedTotalPaise = itemsSubtotalPaise + feePaise;

  const itemizedPreviewShares = (() => {
    const validItems = parsedLineItems.filter(
      (item) => item.amountPaise > 0 && item.sharedBy.length > 0
    );
    if (validItems.length === 0) return {};
    const participantSet = new Set<string>();
    validItems.forEach((li) =>
      li.sharedBy.forEach((id) => participantSet.add(id))
    );
    return computeExpenseConsumption({
      id: 'preview',
      roomId: 'preview',
      title: title || 'Preview',
      mode: 'itemized',
      totalPaise:
        validItems.reduce((s, li) => s + li.amountPaise, 0) + feePaise,
      paidBy,
      sharedBy: Array.from(participantSet),
      lineItems: validItems,
      feePaise,
      feeSplitMode,
      createdAt: '',
      createdBy: viewerId,
    });
  })();

  const updateDraftItem = (
    itemId: string,
    patch: Partial<DraftLineItem>
  ) => {
    setErrorMsg(null);
    setDraftItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, ...patch } : item))
    );
  };

  const toggleItemMember = (itemId: string, memberId: string) => {
    setErrorMsg(null);
    setDraftItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const exists = item.sharedBy.includes(memberId);
        return {
          ...item,
          sharedBy: exists
            ? item.sharedBy.filter((id) => id !== memberId)
            : [...item.sharedBy, memberId],
        };
      })
    );
  };

  const toggleItemAll = (itemId: string) => {
    setErrorMsg(null);
    setDraftItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const allSelected = allMemberIds.every((id) =>
          item.sharedBy.includes(id)
        );
        return {
          ...item,
          sharedBy: allSelected ? [] : allMemberIds,
        };
      })
    );
  };

  const handleAddDraftItem = () => {
    setDraftItems((prev) => [
      ...prev,
      {
        id: createId('item'),
        name: '',
        amountStr: '',
        sharedBy: allMemberIds,
      },
    ]);
  };

  const handleRemoveDraftItem = (itemId: string) => {
    if (draftItems.length <= 1) return;
    setDraftItems((prev) => prev.filter((item) => item.id !== itemId));
  };

  const handleAutoFillExactRemaining = (memberId: string) => {
    if (exactRemainingPaise <= 0) return;
    const current = rupeesToPaise(exactInputs[memberId] ?? '');
    setExactInputs((prev) => ({
      ...prev,
      [memberId]: paiseToInputString(current + exactRemainingPaise),
    }));
    setErrorMsg(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Enter an expense title (e.g., Dinner, Cab, or Groceries).');
      return;
    }

    if (mode === 'quick') {
      if (quickTotalPaise <= 0) {
        setErrorMsg('Enter an amount greater than ₹0.');
        return;
      }
      if (quickSharedBy.length === 0) {
        setErrorMsg('Select at least one member to split with.');
        return;
      }

      if (splitMethod === 'exact') {
        const customSplitsPaise: Record<string, number> = {};
        const activeIds: string[] = [];
        let sumPaise = 0;
        for (const id of quickSharedBy) {
          const val = rupeesToPaise(exactInputs[id] ?? '');
          if (val > 0) {
            customSplitsPaise[id] = val;
            activeIds.push(id);
            sumPaise += val;
          }
        }
        if (sumPaise !== quickTotalPaise) {
          setErrorMsg(
            `Exact split shares (${formatINR(sumPaise)}) must equal total (${formatINR(
              quickTotalPaise
            )}).`
          );
          return;
        }
        onSave({
          id: editingExpense?.id,
          title: cleanTitle,
          mode: 'quick',
          splitMethod: 'exact',
          totalPaise: quickTotalPaise,
          paidBy,
          sharedBy: activeIds,
          customSplitsPaise,
        });
        return;
      }

      if (splitMethod === 'shares') {
        const activeIds = quickSharedBy.filter(
          (id) => (shareWeights[id] ?? 1) > 0
        );
        if (activeIds.length === 0) {
          setErrorMsg('Assign at least 1 share to a participant.');
          return;
        }
        const weights: Record<string, number> = {};
        for (const id of activeIds) {
          weights[id] = Math.max(1, Math.round(shareWeights[id] ?? 1));
        }
        onSave({
          id: editingExpense?.id,
          title: cleanTitle,
          mode: 'quick',
          splitMethod: 'shares',
          totalPaise: quickTotalPaise,
          paidBy,
          sharedBy: activeIds,
          splitWeights: weights,
        });
        return;
      }

      onSave({
        id: editingExpense?.id,
        title: cleanTitle,
        mode: 'quick',
        splitMethod: 'equal',
        totalPaise: quickTotalPaise,
        paidBy,
        sharedBy: quickSharedBy,
      });
      return;
    }

    const validItems: LineItem[] = [];
    for (let i = 0; i < draftItems.length; i++) {
      const row = draftItems[i];
      const itemPaise = rupeesToPaise(row.amountStr);
      const itemName = row.name.trim();
      if (!itemName && itemPaise === 0) continue;
      if (!itemName) {
        setErrorMsg(`Enter a name for item #${i + 1}.`);
        return;
      }
      if (itemPaise <= 0) {
        setErrorMsg(`Enter a valid price for "${itemName}".`);
        return;
      }
      if (row.sharedBy.length === 0) {
        setErrorMsg(`Select at least one member for "${itemName}".`);
        return;
      }
      validItems.push({
        id: row.id,
        name: itemName,
        amountPaise: itemPaise,
        sharedBy: row.sharedBy,
      });
    }

    if (validItems.length === 0) {
      setErrorMsg('Add at least one bill item with a name and price.');
      return;
    }

    const participantUnion = Array.from(
      new Set(validItems.flatMap((li) => li.sharedBy))
    );

    onSave({
      id: editingExpense?.id,
      title: cleanTitle,
      mode: 'itemized',
      totalPaise:
        validItems.reduce((sum, li) => sum + li.amountPaise, 0) + feePaise,
      paidBy,
      sharedBy: participantUnion,
      lineItems: validItems,
      feePaise,
      feeSplitMode,
    });
  };

  const hasDraft =
    title.trim().length > 0 ||
    quickAmountStr.trim().length > 0 ||
    feeAmountStr.trim().length > 0 ||
    draftItems.some(
      (item) => item.name.trim().length > 0 || item.amountStr.trim().length > 0
    );

  const requestClose = () => {
    if (
      hasDraft &&
      !window.confirm('Discard this expense draft? Your changes will be lost.')
    ) {
      return;
    }
    onClose();
  };

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="expense-sheet-title"
        className="animate-sheet-up flex max-h-[92vh] w-full max-w-[500px] flex-col rounded-t-3xl bg-white shadow-xl sm:rounded-2xl"
      >
        <div className="pt-2.5 sm:hidden" aria-hidden="true">
          <div className="mx-auto h-1 w-10 rounded-full bg-[#D6D3CB]" />
        </div>

        <div className="flex items-center justify-between border-b border-[#E7E5DF] px-5 py-3.5">
          <h2
            id="expense-sheet-title"
            className="text-base font-semibold text-[#111111]"
          >
            {editingExpense ? 'Edit Expense' : 'Add Expense'}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close expense sheet"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#666666] transition-colors hover:bg-[#F6F6F3] hover:text-[#111111]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            <div
              role="tablist"
              aria-label="Expense entry mode"
              className="grid grid-cols-2 gap-1 rounded-xl bg-[#F6F6F3] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'quick'}
                onClick={() => {
                  setErrorMsg(null);
                  setMode('quick');
                }}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'quick'
                    ? 'bg-white text-[#111111] shadow-xs'
                    : 'text-[#666666] hover:text-[#111111]'
                }`}
              >
                Quick Split
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'itemized'}
                onClick={() => {
                  setErrorMsg(null);
                  setMode('itemized');
                }}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'itemized'
                    ? 'bg-white text-[#111111] shadow-xs'
                    : 'text-[#666666] hover:text-[#111111]'
                }`}
              >
                Itemized Bill
              </button>
            </div>

            {mode === 'quick' && (
              <div>
                <label
                  htmlFor="quick-amount"
                  className="block text-xs font-medium text-[#666666]"
                >
                  Amount (₹)
                </label>
                <div className="relative mt-1.5">
                  <span className="font-mono-nums pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-medium text-[#666666]">
                    ₹
                  </span>
                  <input
                    id="quick-amount"
                    type="text"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={quickAmountStr}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setQuickAmountStr(e.target.value);
                    }}
                    className="font-mono-nums min-h-[56px] w-full rounded-2xl bg-[#F6F6F3] py-3 pl-10 pr-4 text-2xl font-semibold text-[#111111] placeholder:text-[#C4C1B9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#111111]"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="expense-title"
                className="block text-xs font-medium text-[#666666]"
              >
                Title
              </label>
              <input
                id="expense-title"
                type="text"
                placeholder={
                  mode === 'quick'
                    ? 'e.g., Dinner, Cab, or Groceries'
                    : 'e.g., Blinkit Weekly Groceries'
                }
                value={title}
                onChange={(e) => {
                  setErrorMsg(null);
                  setTitle(e.target.value);
                }}
                className="mt-1.5 min-h-[46px] w-full rounded-xl bg-[#F6F6F3] px-3.5 py-2 text-sm text-[#111111] placeholder:text-[#999999] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#111111]"
              />
              {!editingExpense && title.trim() === '' && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {TITLE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setTitle(preset);
                      }}
                      className="min-h-[34px] rounded-lg bg-[#F6F6F3] px-2.5 text-[11px] font-medium text-[#555555] transition-colors hover:bg-[#ECEAE4] hover:text-[#111111]"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="text-xs font-medium text-[#666666]">Paid by</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {members.map((member) => {
                  const active = paidBy === member.id;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => setPaidBy(member.id)}
                      aria-pressed={active}
                      className={`min-h-[42px] whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-[#111111] text-white'
                          : 'bg-[#F6F6F3] text-[#111111] hover:bg-[#ECEAE4]'
                      }`}
                    >
                      {member.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {mode === 'quick' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#666666]">
                    Split between
                  </p>
                  <div
                    role="tablist"
                    aria-label="Split method"
                    className="inline-flex rounded-lg bg-[#F6F6F3] p-0.5"
                  >
                    {(
                      [
                        { id: 'equal', label: 'Equal' },
                        { id: 'exact', label: 'Exact ₹' },
                        { id: 'shares', label: 'Shares' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="tab"
                        aria-selected={splitMethod === opt.id}
                        onClick={() => {
                          setErrorMsg(null);
                          setSplitMethod(opt.id);
                        }}
                        className={`min-h-[32px] whitespace-nowrap rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                          splitMethod === opt.id
                            ? 'bg-white text-[#111111] shadow-xs'
                            : 'text-[#666666] hover:text-[#111111]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={toggleQuickAll}
                    aria-pressed={isAllQuickSelected}
                    className={`min-h-[42px] whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                      isAllQuickSelected
                        ? 'bg-[#111111] text-white'
                        : 'bg-[#F6F6F3] text-[#111111] hover:bg-[#ECEAE4]'
                    }`}
                  >
                    All
                  </button>
                  {members.map((member) => {
                    const selected = quickSharedBy.includes(member.id);
                    return (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => toggleQuickMember(member.id)}
                        aria-pressed={selected}
                        className={`min-h-[42px] whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                          selected
                            ? 'bg-[#111111] text-white'
                            : 'bg-[#F6F6F3] text-[#666666] hover:bg-[#ECEAE4] hover:text-[#111111]'
                        }`}
                      >
                        {member.name}
                      </button>
                    );
                  })}
                </div>

                {splitMethod === 'equal' && (
                  <p
                    data-testid="quick-split-breakdown"
                    className="font-mono-nums text-xs text-[#666666]"
                  >
                    {quickSharedBy.length > 0 && quickTotalPaise > 0
                      ? `Split ${quickSharedBy.length} ${
                          quickSharedBy.length === 1 ? 'way' : 'ways'
                        } · ${formatINR(quickPerPersonPaise)} / person`
                      : quickSharedBy.length === 0
                      ? 'Select at least 1 member above'
                      : `Split ${quickSharedBy.length} ${
                          quickSharedBy.length === 1 ? 'way' : 'ways'
                        } · Payer need not be included`}
                  </p>
                )}

                {splitMethod === 'exact' && quickSharedBy.length > 0 && (
                  <div className="space-y-2 rounded-2xl bg-[#F6F6F3] p-3.5">
                    <div className="divide-y divide-[#E7E5DF]">
                      {members
                        .filter((m) => quickSharedBy.includes(m.id))
                        .map((member) => (
                          <div
                            key={member.id}
                            className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                          >
                            <span className="truncate text-xs font-medium text-[#111111]">
                              {member.name}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {exactRemainingPaise > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAutoFillExactRemaining(member.id)
                                  }
                                  className="min-h-[34px] rounded-lg bg-white px-2 text-[11px] font-medium text-[#555555] hover:text-[#111111]"
                                >
                                  +{formatINR(exactRemainingPaise)}
                                </button>
                              )}
                              <div className="relative w-28">
                                <span className="font-mono-nums pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[#666666]">
                                  ₹
                                </span>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  aria-label={`Exact share for ${member.name}`}
                                  placeholder="0"
                                  value={exactInputs[member.id] ?? ''}
                                  onChange={(e) => {
                                    setErrorMsg(null);
                                    const val = e.target.value;
                                    setExactInputs((prev) => ({
                                      ...prev,
                                      [member.id]: val,
                                    }));
                                  }}
                                  className="font-mono-nums min-h-[40px] w-full rounded-xl bg-white py-1.5 pl-6 pr-2.5 text-right text-xs font-semibold text-[#111111] focus:outline-none focus:ring-1 focus:ring-[#111111]"
                                />
                              </div>
                            </div>
                          </div>
                        ))}
                    </div>
                    <p
                      data-testid="quick-split-breakdown"
                      className={`font-mono-nums border-t border-[#E7E5DF] pt-2 text-xs font-medium ${
                        quickTotalPaise > 0 && exactRemainingPaise === 0
                          ? 'text-[#15803D]'
                          : 'text-[#666666]'
                      }`}
                    >
                      {quickTotalPaise === 0
                        ? 'Enter total amount above first'
                        : exactRemainingPaise === 0
                        ? `Exact shares balanced (${formatINR(quickTotalPaise)})`
                        : exactRemainingPaise > 0
                        ? `${formatINR(exactRemainingPaise)} left to assign`
                        : `${formatINR(Math.abs(exactRemainingPaise))} over total`}
                    </p>
                  </div>
                )}

                {splitMethod === 'shares' && quickSharedBy.length > 0 && (
                  <div className="space-y-2 rounded-2xl bg-[#F6F6F3] p-3.5">
                    <div className="divide-y divide-[#E7E5DF]">
                      {members
                        .filter((m) => quickSharedBy.includes(m.id))
                        .map((member) => {
                          const weight = shareWeights[member.id] ?? 1;
                          const previewPaise = sharesPreviewMap[member.id] ?? 0;
                          return (
                            <div
                              key={member.id}
                              className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-medium text-[#111111]">
                                  {member.name}
                                </p>
                                {quickTotalPaise > 0 && (
                                  <p className="font-mono-nums text-[11px] text-[#666666]">
                                    {formatINR(previewPaise)}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Decrease shares for ${member.name}`}
                                  onClick={() => {
                                    setErrorMsg(null);
                                    setShareWeights((prev) => ({
                                      ...prev,
                                      [member.id]: Math.max(
                                        0,
                                        (prev[member.id] ?? 1) - 1
                                      ),
                                    }));
                                  }}
                                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-white text-[#111111] hover:bg-[#ECEAE4]"
                                >
                                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <span className="font-mono-nums w-9 text-center text-xs font-semibold text-[#111111]">
                                  {weight}x
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Increase shares for ${member.name}`}
                                  onClick={() => {
                                    setErrorMsg(null);
                                    setShareWeights((prev) => ({
                                      ...prev,
                                      [member.id]: Math.min(
                                        20,
                                        (prev[member.id] ?? 1) + 1
                                      ),
                                    }));
                                  }}
                                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-white text-[#111111] hover:bg-[#ECEAE4]"
                                >
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                    <p
                      data-testid="quick-split-breakdown"
                      className="font-mono-nums border-t border-[#E7E5DF] pt-2 text-xs text-[#666666]"
                    >
                      {totalSharesCount > 0
                        ? `Total ${totalSharesCount} ${
                            totalSharesCount === 1 ? 'share' : 'shares'
                          }`
                        : 'Assign at least 1 share'}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-[#666666]">
                    Bill Items
                  </p>
                  <button
                    type="button"
                    onClick={handleAddDraftItem}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#F6F6F3] px-3 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#ECEAE4]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add item</span>
                  </button>
                </div>

                <div className="divide-y divide-[#E7E5DF] rounded-2xl bg-[#F6F6F3]">
                  {draftItems.map((item, idx) => {
                    const allSelected = allMemberIds.every((id) =>
                      item.sharedBy.includes(id)
                    );
                    return (
                      <div key={item.id} className="space-y-2.5 p-3.5">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            aria-label={`Item ${idx + 1} name`}
                            placeholder={`Item ${idx + 1} (e.g., Paneer)`}
                            value={item.name}
                            onChange={(e) =>
                              updateDraftItem(item.id, { name: e.target.value })
                            }
                            className="min-h-[42px] min-w-0 flex-1 rounded-xl bg-white px-3 py-1.5 text-xs text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-1 focus:ring-[#111111]"
                          />
                          <div className="relative w-24 shrink-0">
                            <span className="font-mono-nums pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[#666666]">
                              ₹
                            </span>
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Item ${idx + 1} price`}
                              placeholder="0"
                              value={item.amountStr}
                              onChange={(e) =>
                                updateDraftItem(item.id, {
                                  amountStr: e.target.value,
                                })
                              }
                              className="font-mono-nums min-h-[42px] w-full rounded-xl bg-white py-1.5 pl-6 pr-2 text-right text-xs font-medium text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-1 focus:ring-[#111111]"
                            />
                          </div>
                          {draftItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveDraftItem(item.id)}
                              aria-label={`Remove item ${idx + 1}`}
                              className="inline-flex min-h-[42px] min-w-[38px] items-center justify-center rounded-xl text-[#666666] hover:text-[#B91C1C]"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleItemAll(item.id)}
                            aria-pressed={allSelected}
                            className={`min-h-[34px] rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              allSelected
                                ? 'bg-[#111111] text-white'
                                : 'bg-white text-[#666666] hover:text-[#111111]'
                            }`}
                          >
                            All
                          </button>
                          {members.map((member) => {
                            const selected = item.sharedBy.includes(member.id);
                            return (
                              <button
                                key={member.id}
                                type="button"
                                onClick={() =>
                                  toggleItemMember(item.id, member.id)
                                }
                                aria-pressed={selected}
                                className={`min-h-[34px] rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                  selected
                                    ? 'bg-[#111111] text-white'
                                    : 'bg-white text-[#666666] hover:text-[#111111]'
                                }`}
                              >
                                {member.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="rounded-2xl bg-[#F6F6F3] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="delivery-fee-input"
                      className="text-xs font-medium text-[#111111]"
                    >
                      Delivery / Taxes / Packaging (₹)
                    </label>
                    <div className="relative w-28 shrink-0">
                      <span className="font-mono-nums pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[#666666]">
                        ₹
                      </span>
                      <input
                        id="delivery-fee-input"
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={feeAmountStr}
                        onChange={(e) => {
                          setErrorMsg(null);
                          setFeeAmountStr(e.target.value);
                        }}
                        className="font-mono-nums min-h-[40px] w-full rounded-xl bg-white py-1.5 pl-6 pr-2.5 text-right text-xs font-medium text-[#111111] focus:outline-none focus:ring-1 focus:ring-[#111111]"
                      />
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#666666]">
                      Fee split rule
                    </span>
                    <div className="flex gap-1 rounded-lg bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => setFeeSplitMode('proportional')}
                        aria-pressed={feeSplitMode === 'proportional'}
                        className={`min-h-[30px] rounded-md px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          feeSplitMode === 'proportional'
                            ? 'bg-[#111111] text-white'
                            : 'text-[#666666] hover:text-[#111111]'
                        }`}
                      >
                        Proportional
                      </button>
                      <button
                        type="button"
                        onClick={() => setFeeSplitMode('equal')}
                        aria-pressed={feeSplitMode === 'equal'}
                        className={`min-h-[30px] rounded-md px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          feeSplitMode === 'equal'
                            ? 'bg-[#111111] text-white'
                            : 'text-[#666666] hover:text-[#111111]'
                        }`}
                      >
                        Equal
                      </button>
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#E7E5DF] pt-3 text-xs">
                  <div className="flex items-center justify-between font-semibold text-[#111111]">
                    <span>Bill total</span>
                    <span className="font-mono-nums">
                      {formatINR(itemizedTotalPaise)}
                    </span>
                  </div>
                  {Object.keys(itemizedPreviewShares).length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#666666]">
                      {members.map((m) => {
                        const share = itemizedPreviewShares[m.id] ?? 0;
                        if (share <= 0) return null;
                        return (
                          <span key={m.id}>
                            {m.name}:{' '}
                            <strong className="font-mono-nums font-medium text-[#111111]">
                              {formatINR(share)}
                            </strong>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {errorMsg && (
              <p
                role="alert"
                className="rounded-xl bg-[#FEE2E2]/60 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
              >
                {errorMsg}
              </p>
            )}
          </div>

          <div className="border-t border-[#E7E5DF] bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <button
              type="submit"
              className="min-h-[48px] w-full rounded-xl bg-[#111111] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              {editingExpense ? 'Save Changes' : 'Save Expense'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
