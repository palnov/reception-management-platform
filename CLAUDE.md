# HR Platform (Staff Manager / ДМЦ)

Управление персоналом: график смен, KPI, продажи, оформление, расчёт зарплаты. UI и данные на русском.

## Стек
- Next.js 16 (App Router), React 19, Tailwind 4, dnd-kit, recharts, lucide-react
- Prisma 5 + **SQLite** (`DATABASE_URL="file:./dev.db"`), без Postgres
- Auth: JWT (`jose`, `jsonwebtoken`); защита маршрутов в `proxy.ts` (публичен только `/login`; `/employees`, `/data` — только менеджеры)
- Realtime: отдельный WebSocket-процесс `scripts/realtime-server.mjs` (`ws`), публикация из API через `lib/realtime-publisher.ts`, клиент — `lib/useScheduleRealtime.ts`
- Деплой: вручную на VPS (PM2: `pdmc-rm` + `staff-manager-realtime`, Nginx). Vercel/Neon не используются. Инструкция: `DEPLOYMENT_RU.md` / `DEPLOYMENT_EN.md`.

## Структура
- `app/<section>/page.tsx` — страницы: schedule, kpi, sales, registration, checklist, employees, data, login
- `app/api/<section>/` — API-роуты (audit-logs, auth, backup, checklist, employees, kpi, months, norms, registration, reports, sales, schedule, shifts)
- `lib/` — бизнес-логика и утилиты: `auth.ts`, `api-auth.ts`, `current-user.ts`, `employee-roles.ts`, `acting-lead-policy.ts`, `monthStatus.ts` / `useMonthStatus.ts` / `useSharedMonth.ts`, `report-*.ts` (Excel-отчёты, exceljs), `sales-summary.ts`, `overview-data.ts`, `audit.ts`
- `components/` — общие React-компоненты
- `prisma/schema.prisma` — модели: Employee, EmployeeRoleHistory, EmployeeSalaryHistory, Shift, KpiRecord, MonthlyNorm, MonthlyChecklist, PromotionSale, RegistrationKpi, DailyChecklist, AuditLog, ClosedMonth
- `scripts/*.test.mjs` — контрактные тесты (запускаются через `node`, без фреймворка); `smoke-check.js` проверяет таблицы/колонки БД
- `docs/superpowers/{specs,plans}` — дизайн-спеки и планы фич

## Команды
- `npm run dev` — dev-сервер; `npm run build` = очистка `.next/dev` (устаревшие типы dev-сервера ломали typecheck) + `prisma generate && next build`
- `npm run check` — lint + typecheck + coefficient-тест + smoke
- Все тесты: `for f in scripts/*.test.mjs; do node $f || break; done`
- Схема БД меняется через `npx prisma db push` (миграции в `prisma/migrations` — история, на VPS используется `db push`)

## Правила
- Не запускать `npm audit fix --force`; версии на VPS ставятся через `npm ci` по `package-lock.json`.
- `JWT_SECRET` обязателен в production; `.env` в git не коммитить.
- Даты хранятся строками (`YYYY-MM-DD`, месяц — `YYYY-MM`).
- Закрытые месяцы (`ClosedMonth`) учитываются при записи смен (`app/api/shifts/batch`) — проверять при изменениях API.
- Изменения графика публикуются в realtime (`schedule.changed`); без realtime работает fallback-опрос раз в 30 с.

## Навигация по коду для агентов
- `graphify-out/` (если есть) — граф знаний проекта: сначала `graphify query "..."`, потом чтение файлов.
- CodeGraph (MCP) — индекс символов, если подключён.

## Агентская инструкция по деплою на VPS

**Секреты в git не коммитить!** Учётные данные читаются локально из файлов:
- IP и пароль SSH: `g:\pdmc\ssh.txt` (1-я строка — IP сервера, 2-я строка — пароль `root`)
- SSH-ключи и passphrase для GitHub (если потребуется pull по SSH): `C:\Users\Александр\Documents\ssh-keys\` (`sshdnopasskey.txt` — passphrase; на сервере ключ `/root/mygithubkey`)
- Клиент на Windows: `C:\Program Files\PuTTY\plink.exe` (`plink -batch -ssh -pw $pw "root@$ip" ...`)

### Параметры сервера (не трогать другие папки в `/root`!)
- Каталог проекта: `/root/pdmc-rm`
- Git remote: `origin` (`https://github.com/palnov/reception-management-platform.git`), ветка `master`
- SQLite БД: `/root/pdmc-rm/prisma/dev.db`
- PM2-процессы: `pdmc-rm` (порт `3005`) и `staff-manager-realtime` (порт `3006`)

### Порядок деплоя (из PowerShell на Windows)
1. Локально прогнать `npm run check` (и при изменении расчёток — `node scripts/salary-slip-layout.test.mjs`), закоммитить и запушить в `origin/master`.
2. Выполнить деплой на VPS через `plink` + `bash -s` (перед обновлением обязательно сделать бэкап `prisma/dev.db`):
```powershell
$lines = Get-Content 'g:\pdmc\ssh.txt'
$ip = $lines[0].Trim(); $pw = $lines[1].Trim()
$script = @'
set -e
cd /root/pdmc-rm
cp prisma/dev.db "prisma/dev.db.backup-$(date +%F-%H%M%S)"
git pull --ff-only
# npm ci   # раскомментировать, если менялся package-lock.json
npm run build
pm2 restart pdmc-rm --update-env
pm2 restart staff-manager-realtime --update-env
pm2 save
curl -s http://127.0.0.1:3006/health
echo ""
curl -sI http://127.0.0.1:3005/login | head -n 3
npm run smoke
pm2 list
'@
($script -replace "`r`n", "`n") | & 'C:\Program Files\PuTTY\plink.exe' -batch -ssh -pw $pw "root@$ip" "bash -s"
```
3. **Если менялась `prisma/schema.prisma`:**
   - Для добавления только индексов безопаснее выполнять `CREATE INDEX IF NOT EXISTS ...` через Prisma/SQLite (без риска потерять старые колонки).
   - Для новых колонок/таблиц — только после бэкапа `prisma/dev.db` запускать `npx prisma db push` (без `--accept-data-loss`, пока не проверены предупреждения).
4. **Если `git pull` по HTTPS потребует авторизацию:** использовать ключ `/root/mygithubkey` на сервере с passphrase из `C:\Users\Александр\Documents\ssh-keys\sshdnopasskey.txt`.
