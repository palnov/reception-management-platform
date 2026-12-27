import { shouldIncludeActingLeadBonus } from './acting-lead-policy';
import { calculateSeniorityBonus } from './employee-roles';

export const PAYROLL_RATES = {
    ARCHIVE_WORK_DAY_RATE: 3500,
    ARCHIVE_WORK_HOURS_PER_DAY: 11,
    CABINET_CLOSED_BONUS: 250,
    CENTER_CLOSED_BONUS: 500,
    ACTING_LEAD_BONUS: 250,
    TRAINEE_BONUS: 500,
    SICK_LEAVE_OPENING_BONUS: 130,
    SICK_LEAVE_CLOSING_BONUS: 80,
    ADDITIONAL_ENTRY_BONUS: 50,
    CARD_CREATION_BONUS: 60,
    CHECKLIST_HIGH_THRESHOLD: 90,
    CHECKLIST_HIGH_BONUS: 5000,
    CHECKLIST_MID_THRESHOLD: 76,
    CHECKLIST_MID_BONUS: 2500,
    QUALITY_HIGH_THRESHOLD: 95,
    QUALITY_HIGH_BONUS: 5000,
    QUALITY_MID_THRESHOLD: 85,
    QUALITY_MID_BONUS: 2500,
    KPI_PRORATION_START_MONTH: '2026-05',
    INCOME_TAX_RATE: 0.13,
} as const;

export interface PayrollEmployeeInput {
    id: string;
    name: string;
    role: string;
    baseSalary: number;
    hireDate?: string | null;
    dismissalDate?: string | null;
}

export interface PayrollShiftInput {
    date: string;
    type: string;
    hours: number;
    coefficient?: number | null;
    cabinetClosed?: boolean | null;
    centerClosed?: boolean | null;
    isActingLead?: boolean | null;
    isTrainee?: boolean | null;
    isDeleted?: boolean | null;
}

export interface PayrollKpiRecordInput {
    qualityScore: number;
    salesBonus: number;
}

export interface PayrollPromotionSaleInput {
    price: number;
    bonus: number;
}

export interface PayrollRegistrationKpiInput {
    totalScore: number;
    maxScore?: number | null;
    count: number;
}

export interface PayrollMonthlyChecklistInput {
    percentage?: number | null;
    sickLeaveOpening?: number | null;
    sickLeaveClosing?: number | null;
    additionalEntryCount?: number | null;
    cardCreation?: number | null;
}

export interface PayrollDailyChecklistInput {
    totalScore: number;
}

export interface PayrollCalculationInput {
    employee: PayrollEmployeeInput;
    monthStr: string;
    periodEnd: Date;
    monthNorm: number;
    shifts: PayrollShiftInput[];
    kpiRecords?: PayrollKpiRecordInput[];
    promotionSales: PayrollPromotionSaleInput[];
    registrationKpis: PayrollRegistrationKpiInput[];
    monthlyChecklist?: PayrollMonthlyChecklistInput | null;
    dailyChecklists: PayrollDailyChecklistInput[];
}

export interface PayrollCalculationResult {
    empId: string;
    name: string;
    role: string;
    baseSalary: number;
    daysWorked: number;
    rawHours: number;
    basePay: number;
    coeffBonus: number;
    shiftPay: number;
    dayOffHours: number;
    dayOffPay: number;
    closingDays: number;
    closingBonuses: number;
    actingLeadBonus: number;
    appliedActingLeadBonus: number;
    includeActingLeadBonus: boolean;
    traineeDays: number;
    traineeBonus: number;
    salesTotal: number;
    salesBonusRaw: number;
    salesBonus: number;
    sickLeaveOpening: number;
    sickLeaveClosing: number;
    sickLeaveBonus: number;
    additionalEntryCount: number;
    additionalEntryBonus: number;
    cardCreation: number;
    cardBonus: number;
    ownChecklist: number;
    calcChecklist: number;
    checklistBonus: number;
    avgQuality: number;
    qualityBonus: number;
    seniorityMonths: number;
    seniorityPercent: number;
    seniorityBonus: number;
    totalPay: number;
    totalAccrued: number;
    tax: number;
    toPay: number;
}

