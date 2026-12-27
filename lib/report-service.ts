import ExcelJS from 'exceljs';
import { prisma } from '@/lib/prisma';
import { startOfMonth, endOfMonth, format, parseISO } from 'date-fns';
import { ru } from 'date-fns/locale';
import JSZip from 'jszip';
import type { Prisma } from '@prisma/client';
import { shouldIncludeActingLeadBonus } from '@/lib/acting-lead-policy';
import { buildDetailizationWorkbook } from '@/lib/report-detailization';
import { getEmployeeNameForMonth } from '@/lib/employee-roles';
import { calculateEmployeePayroll } from '@/lib/payroll';
import {
    applyExportTemplateToPayslip,
    buildPayslipFromPayroll,
    DEFAULT_EXPORT_TEMPLATE_CONFIG,
    recalculatePayslipTotals,
    roundMoney,
    type ExportTemplateConfig,
    type PayslipDocumentData,
} from '@/lib/payslip-builder';
import { getDefaultExportTemplate, getPayslipSnapshot } from '@/lib/payroll-snapshots';

type EmployeeWithHistory = Prisma.EmployeeGetPayload<{
    include: { salaryHistory: true; roleHistory: true; nameHistory: true };
}>;

function groupByEmployeeId<T extends { employeeId: string }>(items: T[]): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const item of items) {
        const list = map.get(item.employeeId);
        if (list) list.push(item);
        else map.set(item.employeeId, [item]);
    }
    return map;
}

function resolveEmployeeForPeriod(emp: EmployeeWithHistory) {
    return {
        ...emp,
        role: emp.roleHistory?.[0]?.role ?? emp.role,
        baseSalary: emp.salaryHistory?.[0]?.baseSalary ?? emp.baseSalary,
    };
}

export class ReportService {
    static async generateExcel(date: string, type: string, employeeId?: string) {
        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'HR Platform';
        workbook.created = new Date();

        const startDate = startOfMonth(parseISO(date));
        let endDate = endOfMonth(parseISO(date));

        if (type === 'ACCOUNTANT_15') {
            endDate = new Date(startDate);
            endDate.setDate(15);
        }

        const daysInMonth = endDate.getDate();

        const dateFilter = {
            gte: format(startDate, 'yyyy-MM-dd'),
            lte: format(endDate, 'yyyy-MM-dd')
        };
        const monthStr = format(startDate, 'yyyy-MM'); // e.g. "2026-02"
        const includeActingLeadBonus = shouldIncludeActingLeadBonus(startDate);

        const empFilter: Prisma.EmployeeWhereInput = employeeId ? { id: employeeId } : {
            role: { not: 'MANAGER' },
            AND: [
                {
                    OR: [
                        { dismissalDate: "" },
                        { dismissalDate: { gte: format(startDate, 'yyyy-MM-dd') } }
                    ]
                },
                {
                    OR: [
                        { hireDate: "" },
                        { hireDate: { lte: format(endDate, 'yyyy-MM-dd') } }
                    ]
                }
            ]
        };
        const employees = await prisma.employee.findMany({
            where: empFilter,
            orderBy: { sortOrder: 'asc' },
            include: {
                salaryHistory: {
                    where: {
                        startDate: { lte: format(endDate, 'yyyy-MM-dd') },
                        OR: [
                            { endDate: null },
                            { endDate: { gte: format(startDate, 'yyyy-MM-dd') } }
                        ]
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1
                },
                roleHistory: {
                    where: {
                        startDate: { lte: format(endDate, 'yyyy-MM-dd') },
                        OR: [
                            { endDate: null },
                            { endDate: { gte: format(startDate, 'yyyy-MM-dd') } }
                        ]
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1
                },
                nameHistory: {
                    orderBy: { startDate: 'asc' },
                },
            }
        });

        const resolvedEmployees = (employees as EmployeeWithHistory[]).map(resolveEmployeeForPeriod);

        // If specific employeeId was provided, double check it's not a MANAGER
        if (employeeId && resolvedEmployees.length > 0 && resolvedEmployees[0].role === 'MANAGER') {
            return workbook; // Return empty or handle as "no report for manager"
        }

        const normRecord = await prisma.monthlyNorm.findUnique({
            where: { month: monthStr }
        });
        const monthNorm = normRecord?.hours || 176;

        // Styles
        const borderStyle: Partial<ExcelJS.Borders> = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' }
        };

        const headerStyle: Partial<ExcelJS.Style> = {
            font: { bold: true, size: 12, color: { argb: 'FFFFFFFF' } },
            fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } },
            alignment: { horizontal: 'center', vertical: 'middle' },
            border: borderStyle
        };
        const cellStyle: Partial<ExcelJS.Style> = {
            alignment: { vertical: 'middle' }
        };
        const centerStyle: Partial<ExcelJS.Style> = {
            ...cellStyle,
            alignment: { horizontal: 'center', vertical: 'middle' }
        };

        const applyHeader = (sheet: ExcelJS.Worksheet, rowIdx: number = 1) => {
            const row = sheet.getRow(rowIdx);
            row.height = 30;
            row.eachCell((cell) => {
                cell.style = headerStyle;
            });
        };

