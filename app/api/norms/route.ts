import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isMonthClosed } from '@/lib/monthStatus';
import { requireManager, requireSession } from '@/lib/api-auth';
import { publishScheduleChange } from '@/lib/realtime-publisher';

const MONTH_KEY_REGEX = /^\d{4}-\d{2}$/;

export async function GET(request: Request) {
    try {
        const auth = await requireSession();
        if (auth.response) return auth.response;

        const { searchParams } = new URL(request.url);
        const month = searchParams.get('month');

        if (month) {
            const norm = await prisma.monthlyNorm.findUnique({
                where: { month }
            });
            return NextResponse.json(norm || { hours: 176 });
        }

        const norms = await prisma.monthlyNorm.findMany();
        return NextResponse.json(norms);
    } catch (error) {
        console.error('API_NORMS_GET_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const auth = await requireManager();
        if (auth.response) return auth.response;

        const body = await request.json();
        const { month, hours } = body;

        if (typeof month !== 'string' || !MONTH_KEY_REGEX.test(month) || hours === undefined) {
            return NextResponse.json({ error: 'Valid month (YYYY-MM) and hours required' }, { status: 400 });
        }

        const parsedHours = Number(hours);
        if (!Number.isFinite(parsedHours) || parsedHours <= 0) {
            return NextResponse.json({ error: 'Hours must be a positive number' }, { status: 400 });
        }

        if (await isMonthClosed(month)) {
            return NextResponse.json({ error: 'Month is closed for editing' }, { status: 403 });
        }

        const norm = await prisma.monthlyNorm.upsert({
            where: { month },
            update: { hours: parsedHours },
            create: { month, hours: parsedHours }
        });

        await publishScheduleChange(month);
        return NextResponse.json(norm);
    } catch (error) {
        console.error('API_NORMS_POST_ERROR:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
