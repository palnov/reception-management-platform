import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import ts from 'typescript';

let mockEmployee = {
    id: 'test-employee',
    name: 'Александрова-Воронцова Александра Константиновна',
    hireDate: '2023-10-20',
    role: 'ADMIN',
    baseSalary: 30000,
    nameHistory: [],
};
let mockMonthlyChecklist = null;
let mockShifts = [];
let mockEmployeesList = [];

const emptyRecords = { findMany: async () => [] };
const prisma = {
    employee: {
        findUnique: async () => mockEmployee,
        findMany: async () => mockEmployeesList,
    },
    monthlyNorm: { findUnique: async () => null },
    monthlyChecklist: { findUnique: async () => mockMonthlyChecklist },
    payrollSnapshot: {
        findUnique: async () => null,
        findMany: async () => [],
    },
    exportTemplate: { findFirst: async () => null },
    shift: { findMany: async () => mockShifts },
    kpiRecord: emptyRecords,
    promotionSale: emptyRecords,
    registrationKpi: emptyRecords,
    dailyChecklist: emptyRecords,
};

const require = Module.createRequire(import.meta.url);
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === '@/lib/prisma') return { prisma };
    const resolved = request.startsWith('@/') ? fileURLToPath(new URL('../' + request.slice(2), import.meta.url)) : request;
    return originalLoad.call(this, resolved, parent, isMain);
};
require.extensions['.ts'] = (module, filename) => {
    const source = readFileSync(filename, 'utf8');
    const compilerOptions = { module: ts.ModuleKind.CommonJS, esModuleInterop: true };
    module._compile(ts.transpileModule(source, { compilerOptions }).outputText, filename);
};
const { ReportService } = require('../lib/report-service.ts');
Module._load = originalLoad;

// 1. Standard layout check with a worked shift (no Дозапись row by default, gross total without 13% tax deduction)
{
    mockShifts = [{ date: '2024-10-05', type: 'REGULAR', hours: 176, coefficient: 1.0, isDeleted: false }];
    const generated = await ReportService.generateSalarySlipWorkbook('2024-10-01', mockEmployee.id);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await generated.xlsx.writeBuffer());
    const sheet = workbook.getWorksheet('Расчетный лист');

    assert.equal(sheet.columnCount, 12, 'The header and report must end at the accrual table edge');
    assert.equal(sheet.getCell('A1').value, 'Организация: Первый ДМЦ');
    assert.equal(sheet.getCell('A2').value, 'РАСЧЕТНЫЙ ЛИСТОК ЗА ОКТЯБРЬ 2024');
    assert.equal(sheet.getCell('C3').value, mockEmployee.name);
    assert.equal(sheet.getCell('C3').alignment.wrapText, true);
    assert.equal(sheet.getCell('I3').value, 'К выплате:');
    assert.equal(sheet.getCell('K3').value, 35900);
    assert.equal(sheet.getCell('L3').master.address, 'K3');
    assert.equal(sheet.getCell('L8').master.address, 'K8');
    assert.deepEqual(['A8', 'H8', 'K8'].map(address => sheet.getCell(address).value), [
        'Вид', 'Расчетная база', 'Начислено (руб.)',
    ]);
    assert.equal(sheet.getCell('A10').value, 'Оплата по окладу (по часам)');
    assert.equal(sheet.getCell('K20').value, 900);
    assert.equal(sheet.getCell('A21').value, 'Всего начислено');
    assert.equal(sheet.getCell('K21').value, 35900);
    assert.equal(sheet.getCell('A23').value, 'Утверждено (руководитель службы заботы)');
    assert.equal(sheet.getCell('A24').value, 'Сотрудник');
    for (const row of [23, 24]) {
        assert.equal(sheet.getCell('I' + row).border.bottom.style, 'thin');
        assert.equal(sheet.getCell('L' + row).border.bottom.style, 'thin');
    }
    assert.equal(sheet.rowCount, 24, 'The signature lines must be the last rows (no Дозапись row)');
}

// 1b. Zero-hours employee must receive 0 total (no phantom seniority or quality bonus)
{
    mockShifts = [];
    mockMonthlyChecklist = null;
    const zeroWb = await ReportService.generateSalarySlipWorkbook('2024-10-01', mockEmployee.id);
    const zeroSheet = zeroWb.getWorksheet('Расчетный лист');
    assert.equal(zeroSheet.getCell('K3').value, 0);
    assert.equal(zeroSheet.getCell('K21').value, 0);
}

