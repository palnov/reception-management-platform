import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { PrismaClient } from '@prisma/client';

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
    buildPayslipFromPayroll,
    reconcilePayslipToAccountant,
    recalculatePayslipTotals,
} = require('../lib/payslip-builder.ts');
const { getEmployeeNameForMonth, getEmployeePayslipPosition } = require('../lib/employee-roles.ts');
Module._load = originalLoad;

function normalizeKey(fio) {
    const parts = String(fio || '').trim().replace(/ё/g, 'е').replace(/Ё/g, 'Е').split(/\s+/);
    let surname = parts[0] || '';
    const first = parts[1] || '';
    if (surname === 'Воробьева' && first === 'Екатерина') {
        surname = 'Аникеева';
    }
    return `${surname} ${first}`.trim();
}

const inputPath = process.argv[2];
const rawJson = inputPath && inputPath !== '-'
    ? readFileSync(inputPath, 'utf8')
    : readFileSync(0, 'utf8');
const targets = JSON.parse(rawJson);

const prisma = new PrismaClient();

try {
    const allEmployees = await prisma.employee.findMany({
        orderBy: { sortOrder: 'asc' },
        include: { roleHistory: true, salaryHistory: true, nameHistory: { orderBy: { startDate: 'asc' } } },
    });
    const empByKey = new Map();
    for (const emp of allEmployees) {
        empByKey.set(normalizeKey(emp.name), emp);
    }

    const norms = await prisma.monthlyNorm.findMany();
    const normMap = new Map(norms.map((n) => [n.month, n.hours]));

    const months = [...new Set(targets.map((t) => t.month))].sort();
    let reconciledCount = 0;
    let mismatchCount = 0;
    const unmatched = [];

    for (const month of months) {
        const [y, m] = month.split('-').map(Number);
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const start = `${month}-01`;
        const end = `${month}-${String(lastDay).padStart(2, '0')}`;
        const periodEnd = new Date(Date.UTC(y, m - 1, lastDay));
        const monthNorm = normMap.get(month) || 176;

        const [shifts, kpis, sales, regs, mc, dc] = await Promise.all([
            prisma.shift.findMany({ where: { date: { gte: start, lte: end }, isDeleted: false } }),
            prisma.kpiRecord.findMany({ where: { date: { gte: start, lte: end } } }),
            prisma.promotionSale.findMany({ where: { date: { gte: start, lte: end } } }),
            prisma.registrationKpi.findMany({ where: { date: { gte: start, lte: end } } }),
            prisma.monthlyChecklist.findMany({ where: { month } }),
            prisma.dailyChecklist.findMany({ where: { date: { gte: start, lte: end } } }),
        ]);

        const monthTargets = targets.filter((t) => t.month === month);
        for (const t of monthTargets) {
            const emp = empByKey.get(normalizeKey(t.matchKey || t.accFio));
            if (!emp) {
                unmatched.push(`${month}: ${t.accFio}`);
                continue;
            }

            const rHist = emp.roleHistory
                .filter((h) => h.startDate <= end && (!h.endDate || h.endDate >= start))
                .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
            const sHist = emp.salaryHistory
                .filter((h) => h.startDate <= end && (!h.endDate || h.endDate >= start))
                .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];

            const resolvedRole = rHist?.role || emp.role;
            const resolvedSalary = sHist?.baseSalary ?? emp.baseSalary;

            const payroll = calculateEmployeePayroll({
                employee: {
                    id: emp.id,
                    name: emp.name,
                    role: resolvedRole,
                    baseSalary: resolvedSalary,
                    hireDate: emp.hireDate,
                    dismissalDate: emp.dismissalDate,
                },
                monthStr: month,
                periodEnd,
                monthNorm,
                shifts: shifts.filter((s) => s.employeeId === emp.id),
                kpiRecords: kpis.filter((k) => k.employeeId === emp.id),
                promotionSales: sales.filter((s) => s.employeeId === emp.id),
                registrationKpis: regs.filter((r) => r.employeeId === emp.id),
                monthlyChecklist: mc.find((c) => c.employeeId === emp.id) || null,
                dailyChecklists: dc.filter((d) => d.employeeId === emp.id),
            });

            const baseDoc = buildPayslipFromPayroll({
                payroll,
                month,
                monthNorm,
                branch: emp.branch,
                additionalEntryMode: 'merge_into_sales',
                nameHistory: emp.nameHistory,
            });

            const reconciled = reconcilePayslipToAccountant(baseDoc, {
                basePay: t.basePay,
                kpiTotal: t.kpiTotal,
                days: t.days,
                hours: t.hours,
                employeeName: getEmployeeNameForMonth(emp.name, month, emp.nameHistory),
                employeePosition: getEmployeePayslipPosition(resolvedRole),
            });

            const totals = recalculatePayslipTotals(reconciled.items, false);
            const diffBase = Math.abs(totals.basePay - t.basePay);
            const diffKpi = Math.abs(totals.kpiTotal - t.kpiTotal);
            if (diffBase > 0.02 || diffKpi > 0.02) {
                mismatchCount += 1;
                console.error(`MISMATCH ${month} ${emp.name}: base=${totals.basePay}/${t.basePay} kpi=${totals.kpiTotal}/${t.kpiTotal}`);
            }

            const now = new Date().toISOString();
            await prisma.payrollSnapshot.upsert({
                where: { month_employeeId: { month, employeeId: emp.id } },
                update: {
                    employeeName: reconciled.employeeName,
                    employeeRole: reconciled.employeeRole,
                    employeePosition: reconciled.employeePosition,
                    employeeBranch: reconciled.employeeBranch,
                    baseSalary: reconciled.baseSalary,
                    monthNorm: reconciled.monthNorm,
                    daysWorked: reconciled.daysWorked,
                    rawHours: reconciled.rawHours,
                    basePay: totals.basePay,
                    kpiTotal: totals.kpiTotal,
                    totalAccrued: totals.totalAccrued,
                    itemsJson: JSON.stringify(reconciled.items),
                    source: 'ACCOUNTANT_RECONCILED',
                    updatedAt: now,
                    updatedBy: 'Бухгалтер (сверка 1С)',
                },
                create: {
                    month,
                    employeeId: emp.id,
                    employeeName: reconciled.employeeName,
                    employeeRole: reconciled.employeeRole,
                    employeePosition: reconciled.employeePosition,
                    employeeBranch: reconciled.employeeBranch,
                    baseSalary: reconciled.baseSalary,
                    monthNorm: reconciled.monthNorm,
                    daysWorked: reconciled.daysWorked,
                    rawHours: reconciled.rawHours,
                    basePay: totals.basePay,
                    kpiTotal: totals.kpiTotal,
                    totalAccrued: totals.totalAccrued,
                    itemsJson: JSON.stringify(reconciled.items),
                    source: 'ACCOUNTANT_RECONCILED',
                    createdAt: now,
                    updatedAt: now,
                    updatedBy: 'Бухгалтер (сверка 1С)',
                },
            });
            reconciledCount += 1;
        }
    }

    console.log(JSON.stringify({ reconciledCount, mismatchCount, unmatched }));
} finally {
    await prisma.$disconnect();
}
