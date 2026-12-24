import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { logAudit, calculateDiff } from '@/lib/audit';
import { isMonthClosed } from '@/lib/monthStatus';
import { canEditEmployeeRecord, requireSession, SAFE_EMPLOYEE_SELECT } from '@/lib/api-auth';
import type { AuditLog } from '@prisma/client';

export async function GET(request: Request) {
    const auth = await requireSession();
    if (auth.response) return auth.response;

    const { searchParams } = new URL(request.url);
    const start = searchParams.get('start');
    const end = searchParams.get('end');
    const includeDetails = searchParams.get('includeDetails') === 'true';

    try {
        const records = await prisma.dailyChecklist.findMany({
            where: {
                date: {
                    gte: start || undefined,
                    lte: end || undefined,
                }
            },
            include: {
                employee: {
                    select: SAFE_EMPLOYEE_SELECT,
                }
            },
            orderBy: {
                date: 'desc'
            }
        });

        // Fetch audit logs
        const recordIds = records.map(r => r.id);
        const logs = recordIds.length > 0
            ? await prisma.auditLog.findMany({
                where: {
                    entityType: 'DAILY_CHECKLIST',
                    entityId: { in: recordIds }
                },
                orderBy: { timestamp: 'desc' },
                select: includeDetails ? undefined : {
                    id: true,
                    entityId: true,
                    entityType: true,
                    action: true,
                    changedBy: true,
                    changedByRole: true,
                    timestamp: true,
                }
            })
            : [];

        const logsByRecordId = new Map<string, AuditLog[]>();
        logs.forEach(log => {
            if (!logsByRecordId.has(log.entityId)) logsByRecordId.set(log.entityId, []);
            logsByRecordId.get(log.entityId)!.push(log);
        });

        const recordsWithLogs = records.map(r => ({
            ...r,
            auditLogs: logsByRecordId.get(r.id) || []
        }));

        return NextResponse.json(recordsWithLogs);
    } catch (error) {
        console.error('DAILY_CHECKLIST_GET_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const auth = await requireSession();
        if (auth.response) return auth.response;
        const session = auth.session;

        const body = await request.json();
        const { date, employeeId, criterion1, criterion2, criterion3, criterion4, criterion5, criterion6 } = body;

        if (!date || !employeeId) {
            return NextResponse.json({ error: 'Date and employeeId are required' }, { status: 400 });
        }

        if (!canEditEmployeeRecord(session.employee.role, session.employee.id, employeeId)) {
            return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
        }

        if (await isMonthClosed(date)) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        // Check for duplicate
        const existingRecord = await prisma.dailyChecklist.findFirst({
            where: { employeeId, date }
        });

        if (existingRecord) {
            return NextResponse.json({ error: 'Запись на эту дату уже существует' }, { status: 409 });
        }

        const c1 = Number(criterion1 ?? 0);
        const c2 = Number(criterion2 ?? 0);
        const c3 = Number(criterion3 ?? 0);
        const c4 = Number(criterion4 ?? 0);
        const c5 = Number(criterion5 ?? 0);
        const c6 = Number(criterion6 ?? 0);
        const criteria = [c1, c2, c3, c4, c5, c6];
        if (criteria.some((val) => !Number.isFinite(val) || val < 0 || val > 100)) {
            return NextResponse.json({ error: 'Criteria must be between 0 and 100' }, { status: 400 });
        }

        const totalScore = (c1 + c2 + c3 + c4 + c5 + c6) / 6;

        const record = await prisma.dailyChecklist.create({
            data: {
                date,
                employeeId,
                criterion1: c1,
                criterion2: c2,
                criterion3: c3,
                criterion4: c4,
                criterion5: c5,
                criterion6: c6,
                totalScore,
                maxScore: 100,
                createdAt: new Date().toISOString(),
                createdBy: session.employee.name
            }
        });

        await logAudit('DAILY_CHECKLIST', record.id, 'CREATE', {
            date,
            employeeId,
            totalScore
        }, session);

        return NextResponse.json(record);
    } catch (error) {
        console.error('DAILY_CHECKLIST_POST_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function PUT(request: Request) {
    try {
        const auth = await requireSession();
        if (auth.response) return auth.response;
        const session = auth.session;

        const body = await request.json();
        const { id, date, employeeId, criterion1, criterion2, criterion3, criterion4, criterion5, criterion6 } = body;

        if (!id || !date || !employeeId) {
            return NextResponse.json({ error: 'ID, date and employeeId are required' }, { status: 400 });
        }

        const existing = await prisma.dailyChecklist.findUnique({ where: { id } });
        if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

        if (
            !canEditEmployeeRecord(session.employee.role, session.employee.id, existing.employeeId) ||
            !canEditEmployeeRecord(session.employee.role, session.employee.id, employeeId)
        ) {
            return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
        }

        if (await isMonthClosed(existing.date) || (existing.date !== date && await isMonthClosed(date))) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        // Check for duplicate (if date or employee changed)
        if (existing.date !== date || existing.employeeId !== employeeId) {
            const conflict = await prisma.dailyChecklist.findFirst({
                where: {
                    employeeId,
                    date,
                    id: { not: id }
                }
            });
            if (conflict) {
                return NextResponse.json({ error: 'Запись на эту дату уже существует' }, { status: 409 });
            }
        }

        const c1 = Number(criterion1 ?? 0);
        const c2 = Number(criterion2 ?? 0);
        const c3 = Number(criterion3 ?? 0);
        const c4 = Number(criterion4 ?? 0);
        const c5 = Number(criterion5 ?? 0);
        const c6 = Number(criterion6 ?? 0);
        const criteria = [c1, c2, c3, c4, c5, c6];
        if (criteria.some((val) => !Number.isFinite(val) || val < 0 || val > 100)) {
            return NextResponse.json({ error: 'Criteria must be between 0 and 100' }, { status: 400 });
        }

        const totalScore = (c1 + c2 + c3 + c4 + c5 + c6) / 6;

        const newData = {
            date,
            employeeId,
            criterion1: c1,
            criterion2: c2,
            criterion3: c3,
            criterion4: c4,
            criterion5: c5,
            criterion6: c6,
            totalScore
        };

        const diff = calculateDiff(existing, newData);

        const record = await prisma.dailyChecklist.update({
            where: { id },
            data: newData
        });

        if (diff) {
            await logAudit('DAILY_CHECKLIST', id, 'UPDATE', diff, session);
        }

        return NextResponse.json(record);
    } catch (error) {
        console.error('DAILY_CHECKLIST_PUT_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    try {
        const auth = await requireSession();
        if (auth.response) return auth.response;
        const session = auth.session;

        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');

        if (!id) return NextResponse.json({ error: 'ID required' }, { status: 400 });

        const existing = await prisma.dailyChecklist.findUnique({ where: { id } });
        if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

        if (!canEditEmployeeRecord(session.employee.role, session.employee.id, existing.employeeId)) {
            return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
        }

        if (await isMonthClosed(existing.date)) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        await prisma.dailyChecklist.delete({ where: { id } });
        await logAudit('DAILY_CHECKLIST', id, 'DELETE', existing, session);

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('DAILY_CHECKLIST_DELETE_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
