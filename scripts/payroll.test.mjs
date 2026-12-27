import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const require = Module.createRequire(import.meta.url);
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    const resolved = request.startsWith('@/')
        ? fileURLToPath(new URL('../' + request.slice(2), import.meta.url))
        : request;
    return originalLoad.call(this, resolved, parent, isMain);
};
require.extensions['.ts'] = (module, filename) => {
    const source = readFileSync(filename, 'utf8');
    const compilerOptions = { module: ts.ModuleKind.CommonJS, esModuleInterop: true };
    module._compile(ts.transpileModule(source, { compilerOptions }).outputText, filename);
};

const { calculateEmployeePayroll } = require('../lib/payroll.ts');
const {
    getEmployeeFormerNameNote,
    getEmployeeNameForMonth,
} = require('../lib/employee-roles.ts');
const {
    buildPayslipFromPayroll,
    computeSalesBaseForBonus,
    reconcilePayslipToAccountant,
    recalculatePayslipTotals,
} = require('../lib/payslip-builder.ts');
Module._load = originalLoad;

// 1. Full payroll calculation with regular shifts, archive work, bonuses, additionalEntry, and proration (2026-05+)
{
    const result = calculateEmployeePayroll({
        employee: {
            id: 'emp-1',
            name: 'Тестовый Сотрудник',
            role: 'ADMIN',
            baseSalary: 44000,
            hireDate: '2024-01-01',
            dismissalDate: '2026-05-20',
        },
        monthStr: '2026-05',
        periodEnd: new Date('2026-05-31T00:00:00.000Z'),
        monthNorm: 176,
        shifts: [
            { date: '2026-05-05', type: 'REGULAR', hours: 88, coefficient: 1.2, cabinetClosed: true, centerClosed: false, isActingLead: true, isTrainee: true },
            { date: '2026-05-10', type: 'ARCHIVE_WORK', hours: 11, coefficient: 1.0, cabinetClosed: false, centerClosed: true },
            // Must be excluded: on dismissalDate
            { date: '2026-05-20', type: 'REGULAR', hours: 11, coefficient: 1.5, cabinetClosed: true, centerClosed: true, isTrainee: true },
            // Must be excluded: soft-deleted
            { date: '2026-05-12', type: 'REGULAR', hours: 11, coefficient: 1.0, isDeleted: true },
        ],
        kpiRecords: [{ qualityScore: 90, salesBonus: 100 }],
        promotionSales: [{ price: 10000, bonus: 700 }],
        registrationKpis: [{ totalScore: 29, maxScore: 30, count: 10 }],
        monthlyChecklist: {
            percentage: 92,
            sickLeaveOpening: 2,
            sickLeaveClosing: 3,
            additionalEntryCount: 4,
            cardCreation: 5,
        },
        dailyChecklists: [],
    });

    assert.equal(result.daysWorked, 1);
    assert.equal(result.rawHours, 88);
    assert.equal(Math.round(result.basePay), 22000);
    assert.equal(Math.round(result.coeffBonus), 4400);
    assert.equal(result.dayOffHours, 11);
    assert.equal(Math.round(result.dayOffPay), 3500);
    assert.equal(result.closingDays, 2);
    assert.equal(result.closingBonuses, 750);
    // 2026-05 is after acting-lead cutoff (2026-04), so appliedActingLeadBonus must be 0
    assert.equal(result.actingLeadBonus, 250);
    assert.equal(result.appliedActingLeadBonus, 0);
    assert.equal(result.traineeDays, 1);
    assert.equal(result.traineeBonus, 500);
    assert.equal(result.salesBonus, 800);
    assert.equal(result.sickLeaveBonus, 2 * 130 + 3 * 80);
    assert.equal(result.additionalEntryBonus, 200);
    assert.equal(result.cardBonus, 300);
    // Prorated by 88/176 = 0.5
    assert.equal(result.checklistBonus, 2500);
    assert.equal(result.qualityBonus, 2500);
    // Tax & toPay consistency
    assert.equal(result.totalAccrued, Math.round(result.totalPay));
    assert.equal(result.tax, Math.round(result.totalAccrued * 0.13));
    assert.equal(result.toPay, result.totalAccrued - result.tax);
}

// 2. Quality edge case: registration records with count=0 and maxScore=0 must yield 0%, NOT 100%
{
    const result = calculateEmployeePayroll({
        employee: { id: 'emp-2', name: 'Zero Reg', role: 'ADMIN', baseSalary: 30000 },
        monthStr: '2026-03',
        periodEnd: new Date('2026-03-31T00:00:00.000Z'),
        monthNorm: 176,
        shifts: [{ date: '2026-03-02', type: 'REGULAR', hours: 11, coefficient: 1.0, isActingLead: true }],
        promotionSales: [],
        registrationKpis: [{ totalScore: 0, maxScore: 0, count: 0 }],
        monthlyChecklist: null,
        dailyChecklists: [],
    });

    assert.equal(result.avgQuality, 0);
    assert.equal(result.qualityBonus, 0);
    // 2026-03 is before 2026-04 cutoff, so actingLeadBonus IS applied
    assert.equal(result.appliedActingLeadBonus, 250);
}

