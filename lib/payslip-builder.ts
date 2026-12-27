import type { PayrollCalculationResult } from './payroll';
import {
    getEmployeeNameForMonth,
    getEmployeePayslipPosition,
    type EmployeeNameHistoryEntry,
} from './employee-roles';
import { ARCHIVE_WORK_REPORT_LABEL } from './report-labels';

export interface PayslipLineItem {
    key: string;
    label: string;
    baseText: string;
    amount: number;
    visible: boolean;
    isBasePay?: boolean;
    isCustom?: boolean;
}

export interface PayslipDocumentData {
    month: string;
    employeeId: string;
    employeeName: string;
    employeeRole: string;
    employeePosition: string;
    employeeBranch: string;
    baseSalary: number;
    monthNorm: number;
    daysWorked: number;
    rawHours: number;
    basePay: number;
    kpiTotal: number;
    totalAccrued: number;
    items: PayslipLineItem[];
    source: 'AUTO' | 'MANUAL';
}

export type PayslipMetricAction = 'show' | 'redirect' | 'hide';
export type PayslipBaseRecalcMode = 'keep' | 'percent_of_base' | 'append_note';

export interface PayslipMetricRule {
    action: PayslipMetricAction;
    targetKey?: string;
    recalcMode?: PayslipBaseRecalcMode;
    percentRate?: number;
}

export interface ExportTemplateConfig {
    metricRules: Record<string, PayslipMetricRule>;
    hideZeroRows: boolean;
    headerTotalMode: 'gross' | 'net';
    includeHiddenInTotal: boolean;
}

export const DEFAULT_EXPORT_TEMPLATE_CONFIG: ExportTemplateConfig = {
    metricRules: {
        additional_entry: {
            action: 'redirect',
            targetKey: 'sales',
            recalcMode: 'percent_of_base',
            percentRate: 7,
        },
    },
    hideZeroRows: false,
    headerTotalMode: 'gross',
    includeHiddenInTotal: false,
};

export const STANDARD_PAYSLIP_ROW_META: Array<{ key: string; label: string }> = [
    { key: 'base_pay', label: 'Оплата по окладу (по часам)' },
    { key: 'intensity', label: 'Доплата за интенсивность работы' },
    { key: 'checklist', label: 'Чек-лист' },
    { key: 'quality', label: 'Качество оформления карт' },
    { key: 'sales', label: '% от продаж' },
    { key: 'closing', label: 'Открытие/закрытие центра' },
    { key: 'archive', label: ARCHIVE_WORK_REPORT_LABEL },
    { key: 'eln', label: 'Оформление ЭЛН' },
    { key: 'trainee', label: 'Доплата за обучение стажёра' },
    { key: 'cards', label: 'Доплата за создание новых карт пациентов' },
    { key: 'seniority', label: 'Доплата за стаж работы' },
    { key: 'acting_lead', label: 'И.о. старшего администратора' },
    { key: 'additional_entry', label: 'Дозапись' },
];

