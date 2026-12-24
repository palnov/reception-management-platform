import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isMonthClosed } from '@/lib/monthStatus';
import { requireManager, requireSession } from '@/lib/api-auth';
import type { Prisma } from '@prisma/client';

export async function GET(req: NextRequest) {
    const auth = await requireSession();
    if (auth.response) return auth.response;

    const { searchParams } = new URL(req.url);
    const month = searchParams.get('month');
    const employeeId = searchParams.get('employeeId');

    if (!month) {
        return NextResponse.json({ error: 'Month is required' }, { status: 400 });
    }

    try {
        const where: Prisma.MonthlyChecklistWhereInput = { month };
        if (employeeId) {
            where.employeeId = employeeId;
        }

        const checklists = await prisma.monthlyChecklist.findMany({ where });
        return NextResponse.json(checklists);
    } catch (error) {
        console.error('GET /api/checklist error:', error);
        return NextResponse.json({ error: 'Failed to fetch checklists' }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    try {
        const auth = await requireManager();
        if (auth.response) return auth.response;

        const json = await req.json();
        const { month, employeeId, percentage, sickLeaveOpening, sickLeaveClosing, cardCreation, additionalEntryCount, closingBonus } = json;

        if (!month || !employeeId) {
            return NextResponse.json(
                { error: 'Month and employeeId are required' },
                { status: 400 }
            );
        }

        const parsedPercentage = percentage === undefined ? undefined : Number(percentage);
        const parsedSickLeaveOpening = sickLeaveOpening === undefined ? undefined : Number(sickLeaveOpening);
        const parsedSickLeaveClosing = sickLeaveClosing === undefined ? undefined : Number(sickLeaveClosing);
        const parsedCardCreation = cardCreation === undefined ? undefined : Number(cardCreation);
        const parsedAdditionalEntryCount = additionalEntryCount === undefined
            ? undefined
            : Number(additionalEntryCount);
        const parsedClosingBonus = closingBonus === undefined ? undefined : Number(closingBonus);

        if (parsedPercentage !== undefined && (!Number.isFinite(parsedPercentage) || parsedPercentage < 0 || parsedPercentage > 100)) {
            return NextResponse.json({ error: 'Percentage must be between 0 and 100' }, { status: 400 });
        }
        if (
            (parsedSickLeaveOpening !== undefined && (!Number.isInteger(parsedSickLeaveOpening) || parsedSickLeaveOpening < 0)) ||
            (parsedSickLeaveClosing !== undefined && (!Number.isInteger(parsedSickLeaveClosing) || parsedSickLeaveClosing < 0)) ||
            (parsedCardCreation !== undefined && (!Number.isInteger(parsedCardCreation) || parsedCardCreation < 0)) ||
            (parsedAdditionalEntryCount !== undefined && (!Number.isInteger(parsedAdditionalEntryCount) || parsedAdditionalEntryCount < 0)) ||
            (parsedClosingBonus !== undefined && (!Number.isInteger(parsedClosingBonus) || parsedClosingBonus < 0))
        ) {
            return NextResponse.json({ error: 'Checklist counts must be non-negative integers' }, { status: 400 });
        }

        if (await isMonthClosed(month)) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        const now = new Date().toISOString();
        const editorName = auth.session.employee.name;

        // Upsert: create or update the monthly checklist values
        const checklist = await prisma.monthlyChecklist.upsert({
            where: {
                month_employeeId: {
                    month,
                    employeeId
                }
            },
            update: {
                ...(parsedPercentage !== undefined && { percentage: parsedPercentage }),
                ...(parsedSickLeaveOpening !== undefined && { sickLeaveOpening: parsedSickLeaveOpening }),
                ...(parsedSickLeaveClosing !== undefined && { sickLeaveClosing: parsedSickLeaveClosing }),
                ...(parsedCardCreation !== undefined && { cardCreation: parsedCardCreation }),
                ...(parsedAdditionalEntryCount !== undefined && { additionalEntryCount: parsedAdditionalEntryCount }),
                ...(parsedClosingBonus !== undefined && { closingBonus: parsedClosingBonus }),
                updatedAt: now,
                updatedBy: editorName
            },
            create: {
                month,
                employeeId,
                percentage: parsedPercentage ?? 0,
                sickLeaveOpening: parsedSickLeaveOpening ?? 0,
                sickLeaveClosing: parsedSickLeaveClosing ?? 0,
                cardCreation: parsedCardCreation ?? 0,
                additionalEntryCount: parsedAdditionalEntryCount ?? 0,
                closingBonus: parsedClosingBonus ?? 0,
                createdAt: now,
                updatedAt: now,
                updatedBy: editorName
            }
        });

        return NextResponse.json(checklist);
    } catch (error) {
        console.error('POST /api/checklist error:', error);
        return NextResponse.json({ error: 'Failed to save checklist' }, { status: 500 });
    }
}
