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
        const records = await prisma.registrationKpi.findMany({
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
                    entityType: 'REGISTRATION',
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
        console.error('REGISTRATION_GET_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function PUT(request: Request) {
    try {
        const auth = await requireSession();
        if (auth.response) return auth.response;
        const session = auth.session;

        const body = await request.json();
        const { id, date, employeeId, count, totalScore } = body;

        if (!id || !date || !employeeId) {
            return NextResponse.json({ error: 'ID, date and employeeId are required' }, { status: 400 });
        }

        const existing = await prisma.registrationKpi.findUnique({ where: { id } });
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
            const conflict = await prisma.registrationKpi.findFirst({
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

        const registrationCount = Number(count ?? 0);
        const score = Number(totalScore ?? 0);
        if (!Number.isInteger(registrationCount) || registrationCount < 0 || !Number.isFinite(score) || score < 0) {
            return NextResponse.json({ error: 'Count and score must be non-negative' }, { status: 400 });
        }
        const maxPoints = registrationCount * 3;

        if (score > maxPoints) {
            return NextResponse.json({ error: `Total score (${score}) exceeds max points (${maxPoints})` }, { status: 400 });
        }

        const newData = {
            date,
            employeeId,
            count: registrationCount,
            totalScore: score,
            maxScore: maxPoints,
            patientId: '', // Reset/Not used anymore
            criterion1: 0,
            criterion2: 0,
            criterion3: 0
        };

        const diff = calculateDiff(existing, newData);

        const record = await prisma.registrationKpi.update({
            where: { id },
            data: newData
        });

        if (diff) {
            await logAudit('REGISTRATION', id, 'UPDATE', diff, session);
        }
        return NextResponse.json(record);
    } catch (error) {
        console.error('REGISTRATION_PUT_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const auth = await requireSession();
        if (auth.response) return auth.response;
        const session = auth.session;

        const body = await request.json();
        const { date, employeeId, count, totalScore } = body;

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
        const existingRecord = await prisma.registrationKpi.findFirst({
            where: { employeeId, date }
        });

        if (existingRecord) {
            return NextResponse.json({ error: 'Запись на эту дату уже существует' }, { status: 409 });
        }

        const registrationCount = Number(count ?? 0);
        const score = Number(totalScore ?? 0);
        if (!Number.isInteger(registrationCount) || registrationCount < 0 || !Number.isFinite(score) || score < 0) {
            return NextResponse.json({ error: 'Count and score must be non-negative' }, { status: 400 });
        }
        const maxPoints = registrationCount * 3;

        if (score > maxPoints) {
            return NextResponse.json({ error: `Total score (${score}) exceeds max points (${maxPoints})` }, { status: 400 });
        }

        const record = await prisma.registrationKpi.create({
            data: {
                date: date,
                employeeId,
                count: registrationCount,
                totalScore: score,
                maxScore: maxPoints,
                patientId: '',
                criterion1: 0,
                criterion2: 0,
                criterion3: 0,
                createdBy: session.employee.name
            }
        });

        await logAudit('REGISTRATION', record.id, 'CREATE', {
            count: record.count,
            totalScore: record.totalScore
        }, session);
        return NextResponse.json(record);
    } catch (error) {
        console.error('REGISTRATION_POST_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    const auth = await requireSession();
    if (auth.response) return auth.response;
    const session = auth.session;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) return NextResponse.json({ error: 'ID required' }, { status: 400 });

    try {
        const existing = await prisma.registrationKpi.findUnique({ where: { id } });
        if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

        if (!canEditEmployeeRecord(session.employee.role, session.employee.id, existing.employeeId)) {
            return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
        }

        if (await isMonthClosed(existing.date)) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        await prisma.registrationKpi.delete({ where: { id } });
        await logAudit('REGISTRATION', id, 'DELETE', existing, session);
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('REGISTRATION_DELETE_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
