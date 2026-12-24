import { prisma } from './prisma';
import { startOfMonth, format, parseISO, isValid } from 'date-fns';

const MONTH_KEY_REGEX = /^\d{4}-\d{2}$/;

/**
 * Checks if a given month is closed for editing.
 * Fails closed (returns true) on malformed dates or DB errors.
 * @param dateStr Can be "YYYY-MM-DD" or "YYYY-MM"
 */
export async function isMonthClosed(dateStr: string): Promise<boolean> {
  if (typeof dateStr !== 'string' || !dateStr.trim()) {
    return true;
  }

  try {
    let monthKey: string;
    if (MONTH_KEY_REGEX.test(dateStr)) {
      monthKey = dateStr;
    } else {
      const date = parseISO(dateStr);
      if (!isValid(date)) {
        return true;
      }
      monthKey = format(startOfMonth(date), 'yyyy-MM');
    }

    const closedMonth = await prisma.closedMonth.findUnique({
      where: { month: monthKey }
    });

    return !!closedMonth?.isClosed;
  } catch (error) {
    console.error('isMonthClosed error:', error);
    return true;
  }
}
