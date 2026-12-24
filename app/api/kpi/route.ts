import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { logAudit, calculateDiff } from '@/lib/audit';
import { isMonthClosed } from '@/lib/monthStatus';
import { requireManager, requireSession, SAFE_EMPLOYEE_SELECT } from '@/lib/api-auth';
import type { AuditLog } from '@prisma/client';

export async function GET(request: Request) {
    const auth = await requireSession();
    if (auth.response) return auth.response;

    const { searchParams } = new URL(request.url);
    const start = searchParams.get('start');
    const end = searchParams.get('end');
    const includeDetails = searchParams.get('includeDetails') === 'true';

    if (!start || !end) {
        return NextResponse.json({ error: 'Start and end dates required' }, { status: 400 });
    }

    try {
        const records = await prisma.kpiRecord.findMany({
            where: {
                date: {
                    gte: start,
                    lte: end,
                },
            },
            include: {
                employee: {
                    select: SAFE_EMPLOYEE_SELECT,
                },
            },
        });

        // Fetch audit logs
        const recordIds = records.map(r => r.id);
        const logs = recordIds.length > 0
            ? await prisma.auditLog.findMany({
                where: {
                    entityType: 'KPI',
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
        console.error('KPI_GET_ERROR:', error);
        return NextResponse.json({ error: 'Failed to fetch KPI records' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const auth = await requireManager();
        if (auth.response) return auth.response;
        const session = auth.session;

        const json = await request.json();

        if (!json?.date || !json?.employeeId) {
            return NextResponse.json({ error: 'Date and employeeId are required' }, { status: 400 });
        }

        if (await isMonthClosed(json.date)) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        const qualityScore = Number(json.qualityScore ?? 0);
        const errorsCount = Number.parseInt(String(json.errorsCount ?? 0), 10);
        const salesBonus = Number(json.salesBonus ?? 0);
        const checkList = Number(json.checkList ?? 0);

        if (
            !Number.isFinite(qualityScore) ||
            !Number.isFinite(errorsCount) ||
            !Number.isFinite(salesBonus) ||
            !Number.isFinite(checkList)
        ) {
            return NextResponse.json({ error: 'Invalid numeric values' }, { status: 400 });
        }

        // Check if record exists for this employee on this day
        const existing = await prisma.kpiRecord.findFirst({
            where: {
                employeeId: json.employeeId,
                date: json.date,
            },
        });

        if (existing) {
            const newData = {
                qualityScore,
                errorsCount,
                salesBonus,
                checkList,
            };
            const diff = calculateDiff(existing, newData);

            const updated = await prisma.kpiRecord.update({
                where: { id: existing.id },
                data: {
                    ...newData,
                    createdBy: session.employee.name
                }
            });

            if (diff) {
                await logAudit('KPI', updated.id, 'UPDATE', diff, session);
            }
            return NextResponse.json(updated);
        } else {
            const created = await prisma.kpiRecord.create({
                data: {
                    date: json.date,
                    employeeId: json.employeeId,
                    qualityScore,
                    errorsCount,
                    salesBonus,
                    checkList,
                    createdBy: session.employee.name
                },
            });
            await logAudit('KPI', created.id, 'CREATE', {
                qualityScore, errorsCount, salesBonus
            }, session);
            return NextResponse.json(created);
        }
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Failed to save KPI record' }, { status: 500 });
    }
}
