'use client';

import { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ru } from 'date-fns/locale';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import styles from './report-month-picker.module.css';

const MONTHS = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(2024, index, 1);
    return {
        number: String(index + 1).padStart(2, '0'),
        short: format(date, 'LLL', { locale: ru }),
        full: format(date, 'LLLL', { locale: ru }),
    };
});

export function ReportMonthPicker({ id, value, onChange }: { id: string; value: string; onChange: (month: string) => void }) {
    const selectedYear = Number(value.slice(0, 4));
    const [year, setYear] = useState(selectedYear);
    const popoverId = id + '-calendar';
    const valueId = id + '-value';
    const yearButtonClass = 'flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-blue-50 hover:text-blue-600 disabled:opacity-40';

    return (
        <div className="min-w-0">
            <button
                id={id}
                type="button"
                popoverTarget={popoverId}
                aria-haspopup="dialog"
                aria-describedby={valueId}
                onClick={() => setYear(selectedYear)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border-2 border-zinc-100 bg-zinc-50/60 px-4 py-3 text-left font-bold hover:border-blue-200 focus-visible:border-blue-500"
            >
                <span id={valueId} className="capitalize">{format(parseISO(value + '-01'), 'LLLL yyyy', { locale: ru })}</span>
                <CalendarDays aria-hidden="true" className="h-4 w-4 shrink-0 text-zinc-500" />
            </button>

            <div
                id={popoverId}
                popover="auto"
                role="dialog"
                aria-label="Выбор отчетного месяца"
                onToggle={event => {
                    if (event.newState === 'open') {
                        const selected = event.currentTarget.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
                        const firstMonth = event.currentTarget.querySelector<HTMLButtonElement>('[data-month]');
                        (selected ?? firstMonth)?.focus({ preventScroll: true });
                    }
                }}
                className={`${styles.calendar} rounded-2xl border border-zinc-200 bg-white p-3 text-zinc-900 shadow-lg`}
            >
                <div className="mb-3 flex items-center justify-between gap-2">
                    <button
                        type="button"
                        aria-label="Предыдущий год"
                        disabled={year <= 1}
                        onClick={() => setYear(current => current - 1)}
                        className={yearButtonClass}
                    >
                        <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                    </button>
                    <span aria-live="polite" className="text-sm font-bold">{year}</span>
                    <button
                        type="button"
                        aria-label="Следующий год"
                        disabled={year >= 9999}
                        onClick={() => setYear(current => current + 1)}
                        className={yearButtonClass}
                    >
                        <ChevronRight aria-hidden="true" className="h-4 w-4" />
                    </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                    {MONTHS.map(month => {
                        const monthValue = String(year).padStart(4, '0') + '-' + month.number;
                        const isSelected = monthValue === value;
                        return (
                            <button
                                key={month.number}
                                type="button"
                                data-month
                                aria-label={month.full + ' ' + year}
                                aria-pressed={isSelected}
                                popoverTarget={popoverId}
                                popoverTargetAction="hide"
                                onClick={() => onChange(monthValue)}
                                className={`min-h-10 rounded-lg px-2 py-2 text-sm font-semibold capitalize ${isSelected ? 'bg-blue-600 text-white' : 'text-zinc-700 hover:bg-blue-50 hover:text-blue-700'}`}
                            >
                                {month.short}
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
