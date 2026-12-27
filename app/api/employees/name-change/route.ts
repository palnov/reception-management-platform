import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireManager } from '@/lib/api-auth';
import { logAudit } from '@/lib/audit';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function getPreviousDay(dateStr: string): string {
    const [year, month, day] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(year, month - 1, day - 1));
    return dt.toISOString().slice(0, 10);
}

export async function POST(request: Request) {
    try {
        const auth = await requireManager();
        if (auth.response) return auth.response;

        const body = await request.json();
        const employeeId = typeof body?.employeeId === 'string' ? body.employeeId.trim() : '';
        const newName = typeof body?.newName === 'string' ? body.newName.trim() : '';
        const effectiveDate = typeof body?.effectiveDate === 'string' ? body.effectiveDate.trim() : '';

        if (!employeeId || !newName) {
            return NextResponse.json({ error: 'Сотрудник и новое ФИО обязательны' }, { status: 400 });
        }

        if (!DATE_REGEX.test(effectiveDate)) {
            return NextResponse.json({ error: 'Укажите корректную дату (ГГГГ-ММ-ДД)' }, { status: 400 });
        }

        const employee = await prisma.employee.findUnique({
            where: { id: employeeId },
            select: {
                id: true,
                name: true,
                hireDate: true,
                nameHistory: {
                    orderBy: { startDate: 'asc' },
                },
            },
        });

        if (!employee) {
            return NextResponse.json({ error: 'Сотрудник не найден' }, { status: 404 });
        }

        if (employee.name.trim() === newName) {
            return NextResponse.json({ error: 'Новое ФИО совпадает с текущим' }, { status: 400 });
        }

        const prevDay = getPreviousDay(effectiveDate);
        const existingHistory = employee.nameHistory;

        const updatedEmployee = await prisma.$transaction(async (tx) => {
            if (existingHistory.length === 0) {
                const initialStart = employee.hireDate || '2000-01-01';
                if (initialStart < effectiveDate) {
                    await tx.employeeNameHistory.create({
                        data: {
                            employeeId,
                            name: employee.name,
                            startDate: initialStart,
                            endDate: prevDay,
                        },
                    });
                }
                await tx.employeeNameHistory.create({
                    data: {
                        employeeId,
                        name: newName,
                        startDate: effectiveDate,
                        endDate: null,
                    },
                });
            } else {
                const openRecord = existingHistory.find((entry) => entry.endDate === null)
                    ?? existingHistory[existingHistory.length - 1];

                if (openRecord.startDate === effectiveDate) {
                    await tx.employeeNameHistory.update({
                        where: { id: openRecord.id },
                        data: { name: newName },
                    });
                } else {
                    await tx.employeeNameHistory.update({
                        where: { id: openRecord.id },
                        data: {
                            endDate: openRecord.startDate <= prevDay ? prevDay : openRecord.startDate,
                        },
                    });
                    await tx.employeeNameHistory.create({
                        data: {
                            employeeId,
                            name: newName,
                            startDate: effectiveDate,
                            endDate: null,
                        },
                    });
                }
            }

            return tx.employee.update({
                where: { id: employeeId },
                data: { name: newName },
                select: {
                    id: true,
                    name: true,
                    role: true,
                    branch: true,
                    hireDate: true,
                    dismissalDate: true,
                    baseSalary: true,
                    hourlyRate: true,
                    maxCoefficient: true,
                    seniorId: true,
                    sortOrder: true,
                    nameHistory: {
                        orderBy: { startDate: 'asc' },
                        select: {
                            id: true,
                            name: true,
                            startDate: true,
                            endDate: true,
                        },
                    },
                },
            });
        });

        await logAudit(
            'EMPLOYEE',
            employeeId,
            'UPDATE',
            { nameChange: { old: employee.name, new: newName, effectiveDate } },
            auth.session,
        );

        return NextResponse.json(updatedEmployee);
    } catch (error) {
        console.error('API_EMPLOYEE_NAME_CHANGE_POST_ERROR:', error);
        return NextResponse.json({ error: 'Не удалось сохранить смену фамилии' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    try {
        const auth = await requireManager();
        if (auth.response) return auth.response;

        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');

        if (!id) {
            return NextResponse.json({ error: 'ID required' }, { status: 400 });
        }

        const existing = await prisma.employeeNameHistory.findUnique({
            where: { id },
            select: { id: true, employeeId: true, name: true, startDate: true, endDate: true },
        });

        if (!existing) {
            return NextResponse.json({ error: 'Запись не найдена' }, { status: 404 });
        }

        const totalForEmployee = await prisma.employeeNameHistory.count({
            where: { employeeId: existing.employeeId },
        });

        if (totalForEmployee <= 1) {
            return NextResponse.json({ error: 'Нельзя удалить единственную запись истории ФИО' }, { status: 400 });
        }

        await prisma.employeeNameHistory.delete({ where: { id } });

        await logAudit(
            'EMPLOYEE',
            existing.employeeId,
            'UPDATE',
            { nameHistoryDeleted: { id: existing.id, name: existing.name, startDate: existing.startDate, endDate: existing.endDate } },
            auth.session,
        );

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('API_EMPLOYEE_NAME_CHANGE_DELETE_ERROR:', error);
        return NextResponse.json({ error: 'Не удалось удалить запись истории ФИО' }, { status: 500 });
    }
}
