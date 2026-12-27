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
    Loader2,
    X,
    ArrowRight,
    EyeOff,
} from 'lucide-react';
import {
    applyExportTemplateToPayslip,
    computeSalesBaseForBonus,
    DEFAULT_EXPORT_TEMPLATE_CONFIG,
    recalculatePayslipTotals,
    roundMoney,
    STANDARD_PAYSLIP_ROW_META,
    type ExportTemplateConfig,
    type PayslipBaseRecalcMode,
    type PayslipDocumentData,
    type PayslipLineItem,
    type PayslipMetricAction,
    type PayslipMetricRule,
} from '@/lib/payslip-builder';

interface PayslipExportStudioProps {
    month: string;
    includeDismissed: boolean;
    onStatus: (status: { type: 'success' | 'error'; message: string } | null) => void;
}

const CONFIGURABLE_METRICS = STANDARD_PAYSLIP_ROW_META.filter((m) => m.key !== 'base_pay');
const METRIC_LABEL_BY_KEY = new Map(STANDARD_PAYSLIP_ROW_META.map((m) => [m.key, m.label]));

function formatRub(val: number): string {
    return val.toLocaleString('ru-RU', {
        minimumFractionDigits: Number.isInteger(val) ? 0 : 2,
        maximumFractionDigits: 2,
    });
}