export function calculateEmployeePayroll(input: PayrollCalculationInput): PayrollCalculationResult {
    const {
        employee,
        monthStr,
        periodEnd,
        monthNorm,
        shifts,
        kpiRecords = [],
        promotionSales,
        registrationKpis,
        monthlyChecklist,
        dailyChecklists,
    } = input;

    const safeNorm = monthNorm > 0 ? monthNorm : 176;
    const baseSalary = Number.isFinite(employee.baseSalary) ? employee.baseSalary : 0;
    const hourlyBase = baseSalary / safeNorm;
    const dismissalDate = employee.dismissalDate || '';
    const includeActingLeadBonus = shouldIncludeActingLeadBonus(monthStr);

    let daysWorked = 0;
    let rawHours = 0;
    let basePay = 0;
    let coeffBonus = 0;
    let dayOffHours = 0;
    let dayOffPay = 0;
    let closingDays = 0;
    let closingBonuses = 0;
    let actingLeadBonus = 0;
    let traineeDays = 0;
    let traineeBonus = 0;

    for (const s of shifts) {
        if (s.isDeleted) continue;
        const shiftDate = s.date.slice(0, 10);
        if (dismissalDate && shiftDate >= dismissalDate) continue;

        const coeff = s.coefficient ?? 1.0;
        if (s.type === 'ARCHIVE_WORK') {
            dayOffHours += s.hours;
            dayOffPay += (PAYROLL_RATES.ARCHIVE_WORK_DAY_RATE / PAYROLL_RATES.ARCHIVE_WORK_HOURS_PER_DAY) * s.hours;
        } else if (s.type === 'REGULAR') {
            daysWorked += 1;
            rawHours += s.hours;
            basePay += hourlyBase * s.hours;
            coeffBonus += hourlyBase * s.hours * Math.max(0, coeff - 1.0);
        }

        if (s.cabinetClosed || s.centerClosed) closingDays += 1;
        if (s.cabinetClosed) closingBonuses += PAYROLL_RATES.CABINET_CLOSED_BONUS;
        if (s.centerClosed) closingBonuses += PAYROLL_RATES.CENTER_CLOSED_BONUS;
        if (s.isActingLead) actingLeadBonus += PAYROLL_RATES.ACTING_LEAD_BONUS;
        if (s.isTrainee) {
            traineeDays += 1;
            traineeBonus += PAYROLL_RATES.TRAINEE_BONUS;
        }
    }

    const appliedActingLeadBonus = includeActingLeadBonus ? actingLeadBonus : 0;
    const shiftPay = basePay + coeffBonus;

    const salesTotal = promotionSales.reduce((sum, s) => sum + s.price, 0);
    const salesBonusRaw =
        kpiRecords.reduce((sum, k) => sum + k.salesBonus, 0) +
        promotionSales.reduce((sum, s) => sum + s.bonus, 0);
    const salesBonus = Math.round(salesBonusRaw);

    const hasWorkedTime = daysWorked > 0 || dayOffHours > 0;
    const seniority = !hasWorkedTime
        ? { months: 0, percent: 0, bonus: 0 }
        : calculateSeniorityBonus(employee, baseSalary, periodEnd);
    const seniorityMonths = seniority.months;
    const seniorityPercent = seniority.percent;
    const seniorityBonus = seniority.bonus;

    const avgDailyChecklist = dailyChecklists.length > 0
        ? dailyChecklists.reduce((sum, c) => sum + c.totalScore, 0) / dailyChecklists.length
        : 0;
    const ownChecklist = monthlyChecklist?.percentage || 0;
    const calcChecklist = dailyChecklists.length > 0 ? avgDailyChecklist : ownChecklist;

    const sickLeaveOpening = monthlyChecklist?.sickLeaveOpening || 0;
    const sickLeaveClosing = monthlyChecklist?.sickLeaveClosing || 0;
    const sickLeaveBonus =
        (sickLeaveOpening * PAYROLL_RATES.SICK_LEAVE_OPENING_BONUS) +
        (sickLeaveClosing * PAYROLL_RATES.SICK_LEAVE_CLOSING_BONUS);

    const additionalEntryCount = monthlyChecklist?.additionalEntryCount || 0;
    const additionalEntryBonus = additionalEntryCount * PAYROLL_RATES.ADDITIONAL_ENTRY_BONUS;

    const cardCreation = monthlyChecklist?.cardCreation || 0;
    const cardBonus = cardCreation * PAYROLL_RATES.CARD_CREATION_BONUS;

    let checklistBonus = 0;
    if (calcChecklist >= PAYROLL_RATES.CHECKLIST_HIGH_THRESHOLD) {
        checklistBonus = PAYROLL_RATES.CHECKLIST_HIGH_BONUS;
    } else if (calcChecklist >= PAYROLL_RATES.CHECKLIST_MID_THRESHOLD) {
        checklistBonus = PAYROLL_RATES.CHECKLIST_MID_BONUS;
    }

    let avgQuality = (employee.role === 'HOSPITALIZATION_MANAGER' || !hasWorkedTime) ? 0 : 100;
    if (registrationKpis.length > 0) {
        const totalObtained = registrationKpis.reduce((sum, r) => sum + r.totalScore, 0);
        const totalMax = registrationKpis.reduce((sum, r) => sum + (r.maxScore || (r.count * 3) || 0), 0);
        avgQuality = totalMax > 0 ? (totalObtained / totalMax) * 100 : 0;
    } else if (kpiRecords.length > 0) {
        avgQuality = kpiRecords.reduce((sum, k) => sum + k.qualityScore, 0) / kpiRecords.length;
    }

    let qualityBonus = 0;
    if (avgQuality >= PAYROLL_RATES.QUALITY_HIGH_THRESHOLD) {
        qualityBonus = PAYROLL_RATES.QUALITY_HIGH_BONUS;
    } else if (avgQuality >= PAYROLL_RATES.QUALITY_MID_THRESHOLD) {
        qualityBonus = PAYROLL_RATES.QUALITY_MID_BONUS;
    }

    if (!hasWorkedTime) {
        checklistBonus = 0;
        qualityBonus = 0;
    } else if (monthStr >= PAYROLL_RATES.KPI_PRORATION_START_MONTH) {
        const kpiCoeff = Math.min(1.0, Math.round((rawHours / safeNorm) * 100) / 100);
        checklistBonus = Math.round(checklistBonus * kpiCoeff);
        qualityBonus = Math.round(qualityBonus * kpiCoeff);
    }

    const totalPay =
        basePay +
        coeffBonus +
        dayOffPay +
        closingBonuses +
        salesBonus +
        qualityBonus +
        checklistBonus +
        seniorityBonus +
        sickLeaveBonus +
        additionalEntryBonus +
        cardBonus +
        traineeBonus +
        appliedActingLeadBonus;

    const totalAccrued = Math.round(totalPay);
    const tax = Math.round(totalAccrued * PAYROLL_RATES.INCOME_TAX_RATE);
    const toPay = totalAccrued - tax;

    return {
        empId: employee.id,
        name: employee.name,
        role: employee.role,
        baseSalary,
        daysWorked,
        rawHours,
        basePay,
        coeffBonus,
        shiftPay,
        dayOffHours,
        dayOffPay,
        closingDays,
        closingBonuses,
        actingLeadBonus,
        appliedActingLeadBonus,
        includeActingLeadBonus,
        traineeDays,
        traineeBonus,
        salesTotal,
        salesBonusRaw,
        salesBonus,
        sickLeaveOpening,
        sickLeaveClosing,
        sickLeaveBonus,
        additionalEntryCount,
        additionalEntryBonus,
        cardCreation,
        cardBonus,
        ownChecklist,
        calcChecklist,
        checklistBonus,
        avgQuality,
        qualityBonus,
        seniorityMonths,
        seniorityPercent,
        seniorityBonus,
        totalPay,
        totalAccrued,
        tax,
        toPay,
    };
}
