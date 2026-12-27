import { NextResponse } from 'next/server';
import { requireManager } from '@/lib/api-auth';
import { getDefaultExportTemplate, saveDefaultExportTemplate } from '@/lib/payroll-snapshots';
import { parseExportTemplateConfig } from '@/lib/payslip-builder';

export async function GET(request: Request) {
    const auth = await requireManager();
    if (auth.response) return auth.response;

    try {
        const { searchParams } = new URL(request.url);
        const reportType = searchParams.get('reportType') || 'SALARY_SLIP';
        const template = await getDefaultExportTemplate(reportType);
        return NextResponse.json(template);
    } catch (error) {
        console.error('EXPORT_TEMPLATE_GET_ERROR:', error);
        return NextResponse.json({ error: 'Failed to fetch export template' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const auth = await requireManager();
    if (auth.response) return auth.response;

    try {
        const body = await request.json();
        const reportType = typeof body?.reportType === 'string' ? body.reportType : 'SALARY_SLIP';
        const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : 'Стандартный шаблон';
        const config = parseExportTemplateConfig(
            typeof body?.config === 'string' ? body.config : JSON.stringify(body?.config || {})
        );

        const saved = await saveDefaultExportTemplate({
            reportType,
            name,
            config,
            updatedBy: auth.session.employee.name,
        });

        return NextResponse.json({
            id: saved.id,
            name: saved.name,
            reportType: saved.reportType,
            config,
        });
    } catch (error) {
        console.error('EXPORT_TEMPLATE_POST_ERROR:', error);
        return NextResponse.json({ error: 'Failed to save export template' }, { status: 500 });
    }
}
