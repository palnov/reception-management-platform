import assert from 'node:assert/strict';
import { calculateSeniorityBonus } from '../lib/employee-roles.ts';

const today = new Date(2026, 11, 10);
const employee = { role: 'ADMIN', hireDate: '2023-10-20' };
const calculate = (periodEnd, source = employee) => calculateSeniorityBonus(source, 30000, periodEnd, today);

assert.equal(calculate(new Date(2026, 8, 30)).bonus, 2100, 'September payroll uses September seniority');
assert.equal(calculate(new Date(2026, 9, 15)).bonus, 2100, 'first-half report stops on the 15th');
assert.equal(calculate(new Date(2026, 9, 31)).bonus, 3000, 'full-month report includes the anniversary');
assert.equal(calculate(new Date(2026, 9, 31), { ...employee, dismissalDate: '2026-10-19' }).bonus, 2100);
assert.equal(calculate(new Date(2026, 11, 31), { ...employee, hireDate: '2023-12-20' }).bonus, 2100, 'current payroll stops at today');
assert.equal(calculate(new Date(2026, 9, 31), { ...employee, role: 'HOSPITALIZATION_MANAGER' }).bonus, 0);
assert.equal(calculate(new Date(2026, 1, 28), { ...employee, hireDate: '2025-03-01' }).bonus, 0);
assert.equal(calculate(new Date(2026, 2, 1), { ...employee, hireDate: '2025-03-01' }).bonus, 900, 'bonus starts on the calendar anniversary');
assert.equal(calculate(new Date(2026, 2, 1), { ...employee, hireDate: '2026-05-01' }).months, 0);
assert.equal(calculate(new Date(2026, 2, 1), { ...employee, hireDate: '' }).months, 0);