export function roundMoney(value: number): number {
    if (!Number.isFinite(value)) return 0;
    const rounded = Math.round(value * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
}

export function computeBaseForPercentBonus(bonus: number, percentRate = 7): number {
    if (!Number.isFinite(bonus) || bonus <= 0 || !Number.isFinite(percentRate) || percentRate <= 0) {
        return 0;
    }
    const rawBase = bonus / (percentRate / 100);
    return Number.isInteger(bonus) ? Math.round(rawBase) : roundMoney(rawBase);
}

export function computeSalesBaseForBonus(bonus: number): number {
    return computeBaseForPercentBonus(bonus, 7);
}

function sanitizeMetricRule(raw: unknown, key: string): PayslipMetricRule | null {
    if (key === 'base_pay' || !raw || typeof raw !== 'object') return null;
    const candidate = raw as Partial<PayslipMetricRule>;
    if (candidate.action === 'show') {
        return { action: 'show' };
    }
    if (candidate.action === 'hide') {
        return { action: 'hide' };
    }
    if (candidate.action === 'redirect') {
        const targetKey =
            typeof candidate.targetKey === 'string' && candidate.targetKey.trim() && candidate.targetKey !== 'base_pay' && candidate.targetKey !== key
                ? candidate.targetKey.trim()
                : undefined;
        if (!targetKey) {
            return { action: 'hide' };
        }
        const recalcMode: PayslipBaseRecalcMode =
            candidate.recalcMode === 'percent_of_base' ||
            candidate.recalcMode === 'append_note' ||
            candidate.recalcMode === 'keep'
                ? candidate.recalcMode
                : targetKey === 'sales'
                    ? 'percent_of_base'
                    : 'keep';
        const parsedRate = Number(candidate.percentRate);
        const percentRate =
            recalcMode === 'percent_of_base'
                ? Number.isFinite(parsedRate) && parsedRate > 0 && parsedRate <= 100
                    ? Math.round(parsedRate * 100) / 100
                    : 7
                : undefined;
        return {
            action: 'redirect',
            targetKey,
            recalcMode,
            ...(percentRate !== undefined ? { percentRate } : {}),
        };
    }
    return null;
}

export function parseExportTemplateConfig(raw: string | null | undefined): ExportTemplateConfig {
    const cloneDefault = (): ExportTemplateConfig => ({
        metricRules: {
            additional_entry: { ...DEFAULT_EXPORT_TEMPLATE_CONFIG.metricRules.additional_entry },
        },
        hideZeroRows: DEFAULT_EXPORT_TEMPLATE_CONFIG.hideZeroRows,
        headerTotalMode: DEFAULT_EXPORT_TEMPLATE_CONFIG.headerTotalMode,
        includeHiddenInTotal: DEFAULT_EXPORT_TEMPLATE_CONFIG.includeHiddenInTotal,
    });

    if (!raw) return cloneDefault();

    try {
        const parsed = JSON.parse(raw) as {
            metricRules?: Record<string, unknown>;
            hiddenKeys?: unknown;
            additionalEntryMode?: unknown;
            hideZeroRows?: unknown;
            headerTotalMode?: unknown;
            includeHiddenInTotal?: unknown;
        };

        const metricRules: Record<string, PayslipMetricRule> = {};

        if (parsed.metricRules && typeof parsed.metricRules === 'object' && !Array.isArray(parsed.metricRules)) {
            for (const [key, value] of Object.entries(parsed.metricRules)) {
                const sanitized = sanitizeMetricRule(value, key);
                if (sanitized) metricRules[key] = sanitized;
            }
        } else {
            // Migrate legacy { hiddenKeys, additionalEntryMode } format
            if (Array.isArray(parsed.hiddenKeys)) {
                for (const key of parsed.hiddenKeys) {
                    if (typeof key === 'string' && key !== 'base_pay' && key !== 'additional_entry') {
                        metricRules[key] = { action: 'hide' };
                    }
                }
            }
            if (parsed.additionalEntryMode === 'hide') {
                metricRules.additional_entry = { action: 'hide' };
            } else if (parsed.additionalEntryMode === 'show_row') {
                metricRules.additional_entry = { action: 'show' };
            } else {
                metricRules.additional_entry = {
                    action: 'redirect',
                    targetKey: 'sales',
                    recalcMode: 'percent_of_base',
                    percentRate: 7,
                };
            }
        }

        return {
            metricRules,
            hideZeroRows: typeof parsed.hideZeroRows === 'boolean'
                ? parsed.hideZeroRows
                : DEFAULT_EXPORT_TEMPLATE_CONFIG.hideZeroRows,
            headerTotalMode: parsed.headerTotalMode === 'net' ? 'net' : 'gross',
            includeHiddenInTotal: typeof parsed.includeHiddenInTotal === 'boolean'
                ? parsed.includeHiddenInTotal
                : DEFAULT_EXPORT_TEMPLATE_CONFIG.includeHiddenInTotal,
        };
    } catch {
        return cloneDefault();
    }
}

export function recalculatePayslipTotals(items: PayslipLineItem[], includeHiddenInTotal = false) {
    let basePay = 0;
    let kpiTotal = 0;
    for (const item of items) {
        if (!includeHiddenInTotal && !item.visible) continue;
        const amt = roundMoney(item.amount);
        if (item.isBasePay || item.key === 'base_pay') {
            basePay = roundMoney(basePay + amt);
        } else {
            kpiTotal = roundMoney(kpiTotal + amt);
        }
    }
    const totalAccrued = roundMoney(basePay + kpiTotal);
    const tax = Math.round(totalAccrued * 0.13);
    const toPay = roundMoney(totalAccrued - tax);
    return { basePay, kpiTotal, totalAccrued, tax, toPay };
}

export function buildPayslipFromPayroll(params: {
    payroll: PayrollCalculationResult;
    month: string;
    monthNorm: number;
    branch?: string | null;
    nameHistory?: EmployeeNameHistoryEntry[] | null;
}): PayslipDocumentData {
    const {
        payroll,
        month,
        monthNorm,
        branch,
        nameHistory,
    } = params;

    const basePayAmount = roundMoney(payroll.basePay);
    const items: PayslipLineItem[] = [
        {
            key: 'base_pay',
            label: 'Оплата по окладу (по часам)',
            baseText: `${payroll.daysWorked} дн. (${payroll.rawHours} ч.)`,
            amount: basePayAmount,
            visible: true,
            isBasePay: true,
        },
        {
            key: 'intensity',
            label: 'Доплата за интенсивность работы',
            baseText: `${payroll.daysWorked} дней`,
            amount: Math.round(payroll.coeffBonus),
            visible: true,
        },
        {
            key: 'checklist',
            label: 'Чек-лист',
            baseText: `Выполнение ${payroll.calcChecklist.toFixed(0)}%`,
            amount: roundMoney(payroll.checklistBonus),
            visible: true,
        },
        {
            key: 'quality',
            label: 'Качество оформления карт',
            baseText: `Выполнение ${payroll.avgQuality.toFixed(0)}%`,
            amount: roundMoney(payroll.qualityBonus),
            visible: true,
        },
        {
            key: 'sales',
            label: '% от продаж',
            baseText: `${roundMoney(payroll.salesTotal)}`,
            amount: roundMoney(payroll.salesBonus),
            visible: true,
        },
        {
            key: 'closing',
            label: 'Открытие/закрытие центра',
            baseText: `${payroll.closingDays} дней`,
            amount: roundMoney(payroll.closingBonuses),
            visible: true,
        },
        {
            key: 'archive',
            label: ARCHIVE_WORK_REPORT_LABEL,
            baseText: `${payroll.dayOffHours} часов`,
            amount: Math.round(payroll.dayOffPay),
            visible: true,
        },
        {
            key: 'eln',
            label: 'Оформление ЭЛН',
            baseText: `${payroll.sickLeaveOpening} открытия, ${payroll.sickLeaveClosing} закрытий`,
            amount: roundMoney(payroll.sickLeaveBonus),
            visible: true,
        },
        {
            key: 'trainee',
            label: 'Доплата за обучение стажёра',
            baseText: `${payroll.traineeDays} дня`,
            amount: roundMoney(payroll.traineeBonus),
            visible: true,
        },
        {
            key: 'cards',
            label: 'Доплата за создание новых карт пациентов',
            baseText: `${payroll.cardCreation} штуки`,
            amount: roundMoney(payroll.cardBonus),
            visible: true,
        },
        {
            key: 'seniority',
            label: 'Доплата за стаж работы',
            baseText: `${payroll.seniorityPercent}% от оклада`,
            amount: roundMoney(payroll.seniorityBonus),
            visible: true,
        },
    ];

    if (payroll.appliedActingLeadBonus > 0) {
        items.push({
            key: 'acting_lead',
            label: 'И.о. старшего администратора',
            baseText: `${Math.round(payroll.appliedActingLeadBonus / 250)} смен`,
            amount: roundMoney(payroll.appliedActingLeadBonus),
            visible: true,
        });
    }

    // Always include raw additional_entry so template metricRules can redirect, show, or hide it dynamically.
    items.push({
        key: 'additional_entry',
        label: 'Дозапись',
        baseText: `${payroll.additionalEntryCount} шт.`,
        amount: roundMoney(payroll.additionalEntryBonus),
        visible: true,
    });

    const totals = recalculatePayslipTotals(items, false);

    return {
        month,
        employeeId: payroll.empId,
        employeeName: getEmployeeNameForMonth(payroll.name, month, nameHistory),
        employeeRole: payroll.role,
        employeePosition: getEmployeePayslipPosition(payroll.role),
        employeeBranch: branch || 'Информационно-аналитический отдел поликлиники',
        baseSalary: payroll.baseSalary,
        monthNorm,
        daysWorked: payroll.daysWorked,
        rawHours: payroll.rawHours,
        basePay: totals.basePay,
        kpiTotal: totals.kpiTotal,
        totalAccrued: totals.totalAccrued,
        items,
        source: 'AUTO',
    };
}

export function applyExportTemplateToPayslip(
    doc: PayslipDocumentData,
    config: ExportTemplateConfig
): PayslipDocumentData {
    const items: PayslipLineItem[] = doc.items.map((item) => ({ ...item }));

    // Manual overrides already represent the final edited lines — do not re-apply metric redirects.
    if (doc.source === 'MANUAL') {
        const totals = recalculatePayslipTotals(items, config.includeHiddenInTotal);
        return {
            ...doc,
            basePay: totals.basePay,
            kpiTotal: totals.kpiTotal,
            totalAccrued: totals.totalAccrued,
            items,
        };
    }

    const rules = config.metricRules || {};
    const itemByKey = new Map(items.map((item) => [item.key, item]));

    const resolveTargetKey = (startKey: string, originKey: string): string | null => {
        const visited = new Set<string>([originKey]);
        let current = startKey;
        while (current) {
            if (current === 'base_pay' || visited.has(current)) return null;
            visited.add(current);
            const rule = rules[current];
            if (rule?.action === 'redirect' && rule.targetKey) {
                current = rule.targetKey;
                continue;
            }
            return itemByKey.has(current) ? current : null;
        }
        return null;
    };

    const removedKeys = new Set<string>();

    for (const item of items) {
        if (item.isBasePay || item.key === 'base_pay') continue;
        const rule = rules[item.key];
        if (!rule) continue;

        if (rule.action === 'redirect' && rule.targetKey) {
            const finalTargetKey = resolveTargetKey(rule.targetKey, item.key);
            const targetItem = finalTargetKey ? itemByKey.get(finalTargetKey) : undefined;
            if (!targetItem) continue;

            if (Math.abs(item.amount) >= 0.01) {
                targetItem.amount = roundMoney(targetItem.amount + item.amount);
                const mode: PayslipBaseRecalcMode =
                    rule.recalcMode ?? (targetItem.key === 'sales' ? 'percent_of_base' : 'keep');
                if (mode === 'percent_of_base') {
                    targetItem.baseText = String(computeBaseForPercentBonus(targetItem.amount, rule.percentRate ?? 7));
                } else if (mode === 'append_note' && item.baseText && item.baseText !== '-') {
                    targetItem.baseText =
                        targetItem.baseText && targetItem.baseText !== '-' && targetItem.baseText !== '0'
                            ? `${targetItem.baseText} + ${item.baseText}`
                            : item.baseText;
                }
            }
            removedKeys.add(item.key);
        } else if (rule.action === 'hide') {
            item.visible = false;
        }
    }

    const finalItems = items.filter((item) => !removedKeys.has(item.key));

    if (config.hideZeroRows) {
        for (const item of finalItems) {
            if (!item.isBasePay && item.key !== 'base_pay' && Math.abs(item.amount) < 0.01) {
                item.visible = false;
            }
        }
    }

    const totals = recalculatePayslipTotals(finalItems, config.includeHiddenInTotal);

    return {
        ...doc,
        basePay: totals.basePay,
        kpiTotal: totals.kpiTotal,
        totalAccrued: totals.totalAccrued,
        items: finalItems,
    };
}
