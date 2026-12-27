import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { requireManager, SAFE_EMPLOYEE_SELECT } from '@/lib/api-auth';
import { hashPassword } from '@/lib/password';
import { normalizeEmployeeMaxCoefficient } from '@/lib/employee-roles';
import type { Employee, EmployeeNameHistory, EmployeeRoleHistory, EmployeeSalaryHistory, Prisma } from '@prisma/client';

type EmployeeListItem = Pick<Employee, 'id' | 'name' | 'role' | 'baseSalary' | 'hourlyRate' | 'maxCoefficient' | 'hireDate' | 'branch' | 'dismissalDate' | 'seniorId'> & {
    sortOrder?: number;
    roleHistory?: EmployeeRoleHistory[];
    salaryHistory?: EmployeeSalaryHistory[];
    nameHistory?: Pick<EmployeeNameHistory, 'id' | 'name' | 'startDate' | 'endDate'>[];
};

const MANAGER_EMPLOYEE_SELECT = {
    ...SAFE_EMPLOYEE_SELECT,
    baseSalary: true,
    hourlyRate: true,
} as const;

async function updateEmployeeHistory(employeeId: string, role: string, seniorId: string | null, effectiveDate?: string) {
    const oldEmployee = await prisma.employee.findUnique({
        where: { id: employeeId },
        select: { role: true, seniorId: true, hireDate: true }
    });

    const roleChanged = oldEmployee?.role !== role;
    const seniorChanged = oldEmployee?.seniorId !== (seniorId || null);

    if (roleChanged || seniorChanged) {
        const dateToUse = effectiveDate || new Date().toISOString().split('T')[0];

        const currentHist = await prisma.employeeRoleHistory.findFirst({
            where: { employeeId, endDate: null }
        });

        if (currentHist) {
            if (currentHist.startDate === dateToUse) {
                await prisma.employeeRoleHistory.update({
                    where: { id: currentHist.id },
                    data: { role, seniorId: seniorId || null }
                });
            } else {
                await prisma.employeeRoleHistory.update({
                    where: { id: currentHist.id },
                    data: { endDate: new Date(new Date(dateToUse).getTime() - 86400000).toISOString().split('T')[0] }
                });
                await prisma.employeeRoleHistory.create({
                    data: {
                        employeeId,
                        role,
                        seniorId: seniorId || null,
                        startDate: dateToUse,
                        endDate: null
                    }
                });
            }
        } else {
            const initialStart = oldEmployee?.hireDate || '2000-01-01';

            if (initialStart >= dateToUse) {
                await prisma.employeeRoleHistory.create({
                    data: {
                        employeeId,
                        role,
                        seniorId: seniorId || null,
                        startDate: dateToUse,
                        endDate: null
                    }
                });
            } else {
                await prisma.employeeRoleHistory.create({
                    data: {
                        employeeId,
                        role: oldEmployee?.role || 'ADMIN',
                        seniorId: oldEmployee?.seniorId || null,
                        startDate: initialStart,
                        endDate: new Date(new Date(dateToUse).getTime() - 86400000).toISOString().split('T')[0]
                    }
                });
                await prisma.employeeRoleHistory.create({
                    data: {
                        employeeId,
                        role,
                        seniorId: seniorId || null,
                        startDate: dateToUse,
                        endDate: null
                    }
                });
            }
        }
    }
}

async function updateSalaryHistory(employeeId: string, baseSalary: number, hourlyRate: number, effectiveDate?: string) {
    const oldEmployee = await prisma.employee.findUnique({
        where: { id: employeeId },
        select: { baseSalary: true, hourlyRate: true, hireDate: true }
    });

    const salaryChanged = oldEmployee?.baseSalary !== baseSalary || oldEmployee?.hourlyRate !== hourlyRate;

    if (salaryChanged) {
        const dateToUse = effectiveDate
            ? (effectiveDate.substring(0, 7) + '-01')
            : (new Date().toISOString().substring(0, 7) + '-01');

        const currentHist = await prisma.employeeSalaryHistory.findFirst({
            where: { employeeId, endDate: null }
        });

        if (currentHist) {
            if (currentHist.startDate === dateToUse) {
                await prisma.employeeSalaryHistory.update({
                    where: { id: currentHist.id },
                    data: { baseSalary, hourlyRate }
                });
            } else {
                const prevMonthEnd = new Date(new Date(dateToUse).getTime() - 86400000).toISOString().split('T')[0];
                await prisma.employeeSalaryHistory.update({
                    where: { id: currentHist.id },
                    data: { endDate: prevMonthEnd }
                });
                await prisma.employeeSalaryHistory.create({
                    data: {
                        employeeId,
                        baseSalary,
                        hourlyRate,
                        startDate: dateToUse,
                        endDate: null
                    }
                });
            }
        } else {
            const initialStart = (oldEmployee?.hireDate || '2024-01-01').substring(0, 7) + '-01';
            if (initialStart >= dateToUse) {
                await prisma.employeeSalaryHistory.create({
                    data: {
                        employeeId,
                        baseSalary,
                        hourlyRate,
                        startDate: dateToUse,
                        endDate: null
                    }
                });
            } else {
                const prevMonthEnd = new Date(new Date(dateToUse).getTime() - 86400000).toISOString().split('T')[0];
                await prisma.employeeSalaryHistory.create({
                    data: {
                        employeeId,
                        baseSalary: oldEmployee?.baseSalary || 0,
                        hourlyRate: oldEmployee?.hourlyRate || 0,
                        startDate: initialStart,
                        endDate: prevMonthEnd
                    }
                });
                await prisma.employeeSalaryHistory.create({
                    data: {
                        employeeId,
                        baseSalary,
                        hourlyRate,
                        startDate: dateToUse,
                        endDate: null
                    }
                });
            }
        }
    }
}