        // =============================================
        // 1. SCHEDULE SHEET (manual rows — mirrors UI)
        // =============================================
        if (type === 'FULL' || type === 'SCHEDULE') {
            const sheet = workbook.addWorksheet('График');

            // UI-matching fill colors
            const fillRegular: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } }; // blue-100
            const fillDayOff: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }; // amber-100
            const fillSick: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } }; // red-100
            const fillVacation: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } }; // green-100

            // Row 1: Month name in Russian (e.g. "Февраль")
            const monthName = format(startDate, 'LLLL', { locale: ru });
            sheet.getCell('A1').value = monthName.charAt(0).toUpperCase() + monthName.slice(1);
            sheet.getCell('A1').font = { bold: true, size: 16 };

            // Row 2: Norm hours
            sheet.getCell('A2').value = `Норма часов: ${monthNorm}`;
            sheet.getCell('A2').font = { bold: true, size: 11 };

            // Row 3: spacer (empty)

            // Row 4: Table header — "Сотрудник" + day numbers
            sheet.getColumn(1).width = 25;
            const hdrRow = sheet.getRow(4);
            hdrRow.getCell(1).value = 'Сотрудник';
            hdrRow.getCell(1).style = headerStyle;
            for (let d = 1; d <= daysInMonth; d++) {
                const col = d + 1;
                sheet.getColumn(col).width = 5;
                hdrRow.getCell(col).value = d;
                hdrRow.getCell(col).style = headerStyle;
            }
            hdrRow.height = 24;

            // Fetch ONLY active (non-deleted) shifts
            const shifts = await prisma.shift.findMany({
                where: {
                    date: dateFilter,
                    isDeleted: false,
                    employee: employeeId ? { id: employeeId } : { role: { not: 'MANAGER' } },
                },
                include: { employee: true },
            });

            // Pre-index shifts by "employeeId|date" for O(1) lookup
            const shiftMap = new Map<string, typeof shifts[0]>();
            for (const s of shifts) {
                // IMPORTANT: Normalize date string from DB (it might contain T00:00:00)
                const normalizedDate = s.date.substring(0, 10);
                const key = `${s.employeeId}|${normalizedDate}`;
                shiftMap.set(key, s);
            }

            // Fill employee rows (starting at row 5)
            const reportEmployees = employees.filter(e => e.role !== 'MANAGER');
            let rowIdx = 5;

            for (const emp of reportEmployees) {
                // If specific employee, we want 3 rows: Hours, Coefficient, Cabinet
                const useMultiRow = !!employeeId;
                const rows = useMultiRow ? [
                    sheet.getRow(rowIdx),
                    sheet.getRow(rowIdx + 1),
                    sheet.getRow(rowIdx + 2),
                    sheet.getRow(rowIdx + 3)
                ] : [sheet.getRow(rowIdx)];

                const mainRow = rows[0];

                // Column A labels
                // Tag ' (Уволен)' if employee is dismissed within or before this month
                const isDismissed = emp.dismissalDate && emp.dismissalDate !== "" && emp.dismissalDate <= format(endDate, 'yyyy-MM-dd');
                mainRow.getCell(1).value = emp.name + (isDismissed ? ' (Уволен)' : '');
                mainRow.getCell(1).style = cellStyle;
                mainRow.getCell(1).font = { bold: true, color: isDismissed ? { argb: 'FF9CA3AF' } : { argb: 'FF000000' } };

                if (useMultiRow) {
                    rows[1].getCell(1).value = 'Коэф.';
                    rows[1].getCell(1).style = { ...cellStyle, font: { italic: true, size: 9, color: { argb: 'FF6B7280' } } };
                    rows[2].getCell(1).value = 'Кабинет';
                    rows[2].getCell(1).style = { ...cellStyle, font: { italic: true, size: 9, color: { argb: 'FF6B7280' } } };
                    rows[3] = sheet.getRow(rowIdx + 3);
                    rows[3].getCell(1).value = 'Центр';
                    rows[3].getCell(1).style = { ...cellStyle, font: { italic: true, size: 9, color: { argb: 'FF059669' } } };
                }

                // Apply borders to the labels column and all day columns
                rows.forEach(r => {
                    for (let c = 1; c <= daysInMonth + 1; c++) {
                        r.getCell(c).border = borderStyle;
                    }
                });

                // Day columns
                for (let d = 1; d <= daysInMonth; d++) {
                    const col = d + 1;
                    const dayStr = `${monthStr}-${String(d).padStart(2, '0')}`; // Results in YYYY-MM-DD

                    // Safety check: skip logic for shifts before hire or after dismissal
                    const isBeforeHire = emp.hireDate && emp.hireDate !== "" && dayStr < emp.hireDate;
                    const isAfterDismissal = emp.dismissalDate && emp.dismissalDate !== "" && dayStr >= emp.dismissalDate;

                    if (isBeforeHire || isAfterDismissal) {
                        rows.forEach(r => {
                            const cell = r.getCell(col);
                            cell.style = cellStyle;
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } }; // gray-100
                        });
                        continue;
                    }

                    const shift = shiftMap.get(`${emp.id}|${dayStr}`);

                    // Initialize styling for all rows in this set
                    rows.forEach(r => {
                        const cell = r.getCell(col);
                        cell.alignment = { horizontal: 'center', vertical: 'middle' };
                    });

                    if (shift) {
                        const cell = mainRow.getCell(col);
                        if (shift.type === 'REGULAR') {
                            cell.value = shift.hours;
                            cell.fill = fillRegular;
                            cell.font = { bold: true, color: { argb: 'FF1E3A5F' } };
                        } else if (shift.type === 'ARCHIVE_WORK') {
                            cell.value = shift.hours;
                            cell.fill = fillDayOff;
                            cell.font = { bold: true, color: { argb: 'FF78350F' } };
                        } else if (shift.type === 'SICK') {
                            cell.value = 'Б';
                            cell.fill = fillSick;
                            cell.font = { bold: true, color: { argb: 'FF7F1D1D' } };
                        } else if (shift.type === 'VACATION') {
                            cell.value = 'О';
                            cell.fill = fillVacation;
                            cell.font = { bold: true, color: { argb: 'FF064E3B' } };
                        }

                        // Fill additional rows if in multi-row mode
                        if (useMultiRow) {
                            rows[1].getCell(col).value = shift.coefficient;
                            rows[1].getCell(col).font = { size: 9 };

                            if (shift.cabinetClosed) {
                                rows[2].getCell(col).value = 'Да';
                                rows[2].getCell(col).font = { size: 9, bold: true, color: { argb: 'FF059669' } };
                            }
                            if (shift.centerClosed) {
                                rows[3].getCell(col).value = 'Да';
                                rows[3].getCell(col).font = { size: 9, bold: true, color: { argb: 'FF059669' } };
                            }
                        }
                    }
                }

                rows.forEach((r, idx) => {
                    r.height = idx === 0 ? 22 : 18;
                });
                rowIdx += rows.length;
            }
        }

        // =============================================
        // 2. SALES SHEET
        // =============================================
        if (type === 'FULL' || type === 'SALES') {
            const sheet = workbook.addWorksheet('Продажи');
            sheet.columns = [
                { header: 'Дата', key: 'date', width: 12, style: { ...cellStyle, numFmt: 'dd.mm.yy' } },
                { header: 'Пациент', key: 'patient', width: 25, style: cellStyle },
                { header: 'Сотрудник', key: 'employee', width: 25, style: cellStyle },
                { header: 'Товар', key: 'product', width: 30, style: cellStyle },
                { header: 'Цена', key: 'price', width: 12, style: { ...cellStyle, numFmt: '#,##0' } },
                { header: 'Бонус', key: 'bonus', width: 12, style: { ...cellStyle, numFmt: '#,##0' } },
            ];

            const sales = await prisma.promotionSale.findMany({
                where: {
                    date: dateFilter,
                    employee: employeeId ? { id: employeeId } : { role: { not: 'MANAGER' } }
                },
                include: { employee: true },
                orderBy: { date: 'asc' }
            });

            sales.forEach(s => {
                const row = sheet.addRow({
                    date: parseISO(s.date),
                    patient: s.patientId || '-',
                    employee: s.employee.name,
                    product: s.productName,
                    price: s.price,
                    bonus: s.bonus
                });
                row.eachCell((cell) => { cell.border = borderStyle; });
            });
            applyHeader(sheet);
        }

        // =============================================
        // 3. REGISTRATIONS SHEET
        // =============================================
        if (type === 'FULL' || type === 'REGISTRATION') {
            const sheet = workbook.addWorksheet('Качество оформления');
            sheet.columns = [
                { header: 'Дата', key: 'date', width: 12, style: { ...cellStyle, numFmt: 'dd.mm.yy' } },
                { header: 'Сотрудник', key: 'employee', width: 25, style: cellStyle },
                { header: 'Кол-во оформлений', key: 'count', width: 15, style: centerStyle },
                { header: 'Факт', key: 'fact', width: 10, style: centerStyle },
                { header: 'Макс', key: 'max', width: 10, style: centerStyle },
                { header: '%', key: 'percent', width: 10, style: { ...centerStyle, numFmt: '0.0%' } },
            ];

            const regs = await prisma.registrationKpi.findMany({
                where: {
                    date: dateFilter,
                    employee: employeeId ? { id: employeeId } : { role: { not: 'MANAGER' } }
                },
                include: { employee: true },
                orderBy: { date: 'asc' }
            });

            regs.forEach(r => {
                const maxScore = r.count * 3;
                const percent = maxScore > 0 ? r.totalScore / maxScore : 0;
                const row = sheet.addRow({
                    date: parseISO(r.date),
                    employee: r.employee.name,
                    count: r.count,
                    fact: r.totalScore,
                    max: maxScore,
                    percent: percent
                });
                row.eachCell((cell) => { cell.border = borderStyle; });
            });
            applyHeader(sheet);
        }

        // =============================================
        // 4. KPI & SALARY SHEET
        // =============================================
        if (type === 'FULL' || type === 'KPI' || type === 'ACCOUNTANT' || type === 'ACCOUNTANT_15') {
            const salarySheet = (type === 'FULL' || type === 'KPI') ? workbook.addWorksheet('Зарплата') : null;
            const accountantSheet = (type === 'FULL' || type === 'ACCOUNTANT') ? workbook.addWorksheet('Для бухгалтера') : null;
            const accountant15Sheet = (type === 'ACCOUNTANT_15') ? workbook.addWorksheet('Бухгалтерия (1-15)') : null;

            if (salarySheet) {
                const salaryCols = [
                    { header: 'Сотрудник', key: 'name', width: 25, style: cellStyle },
                    { header: 'Оклад', key: 'base', width: 15, style: { ...cellStyle, numFmt: '#,##0' } },
                    { header: 'Часы', key: 'hours', width: 12, style: { ...cellStyle, numFmt: '0.0' } },
                    { header: 'Смены (Руб)', key: 'shiftPay', width: 15, style: { ...cellStyle, numFmt: '#,##0' } },
                    { header: 'Работа в арх.', key: 'dayOffPay', width: 15, style: { ...cellStyle, numFmt: '#,##0' } },
                    { header: 'Откр/Закр', key: 'closing', width: 15, style: { ...cellStyle, numFmt: '#,##0' } },
                ];

                if (includeActingLeadBonus) {
                    salaryCols.push({ header: 'ИО', key: 'actingLead', width: 12, style: { ...cellStyle, numFmt: '#,##0' } });
                }
                salaryCols.push({ header: 'Стажёр', key: 'trainee', width: 12, style: { ...cellStyle, numFmt: '#,##0' } });

                salaryCols.push(
                    { header: 'Продажи', key: 'sales', width: 15, style: { ...cellStyle, numFmt: '#,##0' } },
                    { header: 'Открытие Б/Л', key: 'sick_leave_open', width: 15, style: centerStyle },
                    { header: 'Закрытие/продление Б/Л', key: 'sick_leave_close', width: 25, style: centerStyle },
                    { header: 'Дозапись', key: 'additional_entry', width: 15, style: centerStyle },
                    { header: 'Карточки', key: 'cards', width: 15, style: centerStyle },
                    { header: 'Выслуга', key: 'seniority', width: 15, style: { ...cellStyle, numFmt: '#,##0' } },
                    { header: 'Чеклист %', key: 'checklist_pct', width: 15, style: { ...centerStyle, numFmt: '0.0%' } },
                    { header: 'Чеклист Руб', key: 'checklist_rub', width: 15, style: { ...cellStyle, numFmt: '#,##0' } },
                    { header: 'Качество', key: 'quality', width: 15, style: { ...centerStyle, numFmt: '0.0%' } },
                    { header: 'KPI бонус', key: 'kpi', width: 15, style: { ...cellStyle, numFmt: '#,##0' } },
                    { header: 'ИТОГО', key: 'total', width: 15, style: { ...cellStyle, font: { bold: true }, numFmt: '#,##0' } },
                );
                salarySheet.columns = salaryCols;
            }

            // UI-matching fill colors for accountant daily schedule
            const fillRegular: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } }; // blue-100
            const fillDayOff: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }; // amber-100
            const fillSick: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } }; // red-100
            const fillVacation: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } }; // green-100

            if (accountantSheet) {
                // Row 1: Month name in Russian
                const monthName = format(startDate, 'LLLL', { locale: ru });
                accountantSheet.getCell('A1').value = monthName.charAt(0).toUpperCase() + monthName.slice(1);
                accountantSheet.getCell('A1').font = { bold: true, size: 16 };

                // Row 2: Norm hours
                accountantSheet.getCell('A2').value = `Норма часов: ${monthNorm}`;
                accountantSheet.getCell('A2').font = { bold: true, size: 11 };

                // Row 4: Header
                accountantSheet.getColumn(1).width = 25;
                const hdrRow = accountantSheet.getRow(4);
                hdrRow.getCell(1).value = 'Сотрудник';
                hdrRow.getCell(1).style = headerStyle;

                for (let d = 1; d <= daysInMonth; d++) {
                    const col = d + 1;
                    accountantSheet.getColumn(col).width = 5;
                    hdrRow.getCell(col).value = d;
                    hdrRow.getCell(col).style = headerStyle;
                }

                // Add accountant extra columns
                const extraCols = [
                    { name: 'Часы', width: 12 },
                    { name: 'Оклад', width: 15 },
                    { name: 'Надбавки', width: 15 },
                    { name: 'ИТОГО', width: 15 }
                ];
                extraCols.forEach((colInfo, idx) => {
                    const col = daysInMonth + 2 + idx;
                    accountantSheet.getColumn(col).width = colInfo.width;
                    const cell = hdrRow.getCell(col);
                    cell.value = colInfo.name;
                    cell.style = headerStyle;
                });
                hdrRow.height = 24;
            }

            if (accountant15Sheet) {
                // Row 1: Month name in Russian
                const monthName = format(startDate, 'LLLL', { locale: ru });
                accountant15Sheet.getCell('A1').value = monthName.charAt(0).toUpperCase() + monthName.slice(1);
                accountant15Sheet.getCell('A1').font = { bold: true, size: 16 };

                // Row 2: Norm hours
                accountant15Sheet.getCell('A2').value = `Норма часов: ${monthNorm}`;
                accountant15Sheet.getCell('A2').font = { bold: true, size: 11 };

                // Row 4: Header
                accountant15Sheet.getColumn(1).width = 25;
                const hdrRow = accountant15Sheet.getRow(4);
                hdrRow.getCell(1).value = 'Сотрудник';
                hdrRow.getCell(1).style = headerStyle;

                for (let d = 1; d <= daysInMonth; d++) {
                    const col = d + 1;
                    accountant15Sheet.getColumn(col).width = 5;
                    hdrRow.getCell(col).value = d;
                    hdrRow.getCell(col).style = headerStyle;
                }

                // Add accountant extra columns
                const extraCols = [
                    { name: 'Часы', width: 12 },
                    { name: 'Оклад', width: 15 }
                ];
                extraCols.forEach((colInfo, idx) => {
                    const col = daysInMonth + 2 + idx;
                    accountant15Sheet.getColumn(col).width = colInfo.width;
                    const cell = hdrRow.getCell(col);
                    cell.value = colInfo.name;
                    cell.style = headerStyle;
                });
                hdrRow.height = 24;
            }

            const allShifts = await prisma.shift.findMany({
                where: { date: dateFilter, isDeleted: false, ...(employeeId ? { employeeId } : {}) }
            });
            const allSales = await prisma.promotionSale.findMany({
                where: { date: dateFilter, ...(employeeId ? { employeeId } : {}) }
            });
            const allKpi = await prisma.kpiRecord.findMany({
                where: { date: dateFilter, ...(employeeId ? { employeeId } : {}) }
            });
            const allRegs = await prisma.registrationKpi.findMany({
                where: { date: dateFilter, ...(employeeId ? { employeeId } : {}) }
            });
            const allChecklists = await prisma.monthlyChecklist.findMany({
                where: { month: monthStr, ...(employeeId ? { employeeId } : {}) }
            });
            const allDailyChecklists = await prisma.dailyChecklist.findMany({
                where: { date: dateFilter, ...(employeeId ? { employeeId } : {}) }
            });

            // Pre-index records by employeeId for O(1) lookup
            const shiftsByEmp = groupByEmployeeId(allShifts);
            const salesByEmp = groupByEmployeeId(allSales);
            const kpisByEmp = groupByEmployeeId(allKpi);
            const regsByEmp = groupByEmployeeId(allRegs);
            const dailyByEmp = groupByEmployeeId(allDailyChecklists);
            const checklistByEmp = new Map(allChecklists.map(c => [c.employeeId, c]));

            // Pre-index shifts by employeeId|date for O(1) lookup
            const shiftMap = new Map<string, typeof allShifts[0]>();
            for (const s of allShifts) {
                const normalizedDate = s.date.substring(0, 10);
                const key = `${s.employeeId}|${normalizedDate}`;
                shiftMap.set(key, s);
            }

            let accRowIdx = 5;
            let acc15RowIdx = 5;

            for (const emp of resolvedEmployees) {
                if (emp.role === 'MANAGER') continue;

                const payroll = calculateEmployeePayroll({
                    employee: emp,
                    monthStr,
                    periodEnd: endDate,
                    monthNorm,
                    shifts: shiftsByEmp.get(emp.id) || [],
                    kpiRecords: kpisByEmp.get(emp.id) || [],
                    promotionSales: salesByEmp.get(emp.id) || [],
                    registrationKpis: regsByEmp.get(emp.id) || [],
                    monthlyChecklist: checklistByEmp.get(emp.id) || null,
                    dailyChecklists: dailyByEmp.get(emp.id) || [],
                });

                const effectiveBaseSalary = payroll.baseSalary;
                const hoursWorked = payroll.rawHours;
                const baseShiftPay = roundMoney(payroll.basePay);
                const totalBonuses = Math.round(payroll.totalPay - payroll.basePay);
                const total = roundMoney(baseShiftPay + totalBonuses);

                if (salarySheet) {
                    const row = salarySheet.addRow({
                        name: emp.name,
                        base: effectiveBaseSalary,
                        hours: hoursWorked,
                        shiftPay: Math.round(payroll.shiftPay),
                        dayOffPay: Math.round(payroll.dayOffPay),
                        closing: payroll.closingBonuses,
                        actingLead: payroll.appliedActingLeadBonus,
                        trainee: payroll.traineeBonus,
                        sales: payroll.salesBonus,
                        sick_leave_open: payroll.sickLeaveOpening,
                        sick_leave_close: payroll.sickLeaveClosing,
                        additional_entry: payroll.additionalEntryCount,
                        cards: payroll.cardCreation,
                        seniority: payroll.seniorityBonus,
                        checklist_pct: payroll.calcChecklist / 100,
                        checklist_rub: payroll.checklistBonus,
                        quality: payroll.avgQuality / 100,
                        kpi: payroll.qualityBonus,
                        total: total
                    });
                    row.eachCell((cell) => { cell.border = borderStyle; });
                }

                const writeShiftsToSheet = (sheet: ExcelJS.Worksheet, rowNum: number) => {
                    const isDismissed = emp.dismissalDate && emp.dismissalDate !== "" && emp.dismissalDate <= format(endDate, 'yyyy-MM-dd');
                    const mainRow = sheet.getRow(rowNum);

                    // A: name
                    mainRow.getCell(1).value = emp.name + (isDismissed ? ' (Уволен)' : '');
                    mainRow.getCell(1).style = cellStyle;
                    mainRow.getCell(1).font = { bold: true, color: isDismissed ? { argb: 'FF9CA3AF' } : { argb: 'FF000000' } };

                    // Day columns
                    for (let d = 1; d <= daysInMonth; d++) {
                        const col = d + 1;
                        const dayStr = `${monthStr}-${String(d).padStart(2, '0')}`;

                        const isBeforeHire = emp.hireDate && emp.hireDate !== "" && dayStr < emp.hireDate;
                        const isAfterDismissal = emp.dismissalDate && emp.dismissalDate !== "" && dayStr >= emp.dismissalDate;

                        const cell = mainRow.getCell(col);
                        cell.border = borderStyle;
                        cell.alignment = { horizontal: 'center', vertical: 'middle' };

                        if (isBeforeHire || isAfterDismissal) {
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
                            continue;
                        }

                        const shift = shiftMap.get(`${emp.id}|${dayStr}`);
                        if (shift) {
                            if (shift.type === 'REGULAR') {
                                cell.value = shift.hours;
                                cell.fill = fillRegular;
                                cell.font = { bold: true, color: { argb: 'FF1E3A5F' } };
                            } else if (shift.type === 'ARCHIVE_WORK') {
                                cell.value = shift.hours;
                                cell.fill = fillDayOff;
                                cell.font = { bold: true, color: { argb: 'FF78350F' } };
                            } else if (shift.type === 'SICK') {
                                cell.value = 'Б';
                                cell.fill = fillSick;
                                cell.font = { bold: true, color: { argb: 'FF7F1D1D' } };
                            } else if (shift.type === 'VACATION') {
                                cell.value = 'О';
                                cell.fill = fillVacation;
                                cell.font = { bold: true, color: { argb: 'FF064E3B' } };
                            }
                        }
                    }
                    mainRow.height = 22;
                };

                if (accountantSheet) {
                    writeShiftsToSheet(accountantSheet, accRowIdx);
                    const row = accountantSheet.getRow(accRowIdx);
                    
                    const colHours = daysInMonth + 2;
                    const colBase = daysInMonth + 3;
                    const colBonuses = daysInMonth + 4;
                    const colTotal = daysInMonth + 5;

                    row.getCell(colHours).value = hoursWorked;
                    row.getCell(colHours).style = { ...cellStyle, numFmt: '0.0', border: borderStyle, alignment: { horizontal: 'right', vertical: 'middle' } };

                    row.getCell(colBase).value = baseShiftPay;
                    row.getCell(colBase).style = { ...cellStyle, numFmt: '#,##0.##', border: borderStyle, alignment: { horizontal: 'right', vertical: 'middle' } };

                    row.getCell(colBonuses).value = totalBonuses;
                    row.getCell(colBonuses).style = { ...cellStyle, numFmt: '#,##0', border: borderStyle, alignment: { horizontal: 'right', vertical: 'middle' } };

                    row.getCell(colTotal).value = total;
                    row.getCell(colTotal).style = { ...cellStyle, font: { bold: true }, numFmt: '#,##0.##', border: borderStyle, alignment: { horizontal: 'right', vertical: 'middle' } };
                    
                    accRowIdx++;
                }

                if (accountant15Sheet) {
                    writeShiftsToSheet(accountant15Sheet, acc15RowIdx);
                    const row = accountant15Sheet.getRow(acc15RowIdx);

                    const colHours = daysInMonth + 2;
                    const colBase = daysInMonth + 3;

                    row.getCell(colHours).value = hoursWorked;
                    row.getCell(colHours).style = { ...cellStyle, numFmt: '0.0', border: borderStyle, alignment: { horizontal: 'right', vertical: 'middle' } };

                    row.getCell(colBase).value = baseShiftPay;
                    row.getCell(colBase).style = { ...cellStyle, numFmt: '#,##0.##', border: borderStyle, alignment: { horizontal: 'right', vertical: 'middle' } };

                    acc15RowIdx++;
                }
            }

            if (salarySheet) applyHeader(salarySheet);
            if (accountantSheet) applyHeader(accountantSheet, 4);
            if (accountant15Sheet) applyHeader(accountant15Sheet, 4);
        }

        return workbook;
    }

    static buildSalarySlipWorkbookFromDocument(
        doc: PayslipDocumentData,
        config: ExportTemplateConfig = DEFAULT_EXPORT_TEMPLATE_CONFIG
    ): ExcelJS.Workbook {
        const workbook = new ExcelJS.Workbook();
        const startDate = startOfMonth(parseISO(`${doc.month}-01`));
        const monthYearRu = format(startDate, 'LLLL yyyy', { locale: ru }).toUpperCase();

        const resolvedDoc = applyExportTemplateToPayslip(doc, config);
        const totals = recalculatePayslipTotals(resolvedDoc.items, config.includeHiddenInTotal);
        const headerAmount = config.headerTotalMode === 'net' ? totals.toPay : totals.totalAccrued;
        const visibleItems = resolvedDoc.items.filter((item) => item.visible);

        const worksheet = workbook.addWorksheet('Расчетный лист');

        // === STYLES ===
        const borderThin = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } } as ExcelJS.Borders;
        const fontA8 = { size: 8, name: 'Arial' } as Partial<ExcelJS.Font>;
        const fontA8b = { bold: true, size: 8, name: 'Arial' } as Partial<ExcelJS.Font>;
        const fontA9 = { size: 9, name: 'Arial' } as Partial<ExcelJS.Font>;
        const fontA9b = { bold: true, size: 9, name: 'Arial' } as Partial<ExcelJS.Font>;
        const fontA10b = { bold: true, size: 10, name: 'Arial' } as Partial<ExcelJS.Font>;
        const fontA11b = { bold: true, size: 11, name: 'Arial' } as Partial<ExcelJS.Font>;
        const wrapTop = { vertical: 'top', wrapText: true } as Partial<ExcelJS.Alignment>;
        const centerMid = { horizontal: 'center', vertical: 'middle' } as Partial<ExcelJS.Alignment>;
        const centerTop = { horizontal: 'center', vertical: 'top' } as Partial<ExcelJS.Alignment>;
        const centerTopWrap = { horizontal: 'center', vertical: 'top', wrapText: true } as Partial<ExcelJS.Alignment>;
        const leftTop = { horizontal: 'left', vertical: 'top' } as Partial<ExcelJS.Alignment>;
        const leftTopWrap = { horizontal: 'left', vertical: 'top', wrapText: true } as Partial<ExcelJS.Alignment>;
        const rightMid = { horizontal: 'right', vertical: 'middle' } as Partial<ExcelJS.Alignment>;
        const rightTop = { horizontal: 'right', vertical: 'top' } as Partial<ExcelJS.Alignment>;

        const colWidths = [3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 7.66, 7.16, 6.16, 4.83, 5.16, 5.83];
        worksheet.columns = colWidths.map(w => ({ width: w }));

        const sc = (addr: string, val: ExcelJS.CellValue, font: Partial<ExcelJS.Font>, align: Partial<ExcelJS.Alignment>, border = false) => {
            const c = worksheet.getCell(addr);
            c.value = val;
            c.font = font as ExcelJS.Font;
            c.alignment = align as ExcelJS.Alignment;
            if (border) c.border = borderThin;
        };

        // === ROW 1: Organization ===
        worksheet.getRow(1).height = 24.95;
        worksheet.mergeCells('A1:L1');
        sc('A1', 'Организация: Первый ДМЦ', fontA11b, centerTop);

        // === ROW 2: Title ===
        worksheet.getRow(2).height = 12;
        worksheet.mergeCells('A2:L2');
        sc('A2', `РАСЧЕТНЫЙ ЛИСТОК ЗА ${monthYearRu}`, fontA9, { horizontal: 'center' } as Partial<ExcelJS.Alignment>);

        // === ROW 3: FIO + Pay ===
        worksheet.getRow(3).height = 32;
        worksheet.mergeCells('A3:B3');
        sc('A3', 'ФИО:', fontA9b, { ...leftTop, vertical: 'middle' });
        worksheet.mergeCells('C3:H3');
        sc('C3', resolvedDoc.employeeName, fontA9b, { ...leftTopWrap, vertical: 'middle' });

        worksheet.mergeCells('I3:J3');
        sc('I3', 'К выплате:', fontA9b, centerMid);
        worksheet.mergeCells('K3:L3');
        sc('K3', headerAmount, fontA9b, rightMid);

        // === ROW 4: Position ===
        worksheet.getRow(4).height = 24;
        sc('A4', 'Должность:', fontA8, { vertical: 'top' } as Partial<ExcelJS.Alignment>);
        worksheet.mergeCells('E4:L4');
        sc('E4', resolvedDoc.employeePosition, fontA8, { vertical: 'top', wrapText: true } as Partial<ExcelJS.Alignment>);

        // === ROW 5: Department ===
        worksheet.getRow(5).height = 24;
        sc('A5', 'Подразделение:', fontA8, { vertical: 'top' } as Partial<ExcelJS.Alignment>);
        worksheet.mergeCells('E5:L5');
        sc('E5', resolvedDoc.employeeBranch || 'Информационно-аналитический отдел поликлиники', fontA8, { vertical: 'top', wrapText: true } as Partial<ExcelJS.Alignment>);

        // === ROW 6: Salary ===
        worksheet.getRow(6).height = 15.75;
        worksheet.mergeCells('A6:D6');
        sc('A6', 'Оклад', fontA8, leftTop);
        worksheet.mergeCells('E6:G6');
        sc('E6', resolvedDoc.baseSalary, fontA8, { ...leftTop, wrapText: true } as Partial<ExcelJS.Alignment>);

        // === ROW 7: Section label ===
        worksheet.getRow(7).height = 15.75;
        worksheet.mergeCells('A7:L7');
        sc('A7', 'Состав начислений', fontA8b, { vertical: 'top' } as Partial<ExcelJS.Alignment>);

        // === ROW 8-9: Header ===
        worksheet.getRow(8).height = 11.25;
        worksheet.getRow(9).height = 11.25;
        worksheet.mergeCells('A8:G9');
        sc('A8', 'Вид', fontA8b, leftTop, true);
        worksheet.mergeCells('H8:J9');
        sc('H8', 'Расчетная база', fontA8b, centerTopWrap, true);
        worksheet.mergeCells('K8:L9');
        sc('K8', 'Начислено (руб.)', fontA8b, centerTopWrap, true);

        let currentRow = 10;
        for (const item of visibleItems) {
            worksheet.getRow(currentRow).height = 33.75;
            worksheet.mergeCells(`A${currentRow}:G${currentRow}`);
            worksheet.mergeCells(`H${currentRow}:J${currentRow}`);
            worksheet.mergeCells(`K${currentRow}:L${currentRow}`);
            sc(`A${currentRow}`, item.label, fontA8, wrapTop, true);
            sc(`H${currentRow}`, item.baseText, fontA8, centerMid, true);
            sc(`K${currentRow}`, item.amount, fontA8, centerMid, true);
            currentRow += 1;
        }

        // Totals row
        const totalRow = currentRow;
        worksheet.getRow(totalRow).height = 15;
        worksheet.mergeCells(`A${totalRow}:G${totalRow}`);
        worksheet.mergeCells(`H${totalRow}:J${totalRow}`);
        worksheet.mergeCells(`K${totalRow}:L${totalRow}`);
        sc(`A${totalRow}`, 'Всего начислено', fontA10b, { horizontal: 'left' } as Partial<ExcelJS.Alignment>, true);
        sc(`H${totalRow}`, format(startDate, 'yyyy-MM-dd'), fontA10b, rightTop, true);
        sc(`K${totalRow}`, totals.totalAccrued, fontA10b, rightTop, true);

        const sig1Row = totalRow + 2;
        const sig2Row = totalRow + 3;
        for (const [row, label] of [[sig1Row, 'Утверждено (руководитель службы заботы)'], [sig2Row, 'Сотрудник']] as const) {
            worksheet.getRow(row).height = 20;
            worksheet.mergeCells(row, 1, row, 8);
            sc('A' + row, label, fontA9, { ...leftTopWrap, vertical: 'middle' });
            for (let column = 9; column <= 12; column++) {
                worksheet.getCell(row, column).border = { bottom: { style: 'thin' } };
            }
        }

        return workbook;
    }

    static async generateSalarySlipWorkbook(
        date: string,
        employeeId: string,
        options?: {
            templateConfig?: ExportTemplateConfig;
            overrideDocument?: PayslipDocumentData;
            ignoreSnapshot?: boolean;
        }
    ): Promise<ExcelJS.Workbook> {
        const dateObj = parseISO(date);
        const startDate = startOfMonth(dateObj);
        const endDate = endOfMonth(dateObj);
        const monthStr = format(startDate, 'yyyy-MM');

        const templateConfig =
            options?.templateConfig ?? (await getDefaultExportTemplate('SALARY_SLIP')).config;

        if (options?.overrideDocument) {
            return this.buildSalarySlipWorkbookFromDocument(options.overrideDocument, templateConfig);
        }

        if (!options?.ignoreSnapshot) {
            const snapshot = await getPayslipSnapshot(monthStr, employeeId);
            if (snapshot) {
                return this.buildSalarySlipWorkbookFromDocument(snapshot, templateConfig);
            }
        }

        const employee = await prisma.employee.findUnique({
            where: { id: employeeId },
            include: {
                salaryHistory: {
                    where: {
                        startDate: { lte: format(endDate, 'yyyy-MM-dd') },
                        OR: [{ endDate: null }, { endDate: { gte: format(startDate, 'yyyy-MM-dd') } }]
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1
                },
                roleHistory: {
                    where: {
                        startDate: { lte: format(endDate, 'yyyy-MM-dd') },
                        OR: [{ endDate: null }, { endDate: { gte: format(startDate, 'yyyy-MM-dd') } }]
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1
                },
                nameHistory: {
                    orderBy: { startDate: 'asc' },
                },
            }
        });

        if (!employee) throw new Error('Employee not found');

        const resolvedEmployee = resolveEmployeeForPeriod(employee as EmployeeWithHistory);

        const normRecord = await prisma.monthlyNorm.findUnique({ where: { month: monthStr } });
        const monthNorm = normRecord?.hours || 176;

        const dateFilter = { gte: format(startDate, 'yyyy-MM-dd'), lte: format(endDate, 'yyyy-MM-dd') };
        const [shifts, kpiRecords, sales, regs, dailyChecklists, monthlyChecklist] = await Promise.all([
            prisma.shift.findMany({ where: { employeeId, date: dateFilter, isDeleted: false } }),
            prisma.kpiRecord ? prisma.kpiRecord.findMany({ where: { employeeId, date: dateFilter } }) : Promise.resolve([]),
            prisma.promotionSale.findMany({ where: { employeeId, date: dateFilter } }),
            prisma.registrationKpi.findMany({ where: { employeeId, date: dateFilter } }),
            prisma.dailyChecklist.findMany({ where: { employeeId, date: dateFilter } }),
            prisma.monthlyChecklist.findUnique({
                where: {
                    month_employeeId: {
                        month: monthStr,
                        employeeId
                    }
                }
            }),
        ]);

        const payroll = calculateEmployeePayroll({
            employee: resolvedEmployee,
            monthStr,
            periodEnd: endDate,
            monthNorm,
            shifts,
            kpiRecords,
            promotionSales: sales,
            registrationKpis: regs,
            monthlyChecklist,
            dailyChecklists,
        });

        const doc = buildPayslipFromPayroll({
            payroll,
            month: monthStr,
            monthNorm,
            branch: resolvedEmployee.branch,
            nameHistory: resolvedEmployee.nameHistory,
        });

        return this.buildSalarySlipWorkbookFromDocument(doc, templateConfig);
    }

    static async generateDetailizationWorkbook(date: string, employeeId: string): Promise<ExcelJS.Workbook> {
        const dateObj = parseISO(date);
        const startDate = startOfMonth(dateObj);
        const endDate = endOfMonth(dateObj);
        const monthStr = format(startDate, 'yyyy-MM');

        const employee = await prisma.employee.findUnique({
            where: { id: employeeId },
            include: {
                salaryHistory: {
                    where: {
                        startDate: { lte: format(endDate, 'yyyy-MM-dd') },
                        OR: [{ endDate: null }, { endDate: { gte: format(startDate, 'yyyy-MM-dd') } }]
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1
                },
                roleHistory: {
                    where: {
                        startDate: { lte: format(endDate, 'yyyy-MM-dd') },
                        OR: [{ endDate: null }, { endDate: { gte: format(startDate, 'yyyy-MM-dd') } }]
                    },
                    orderBy: { startDate: 'desc' },
                    take: 1
                },
                nameHistory: {
                    orderBy: { startDate: 'asc' },
                },
            }
        });

        if (!employee) throw new Error('Employee not found');
        const resolvedEmployee = resolveEmployeeForPeriod(employee as EmployeeWithHistory);
        if (resolvedEmployee.role === 'MANAGER') throw new Error('Managers do not have detailization reports');

        const normRecord = await prisma.monthlyNorm.findUnique({ where: { month: monthStr } });
        const monthNorm = normRecord?.hours || 176;

        const dateFilter = { gte: format(startDate, 'yyyy-MM-dd'), lte: format(endDate, 'yyyy-MM-dd') };
        const [shifts, kpiRecords, sales, regs, dailyChecklists, monthlyChecklist] = await Promise.all([
            prisma.shift.findMany({ where: { employeeId, date: dateFilter, isDeleted: false } }),
            prisma.kpiRecord ? prisma.kpiRecord.findMany({ where: { employeeId, date: dateFilter } }) : Promise.resolve([]),
            prisma.promotionSale.findMany({ where: { employeeId, date: dateFilter } }),
            prisma.registrationKpi.findMany({ where: { employeeId, date: dateFilter } }),
            prisma.dailyChecklist.findMany({ where: { employeeId, date: dateFilter } }),
            prisma.monthlyChecklist.findUnique({
                where: {
                    month_employeeId: {
                        month: monthStr,
                        employeeId
                    }
                }
            }),
        ]);

        const payroll = calculateEmployeePayroll({
            employee: resolvedEmployee,
            monthStr,
            periodEnd: endDate,
            monthNorm,
            shifts,
            kpiRecords,
            promotionSales: sales,
            registrationKpis: regs,
            monthlyChecklist,
            dailyChecklists,
        });

        return await buildDetailizationWorkbook({
            employeeName: getEmployeeNameForMonth(resolvedEmployee.name, monthStr, resolvedEmployee.nameHistory),
            reportDate: startDate,
            intensityDays: payroll.daysWorked,
            intensityBonus: Math.round(payroll.coeffBonus),
            checklistPercent: Math.round(payroll.calcChecklist),
            checklistBonus: payroll.checklistBonus,
            cardQualityPercent: Math.round(payroll.avgQuality),
            cardQualityBonus: payroll.qualityBonus,
            salesTotal: Math.round(payroll.salesTotal * 100) / 100,
            salesBonus: Math.round(payroll.salesBonusRaw * 100) / 100,
            closingDays: payroll.closingDays,
            closingBonus: payroll.closingBonuses,
            archiveHours: Math.round(payroll.dayOffHours * 100) / 100,
            archiveBonus: Math.round(payroll.dayOffPay),
            sickLeaveOpening: payroll.sickLeaveOpening,
            sickLeaveClosing: payroll.sickLeaveClosing,
            sickLeaveBonus: payroll.sickLeaveBonus,
            additionalEntryCount: payroll.additionalEntryCount,
            additionalEntryBonus: payroll.additionalEntryBonus,
            traineeDays: payroll.traineeDays,
            traineeBonus: payroll.traineeBonus,
            cardCreationCount: payroll.cardCreation,
            cardCreationBonus: payroll.cardBonus,
            seniorityPercent: payroll.seniorityPercent,
            seniorityBonus: payroll.seniorityBonus
        });
    }

    static async generateAllSalarySlipsZip(date: string): Promise<Buffer> {
        const dateObj = parseISO(date);
        const startDate = startOfMonth(dateObj);
        const endDate = endOfMonth(dateObj);
        const startStr = format(startDate, 'yyyy-MM-dd');
        const endStr = format(endDate, 'yyyy-MM-dd');
        const folderName = format(startDate, 'yyyy-MM');

        const employees = await prisma.employee.findMany({
            where: {
                role: { not: 'MANAGER' },
                AND: [
                    { OR: [{ dismissalDate: "" }, { dismissalDate: { gte: startStr } }] },
                    { OR: [{ hireDate: "" }, { hireDate: { lte: endStr } }] }
                ]
            },
            include: {
                nameHistory: {
                    orderBy: { startDate: 'asc' },
                },
            },
        });

        const candidateIds = employees.map((e) => e.id);
        const empById = new Map(employees.map((e) => [e.id, e]));
        const [shifts, manualSnapshots] = await Promise.all([
            prisma.shift.findMany({
                where: {
                    employeeId: { in: candidateIds },
                    date: { gte: startStr, lte: endStr },
                    isDeleted: false,
                    type: { in: ['REGULAR', 'ARCHIVE_WORK'] },
                    hours: { gt: 0 },
                },
                select: { employeeId: true, date: true },
            }),
            prisma.payrollSnapshot?.findMany
                ? prisma.payrollSnapshot.findMany({
                    where: {
                        month: folderName,
                        employeeId: { in: candidateIds },
                        source: 'MANUAL',
                    },
                    select: {
                        employeeId: true,
                        rawHours: true,
                        basePay: true,
                        kpiTotal: true,
                        totalAccrued: true,
                    },
                })
                : Promise.resolve([]),
        ]);

        const workedEmployeeIds = new Set<string>();
        for (const shift of shifts) {
            const emp = empById.get(shift.employeeId);
            if (!emp) continue;
            const shiftDate = shift.date.slice(0, 10);
            if (emp.dismissalDate && shiftDate >= emp.dismissalDate) continue;
            workedEmployeeIds.add(shift.employeeId);
        }
        for (const snap of manualSnapshots) {
            if (snap.rawHours > 0 || snap.basePay > 0 || snap.kpiTotal > 0 || snap.totalAccrued > 0) {
                workedEmployeeIds.add(snap.employeeId);
            }
        }

        const activeEmployees = employees.filter((emp) => workedEmployeeIds.has(emp.id));

        const zip = new JSZip();
        for (const emp of activeEmployees) {
            const workbook = await this.generateSalarySlipWorkbook(date, emp.id);
            const buffer = await workbook.xlsx.writeBuffer();
            const fileName = `${getEmployeeNameForMonth(emp.name, folderName, emp.nameHistory).replace(/\s+/g, '_')}_${folderName}.xlsx`;
            zip.file(fileName, buffer);
        }

        return await zip.generateAsync({ type: 'nodebuffer' });
    }
}
