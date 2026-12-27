import { differenceInMonths, isValid, min, parseISO, startOfDay } from 'date-fns';

export const EMPLOYEE_ROLES = {
    ADMIN: 'ADMIN',
    SENIOR: 'SENIOR',
    MANAGER: 'MANAGER',
    HOSPITALIZATION_MANAGER: 'HOSPITALIZATION_MANAGER',
} as const;

export const DEFAULT_MAX_COEFFICIENT = 1.5;
export const MIN_COEFFICIENT = 1.0;
export const HOSPITALIZATION_MANAGER_MAX_COEFFICIENT = 2.0;
export const COEFFICIENT_STEP = 0.1;

export const EMPLOYEE_ROLE_LABELS: Record<string, string> = {
    [EMPLOYEE_ROLES.ADMIN]: 'Администратор',
    [EMPLOYEE_ROLES.SENIOR]: 'Старший администратор',
    [EMPLOYEE_ROLES.MANAGER]: 'Руководитель',
    [EMPLOYEE_ROLES.HOSPITALIZATION_MANAGER]: 'Менеджер по госпитализации',
};

const HISTORICAL_EMPLOYEE_NAMES: Array<{ currentName: string; previousName: string; changedOnMonth: string }> = [
    {
        currentName: 'Аникеева Екатерина',
        previousName: 'Воробьёва Екатерина',
        changedOnMonth: '2026-07',
    },
];

export function getEmployeeNameForMonth(name: string, monthStr: string): string {
    const normalized = name.trim();
    const match = HISTORICAL_EMPLOYEE_NAMES.find(
        (entry) => entry.currentName === normalized && monthStr < entry.changedOnMonth
    );
    return match ? match.previousName : name;
}

export function getEmployeePayslipPosition(role: string | null | undefined): string {
    if (role === EMPLOYEE_ROLES.ADMIN) return 'Администратор регистратуры';
    if (role === EMPLOYEE_ROLES.SENIOR) return 'Старший администратор';
    return getEmployeeRoleLabel(role);
}

type EmployeeCoefficientSource = {
    role?: string | null;
    maxCoefficient?: number | null;
};

type EmployeeSenioritySource = {
    role?: string | null;
    hireDate?: string | null;
    dismissalDate?: string | null;
};

export type SeniorityBonusResult = {
    months: number;
    percent: number;
    bonus: number;
};

// Roles that may only adjust closing flags, trainee mark and coefficient on their own existing shifts.
export function isSelfServiceShiftRole(role: string | null | undefined) {
    return role === EMPLOYEE_ROLES.ADMIN || role === EMPLOYEE_ROLES.HOSPITALIZATION_MANAGER;
}

export function canCustomizeMaxCoefficient(role: string | null | undefined) {
    return role === EMPLOYEE_ROLES.HOSPITALIZATION_MANAGER;
}

export function isSeniorityBonusEligible(employeeOrRole: EmployeeSenioritySource | string | null | undefined) {
    const role = typeof employeeOrRole === 'string' ? employeeOrRole : employeeOrRole?.role;
    return role !== EMPLOYEE_ROLES.HOSPITALIZATION_MANAGER;
}

export function clampNumber(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max);
}

export function normalizeEmployeeMaxCoefficient(role: string | null | undefined, value: string | number | null | undefined) {
    if (!canCustomizeMaxCoefficient(role)) return DEFAULT_MAX_COEFFICIENT;

    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_MAX_COEFFICIENT;

    return clampNumber(parsed, MIN_COEFFICIENT, HOSPITALIZATION_MANAGER_MAX_COEFFICIENT);
}

export function getEmployeeRoleLabel(role: string | null | undefined) {
    return EMPLOYEE_ROLE_LABELS[role || ''] || role || '';
}

export function getEmployeeShiftCoefficientLimit(employee: EmployeeCoefficientSource | null | undefined) {
    return normalizeEmployeeMaxCoefficient(employee?.role, employee?.maxCoefficient ?? DEFAULT_MAX_COEFFICIENT);
}

export function clampShiftCoefficient(value: string | number | null | undefined, employee: EmployeeCoefficientSource | null | undefined) {
    const parsed = Number(value);
    const coefficient = Number.isFinite(parsed) ? parsed : MIN_COEFFICIENT;

    return clampNumber(coefficient, MIN_COEFFICIENT, getEmployeeShiftCoefficientLimit(employee));
}

export function calculateSeniorityBonus(
    employee: EmployeeSenioritySource | null | undefined,
    baseSalary: number,
    periodEnd: Date,
    today = new Date(),
): SeniorityBonusResult {
    const hireDate = parseISO(employee?.hireDate || '');
    const dismissalDate = parseISO(employee?.dismissalDate || '');
    const cutoff = min([startOfDay(periodEnd), startOfDay(today)]);
    const calculationEndDate = dismissalDate < cutoff ? dismissalDate : cutoff;
    const months = isValid(hireDate)
        ? Math.max(0, differenceInMonths(calculationEndDate, hireDate))
        : 0;

    if (!isSeniorityBonusEligible(employee)) {
        return { months, percent: 0, bonus: 0 };
    }

    let percent = 0;
    if (months >= 36) percent = 10;
    else if (months >= 24) percent = 7;
    else if (months >= 12) percent = 3;

    return {
        months,
        percent,
        bonus: Math.round(baseSalary * percent / 100),
    };
}
