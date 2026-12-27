import { NextResponse } from 'next/server';
import { requireManager } from '@/lib/api-auth';
import { prisma } from '@/lib/prisma';
import { freezeMonthSnapshots, savePayslipSnapshot } from '@/lib/payroll-snapshots';
import type { PayslipDocumentData } from '@/lib/payslip-builder';

const MONTH_KEY_REGEX = /^\d{4}-\d{2}$/;

export async function POST(request: Request) {
    const auth = await requireManager();
    if (auth.response) return auth.response;

    try {
        const body = await request.json();
        const { action, month, documents, employeeId } = body as {
            action?: 'save' | 'freeze' | 'reset';
            month?: string;
            documents?: PayslipDocumentData[];
            employeeId?: string;
        };

        if (action === 'freeze') {
            if (!month || !MONTH_KEY_REGEX.test(month)) {
                return NextResponse.json({ error: 'Valid month (YYYY-MM) is required' }, { status: 400 });
            }
            const res = await freezeMonthSnapshots(month, auth.session.employee.name, true);
            return NextResponse.json({ success: true, ...res });
        }

        if (action === 'reset') {
            if (!month || !MONTH_KEY_REGEX.test(month)) {
                return NextResponse.json({ error: 'Valid month (YYYY-MM) is required' }, { status: 400 });
            }
            if (employeeId) {
                await prisma.payrollSnapshot.deleteMany({
                    where: { month, employeeId },
                });
            } else {
                await prisma.payrollSnapshot.deleteMany({
                    where: { month },
                });
            }
            return NextResponse.json({ success: true });
        }

        if (!Array.isArray(documents) || documents.length === 0) {
            return NextResponse.json({ error: 'Documents array is required' }, { status: 400 });
        }

        let saved = 0;
        for (const doc of documents) {
            if (!doc?.month || !MONTH_KEY_REGEX.test(doc.month) || !doc.employeeId || !Array.isArray(doc.items)) {
                continue;
            }
            await savePayslipSnapshot(
                {
                    ...doc,
                    source: doc.source === 'ACCOUNTANT_RECONCILED' ? 'ACCOUNTANT_RECONCILED' : 'MANUAL',
                },
                auth.session.employee.name
            );
            saved += 1;
        }

        return NextResponse.json({ success: true, saved });
    } catch (error) {
        console.error('REPORTS_SNAPSHOTS_POST_ERROR:', error);
        return NextResponse.json({ error: 'Failed to save snapshots' }, { status: 500 });
    }
}
