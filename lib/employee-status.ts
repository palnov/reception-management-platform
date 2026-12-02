import { format } from 'date-fns';

export function isEmployeeDismissed(employee: { dismissalDate?: string | null }, date = format(new Date(), 'yyyy-MM-dd')) {
    return !!employee.dismissalDate && employee.dismissalDate <= date;
}

export function getEmployeeDisplayName(employee: { name: string; dismissalDate?: string | null }) {
    return isEmployeeDismissed(employee) ? `${employee.name} · уволен(а)` : employee.name;
}
