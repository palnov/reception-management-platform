import { PrismaClient } from '@prisma/client';

const globalForPrisma = global as unknown as {
    prisma_v2?: PrismaClient;
    prismaSqliteConfigured?: boolean;
};

export const prisma =
    globalForPrisma.prisma_v2 ||
    new PrismaClient({
        log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
    });

if (!globalForPrisma.prismaSqliteConfigured) {
    globalForPrisma.prismaSqliteConfigured = true;
    void prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;').catch(() => {});
    void prisma.$queryRawUnsafe('PRAGMA busy_timeout = 5000;').catch(() => {});
}

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma_v2 = prisma;