export async function GET(request: Request) {
    try {
        const session = await getSession();
        const isManager = session?.employee?.role === 'MANAGER';
        const { searchParams } = new URL(request.url);
        const activeOnly = searchParams.get('activeOnly') === 'true';
        const activeInDate = searchParams.get('activeInDate');
        const atDate = searchParams.get('atDate');

        if (!session?.employee && !activeOnly) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const where: Prisma.EmployeeWhereInput = {};
        if (activeOnly) {
            const today = new Date().toISOString().split('T')[0];
            where.OR = [
                { dismissalDate: '' },
                { dismissalDate: { gt: today } }
            ];
        } else if (activeInDate) {
            const year = parseInt(activeInDate.substring(0, 4), 10);
            const month = parseInt(activeInDate.substring(5, 7), 10);
            const lastDay = new Date(year, month, 0).getDate();
            const monthEnd = `${activeInDate.substring(0, 7)}-${String(lastDay).padStart(2, '0')}`;

            where.AND = [
                {
                    OR: [
                        { dismissalDate: '' },
                        { dismissalDate: { gte: activeInDate } }
                    ]
                },
                {
                    OR: [
                        { hireDate: '' },
                        { hireDate: { lte: monthEnd } }
                    ]
                }
            ];
        }

        const employees = await prisma.employee.findMany({
            where,
            orderBy: { sortOrder: 'asc' },
            select: {
                id: true,
                name: true,
                role: true,
                baseSalary: true,
                hourlyRate: true,
                maxCoefficient: true,
                hireDate: true,
                branch: true,
                dismissalDate: true,
                seniorId: true,
                sortOrder: isManager,
                roleHistory: atDate ? {
                    where: {
                        startDate: { lte: atDate },
                        OR: [
                            { endDate: null },
                            { endDate: { gte: atDate } }
                        ]
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1
                } : false,
                salaryHistory: atDate ? {
                    where: {
                        startDate: { lte: atDate },
                        OR: [
                            { endDate: null },
                            { endDate: { gte: atDate } }
                        ]
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1
                } : false,
                nameHistory: session?.employee ? {
                    orderBy: { startDate: 'asc' },
                    select: {
                        id: true,
                        name: true,
                        startDate: true,
                        endDate: true,
                    },
                } : false,
            }
        }) as EmployeeListItem[];

        if (!session?.employee) {
            return NextResponse.json(employees.map((emp) => ({
                id: emp.id,
                name: emp.name,
                role: emp.role
            })));
        }

        const result = employees.map((emp) => {
            let baseSalary = emp.baseSalary;
            let hourlyRate = emp.hourlyRate;
            let role = emp.role;
            let seniorId = emp.seniorId;

            if (atDate && emp.roleHistory?.[0]) {
                const hist = emp.roleHistory[0];
                role = hist.role;
                seniorId = hist.seniorId;
            }

            if (atDate && emp.salaryHistory?.[0]) {
                const sHist = emp.salaryHistory[0];
                baseSalary = sHist.baseSalary;
                hourlyRate = sHist.hourlyRate;
            }

            const canViewSalary = isManager || session.employee.id === emp.id;

            return {
                id: emp.id,
                name: emp.name,
                hireDate: emp.hireDate,
                branch: emp.branch,
                dismissalDate: emp.dismissalDate,
                ...(isManager ? { sortOrder: emp.sortOrder } : {}),
                role,
                seniorId,
                baseSalary: canViewSalary ? baseSalary : 0,
                hourlyRate: canViewSalary ? hourlyRate : 0,
                maxCoefficient: emp.maxCoefficient,
                nameHistory: emp.nameHistory ?? [],
            };
        });

        return NextResponse.json(result);
    } catch (error) {
        console.error('API_EMPLOYEES_GET_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const auth = await requireManager();
        if (auth.response) return auth.response;

        const body = await request.json();
        const { name, role, baseSalary, hourlyRate, maxCoefficient, branch, password, hireDate, dismissalDate, seniorId, subordinateIds } = body;

        if (!name || !password) {
            return NextResponse.json({ error: 'Name and password are required' }, { status: 400 });
        }

        const parsedBaseSalary = Number(baseSalary || 0);
        const parsedHourlyRate = Number(hourlyRate || 0);
        if (!Number.isFinite(parsedBaseSalary) || !Number.isFinite(parsedHourlyRate)) {
            return NextResponse.json({ error: 'Invalid salary values' }, { status: 400 });
        }

        const lastEmployee = await prisma.employee.findFirst({
            orderBy: { sortOrder: 'desc' },
            select: { sortOrder: true }
        });
        const nextOrder = (lastEmployee?.sortOrder ?? -1) + 1;

        const employee = await prisma.employee.create({
            data: {
                name,
                role,
                password: await hashPassword(password),
                baseSalary: parsedBaseSalary,
                hourlyRate: parsedHourlyRate,
                maxCoefficient: normalizeEmployeeMaxCoefficient(role, maxCoefficient),
                branch,
                hireDate: hireDate || '',
                dismissalDate: dismissalDate || '',
                sortOrder: nextOrder,
                seniorId: seniorId || null
            },
            select: MANAGER_EMPLOYEE_SELECT,
        });

        const dateToUse = new Date().toISOString().split('T')[0];
        await prisma.employeeRoleHistory.create({
            data: {
                employeeId: employee.id,
                role,
                seniorId: seniorId || null,
                startDate: hireDate || dateToUse,
                endDate: null
            }
        });

        await prisma.employeeSalaryHistory.create({
            data: {
                employeeId: employee.id,
                baseSalary: parsedBaseSalary,
                hourlyRate: parsedHourlyRate,
                startDate: (hireDate || dateToUse).substring(0, 7) + '-01',
                endDate: null
            }
        });

        await prisma.employeeNameHistory.create({
            data: {
                employeeId: employee.id,
                name,
                startDate: hireDate || dateToUse,
                endDate: null
            }
        });

        if (role === 'SENIOR' && Array.isArray(subordinateIds)) {
            for (const subId of subordinateIds) {
                const sub = await prisma.employee.findUnique({ where: { id: subId }, select: { role: true } });
                if (sub) {
                    await updateEmployeeHistory(subId, sub.role, employee.id, dateToUse);
                    await prisma.employee.update({
                        where: { id: subId },
                        data: { seniorId: employee.id }
                    });
                }
            }
        }

        if (dismissalDate) {
            await clearFutureShifts(employee.id, dismissalDate);
        }
        return NextResponse.json(employee);
    } catch (error) {
        console.error('API_EMPLOYEES_POST_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

async function clearFutureShifts(empId: string, dismissalDate: string) {
    const session = await getSession();
    const shiftsToClear = await prisma.shift.findMany({
        where: {
            employeeId: empId,
            date: { gte: dismissalDate },
            isDeleted: false
        }
    });

    if (shiftsToClear.length === 0) return;

    const monthKeys = [...new Set(shiftsToClear.map(s => s.date.slice(0, 7)))];
    const closedMonths = await prisma.closedMonth.findMany({
        where: { month: { in: monthKeys }, isClosed: true },
        select: { month: true },
    });
    const closedMonthSet = new Set(closedMonths.map(m => m.month));
    const openShiftsToClear = shiftsToClear.filter(s => !closedMonthSet.has(s.date.slice(0, 7)));

    if (openShiftsToClear.length > 0) {
        await prisma.$transaction([
            prisma.shift.updateMany({
                where: { id: { in: openShiftsToClear.map(s => s.id) } },
                data: { isDeleted: true }
            }),
            ...openShiftsToClear.map(s => prisma.auditLog.create({
                data: {
                    entityType: 'SHIFT',
                    entityId: s.id,
                    action: 'DELETE',
                    changedBy: session?.employee?.name || 'SYSTEM',
                    changedByRole: session?.employee?.role || 'SYSTEM',
                    timestamp: new Date().toISOString(),
                    details: JSON.stringify({ ...s, autoCleared: true, reason: `Employee dismissed on ${dismissalDate}` })
                }
            }))
        ]);
    }
}

export async function PUT(request: Request) {
    try {
        const auth = await requireManager();
        if (auth.response) return auth.response;

        const body = await request.json();
        const { id, name, role, baseSalary, hourlyRate, maxCoefficient, branch, sortOrder, password, hireDate, dismissalDate, seniorId, subordinateIds, effectiveDate } = body;

        if (!id) return NextResponse.json({ error: 'ID required' }, { status: 400 });

        const parsedBaseSalary = Number(baseSalary || 0);
        const parsedHourlyRate = Number(hourlyRate || 0);
        if (!Number.isFinite(parsedBaseSalary) || !Number.isFinite(parsedHourlyRate)) {
            return NextResponse.json({ error: 'Invalid salary values' }, { status: 400 });
        }

        const dateToUse = effectiveDate || new Date().toISOString().split('T')[0];

        const oldEmployee = await prisma.employee.findUnique({
            where: { id },
            select: { seniorId: true }
        });
        if (!oldEmployee) return NextResponse.json({ error: 'Not found' }, { status: 404 });

        const resolvedSeniorId = seniorId !== undefined ? (seniorId || null) : oldEmployee.seniorId;

        await updateEmployeeHistory(id, role, resolvedSeniorId, dateToUse);
        await updateSalaryHistory(id, parsedBaseSalary, parsedHourlyRate, effectiveDate);

        const data: Prisma.EmployeeUncheckedUpdateInput = {
            name,
            role,
            baseSalary: parsedBaseSalary,
            hourlyRate: parsedHourlyRate,
            maxCoefficient: normalizeEmployeeMaxCoefficient(role, maxCoefficient),
            branch,
            hireDate: hireDate || '',
            dismissalDate: dismissalDate || '',
            seniorId: resolvedSeniorId
        };

        if (password !== undefined && password !== '') data.password = await hashPassword(password);
        if (sortOrder !== undefined) data.sortOrder = sortOrder;

        const employee = await prisma.employee.update({
            where: { id },
            data,
            select: MANAGER_EMPLOYEE_SELECT,
        });

        if (role === 'SENIOR' && Array.isArray(subordinateIds)) {
            const currentSubs = await prisma.employee.findMany({
                where: { seniorId: id },
                select: { id: true, role: true }
            });

            const removedSubs = currentSubs.filter(s => !subordinateIds.includes(s.id));
            for (const sub of removedSubs) {
                await updateEmployeeHistory(sub.id, sub.role, null, dateToUse);
                await prisma.employee.update({
                    where: { id: sub.id },
                    data: { seniorId: null }
                });
            }

            for (const subId of subordinateIds) {
                const sub = await prisma.employee.findUnique({ where: { id: subId }, select: { role: true, seniorId: true } });
                if (sub && sub.seniorId !== id) {
                    await updateEmployeeHistory(subId, sub.role, id, dateToUse);
                    await prisma.employee.update({
                        where: { id: subId },
                        data: { seniorId: id }
                    });
                }
            }
        } else if (role !== 'SENIOR') {
            const currentSubs = await prisma.employee.findMany({
                where: { seniorId: id },
                select: { id: true, role: true }
            });
            for (const sub of currentSubs) {
                await updateEmployeeHistory(sub.id, sub.role, null, dateToUse);
                await prisma.employee.update({
                    where: { id: sub.id },
                    data: { seniorId: null }
                });
            }
        }

        if (dismissalDate) {
            await clearFutureShifts(id, dismissalDate);
        }

        return NextResponse.json(employee);
    } catch (error) {
        console.error('API_EMPLOYEES_PUT_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function PATCH(request: Request) {
    try {
        const auth = await requireManager();
        if (auth.response) return auth.response;

        const body = await request.json();
        const { employees } = body;

        if (!Array.isArray(employees)) {
            return NextResponse.json({ error: 'Array of employees required' }, { status: 400 });
        }

        await prisma.$transaction(
            employees.map((emp: { id: string; sortOrder: number }) =>
                prisma.employee.update({
                    where: { id: emp.id },
                    data: { sortOrder: emp.sortOrder }
                })
            )
        );
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('API_EMPLOYEES_PATCH_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    const auth = await requireManager();
    if (auth.response) return auth.response;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
        return NextResponse.json({ error: 'ID required' }, { status: 400 });
    }

    try {
        await prisma.employee.delete({
            where: { id }
        });
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('API_EMPLOYEES_DELETE_ERROR:', error);
        return NextResponse.json({ error: 'Failed to delete employee' }, { status: 500 });
    }
}
