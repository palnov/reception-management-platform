import { NextResponse } from 'next/server';
import { requireManager } from '@/lib/api-auth';
import { isMonthClosed } from '@/lib/monthStatus';
import { computeMonthPayslips, getDefaultExportTemplate } from '@/lib/payroll-snapshots';

const MONTH_KEY_REGEX = /^\d{4}-\d{2}$/;

export async function GET(request: Request) {
    const auth = await requireManager();
    if (auth.response) return auth.response;

    try {
        const { searchParams } = new URL(request.url);
        const month = searchParams.get('month') || '';
        const includeDismissed = searchParams.get('includeDismissed') !== 'false';
        const ignoreSnapshots = searchParams.get('ignoreSnapshots') === 'true';

        if (!MONTH_KEY_REGEX.test(month)) {
            return NextResponse.json({ error: 'Valid month (YYYY-MM) is required' }, { status: 400 });
        }

        const [template, closed, payslips] = await Promise.all([
            getDefaultExportTemplate('SALARY_SLIP'),
            isMonthClosed(month),
            computeMonthPayslips({
                month,
                includeDismissed,
                preferSnapshots: !ignoreSnapshots,
                applyTemplate: false,
            }),
        ]);

        return NextResponse.json({
            month,
            isClosed: closed,
            template,
            payslips,
        });
    } catch (error) {
        console.error('REPORTS_PREVIEW_GET_ERROR:', error);
        return NextResponse.json({ error: 'Failed to load export preview' }, { status: 500 });
    }
}
