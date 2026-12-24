import { NextResponse } from 'next/server';
import { ReportService } from '@/lib/report-service';
import { requireManager } from '@/lib/api-auth';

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

export async function POST(request: Request) {
    const auth = await requireManager();
    if (auth.response) return auth.response;

    try {
        const { date, type, employeeId } = await request.json();

        if (typeof date !== 'string' || !DATE_REGEX.test(date) || typeof type !== 'string' || !ALLOWED_REPORT_TYPES.has(type)) {
            return NextResponse.json({ error: 'Invalid date or report type' }, { status: 400 });
        }

        const workbook = (type === 'SALARY_SLIP' && employeeId)
            ? await ReportService.generateSalarySlipWorkbook(date, employeeId)
            : (type === 'DETAILIZATION' && employeeId)
                ? await ReportService.generateDetailizationWorkbook(date, employeeId)
                : await ReportService.generateExcel(date, type, employeeId);

        if (!workbook) throw new Error('Failed to generate workbook');

        const buffer = await workbook.xlsx.writeBuffer();

        return new NextResponse(buffer, {
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="Report_${type}_${date}.xlsx"`
            }
        });
    } catch (error) {
        console.error('Excel Export Error:', error);
        return NextResponse.json({ error: 'Failed to generate report' }, { status: 500 });
    }
}
