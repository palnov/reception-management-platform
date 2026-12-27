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
    source: 'AUTO' | 'ACCOUNTANT_RECONCILED' | 'MANUAL';
}

export interface ExportTemplateConfig {
    hiddenKeys: string[];
    additionalEntryMode: 'merge_into_sales' | 'show_row' | 'hide';
    hideZeroRows: boolean;
    headerTotalMode: 'gross' | 'net';
    includeHiddenInTotal: boolean;
}

export const DEFAULT_EXPORT_TEMPLATE_CONFIG: ExportTemplateConfig = {
    hiddenKeys: [],
    additionalEntryMode: 'merge_into_sales',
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

export function computeSalesBaseForBonus(bonus: number): number {
    if (!Number.isFinite(bonus) || bonus <= 0) return 0;
    const rawBase = bonus / 0.07;
    return Number.isInteger(bonus) ? Math.round(rawBase) : roundMoney(rawBase);
}

export function parseExportTemplateConfig(raw: string | null | undefined): ExportTemplateConfig {
    if (!raw) return { ...DEFAULT_EXPORT_TEMPLATE_CONFIG };
    try {
        const parsed = JSON.parse(raw) as Partial<ExportTemplateConfig>;
        return {
            hiddenKeys: Array.isArray(parsed.hiddenKeys)
                ? parsed.hiddenKeys.filter((k): k is string => typeof k === 'string')
                : [...DEFAULT_EXPORT_TEMPLATE_CONFIG.hiddenKeys],
            additionalEntryMode:
                parsed.additionalEntryMode === 'show_row' ||
                parsed.additionalEntryMode === 'hide' ||
                parsed.additionalEntryMode === 'merge_into_sales'
                    ? parsed.additionalEntryMode
                    : DEFAULT_EXPORT_TEMPLATE_CONFIG.additionalEntryMode,
            hideZeroRows: typeof parsed.hideZeroRows === 'boolean'
                ? parsed.hideZeroRows
                : DEFAULT_EXPORT_TEMPLATE_CONFIG.hideZeroRows,
            headerTotalMode: parsed.headerTotalMode === 'net' ? 'net' : 'gross',
            includeHiddenInTotal: typeof parsed.includeHiddenInTotal === 'boolean'
                ? parsed.includeHiddenInTotal
                : DEFAULT_EXPORT_TEMPLATE_CONFIG.includeHiddenInTotal,
        };
    } catch {
        return { ...DEFAULT_EXPORT_TEMPLATE_CONFIG };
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
    additionalEntryMode?: ExportTemplateConfig['additionalEntryMode'];
    nameHistory?: EmployeeNameHistoryEntry[] | null;
}): PayslipDocumentData {
    const {
        payroll,
        month,
        monthNorm,
        branch,
        additionalEntryMode = 'merge_into_sales',
        nameHistory,
    } = params;

    const mergeAdditionalIntoSales = additionalEntryMode === 'merge_into_sales';
    const hasAdditionalMerge = mergeAdditionalIntoSales && payroll.additionalEntryBonus > 0;
    const effectiveSalesBonus = hasAdditionalMerge
        ? roundMoney(payroll.salesBonus + payroll.additionalEntryBonus)
        : roundMoney(payroll.salesBonus);
    const effectiveSalesBase = hasAdditionalMerge
        ? computeSalesBaseForBonus(effectiveSalesBonus)
        : roundMoney(payroll.salesTotal);

    const basePayAmount = Math.round(payroll.basePay);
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
            baseText: `${effectiveSalesBase}`,
            amount: effectiveSalesBonus,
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

    if (additionalEntryMode === 'show_row') {
        items.push({
            key: 'additional_entry',
            label: 'Дозапись',
            baseText: `${payroll.additionalEntryCount} шт.`,
            amount: roundMoney(payroll.additionalEntryBonus),
            visible: true,
        });
    }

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

/**
 * Reconciles a payslip document so that:
 * 1) Base pay row equals accountant's "Оплата по окладу (по часам)"
 * 2) Sum of all non-base-pay rows equals accountant's "Доплата за выполнение показателей KPI"
 * Positive KPI adjustments (and any Дозапись) are absorbed into "% от продаж" with 7% base recalculated.
 * Negative KPI adjustments reduce sales first if it stays >= 0; otherwise smoothly reduce intensity & other rows without going negative.
 */
export function reconcilePayslipToAccountant(
    doc: PayslipDocumentData,
    target: {
        basePay: number;
        kpiTotal: number;
        days?: number | null;
        hours?: number | null;
        employeeName?: string;
        employeePosition?: string;
    }
): PayslipDocumentData {
    const items: PayslipLineItem[] = doc.items.map((item) => ({ ...item }));

    // Ensure any visible additional_entry row is merged into sales first
    const addIdx = items.findIndex((i) => i.key === 'additional_entry');
    let mergedAdditional = 0;
    if (addIdx !== -1) {
        if (items[addIdx].visible) {
            mergedAdditional = roundMoney(items[addIdx].amount);
        }
        items.splice(addIdx, 1);
    }

    // 1. Update base pay row
    const baseItem = items.find((i) => i.isBasePay || i.key === 'base_pay');
    const targetBase = roundMoney(target.basePay);
    const resolvedDays = target.days ?? doc.daysWorked;
    const resolvedHours = target.hours ?? doc.rawHours;
    if (baseItem) {
        baseItem.amount = targetBase;
        baseItem.visible = true;
        if (resolvedDays > 0 && resolvedHours > 0) {
            baseItem.baseText = `${resolvedDays} дн. (${resolvedHours} ч.)`;
        } else if (resolvedHours > 0) {
            baseItem.baseText = `${resolvedHours} ч.`;
        }
    }

    // Ensure sales row exists
    let salesItem = items.find((i) => i.key === 'sales');
    if (!salesItem) {
        salesItem = {
            key: 'sales',
            label: '% от продаж',
            baseText: '0',
            amount: 0,
            visible: true,
        };
        items.push(salesItem);
    }
    if (mergedAdditional > 0) {
        salesItem.amount = roundMoney(salesItem.amount + mergedAdditional);
        salesItem.baseText = String(computeSalesBaseForBonus(salesItem.amount));
    }

    // 2. Reconcile KPI total
    const targetKpi = roundMoney(target.kpiTotal);
    const currentKpi = roundMoney(
        items
            .filter((i) => i.visible && !i.isBasePay && i.key !== 'base_pay')
            .reduce((sum, i) => sum + roundMoney(i.amount), 0)
    );
    const delta = roundMoney(targetKpi - currentKpi);

    if (Math.abs(delta) >= 0.01) {
        if (salesItem.amount + delta >= 0) {
            salesItem.amount = roundMoney(salesItem.amount + delta);
            salesItem.baseText = String(computeSalesBaseForBonus(salesItem.amount));
            salesItem.visible = true;
        } else {
            // Negative delta exceeds current sales bonus -> reduce positive KPI lines cleanly without negative numbers
            let remaining = roundMoney(-delta);
            const reductionOrder = [
                'intensity',
                'sales',
                'checklist',
                'quality',
                'closing',
                'archive',
                'seniority',
                'eln',
                'cards',
                'trainee',
                'acting_lead',
            ];
            for (const key of reductionOrder) {
                if (remaining < 0.01) break;
                const item = items.find((i) => i.key === key && i.visible);
                if (!item || item.amount <= 0) continue;
                const cut = roundMoney(Math.min(item.amount, remaining));
                item.amount = roundMoney(item.amount - cut);
                remaining = roundMoney(remaining - cut);
                if (item.key === 'sales') {
                    item.baseText = String(computeSalesBaseForBonus(item.amount));
                }
            }
            // If any custom items still have positive amount
            if (remaining >= 0.01) {
                for (const item of items) {
                    if (remaining < 0.01) break;
                    if (item.isBasePay || item.key === 'base_pay' || !item.visible || item.amount <= 0) continue;
                    const cut = roundMoney(Math.min(item.amount, remaining));
                    item.amount = roundMoney(item.amount - cut);
                    remaining = roundMoney(remaining - cut);
                }
            }
        }
    }

    const totals = recalculatePayslipTotals(items, false);

    return {
        ...doc,
        employeeName: target.employeeName || doc.employeeName,
        employeePosition: target.employeePosition || doc.employeePosition,
        daysWorked: resolvedDays,
        rawHours: resolvedHours,
        basePay: totals.basePay,
        kpiTotal: totals.kpiTotal,
        totalAccrued: totals.totalAccrued,
        items,
        source: 'ACCOUNTANT_RECONCILED',
    };
}

export function applyExportTemplateToPayslip(
    doc: PayslipDocumentData,
    config: ExportTemplateConfig
): PayslipDocumentData {
    const hiddenSet = new Set(config.hiddenKeys);
    const items: PayslipLineItem[] = doc.items.map((item) => ({ ...item }));

    // Handle additional_entry row mode if present in items
    const addIdx = items.findIndex((i) => i.key === 'additional_entry');
    if (addIdx !== -1) {
        if (config.additionalEntryMode === 'merge_into_sales') {
            const addAmt = roundMoney(items[addIdx].amount);
            items.splice(addIdx, 1);
            if (addAmt > 0) {
                const salesItem = items.find((i) => i.key === 'sales');
                if (salesItem) {
                    salesItem.amount = roundMoney(salesItem.amount + addAmt);
                    salesItem.baseText = String(computeSalesBaseForBonus(salesItem.amount));
                }
            }
        } else if (config.additionalEntryMode === 'hide') {
            items[addIdx].visible = false;
        }
    }

    for (const item of items) {
        if (hiddenSet.has(item.key)) {
            item.visible = false;
        }
        if (config.hideZeroRows && !item.isBasePay && Math.abs(item.amount) < 0.01) {
            item.visible = false;
        }
    }

    const totals = recalculatePayslipTotals(items, config.includeHiddenInTotal);

    return {
        ...doc,
        basePay: totals.basePay,
        kpiTotal: totals.kpiTotal,
        totalAccrued: totals.totalAccrued,
        items,
    };
}
