import { endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import { prisma } from './prisma';
import { calculateEmployeePayroll } from './payroll';
import {
    applyExportTemplateToPayslip,
    buildPayslipFromPayroll,
    DEFAULT_EXPORT_TEMPLATE_CONFIG,
    parseExportTemplateConfig,
    recalculatePayslipTotals,
    type ExportTemplateConfig,
    type PayslipDocumentData,
    type PayslipLineItem,
} from './payslip-builder';

export async function getDefaultExportTemplate(reportType = 'SALARY_SLIP'): Promise<{
    id: string | null;
    name: string;
    reportType: string;
    config: ExportTemplateConfig;
}> {
    try {
        const existing = await prisma.exportTemplate.findFirst({
            where: { reportType, isDefault: true },
            orderBy: { updatedAt: 'desc' },
        });
        if (existing) {
            return {
                id: existing.id,
                name: existing.name,
                reportType: existing.reportType,
                config: parseExportTemplateConfig(existing.configJson),
            };
        }
    } catch {
        // Fallback safely if table is not yet initialized in unit test mocks
    }

    return {
        id: null,
        name: 'Стандартный шаблон',
        reportType,
        config: { ...DEFAULT_EXPORT_TEMPLATE_CONFIG },
    };
}

export async function saveDefaultExportTemplate(params: {
    reportType?: string;
    name?: string;
    config: ExportTemplateConfig;
    updatedBy?: string | null;
}) {
    const reportType = params.reportType || 'SALARY_SLIP';
    const name = params.name || 'Стандартный шаблон';
    const now = new Date().toISOString();
    const configJson = JSON.stringify(params.config);

    const existing = await prisma.exportTemplate.findFirst({
        where: { reportType, isDefault: true },
    });

    if (existing) {
        return prisma.exportTemplate.update({
            where: { id: existing.id },
            data: {
                name,
                configJson,
                updatedAt: now,
                updatedBy: params.updatedBy || null,
            },
        });
    }

    return prisma.exportTemplate.create({
        data: {
            name,
            reportType,
            configJson,
            isDefault: true,
            createdAt: now,
            updatedAt: now,
            updatedBy: params.updatedBy || null,
        },
    });
}

export function snapshotRowToDocument(row: {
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
    itemsJson: string;
    source: string;
}): PayslipDocumentData {
    let items: PayslipLineItem[] = [];
    try {
        const parsed = JSON.parse(row.itemsJson);
        if (Array.isArray(parsed)) items = parsed;
    } catch {
        items = [];
    }

    const source = row.source === 'MANUAL' ? 'MANUAL' : 'AUTO';

    return {
        month: row.month,
        employeeId: row.employeeId,
        employeeName: row.employeeName,
        employeeRole: row.employeeRole,
        employeePosition: row.employeePosition,
        employeeBranch: row.employeeBranch,
        baseSalary: row.baseSalary,
        monthNorm: row.monthNorm,
        daysWorked: row.daysWorked,
        rawHours: row.rawHours,
        basePay: row.basePay,
        kpiTotal: row.kpiTotal,
        totalAccrued: row.totalAccrued,
        items,
        source,
    };
}

export async function getPayslipSnapshot(month: string, employeeId: string): Promise<PayslipDocumentData | null> {
    if (!prisma.payrollSnapshot) return null;
    try {
        const row = await prisma.payrollSnapshot.findUnique({
            where: {
                month_employeeId: { month, employeeId },
            },
        });
        if (!row || row.source !== 'MANUAL') return null;
        return snapshotRowToDocument(row);
    } catch {
        return null;
    }
}

export async function savePayslipSnapshot(
    doc: PayslipDocumentData,
    updatedBy?: string | null
) {
    const totals = recalculatePayslipTotals(doc.items, false);
    const now = new Date().toISOString();
    const payload = {
        employeeName: doc.employeeName,
        employeeRole: doc.employeeRole,
        employeePosition: doc.employeePosition,
        employeeBranch: doc.employeeBranch || '',
        baseSalary: doc.baseSalary,
        monthNorm: doc.monthNorm,
        daysWorked: doc.daysWorked,
        rawHours: doc.rawHours,
        basePay: totals.basePay,
        kpiTotal: totals.kpiTotal,
        totalAccrued: totals.totalAccrued,
        itemsJson: JSON.stringify(doc.items),
        source: doc.source,
        updatedAt: now,
        updatedBy: updatedBy || null,
    };

    return prisma.payrollSnapshot.upsert({
        where: {
            month_employeeId: {
                month: doc.month,
                employeeId: doc.employeeId,
            },
        },
        update: payload,
        create: {
            month: doc.month,
            employeeId: doc.employeeId,
            createdAt: now,
            ...payload,
        },
    });
}

export async function computeMonthPayslips(params: {
    month: string;
    includeDismissed?: boolean;
    preferSnapshots?: boolean;
    applyTemplate?: boolean;
    templateConfig?: ExportTemplateConfig;
}): Promise<PayslipDocumentData[]> {
    const {
        month,
        includeDismissed = true,
        preferSnapshots = true,
        applyTemplate = true,
    } = params;

    const dateObj = parseISO(`${month}-01`);
    const startDate = startOfMonth(dateObj);
    const endDate = endOfMonth(dateObj);
    const startStr = format(startDate, 'yyyy-MM-dd');
    const endStr = format(endDate, 'yyyy-MM-dd');
    const dateFilter = { gte: startStr, lte: endStr };

    const template = params.templateConfig ?? (await getDefaultExportTemplate('SALARY_SLIP')).config;

    const [
        employees,
        normRecord,
        shifts,
        kpiRecords,
        sales,
        regs,
        dailyChecklists,
        monthlyChecklists,
        existingSnapshots,
    ] = await Promise.all([
        prisma.employee.findMany({
            where: {
                AND: [
                    { OR: [{ dismissalDate: '' }, { dismissalDate: { gte: startStr } }] },
                    { OR: [{ hireDate: '' }, { hireDate: { lte: endStr } }] },
                ],
            },
            orderBy: { sortOrder: 'asc' },
            include: {
                salaryHistory: {
                    where: {
                        startDate: { lte: endStr },
                        OR: [{ endDate: null }, { endDate: { gte: startStr } }],
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1,
                },
                roleHistory: {
                    where: {
                        startDate: { lte: endStr },
                        OR: [{ endDate: null }, { endDate: { gte: startStr } }],
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1,
                },
                nameHistory: {
                    orderBy: { startDate: 'asc' },
                    select: { id: true, name: true, startDate: true, endDate: true },
                },
            },
        }),
        prisma.monthlyNorm.findUnique({ where: { month } }),
        prisma.shift.findMany({ where: { date: dateFilter, isDeleted: false } }),
        prisma.kpiRecord.findMany({ where: { date: dateFilter } }),
        prisma.promotionSale.findMany({ where: { date: dateFilter } }),
        prisma.registrationKpi.findMany({ where: { date: dateFilter } }),
        prisma.dailyChecklist.findMany({ where: { date: dateFilter } }),
        prisma.monthlyChecklist.findMany({ where: { month } }),
        preferSnapshots && prisma.payrollSnapshot
            ? prisma.payrollSnapshot.findMany({ where: { month, source: 'MANUAL' } })
            : Promise.resolve([]),
    ]);

    const monthNorm = normRecord?.hours || 176;
    const snapshotMap = new Map(existingSnapshots.map((s) => [s.employeeId, snapshotRowToDocument(s)]));

    const groupByEmp = <T extends { employeeId: string }>(arr: T[]) => {
        const m = new Map<string, T[]>();
        for (const item of arr) {
            const list = m.get(item.employeeId);
            if (list) list.push(item);
            else m.set(item.employeeId, [item]);
        }
        return m;
    };

    const shiftsByEmp = groupByEmp(shifts);
    const kpisByEmp = groupByEmp(kpiRecords);
    const salesByEmp = groupByEmp(sales);
    const regsByEmp = groupByEmp(regs);
    const dailyByEmp = groupByEmp(dailyChecklists);
    const monthlyByEmp = new Map(monthlyChecklists.map((c) => [c.employeeId, c]));

    const result: PayslipDocumentData[] = [];
    const seenIds = new Set<string>();

    for (const emp of employees) {
        const resolvedRole = emp.roleHistory?.[0]?.role ?? emp.role;
        if (resolvedRole === 'MANAGER') continue;
        if (!includeDismissed && emp.dismissalDate && emp.dismissalDate <= endStr) continue;

        seenIds.add(emp.id);

        if (preferSnapshots && snapshotMap.has(emp.id)) {
            const snap = snapshotMap.get(emp.id)!;
            result.push(applyTemplate ? applyExportTemplateToPayslip(snap, template) : snap);
            continue;
        }

        const resolvedSalary = emp.salaryHistory?.[0]?.baseSalary ?? emp.baseSalary;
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
            periodEnd: endDate,
            monthNorm,
            shifts: shiftsByEmp.get(emp.id) || [],
            kpiRecords: kpisByEmp.get(emp.id) || [],
            promotionSales: salesByEmp.get(emp.id) || [],
            registrationKpis: regsByEmp.get(emp.id) || [],
            monthlyChecklist: monthlyByEmp.get(emp.id) || null,
            dailyChecklists: dailyByEmp.get(emp.id) || [],
        });

        if (payroll.rawHours === 0 && payroll.dayOffHours === 0 && payroll.totalAccrued === 0) {
            continue;
        }

        const doc = buildPayslipFromPayroll({
            payroll,
            month,
            monthNorm,
            branch: emp.branch,
            nameHistory: emp.nameHistory,
        });
        result.push(applyTemplate ? applyExportTemplateToPayslip(doc, template) : doc);
    }

    // Include any snapshots for employees that might have been dismissed earlier in the month
    if (preferSnapshots) {
        for (const [empId, snap] of snapshotMap.entries()) {
            if (!seenIds.has(empId)) {
                result.push(applyTemplate ? applyExportTemplateToPayslip(snap, template) : snap);
            }
        }
    }

    return result;
}

export async function freezeMonthSnapshots(month: string, updatedBy?: string | null, overwriteExisting = false) {
    const existing = await prisma.payrollSnapshot.findMany({
        where: { month },
        select: { employeeId: true, source: true },
    });
    const existingIds = new Set(existing.map((e) => e.employeeId));

    const docs = await computeMonthPayslips({
        month,
        includeDismissed: true,
        preferSnapshots: !overwriteExisting,
        templateConfig: DEFAULT_EXPORT_TEMPLATE_CONFIG,
    });

    let savedCount = 0;
    for (const doc of docs) {
        if (!overwriteExisting && existingIds.has(doc.employeeId)) continue;
        await savePayslipSnapshot(doc, updatedBy);
        savedCount += 1;
    }

    return { savedCount, totalCount: docs.length };
}
