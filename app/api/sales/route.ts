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
        const sales = await prisma.promotionSale.findMany({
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
        const saleIds = sales.map(s => s.id);
        const logs = saleIds.length > 0
            ? await prisma.auditLog.findMany({
                where: {
                    entityType: 'SALE',
                    entityId: { in: saleIds }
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

        const logsBySaleId = new Map<string, AuditLog[]>();
        logs.forEach(log => {
            if (!logsBySaleId.has(log.entityId)) logsBySaleId.set(log.entityId, []);
            logsBySaleId.get(log.entityId)!.push(log);
        });

        const salesWithLogs = sales.map(s => ({
            ...s,
            auditLogs: logsBySaleId.get(s.id) || []
        }));

        return NextResponse.json(salesWithLogs);
    } catch (error) {
        console.error('SALES_GET_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function PUT(request: Request) {
    try {
        const auth = await requireSession();
        if (auth.response) return auth.response;
        const session = auth.session;

        const body = await request.json();
        const { id, date, employeeId, patientId, productName, price } = body;

        if (!id || !date || !employeeId || !productName) {
            return NextResponse.json({ error: 'ID, date, employeeId and productName are required' }, { status: 400 });
        }

        const existing = await prisma.promotionSale.findUnique({ where: { id } });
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

        const numericPrice = Number(price);
        if (!Number.isFinite(numericPrice) || numericPrice < 0) {
            return NextResponse.json({ error: 'Price must be a non-negative number' }, { status: 400 });
        }

        const bonus = numericPrice * 0.07;
        const newData = {
            date,
            employeeId,
            patientId,
            productName,
            price: numericPrice,
            bonus: bonus
        };

        const diff = calculateDiff(existing, newData);

        const sale = await prisma.promotionSale.update({
            where: { id },
            data: newData
        });

        if (diff) {
            await logAudit('SALE', id, 'UPDATE', diff, session);
        }
        return NextResponse.json(sale);
    } catch (error) {
        console.error('SALES_PUT_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const auth = await requireSession();
        if (auth.response) return auth.response;
        const session = auth.session;

        const body = await request.json();
        const { date, employeeId, patientId, productName, price } = body;

        if (!date || !employeeId || !productName) {
            return NextResponse.json({ error: 'Date, employeeId and productName are required' }, { status: 400 });
        }

        if (!canEditEmployeeRecord(session.employee.role, session.employee.id, employeeId)) {
            return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
        }

        if (await isMonthClosed(date)) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        const numericPrice = Number(price);
        if (!Number.isFinite(numericPrice) || numericPrice < 0) {
            return NextResponse.json({ error: 'Price must be a non-negative number' }, { status: 400 });
        }

        const bonus = numericPrice * 0.07;

        const sale = await prisma.promotionSale.create({
            data: {
                date: date,
                employeeId,
                patientId,
                productName,
                price: numericPrice,
                bonus: bonus,
                createdBy: session.employee.name
            }
        });

        await logAudit('SALE', sale.id, 'CREATE', { productName, price: numericPrice, patientId }, session);
        return NextResponse.json(sale);
    } catch (error) {
        console.error('SALES_POST_ERROR:', error);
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
        const existing = await prisma.promotionSale.findUnique({ where: { id } });
        if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

        if (!canEditEmployeeRecord(session.employee.role, session.employee.id, existing.employeeId)) {
            return NextResponse.json({ error: 'Access Denied' }, { status: 403 });
        }

        if (await isMonthClosed(existing.date)) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        await prisma.promotionSale.delete({ where: { id } });
        await logAudit('SALE', id, 'DELETE', existing, session);
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('SALES_DELETE_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