function getEffectiveMetricRule(config: ExportTemplateConfig, key: string): PayslipMetricRule {
    return config.metricRules?.[key] ?? { action: 'show' };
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

    const activeRuleBadges = useMemo(() => {
        const list: Array<{ key: string; label: string; rule: PayslipMetricRule }> = [];
        for (const meta of CONFIGURABLE_METRICS) {
            const rule = getEffectiveMetricRule(config, meta.key);
            if (rule.action === 'redirect' || rule.action === 'hide') {
                list.push({ key: meta.key, label: meta.label, rule });
            }
        }
        return list;
    }, [config]);

    const hasManualOverrides = useMemo(
        () => rawDocs.some((doc) => doc.source === 'MANUAL'),
        [rawDocs]
    );

    const editingDoc = useMemo(() => {
        if (!editingDocId) return null;
        const raw = rawDocs.find((d) => d.employeeId === editingDocId);
        if (!raw) return null;
        return raw.source === 'MANUAL' ? raw : applyExportTemplateToPayslip(raw, config);
    }, [rawDocs, editingDocId, config]);

    const openEditor = (employeeId: string) => {
        setEditingDocId(employeeId);
    };

    const updateDoc = (employeeId: string, updater: (doc: PayslipDocumentData) => PayslipDocumentData) => {
        setRawDocs((prev) =>
            prev.map((d) => {
                if (d.employeeId !== employeeId) return d;
                const materialized = d.source === 'MANUAL' ? d : applyExportTemplateToPayslip(d, config);
                return updater(materialized);
            })
        );
        setDirtyIds((prev) => {
            const next = new Set(prev);
            next.add(employeeId);
            return next;
        });
    };

    const setMetricRule = (key: string, nextRule: PayslipMetricRule) => {
        setConfig((prev) => {
            const metricRules = { ...(prev.metricRules || {}) };
            if (nextRule.action === 'show') {
                delete metricRules[key];
            } else {
                metricRules[key] = nextRule;
            }
            return { ...prev, metricRules };
        });
    };

    const handleRuleActionChange = (key: string, action: PayslipMetricAction) => {
        if (action === 'show') {
            setMetricRule(key, { action: 'show' });
            return;
        }
        if (action === 'hide') {
            setMetricRule(key, { action: 'hide' });
            return;
        }
        const defaultTarget = key === 'sales' ? 'intensity' : 'sales';
        setMetricRule(key, {
            action: 'redirect',
            targetKey: defaultTarget,
            recalcMode: defaultTarget === 'sales' ? 'percent_of_base' : 'keep',
            ...(defaultTarget === 'sales' ? { percentRate: 7 } : {}),
        });
    };

    const handleRuleTargetChange = (key: string, targetKey: string) => {
        const current = getEffectiveMetricRule(config, key);
        const recalcMode: PayslipBaseRecalcMode =
            targetKey === 'sales'
                ? 'percent_of_base'
                : current.recalcMode === 'append_note'
                    ? 'append_note'
                    : 'keep';
        setMetricRule(key, {
            action: 'redirect',
            targetKey,
            recalcMode,
            ...(recalcMode === 'percent_of_base' ? { percentRate: current.percentRate ?? 7 } : {}),
        });
    };

    const handleRuleRecalcModeChange = (key: string, recalcMode: PayslipBaseRecalcMode) => {
        const current = getEffectiveMetricRule(config, key);
        if (!current.targetKey) return;
        setMetricRule(key, {
            action: 'redirect',
            targetKey: current.targetKey,
            recalcMode,
            ...(recalcMode === 'percent_of_base' ? { percentRate: current.percentRate ?? 7 } : {}),
        });
    };

    const handleRulePercentRateChange = (key: string, rawVal: string) => {
        const current = getEffectiveMetricRule(config, key);
        if (!current.targetKey) return;
        const parsed = Number(rawVal.replace(',', '.'));
        const percentRate = Number.isFinite(parsed) && parsed > 0 && parsed <= 100
            ? Math.round(parsed * 100) / 100
            : 7;
        setMetricRule(key, {
            action: 'redirect',
            targetKey: current.targetKey,
            recalcMode: 'percent_of_base',
            percentRate,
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
            onStatus({ type: 'success', message: 'Правила показателей сохранены по умолчанию.' });
        } catch {
            onStatus({ type: 'error', message: 'Не удалось сохранить правила показателей.' });
        } finally {
            setIsSavingTemplate(false);
        }
    };

    const handleSaveSnapshots = async (onlyIds?: string[]) => {
        const targetRawDocs = onlyIds
            ? rawDocs.filter((d) => onlyIds.includes(d.employeeId))
            : rawDocs.filter((d) => dirtyIds.has(d.employeeId));
        if (targetRawDocs.length === 0) return;

        const docsToSave = targetRawDocs.map((d) => ({
            ...(d.source === 'MANUAL' ? d : applyExportTemplateToPayslip(d, config)),
            source: 'MANUAL' as const,
        }));

        setIsSavingSnapshots(true);
        onStatus(null);
        try {
            const res = await fetch('/api/reports/snapshots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'save',
                    month,
                    documents: docsToSave,
                }),
            });
            if (!res.ok) throw new Error();
            setDirtyIds((prev) => {
                const next = new Set(prev);
                docsToSave.forEach((d) => next.delete(d.employeeId));
                return next;
            });
            onStatus({ type: 'success', message: `Сохранено ручных правок: ${docsToSave.length}.` });
        } catch {
            onStatus({ type: 'error', message: 'Не удалось сохранить ручные правки.' });
        } finally {
            setIsSavingSnapshots(false);
        }
    };

    const handleResetMonthSnapshots = async () => {
        if (!window.confirm(`Сбросить все ручные правки за ${month} и пересчитать расчётки из смен и KPI?`)) {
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
            onStatus({ type: 'success', message: 'Ручные правки сброшены, расчёт обновлён из базы.' });
        } catch {
            onStatus({ type: 'error', message: 'Не удалось сбросить правки.' });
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
                const materialized = doc.source === 'MANUAL' ? doc : applyExportTemplateToPayslip(doc, config);
                const items = [...materialized.items, { ...newItem }];
                const totals = recalculatePayslipTotals(items, config.includeHiddenInTotal);
                return { ...materialized, ...totals, items, source: 'MANUAL' };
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

    const handleExportSingle = async (employeeId: string) => {
        const rawDoc = rawDocs.find((d) => d.employeeId === employeeId);
        if (!rawDoc) return;
        setExportingEmpId(employeeId);
        onStatus(null);
        try {
            const date = `${month}-01`;
            const res = await fetch('/api/reports/excel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    date,
                    type: 'SALARY_SLIP',
                    employeeId: rawDoc.employeeId,
                    templateConfig: config,
                    customDocument: rawDoc,
                }),
            });
            if (!res.ok) throw new Error();
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Расчетный_лист_${rawDoc.employeeName.replace(/\s+/g, '_')}_${month}.xlsx`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
            onStatus({ type: 'success', message: `Расчётный лист для ${rawDoc.employeeName} скачан.` });
        } catch {
            onStatus({ type: 'error', message: 'Ошибка при выгрузке расчётного листа.' });
        } finally {
            setExportingEmpId(null);
        }
    };

    const handleExportSelectedZip = async () => {
        const docsToExport = rawDocs.filter((d) => selectedIds.has(d.employeeId));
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

    return (
        <div className="mt-7 border-t border-zinc-200 pt-6 space-y-5">
            {/* Header & Toolbar */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <div className="flex flex-wrap items-center gap-2.5">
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
                        Расчёт выполняется программой из смен и KPI. Всё, что вы видите и настраиваете здесь, один-в-один попадёт в Excel и ZIP.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setShowSettings((v) => !v)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${showSettings ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'}`}
                    >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Правила показателей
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
                        disabled={isSavingSnapshots || dirtyIds.size === 0}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                        {isSavingSnapshots ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                        Сохранить правки
                    </button>
                    {hasManualOverrides && (
                        <button
                            type="button"
                            onClick={handleResetMonthSnapshots}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-bold text-zinc-600 hover:bg-zinc-50"
                            title="Сбросить ручные правки и пересчитать месяц заново из базы"
                        >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Сбросить правки
                        </button>
                    )}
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

            {/* Active Rules Compact Summary */}
            {!showSettings && activeRuleBadges.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-100 bg-blue-50/40 px-3.5 py-2 text-xs">
                    <span className="font-bold text-blue-900">Активные правила:</span>
                    {activeRuleBadges.map(({ key, label, rule }) => (
                        <span
                            key={key}
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-800"
                        >
                            {rule.action === 'redirect' && rule.targetKey ? (
                                <>
                                    <span>{label}</span>
                                    <ArrowRight className="h-3 w-3 text-blue-600" />
                                    <span>{METRIC_LABEL_BY_KEY.get(rule.targetKey) || rule.targetKey}</span>
                                    {rule.recalcMode === 'percent_of_base' && (
                                        <span className="text-blue-700 font-bold">(база {rule.percentRate ?? 7}%)</span>
                                    )}
                                </>
                            ) : (
                                <>
                                    <EyeOff className="h-3 w-3 text-zinc-400" />
                                    <span className="line-through text-zinc-500">{label}</span>
                                </>
                            )}
                        </span>
                    ))}
                </div>
            )}

            {/* Configurable Metric Rules Panel */}
            {showSettings && (
                <div className="rounded-2xl border border-blue-100 bg-blue-50/40 p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <div className="text-sm font-bold text-zinc-900">Правила отображения и переноса показателей</div>
                            <p className="text-xs text-zinc-500">
                                Укажите для любого показателя: показывать отдельной строкой, скрыть или перенести сумму в другую строку (с пересчётом базы по %).
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={handleSaveTemplate}
                            disabled={isSavingTemplate}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
                        >
                            {isSavingTemplate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                            Сохранить правила по умолчанию
                        </button>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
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

                        <div className="flex flex-col justify-center gap-2 pt-1">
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

                    <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-zinc-50 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                                <tr>
                                    <th className="px-3 py-2.5">Показатель</th>
                                    <th className="px-3 py-2.5">Действие в расчётке</th>
                                    <th className="px-3 py-2.5">Куда перенести</th>
                                    <th className="px-3 py-2.5">Расчётная база целевой строки</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100">
                                {CONFIGURABLE_METRICS.map((meta) => {
                                    const rule = getEffectiveMetricRule(config, meta.key);
                                    const isRedirect = rule.action === 'redirect';
                                    const targetOptions = CONFIGURABLE_METRICS.filter((t) => t.key !== meta.key);
                                    const recalcMode: PayslipBaseRecalcMode =
                                        rule.recalcMode ?? (rule.targetKey === 'sales' ? 'percent_of_base' : 'keep');

                                    return (
                                        <tr key={meta.key} className="hover:bg-zinc-50/70">
                                            <td className="px-3 py-2 font-semibold text-zinc-800 whitespace-nowrap">
                                                {meta.label}
                                            </td>
                                            <td className="px-3 py-2">
                                                <select
                                                    value={rule.action}
                                                    onChange={(e) =>
                                                        handleRuleActionChange(meta.key, e.target.value as PayslipMetricAction)
                                                    }
                                                    className="w-full min-w-[210px] rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800"
                                                >
                                                    <option value="show">Показывать отдельной строкой</option>
                                                    <option value="redirect">Скрыть и перенести в...</option>
                                                    <option value="hide">Скрыть (не включать)</option>
                                                </select>
                                            </td>
                                            <td className="px-3 py-2">
                                                {isRedirect ? (
                                                    <select
                                                        value={rule.targetKey || 'sales'}
                                                        onChange={(e) => handleRuleTargetChange(meta.key, e.target.value)}
                                                        className="w-full min-w-[190px] rounded-lg border border-blue-200 bg-blue-50/40 px-2.5 py-1.5 text-xs font-medium text-zinc-900"
                                                    >
                                                        {targetOptions.map((target) => (
                                                            <option key={target.key} value={target.key}>
                                                                {target.label}
                                                            </option>
                                                        ))}
                                                    </select>
                                                ) : (
                                                    <span className="text-zinc-300">—</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2">
                                                {isRedirect ? (
                                                    <div className="flex items-center gap-2 min-w-[240px]">
                                                        <select
                                                            value={recalcMode}
                                                            onChange={(e) =>
                                                                handleRuleRecalcModeChange(
                                                                    meta.key,
                                                                    e.target.value as PayslipBaseRecalcMode
                                                                )
                                                            }
                                                            className="flex-1 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-xs font-medium text-zinc-800"
                                                        >
                                                            <option value="percent_of_base">Пересчитать базу по %</option>
                                                            <option value="keep">Оставить базу целевой строки</option>
                                                            <option value="append_note">Дописать к базе целевой строки</option>
                                                        </select>
                                                        {recalcMode === 'percent_of_base' && (
                                                            <div className="flex items-center gap-1 shrink-0">
                                                                <input
                                                                    type="number"
                                                                    step="0.5"
                                                                    min="0.1"
                                                                    max="100"
                                                                    value={rule.percentRate ?? 7}
                                                                    onChange={(e) =>
                                                                        handleRulePercentRateChange(meta.key, e.target.value)
                                                                    }
                                                                    className="w-16 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-right font-mono text-xs font-semibold"
                                                                />
                                                                <span className="text-xs font-bold text-zinc-500">%</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <span className="text-zinc-300">—</span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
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
                            <th className="px-3 py-3 text-right">Действия</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 bg-white">
                        {isLoading ? (
                            <tr>
                                <td colSpan={7} className="px-4 py-8 text-center text-zinc-400">
                                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-blue-600" />
                                </td>
                            </tr>
                        ) : effectiveDocs.length === 0 ? (
                            <tr>
                                <td colSpan={7} className="px-4 py-8 text-center text-zinc-400">
                                    За выбранный месяц нет расчётных данных.
                                </td>
                            </tr>
                        ) : (
                            effectiveDocs.map((doc) => {
                                const isChecked = selectedIds.has(doc.employeeId);
                                const isDirty = dirtyIds.has(doc.employeeId);
                                const isManual = doc.source === 'MANUAL';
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
                                            {(isManual || isDirty) && (
                                                <span className="ml-1.5 text-[10px] font-bold text-amber-600">• правка</span>
                                            )}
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
                                        <td className="px-3 py-2.5 text-right">
                                            <div className="inline-flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => openEditor(doc.employeeId)}
                                                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-bold text-zinc-700 hover:border-blue-300 hover:text-blue-700"
                                                >
                                                    <Edit3 className="h-3 w-3" /> Править
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleExportSingle(doc.employeeId)}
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
                const totals = recalculatePayslipTotals(editingDoc.items, config.includeHiddenInTotal);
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
                                        <Save className="h-3.5 w-3.5" /> Сохранить правку
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleExportSingle(editingDoc.employeeId)}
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
