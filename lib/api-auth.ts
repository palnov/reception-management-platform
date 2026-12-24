import { NextResponse } from 'next/server';
import { getSession } from './auth';
import { prisma } from './prisma';
import { isEmployeeDismissed } from './employee-status';

export type AppSession = {
    employee: {
        id: string;
        name: string;
        role: string;
    };
    expiresAt: Date | string;
};

export const SAFE_EMPLOYEE_SELECT = {
    id: true,
    name: true,
    role: true,
    branch: true,
    hireDate: true,
    dismissalDate: true,
    sortOrder: true,
    seniorId: true,
    maxCoefficient: true,
} as const;

export function canManageAllEmployeeRecords(role: string | undefined) {
    return role === 'MANAGER' || role === 'SENIOR';
}

export function canEditEmployeeRecord(
    role: string | undefined,
    sessionEmployeeId: string,
    targetEmployeeId: string
) {
    return canManageAllEmployeeRecords(role) || sessionEmployeeId === targetEmployeeId;
}

export async function requireSession(): Promise<
    { session: AppSession; response: null } | { session: null; response: NextResponse }
> {
    let rawSession: { employee?: { id?: string; name?: string; role?: string }; expiresAt?: Date | string } | null = null;
    try {
        rawSession = await getSession();
    } catch (error) {
        console.error('AUTH_SESSION_ERROR:', error);
        return {
            session: null,
            response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        };
    }

    const employeeId = rawSession?.employee?.id;
    if (!employeeId) {
        return {
            session: null,
            response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        };
    }

    try {
        const dbEmployee = await prisma.employee.findUnique({
            where: { id: employeeId },
            select: { id: true, name: true, role: true, dismissalDate: true },
        });

        if (!dbEmployee || isEmployeeDismissed(dbEmployee)) {
            return {
                session: null,
                response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
            };
        }

        return {
            session: {
                employee: {
                    id: dbEmployee.id,
                    name: dbEmployee.name,
                    role: dbEmployee.role,
                },
                expiresAt: rawSession?.expiresAt ?? '',
            },
            response: null
        };
    } catch (error) {
        console.error('AUTH_DB_CHECK_ERROR:', error);
        return {
            session: null,
            response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        };
    }
}

export async function requireManager() {
    const { session, response } = await requireSession();
    if (response) return { session: null, response };

    if (session.employee.role !== 'MANAGER') {
        return {
            session,
            response: NextResponse.json({ error: 'Access Denied' }, { status: 403 })
        };
    }

    return { session, response: null };
}

export async function requireScheduleEditor() {
    const { session, response } = await requireSession();
    if (response) return { session: null, response };

    if (session.employee.role !== 'MANAGER' && session.employee.role !== 'SENIOR') {
        return {
            session,
            response: NextResponse.json({ error: 'Access Denied' }, { status: 403 })
        };
    }

    return { session, response: null };
}
