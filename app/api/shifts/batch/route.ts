import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { calculateDiff } from '@/lib/audit';
import { requireSession } from '@/lib/api-auth';
import { clampShiftCoefficient } from '@/lib/employee-roles';
import { publishScheduleChange } from '@/lib/realtime-publisher';

type BatchShiftOperation = {
    id?: string;
    date: string;
    employeeId: string;
    type: string;
    hours: string | number;
    cabinetClosed?: boolean;
    centerClosed?: boolean;
    isActingLead?: boolean;
    isTrainee?: boolean;
    coefficient?: string | number;
};

type BatchShiftResults = {
    deleted?: { count: number };
    upserted?: Awaited<ReturnType<typeof prisma.shift.findMany>>;
};

function toNumber(value: string | number | undefined, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function toMonthKey(date: string) {
    return date.slice(0, 7);
}

function canEditShiftForSession(
    role: string | undefined,
    sessionEmployeeId: string,
    employee: { id: string; seniorId?: string | null } | null | undefined,
) {
    if (!employee) return false;
    if (role === 'MANAGER') return true;
    if (role === 'SENIOR') return employee.id === sessionEmployeeId || employee.seniorId === sessionEmployeeId;
    return false;
}

function isAssigningArchiveWork(role: string | undefined, type: string, existingType?: string) {
    return role === 'SENIOR' && type === 'ARCHIVE_WORK' && existingType !== 'ARCHIVE_WORK';
}

async function findClosedMonths(dates: string[]) {
    const monthKeys = [...new Set(dates.map(toMonthKey).filter(Boolean))];
    if (monthKeys.length === 0) return [];

    return prisma.closedMonth.findMany({
        where: {
            month: { in: monthKeys },
            isClosed: true,
        },
        select: { month: true },
    });
}

export async function POST(request: Request) {
    const auth = await requireSession();
    if (auth.response) return auth.response;
    const session = auth.session;

    const role = session.employee.role;
    if (role !== 'MANAGER' && role !== 'SENIOR') {
        return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
    }

    try {
        const body = await request.json() as { operations?: BatchShiftOperation[]; deleteIds?: string[] };
        const { operations, deleteIds } = body;

        const results: BatchShiftResults = {};
        const changedMonths = new Set<string>();

        // 1. Pre-validate Deletions
        let shiftsToDelete: Array<Awaited<ReturnType<typeof prisma.shift.findMany>>[number] & { employee: { id: string; seniorId: string | null } }> = [];
        if (Array.isArray(deleteIds) && deleteIds.length > 0) {
            shiftsToDelete = await prisma.shift.findMany({
                where: { id: { in: deleteIds }, isDeleted: false },
                include: {
                    employee: {
                        select: { id: true, seniorId: true },
                    },
                },
            });

            if (shiftsToDelete.length > 0) {
                const hasForbiddenShift = shiftsToDelete.some(shift =>
                    !canEditShiftForSession(role, session.employee.id, shift.employee)
                );
                if (hasForbiddenShift) {
                    return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
                }

                const closedMonths = await findClosedMonths(shiftsToDelete.map(shift => shift.date));
                if (closedMonths.length > 0) {
                    return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
                }
            }
        }

        // 2. Pre-validate Upserts (Operations)
        let validOperations: BatchShiftOperation[] = [];
        let existingShifts: Awaited<ReturnType<typeof prisma.shift.findMany>> = [];
        const existingMap = new Map<string, (typeof existingShifts)[number]>();
        const employeeDateMap = new Map<string, { id: string; hireDate: string; dismissalDate: string; seniorId: string | null; role: string; maxCoefficient: number }>();

        if (Array.isArray(operations) && operations.length > 0) {
            const closedMonths = await findClosedMonths(operations.map(op => op.date));
            if (closedMonths.length > 0) {
                return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
            }

            existingShifts = await prisma.shift.findMany({
                where: {
                    OR: operations.map(op => ({
                        employeeId: op.employeeId,
                        date: op.date
                    }))
                }
            });
            existingShifts.forEach(s => existingMap.set(`${s.employeeId}_${s.date}`, s));

            const involvedEmpIds = [...new Set(operations.map(op => op.employeeId))];
            const involvedEmps = await prisma.employee.findMany({
                where: { id: { in: involvedEmpIds } },
                select: { id: true, hireDate: true, dismissalDate: true, seniorId: true, role: true, maxCoefficient: true }
            });
            involvedEmps.forEach(e => employeeDateMap.set(e.id, e));

            for (const op of operations) {
                const employee = employeeDateMap.get(op.employeeId);
                if (!canEditShiftForSession(role, session.employee.id, employee)) {
                    return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
                }

                const existing = op.id
                    ? existingShifts.find((shift) => shift.id === op.id) || existingMap.get(`${op.employeeId}_${op.date}`)
                    : existingMap.get(`${op.employeeId}_${op.date}`);
                if (isAssigningArchiveWork(role, op.type, existing?.type)) {
                    return NextResponse.json({ error: 'Cannot assign archive work' }, { status: 403 });
                }
            }

            validOperations = operations.filter(op => {
                const employeeDates = employeeDateMap.get(op.employeeId);
                const dDate = employeeDates?.dismissalDate;
                const hDate = employeeDates?.hireDate;

                if (dDate && op.date >= dDate) return false;
                if (hDate && op.date < hDate) return false;
                return true;
            });
        }

        // 3. Execute deletions and upserts atomically in a single transaction
        const txResult = await prisma.$transaction(async (tx) => {
            let deletedCount = 0;
            const upserted: Awaited<ReturnType<typeof prisma.shift.findMany>> = [];

            if (shiftsToDelete.length > 0) {
                await tx.shift.updateMany({
                    where: { id: { in: shiftsToDelete.map(s => s.id) } },
                    data: { isDeleted: true }
                });
                const nowIso = new Date().toISOString();
                for (const shift of shiftsToDelete) {
                    changedMonths.add(toMonthKey(shift.date));
                    await tx.auditLog.create({
                        data: {
                            entityType: 'SHIFT',
                            entityId: shift.id,
                            action: 'DELETE',
                            changedBy: session.employee.name,
                            changedByRole: session.employee.role,
                            timestamp: nowIso,
                            details: JSON.stringify(shift)
                        }
                    });
                }
                deletedCount = shiftsToDelete.length;
            }

            for (const op of validOperations) {
                changedMonths.add(toMonthKey(op.date));
                const existing = op.id
                    ? existingShifts.find((shift) => shift.id === op.id) || existingMap.get(`${op.employeeId}_${op.date}`)
                    : existingMap.get(`${op.employeeId}_${op.date}`);
                const data = {
                    date: op.date,
                    employeeId: op.employeeId,
                    type: op.type,
                    hours: toNumber(op.hours),
                    cabinetClosed: !!op.cabinetClosed,
                    centerClosed: !!op.centerClosed,
                    isActingLead: !!op.isActingLead,
                    isTrainee: !!op.isTrainee,
                    coefficient: clampShiftCoefficient(op.coefficient, employeeDateMap.get(op.employeeId)),
                    createdBy: existing?.createdBy || session.employee.name,
                    isDeleted: false,
                };

                const shift = existing
                    ? await tx.shift.update({ where: { id: existing.id }, data })
                    : await tx.shift.create({ data });
                upserted.push(shift);

                const details = existing
                    ? calculateDiff(existing, data)
                    : {
                        type: data.type,
                        hours: data.hours,
                        cabinetClosed: data.cabinetClosed,
                        centerClosed: data.centerClosed,
                        isActingLead: data.isActingLead,
                        isTrainee: data.isTrainee,
                        coefficient: data.coefficient,
                    };

                if (!existing || details) {
                    await tx.auditLog.create({
                        data: {
                            entityType: 'SHIFT',
                            entityId: shift.id,
                            action: existing ? 'UPDATE' : 'CREATE',
                            changedBy: session.employee.name,
                            changedByRole: session.employee.role,
                            timestamp: new Date().toISOString(),
                            details: JSON.stringify(details),
                        },
                    });
                }
            }

            return { deletedCount, upserted };
        });

        if (Array.isArray(deleteIds) && deleteIds.length > 0) {
            results.deleted = { count: txResult.deletedCount };
        }
        if (Array.isArray(operations) && operations.length > 0) {
            results.upserted = txResult.upserted;
        }

        await Promise.all([...changedMonths].map((month) => publishScheduleChange(month)));
        return NextResponse.json({ success: true, results });
    } catch (error) {
        console.error('BATCH_SHIFT_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
