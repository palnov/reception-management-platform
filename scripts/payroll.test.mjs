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
    applyExportTemplateToPayslip,
    buildPayslipFromPayroll,
    computeSalesBaseForBonus,
    DEFAULT_EXPORT_TEMPLATE_CONFIG,
    parseExportTemplateConfig,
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

// 4. Zero-hours employee must NOT get seniority, quality, or checklist bonus (both before and after 2026-05)
{
    for (const monthStr of ['2026-03', '2026-10']) {
        const zeroResult = calculateEmployeePayroll({
            employee: {
                id: 'emp-zero',
                name: 'Асланова Туту',
                role: 'ADMIN',
                baseSalary: 33600,
                hireDate: '2022-06-15',
            },
            monthStr,
            periodEnd: new Date(`${monthStr}-28T00:00:00.000Z`),
            monthNorm: 176,
            shifts: [],
            promotionSales: [],
            registrationKpis: [],
            monthlyChecklist: { percentage: 95 },
            dailyChecklists: [],
        });
        assert.equal(zeroResult.seniorityBonus, 0, `${monthStr}: zero-hours employee must not get seniority bonus`);
        assert.equal(zeroResult.qualityBonus, 0, `${monthStr}: zero-hours employee must not get quality bonus`);
        assert.equal(zeroResult.checklistBonus, 0, `${monthStr}: zero-hours employee must not get checklist bonus`);
        assert.equal(zeroResult.totalAccrued, 0, `${monthStr}: zero-hours employee total must be 0`);
    }
}

// 5. Raw payslip preserves kopeks and unmerged metrics; metricRules handles redirects, hides, cycles, and legacy migration
{
    const calc = calculateEmployeePayroll({
        employee: { id: 'emp-rec', name: 'Аникеева Екатерина', role: 'SENIOR', baseSalary: 40000, hireDate: '2024-09-02' },
        monthStr: '2026-06',
        periodEnd: new Date('2026-06-30T00:00:00.000Z'),
        monthNorm: 167,
        shifts: [{ date: '2026-06-02', type: 'REGULAR', hours: 143, coefficient: 1.0 }],
        promotionSales: [{ price: 10000, bonus: 700 }],
        registrationKpis: [{ totalScore: 30, maxScore: 30, count: 10 }],
        monthlyChecklist: { percentage: 95, additionalEntryCount: 4, sickLeaveOpening: 1, cardCreation: 2 },
        dailyChecklists: [],
    });

    const rawDoc = buildPayslipFromPayroll({ payroll: calc, month: '2026-06', monthNorm: 167 });
    assert.equal(rawDoc.source, 'AUTO');
    assert.equal(rawDoc.employeeName, 'Воробьёва Екатерина');
    assert.equal(rawDoc.employeePosition, 'Старший администратор');
    // basePay keeps 2 decimal places (40000 / 167 * 143 = 34251.50)
    assert.equal(rawDoc.items.find((i) => i.key === 'base_pay')?.amount, 34251.5);
    assert.equal(rawDoc.items.find((i) => i.key === 'additional_entry')?.amount, 200);
    assert.equal(rawDoc.items.find((i) => i.key === 'sales')?.amount, 700);
    assert.equal(rawDoc.items.find((i) => i.key === 'sales')?.baseText, '10000');

    // Default rule redirects Дозапись -> % от продаж with 7% base recalculation
    const defaultApplied = applyExportTemplateToPayslip(rawDoc, DEFAULT_EXPORT_TEMPLATE_CONFIG);
    assert.equal(defaultApplied.items.some((i) => i.key === 'additional_entry'), false);
    const salesRow = defaultApplied.items.find((i) => i.key === 'sales');
    assert.ok(salesRow);
    assert.equal(salesRow.amount, 900);
    assert.equal(salesRow.baseText, String(computeSalesBaseForBonus(900)));

    // Switching additional_entry to show restores separate row and original sales
    const showApplied = applyExportTemplateToPayslip(rawDoc, {
        ...DEFAULT_EXPORT_TEMPLATE_CONFIG,
        metricRules: { additional_entry: { action: 'show' } },
    });
    assert.equal(showApplied.items.find((i) => i.key === 'additional_entry')?.amount, 200);
    assert.equal(showApplied.items.find((i) => i.key === 'sales')?.amount, 700);
    assert.equal(showApplied.items.find((i) => i.key === 'sales')?.baseText, '10000');

    // Custom redirect (cards -> sales at 7%, eln -> hide) + intensity redirect cycle safety
    const customApplied = applyExportTemplateToPayslip(rawDoc, {
        ...DEFAULT_EXPORT_TEMPLATE_CONFIG,
        metricRules: {
            additional_entry: { action: 'redirect', targetKey: 'sales', recalcMode: 'percent_of_base', percentRate: 7 },
            cards: { action: 'redirect', targetKey: 'intensity', recalcMode: 'keep' },
            eln: { action: 'hide' },
        },
    });
    assert.equal(customApplied.items.some((i) => i.key === 'cards'), false);
    assert.equal(customApplied.items.find((i) => i.key === 'intensity')?.amount, 120);
    assert.equal(customApplied.items.find((i) => i.key === 'eln')?.visible, false);

    // Cycle protection: A -> B and B -> A must not loop infinitely
    const cyclicApplied = applyExportTemplateToPayslip(rawDoc, {
        ...DEFAULT_EXPORT_TEMPLATE_CONFIG,
        metricRules: {
            cards: { action: 'redirect', targetKey: 'eln', recalcMode: 'keep' },
            eln: { action: 'redirect', targetKey: 'cards', recalcMode: 'keep' },
        },
    });
    assert.ok(cyclicApplied.items.some((i) => i.key === 'cards'));
    assert.ok(cyclicApplied.items.some((i) => i.key === 'eln'));

    // Legacy config migration ({ hiddenKeys, additionalEntryMode })
    const migratedMerge = parseExportTemplateConfig(
        JSON.stringify({ hiddenKeys: ['eln'], additionalEntryMode: 'merge_into_sales', hideZeroRows: true })
    );
    assert.deepEqual(migratedMerge.metricRules.eln, { action: 'hide' });
    assert.deepEqual(migratedMerge.metricRules.additional_entry, {
        action: 'redirect',
        targetKey: 'sales',
        recalcMode: 'percent_of_base',
        percentRate: 7,
    });
    assert.equal(migratedMerge.hideZeroRows, true);

    const migratedShow = parseExportTemplateConfig(
        JSON.stringify({ additionalEntryMode: 'show_row' })
    );
    assert.deepEqual(migratedShow.metricRules.additional_entry, { action: 'show' });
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
