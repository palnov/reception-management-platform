'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import {
    SlidersHorizontal,
    Save,
    RotateCcw,
    Edit3,
    Download,
    FileArchive,
    Plus,
    Trash2,
    CheckCircle2,
    Calculator,
    Loader2,
    X,
    Sparkles,
} from 'lucide-react';
import {
    applyExportTemplateToPayslip,
    computeSalesBaseForBonus,
    DEFAULT_EXPORT_TEMPLATE_CONFIG,
    recalculatePayslipTotals,
    reconcilePayslipToAccountant,
    roundMoney,
    STANDARD_PAYSLIP_ROW_META,
    type ExportTemplateConfig,
    type PayslipDocumentData,
    type PayslipLineItem,
} from '@/lib/payslip-builder';

interface PayslipExportStudioProps {
    month: string;
    includeDismissed: boolean;
    onStatus: (status: { type: 'success' | 'error'; message: string } | null) => void;
}

function formatRub(val: number): string {
    return val.toLocaleString('ru-RU', {
        minimumFractionDigits: Number.isInteger(val) ? 0 : 2,
        maximumFractionDigits: 2,
    });
}

export function PayslipExportStudio({
    month,
    includeDismissed,
    onStatus,
}: PayslipExportStudioProps) {
    const [rawDocs, setRawDocs] = useState<PayslipDocumentData[]>([]);
    const [config, setConfig] = useState<ExportTemplateConfig>(DEFAULT_EXPORT_TEMPLATE_CONFIG);
    const [isClosed, setIsClosed] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isSavingTemplate, setIsSavingTemplate] = useState(false);
    const [isSavingSnapshots, setIsSavingSnapshots] = useState(false);
    const [isExportingZip, setIsExportingZip] = useState(false);
    const [exportingEmpId, setExportingEmpId] = useState<string | null>(null);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [dirtyIds, setDirtyIds] = useState<Set<string>>(new Set());
    const [showSettings, setShowSettings] = useState(false);
    const [showBulkAdd, setShowBulkAdd] = useState(false);
    const [bulkLabel, setBulkLabel] = useState('');
    const [bulkBase, setBulkBase] = useState('');
    const [bulkAmount, setBulkAmount] = useState('');

    // Single-employee editor modal
    const [editingDocId, setEditingDocId] = useState<string | null>(null);
    const [reconcileBaseInput, setReconcileBaseInput] = useState('');
    const [reconcileKpiInput, setReconcileKpiInput] = useState('');

    const loadPreview = useCallback(async (ignoreSnapshots = false) => {
        setIsLoading(true);
        try {
            const url = `/api/reports/preview?month=${encodeURIComponent(month)}&includeDismissed=${includeDismissed ? 'true' : 'false'}${ignoreSnapshots ? '&ignoreSnapshots=true' : ''}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error('Preview load failed');
            const data = await res.json();
            const payslips: PayslipDocumentData[] = Array.isArray(data.payslips) ? data.payslips : [];
            setRawDocs(payslips);
            if (data.template?.config) {
                setConfig(data.template.config);
            }
            setIsClosed(Boolean(data.isClosed));
            setSelectedIds(new Set(payslips.map((d) => d.employeeId)));
            setDirtyIds(new Set());
        } catch (err) {
            console.error(err);
            onStatus({ type: 'error', message: 'Не удалось загрузить предпросмотр расчётных листков.' });
        } finally {
            setIsLoading(false);
        }
    }, [month, includeDismissed, onStatus]);

    useEffect(() => {
        void loadPreview(false);
    }, [loadPreview]);

    const effectiveDocs = useMemo(
        () => rawDocs.map((doc) => applyExportTemplateToPayslip(doc, config)),
        [rawDocs, config]
    );

    const editingDoc = useMemo(
        () => rawDocs.find((d) => d.employeeId === editingDocId) || null,
        [rawDocs, editingDocId]
    );

    const openEditor = (doc: PayslipDocumentData) => {
        const totals = recalculatePayslipTotals(doc.items, config.includeHiddenInTotal);
        setEditingDocId(doc.employeeId);
        setReconcileBaseInput(String(totals.basePay));
        setReconcileKpiInput(String(totals.kpiTotal));
    };

    const updateDoc = (employeeId: string, updater: (doc: PayslipDocumentData) => PayslipDocumentData) => {
        setRawDocs((prev) => prev.map((d) => (d.employeeId === employeeId ? updater(d) : d)));
        setDirtyIds((prev) => {
            const next = new Set(prev);
            next.add(employeeId);
            return next;
        });
    };

    const toggleHiddenKey = (key: string) => {
        setConfig((prev) => {
            const exists = prev.hiddenKeys.includes(key);
            return {
                ...prev,
                hiddenKeys: exists ? prev.hiddenKeys.filter((k) => k !== key) : [...prev.hiddenKeys, key],
            };
        });
    };

    const handleSaveTemplate = async () => {
        setIsSavingTemplate(true);
        onStatus(null);
        try {
            const res = await fetch('/api/reports/templates', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    reportType: 'SALARY_SLIP',
                    name: 'Стандартный шаблон',
                    config,
                }),
            });
            if (!res.ok) throw new Error();
            onStatus({ type: 'success', message: 'Шаблон настроек экспорта сохранён по умолчанию.' });
        } catch {
            onStatus({ type: 'error', message: 'Не удалось сохранить шаблон настроек.' });
        } finally {
            setIsSavingTemplate(false);
        }
    };

    const handleSaveSnapshots = async (onlyIds?: string[]) => {
        const docsToSave = onlyIds
            ? effectiveDocs.filter((d) => onlyIds.includes(d.employeeId))
            : effectiveDocs.filter((d) => selectedIds.has(d.employeeId));
        if (docsToSave.length === 0) return;

        setIsSavingSnapshots(true);
        onStatus(null);
        try {
            const res = await fetch('/api/reports/snapshots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'save',
                    month,
                    documents: docsToSave.map((d) => ({
                        ...d,
                        source: dirtyIds.has(d.employeeId) ? 'MANUAL' : d.source,
                    })),
                }),
            });
            if (!res.ok) throw new Error();
            setDirtyIds((prev) => {
                const next = new Set(prev);
                docsToSave.forEach((d) => next.delete(d.employeeId));
                return next;
            });
            onStatus({ type: 'success', message: `Сохранено снимков расчёток: ${docsToSave.length}.` });
        } catch {
            onStatus({ type: 'error', message: 'Не удалось сохранить снимки расчёток.' });
        } finally {
            setIsSavingSnapshots(false);
        }
    };

    const handleResetMonthSnapshots = async () => {
        if (!window.confirm(`Пересчитать все расчётки за ${month} заново из текущих смен и KPI? Сохранённые снимки за этот месяц будут сброшены.`)) {
            return;
        }
        onStatus(null);
        try {
            const res = await fetch('/api/reports/snapshots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'reset', month }),
            });
            if (!res.ok) throw new Error();
            await loadPreview(true);
            onStatus({ type: 'success', message: 'Снимки сброшены, расчёт пересобран из базы.' });
        } catch {
            onStatus({ type: 'error', message: 'Не удалось сбросить снимки.' });
        }
    };

    const handleBulkAddLine = () => {
        const label = bulkLabel.trim();
        const amount = Number(bulkAmount.replace(',', '.'));
        if (!label || !Number.isFinite(amount)) {
            onStatus({ type: 'error', message: 'Укажите название строки и корректную сумму.' });
            return;
        }
        const key = `custom_${Date.now()}`;
        const newItem: PayslipLineItem = {
            key,
            label,
            baseText: bulkBase.trim() || '-',
            amount: roundMoney(amount),
            visible: true,
            isCustom: true,
        };
        setRawDocs((prev) =>
            prev.map((doc) => {
                if (!selectedIds.has(doc.employeeId)) return doc;
                const items = [...doc.items, { ...newItem }];
                const totals = recalculatePayslipTotals(items, config.includeHiddenInTotal);
                return { ...doc, ...totals, items, source: 'MANUAL' };
            })
        );
        setDirtyIds((prev) => {
            const next = new Set(prev);
            selectedIds.forEach((id) => next.add(id));
            return next;
        });
        setBulkLabel('');
        setBulkBase('');
        setBulkAmount('');
        setShowBulkAdd(false);
        onStatus({ type: 'success', message: `Строка «${label}» добавлена для выбранных сотрудников (${selectedIds.size}).` });
    };

    const handleExportSingle = async (doc: PayslipDocumentData) => {
        setExportingEmpId(doc.employeeId);
        onStatus(null);
        try {
            const date = `${month}-01`;
            const res = await fetch('/api/reports/excel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    date,
                    type: 'SALARY_SLIP',
                    employeeId: doc.employeeId,
                    templateConfig: config,
                    customDocument: doc,
                }),
            });
            if (!res.ok) throw new Error();
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Расчетный_лист_${doc.employeeName.replace(/\s+/g, '_')}_${month}.xlsx`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
            onStatus({ type: 'success', message: `Расчётный лист для ${doc.employeeName} скачан.` });
        } catch {
            onStatus({ type: 'error', message: 'Ошибка при выгрузке расчётного листа.' });
        } finally {
            setExportingEmpId(null);
        }
    };

    const handleExportSelectedZip = async () => {
        const docsToExport = effectiveDocs.filter((d) => selectedIds.has(d.employeeId));
        if (docsToExport.length === 0) {
            onStatus({ type: 'error', message: 'Выберите хотя бы одного сотрудника для выгрузки.' });
            return;
        }
        setIsExportingZip(true);
        onStatus(null);
        try {
            const date = `${month}-01`;
            const res = await fetch('/api/reports/batch-zip', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    date,
                    type: 'SALARY_SLIP',
                    templateConfig: config,
                    customDocuments: docsToExport,
                }),
            });
            if (!res.ok) throw new Error();
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Расчетные_листы_${month}.zip`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
            onStatus({ type: 'success', message: `ZIP-архив сформирован (${docsToExport.length} расчёток).` });
        } catch {
            onStatus({ type: 'error', message: 'Ошибка при формировании ZIP-архива.' });
        } finally {
            setIsExportingZip(false);
        }
    };

    const allSelected = effectiveDocs.length > 0 && selectedIds.size === effectiveDocs.length;

    const toggleSelectAll = () => {
        if (allSelected) {
            setSelectedIds(new Set());
        } else {
            setSelectedIds(new Set(effectiveDocs.map((d) => d.employeeId)));
        }
    };

    const toggleSelectOne = (empId: string) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(empId)) next.delete(empId);
            else next.add(empId);
            return next;
        });
    };

    const applyAccountantReconcile = () => {
        if (!editingDoc) return;
        const targetBase = Number(reconcileBaseInput.replace(',', '.'));
        const targetKpi = Number(reconcileKpiInput.replace(',', '.'));
        if (!Number.isFinite(targetBase) || !Number.isFinite(targetKpi)) {
            onStatus({ type: 'error', message: 'Введите корректные числа для сверки с бухгалтерией.' });
            return;
        }
        updateDoc(editingDoc.employeeId, (doc) =>
            reconcilePayslipToAccountant(doc, {
                basePay: targetBase,
                kpiTotal: targetKpi,
            })
        );
    };

    return (
        <div className="mt-7 border-t border-zinc-200 pt-6 space-y-5">
            {/* Header & Toolbar */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <div className="flex items-center gap-2.5">
                        <h3 className="text-lg font-black text-zinc-950">Предпросмотр и настройка расчёток</h3>
                        {isClosed && (
                            <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-bold text-zinc-600">
                                Месяц закрыт
                            </span>
                        )}
                        {dirtyIds.size > 0 && (
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                                Несохранённые правки: {dirtyIds.size}
                            </span>
                        )}
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                        Всё, что вы видите и правите здесь, один-в-один попадёт в Excel и ZIP.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setShowSettings((v) => !v)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${showSettings ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'}`}
                    >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Настройки строк
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowBulkAdd((v) => !v)}
                        disabled={selectedIds.size === 0}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-bold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                    >
                        <Plus className="h-3.5 w-3.5" />
                        Массово добавить строку
                    </button>
                    <button
                        type="button"
                        onClick={() => handleSaveSnapshots()}
                        disabled={isSavingSnapshots || selectedIds.size === 0}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                        {isSavingSnapshots ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                        Сохранить снимки
                    </button>
                    <button
                        type="button"
                        onClick={handleResetMonthSnapshots}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-bold text-zinc-600 hover:bg-zinc-50"
                        title="Пересчитать месяц заново из смен и KPI"
                    >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Пересчитать
                    </button>
                    <button
                        type="button"
                        onClick={handleExportSelectedZip}
                        disabled={isExportingZip || selectedIds.size === 0}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-950 px-3.5 py-2 text-xs font-bold text-white hover:bg-zinc-800 disabled:opacity-50"
                    >
                        {isExportingZip ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileArchive className="h-3.5 w-3.5" />}
                        ZIP выбранных ({selectedIds.size})
                    </button>
                </div>
            </div>

            {/* Template Settings Panel */}
            {showSettings && (
                <div className="rounded-2xl border border-blue-100 bg-blue-50/40 p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-bold text-zinc-900">Настройки вывода строк и шаблона</div>
                        <button
                            type="button"
                            onClick={handleSaveTemplate}
                            disabled={isSavingTemplate}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
                        >
                            {isSavingTemplate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                            Сохранить шаблон по умолчанию
                        </button>
                    </div>

                    <div className="grid gap-4 md:grid-cols-3">
                        <div className="space-y-1.5">
                            <label className="block text-xs font-bold text-zinc-600">Режим «Дозапись»</label>
                            <select
                                value={config.additionalEntryMode}
                                onChange={(e) =>
                                    setConfig((prev) => ({
                                        ...prev,
                                        additionalEntryMode: e.target.value as ExportTemplateConfig['additionalEntryMode'],
                                    }))
                                }
                                className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800"
                            >
                                <option value="merge_into_sales">Переложить в «% от продаж» (база 7%)</option>
                                <option value="hide">Не показывать</option>
                                <option value="show_row">Показывать отдельной строкой</option>
                            </select>
                        </div>

                        <div className="space-y-1.5">
                            <label className="block text-xs font-bold text-zinc-600">Сумма в шапке «К выплате»</label>
                            <select
                                value={config.headerTotalMode}
                                onChange={(e) =>
                                    setConfig((prev) => ({
                                        ...prev,
                                        headerTotalMode: e.target.value === 'net' ? 'net' : 'gross',
                                    }))
                                }
                                className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800"
                            >
                                <option value="gross">Без вычета налога (всего начислено)</option>
                                <option value="net">За вычетом 13% НДФЛ</option>
                            </select>
                        </div>

                        <div className="flex flex-col justify-center gap-2 pt-2">
                            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
                                <input
                                    type="checkbox"
                                    checked={config.hideZeroRows}
                                    onChange={(e) => setConfig((prev) => ({ ...prev, hideZeroRows: e.target.checked }))}
                                    className="h-3.5 w-3.5 accent-blue-600"
                                />
                                Скрывать пустые (нулевые) строки
                            </label>
                            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
                                <input
                                    type="checkbox"
                                    checked={config.includeHiddenInTotal}
                                    onChange={(e) => setConfig((prev) => ({ ...prev, includeHiddenInTotal: e.target.checked }))}
                                    className="h-3.5 w-3.5 accent-blue-600"
                                />
                                Учитывать скрытые строки в «Итого»
                            </label>
                        </div>
                    </div>

                    <div>
                        <div className="mb-2 text-xs font-bold text-zinc-600">Видимые строки в расчётном листе:</div>
                        <div className="flex flex-wrap gap-2">
                            {STANDARD_PAYSLIP_ROW_META.filter((m) => m.key !== 'additional_entry').map((meta) => {
                                const visible = !config.hiddenKeys.includes(meta.key);
                                return (
                                    <button
                                        key={meta.key}
                                        type="button"
                                        disabled={meta.key === 'base_pay'}
                                        onClick={() => toggleHiddenKey(meta.key)}
                                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${visible ? 'border-blue-200 bg-white text-zinc-800' : 'border-zinc-200 bg-zinc-100 text-zinc-400 line-through'} ${meta.key === 'base_pay' ? 'opacity-70 cursor-not-allowed' : ''}`}
                                    >
                                        {meta.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}

            {/* Bulk Add Custom Line Panel */}
            {showBulkAdd && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 flex flex-wrap items-end gap-3">
                    <div className="flex-1 min-w-[180px]">
                        <label className="block text-xs font-bold text-zinc-700 mb-1">Название строки</label>
                        <input
                            type="text"
                            value={bulkLabel}
                            onChange={(e) => setBulkLabel(e.target.value)}
                            placeholder="Например: Разовая премия"
                            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs"
                        />
                    </div>
                    <div className="w-40">
                        <label className="block text-xs font-bold text-zinc-700 mb-1">Расчётная база</label>
                        <input
                            type="text"
                            value={bulkBase}
                            onChange={(e) => setBulkBase(e.target.value)}
                            placeholder="Напр.: 1 раз"
                            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs"
                        />
                    </div>
                    <div className="w-32">
                        <label className="block text-xs font-bold text-zinc-700 mb-1">Сумма (₽)</label>
                        <input
                            type="number"
                            step="0.01"
                            value={bulkAmount}
                            onChange={(e) => setBulkAmount(e.target.value)}
                            placeholder="1000"
                            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={handleBulkAddLine}
                        className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
                    >
                        Добавить ({selectedIds.size})
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowBulkAdd(false)}
                        className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-bold text-zinc-600 hover:bg-zinc-50"
                    >
                        Отмена
                    </button>
                </div>
            )}

            {/* Preview Table */}
            <div className="overflow-x-auto rounded-2xl border border-zinc-200">
                <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-50 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                        <tr>
                            <th className="w-9 px-3 py-3 text-center">
                                <input
                                    type="checkbox"
                                    checked={allSelected}
                                    onChange={toggleSelectAll}
                                    className="h-3.5 w-3.5 accent-blue-600"
                                    aria-label="Выбрать всех сотрудников"
                                />
                            </th>
                            <th className="px-3 py-3">Сотрудник</th>
                            <th className="px-3 py-3">Должность</th>
                            <th className="px-3 py-3 text-right">Оклад по часам</th>
                            <th className="px-3 py-3 text-right">Доплата KPI</th>
                            <th className="px-3 py-3 text-right">Итого</th>
                            <th className="px-3 py-3 text-center">Источник</th>
                            <th className="px-3 py-3 text-right">Действия</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 bg-white">
                        {isLoading ? (
                            <tr>
                                <td colSpan={8} className="px-4 py-8 text-center text-zinc-400">
                                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-blue-600" />
                                </td>
                            </tr>
                        ) : effectiveDocs.length === 0 ? (
                            <tr>
                                <td colSpan={8} className="px-4 py-8 text-center text-zinc-400">
                                    За выбранный месяц нет расчётных данных.
                                </td>
                            </tr>
                        ) : (
                            effectiveDocs.map((doc) => {
                                const isChecked = selectedIds.has(doc.employeeId);
                                const isDirty = dirtyIds.has(doc.employeeId);
                                const totals = recalculatePayslipTotals(doc.items, config.includeHiddenInTotal);
                                const headerTotal = config.headerTotalMode === 'net' ? totals.toPay : totals.totalAccrued;

                                return (
                                    <tr key={doc.employeeId} className={`hover:bg-zinc-50/80 ${isDirty ? 'bg-amber-50/30' : ''}`}>
                                        <td className="px-3 py-2.5 text-center">
                                            <input
                                                type="checkbox"
                                                checked={isChecked}
                                                onChange={() => toggleSelectOne(doc.employeeId)}
                                                className="h-3.5 w-3.5 accent-blue-600"
                                            />
                                        </td>
                                        <td className="px-3 py-2.5 font-bold text-zinc-900">
                                            {doc.employeeName}
                                            {isDirty && <span className="ml-1.5 text-[10px] font-bold text-amber-600">• изм.</span>}
                                        </td>
                                        <td className="px-3 py-2.5 text-zinc-500">{doc.employeePosition}</td>
                                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-zinc-700">
                                            {formatRub(totals.basePay)} ₽
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-emerald-700">
                                            +{formatRub(totals.kpiTotal)} ₽
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-mono font-black text-zinc-950">
                                            {formatRub(headerTotal)} ₽
                                        </td>
                                        <td className="px-3 py-2.5 text-center">
                                            {doc.source === 'ACCOUNTANT_RECONCILED' ? (
                                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                                    <CheckCircle2 className="h-3 w-3" /> 1С
                                                </span>
                                            ) : doc.source === 'MANUAL' ? (
                                                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                                                    Вручную
                                                </span>
                                            ) : (
                                                <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-500">
                                                    Авто
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-3 py-2.5 text-right">
                                            <div className="inline-flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => openEditor(rawDocs.find((d) => d.employeeId === doc.employeeId) || doc)}
                                                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-bold text-zinc-700 hover:border-blue-300 hover:text-blue-700"
                                                >
                                                    <Edit3 className="h-3 w-3" /> Править
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleExportSingle(doc)}
                                                    disabled={exportingEmpId === doc.employeeId}
                                                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                                                    title="Скачать расчётный лист Excel"
                                                >
                                                    {exportingEmpId === doc.employeeId ? (
                                                        <Loader2 className="h-3 w-3 animate-spin" />
                                                    ) : (
                                                        <Download className="h-3 w-3" />
                                                    )}
                                                    Excel
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {/* Single-Employee Interactive Payslip Editor Modal */}
            {editingDoc && (() => {
                const effectiveEditing = applyExportTemplateToPayslip(editingDoc, config);
                const totals = recalculatePayslipTotals(effectiveEditing.items, config.includeHiddenInTotal);
                const headerAmount = config.headerTotalMode === 'net' ? totals.toPay : totals.totalAccrued;

                return (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm">
                        <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
                            {/* Modal Header */}
                            <div className="flex items-start justify-between gap-4 border-b border-zinc-100 px-6 py-4">
                                <div>
                                    <h4 className="text-lg font-black text-zinc-950">{editingDoc.employeeName}</h4>
                                    <p className="text-xs text-zinc-500">
                                        {editingDoc.employeePosition} · Период {month} · Оклад {formatRub(editingDoc.baseSalary)} ₽
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setEditingDocId(null)}
                                    className="rounded-full p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                                    aria-label="Закрыть редактор"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            </div>

                            {/* Modal Body */}
                            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
                                {/* Quick Reconcile to 1C Accountant */}
                                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                                    <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                                        <Calculator className="h-3.5 w-3.5" />
                                        Быстро приравнять к расчётке бухгалтера (1С)
                                    </div>
                                    <div className="flex flex-wrap items-end gap-2.5">
                                        <div className="w-44">
                                            <label className="block text-[11px] font-semibold text-emerald-800 mb-1">Оплата по окладу (1С)</label>
                                            <input
                                                type="number"
                                                step="0.01"
                                                value={reconcileBaseInput}
                                                onChange={(e) => setReconcileBaseInput(e.target.value)}
                                                className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                                            />
                                        </div>
                                        <div className="w-44">
                                            <label className="block text-[11px] font-semibold text-emerald-800 mb-1">Доплата по KPI (1С)</label>
                                            <input
                                                type="number"
                                                step="0.01"
                                                value={reconcileKpiInput}
                                                onChange={(e) => setReconcileKpiInput(e.target.value)}
                                                className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                                            />
                                        </div>
                                        <button
                                            type="button"
                                            onClick={applyAccountantReconcile}
                                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                                        >
                                            <Sparkles className="h-3.5 w-3.5" />
                                            Сравнять (разница → Продажи 7%)
                                        </button>
                                    </div>
                                </div>

                                {/* Line Items Table */}
                                <div className="overflow-hidden rounded-2xl border border-zinc-200">
                                    <table className="w-full text-xs">
                                        <thead className="bg-zinc-50 text-[11px] font-bold uppercase text-zinc-500">
                                            <tr>
                                                <th className="w-8 px-2 py-2.5 text-center">Пок.</th>
                                                <th className="px-2 py-2.5 text-left">Вид начисления</th>
                                                <th className="w-44 px-2 py-2.5 text-left">Расчётная база</th>
                                                <th className="w-28 px-2 py-2.5 text-right">Сумма (₽)</th>
                                                <th className="w-9 px-2 py-2.5"></th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-zinc-100">
                                            {editingDoc.items.map((item, idx) => (
                                                <tr key={item.key} className={!item.visible ? 'bg-zinc-50 opacity-50' : ''}>
                                                    <td className="px-2 py-2 text-center">
                                                        <input
                                                            type="checkbox"
                                                            checked={item.visible}
                                                            disabled={item.isBasePay}
                                                            onChange={(e) => {
                                                                const checked = e.target.checked;
                                                                updateDoc(editingDoc.employeeId, (doc) => {
                                                                    const items = doc.items.map((it, i) =>
                                                                        i === idx ? { ...it, visible: checked } : it
                                                                    );
                                                                    return { ...doc, items, source: 'MANUAL' };
                                                                });
                                                            }}
                                                            className="h-3.5 w-3.5 accent-blue-600"
                                                        />
                                                    </td>
                                                    <td className="px-2 py-2">
                                                        <input
                                                            type="text"
                                                            value={item.label}
                                                            onChange={(e) => {
                                                                const val = e.target.value;
                                                                updateDoc(editingDoc.employeeId, (doc) => {
                                                                    const items = doc.items.map((it, i) =>
                                                                        i === idx ? { ...it, label: val } : it
                                                                    );
                                                                    return { ...doc, items, source: 'MANUAL' };
                                                                });
                                                            }}
                                                            className="w-full rounded border border-transparent px-1.5 py-1 hover:border-zinc-200 focus:border-blue-400 focus:bg-white"
                                                        />
                                                    </td>
                                                    <td className="px-2 py-2">
                                                        <div className="flex items-center gap-1">
                                                            <input
                                                                type="text"
                                                                value={item.baseText}
                                                                onChange={(e) => {
                                                                    const val = e.target.value;
                                                                    updateDoc(editingDoc.employeeId, (doc) => {
                                                                        const items = doc.items.map((it, i) =>
                                                                            i === idx ? { ...it, baseText: val } : it
                                                                        );
                                                                        return { ...doc, items, source: 'MANUAL' };
                                                                    });
                                                                }}
                                                                className="w-full rounded border border-zinc-200 px-1.5 py-1 text-center"
                                                            />
                                                            {item.key === 'sales' && (
                                                                <button
                                                                    type="button"
                                                                    title="Пересчитать расчётную базу так, чтобы начисленная сумма была ровно 7%"
                                                                    onClick={() => {
                                                                        updateDoc(editingDoc.employeeId, (doc) => {
                                                                            const items = doc.items.map((it, i) =>
                                                                                i === idx
                                                                                    ? { ...it, baseText: String(computeSalesBaseForBonus(it.amount)) }
                                                                                    : it
                                                                            );
                                                                            return { ...doc, items, source: 'MANUAL' };
                                                                        });
                                                                    }}
                                                                    className="shrink-0 rounded bg-blue-50 px-1.5 py-1 text-[10px] font-bold text-blue-700 hover:bg-blue-100"
                                                                >
                                                                    7%
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="px-2 py-2">
                                                        <input
                                                            type="number"
                                                            step="0.01"
                                                            value={item.amount}
                                                            onChange={(e) => {
                                                                const num = Number(e.target.value);
                                                                updateDoc(editingDoc.employeeId, (doc) => {
                                                                    const items = doc.items.map((it, i) => {
                                                                        if (i !== idx) return it;
                                                                        const nextAmt = Number.isFinite(num) ? roundMoney(num) : 0;
                                                                        const nextBase = it.key === 'sales'
                                                                            ? String(computeSalesBaseForBonus(nextAmt))
                                                                            : it.baseText;
                                                                        return { ...it, amount: nextAmt, baseText: nextBase };
                                                                    });
                                                                    return { ...doc, items, source: 'MANUAL' };
                                                                });
                                                            }}
                                                            className="w-full rounded border border-zinc-200 px-2 py-1 text-right font-mono font-semibold"
                                                        />
                                                    </td>
                                                    <td className="px-2 py-2 text-center">
                                                        {item.isCustom && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    updateDoc(editingDoc.employeeId, (doc) => ({
                                                                        ...doc,
                                                                        items: doc.items.filter((_, i) => i !== idx),
                                                                        source: 'MANUAL',
                                                                    }));
                                                                }}
                                                                className="rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                                                                title="Удалить строку"
                                                            >
                                                                <Trash2 className="h-3.5 w-3.5" />
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => {
                                        updateDoc(editingDoc.employeeId, (doc) => ({
                                            ...doc,
                                            items: [
                                                ...doc.items,
                                                {
                                                    key: `custom_${Date.now()}`,
                                                    label: 'Дополнительное начисление',
                                                    baseText: '-',
                                                    amount: 0,
                                                    visible: true,
                                                    isCustom: true,
                                                },
                                            ],
                                            source: 'MANUAL',
                                        }));
                                    }}
                                    className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-zinc-300 px-3 py-1.5 text-xs font-bold text-zinc-600 hover:border-blue-400 hover:text-blue-700"
                                >
                                    <Plus className="h-3.5 w-3.5" /> Добавить строку
                                </button>
                            </div>

                            {/* Modal Footer */}
                            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 bg-zinc-50 px-6 py-4">
                                <div className="flex flex-wrap items-center gap-4 text-xs">
                                    <div>
                                        <span className="text-zinc-500">Оклад: </span>
                                        <span className="font-mono font-bold text-zinc-900">{formatRub(totals.basePay)} ₽</span>
                                    </div>
                                    <div>
                                        <span className="text-zinc-500">KPI: </span>
                                        <span className="font-mono font-bold text-emerald-700">{formatRub(totals.kpiTotal)} ₽</span>
                                    </div>
                                    <div>
                                        <span className="text-zinc-500">Итого ({config.headerTotalMode === 'net' ? 'с −13%' : 'без НДФЛ'}): </span>
                                        <span className="font-mono text-sm font-black text-zinc-950">{formatRub(headerAmount)} ₽</span>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => handleSaveSnapshots([editingDoc.employeeId])}
                                        disabled={isSavingSnapshots}
                                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                                    >
                                        <Save className="h-3.5 w-3.5" /> Сохранить снимок
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleExportSingle(effectiveEditing)}
                                        className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700"
                                    >
                                        <Download className="h-3.5 w-3.5" /> Скачать Excel
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}
