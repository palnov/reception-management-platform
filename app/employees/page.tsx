
'use client';

import { useState, useEffect, FormEvent } from 'react';
import { CalendarX, History, KeyRound, Loader2, Plus, RefreshCw, User, MapPin, BadgeCheck, Trash2, Crown, AlertTriangle, Info } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { InlineStatus } from '@/components/InlineStatus';
import { Tooltip } from '@/components/Tooltip';
import {
    EMPLOYEE_ROLES,
    canCustomizeMaxCoefficient,
    getEmployeeFormerNameNote,
    getEmployeeRoleLabel,
    isSeniorityBonusEligible,
    type EmployeeNameHistoryEntry,
} from '@/lib/employee-roles';
import { useShowFormerNames } from '@/lib/useShowFormerNames';

interface Employee {
    id: string;
    name: string;
    role: string;
    baseSalary: number;
    hourlyRate: number;
    maxCoefficient?: number;
    branch?: string;
    hireDate?: string;
    dismissalDate?: string;
    seniorId?: string | null;
    nameHistory?: EmployeeNameHistoryEntry[];
}

export default function EmployeesPage() {
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [editId, setEditId] = useState<string | null>(null);
    const [originalRole, setOriginalRole] = useState<string | null>(null);
    const [originalSalary, setOriginalSalary] = useState<number | null>(null);
    const [formError, setFormError] = useState<string | null>(null);
    const [listError, setListError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [showPasswordEditor, setShowPasswordEditor] = useState(false);
    const [showDismissalEditor, setShowDismissalEditor] = useState(false);
    const [showNameChangeEditor, setShowNameChangeEditor] = useState(false);
    const [nameChangeNewName, setNameChangeNewName] = useState('');
    const [nameChangeDate, setNameChangeDate] = useState(() => `${new Date().toISOString().slice(0, 7)}-01`);
    const [isChangingName, setIsChangingName] = useState(false);
    const [nameChangeSuccess, setNameChangeSuccess] = useState<string | null>(null);
    const [showFormerNames, setShowFormerNames] = useShowFormerNames();
    const [deleteConfirmationText, setDeleteConfirmationText] = useState('');
    const [pendingDelete, setPendingDelete] = useState<Employee | null>(null);

    const initialForm = {
        name: '',
        role: EMPLOYEE_ROLES.ADMIN as string,
        password: '',
        baseSalary: '',
        maxCoefficient: '1.5',
        branch: 'Дзержинского 26',
        hireDate: '',
        dismissalDate: '',
        subordinateIds: [] as string[],
        effectiveDate: new Date().toISOString().split('T')[0]
    };

    const [formData, setFormData] = useState(initialForm);
    const router = useRouter();
    const canReceiveSeniorityBonus = isSeniorityBonusEligible(formData.role);

    useEffect(() => {
        fetchEmployees();
    }, []);

    async function fetchEmployees() {
        setListError(null);
        try {
            const res = await fetch('/api/employees');
            if (res.status === 401 || res.status === 403) {
                window.location.href = '/login';
                return;
            }
            if (!res.ok) throw new Error('Employees fetch failed');
            const data = await res.json();
            setEmployees(Array.isArray(data) ? data : []);
        } catch (error) {
            console.error('Failed to fetch', error);
            setListError('Не удалось загрузить сотрудников. Проверьте сервер и попробуйте еще раз.');
        } finally {
            setIsLoading(false);
        }
    }

    function handleEdit(emp: Employee) {
        setEditId(emp.id);
        const subIds = employees.filter(e => e.seniorId === emp.id).map(e => e.id);
        setFormData({
            name: emp.name,
            role: emp.role,
            password: '',
            baseSalary: emp.baseSalary.toString(),
            maxCoefficient: (emp.maxCoefficient ?? 1.5).toString(),
            branch: emp.branch || 'Дзержинского 26',
            hireDate: emp.hireDate || '',
            dismissalDate: emp.dismissalDate || '',
            subordinateIds: subIds,
            effectiveDate: new Date().toISOString().split('T')[0]
        });
        setOriginalRole(emp.role);
        setOriginalSalary(emp.baseSalary);
        setFormError(null);
        setPendingDelete(null);
        setDeleteConfirmationText('');
        setShowPasswordEditor(false);
        setShowDismissalEditor(false);
        setShowNameChangeEditor(false);
        setNameChangeNewName(emp.name);
        setNameChangeDate(`${new Date().toISOString().slice(0, 7)}-01`);
        setNameChangeSuccess(null);
        setShowForm(true);
    }

    function handleAddNew(e: React.MouseEvent) {
        e.stopPropagation();
        setEditId(null);
        setFormData(initialForm);
        setFormError(null);
        setPendingDelete(null);
        setDeleteConfirmationText('');
        setShowPasswordEditor(true);
        setShowDismissalEditor(true);
        setShowNameChangeEditor(false);
        setNameChangeSuccess(null);
        setShowForm(true);
    }

    async function handleNameChangeSubmit() {
        if (!editId) return;
        const trimmedName = nameChangeNewName.trim();
        if (!trimmedName) {
            setFormError('Укажите новое ФИО');
            return;
        }
        if (!nameChangeDate) {
            setFormError('Укажите дату, с которой действует новое ФИО');
            return;
        }

        setFormError(null);
        setNameChangeSuccess(null);
        setIsChangingName(true);

        try {
            const res = await fetch('/api/employees/name-change', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    employeeId: editId,
                    newName: trimmedName,
                    effectiveDate: nameChangeDate,
                }),
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
                setFormError(data?.error || 'Не удалось сохранить смену фамилии.');
                return;
            }

            setEmployees((prev) => prev.map((emp) => (emp.id === editId ? data : emp)));
            setFormData((prev) => ({ ...prev, name: data.name }));
            setNameChangeNewName(data.name);
            setNameChangeSuccess(`ФИО обновлено на «${data.name}» с ${new Date(`${nameChangeDate}T00:00:00`).toLocaleDateString('ru-RU')}.`);
            router.refresh();
        } catch (error) {
            console.error('Failed to change employee name', error);
            setFormError('Не удалось связаться с сервером. Смена фамилии не сохранена.');
        } finally {
            setIsChangingName(false);
        }
    }

    async function handleDeleteNameHistoryEntry(entryId: string) {
        if (!editId) return;
        setFormError(null);
        setNameChangeSuccess(null);
        setIsChangingName(true);

        try {
            const res = await fetch(`/api/employees/name-change?id=${encodeURIComponent(entryId)}`, {
                method: 'DELETE',
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
                setFormError(data?.error || 'Не удалось удалить запись истории ФИО.');
                return;
            }

            await fetchEmployees();
            setNameChangeSuccess('Запись истории ФИО удалена.');
            router.refresh();
        } catch (error) {
            console.error('Failed to delete name history entry', error);
            setFormError('Не удалось связаться с сервером. Запись не удалена.');
        } finally {
            setIsChangingName(false);
        }
    }

    async function handleDeleteEmployee() {
        if (!pendingDelete) return;

        setFormError(null);
        setIsDeleting(true);

        try {
            const res = await fetch(`/api/employees?id=${pendingDelete.id}`, { method: 'DELETE' });
            if (!res.ok) {
                const data = await res.json().catch(() => null);
                setFormError(data?.error || 'Не удалось удалить сотрудника. Попробуйте еще раз.');
                return;
            }

            setShowForm(false);
            setEditId(null);
            setPendingDelete(null);
            setDeleteConfirmationText('');
            fetchEmployees();
            router.refresh();
        } catch (error) {
            console.error('Failed to delete employee', error);
            setFormError('Не удалось связаться с сервером. Сотрудник не удален.');
        } finally {
            setIsDeleting(false);
        }
    }

    async function handleSubmit(e: FormEvent) {
        e.preventDefault();
        setFormError(null);
        setIsSaving(true);

        const payload = {
            ...formData,
            hourlyRate: '0'
        };

        try {
            const res = await fetch('/api/employees', {
                method: editId ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(editId ? { id: editId, ...payload } : payload),
            });

            if (!res.ok) {
                const data = await res.json().catch(() => null);
                setFormError(data?.error || 'Не удалось сохранить сотрудника. Попробуйте еще раз.');
                return;
            }

            setShowForm(false);
            setEditId(null);
            setFormData(initialForm);
            setShowPasswordEditor(false);
            setShowDismissalEditor(false);
            setDeleteConfirmationText('');
            fetchEmployees();
            router.refresh();
        } catch (error) {
            console.error('Failed to save employee', error);
            setFormError('Не удалось связаться с сервером. Проверьте подключение и попробуйте еще раз.');
        } finally {
            setIsSaving(false);
        }
    }

    return (
        <div>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-8">
                <div className="w-full">
                    <h1 className="text-2xl sm:text-3xl font-bold text-zinc-900">Сотрудники</h1>
                    <p className="text-sm sm:text-base text-zinc-500 mt-1">Управление персоналом и филиалами.</p>
                </div>
                <div className="flex w-full sm:w-auto flex-col sm:flex-row sm:items-center gap-3 shrink-0">
                    <label className="flex items-center gap-2 text-sm text-zinc-600 cursor-pointer select-none whitespace-nowrap rounded-lg border border-zinc-200 bg-white px-3 py-2 hover:bg-zinc-50">
                        <input
                            type="checkbox"
                            checked={showFormerNames}
                            onChange={(e) => setShowFormerNames(e.target.checked)}
                            className="h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
                        />
                        Показывать прежнюю фамилию
                    </label>
                    <button
                        onClick={handleAddNew}
                        className="flex w-full sm:w-auto items-center justify-center gap-2 bg-blue-600 text-white px-5 py-2.5 rounded-lg hover:bg-blue-700 transition-colors shadow-sm font-medium whitespace-nowrap"
                    >
                        <Plus className="w-4 h-4" /> Добавить сотрудника
                    </button>
                </div>
            </div>

            {listError && (
                <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <InlineStatus type="error" message={listError} className="flex-1 p-4" />
                    <button
                        type="button"
                        onClick={fetchEmployees}
                        className="inline-flex items-center justify-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 font-medium text-red-700 hover:bg-red-50"
                    >
                        <RefreshCw className="h-4 w-4" />
                        Повторить
                    </button>
                </div>
            )}

            {showForm && (
                <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in overflow-y-auto">
                    <form onSubmit={handleSubmit} className="bg-white p-6 rounded-xl shadow-2xl border border-zinc-200 w-full max-w-lg my-8 animate-in zoom-in-95">
                        <h2 className="text-xl font-bold mb-4">{editId ? 'Редактировать сотрудника' : 'Новый сотрудник'}</h2>
                        {formError && (
                            <InlineStatus type="error" message={formError} className="mb-4 px-3 py-2" />
                        )}
                        <div className="space-y-4">
                            <div>
                                <div className="flex items-center justify-between gap-2 mb-1">
                                    <label className="block text-sm font-medium text-zinc-700">ФИО</label>
                                    {editId && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setShowNameChangeEditor((prev) => !prev);
                                                setNameChangeNewName(formData.name);
                                                setNameChangeSuccess(null);
                                            }}
                                            className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                                        >
                                            <History className="w-3.5 h-3.5" />
                                            Смена фамилии
                                        </button>
                                    )}
                                </div>
                                <input
                                    value={formData.name}
                                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                                    placeholder="Иванов Иван"
                                    required
                                />
                                {editId && showNameChangeEditor && (() => {
                                    const currentEmp = employees.find((emp) => emp.id === editId);
                                    const history = currentEmp?.nameHistory ?? [];
                                    return (
                                        <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50/70 p-3 space-y-3">
                                            <p className="text-xs text-blue-800 leading-relaxed">
                                                Используйте для смены фамилии (например, после замужества). До указанной даты в расчётах и расчётках сохранится прежняя фамилия. В Excel-расчётках пометки в скобках не добавляются.
                                            </p>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div>
                                                    <label className="block text-xs font-semibold text-blue-900 mb-1">Новое ФИО</label>
                                                    <input
                                                        type="text"
                                                        value={nameChangeNewName}
                                                        onChange={(e) => setNameChangeNewName(e.target.value)}
                                                        className="w-full px-2.5 py-1.5 text-sm border border-blue-300 bg-white rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                                                        placeholder="Новая фамилия и имя"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-semibold text-blue-900 mb-1">С какой даты действует</label>
                                                    <input
                                                        type="date"
                                                        value={nameChangeDate}
                                                        onChange={(e) => setNameChangeDate(e.target.value)}
                                                        className="w-full px-2.5 py-1.5 text-sm border border-blue-300 bg-white rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                                                    />
                                                </div>
                                            </div>
                                            <div className="flex items-center justify-end gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setShowNameChangeEditor(false);
                                                        setNameChangeSuccess(null);
                                                    }}
                                                    disabled={isChangingName}
                                                    className="px-3 py-1.5 text-xs font-medium text-zinc-600 bg-white border border-zinc-200 rounded-lg hover:bg-zinc-50 disabled:opacity-60"
                                                >
                                                    Скрыть
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={handleNameChangeSubmit}
                                                    disabled={isChangingName || !nameChangeNewName.trim() || !nameChangeDate}
                                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:bg-blue-300 disabled:cursor-not-allowed"
                                                >
                                                    {isChangingName && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                                    Применить смену фамилии
                                                </button>
                                            </div>
                                            {nameChangeSuccess && (
                                                <InlineStatus type="success" message={nameChangeSuccess} className="px-2.5 py-1.5 text-xs" />
                                            )}
                                            {history.length > 0 && (
                                                <div className="pt-2 border-t border-blue-200/80">
                                                    <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-900 mb-1.5">История ФИО</div>
                                                    <ul className="space-y-1">
                                                        {history.map((entry, idx) => (
                                                            <li
                                                                key={entry.id ?? `${entry.name}-${entry.startDate}-${idx}`}
                                                                className="flex items-center justify-between gap-2 rounded bg-white/90 px-2.5 py-1.5 text-xs text-zinc-700 border border-blue-100"
                                                            >
                                                                <span className="truncate">
                                                                    <span className="font-medium text-zinc-900">{entry.name}</span>
                                                                    <span className="text-zinc-500 ml-1.5">
                                                                        ({entry.startDate} — {entry.endDate ?? 'н.в.'})
                                                                    </span>
                                                                </span>
                                                                {entry.id && history.length > 1 && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleDeleteNameHistoryEntry(entry.id!)}
                                                                        disabled={isChangingName}
                                                                        className="text-zinc-400 hover:text-red-600 transition-colors p-0.5 disabled:opacity-50"
                                                                        title="Удалить запись истории"
                                                                        aria-label="Удалить запись истории"
                                                                    >
                                                                        <Trash2 className="w-3.5 h-3.5" />
                                                                    </button>
                                                                )}
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className={formData.role === EMPLOYEE_ROLES.MANAGER ? 'col-span-2' : ''}>
                                    <label className="block text-sm font-medium text-zinc-700 mb-1">Должность</label>
                                    <select
                                        value={formData.role}
                                        onChange={e => setFormData({ ...formData, role: e.target.value })}
                                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                                    >
                                        <option value={EMPLOYEE_ROLES.ADMIN}>Администратор</option>
                                        <option value={EMPLOYEE_ROLES.SENIOR}>Старший администратор</option>
                                        <option value={EMPLOYEE_ROLES.HOSPITALIZATION_MANAGER}>Менеджер по госпитализации</option>
                                        <option value={EMPLOYEE_ROLES.MANAGER}>Руководитель</option>
                                    </select>
                                </div>
                                {formData.role !== EMPLOYEE_ROLES.MANAGER && (
                                    <div>
                                        <label className="block text-sm font-medium text-zinc-700 mb-1">Филиал</label>
                                        <select
                                            value={formData.branch}
                                            onChange={e => setFormData({ ...formData, branch: e.target.value })}
                                            className="w-full px-3 py-2 border border-zinc-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white"
                                        >
                                            <option value="Дзержинского 26">Дзержинского 26</option>
                                            <option value="Дзержинского 45">Дзержинского 45</option>
                                            <option value="Юбилейный (Менякина 1)">Юбилейный (Менякина 1)</option>
                                        </select>
                                    </div>
                                )}
                            </div>

                            {canCustomizeMaxCoefficient(formData.role) && (
                                <div className="grid grid-cols-1 gap-4 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                                    <div>
                                        <label className="block text-sm font-medium text-zinc-700 mb-1">Максимальный коэффициент</label>
                                        <input
                                            type="number"
                                            min="1"
                                            max="2"
                                            step="0.1"
                                            value={formData.maxCoefficient}
                                            onChange={e => setFormData({ ...formData, maxCoefficient: e.target.value })}
                                            className="show-spinners w-full px-3 py-2 border border-zinc-300 bg-white rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                                        />
                                    </div>
                                    <label className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2">
                                        <span className="flex items-center gap-2 text-sm font-medium text-zinc-700">
                                            <input
                                                type="checkbox"
                                                checked={canReceiveSeniorityBonus}
                                                disabled={!canReceiveSeniorityBonus}
                                                readOnly
                                                className="h-4 w-4 rounded border-zinc-300 text-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
                                            />
                                            Надбавка за выслугу
                                        </span>
                                        <Tooltip content="Бонус за выслугу лет. Для менеджера по госпитализации надбавка за выслугу не предусмотрена.">
                                            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-50 hover:text-zinc-600">
                                                <Info className="h-4 w-4" />
                                            </span>
                                        </Tooltip>
                                    </label>
                                </div>
                            )}

                            {editId && (formData.role !== originalRole || parseFloat(formData.baseSalary || '0') !== originalSalary) && (
                                <div className="p-3 bg-blue-50 rounded-lg border border-blue-200 animate-in slide-in-from-top-2">
                                    <label className="block text-sm font-bold text-blue-900 mb-1">Дата вступления изменений в силу</label>
                                    <p className="text-xs text-blue-600 mb-2">
                                        {formData.role !== originalRole && "Изменение роли будет сохранено в истории. "}
                                        {parseFloat(formData.baseSalary || '0') !== originalSalary && "Изменение оклада применится ко ВСЕМУ выбранному месяцу и всем последующим."}
                                    </p>
                                    <input
                                        type="date"
                                        value={formData.effectiveDate}
                                        onChange={e => setFormData({ ...formData, effectiveDate: e.target.value })}
                                        className="w-full px-3 py-2 border border-blue-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white"
                                        required
                                    />
                                </div>
                            )}

                            {formData.role === EMPLOYEE_ROLES.SENIOR && (
                                <div className="p-3 bg-amber-50 rounded-lg border border-amber-200">
                                    <div className="flex items-center justify-between mb-2">
                                        <label className="block text-sm font-bold text-amber-900">Администраторы в смене</label>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (formData.subordinateIds.length < 4) {
                                                    setFormData({
                                                        ...formData,
                                                        subordinateIds: [...formData.subordinateIds, '']
                                                    });
                                                }
                                            }}
                                            disabled={formData.subordinateIds.length >= 4}
                                            className="p-1 hover:bg-amber-100 rounded text-amber-700 disabled:opacity-30"
                                        >
                                            <Plus className="w-4 h-4" />
                                        </button>
                                    </div>
                                    <div className="space-y-2">
                                        {formData.subordinateIds.map((subId, idx) => (
                                            <div key={idx} className="flex gap-2">
                                                <select
                                                    value={subId}
                                                    onChange={(e) => {
                                                        const newIds = [...formData.subordinateIds];
                                                        newIds[idx] = e.target.value;
                                                        setFormData({ ...formData, subordinateIds: newIds });
                                                    }}
                                                    className="flex-1 px-3 py-1.5 border border-amber-300 rounded bg-white text-sm"
                                                >
                                                    <option value="">Выберите администратора</option>
                                                    {employees
                                                        .filter(e => e.role === EMPLOYEE_ROLES.ADMIN && (e.seniorId === null || e.seniorId === editId || !e.seniorId))
                                                        .filter(e => {
                                                            const today = new Date().toISOString().split('T')[0];
                                                            return !e.dismissalDate || e.dismissalDate > today;
                                                        })
                                                        .map(e => (
                                                            <option key={e.id} value={e.id}>{e.name}</option>
                                                        ))
                                                    }
                                                </select>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const newIds = formData.subordinateIds.filter((_, i) => i !== idx);
                                                        setFormData({ ...formData, subordinateIds: newIds });
                                                    }}
                                                    className="p-1.5 text-red-500 hover:bg-red-50 rounded"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            </div>
                                        ))}
                                        {formData.subordinateIds.length === 0 && (
                                            <p className="text-xs text-amber-600 italic text-center">Нажмите +, чтобы добавить администраторов (макс. 4)</p>
                                        )}
                                    </div>
                                </div>
                            )}

                            {formData.role === EMPLOYEE_ROLES.ADMIN && editId && (
                                <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
                                    <label className="block text-sm font-bold text-blue-900 mb-1">Старший администратор</label>
                                    {(() => {
                                        const currentEmp = employees.find(e => e.id === editId);
                                        const senior = currentEmp?.seniorId ? employees.find(e => e.id === currentEmp.seniorId) : null;
                                        return senior ? (
                                            <p className="text-sm text-blue-800 flex items-center gap-2">
                                                <BadgeCheck className="w-4 h-4 text-amber-600" />
                                                {senior.name}
                                            </p>
                                        ) : (
                                            <p className="text-sm text-blue-600 italic">Не назначен</p>
                                        );
                                    })()}
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-4">
                                    <div>
                                        <label className="block text-sm font-medium text-zinc-700 mb-1">Дата приёма</label>
                                        <input
                                            type="date"
                                            value={formData.hireDate}
                                            onChange={e => setFormData({ ...formData, hireDate: e.target.value })}
                                            className="w-full px-3 py-2 border border-zinc-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-zinc-700 mb-1">Дата увольнения</label>
                                        {editId && formData.dismissalDate && !showDismissalEditor ? (
                                            <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-bold text-zinc-700">
                                                {new Date(formData.dismissalDate).toLocaleDateString('ru-RU')}
                                            </div>
                                        ) : showDismissalEditor ? (
                                            <input
                                                type="date"
                                                value={formData.dismissalDate}
                                                onChange={e => setFormData({ ...formData, dismissalDate: e.target.value })}
                                                className="w-full px-3 py-2 border border-zinc-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                                            />
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => setShowDismissalEditor(true)}
                                                className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-bold text-zinc-600 hover:bg-zinc-100"
                                            >
                                                <CalendarX className="h-4 w-4" />
                                                Указать
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <div className="space-y-4">
                                    {formData.role !== EMPLOYEE_ROLES.MANAGER && (
                                        <div>
                                        <label className="block text-sm font-medium text-zinc-700 mb-1">Оклад (мес)</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-2.5 text-zinc-500 font-bold">₽</span>
                                            <input
                                                type="number"
                                                value={formData.baseSalary}
                                                onChange={e => setFormData({ ...formData, baseSalary: e.target.value })}
                                                className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                                                placeholder="0"
                                            />
                                        </div>
                                        </div>
                                    )}
                                    <div>
                                        <label className="block text-sm font-medium text-zinc-700 mb-1">Пароль для входа</label>
                                        {showPasswordEditor ? (
                                            <div className="space-y-2">
                                                <input
                                                    type="text"
                                                    value={formData.password}
                                                    onChange={e => setFormData({ ...formData, password: e.target.value })}
                                                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                                                    placeholder={editId ? 'Введите новый пароль' : 'Задайте пароль'}
                                                    autoComplete="new-password"
                                                    required={!editId}
                                                />
                                                {editId && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setFormData({ ...formData, password: '' });
                                                            setShowPasswordEditor(false);
                                                        }}
                                                        className="text-xs font-bold text-zinc-500 hover:text-zinc-800"
                                                    >
                                                        Не менять пароль
                                                    </button>
                                                )}
                                            </div>
                                        ) : (
                                            <Tooltip content={editId ? 'Текущий пароль не отображается. Новый пароль будет сохранен только если заполнить это поле.' : 'Пароль будет сохранен в защищенном виде.'}>
                                                <button
                                                    type="button"
                                                    onClick={() => setShowPasswordEditor(true)}
                                                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-700 hover:bg-blue-100"
                                                >
                                                    <KeyRound className="h-4 w-4" />
                                                    Сменить пароль
                                                </button>
                                            </Tooltip>
                                        )}
                                    </div>
                                </div>
                            </div>

                        </div>

                        <div className="flex items-center gap-3 pt-4">
                            {editId && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setPendingDelete(employees.find(emp => emp.id === editId) ?? null);
                                        setDeleteConfirmationText('');
                                    }}
                                    disabled={isSaving || isDeleting}
                                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-300 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-60"
                                    aria-label="Удалить сотрудника"
                                    title="Удалить сотрудника"
                                >
                                    <Trash2 className="h-4 w-4" />
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => {
                                    setShowForm(false);
                                    setEditId(null);
                                    setFormError(null);
                                    setPendingDelete(null);
                                    setDeleteConfirmationText('');
                                    setShowPasswordEditor(false);
                                    setShowDismissalEditor(false);
                                }}
                                disabled={isSaving || isDeleting}
                                className="flex-1 px-4 py-2 border border-zinc-300 rounded-lg text-zinc-700 hover:bg-zinc-50 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                Отмена
                            </button>
                            <button
                                type="submit"
                                disabled={isSaving || isDeleting}
                                className="flex-1 bg-blue-600 text-white py-2 rounded-lg hover:bg-blue-700 transition-colors font-medium disabled:cursor-not-allowed disabled:bg-blue-400 flex items-center justify-center gap-2"
                            >
                                {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                                Сохранить
                            </button>
                        </div>
                        {pendingDelete && (
                            <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alertdialog" aria-label="Подтверждение удаления сотрудника">
                                <div className="flex gap-3">
                                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                                    <div>
                                        <div className="font-black text-red-900">Вы точно хотите удалить сотрудника?</div>
                                        <p className="mt-1 leading-5">
                                            Это действие нельзя отменить. После удаления сотрудника предыдущие графики и связанные данные могут попортиться. Удаляйте только если сотрудник был добавлен по ошибке.
                                        </p>
                                    </div>
                                </div>
                                <label className="mt-4 block text-xs font-black uppercase tracking-wider text-red-700">
                                    Введите слово “удалить”
                                </label>
                                <input
                                    type="text"
                                    value={deleteConfirmationText}
                                    onChange={(event) => setDeleteConfirmationText(event.target.value)}
                                    className="mt-2 w-full rounded-lg border border-red-200 bg-white px-3 py-2 font-bold text-red-900 outline-none focus:border-red-500 focus:ring-2 focus:ring-red-100"
                                    placeholder="удалить"
                                />
                                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPendingDelete(null);
                                            setDeleteConfirmationText('');
                                        }}
                                        disabled={isDeleting}
                                        className="flex-1 rounded-lg border border-red-200 bg-white px-3 py-2 font-bold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                        Отмена
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleDeleteEmployee}
                                        disabled={isDeleting || deleteConfirmationText.trim().toLowerCase() !== 'удалить'}
                                        className="flex-1 rounded-lg bg-red-600 px-3 py-2 font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300 flex items-center justify-center gap-2"
                                    >
                                        {isDeleting && <Loader2 className="h-4 w-4 animate-spin" />}
                                        Удалить сотрудника
                                    </button>
                                </div>
                            </div>
                        )}
                    </form>
                </div>
            )}

            {(() => {
                const todayStr = new Date().toISOString().split('T')[0];
                const activeEmployees = employees.filter(emp => !emp.dismissalDate || emp.dismissalDate > todayStr);
                const dismissedEmployees = employees.filter(emp => emp.dismissalDate && emp.dismissalDate <= todayStr);

                const renderSkeleton = () => (
                    <div className="rounded-xl border border-zinc-200 bg-white shadow-sm overflow-hidden">
                        <div className="border-b border-zinc-100 bg-zinc-50 px-6 py-4">
                            <div className="h-4 w-48 animate-pulse rounded bg-zinc-200" />
                        </div>
                        <div className="divide-y divide-zinc-100 overflow-x-auto">
                            {Array.from({ length: 6 }).map((_, index) => (
                                <div key={index} className="grid min-w-[800px] grid-cols-[2fr_1.2fr_1.5fr_1fr_1fr] gap-4 px-6 py-4">
                                    <div className="flex items-center gap-3">
                                        <div className="h-8 w-8 animate-pulse rounded-full bg-zinc-200" />
                                        <div className="h-4 w-36 animate-pulse rounded bg-zinc-200" />
                                    </div>
                                    <div className="h-4 w-24 animate-pulse rounded bg-zinc-200" />
                                    <div className="h-4 w-32 animate-pulse rounded bg-zinc-200" />
                                    <div className="h-4 w-20 animate-pulse rounded bg-zinc-200" />
                                    <div className="h-4 w-20 animate-pulse rounded bg-zinc-200 justify-self-end" />
                                </div>
                            ))}
                        </div>
                    </div>
                );

                const renderTable = (list: Employee[], title: string) => (
                    <div className="mb-12">
                        <h2 className="text-xl font-bold text-zinc-800 mb-4 px-2 tracking-tight">{title}</h2>
                        <div className="bg-white sm:rounded-xl shadow-sm border-y sm:border border-zinc-200 overflow-x-auto -mx-3 sm:mx-0 scrollbar-custom">
                            <table className="w-full text-left min-w-[800px]">
                                <thead className="bg-zinc-50 border-b border-zinc-200">
                                    <tr>
                                        <th className="px-6 py-4 font-semibold text-xs uppercase tracking-wider text-zinc-500">Сотрудник</th>
                                        <th className="px-6 py-4 font-semibold text-xs uppercase tracking-wider text-zinc-500">Должность</th>
                                        <th className="px-6 py-4 font-semibold text-xs uppercase tracking-wider text-zinc-500">Филиал</th>
                                        <th className="px-6 py-4 font-semibold text-xs uppercase tracking-wider text-zinc-500">Дата приёма</th>
                                        {title === "Уволенные сотрудники" && (
                                            <th className="px-6 py-4 font-semibold text-xs uppercase tracking-wider text-zinc-500">Дата увольнения</th>
                                        )}
                                        <th className="px-6 py-4 font-semibold text-xs uppercase tracking-wider text-zinc-500 text-right">Оклад</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100">
                                    {list.map(emp => (
                                        <tr
                                            key={emp.id}
                                            className="hover:bg-zinc-50 transition-colors group cursor-pointer"
                                            onClick={() => handleEdit(emp)}
                                        >
                                            <td className="px-6 py-4">
                                                <div className="flex items-center gap-3">
                                                    <div className={`w-8 h-8 rounded-full flex items-center justify-center ${emp.role === EMPLOYEE_ROLES.MANAGER
                                                        ? 'bg-purple-100 text-purple-600'
                                                        : emp.role === EMPLOYEE_ROLES.SENIOR
                                                            ? 'bg-amber-100 text-amber-600'
                                                            : emp.role === EMPLOYEE_ROLES.HOSPITALIZATION_MANAGER
                                                                ? 'bg-emerald-100 text-emerald-600'
                                                                : 'bg-zinc-100 text-zinc-500'
                                                        }`}>
                                                        {emp.role === EMPLOYEE_ROLES.MANAGER ? (
                                                            <Crown className="w-5 h-5" />
                                                        ) : emp.role === EMPLOYEE_ROLES.SENIOR || emp.role === EMPLOYEE_ROLES.HOSPITALIZATION_MANAGER ? (
                                                            <BadgeCheck className="w-5 h-5" />
                                                        ) : (
                                                            <User className="w-4 h-4" />
                                                        )}
                                                    </div>
                                                    <div>
                                                        <span className="font-medium text-zinc-900 block">{emp.name}</span>
                                                        {showFormerNames && (() => {
                                                            const note = getEmployeeFormerNameNote({
                                                                currentName: emp.name,
                                                                nameHistory: emp.nameHistory,
                                                            });
                                                            return note ? (
                                                                <span className="text-[11px] text-zinc-400 block leading-tight mt-0.5">({note})</span>
                                                            ) : null;
                                                        })()}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 text-zinc-600 text-sm">
                                                <span className={`inline-flex items-center w-fit px-2 py-0.5 rounded text-xs font-medium ${emp.role === EMPLOYEE_ROLES.MANAGER
                                                    ? 'bg-purple-50 text-purple-700 border border-purple-200'
                                                    : emp.role === EMPLOYEE_ROLES.SENIOR
                                                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                                        : emp.role === EMPLOYEE_ROLES.HOSPITALIZATION_MANAGER
                                                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                            : 'bg-blue-50 text-blue-700 border border-blue-200'
                                                    }`}>
                                                    {getEmployeeRoleLabel(emp.role)}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 text-zinc-600 text-sm">
                                                {emp.role === EMPLOYEE_ROLES.MANAGER ? (
                                                    <span className="text-zinc-400">-</span>
                                                ) : emp.branch ? (
                                                    <div className="flex items-center text-zinc-600">
                                                        <MapPin className="w-3.5 h-3.5 mr-1.5 text-zinc-400" />
                                                        {emp.branch}
                                                    </div>
                                                ) : null}
                                            </td>
                                            <td className="px-6 py-4 text-zinc-600 text-sm">
                                                {emp.hireDate ? new Date(emp.hireDate).toLocaleDateString('ru-RU') : <span className="text-zinc-400">—</span>}
                                            </td>
                                            {title === "Уволенные сотрудники" && (
                                                <td className="px-6 py-4 text-zinc-600 text-sm">
                                                    {emp.dismissalDate ? new Date(emp.dismissalDate).toLocaleDateString('ru-RU') : '—'}
                                                </td>
                                            )}
                                            <td className="px-6 py-4 text-zinc-900 text-sm font-medium text-right">
                                                {emp.role === EMPLOYEE_ROLES.MANAGER ? '-' : `${(emp.baseSalary ?? 0).toLocaleString()} ₽`}
                                            </td>
                                        </tr>
                                    ))}
                                    {list.length === 0 && !isLoading && (
                                        <tr>
                                            <td colSpan={title === "Уволенные сотрудники" ? 6 : 5} className="px-6 py-12 text-center text-zinc-500">Нет сотрудников в этом списке.</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                );

                if (isLoading) return renderSkeleton();

                return (
                    <>
                        {renderTable(activeEmployees, "Действующие сотрудники")}
                        {dismissedEmployees.length > 0 && renderTable(dismissedEmployees, "Уволенные сотрудники")}
                    </>
                );
            })()}
        </div>
    );
}
