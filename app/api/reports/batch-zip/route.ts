import { NextResponse } from 'next/server';
import { endOfMonth, format, parseISO } from 'date-fns';
import { ReportService } from '@/lib/report-service';
import { requireManager } from '@/lib/api-auth';
import { prisma } from '@/lib/prisma';
import { getEmployeeNameForMonth } from '@/lib/employee-roles';
import { parseExportTemplateConfig, type PayslipDocumentData } from '@/lib/payslip-builder';
import JSZip from 'jszip';

const ALLOWED_REPORT_TYPES = new Set([
    'FULL',
    'SCHEDULE',
    'SALES',
    'REGISTRATION',
    'KPI',
    'ACCOUNTANT',
    'ACCOUNTANT_15',
    'SALARY_SLIP',
    'DETAILIZATION',
]);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BATCH_EMPLOYEES = 200;
const BATCH_CONCURRENCY = 4;

export async function POST(request: Request) {
    const auth = await requireManager();
    if (auth.response) return auth.response;

    try {
        const { date, type, employeeIds, templateConfig, customDocuments } = await request.json();

        if (typeof date !== 'string' || !DATE_REGEX.test(date) || typeof type !== 'string' || !ALLOWED_REPORT_TYPES.has(type)) {
            return NextResponse.json({ error: 'Invalid date or report type' }, { status: 400 });
        }

        const parsedTemplate = templateConfig
            ? parseExportTemplateConfig(typeof templateConfig === 'string' ? templateConfig : JSON.stringify(templateConfig))
            : undefined;
        const monthStr = date.slice(0, 7);

        // Fast WYSIWYG path when exporting edited payslip documents directly from the pre-export preview
        if (type === 'SALARY_SLIP' && Array.isArray(customDocuments) && customDocuments.length > 0) {
            if (customDocuments.length > MAX_BATCH_EMPLOYEES) {
                return NextResponse.json({ error: 'Too many documents selected' }, { status: 400 });
            }

            const activeDocs = (customDocuments as PayslipDocumentData[]).filter(
                (doc) => doc.rawHours > 0 || doc.daysWorked > 0 || doc.basePay > 0 || doc.kpiTotal > 0 || doc.totalAccrued > 0
            );
            if (activeDocs.length === 0) {
                return NextResponse.json({ error: 'За выбранный месяц нет расчёток с отработанными сменами' }, { status: 400 });
            }

            const zip = new JSZip();
            const usedFileNames = new Set<string>();

            for (const doc of activeDocs) {
                const workbook = ReportService.buildSalarySlipWorkbookFromDocument(doc, parsedTemplate);
                const buffer = await workbook.xlsx.writeBuffer();
                const displayName = doc.employeeName || doc.employeeId;
                const safeName = displayName.replace(/[^a-z0-9а-яё]/gi, '_');
                let fileName = `${safeName}_${date}.xlsx`;
                if (usedFileNames.has(fileName)) {
                    fileName = `${safeName}_${doc.employeeId.slice(0, 6)}_${date}.xlsx`;
                }
                usedFileNames.add(fileName);
                zip.file(fileName, buffer);
            }

            const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });
            return new NextResponse(new Uint8Array(zipBuffer), {
                headers: {
                    'Content-Type': 'application/zip',
                    'Content-Disposition': `attachment; filename="Reports_${type}_${date}.zip"`
                }
            });
        }

        if (!Array.isArray(employeeIds) || employeeIds.length === 0 || employeeIds.length > MAX_BATCH_EMPLOYEES) {
            return NextResponse.json({ error: 'Invalid employeeIds selection' }, { status: 400 });
        }

        const uniqueIds = [...new Set(employeeIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
        let employees = await prisma.employee.findMany({
            where: {
                id: { in: uniqueIds },
                role: { not: 'MANAGER' }
            },
            select: {
                id: true,
                name: true,
                hireDate: true,
                dismissalDate: true,
                nameHistory: {
                    orderBy: { startDate: 'asc' },
                    select: { name: true, startDate: true, endDate: true },
                },
            },
        });

        if (type === 'SALARY_SLIP' || type === 'DETAILIZATION') {
            const startStr = `${monthStr}-01`;
            const endStr = format(endOfMonth(parseISO(startStr)), 'yyyy-MM-dd');
            const candidateIds = employees.map((e) => e.id);
            const empById = new Map(employees.map((e) => [e.id, e]));

            const [shifts, manualSnapshots] = await Promise.all([
                prisma.shift.findMany({
                    where: {
                        employeeId: { in: candidateIds },
                        date: { gte: startStr, lte: endStr },
                        isDeleted: false,
                        type: { in: ['REGULAR', 'ARCHIVE_WORK'] },
                        hours: { gt: 0 },
                    },
                    select: { employeeId: true, date: true },
                }),
                type === 'SALARY_SLIP' && prisma.payrollSnapshot
                    ? prisma.payrollSnapshot.findMany({
                        where: {
                            month: monthStr,
                            employeeId: { in: candidateIds },
                            source: 'MANUAL',
                        },
                        select: {
                            employeeId: true,
                            rawHours: true,
                            basePay: true,
                            kpiTotal: true,
                            totalAccrued: true,
                        },
                    })
                    : Promise.resolve([]),
            ]);

            const workedEmployeeIds = new Set<string>();
            for (const shift of shifts) {
                const emp = empById.get(shift.employeeId);
                if (!emp) continue;
                const shiftDate = shift.date.slice(0, 10);
                if (emp.hireDate && emp.hireDate > endStr) continue;
                if (emp.dismissalDate && shiftDate >= emp.dismissalDate) continue;
                workedEmployeeIds.add(shift.employeeId);
            }
            for (const snap of manualSnapshots) {
                if (snap.rawHours > 0 || snap.basePay > 0 || snap.kpiTotal > 0 || snap.totalAccrued > 0) {
                    workedEmployeeIds.add(snap.employeeId);
                }
            }

            employees = employees.filter((emp) => workedEmployeeIds.has(emp.id));
            if (employees.length === 0) {
                return NextResponse.json({ error: 'За выбранный месяц нет сотрудников с отработанными сменами' }, { status: 400 });
            }
        }

        const zip = new JSZip();
        const usedFileNames = new Set<string>();

        for (let i = 0; i < employees.length; i += BATCH_CONCURRENCY) {
            const chunk = employees.slice(i, i + BATCH_CONCURRENCY);
            await Promise.all(chunk.map(async (emp) => {
                const workbook = (type === 'SALARY_SLIP')
                    ? await ReportService.generateSalarySlipWorkbook(date, emp.id, { templateConfig: parsedTemplate })
                    : (type === 'DETAILIZATION')
                        ? await ReportService.generateDetailizationWorkbook(date, emp.id)
                        : await ReportService.generateExcel(date, type, emp.id);

                if (!workbook) throw new Error(`Failed to generate workbook for employee ${emp.id}`);
                const buffer = await workbook.xlsx.writeBuffer();
                const displayName = getEmployeeNameForMonth(emp.name, monthStr, emp.nameHistory);
                const safeName = displayName.replace(/[^a-z0-9а-яё]/gi, '_');
                let fileName = `${safeName}_${date}.xlsx`;
                if (usedFileNames.has(fileName)) {
                    fileName = `${safeName}_${emp.id.slice(0, 6)}_${date}.xlsx`;
                }
                usedFileNames.add(fileName);
                zip.file(fileName, buffer);
            }));
        }

        const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });

        return new NextResponse(new Uint8Array(zipBuffer), {
            headers: {
                'Content-Type': 'application/zip',
                'Content-Disposition': `attachment; filename="Reports_${type}_${date}.zip"`
            }
        });
    } catch (error) {
        console.error('Batch Zip Error:', error);
        return NextResponse.json({ error: 'Failed to generate zip' }, { status: 500 });
    }
}
