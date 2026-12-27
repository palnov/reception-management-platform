import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import ts from 'typescript';

let mockEmployee = {
    id: 'test-employee',
    name: 'Александрова-Воронцова Александра Константиновна',
    hireDate: '2023-10-20',
    role: 'ADMIN',
    baseSalary: 30000,
};
let mockMonthlyChecklist = null;

const emptyRecords = { findMany: async () => [] };
const prisma = {
    employee: { findUnique: async () => mockEmployee },
    monthlyNorm: { findUnique: async () => null },
    monthlyChecklist: { findUnique: async () => mockMonthlyChecklist },
    payrollSnapshot: { findUnique: async () => null },
    exportTemplate: { findFirst: async () => null },
    shift: emptyRecords,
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

// 1. Standard layout check (no Дозапись row, gross total without 13% tax deduction)
{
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
    assert.equal(sheet.getCell('K3').value, 5900);
    assert.equal(sheet.getCell('L3').master.address, 'K3');
    assert.equal(sheet.getCell('L8').master.address, 'K8');
    assert.deepEqual(['A8', 'H8', 'K8'].map(address => sheet.getCell(address).value), [
        'Вид', 'Расчетная база', 'Начислено (руб.)',
    ]);
    assert.equal(sheet.getCell('A10').value, 'Оплата по окладу (по часам)');
    assert.equal(sheet.getCell('K20').value, 900);
    assert.equal(sheet.getCell('A21').value, 'Всего начислено');
    assert.equal(sheet.getCell('K21').value, 5900);
    assert.equal(sheet.getCell('A23').value, 'Утверждено (руководитель службы заботы)');
    assert.equal(sheet.getCell('A24').value, 'Сотрудник');
    for (const row of [23, 24]) {
        assert.equal(sheet.getCell('I' + row).border.bottom.style, 'thin');
        assert.equal(sheet.getCell('L' + row).border.bottom.style, 'thin');
    }
    assert.equal(sheet.rowCount, 24, 'The signature lines must be the last rows (no Дозапись row)');
}

// 2. Historical surname for Аникеева -> Воробьёва before 2026-07, SENIOR position -> Старший администратор, Дозапись merged into % от продаж with 7% base
{
    mockEmployee = {
        id: 'anikeeva',
        name: 'Аникеева Екатерина',
        hireDate: '2024-09-02',
        role: 'SENIOR',
        baseSalary: 40000,
    };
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
    assert.equal(juneSheet.getCell('E4').value, 'Старший администратор');
    assert.equal(juneSheet.getCell('A14').value, '% от продаж');
    assert.equal(juneSheet.getCell('H14').value, '5000');
    assert.equal(juneSheet.getCell('K14').value, 350);

    const julyWb = await ReportService.generateSalarySlipWorkbook('2026-07-01', 'anikeeva');
    const julySheet = julyWb.getWorksheet('Расчетный лист');
    assert.equal(julySheet.getCell('C3').value, 'Аникеева Екатерина');
    assert.equal(julySheet.getCell('E4').value, 'Старший администратор');
}

console.log('Salary slip layout, historical name, role, and sales-7% merge checks passed');