// 2. Historical surname via DB nameHistory (no parentheses in Excel), SENIOR position -> Старший администратор, Дозапись redirected to % от продаж with 7% base
{
    mockEmployee = {
        id: 'anikeeva',
        name: 'Аникеева Екатерина',
        hireDate: '2024-09-02',
        role: 'SENIOR',
        baseSalary: 40000,
        nameHistory: [
            { id: 'nh-1', name: 'Воробьёва Екатерина', startDate: '2024-09-02', endDate: '2026-06-30' },
            { id: 'nh-2', name: 'Аникеева Екатерина', startDate: '2026-07-01', endDate: null },
        ],
    };
    mockShifts = [{ date: '2026-06-05', type: 'REGULAR', hours: 176, coefficient: 1.0, isDeleted: false }];
    mockMonthlyChecklist = {
        additionalEntryCount: 7, // 350 rub -> merged into sales -> base = 5000 (7% of 5000 = 350)
        percentage: 0,
        sickLeaveOpening: 0,
        sickLeaveClosing: 0,
        cardCreation: 0,
    };

    const juneWb = await ReportService.generateSalarySlipWorkbook('2026-06-01', 'anikeeva');
    const juneSheet = juneWb.getWorksheet('Расчетный лист');
    assert.equal(juneSheet.getCell('C3').value, 'Воробьёва Екатерина');
    assert.ok(!String(juneSheet.getCell('C3').value).includes('('), 'Excel payslip must not contain parenthetical former names');
    assert.equal(juneSheet.getCell('E4').value, 'Старший администратор');
    assert.equal(juneSheet.getCell('A14').value, '% от продаж');
    assert.equal(juneSheet.getCell('H14').value, '5000');
    assert.equal(juneSheet.getCell('K14').value, 350);
    assert.equal(juneSheet.rowCount, 24);

    // Overriding templateConfig to show additional_entry separately restores the row and leaves sales at 0
    const juneShowRowWb = await ReportService.generateSalarySlipWorkbook('2026-06-01', 'anikeeva', {
        templateConfig: {
            metricRules: { additional_entry: { action: 'show' } },
            hideZeroRows: false,
            headerTotalMode: 'gross',
            includeHiddenInTotal: false,
        },
    });
    const juneShowRowSheet = juneShowRowWb.getWorksheet('Расчетный лист');
    assert.equal(juneShowRowSheet.getCell('A14').value, '% от продаж');
    assert.equal(juneShowRowSheet.getCell('K14').value, 0);
    assert.equal(juneShowRowSheet.getCell('A21').value, 'Дозапись');
    assert.equal(juneShowRowSheet.getCell('K21').value, 350);
    assert.equal(juneShowRowSheet.rowCount, 25);

    mockShifts = [{ date: '2026-07-05', type: 'REGULAR', hours: 176, coefficient: 1.0, isDeleted: false }];
    const julyWb = await ReportService.generateSalarySlipWorkbook('2026-07-01', 'anikeeva');
    const julySheet = julyWb.getWorksheet('Расчетный лист');
    assert.equal(julySheet.getCell('C3').value, 'Аникеева Екатерина');
    assert.ok(!String(julySheet.getCell('C3').value).includes('('), 'Excel payslip must not contain parenthetical former names');
    assert.equal(julySheet.getCell('E4').value, 'Старший администратор');
}

// 3. DB nameHistory overrides employee.name for custom surname change
{
    mockEmployee = {
        id: 'custom-change',
        name: 'Смирнова Ольга',
        hireDate: '2025-01-01',
        role: 'ADMIN',
        baseSalary: 30000,
        nameHistory: [
            { id: 'c-1', name: 'Кузнецова Ольга', startDate: '2025-01-01', endDate: '2026-08-31' },
            { id: 'c-2', name: 'Смирнова Ольга', startDate: '2026-09-01', endDate: null },
        ],
    };
    mockShifts = [{ date: '2026-08-05', type: 'REGULAR', hours: 176, coefficient: 1.0, isDeleted: false }];
    mockMonthlyChecklist = null;

    const augWb = await ReportService.generateSalarySlipWorkbook('2026-08-01', 'custom-change');
    const augSheet = augWb.getWorksheet('Расчетный лист');
    assert.equal(augSheet.getCell('C3').value, 'Кузнецова Ольга');

    mockShifts = [{ date: '2026-09-05', type: 'REGULAR', hours: 176, coefficient: 1.0, isDeleted: false }];
    const sepWb = await ReportService.generateSalarySlipWorkbook('2026-09-01', 'custom-change');
    const sepSheet = sepWb.getWorksheet('Расчетный лист');
    assert.equal(sepSheet.getCell('C3').value, 'Смирнова Ольга');
}

// 4. generateAllSalarySlipsZip includes ONLY employees who actually worked during the month
{
    mockEmployeesList = [
        { id: 'worked-may', name: 'Работник Майский', hireDate: '2025-01-01', dismissalDate: '', role: 'ADMIN', baseSalary: 30000, nameHistory: [] },
        { id: 'future-hire', name: 'Сергеева Надежда', hireDate: '2026-08-25', dismissalDate: '', role: 'ADMIN', baseSalary: 30000, nameHistory: [] },
        { id: 'zero-shift', name: 'Без Смен', hireDate: '2024-01-01', dismissalDate: '', role: 'ADMIN', baseSalary: 30000, nameHistory: [] },
        { id: 'dismissed-before', name: 'Уволен Ранее', hireDate: '2024-01-01', dismissalDate: '2026-04-01', role: 'ADMIN', baseSalary: 30000, nameHistory: [] },
    ];
    mockEmployee = mockEmployeesList[0];
    mockShifts = [
        { employeeId: 'worked-may', date: '2026-05-10', type: 'REGULAR', hours: 11, coefficient: 1.0, isDeleted: false },
    ];
    mockMonthlyChecklist = null;

    const zipBuf = await ReportService.generateAllSalarySlipsZip('2026-05-01');
    const zip = await JSZip.loadAsync(zipBuf);
    const fileNames = Object.keys(zip.files).sort();
    assert.deepEqual(fileNames, ['Работник_Майский_2026-05.xlsx']);
}

console.log('Salary slip layout, historical name, role, zero-hours, configurable metric-rule, and active-month ZIP checks passed');
