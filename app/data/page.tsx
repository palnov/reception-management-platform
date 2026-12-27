'use client';

import { useState, useEffect, type ComponentPropsWithoutRef } from 'react';
import { format } from 'date-fns';
import { Download, Database, FileSpreadsheet, Upload, Loader2, AlertTriangle, ShieldCheck, HardDrive, FileArchive, Server, ChevronDown } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { InlineStatus } from '@/components/InlineStatus';
import { ConfirmPanel } from '@/components/ConfirmPanel';
import { getEmployeeDisplayName, isEmployeeDismissed } from '@/lib/employee-status';
import { ReportMonthPicker } from './ReportMonthPicker';
import { PayslipExportStudio } from './PayslipExportStudio';
import styles from './export-select.module.css';

type CurrentUser = {
    id: string;
    name: string;
    role: string;
};

function ExportSelect(props: ComponentPropsWithoutRef<'select'>) {
    return (
        <div className="relative">
            <select
                {...props}
                className={`${styles.select} w-full min-w-0 rounded-xl border-2 border-zinc-100 bg-white py-3 pr-11 pl-4 font-bold outline-none focus:border-blue-500`}
            />
            <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-4 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        </div>
    );
}

export default function DataPage() {
    const [user, setUser] = useState<CurrentUser | null>(null);
    const [loading, setLoading] = useState(true);
    const router = useRouter();
    const [activeTab, setActiveTab] = useState<'export' | 'backup'>('export');

    // Export State
    const [exportDate, setExportDate] = useState(() => {
        try {
            const stored = typeof window !== 'undefined' ? localStorage.getItem('shared_selected_month') : null;
            if (stored) {
                const parsed = new Date(stored);
                if (!isNaN(parsed.getTime())) return format(parsed, 'yyyy-MM');
            }
        } catch { }
        return format(new Date(), 'yyyy-MM');
    });
    const [reportType, setReportType] = useState('SALARY_SLIP'); // Default to Salary Slip
    const [isExportingGeneral, setIsExportingGeneral] = useState(false);
    const [isExportingBatch, setIsExportingBatch] = useState(false);
    const [employees, setEmployees] = useState<{ id: string, name: string, role: string, hireDate?: string, dismissalDate?: string }[]>([]);
    const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
    const [showDismissedEmployees, setShowDismissedEmployees] = useState(false);
    const [operationStatus, setOperationStatus] = useState<{ type: 'success' | 'error', message: string } | null>(null);

    // Backup State
    const [isBackingUp, setIsBackingUp] = useState(false);
    const [isRestoring, setIsRestoring] = useState(false);
    const [backupFile, setBackupFile] = useState<File | null>(null);
    const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
    const [restoreStatus, setRestoreStatus] = useState<{ type: 'success' | 'error', message: string } | null>(null);


    useEffect(() => {
        // Fetch User
        fetch('/api/auth/me')
            .then(res => {
                if (res.ok) return res.json();
                throw new Error('Not authenticated');
            })
            .then(userData => {
                if (userData.role !== 'MANAGER') {
                    router.push('/');
                    return;
                }
                setUser(userData);

                // Fetch employees for individual export
                fetch('/api/employees')
                    .then(res => {
                        if (!res.ok) throw new Error('Employees fetch failed');
                        return res.json();
                    })
                    .then(data => setEmployees(Array.isArray(data) ? data : []))
                    .catch(() => setOperationStatus({ type: 'error', message: 'Не удалось загрузить список сотрудников для экспорта.' }));

            })
            .catch(() => {
                router.push('/login');
            })
            .finally(() => setLoading(false));
    }, [router]);


    if (loading) return <div className="p-8 flex justify-center"><Loader2 className="animate-spin w-8 h-8 text-blue-600" /></div>;
    if (!user) return null;

    const isPersonalReport = reportType === 'SALARY_SLIP' || reportType === 'DETAILIZATION';
    const personalReportFilePrefix = reportType === 'DETAILIZATION' ? 'Детализация' : 'Расчетный_лист';
    const monthStart = `${exportDate}-01`;
    const monthEnd = `${exportDate}-31`;
    const periodEmployees = employees.filter(employee => {
        if (employee.role === 'MANAGER') return false;
        if (employee.hireDate && employee.hireDate > monthEnd) return false;
        if (employee.dismissalDate && employee.dismissalDate < monthStart) return false;
        return true;
    });
    const exportEmployees = isPersonalReport
        ? periodEmployees.filter(employee => showDismissedEmployees || !employee.dismissalDate || employee.dismissalDate > monthEnd)
        : employees.filter(employee =>
            employee.role !== 'MANAGER' && (showDismissedEmployees || !isEmployeeDismissed(employee))
        );
    const selectedEmployee = exportEmployees.find(employee => employee.id === selectedEmployeeId);

    const handleExport = async (mode: 'GENERAL' | 'INDIVIDUAL') => {
        setOperationStatus(null);
        if (mode === 'GENERAL') setIsExportingGeneral(true);
        else setIsExportingBatch(true);

        try {
            const date = exportDate + '-01'; // First day of month

            if (mode === 'GENERAL') {
                const res = await fetch('/api/reports/excel', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ date, type: reportType, mode: 'GENERAL' })
                });

                if (!res.ok) throw new Error('Export failed');

                const blob = await res.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `Report_${reportType}_${exportDate}.xlsx`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                window.URL.revokeObjectURL(url);
                setOperationStatus({ type: 'success', message: 'Отчет сформирован и скачан.' });
            } else {
                // ZIP export for employees active in the selected month
                const zipCandidateIds = (isPersonalReport ? periodEmployees : exportEmployees).map(e => e.id);
                const res = await fetch('/api/reports/batch-zip', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ date, type: reportType, employeeIds: zipCandidateIds })
                });

                if (!res.ok) {
                    const errData = await res.json().catch(() => null);
                    throw new Error(errData?.error || 'Batch export failed');
                }

                const blob = await res.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `Employees_${reportType}_${exportDate}.zip`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                window.URL.revokeObjectURL(url);
                setOperationStatus({ type: 'success', message: 'ZIP-архив с отчетами сформирован и скачан.' });
            }
        } catch (e) {
            console.error(e);
            const message = e instanceof Error && e.message && e.message !== 'Export failed' && e.message !== 'Batch export failed'
                ? e.message
                : 'Ошибка при экспорте. Проверьте данные за выбранный месяц.';
            setOperationStatus({ type: 'error', message });
        } finally {
            setIsExportingGeneral(false);
            setIsExportingBatch(false);
        }
    };

    const handlePersonalExport = async () => {
        setOperationStatus(null);
        if (!selectedEmployee) {
            setOperationStatus({ type: 'error', message: 'Выберите сотрудника для индивидуального отчета.' });
            return;
        }

        setIsExportingGeneral(true);
        try {
            const date = exportDate + '-01';
            const res = await fetch('/api/reports/excel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ date, type: reportType, employeeId: selectedEmployee.id })
            });
            if (!res.ok) throw new Error();
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            const empName = selectedEmployee.name;
            a.download = `${personalReportFilePrefix}_${empName.replace(/\s+/g, '_')}_${exportDate}.xlsx`;
            a.click();
            window.URL.revokeObjectURL(url);
            setOperationStatus({ type: 'success', message: 'Индивидуальный отчет сформирован и скачан.' });
        } catch {
            setOperationStatus({ type: 'error', message: 'Ошибка при загрузке индивидуального отчета.' });
        } finally {
            setIsExportingGeneral(false);
        }
    };

    const handleBackupDownload = async () => {
        setOperationStatus(null);
        setIsBackingUp(true);
        try {
            const res = await fetch('/api/backup');
            if (!res.ok) throw new Error('Backup failed');

            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Backup_${format(new Date(), 'yyyy-MM-dd_HH-mm')}.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
            setOperationStatus({ type: 'success', message: 'Резервная копия создана и скачана.' });
        } catch {
            setOperationStatus({ type: 'error', message: 'Ошибка создания бэкапа. Попробуйте еще раз.' });
        } finally {
            setIsBackingUp(false);
        }
    };

    const handleRestore = async () => {
        if (!backupFile) return;

        setIsRestoring(true);
        setRestoreStatus(null);
        setOperationStatus(null);

        try {
            const text = await backupFile.text();
            const json = JSON.parse(text);

            const res = await fetch('/api/backup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(json)
            });

            if (!res.ok) throw new Error('Restore failed');

            setRestoreStatus({ type: 'success', message: 'База данных успешно восстановлена!' });
            setBackupFile(null);
            setShowRestoreConfirm(false);
        } catch {
            setRestoreStatus({ type: 'error', message: 'Ошибка восстановления базы. Проверьте файл.' });
        } finally {
            setIsRestoring(false);
        }
    };


    return (
        <div className="mx-auto max-w-[1200px] px-4 pb-10 sm:px-0">
            <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-950">Управление данными</h1>
                    <p className="mt-2 max-w-2xl text-sm text-zinc-500">Экспорт отчетов, резервные копии и восстановление базы.</p>
                </div>
                <div className="inline-flex w-fit items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-black uppercase tracking-wider text-amber-800">
                    <ShieldCheck className="h-4 w-4" />
                    Только руководитель
                </div>
            </div>

            {operationStatus && (
                <InlineStatus type={operationStatus.type} message={operationStatus.message} className="mb-5 px-4 py-3" />
            )}

            <div className="space-y-5">
                <div className="flex flex-wrap gap-2 rounded-[1.75rem] border border-zinc-200 bg-white p-2 text-zinc-900 shadow-sm">
                    <button
                        type="button"
                        aria-pressed={activeTab === 'export'}
                        onClick={() => setActiveTab('export')}
                        className={'flex items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm font-semibold transition-colors ' + (activeTab === 'export' ? 'bg-zinc-950 text-white shadow-lg shadow-zinc-950/10' : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950')}
                    >
                        <FileSpreadsheet className="h-5 w-5 shrink-0" />
                        Экспорт отчетов
                    </button>
                    <button
                        type="button"
                        aria-pressed={activeTab === 'backup'}
                        onClick={() => setActiveTab('backup')}
                        className={'flex items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm font-semibold transition-colors ' + (activeTab === 'backup' ? 'bg-red-50 text-red-900 ring-1 ring-red-100' : 'text-zinc-500 hover:bg-red-50 hover:text-red-800')}
                    >
                        <HardDrive className="h-5 w-5 shrink-0" />
                        Архив и восстановление
                    </button>
                </div>

                <section className="rounded-[1.75rem] border border-zinc-200/80 bg-white/95 p-5 shadow-[0_24px_70px_-45px_rgba(15,23,42,0.55)] sm:p-7">
                {activeTab === 'export' ? (
                    <div>
                    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19.5rem] xl:gap-11">
                        <div className="min-w-0">
                            <h2 className="text-xl font-black text-zinc-950 sm:text-2xl">Сформировать отчет</h2>

                            <div className="mt-5 grid items-center gap-x-5 gap-y-3 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2.1fr)]">
                                <label htmlFor="report-month" className="text-sm font-bold text-zinc-600">Отчетный месяц</label>
                                <ReportMonthPicker id="report-month" value={exportDate} onChange={setExportDate} />

                                <label htmlFor="report-type-select" className="text-sm font-bold text-zinc-600">Тип отчета</label>
                                <ExportSelect id="report-type-select" value={reportType} onChange={(e) => setReportType(e.target.value)}>
                                    <option value="SALARY_SLIP">Расчетный лист</option>
                                    <option value="DETAILIZATION">Детализация</option>
                                    <option value="ACCOUNTANT">Для бухгалтера</option>
                                    <option value="ACCOUNTANT_15">Для бухгалтера (1-15 число)</option>
                                    <option value="FULL">Полный отчет</option>
                                    <option value="SCHEDULE">Только График</option>
                                    <option value="SALES">Только Продажи</option>
                                    <option value="REGISTRATION">Только Оформления</option>
                                    <option value="KPI">KPI и Зарплата</option>
                                </ExportSelect>

                                {isPersonalReport && (
                                    <>
                                        <label htmlFor="employee-select" className="text-sm font-bold text-zinc-600">Сотрудник</label>
                                        <ExportSelect
                                            id="employee-select"
                                            value={selectedEmployee?.id || ''}
                                            onChange={(e) => {
                                                setSelectedEmployeeId(e.target.value);
                                                setOperationStatus(null);
                                            }}
                                        >
                                            <option value="">-- Выбрать --</option>
                                            {exportEmployees.map(employee => (
                                                <option key={employee.id} value={employee.id} className={isEmployeeDismissed(employee) ? 'text-zinc-500' : undefined}>
                                                    {getEmployeeDisplayName(employee)}
                                                </option>
                                            ))}
                                        </ExportSelect>
                                        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-zinc-600 sm:col-start-2">
                                            <input
                                                type="checkbox"
                                                checked={showDismissedEmployees}
                                                onChange={event => {
                                                    const show = event.target.checked;
                                                    setShowDismissedEmployees(show);
                                                    if (!show && selectedEmployee && isEmployeeDismissed(selectedEmployee)) {
                                                        setSelectedEmployeeId('');
                                                    }
                                                    setOperationStatus(null);
                                                }}
                                                className="h-4 w-4 accent-blue-600"
                                            />
                                            Показывать уволенных
                                        </label>
                                    </>
                                )}
                            </div>
                        </div>

                        <div className="rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-50 to-white p-5">
                            <div className="mb-4 flex items-center gap-3">
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-white">
                                    <Download className="h-5 w-5" />
                                </div>
                                <h3 className="text-lg font-bold text-zinc-900">Выгрузка</h3>
                            </div>
                            <button
                                type="button"
                                onClick={isPersonalReport ? handlePersonalExport : () => handleExport('GENERAL')}
                                disabled={isExportingGeneral || isExportingBatch}
                                className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
                            >
                                {isExportingGeneral ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileSpreadsheet className="h-5 w-5" />}
                                Скачать Excel
                            </button>
                            <div className="mt-3.5 border-t border-blue-100 pt-3.5">
                                <button
                                    type="button"
                                    onClick={() => handleExport('INDIVIDUAL')}
                                    disabled={isExportingGeneral || isExportingBatch}
                                    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white font-bold text-zinc-900 transition-colors hover:border-blue-200 hover:bg-blue-50 disabled:opacity-60"
                                >
                                    {isExportingBatch ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileArchive className="h-5 w-5" />}
                                    Скачать ZIP
                                </button>
                                <p className="mt-2 text-center text-xs text-zinc-500">По всем сотрудникам</p>
                            </div>
                        </div>
                    </div>
                    {reportType === 'SALARY_SLIP' && (
                        <PayslipExportStudio
                            month={exportDate}
                            includeDismissed={showDismissedEmployees}
                            onStatus={setOperationStatus}
                        />
                    )}
                    </div>
                ) : (
                    <div className="space-y-8">
                        <div>
                            <h2 className="text-2xl font-black text-zinc-950">Архив базы и восстановление</h2>
                            <p className="mt-2 max-w-xl text-sm text-zinc-500">Создание резервной копии безопасно. Восстановление заменяет текущую базу и вынесено в отдельную опасную зону.</p>
                        </div>
                        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex gap-3 text-amber-800 text-sm">
                            <AlertTriangle className="w-5 h-5 flex-shrink-0" />
                            <div>
                                <b>Внимание:</b> Восстановление базы данных полностью очистит текущие данные и заменит их данными из файла бэкапа.
                                Рекомендуется создать актуальный бэкап перед восстановлением.
                            </div>
                        </div>

                        <div className="rounded-3xl border border-zinc-200 bg-zinc-50/60 p-5">
                            <h3 className="text-xl font-bold mb-4 flex items-center gap-2"><Server className="h-5 w-5 text-zinc-500" /> Создание резервной копии</h3>
                            <button
                                onClick={handleBackupDownload}
                                disabled={isBackingUp || isRestoring}
                                className="flex items-center gap-3 px-6 py-4 bg-zinc-900 text-white rounded-xl font-bold hover:bg-zinc-800 transition-colors shadow-lg shadow-zinc-200 disabled:cursor-not-allowed disabled:bg-zinc-500"
                            >
                                {isBackingUp ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5" />}
                                Скачать полную базу данных (JSON)
                            </button>
                        </div>

                        <div className="rounded-3xl border border-red-200 bg-red-50/60 p-5">
                            <h3 className="text-xl font-bold mb-4 text-red-950">Восстановление из файла</h3>
                            <div className="space-y-4">
                                <div className="border-2 border-dashed border-red-200 bg-white/70 rounded-2xl p-6 sm:p-8 text-center hover:bg-white transition-colors relative">
                                    <input
                                        type="file"
                                        accept=".json"
                                        onChange={(e) => {
                                            setBackupFile(e.target.files?.[0] || null);
                                            setShowRestoreConfirm(false);
                                            setRestoreStatus(null);
                                        }}
                                        className="absolute inset-0 opacity-0 cursor-pointer"
                                    />
                                    <div className="flex flex-col items-center gap-2 pointer-events-none">
                                        <Upload className={`w-6 h-6 sm:w-8 sm:h-8 ${backupFile ? 'text-blue-500' : 'text-zinc-400'}`} />
                                        {backupFile ? (
                                            <span className="font-bold text-blue-600 text-sm">{backupFile.name}</span>
                                        ) : (
                                            <span className="text-zinc-500 font-medium text-sm">Нажмите или перетащите файл бэкапа сюда</span>
                                        )}
                                    </div>
                                </div>

                                {backupFile && (
                                    <button
                                        onClick={() => setShowRestoreConfirm(true)}
                                        disabled={isRestoring}
                                        className="w-full py-3 bg-red-600 text-white rounded-xl font-bold hover:bg-red-700 transition-colors shadow-lg shadow-red-100 flex items-center justify-center gap-2"
                                    >
                                        <Database className="w-5 h-5" />
                                        Восстановить базу данных
                                    </button>
                                )}

                                {showRestoreConfirm && backupFile && (
                                    <ConfirmPanel
                                        title="Подтвердите восстановление базы"
                                        description={<>Текущая база будет полностью заменена данными из файла “{backupFile.name}”.</>}
                                        confirmLabel={isRestoring ? 'Восстановление...' : 'Да, восстановить'}
                                        onConfirm={handleRestore}
                                        onCancel={() => setShowRestoreConfirm(false)}
                                        isBusy={isRestoring}
                                    />
                                )}

                                {restoreStatus && (
                                    <InlineStatus type={restoreStatus.type} message={restoreStatus.message} className="p-4" />
                                )}
                            </div>
                        </div>

                    </div>
                )}
                </section>
            </div>
        </div>
    );
}