// 3. HOSPITALIZATION_MANAGER with 0 registrations must NOT get phantom 5000 rub quality bonus
{
    const result = calculateEmployeePayroll({
        employee: { id: 'emp-hosp', name: 'Абузярова Гельсина', role: 'HOSPITALIZATION_MANAGER', baseSalary: 50000, hireDate: '2016-06-01' },
        monthStr: '2026-06',
        periodEnd: new Date('2026-06-30T00:00:00.000Z'),
        monthNorm: 167,
        shifts: [{ date: '2026-06-02', type: 'REGULAR', hours: 167, coefficient: 1.0 }],
        promotionSales: [],
        registrationKpis: [],
        monthlyChecklist: null,
        dailyChecklists: [],
    });
    assert.equal(result.avgQuality, 0);
    assert.equal(result.qualityBonus, 0);
    assert.equal(result.seniorityBonus, 0);
}

// 4. Reconciliation puts positive KPI delta + additionalEntry into sales with exact 7% base
{
    const calc = calculateEmployeePayroll({
        employee: { id: 'emp-rec', name: 'Аникеева Екатерина', role: 'SENIOR', baseSalary: 40000, hireDate: '2024-09-02' },
        monthStr: '2026-06',
        periodEnd: new Date('2026-06-30T00:00:00.000Z'),
        monthNorm: 167,
        shifts: [{ date: '2026-06-02', type: 'REGULAR', hours: 167, coefficient: 1.0 }],
        promotionSales: [{ price: 10000, bonus: 700 }],
        registrationKpis: [{ totalScore: 30, maxScore: 30, count: 10 }],
        monthlyChecklist: { percentage: 95, additionalEntryCount: 4 },
        dailyChecklists: [],
    });
    const doc = buildPayslipFromPayroll({ payroll: calc, month: '2026-06', monthNorm: 167 });
    const reconciled = reconcilePayslipToAccountant(doc, {
        basePay: 39877.84,
        kpiTotal: 15000,
        days: 20,
        hours: 160,
    });
    const totals = recalculatePayslipTotals(reconciled.items, false);
    assert.equal(reconciled.employeeName, 'Воробьёва Екатерина');
    assert.equal(reconciled.employeePosition, 'Старший администратор');
    assert.equal(totals.basePay, 39877.84);
    assert.equal(totals.kpiTotal, 15000);
    assert.equal(totals.totalAccrued, 54877.84);
    const salesRow = reconciled.items.find((i) => i.key === 'sales');
    assert.ok(salesRow);
    assert.equal(salesRow.baseText, String(computeSalesBaseForBonus(salesRow.amount)));
    assert.equal(Math.round(Number(salesRow.baseText) * 0.07), Math.round(salesRow.amount));
    assert.equal(reconciled.items.some((i) => i.key === 'additional_entry'), false);
}

// 5. DB-backed name history resolution and UI former-name notes
{
    const history = [
        { id: '1', name: 'Иванова Анна', startDate: '2024-01-10', endDate: '2025-05-31' },
        { id: '2', name: 'Петрова Анна', startDate: '2025-06-01', endDate: '2026-08-31' },
        { id: '3', name: 'Сидорова Анна', startDate: '2026-09-01', endDate: null },
    ];

    assert.equal(getEmployeeNameForMonth('Сидорова Анна', '2025-05', history), 'Иванова Анна');
    assert.equal(getEmployeeNameForMonth('Сидорова Анна', '2025-06', history), 'Петрова Анна');
    assert.equal(getEmployeeNameForMonth('Сидорова Анна', '2026-08', history), 'Петрова Анна');
    assert.equal(getEmployeeNameForMonth('Сидорова Анна', '2026-09', history), 'Сидорова Анна');
    assert.equal(getEmployeeNameForMonth('Сидорова Анна', '2027-01', history), 'Сидорова Анна');

    assert.equal(
        getEmployeeFormerNameNote({ currentName: 'Сидорова Анна', nameHistory: history }),
        'бывш. Иванова, Петрова'
    );
    assert.equal(
        getEmployeeFormerNameNote({
            currentName: 'Сидорова Анна',
            displayName: 'Иванова Анна',
            nameHistory: history,
        }),
        'сейчас: Сидорова'
    );
    assert.equal(
        getEmployeeFormerNameNote({
            currentName: 'Новикова Ольга',
            nameHistory: [{ id: '1', name: 'Новикова Ольга', startDate: '2025-01-01', endDate: null }],
        }),
        null
    );
    // Fallback static mapping check
    assert.equal(
        getEmployeeFormerNameNote({ currentName: 'Аникеева Екатерина', nameHistory: [] }),
        'бывш. Воробьёва'
    );
}

console.log('Unified payroll calculation tests passed');
