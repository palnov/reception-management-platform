import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import ts from 'typescript';

const employee = {
    id: 'test-employee',
    name: 'Александрова-Воронцова Александра Константиновна',
    hireDate: '2023-10-20',
    role: 'ADMIN',
    baseSalary: 30000,
};
const emptyRecords = { findMany: async () => [] };
const prisma = {
    employee: { findUnique: async () => employee },
    monthlyNorm: { findUnique: async () => null },
    monthlyChecklist: { findUnique: async () => null },
    shift: emptyRecords,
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

const generated = await ReportService.generateSalarySlipWorkbook('2024-10-01', employee.id);
const workbook = new ExcelJS.Workbook();
await workbook.xlsx.load(await generated.xlsx.writeBuffer());
const sheet = workbook.getWorksheet('Расчетный лист');

assert.equal(sheet.columnCount, 12, 'The header and report must end at the accrual table edge');
assert.equal(sheet.getCell('A1').value, 'Организация: Первый ДМЦ');
assert.equal(sheet.getCell('A2').value, 'РАСЧЕТНЫЙ ЛИСТОК ЗА ОКТЯБРЬ 2024');
assert.equal(sheet.getCell('C3').value, employee.name);
assert.equal(sheet.getCell('C3').alignment.wrapText, true);
assert.equal(sheet.getCell('I3').value, 'К выплате:');
assert.equal(sheet.getCell('K3').value, 5900);
assert.equal(sheet.getCell('L3').master.address, 'K3');
assert.equal(sheet.getCell('L8').master.address, 'K8');
assert.deepEqual(['A8', 'H8', 'K8'].map(address => sheet.getCell(address).value), [
    'Вид', 'Расчетная база', 'Начислено (руб.)',
]);
assert.equal(sheet.getCell('K20').value, 900);
assert.equal(sheet.getCell('A21').value, 'Дозапись');
assert.equal(sheet.getCell('K21').value, 0);
assert.equal(sheet.getCell('A22').value, 'Всего начислено');
assert.equal(sheet.getCell('K22').value, 5900);
assert.equal(sheet.getCell('A24').value, 'Утверждено (руководитель службы заботы)');
assert.equal(sheet.getCell('A25').value, 'Сотрудник');
for (const row of [24, 25]) {
    assert.equal(sheet.getCell('I' + row).border.bottom.style, 'thin');
    assert.equal(sheet.getCell('L' + row).border.bottom.style, 'thin');
}
assert.equal(sheet.rowCount, 25, 'The signature lines must be the last rows');
