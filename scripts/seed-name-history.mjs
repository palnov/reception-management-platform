import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

try {
    const employee = await prisma.employee.findFirst({
        where: { name: 'Аникеева Екатерина' },
        include: { nameHistory: true },
    });

    if (!employee) {
        console.log('Employee "Аникеева Екатерина" not found, skipping seed.');
    } else if (employee.nameHistory.length > 0) {
        console.log(`Employee "${employee.name}" already has ${employee.nameHistory.length} nameHistory record(s), skipping.`);
    } else {
        const startDate = employee.hireDate || '2024-09-02';
        await prisma.$transaction([
            prisma.employeeNameHistory.create({
                data: {
                    employeeId: employee.id,
                    name: 'Воробьёва Екатерина',
                    startDate,
                    endDate: '2026-06-30',
                },
            }),
            prisma.employeeNameHistory.create({
                data: {
                    employeeId: employee.id,
                    name: 'Аникеева Екатерина',
                    startDate: '2026-07-01',
                    endDate: null,
                },
            }),
        ]);
        console.log(`Seeded nameHistory for "${employee.name}" (${startDate}..2026-06-30 Воробьёва Екатерина -> 2026-07-01+ Аникеева Екатерина).`);
    }
} finally {
    await prisma.$disconnect();
}
