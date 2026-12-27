import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

try {
    const result = await prisma.payrollSnapshot.deleteMany({
        where: { source: 'ACCOUNTANT_RECONCILED' },
    });
    console.log(`Deleted ${result.count} ACCOUNTANT_RECONCILED snapshot row(s).`);
} finally {
    await prisma.$disconnect();
}
