import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const DDL = [
    `CREATE TABLE IF NOT EXISTS "PayrollSnapshot" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "month" TEXT NOT NULL,
        "employeeId" TEXT NOT NULL,
        "employeeName" TEXT NOT NULL,
        "employeeRole" TEXT NOT NULL,
        "employeePosition" TEXT NOT NULL,
        "employeeBranch" TEXT NOT NULL DEFAULT '',
        "baseSalary" REAL NOT NULL DEFAULT 0,
        "monthNorm" REAL NOT NULL DEFAULT 176,
        "daysWorked" INTEGER NOT NULL DEFAULT 0,
        "rawHours" REAL NOT NULL DEFAULT 0,
        "basePay" REAL NOT NULL DEFAULT 0,
        "kpiTotal" REAL NOT NULL DEFAULT 0,
        "totalAccrued" REAL NOT NULL DEFAULT 0,
        "itemsJson" TEXT NOT NULL,
        "source" TEXT NOT NULL DEFAULT 'AUTO',
        "createdAt" TEXT NOT NULL DEFAULT '',
        "updatedAt" TEXT NOT NULL DEFAULT '',
        "updatedBy" TEXT,
        CONSTRAINT "PayrollSnapshot_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "PayrollSnapshot_month_employeeId_key" ON "PayrollSnapshot"("month", "employeeId")`,
    `CREATE INDEX IF NOT EXISTS "PayrollSnapshot_month_idx" ON "PayrollSnapshot"("month")`,
    `CREATE TABLE IF NOT EXISTS "ExportTemplate" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "name" TEXT NOT NULL,
        "reportType" TEXT NOT NULL DEFAULT 'SALARY_SLIP',
        "configJson" TEXT NOT NULL,
        "isDefault" BOOLEAN NOT NULL DEFAULT false,
        "createdAt" TEXT NOT NULL DEFAULT '',
        "updatedAt" TEXT NOT NULL DEFAULT '',
        "updatedBy" TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS "ExportTemplate_reportType_idx" ON "ExportTemplate"("reportType")`,
    `CREATE TABLE IF NOT EXISTS "EmployeeNameHistory" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "employeeId" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "startDate" TEXT NOT NULL,
        "endDate" TEXT,
        CONSTRAINT "EmployeeNameHistory_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`,
    `CREATE INDEX IF NOT EXISTS "EmployeeNameHistory_employeeId_startDate_idx" ON "EmployeeNameHistory"("employeeId", "startDate")`,
];

try {
    for (const stmt of DDL) {
        await prisma.$executeRawUnsafe(stmt);
    }
    console.log('PayrollSnapshot and ExportTemplate tables ensured.');
} finally {
    await prisma.$disconnect();
}
