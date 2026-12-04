import React, { useState, useEffect } from "react";
import { User, Meeting } from "../types";
import { authAPI, downloadBlob, adminLoadAPI, roomsAPI } from "../api/client";
import { serverTodayKey as guessServerTodayKey, serverNowDate } from "../api/serverTime";
import { unwrapList, mapMeeting, mapUser } from "../store-api";
import { exportToExcel, exportAuditToExcel, printReportPdf } from "../utils/export";
import { SortMode, SORT_OPTIONS, sortMeetings } from "../utils/meetingSort";
import { rescheduleMeeting, checkRescheduleConflicts } from "../store-api";
import RoomsManager from "./RoomsManager";
import ReportsExport from "./ReportsExport";
import FailedJobsPanel from "./FailedJobsPanel";
import TvScreenPreview from "./TvScreenPreview";
import OutlookCalendar, { OutlookView } from "./OutlookCalendar";
import { buildJoinUrl, extractPswFromAny } from "../utils/vksLink";
import { formatRuDate, startOfDayLocal, toDateKey } from "../utils/dateKey";
import {
  getMeetings,
  getAdminPanelStats,
  getTrashedMeetings,
  restoreMeetingFromTrash,
  deleteMeetingForever,
  createUser,
  updateUser,
  deleteUser,
  toggleUserActive,
  changeUserRole,
  resetUserPassword,
  updateMeeting,
  deleteMeeting,
  createMeeting,
} from "../store-api";

// Админский список всех конференций: обычный GET /meetings доступён только
// по роли/приватности и на бэкенде пагинируется (50 записей на страницу).
// Для вкладки «Конференции» грузим все страницы целиком.
// Полный административный список пользователей. В отличие от getUsers(),
// эта функция не проглатывает HTTP 403/500: администратор увидит ошибку API,
// а не пустую таблицу, будто зарегистрированных сотрудников нет.
async function getAllUsersForAdmin(): Promise<User[]> {
  const all: User[] = [];
  let page = 1;
  for (;;) {
    const response = await authAPI.rawGet(`/admin/users?per_page=100&page=${page}`);
    const items = unwrapList(response)
      .map(mapUser)
      .filter((u: any) => u && u.id != null && u.name && u.login) as User[];
    all.push(...items);
    const lastPage = Number(response?.last_page ?? response?.meta?.last_page ?? page);
    if (page >= lastPage || items.length === 0) break;
    page++;
  }
  return all;
}
async function getAllMeetingsForAdmin(): Promise<Meeting[]> {
  const all: Meeting[] = [];
  let page = 1;
  for (;;) {
    const response = await authAPI.rawGet(`/meetings?per_page=200&page=${page}`);
    const items = unwrapList(response).map(mapMeeting) as Meeting[];
    all.push(...items);
    const lastPage = response?.last_page ?? page;
    if (items.length === 0 || page >= lastPage) break;
    page++;
  }
  return all;
}

interface AdminPanelProps {
  user: User;
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  login: "Вход в систему",
  logout: "Выход из системы",
  meeting_created: "Создание конференции",
  meeting_updated: "Изменение конференции",
  meeting_rescheduled: "Перенос конференции",
  meeting_cancelled: "Отмена конференции",
  meeting_rsvp: "Подтверждение участия",
  approval_requested: "Запрос на согласование ВКС",
  approval_reviewed: "Решение по согласованию ВКС",
  equipment_created: "Добавление оборудования",
  equipment_updated: "Изменение оборудования",
  maintenance_request_created: "Заявка на обслуживание",
  maintenance_request_updated: "Изменение заявки на обслуживание",
  meeting_deleted: "Удаление конференции",
  meeting_rsvp_export: "Экспорт списка участников",
  user_created: "Создание пользователя",
  user_deleted: "Удаление пользователя",
  user_role_changed: "Смена роли пользователя",
  user_blocked: "Блокировка пользователя",
  user_unblocked: "Разблокировка пользователя",
  password_changed: "Смена пароля",
  failed_job_retried: "Повтор задачи очереди",
  failed_job_deleted: "Удаление ошибки очереди",
};

// Поля, которые не стоит показывать в колонке «Изменения»
const AUDIT_HIDDEN_FIELDS = new Set(["id", "created_at", "updated_at", "password", "organizer_id"]);

function renderAuditChanges(log: {
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
}) {
  const changed = Object.entries(log.new_values ?? {}).filter(
    ([key, value]) => !AUDIT_HIDDEN_FIELDS.has(key) && String(log.old_values?.[key] ?? "") !== String(value ?? "")
  );
  if (changed.length === 0) return <span className="text-gray-400">—</span>;
  return (
    <div className="space-y-0.5">
      {changed.slice(0, 3).map(([key, value]) => (
        <div key={key}>
          <span className="font-medium text-gray-600 dark:text-gray-300">{key}</span>
          {log.old_values?.[key] !== undefined && log.old_values?.[key] !== null && (
            <span className="text-red-500 line-through mx-1">{String(log.old_values[key]).slice(0, 20)}</span>
          )}
          <i className="fas fa-arrow-right text-[10px] text-gray-400 mr-1"></i>
          <span className="text-green-600 dark:text-green-400">{String(value).slice(0, 20)}</span>
        </div>
      ))}
      {changed.length > 3 && <div className="text-gray-400">…и ещё {changed.length - 3}</div>}
    </div>
  );
}

// Тепловая карта загрузки конференций (дни недели × часы) по данным
// GET /admin/heatmap (AnalyticsController::heatmap). Считает, сколько встреч
// «закрывают» каждый слот день/час за выбранный период в неделях.
function LoadHeatmap() {
  const [weeks, setWeeks] = useState(8);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    authAPI
      .heatmap(weeks)
      .then((res: any) => {
        if (!cancelled) setData(res);
      })
      .catch((e) => {
        console.error("Heatmap load error:", e);
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [weeks]);

  const dayNames = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  const matrix: number[][] = data?.matrix ?? [];
  // matrix индексируется по dow 0..6 (вс..сб), days задаёт порядок Пн..Вс
  const days: number[] = data?.days ?? [1, 2, 3, 4, 5, 6, 0];
  const hours: number[] = data?.hours ?? [];
  const maxVal = Math.max(1, ...matrix.flat());

  const cellColor = (v: number) => {
    if (!v) return "bg-gray-100 dark:bg-gray-700/40";
    const t = v / maxVal;
    if (t > 0.75) return "bg-red-500";
    if (t > 0.5) return "bg-orange-400";
    if (t > 0.25) return "bg-yellow-300";
    return "bg-green-400";
  };

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h3 className="font-bold text-gray-800 dark:text-gray-100">
          <i className="fas fa-fire text-orange-500 mr-2"></i>Тепловая карта загрузки
        </h3>
        <select
          value={weeks}
          onChange={(e) => setWeeks(Number(e.target.value))}
          className="text-sm border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-1.5 bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100"
        >
          <option value={4}>За 4 недели</option>
          <option value={8}>За 8 недель</option>
          <option value={12}>За 12 недель</option>
          <option value={26}>За 26 недель</option>
        </select>
      </div>

      {loading ? (
        <p className="text-center text-gray-400 py-8">
          <i className="fas fa-spinner fa-spin mr-2"></i>Загрузка…
        </p>
      ) : !data ? (
        <p className="text-center text-gray-400 py-8">Нет данных</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="border-separate" style={{ borderSpacing: "3px" }}>
              <thead>
                <tr>
                  <th></th>
                  {hours.map((h) => (
                    <th key={h} className="text-[10px] font-normal text-gray-500 dark:text-gray-400 w-8">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dayNames.map((name, i) => (
                  <tr key={name}>
                    <td className="text-xs font-medium text-gray-600 dark:text-gray-300 pr-2 whitespace-nowrap">
                      {name}
                    </td>
                    {hours.map((h) => {
                      const v = matrix[days[i]]?.[h] ?? 0;
                      return (
                        <td
                          key={h}
                          title={`${name} ${h}:00 — встреч: ${v}`}
                          className={`w-8 h-7 rounded text-[10px] text-center align-middle ${cellColor(v)} ${v > 0 ? "text-white font-semibold" : "text-transparent"}`}
                        >
                          {v || "·"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-4 mt-3 text-xs text-gray-500 dark:text-gray-400">
            <span>
              <span className="inline-block w-3 h-3 rounded bg-green-400 mr-1"></span>низкая
            </span>
            <span>
              <span className="inline-block w-3 h-3 rounded bg-yellow-300 mr-1"></span>средняя
            </span>
            <span>
              <span className="inline-block w-3 h-3 rounded bg-orange-400 mr-1"></span>высокая
            </span>
            <span>
              <span className="inline-block w-3 h-3 rounded bg-red-500 mr-1"></span>пик
            </span>
            <span className="ml-auto">Всего слотов заполнено: {data.total_meetings}</span>
          </div>
        </>
      )}
    </div>
  );
}

// Дашборд нагрузки системы: GET /api/admin/load (AnalyticsController::load).
// Встречи по дням, почасовая загрузка, топ комнат, активные пользователи.
function LoadDashboard() {
  const [weeks, setWeeks] = useState(4);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    adminLoadAPI
      .get(weeks)
      .then((res: any) => !cancelled && setData(res))
      .catch(() => !cancelled && setData(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [weeks]);

  const byDay: Record<string, number> = data?.meetings_by_day ?? {};
  const byHour: Record<string, number> = data?.meetings_by_hour ?? {};
  const topRooms: Record<string, number> = data?.top_rooms ?? {};
  const maxHour = Math.max(1, ...Object.values(byHour));

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h3 className="font-semibold text-gray-800 dark:text-gray-100">
          <i className="fas fa-tachometer-alt mr-2 text-blue-500"></i>Дашборд нагрузки
        </h3>
        <select
          value={weeks}
          onChange={(e) => setWeeks(Number(e.target.value))}
          className="text-sm border rounded-lg px-2 py-1 bg-white dark:bg-gray-700 dark:text-gray-100 dark:border-gray-600"
        >
          {[1, 2, 4, 8, 12, 26].map((w) => (
            <option key={w} value={w}>
              {w} нед.
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <p className="text-sm text-gray-400 py-6 text-center">
          <i className="fas fa-spinner fa-spin mr-1"></i>Загрузка...
        </p>
      ) : !data ? (
        <p className="text-sm text-gray-400 py-6 text-center">Нет данных или ошибка загрузки</p>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-4 text-center">
            <div className="rounded-lg bg-blue-50 dark:bg-blue-900/20 p-3">
              <p className="text-xl font-bold text-blue-700 dark:text-blue-300">{data.active_users_7d}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">Активных за 7 дней</p>
            </div>
            <div className="rounded-lg bg-green-50 dark:bg-green-900/20 p-3">
              <p className="text-xl font-bold text-green-700 dark:text-green-300">{data.totals?.upcoming ?? 0}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">Предстоящих ВКС</p>
            </div>
            <div className="rounded-lg bg-yellow-50 dark:bg-yellow-900/20 p-3">
              <p className="text-xl font-bold text-yellow-700 dark:text-yellow-300">{data.totals?.past_period ?? 0}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">Проведено</p>
            </div>
            <div className="rounded-lg bg-red-50 dark:bg-red-900/20 p-3">
              <p className="text-xl font-bold text-red-700 dark:text-red-300">{data.totals?.cancelled ?? 0}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">Отменено</p>
            </div>
            <div className="rounded-lg bg-orange-50 dark:bg-orange-900/20 p-3">
              <p className="text-xl font-bold text-orange-700 dark:text-orange-300">{data.totals?.no_show ?? 0}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">Неявки участников</p>
            </div>
            <div className="rounded-lg bg-purple-50 dark:bg-purple-900/20 p-3">
              <p className="text-xl font-bold text-purple-700 dark:text-purple-300">{data.totals?.users_total ?? 0}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">Пользователей</p>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2 mb-4">
            <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3">
              <h4 className="text-sm font-semibold mb-2">Состояние оборудования</h4>
              <div className="flex flex-wrap gap-3 text-sm">
                <span>
                  Работает: <b>{data.equipment_by_status?.working ?? 0}</b>
                </span>
                <span>
                  Неисправно: <b>{data.equipment_by_status?.broken ?? 0}</b>
                </span>
                <span>
                  В ремонте: <b>{data.equipment_by_status?.repair ?? 0}</b>
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3">
              <h4 className="text-sm font-semibold mb-2">Использование оборудования по загрузке залов</h4>
              <p className="text-xs text-gray-500 mb-2">
                Количество ВКС в зале за выбранный период — оценка нагрузки установленного оборудования, не фактические
                часы работы устройств.
              </p>
              <div className="space-y-1 text-sm">
                {(data.equipment_room_usage ?? []).map((item: any) => (
                  <div key={item.room_id} className="flex justify-between gap-2">
                    <span>
                      {item.room} · устройств: {item.equipment_count}
                    </span>
                    <b>{item.meetings_count} ВКС</b>
                  </div>
                ))}
                {(data.equipment_room_usage ?? []).length === 0 && (
                  <span className="text-gray-400">Нет данных об оборудовании</span>
                )}
              </div>
            </div>
          </div>

          <h4 className="text-sm font-medium text-gray-600 dark:text-gray-300 mb-2">Загрузка по часам</h4>
          <div className="flex items-end gap-1 h-24 mb-4">
            {Array.from({ length: 24 }, (_, h) => {
              const v = byHour[String(h)] ?? 0;
              const pct = Math.round((v / maxHour) * 100);
              return (
                <div
                  key={h}
                  className="flex-1 bg-blue-500/80 dark:bg-blue-400/70 rounded-t"
                  style={{ height: `${Math.max(pct, v ? 8 : 2)}%` }}
                  title={`${h}:00 — встреч: ${v}`}
                ></div>
              );
            })}
          </div>

          <h4 className="text-sm font-medium text-gray-600 dark:text-gray-300 mb-2">Топ комнат</h4>
          <ul className="space-y-1 mb-4">
            {Object.entries(topRooms).map(([room, cnt]) => (
              <li key={room} className="flex justify-between text-sm text-gray-700 dark:text-gray-200">
                <span className="truncate mr-2">{room}</span>
                <span className="font-semibold shrink-0">{cnt}</span>
              </li>
            ))}
            {Object.keys(topRooms).length === 0 && (
              <li className="text-sm text-gray-400">Нет встреч с указанием комнаты</li>
            )}
          </ul>

          <h4 className="text-sm font-medium text-gray-600 dark:text-gray-300 mb-2">Встречи по дням</h4>
          <div className="flex flex-wrap gap-1">
            {Object.entries(byDay)
              .slice(-14)
              .map(([day, cnt]) => (
                <span
                  key={day}
                  className="text-[11px] px-2 py-1 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300"
                  title={day}
                >
                  {day.slice(5)}: <b>{cnt}</b>
                </span>
              ))}
          </div>
        </>
      )}
    </div>
  );
}

export default function AdminPanel({ user }: AdminPanelProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [usersRefreshing, setUsersRefreshing] = useState(false);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [vksLinkDrafts, setVksLinkDrafts] = useState<Record<string, string>>({});
  const [savingVksLinkId, setSavingVksLinkId] = useState<string | null>(null);
  const [vksLinkView, setVksLinkView] = useState<"missing" | "all">("missing");
  const [activeTab, setActiveTab] = useState<
    "users" | "meetings" | "rooms" | "stats" | "exports" | "trash" | "audit" | "botlog" | "status" | "vks-links"
  >(user.role === "admin" ? "vks-links" : "users");
  // Количество переговорных комнат — бейдж на вкладке «Комнаты» (как у
  // «Пользователи» и «Конференции»).
  const [roomsCount, setRoomsCount] = useState<number | undefined>(undefined);
  const [trashed, setTrashed] = useState<Meeting[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState<"all" | "admin" | "moderator" | "user">("all");
  const [userStatusFilter, setUserStatusFilter] = useState<"all" | "active" | "blocked">("all");
  // Сортировка конференций в админке (по умолчанию — «умная»: сначала сегодняшние)
  const [meetingSortMode, setMeetingSortMode] = useState<SortMode>("smart");
  // Фильтр конференций, для которых требуется техническое сопровождение.
  const [supportOnly, setSupportOnly] = useState(false);
  // Режим вкладки «Конференции»: таблица или календарь в стиле Outlook (как у пользователя)
  const [meetingsViewMode, setMeetingsViewMode] = useState<"table" | "calendar">("calendar");
  const [calView, setCalView] = useState<OutlookView>("week");
  const [calDate, setCalDate] = useState(new Date());
  const [rescheduling, setRescheduling] = useState(false);
  const [showUserForm, setShowUserForm] = useState(false);
  const [showMeetingForm, setShowMeetingForm] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordUserId, setPasswordUserId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);
  // Модальное окно просмотра конференции (как в «Мои конференции»)
  const [viewMeeting, setViewMeeting] = useState<Meeting | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [apiStats, setApiStats] = useState<any>(null);

  // Аудит-лог (вкладка «Аудит», видна только администратору)
  interface AuditEntry {
    id: number;
    action: string;
    user?: { id: number; name: string; login: string; role: string } | null;
    auditable_type: string | null;
    auditable_id: number | null;
    old_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
    ip_address: string | null;
    created_at: string;
  }
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditLastPage, setAuditLastPage] = useState(1);
  const [auditAction, setAuditAction] = useState("");
  const [auditFrom, setAuditFrom] = useState("");
  const [auditTo, setAuditTo] = useState("");
  const [auditUserId, setAuditUserId] = useState("");
  const [auditLoading, setAuditLoading] = useState(false);

  const loadAuditLogs = async (page = 1, action = auditAction) => {
    if (user.role !== "admin") return;
    setAuditLoading(true);
    try {
      const params = new URLSearchParams({ per_page: "25", page: String(page) });
      if (action) params.set("action", action);
      if (auditFrom) params.set("from", auditFrom);
      if (auditTo) params.set("to", auditTo);
      if (auditUserId) params.set("user_id", auditUserId);
      const response = await authAPI.rawGet(`/admin/audit-logs?${params.toString()}`);
      setAuditLogs(unwrapList(response) as AuditEntry[]);
      setAuditPage(Number(response?.current_page ?? page));
      setAuditLastPage(Number(response?.last_page ?? 1));
    } catch (e) {
      console.error("Audit logs load error:", e);
      setAuditLogs([]);
    } finally {
      setAuditLoading(false);
    }
  };

  // ── Вкладка «Статус системы» + предпросмотр экрана ТВ ──────────────────
  interface SystemStatus {
    server_time?: string;
    timezone?: string;
    php?: { version?: string; uptime_s?: number | null };
    services?: Record<string, any>;
    backup?: {
      ok?: boolean;
      last_file?: string | null;
      last_at?: string | null;
      age_hours?: number | null;
      size_mb?: number | null;
      verified?: boolean;
      count?: number;
    };
    tv_screens?: { room: string; screen_id?: string | null; ip?: string; last_seen?: string }[];
  }
  const [sysStatus, setSysStatus] = useState<SystemStatus | null>(null);
  const [sysLoading, setSysLoading] = useState(false);
  const [tvViews, setTvViews] = useState<any[]>([]);
  const loadSystemStatus = async () => {
    setSysLoading(true);
    try {
      const s = await authAPI.rawGet("/admin/system-status");
      setSysStatus(s);
      const v = await authAPI.rawGet("/admin/tv-views?days=7&per_page=50");
      setTvViews(unwrapList(v) as any[]);
    } catch (e) {
      console.error("System status load error:", e);
      setSysStatus(null);
    } finally {
      setSysLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "audit") loadAuditLogs(1);
    if (activeTab === "trash") loadTrashed();
    if (activeTab === "botlog") loadBotLog(1);
    if (activeTab === "status") {
      loadSystemStatus();
      // Статус и состояние бэкапов обновляются автоматически, пока вкладка открыта.
      const timer = window.setInterval(() => loadSystemStatus(), 60_000);
      return () => window.clearInterval(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Журнал создания ссылок ВКС и SLA-метрики.
  interface BotLogEntry {
    id: number;
    meeting_id: number | null;
    action: string;
    trigger: string | null;
    success: boolean;
    link: string | null;
    error: string | null;
    duration_ms: number | null;
    created_at: string;
  }
  const [botLogs, setBotLogs] = useState<BotLogEntry[]>([]);
  const [botLogPage, setBotLogPage] = useState(1);
  const [botLogLastPage, setBotLogLastPage] = useState(1);
  const [botLogToday, setBotLogToday] = useState(true);
  const [botLogErrorsOnly, setBotLogErrorsOnly] = useState(false);
  const [botLogLoading, setBotLogLoading] = useState(false);
  const [botSla, setBotSla] = useState<any>(null);

  const loadBotLog = async (page = 1, today = botLogToday, errors = botLogErrorsOnly) => {
    setBotLogLoading(true);
    try {
      const params = new URLSearchParams({ per_page: "50", page: String(page) });
      if (today) params.set("today", "1");
      if (errors) params.set("errors", "1");
      const response = await authAPI.rawGet(`/admin/bot-log?${params.toString()}`);
      setBotLogs(unwrapList(response) as BotLogEntry[]);
      setBotLogPage(Number(response?.current_page ?? page));
      setBotLogLastPage(Number(response?.last_page ?? 1));
      const sla = await authAPI.rawGet("/admin/bot-log/stats?days=7");
      setBotSla(sla);
    } catch (e) {
      console.error("Bot log load error:", e);
      setBotLogs([]);
    } finally {
      setBotLogLoading(false);
    }
  };

  const [exporting, setExporting] = useState(false);
  const loadTrashed = async () => {
    setTrashLoading(true);
    try {
      setTrashed(await getTrashedMeetings());
    } finally {
      setTrashLoading(false);
    }
  };

  const handleRestoreMeeting = async (id: string) => {
    const saved = await restoreMeetingFromTrash(id);
    if (saved) {
      loadTrashed();
      loadData();
    } else alert("Не удалось восстановить встречу");
  };

  const handleDeleteForever = async (id: string) => {
    if (!confirm("Удалить встречу навсегда? Это действие необратимо.")) return;
    const ok = await deleteMeetingForever(id);
    if (ok) loadTrashed();
    else alert("Не удалось удалить встречу навсегда");
  };

  const auditFilterParams = () => {
    const params = new URLSearchParams();
    if (auditAction) params.set("action", auditAction);
    if (auditFrom) params.set("from", auditFrom);
    if (auditTo) params.set("to", auditTo);
    if (auditUserId) params.set("user_id", auditUserId);
    return params;
  };

  const loadAllAuditLogs = async (): Promise<AuditEntry[]> => {
    const all: AuditEntry[] = [];
    let page = 1;
    for (;;) {
      const params = auditFilterParams();
      params.set("per_page", "200");
      params.set("page", String(page));
      const response = await authAPI.rawGet(`/admin/audit-logs?${params.toString()}`);
      const items = unwrapList(response) as AuditEntry[];
      all.push(...items);
      const lastPage = Number(response?.last_page ?? page);
      if (page >= lastPage || items.length === 0) break;
      page += 1;
    }
    return all;
  };

  const exportAuditCsv = async () => {
    setExporting(true);
    try {
      const blob = await downloadBlob(`/admin/audit-logs/export?${auditFilterParams().toString()}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `vks-zhurnal-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("Audit export error:", e);
      alert("Не удалось экспортировать журнал действий");
    } finally {
      setExporting(false);
    }
  };

  const exportAuditXlsx = async () => {
    setExporting(true);
    try {
      const logs = await loadAllAuditLogs();
      await exportAuditToExcel(
        logs.map((log) => ({
          ...log,
          action_label: AUDIT_ACTION_LABELS[log.action] || log.action,
        }))
      );
    } catch (e) {
      console.error("Audit XLSX export error:", e);
      alert("Не удалось сформировать Excel-журнал");
    } finally {
      setExporting(false);
    }
  };

  const exportAuditPdf = async () => {
    const popup = window.open("", "_blank", "width=1100,height=800");
    if (!popup) {
      alert("Браузер заблокировал окно отчёта. Разрешите всплывающие окна для сайта.");
      return;
    }
    setExporting(true);
    try {
      const logs = await loadAllAuditLogs();
      printReportPdf(
        "Журнал действий пользователей ВКС",
        ["Дата и время", "Пользователь", "Действие", "Объект", "Старые значения", "Новые значения", "IP"],
        logs.map((log) => [
          new Date(log.created_at).toLocaleString("ru-RU"),
          log.user?.name ?? "Удалённый пользователь",
          AUDIT_ACTION_LABELS[log.action] || log.action,
          log.auditable_type ? `${log.auditable_type} #${log.auditable_id ?? ""}` : "—",
          JSON.stringify(log.old_values ?? {}),
          JSON.stringify(log.new_values ?? {}),
          log.ip_address ?? "—",
        ]),
        `Фильтр: ${auditFrom || "начало"} — ${auditTo || "сегодня"}`,
        popup
      );
    } catch (e) {
      popup.close();
      console.error("Audit PDF export error:", e);
      alert("Не удалось сформировать PDF-отчёт");
    } finally {
      setExporting(false);
    }
  };

  const emptyUser: User = {
    id: "",
    name: "",
    login: "",
    password: "",
    role: "user",
    phone: "",
    department: "",
    position: "",
    createdAt: "",
    isActive: true,
  };
  const [userForm, setUserForm] = useState<User>(emptyUser);

  const emptyMeeting: Meeting = {
    id: "",
    title: "",
    description: "",
    date: guessServerTodayKey(),
    startTime: "10:00",
    endTime: "11:00",
    organizerId: user.id,
    participants: [],
    participantEmails: [],
    link: "",
    room: "",
    status: "scheduled",
    reminderMinutes: 15,
    recurring: "none",
    priority: "medium",
    // Фикс «дата создания прошедшим числом»: время берётся с поправкой на
    // серверные часы (/api/time), а не с possibly сбитых часов браузера.
    createdAt: serverNowDate().toISOString(),
    isPrivate: false,
  };
  const [meetingForm, setMeetingForm] = useState<Meeting>(emptyMeeting);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      // Список пользователей загружается строго: HTTP-ошибка не превращается в [] при
      // ошибке запроса — проверяем ответ сервера отдельно, чтобы админка не
      // выглядела «пустой» без объяснений.
      // Список пользователей — критичные данные этой вкладки. Загружаем его
      // отдельно, чтобы отказ необязательной статистики (например, 403 для
      // модератора на admin-only endpoint) не оставлял всю админку пустой.
      const usersData = await getAllUsersForAdmin();
      setUsers(usersData);

      const [meetingsData, statsData] = await Promise.all([
        getAllMeetingsForAdmin().catch(() => getMeetings()),
        getAdminPanelStats(user.role).catch((statsError) => {
          console.warn("Admin statistics are unavailable:", statsError);
          return null;
        }),
      ]);
      setMeetings(meetingsData);
      setApiStats(statsData);
      if (usersData.length === 0) {
        setError(
          "Сервер вернул пустой список пользователей. Проверьте подключение к рабочей базе данных и ответ GET /api/admin/users."
        );
      }
    } catch (error: any) {
      console.error("Error loading data:", error);
      setError(
        error?.message ||
          "Не удалось загрузить пользователей. Проверьте авторизацию администратора и доступность API /admin/users."
      );
    } finally {
      setLoading(false);
    }
    // Бейдж количества комнат грузим отдельно — его сбой не должен ломать всю админку.
    roomsAPI
      .list()
      .then((res: any) => {
        const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
        setRoomsCount(list.length);
      })
      .catch(() => setRoomsCount(undefined));
  };

  // Обновление списка без перезагрузки страницы. Ошибки API показываем
  // явно, сохраняя последний успешно загруженный список.
  const refreshUsers = async () => {
    setUsersRefreshing(true);
    try {
      const fresh = await getAllUsersForAdmin();
      setUsers(fresh);
      setError(
        fresh.length === 0
          ? "Список пользователей пуст: сервер не вернул зарегистрированные учётные записи. Проверьте базу данных, к которой подключён backend, и GET /api/admin/users."
          : null
      );
    } catch (e: any) {
      setError(
        e?.message || "Не удалось загрузить зарегистрированных пользователей. Проверьте доступ к /api/admin/users."
      );
    } finally {
      setUsersRefreshing(false);
    }
  };

  useEffect(() => {
    if (activeTab !== "users") return;
    const timer = window.setInterval(() => {
      getAllUsersForAdmin()
        .then((fresh) => {
          setUsers(fresh);
          setError(
            fresh.length === 0
              ? "Список пользователей пуст: проверьте рабочую базу данных и GET /api/admin/users."
              : null
          );
        })
        .catch((e: any) => {
          setError(e?.message || "Не удалось обновить список пользователей.");
        });
    }, 60_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Заявки на ссылки обновляются автоматически, пока администратор открыт на вкладке.
  // Это не требует перезагрузки страницы и позволяет видеть новые заявки почти сразу.
  useEffect(() => {
    if (activeTab !== "vks-links" || user.role !== "admin") return;
    let mounted = true;
    const refreshRequests = async () => {
      try {
        const fresh = await getAllMeetingsForAdmin();
        if (mounted) setMeetings(fresh);
      } catch (e) {
        console.warn("Не удалось обновить заявки на ссылки ВКС:", e);
      }
    };
    void refreshRequests();
    const timer = window.setInterval(() => void refreshRequests(), 30_000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [activeTab, user.role]);

  // User management
  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();

    if (editingUser) {
      const ok = await updateUser(editingUser.id, userForm);
      if (!ok) {
        alert("Не удалось сохранить изменения пользователя. Проверьте поля (логин должен быть уникальным).");
        return;
      }
    } else {
      if (!userForm.name || !userForm.login || !userForm.password) {
        alert("Заполните обязательные поля");
        return;
      }
      const created = await createUser(userForm);
      if (!created) {
        alert(
          "Не удалось создать пользователя. Проверьте поля: логин должен быть уникальным, пароль — не короче 8 символов."
        );
        return;
      }
    }

    setUsers(await getAllUsersForAdmin());
    setApiStats(await getAdminPanelStats(user.role));
    setShowUserForm(false);
    setEditingUser(null);
    setUserForm(emptyUser);
  };

  const handleEditUser = (u: User) => {
    setEditingUser(u);
    setUserForm(u);
    setShowUserForm(true);
  };

  const handleOpenPasswordModal = (userId: string) => {
    setPasswordUserId(userId);
    setNewPassword("");
    setConfirmPassword("");
    setShowPasswordModal(true);
  };

  const handleResetPassword = async () => {
    if (!passwordUserId) return;

    if (newPassword.length < 8) {
      alert("Пароль должен быть не менее 8 символов");
      return;
    }

    if (newPassword !== confirmPassword) {
      alert("Пароли не совпадают");
      return;
    }

    const ok = await resetUserPassword(passwordUserId, newPassword);
    if (!ok) {
      alert("Не удалось изменить пароль (доступно только администраторам)");
      return;
    }
    setShowPasswordModal(false);
    setPasswordUserId(null);
    setNewPassword("");
    setConfirmPassword("");
    alert("Пароль успешно изменён");
  };

  const handleDeleteUser = async (id: string) => {
    if (id === user.id) {
      alert("Нельзя удалить свой аккаунт");
      return;
    }

    if (
      confirm(
        "Удалить пользователя? Если у него есть встречи или история участия, аккаунт нужно отключить, а не удалять."
      )
    ) {
      const result = await deleteUser(id);
      if (!result.ok) {
        alert(result.message || "Не удалось удалить пользователя");
        return;
      }
      setUsers(await getAllUsersForAdmin());
      setApiStats(await getAdminPanelStats(user.role));
    }
  };

  const handleToggleActive = async (id: string) => {
    if (id === user.id) {
      alert("Нельзя заблокировать свой аккаунт");
      return;
    }

    const result = await toggleUserActive(id);
    if (!result.ok) {
      alert(result.message || "Не удалось изменить статус пользователя");
      return;
    }
    setUsers(await getAllUsersForAdmin());
    setApiStats(await getAdminPanelStats(user.role));
  };

  const handleChangeRole = async (id: string, role: User["role"]) => {
    const result = await changeUserRole(id, role);
    if (!result.ok) {
      alert(result.message || "Не удалось изменить роль пользователя");
      return;
    }
    setUsers(await getAllUsersForAdmin());
    setApiStats(await getAdminPanelStats(user.role));
  };

  // Meeting management
  const handleSaveMeeting = async (e: React.FormEvent) => {
    e.preventDefault();

    let ok: any;
    if (editingMeeting) {
      ok = await updateMeeting(editingMeeting.id, meetingForm);
    } else {
      ok = await createMeeting({ ...meetingForm, organizerId: user.id });
    }
    // createMeeting/updateMeeting возвращают null при ошибке сервера
    // (например, 422 валидация) — показываем причину вместо «тихого» отказа.
    if (!ok) {
      alert(
        "Не удалось сохранить конференцию. Проверьте обязательные поля: название, дата, время начала раньше времени окончания, приоритет, напоминание (5–1440 мин)."
      );
      return;
    }

    setMeetings(await getAllMeetingsForAdmin().catch(() => getMeetings()));
    setApiStats(await getAdminPanelStats(user.role));
    setShowMeetingForm(false);
    setEditingMeeting(null);
    setMeetingForm(emptyMeeting);
  };

  const handleEditMeeting = (m: Meeting) => {
    setEditingMeeting(m);
    setMeetingForm(m);
    setShowMeetingForm(true);
  };

  // Администратор вставляет готовую HTTPS-ссылку прямо в заявке без открытия
  // общей формы редактирования конференции и без выбора платформы.
  const handleSaveVksLink = async (meeting: Meeting) => {
    const link = (vksLinkDrafts[String(meeting.id)] ?? "").trim();
    if (!/^https:\/\/\S+$/i.test(link)) {
      alert("Вставьте полную HTTPS-ссылку на готовую конференцию.");
      return;
    }
    setSavingVksLinkId(String(meeting.id));
    try {
      const saved = await updateMeeting(meeting.id, { link });
      if (!saved) {
        alert("Не удалось сохранить ссылку. Проверьте права и журнал ошибок.");
        return;
      }
      setMeetings(await getAllMeetingsForAdmin().catch(() => getMeetings()));
      setVksLinkDrafts((drafts) => {
        const next = { ...drafts };
        delete next[String(meeting.id)];
        return next;
      });
      alert("Ссылка сохранена. Организатор получит уведомление.");
    } finally {
      setSavingVksLinkId(null);
    }
  };

  const handleDeleteMeeting = async (id: string) => {
    if (confirm("Удалить конференцию?")) {
      const ok = await deleteMeeting(id);
      if (!ok) {
        alert("Не удалось удалить конференцию (доступно только организатору или администратору)");
        return;
      }
      setMeetings(await getAllMeetingsForAdmin().catch(() => getMeetings()));
      setApiStats(await getAdminPanelStats(user.role));
    }
  };

  const handleStatusChange = async (id: string, status: Meeting["status"]) => {
    const meeting = meetings.find((m) => m.id === id);
    if (meeting) {
      await updateMeeting(id, { status });
      setMeetings(await getAllMeetingsForAdmin().catch(() => getMeetings()));
    }
  };

  const getUserName = (id: string) => users.find((u) => Number(u.id) === Number(id))?.name || "—";

  // Перенос встречи drag&drop в Outlook-календаре админки: меняем дату и время
  // с сохранением длительности, с проверкой конфликтов (как в «Расписании»).
  const handleAdminMoveMeeting = async (m: Meeting, dateKey: string, startTime: string) => {
    if (m.date === dateKey && m.startTime === startTime) return;
    const [sh, sm] = m.startTime.split(":").map(Number);
    const [eh, em] = m.endTime.split(":").map(Number);
    const durationMin = Math.max(eh * 60 + em - (sh * 60 + sm), 15);
    const [nh, nm] = startTime.split(":").map(Number);
    const endTotal = Math.min(nh * 60 + nm + durationMin, 23 * 60 + 45);
    const endTime = `${String(Math.floor(endTotal / 60)).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
    const when = formatRuDate(dateKey);
    if (!confirm(`Перенести «${m.title}» на ${when}, ${startTime}?`)) return;

    try {
      const found = await checkRescheduleConflicts({ ...m, startTime, endTime }, dateKey);
      if (found.length > 0) {
        const names = found.map((c) => `«${c.title}» ${c.start_time}–${c.end_time}`).join("\n");
        if (!confirm(`⚠️ Возможные конфликты у участников на ${when}:\n${names}\n\nПеренести всё равно?`)) return;
      }
    } catch {
      /* если проверка недоступна — продолжаем без неё */
    }

    setRescheduling(true);
    const saved = await rescheduleMeeting(String(m._occurrenceOf ?? m.id), {
      date: dateKey,
      startTime,
      endTime,
      force: true,
    });
    setRescheduling(false);
    if (saved) {
      setMeetings(await getAllMeetingsForAdmin().catch(() => getMeetings()));
    } else {
      alert("Не удалось перенести встречу");
    }
  };

  const filteredUsers = users.filter((u) => {
    if (!(
      u.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.login.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.department || "").toLowerCase().includes(searchQuery.toLowerCase())
    ))
      return false;
    if (userRoleFilter !== "all" && u.role !== userRoleFilter) return false;
    if (userStatusFilter === "active") return u.isActive;
    if (userStatusFilter === "blocked") return !u.isActive;
    return true;
  });

  const filteredMeetings = sortMeetings(
    meetings.filter(
      (m) =>
        (!supportOnly || m.requiresSupport === true) &&
        (m.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (m.room || "").toLowerCase().includes(searchQuery.toLowerCase()))
    ),
    meetingSortMode
  );

  // Базовые цифры считаем из загруженных списков; если сервер вернул
  // агрегированную статистику (/meetings-stats, /admin/stats) — берём её,
  // т.к. она учитывает все записи на бэкенде, а не только первую страницу.
  const stats = {
    totalUsers: apiStats?.total_users ?? users.length,
    activeUsers: apiStats?.active_users ?? users.filter((u) => u.isActive).length,
    admins: apiStats?.admins ?? users.filter((u) => u.role === "admin").length,
    totalMeetings: apiStats?.total ?? meetings.length,
    scheduled: apiStats?.scheduled ?? meetings.filter((m) => m.status === "scheduled").length,
    completed: apiStats?.completed ?? meetings.filter((m) => m.status === "completed").length,
    cancelled: apiStats?.cancelled ?? meetings.filter((m) => m.status === "cancelled").length,
    thisWeek:
      apiStats?.this_week ??
      meetings.filter((m) => {
        const now = new Date();
        const weekStart = new Date(now);
        weekStart.setDate(now.getDate() - now.getDay() + 1);
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekStart.getDate() + 6);
        const mDate = startOfDayLocal(m.date);
        return mDate >= weekStart && mDate <= weekEnd;
      }).length,
  };

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "admin":
        return "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400";
      case "moderator":
        return "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400";
      default:
        return "bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300";
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <i className="fas fa-spinner fa-spin text-4xl text-blue-600 mb-4"></i>
          <p className="text-gray-600 dark:text-gray-400">Загрузка...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-4 flex items-start gap-3">
          <i className="fas fa-exclamation-triangle text-red-500 mt-0.5"></i>
          <div className="flex-1">
            <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          </div>
          <button onClick={loadData} className="text-sm px-3 py-1.5 bg-red-600 text-white rounded-lg hover:bg-red-700">
            <i className="fas fa-sync-alt mr-1"></i>Повторить
          </button>
        </div>
      )}

      {/* Admin Header */}
      <div className="bg-gradient-to-r from-gray-800 to-gray-900 rounded-xl p-6 text-white shadow-lg">
        <div className="flex items-center gap-3">
          <div className="bg-white/10 rounded-lg p-3">
            <i className="fas fa-shield-alt text-2xl"></i>
          </div>
          <div>
            <h2 className="text-xl font-bold">Админ-панель</h2>
            <p className="text-gray-300 text-sm">Управление пользователями и конференциями</p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-2">
        <div className="flex flex-wrap gap-1">
          {[
            { id: "users", label: "Пользователи", icon: "fa-users", count: users.length },
            { id: "meetings", label: "Конференции", icon: "fa-video", count: meetings.length },
            ...(user.role === "admin"
              ? [
                  {
                    id: "vks-links",
                    label: "Ссылки и напоминания",
                    icon: "fa-link",
                    count: meetings.filter(
                      (m) =>
                        !m.link &&
                        !["cancelled", "completed"].includes(m.status) &&
                        startOfDayLocal(m.date) >= startOfDayLocal(new Date())
                    ).length,
                  },
                ]
              : []),
            { id: "rooms", label: "Комнаты", icon: "fa-door-open", count: roomsCount },
            { id: "stats", label: "Статистика", icon: "fa-chart-bar" },
            { id: "exports", label: "Экспорт", icon: "fa-file-export" },
            ...(user.role === "admin" ? [{ id: "trash", label: "Корзина", icon: "fa-trash-restore" }] : []),
            ...(user.role === "admin" ? [{ id: "audit", label: "Аудит", icon: "fa-shield-alt" }] : []),
            ...(user.role === "admin" ? [{ id: "status", label: "Статус системы", icon: "fa-heartbeat" }] : []),
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                setActiveTab(tab.id as any);
                setSearchQuery("");
              }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                activeTab === tab.id
                  ? "bg-blue-600 text-white"
                  : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
              }`}
            >
              <i className={`fas ${tab.icon}`}></i>
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  className={`text-xs px-1.5 py-0.5 rounded-full ${activeTab === tab.id ? "bg-white/20" : "bg-gray-200 dark:bg-gray-600"}`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Search */}
      {(activeTab === "users" || activeTab === "meetings") && (
        <div className="relative max-w-md">
          <i className="fas fa-search absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"></i>
          <input
            type="text"
            placeholder="Поиск..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:border-blue-500"
          />
        </div>
      )}

      {/* Заявки и ручное добавление ссылок ВКС */}
      {activeTab === "vks-links" && user.role === "admin" && (
        <section className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-800 dark:bg-amber-900/10">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h3 className="font-bold text-gray-900 dark:text-white">Контроль ссылок и напоминания по ВКС</h3>
              <p className="text-sm text-gray-600 dark:text-gray-300">
                Все предстоящие встречи собраны здесь: видно, где ссылка уже добавлена, а где её должен добавить
                администратор. Система напоминает о встречах без ссылки за два дня. Вставьте готовую HTTPS-ссылку —
                платформа не выбирается.
              </p>
            </div>
            <button
              onClick={() => void getAllMeetingsForAdmin().then(setMeetings)}
              className="rounded-lg border px-3 py-2 text-sm"
            >
              Обновить
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setVksLinkView("missing")}
              className={`rounded-lg border p-3 text-left ${
                vksLinkView === "missing"
                  ? "border-amber-400 bg-amber-100 dark:bg-amber-900/30"
                  : "border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
              }`}
            >
              <span className="block text-2xl font-bold text-amber-700 dark:text-amber-300">
                {
                  meetings.filter(
                    (m) =>
                      !m.link &&
                      !["cancelled", "completed"].includes(m.status) &&
                      startOfDayLocal(m.date) >= startOfDayLocal(new Date())
                  ).length
                }
              </span>
              <span className="text-sm">Нужна ссылка</span>
            </button>
            <button
              type="button"
              onClick={() => setVksLinkView("all")}
              className={`rounded-lg border p-3 text-left ${
                vksLinkView === "all"
                  ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-900/20"
                  : "border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
              }`}
            >
              <span className="block text-2xl font-bold text-emerald-700 dark:text-emerald-300">
                {
                  meetings.filter(
                    (m) =>
                      !!m.link &&
                      !["cancelled", "completed"].includes(m.status) &&
                      startOfDayLocal(m.date) >= startOfDayLocal(new Date())
                  ).length
                }
              </span>
              <span className="text-sm">Ссылка добавлена</span>
            </button>
          </div>
          {meetings.filter(
            (m) =>
              (vksLinkView === "all" || !m.link) &&
              !["cancelled", "completed"].includes(m.status) &&
              startOfDayLocal(m.date) >= startOfDayLocal(new Date())
          ).length === 0 ? (
            <p className="text-sm text-green-700 dark:text-green-300">
              {vksLinkView === "missing"
                ? "Нет ожидающих заявок. Все будущие ВКС имеют ссылку."
                : "Нет предстоящих ВКС."}
            </p>
          ) : (
            <div className="space-y-3">
              {meetings
                .filter(
                  (m) =>
                    (vksLinkView === "all" || !m.link) &&
                    !["cancelled", "completed"].includes(m.status) &&
                    startOfDayLocal(m.date) >= startOfDayLocal(new Date())
                )
                .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
                .map((m) => {
                  const daysUntilMeeting = Math.round(
                    (startOfDayLocal(m.date).getTime() - startOfDayLocal(new Date()).getTime()) / 86_400_000
                  );
                  return (
                    <div key={m.id} className="rounded-lg bg-white p-4 dark:bg-gray-800 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-900 dark:text-white">{m.title}</p>
                          <p className="text-sm text-gray-500">
                            {formatRuDate(m.date)} · {m.startTime}–{m.endTime} · {m.room || "Онлайн"}
                          </p>
                          <p className="text-xs text-gray-500 mt-1">
                            Организатор: {getUserName(String(m.organizerId))}
                          </p>
                          {!m.link && (
                            <p
                              className={`mt-2 text-xs font-semibold ${daysUntilMeeting <= 2 ? "text-red-600 dark:text-red-300" : "text-amber-700 dark:text-amber-300"}`}
                            >
                              <i className="fas fa-bell mr-1" aria-hidden="true"></i>
                              {daysUntilMeeting <= 0
                                ? "ВКС сегодня — ссылка нужна немедленно"
                                : daysUntilMeeting === 1
                                  ? "ВКС завтра — срочно добавьте ссылку"
                                  : daysUntilMeeting === 2
                                    ? "Срок напоминания: за 2 дня до ВКС"
                                    : `Напоминание администратору будет за 2 дня (через ${daysUntilMeeting} дн.)`}
                            </p>
                          )}
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                            m.link
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                          }`}
                        >
                          {m.link ? "Ссылка добавлена" : "Нужна ссылка"}
                        </span>
                      </div>
                      {!m.link ? (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="url"
                            inputMode="url"
                            value={vksLinkDrafts[String(m.id)] ?? ""}
                            onChange={(e) =>
                              setVksLinkDrafts((drafts) => ({
                                ...drafts,
                                [String(m.id)]: e.target.value,
                              }))
                            }
                            placeholder="Вставьте готовую HTTPS-ссылку"
                            className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveVksLink(m)}
                            disabled={savingVksLinkId === String(m.id)}
                            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                          >
                            {savingVksLinkId === String(m.id) ? "Сохраняю…" : "Сохранить ссылку"}
                          </button>
                        </div>
                      ) : (
                        <a
                          href={buildJoinUrl(m.link, m.meetingPassword ?? extractPswFromAny(m.link))}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex text-sm text-blue-700 underline break-all dark:text-blue-300"
                        >
                          {m.link}
                        </a>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </section>
      )}

      {/* Users Tab */}
      {activeTab === "users" && (
        <div className="space-y-4">
          <div className="flex justify-between items-center flex-wrap gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Показано: {filteredUsers.length} из {users.length} пользователей
              </p>
              <button
                onClick={refreshUsers}
                disabled={usersRefreshing}
                className="text-sm px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50"
              >
                <i className={`fas fa-sync-alt mr-2 ${usersRefreshing ? "fa-spin" : ""}`}></i>Обновить список
              </button>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value as any)}
                className="text-sm px-3 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="all">Все роли</option>
                <option value="admin">Администраторы</option>
                <option value="moderator">Модераторы</option>
                <option value="user">Пользователи</option>
              </select>
              <select
                value={userStatusFilter}
                onChange={(e) => setUserStatusFilter(e.target.value as any)}
                className="text-sm px-3 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="all">Все статусы</option>
                <option value="active">Активные</option>
                <option value="blocked">Заблокированные</option>
              </select>
              <button
                onClick={() => {
                  setShowUserForm(true);
                  setEditingUser(null);
                  setUserForm(emptyUser);
                }}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 flex items-center gap-2"
              >
                <i className="fas fa-user-plus"></i>Добавить
              </button>
            </div>
          </div>

          {/* User Form Modal */}
          {showUserForm && (
            <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
              {/* max-h + overflow — на мобильных модалка не выходит за границы экрана */}
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
                <div className="p-6">
                  <div className="flex items-center justify-between mb-6">
                    <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100">
                      {editingUser ? "Редактировать пользователя" : "Новый пользователь"}
                    </h2>
                    <button onClick={() => setShowUserForm(false)} className="text-gray-400 hover:text-gray-600">
                      <i className="fas fa-times text-xl"></i>
                    </button>
                  </div>
                  <form onSubmit={handleSaveUser} className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">ФИО *</label>
                      <input
                        type="text"
                        required
                        value={userForm.name}
                        onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
                        className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Логин *</label>
                      <input
                        type="text"
                        required
                        value={userForm.login}
                        onChange={(e) => setUserForm({ ...userForm, login: e.target.value })}
                        className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    {!editingUser && (
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                          Пароль *
                        </label>
                        <input
                          type="password"
                          required
                          value={userForm.password}
                          onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                          minLength={8}
                          placeholder="Минимум 8 символов"
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Роль</label>
                        <select
                          value={userForm.role}
                          onChange={(e) => setUserForm({ ...userForm, role: e.target.value as User["role"] })}
                          className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                        >
                          <option value="user">Пользователь</option>
                          <option value="moderator">Модератор</option>
                          <option value="admin">Администратор</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Отдел</label>
                        <input
                          type="text"
                          value={userForm.department || ""}
                          onChange={(e) => setUserForm({ ...userForm, department: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        id="active"
                        checked={userForm.isActive}
                        onChange={(e) => setUserForm({ ...userForm, isActive: e.target.checked })}
                        className="w-4 h-4"
                      />
                      <label htmlFor="active" className="text-sm text-gray-700 dark:text-gray-300">
                        Активен
                      </label>
                    </div>
                    <div className="flex justify-end gap-3 pt-4 border-t dark:border-gray-600">
                      <button
                        type="button"
                        onClick={() => setShowUserForm(false)}
                        className="px-4 py-2 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg"
                      >
                        Отмена
                      </button>
                      <button type="submit" className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                        {editingUser ? "Сохранить" : "Создать"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}

          {/* Users Table */}
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50 dark:bg-gray-700 border-b border-gray-200 dark:border-gray-600">
                  <tr>
                    <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Пользователь
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Дата регистрации
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Роль
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Отдел
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Статус
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Действия
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {filteredUsers.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                        {users.length === 0
                          ? "Пользователи не получены из базы. Нажмите «Обновить список»; если список останется пустым, проверьте ответ API /admin/users и подключённую базу данных."
                          : "По заданным фильтрам пользователи не найдены. Очистите поиск или выберите «Все роли» и «Все статусы»."}
                      </td>
                    </tr>
                  )}
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 bg-blue-100 dark:bg-blue-900 rounded-full flex items-center justify-center overflow-hidden">
                            {u.avatar ? (
                              <img src={u.avatar} alt={u.name} className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-blue-600 dark:text-blue-400 font-bold text-sm">
                                {u.name.charAt(0)}
                              </span>
                            )}
                          </div>
                          <div>
                            <p className="font-medium text-gray-800 dark:text-gray-100 text-sm">{u.name}</p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">@{u.login}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">
                        {u.createdAt
                          ? new Date(u.createdAt).toLocaleString("ru-RU", {
                              dateStyle: "short",
                              timeStyle: "short",
                            })
                          : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={u.role}
                          onChange={(e) => handleChangeRole(u.id, e.target.value as User["role"])}
                          className={`text-xs px-2 py-1 rounded-full font-medium border-0 ${getRoleBadge(u.role)}`}
                        >
                          <option value="user">Пользователь</option>
                          <option value="moderator">Модератор</option>
                          <option value="admin">Администратор</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">{u.department || "—"}</td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => handleToggleActive(u.id)}
                          className={`text-xs px-2 py-1 rounded-full font-medium ${u.isActive ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400" : "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400"}`}
                        >
                          {u.isActive ? "● Активен" : "● Заблокирован"}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleEditUser(u)}
                            className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-gray-600 rounded"
                            title="Редактировать"
                          >
                            <i className="fas fa-edit"></i>
                          </button>
                          <button
                            onClick={() => handleOpenPasswordModal(u.id)}
                            className="p-1.5 text-gray-400 hover:text-yellow-600 hover:bg-yellow-50 dark:hover:bg-gray-600 rounded"
                            title="Сменить пароль"
                          >
                            <i className="fas fa-key"></i>
                          </button>
                          <button
                            onClick={() => handleDeleteUser(u.id)}
                            className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-gray-600 rounded"
                            title="Удалить"
                          >
                            <i className="fas fa-trash"></i>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Meetings Tab */}
      {activeTab === "meetings" && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div className="flex items-center gap-3">
              {/* Режим отображения — как в Outlook: календарь-сетка или список */}
              <div className="flex bg-gray-100 dark:bg-gray-700 rounded-lg p-1">
                {(
                  [
                    ["calendar", "fa-calendar-alt", "Календарь"],
                    ["table", "fa-list", "Список"],
                  ] as ["calendar" | "table", string, string][]
                ).map(([mode, icon, label]) => (
                  <button
                    key={mode}
                    onClick={() => setMeetingsViewMode(mode)}
                    className={`px-3 py-1 text-sm rounded-md transition-colors ${
                      meetingsViewMode === mode
                        ? "bg-white dark:bg-gray-600 shadow text-blue-600 dark:text-blue-400 font-medium"
                        : "text-gray-600 dark:text-gray-300"
                    }`}
                  >
                    <i className={`fas ${icon} mr-1`}></i>
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-sm text-gray-500 dark:text-gray-400">Всего: {filteredMeetings.length} конференций</p>
              <button
                type="button"
                onClick={() => setSupportOnly((value) => !value)}
                aria-pressed={supportOnly}
                className={`text-sm px-3 py-2 rounded-lg border transition-colors ${
                  supportOnly
                    ? "bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-900/30 dark:border-amber-700 dark:text-amber-300"
                    : "border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
                }`}
              >
                <i className="fas fa-headset mr-2" aria-hidden="true"></i>
                {supportOnly ? "Показаны только с сопровождением" : "Требуется сопровождение"}
                <span className="ml-2 font-semibold">{meetings.filter((m) => m.requiresSupport === true).length}</span>
              </button>
            </div>
            {meetingsViewMode === "table" && (
              <div className="flex items-center gap-2">
                <label className="text-sm text-gray-600 dark:text-gray-400">
                  <i className="fas fa-sort mr-1"></i>Сортировка:
                </label>
                <select
                  value={meetingSortMode}
                  onChange={(e) => setMeetingSortMode(e.target.value as SortMode)}
                  className="border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100"
                >
                  {SORT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                onClick={() => exportToExcel(filteredMeetings, user.login || user.name)}
                className="bg-emerald-600 text-white px-4 py-2 rounded-lg hover:bg-emerald-700 flex items-center gap-2"
              >
                <i className="fas fa-file-excel"></i>Экспорт в Excel
              </button>
              <button
                onClick={() => {
                  setShowMeetingForm(true);
                  setEditingMeeting(null);
                  setMeetingForm({ ...emptyMeeting, date: guessServerTodayKey() });
                }}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 flex items-center gap-2"
              >
                <i className="fas fa-plus"></i>Создать конференцию
              </button>
            </div>
          </div>

          {/* Meeting Form Modal */}
          {showMeetingForm && (
            <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
                <div className="p-6">
                  <div className="flex items-center justify-between mb-6">
                    <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100">
                      {editingMeeting ? "Редактировать конференцию" : "Новая конференция"}
                    </h2>
                    <button onClick={() => setShowMeetingForm(false)} className="text-gray-400 hover:text-gray-600">
                      <i className="fas fa-times text-xl"></i>
                    </button>
                  </div>
                  <form onSubmit={handleSaveMeeting} className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Название *
                      </label>
                      <input
                        type="text"
                        required
                        value={meetingForm.title}
                        onChange={(e) => setMeetingForm({ ...meetingForm, title: e.target.value })}
                        className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Описание
                      </label>
                      <textarea
                        value={meetingForm.description || ""}
                        onChange={(e) => setMeetingForm({ ...meetingForm, description: e.target.value })}
                        rows={2}
                        className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                          Дата *
                        </label>
                        <input
                          type="date"
                          required
                          value={meetingForm.date}
                          onChange={(e) => setMeetingForm({ ...meetingForm, date: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                          Начало *
                        </label>
                        <input
                          type="time"
                          required
                          value={meetingForm.startTime}
                          onChange={(e) => setMeetingForm({ ...meetingForm, startTime: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                          Окончание *
                        </label>
                        <input
                          type="time"
                          required
                          value={meetingForm.endTime}
                          onChange={(e) => setMeetingForm({ ...meetingForm, endTime: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                          Кабинет
                        </label>
                        <input
                          type="text"
                          value={meetingForm.room || ""}
                          onChange={(e) => setMeetingForm({ ...meetingForm, room: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                          Приоритет
                        </label>
                        <select
                          value={meetingForm.priority}
                          onChange={(e) =>
                            setMeetingForm({ ...meetingForm, priority: e.target.value as Meeting["priority"] })
                          }
                          className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                        >
                          <option value="low">Низкий</option>
                          <option value="medium">Средний</option>
                          <option value="high">Высокий</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Ссылка ВКС
                      </label>
                      <div className="flex gap-2 flex-wrap">
                        <input
                          type="text"
                          value={meetingForm.link || ""}
                          onChange={(e) => setMeetingForm({ ...meetingForm, link: e.target.value })}
                          placeholder="Вставьте готовую HTTPS-ссылку"
                          className="flex-1 min-w-[180px] px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        Вставьте готовую HTTPS-ссылку на видеовстречу. Выбор платформы не требуется.
                      </p>
                    </div>
                    <div className="flex justify-end gap-3 pt-4 border-t dark:border-gray-600">
                      <button
                        type="button"
                        onClick={() => setShowMeetingForm(false)}
                        className="px-4 py-2 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg"
                      >
                        Отмена
                      </button>
                      <button type="submit" className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                        {editingMeeting ? "Сохранить" : "Создать"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}

          {/* Просмотр конференции — как в «Мои конференции»: полные детали, вход по ссылке ВКС, редактирование */}
          {viewMeeting &&
            (() => {
              const vm = viewMeeting;
              return (
                <div
                  className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
                  onClick={() => setViewMeeting(null)}
                >
                  <div
                    className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="p-6">
                      <div className="flex items-start justify-between gap-3 mb-4">
                        <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100">{vm.title}</h2>
                        <button onClick={() => setViewMeeting(null)} className="text-gray-400 hover:text-gray-600">
                          <i className="fas fa-times text-xl"></i>
                        </button>
                      </div>
                      <div className="space-y-2 text-sm text-gray-600 dark:text-gray-300">
                        <p>
                          <i className="fas fa-calendar mr-2 text-blue-500"></i>
                          {formatRuDate(vm.date)}
                          <span className="mx-2">•</span>
                          <i className="fas fa-clock mr-2 text-blue-500"></i>
                          {vm.startTime} - {vm.endTime}
                        </p>
                        {vm.room && (
                          <p>
                            <i className="fas fa-map-marker-alt mr-2 text-blue-500"></i>
                            {vm.room}
                          </p>
                        )}
                        <p
                          className={
                            vm.requiresSupport
                              ? "font-semibold text-amber-700 dark:text-amber-300"
                              : "text-gray-400 dark:text-gray-500"
                          }
                        >
                          <i className="fas fa-headset mr-2" aria-hidden="true"></i>
                          {vm.requiresSupport
                            ? "Требуется техническое сопровождение"
                            : "Техническое сопровождение не требуется"}
                        </p>
                        <p>
                          <i className="fas fa-user mr-2 text-blue-500"></i>
                          Организатор: {getUserName(vm.organizerId)}
                        </p>
                        <p>
                          <i className="fas fa-users mr-2 text-blue-500"></i>
                          Участники ({(vm.participants ?? []).length}):{" "}
                          {(vm.participants ?? []).map((p) => getUserName(p)).join(", ") || "нет"}
                        </p>
                        {vm.recurring !== "none" && (
                          <p>
                            <i className="fas fa-sync-alt mr-2 text-blue-500"></i>
                            {vm.recurring === "daily"
                              ? "Ежедневно"
                              : vm.recurring === "weekly"
                                ? "Еженедельно"
                                : "Ежемесячно"}
                            {vm.repeatUntil ? ` до ${formatRuDate(vm.repeatUntil)}` : ""}
                          </p>
                        )}
                        {vm.description && (
                          <div className="mt-3 p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg whitespace-pre-line">
                            {vm.description}
                          </div>
                        )}
                        <div
                          className={`mt-3 rounded-lg border px-3 py-2 text-sm font-semibold ${vm.link ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200" : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200"}`}
                        >
                          <i
                            className={`fas ${vm.link ? "fa-link" : "fa-exclamation-circle"} mr-2`}
                            aria-hidden="true"
                          ></i>
                          {vm.link
                            ? "Ссылка на ВКС добавлена"
                            : "Нужна ссылка на ВКС — ожидается действие администратора"}
                        </div>
                      </div>
                      <div className="flex justify-end gap-3 pt-4 mt-4 border-t dark:border-gray-700">
                        <button
                          onClick={() => {
                            setViewMeeting(null);
                            handleEditMeeting(vm);
                          }}
                          className="px-4 py-2 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg"
                        >
                          <i className="fas fa-edit mr-1"></i>Редактировать
                        </button>
                        {!vm.link && !["cancelled", "completed"].includes(vm.status) && (
                          <button
                            type="button"
                            onClick={() => {
                              setViewMeeting(null);
                              setVksLinkView("missing");
                              setActiveTab("vks-links");
                              setVksLinkDrafts((drafts) => ({
                                ...drafts,
                                [String(vm.id)]: drafts[String(vm.id)] ?? "",
                              }));
                            }}
                            className="rounded-lg bg-amber-600 px-4 py-2 text-white hover:bg-amber-700"
                          >
                            <i className="fas fa-link mr-1" aria-hidden="true"></i>Добавить ссылку
                          </button>
                        )}
                        {vm.link && (
                          <a
                            href={buildJoinUrl(vm.link, vm.meetingPassword ?? extractPswFromAny(vm.link))}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors"
                          >
                            <i className="fas fa-video mr-1"></i>Войти в конференцию
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

          {/* Outlook-календарь всех конференций (как в пользовательском «Расписании») */}
          {meetingsViewMode === "calendar" && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex bg-white dark:bg-gray-800 rounded-lg shadow-sm p-1">
                  {(
                    [
                      ["day", "День"],
                      ["workweek", "Рабочая неделя"],
                      ["week", "Неделя"],
                      ["month", "Месяц"],
                    ] as [OutlookView, string][]
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      onClick={() => setCalView(v)}
                      className={`px-3 py-1 text-sm rounded-md transition-colors ${
                        calView === v
                          ? "bg-blue-600 text-white font-medium"
                          : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <OutlookCalendar
                meetings={filteredMeetings}
                view={calView}
                selectedDate={calDate}
                onSelectedDateChange={setCalDate}
                onSelectMeeting={(m) => setViewMeeting(m)}
                canDragMeeting={(m) => m.status !== "cancelled" && m.status !== "completed"}
                onRequestMove={handleAdminMoveMeeting}
                onCreateAt={(dateKey, startTime) => {
                  setShowMeetingForm(true);
                  setEditingMeeting(null);
                  const [sh, sm] = startTime.split(":").map(Number);
                  const endTotal = Math.min(sh * 60 + sm + 60, 23 * 60 + 45);
                  setMeetingForm({
                    ...emptyMeeting,
                    date: dateKey,
                    startTime,
                    endTime: `${String(Math.floor(endTotal / 60)).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`,
                  });
                }}
                blockSubtitle={(m) => getUserName(m.organizerId)}
                showVksLinkStatus={user.role === "admin" || user.role === "moderator"}
              />
              {rescheduling && (
                <div className="fixed bottom-4 right-4 z-50 bg-blue-600 text-white px-4 py-2 rounded-lg shadow-lg flex items-center gap-2">
                  <i className="fas fa-spinner fa-spin"></i> Перенос встречи...
                </div>
              )}
            </>
          )}

          {/* Meetings Table */}
          {meetingsViewMode === "table" && (
            <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gray-50 dark:bg-gray-700 border-b border-gray-200 dark:border-gray-600">
                    <tr>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                        Конференция
                      </th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                        Техническое сопровождение
                      </th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                        Дата / Время
                      </th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                        Организатор
                      </th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                        Кабинет
                      </th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                        Ссылка ВКС
                      </th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                        Статус
                      </th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                        Действия
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {filteredMeetings.map((m) => (
                      <tr key={m.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                        <td className="px-4 py-3">
                          <button
                            onClick={() => setViewMeeting(m)}
                            className="font-medium text-gray-800 dark:text-gray-100 text-sm hover:text-blue-600 text-left"
                            title="Открыть конференцию"
                          >
                            {m.title}
                          </button>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {(m.participants ?? []).length} участник(ов)
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {m.requiresSupport ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 dark:bg-amber-900/30 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                              <i className="fas fa-headset" aria-hidden="true"></i> Требуется
                            </span>
                          ) : (
                            <span className="text-xs text-gray-400 dark:text-gray-500">Не требуется</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">
                          {m.date}
                          <br />
                          <span className="text-xs text-gray-400">
                            {m.startTime}–{m.endTime}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">
                          {getUserName(m.organizerId)}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">{m.room || "—"}</td>
                        <td className="px-4 py-3">
                          {m.link ? (
                            <a
                              href={buildJoinUrl(m.link, m.meetingPassword ?? extractPswFromAny(m.link))}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                              title={m.link}
                            >
                              <i className="fas fa-link" aria-hidden="true"></i> Есть
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setVksLinkView("missing");
                                setActiveTab("vks-links");
                              }}
                              className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                              title="Открыть список встреч, которым нужна ссылка"
                            >
                              <i className="fas fa-exclamation-circle" aria-hidden="true"></i> Нужна ссылка
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <select
                            value={m.status}
                            onChange={(e) => handleStatusChange(m.id, e.target.value as Meeting["status"])}
                            className={`text-xs px-2 py-1 rounded-full font-medium border-0 ${
                              m.status === "scheduled"
                                ? "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400"
                                : m.status === "completed"
                                  ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400"
                                  : "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400"
                            }`}
                          >
                            <option value="scheduled">Запланирована</option>
                            <option value="completed">Завершена</option>
                            <option value="cancelled">Отменена</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => setViewMeeting(m)}
                              className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-gray-600 rounded"
                              title="Просмотр"
                            >
                              <i className="fas fa-eye"></i>
                            </button>
                            {m.link && (
                              <a
                                href={buildJoinUrl(m.link, m.meetingPassword ?? extractPswFromAny(m.link))}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-gray-600 rounded"
                                title="Войти в конференцию"
                              >
                                <i className="fas fa-video"></i>
                              </a>
                            )}
                            <button
                              onClick={() => handleEditMeeting(m)}
                              className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-gray-600 rounded"
                              title="Редактировать"
                            >
                              <i className="fas fa-edit"></i>
                            </button>
                            <button
                              onClick={() => handleDeleteMeeting(m.id)}
                              className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-gray-600 rounded"
                              title="Удалить"
                            >
                              <i className="fas fa-trash"></i>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredMeetings.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
                          <i className="fas fa-video-slash mr-2"></i>Конференции не найдены
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Stats Tab */}
      {activeTab === "rooms" && (
        <RoomsManager isAdmin={user.role === "admin" || user.role === "moderator"} userDepartment={user.department} />
      )}

      {activeTab === "exports" && (user.role === "admin" || user.role === "moderator") && <ReportsExport />}

      {activeTab === "stats" && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 3k:grid-cols-8 gap-4">
            {[
              {
                label: "Пользователей",
                value: stats.totalUsers,
                icon: "fa-users",
                color: "text-blue-600 bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400",
              },
              {
                label: "Активных",
                value: stats.activeUsers,
                icon: "fa-user-check",
                color: "text-green-600 bg-green-100 dark:bg-green-900/30 dark:text-green-400",
              },
              {
                label: "Администраторов",
                value: stats.admins,
                icon: "fa-shield-alt",
                color: "text-red-600 bg-red-100 dark:bg-red-900/30 dark:text-red-400",
              },
              {
                label: "Всего конференций",
                value: stats.totalMeetings,
                icon: "fa-video",
                color: "text-purple-600 bg-purple-100 dark:bg-purple-900/30 dark:text-purple-400",
              },
              {
                label: "Запланировано",
                value: stats.scheduled,
                icon: "fa-clock",
                color: "text-blue-600 bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400",
              },
              {
                label: "Завершено",
                value: stats.completed,
                icon: "fa-check-circle",
                color: "text-green-600 bg-green-100 dark:bg-green-900/30 dark:text-green-400",
              },
              {
                label: "Отменено",
                value: stats.cancelled,
                icon: "fa-times-circle",
                color: "text-red-600 bg-red-100 dark:bg-red-900/30 dark:text-red-400",
              },
              {
                label: "На этой неделе",
                value: stats.thisWeek,
                icon: "fa-calendar-week",
                color: "text-yellow-600 bg-yellow-100 dark:bg-yellow-900/30 dark:text-yellow-400",
              },
            ].map((s) => (
              <div key={s.label} className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-5">
                <div className={`w-10 h-10 rounded-lg flex items-center justify-center mb-3 ${s.color}`}>
                  <i className={`fas ${s.icon}`}></i>
                </div>
                <p className="text-2xl font-bold text-gray-800 dark:text-gray-100">{s.value}</p>
                <p className="text-sm text-gray-500 dark:text-gray-400">{s.label}</p>
              </div>
            ))}
          </div>

          {/* Тепловая карта загрузки: дни недели × часы, за N недель */}
          <LoadHeatmap />
        </div>
      )}

      {/* Корзина удалённых встреч (только администратор) */}
      {activeTab === "trash" && user.role === "admin" && (
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm overflow-hidden">
          <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-gray-700">
            <h3 className="font-bold text-gray-800 dark:text-gray-100">
              <i className="fas fa-trash-restore text-red-500 mr-2"></i>Корзина удалённых конференций
              {trashed.length > 0 && <span className="ml-1 text-gray-400">({trashed.length})</span>}
            </h3>
            <button
              onClick={loadTrashed}
              disabled={trashLoading}
              className="px-3 py-1.5 text-sm bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-lg text-gray-700 dark:text-gray-200"
            >
              <i className={`fas fa-sync-alt mr-1 ${trashLoading ? "fa-spin" : ""}`}></i>Обновить
            </button>
          </div>
          {trashed.length === 0 && !trashLoading ? (
            <p className="p-8 text-center text-gray-400">Корзина пуста</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50 dark:bg-gray-700/50">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Название</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Дата / время</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Организатор</th>
                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {trashed.map((m) => (
                    <tr key={m.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                      <td className="px-4 py-3 text-sm font-medium text-gray-800 dark:text-gray-100">{m.title}</td>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">
                        {m.date} {m.startTime}
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">
                        {getUserName(String(m.organizerId))}
                      </td>
                      <td className="px-4 py-3 text-sm text-right whitespace-nowrap">
                        <button
                          onClick={() => handleRestoreMeeting(String(m.id))}
                          className="px-3 py-1 mr-2 text-xs bg-green-600 hover:bg-green-700 text-white rounded-lg"
                        >
                          <i className="fas fa-undo mr-1"></i>Восстановить
                        </button>
                        <button
                          onClick={() => handleDeleteForever(String(m.id))}
                          className="px-3 py-1 text-xs bg-red-600 hover:bg-red-700 text-white rounded-lg"
                        >
                          <i className="fas fa-times mr-1"></i>Навсегда
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Audit Tab (только администратор) */}
      {activeTab === "audit" && user.role === "admin" && (
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-gray-200 dark:border-gray-700">
            <div className="flex items-center gap-3">
              <h3 className="font-bold text-gray-800 dark:text-gray-100">
                <i className="fas fa-shield-alt text-blue-600 mr-2"></i>Журнал действий
              </h3>
              <select
                value={auditAction}
                onChange={(e) => {
                  setAuditAction(e.target.value);
                  loadAuditLogs(1, e.target.value);
                }}
                className="px-3 py-1.5 text-sm bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg text-gray-700 dark:text-gray-200"
              >
                <option value="">Все действия</option>
                <option value="login">Вход</option>
                <option value="logout">Выход</option>
                <option value="meeting_created">Создание конференции</option>
                <option value="meeting_updated">Изменение конференции</option>
                <option value="meeting_rescheduled">Перенос конференции</option>
                <option value="meeting_cancelled">Отмена конференции</option>
                <option value="meeting_rsvp">Подтверждение участия</option>
                <option value="approval_requested">Запрос на согласование ВКС</option>
                <option value="approval_reviewed">Решение по согласованию ВКС</option>
                <option value="equipment_created">Добавление оборудования</option>
                <option value="equipment_updated">Изменение оборудования</option>
                <option value="maintenance_request_created">Заявка на обслуживание</option>
                <option value="maintenance_request_updated">Изменение заявки на обслуживание</option>
                <option value="meeting_deleted">Удаление конференции</option>
                <option value="user_created">Создание пользователя</option>
                <option value="user_deleted">Удаление пользователя</option>
                <option value="user_role_changed">Смена роли</option>
                <option value="user_blocked">Блокировка</option>
                <option value="user_unblocked">Разблокировка</option>
                <option value="password_changed">Смена пароля</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-gray-500">
                С даты
                <input
                  type="date"
                  value={auditFrom}
                  onChange={(e) => setAuditFrom(e.target.value)}
                  className="ml-1 rounded border bg-transparent px-2 py-1.5 dark:border-gray-600"
                />
              </label>
              <label className="text-xs text-gray-500">
                По дату
                <input
                  type="date"
                  value={auditTo}
                  onChange={(e) => setAuditTo(e.target.value)}
                  className="ml-1 rounded border bg-transparent px-2 py-1.5 dark:border-gray-600"
                />
              </label>
              <label className="text-xs text-gray-500">
                Пользователь
                <select
                  value={auditUserId}
                  onChange={(e) => setAuditUserId(e.target.value)}
                  className="ml-1 rounded border bg-white px-2 py-1.5 dark:border-gray-600 dark:bg-gray-700"
                >
                  <option value="">Все</option>
                  {users.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => loadAuditLogs(1)}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white"
              >
                Применить фильтр
              </button>
            </div>
            <button
              onClick={() => loadAuditLogs(auditPage)}
              className="px-3 py-1.5 text-sm bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-lg text-gray-700 dark:text-gray-200"
            >
              <i className={`fas fa-sync-alt mr-1 ${auditLoading ? "fa-spin" : ""}`}></i>Обновить
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={exportAuditXlsx}
                disabled={exporting}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
              >
                <i className="fas fa-file-excel mr-1"></i>Excel
              </button>
              <button
                onClick={exportAuditPdf}
                disabled={exporting}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
              >
                <i className="fas fa-file-pdf mr-1"></i>PDF
              </button>
              <button
                onClick={exportAuditCsv}
                disabled={exporting}
                className="px-3 py-1.5 text-sm bg-green-600 hover:bg-green-700 disabled:opacity-50 rounded-lg text-white"
              >
                <i className={`fas ${exporting ? "fa-spinner fa-spin" : "fa-file-csv"} mr-1`}></i>CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-gray-700/50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Дата / время
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Пользователь
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Действие
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Объект
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Изменения
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    IP
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">
                      {new Date(log.created_at).toLocaleString("ru-RU")}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-800 dark:text-gray-100">
                      {log.user ? `${log.user.name} (${log.user.login})` : "—"}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <span className="px-2 py-0.5 rounded-full text-xs bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 whitespace-nowrap">
                        {AUDIT_ACTION_LABELS[log.action] || log.action}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">
                      {log.auditable_type ? `${log.auditable_type} #${log.auditable_id}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400 max-w-xs">
                      {renderAuditChanges(log)}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                      {log.ip_address || "—"}
                    </td>
                  </tr>
                ))}
                {auditLogs.length === 0 && !auditLoading && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-gray-400 dark:text-gray-500">
                      Записей аудита нет
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {auditLastPage > 1 && (
            <div className="flex items-center justify-between p-4 border-t border-gray-200 dark:border-gray-700">
              <button
                disabled={auditPage <= 1}
                onClick={() => loadAuditLogs(auditPage - 1)}
                className="px-3 py-1.5 text-sm rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 disabled:opacity-40"
              >
                <i className="fas fa-chevron-left mr-1"></i>Назад
              </button>
              <span className="text-sm text-gray-500 dark:text-gray-400">
                Стр. {auditPage} из {auditLastPage}
              </span>
              <button
                disabled={auditPage >= auditLastPage}
                onClick={() => loadAuditLogs(auditPage + 1)}
                className="px-3 py-1.5 text-sm rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 disabled:opacity-40"
              >
                Вперёд<i className="fas fa-chevron-right ml-1"></i>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Журнал создания ссылок ВКС и SLA-метрики */}
      {activeTab === "botlog" && user.role === "admin" && (
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-gray-200 dark:border-gray-700">
            <div className="flex items-center gap-3 flex-wrap">
              <h3 className="font-bold text-gray-800 dark:text-gray-100">
                <i className="fas fa-link text-blue-600 mr-2"></i>Журнал создания ссылок ВКС
              </h3>
              <label className="flex items-center gap-1.5 text-sm text-gray-600 dark:text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={botLogToday}
                  onChange={(e) => {
                    setBotLogToday(e.target.checked);
                    loadBotLog(1, e.target.checked, botLogErrorsOnly);
                  }}
                  className="rounded"
                />
                За сегодня
              </label>
              <label className="flex items-center gap-1.5 text-sm text-gray-600 dark:text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={botLogErrorsOnly}
                  onChange={(e) => {
                    setBotLogErrorsOnly(e.target.checked);
                    loadBotLog(1, botLogToday, e.target.checked);
                  }}
                  className="rounded"
                />
                Только ошибки
              </label>
            </div>
            <button
              onClick={() => loadBotLog(botLogPage)}
              className="px-3 py-1.5 text-sm bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-lg text-gray-700 dark:text-gray-200"
            >
              <i className={`fas fa-sync-alt mr-1 ${botLogLoading ? "fa-spin" : ""}`}></i>Обновить
            </button>
          </div>

          {/* SLA-метрики за 7 дней */}
          {botSla && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 border-b border-gray-200 dark:border-gray-700">
              <div className="p-3 bg-gray-50 dark:bg-gray-700/40 rounded-lg">
                <div className="text-xs text-gray-500 dark:text-gray-400">Успешность ссылок</div>
                <div
                  className={`text-xl font-bold ${Number(botSla.success_rate) >= 90 ? "text-green-600" : Number(botSla.success_rate) >= 70 ? "text-yellow-600" : "text-red-600"}`}
                >
                  {botSla.success_rate != null ? `${botSla.success_rate}%` : "—"}
                </div>
                <div className="text-xs text-gray-400">
                  {botSla.successful}/{botSla.total_attempts} попыток
                </div>
              </div>
              <div className="p-3 bg-gray-50 dark:bg-gray-700/40 rounded-lg">
                <div className="text-xs text-gray-500 dark:text-gray-400">Ср. время создания</div>
                <div className="text-xl font-bold text-gray-800 dark:text-gray-100">
                  {botSla.avg_duration_ms != null ? `${Math.round(botSla.avg_duration_ms / 1000)} c` : "—"}
                </div>
              </div>
              <div className="p-3 bg-gray-50 dark:bg-gray-700/40 rounded-lg">
                <div className="text-xs text-gray-500 dark:text-gray-400">Ручных вмешательств</div>
                <div className="text-xl font-bold text-gray-800 dark:text-gray-100">
                  {botSla.manual_interventions ?? 0}
                </div>
              </div>
              <div className="p-3 bg-gray-50 dark:bg-gray-700/40 rounded-lg col-span-2 md:col-span-1">
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">Топ причин ошибок</div>
                {Array.isArray(botSla.top_errors) && botSla.top_errors.length > 0 ? (
                  <ul className="text-xs text-gray-600 dark:text-gray-300 space-y-0.5">
                    {botSla.top_errors.slice(0, 3).map((e: any, i: number) => (
                      <li key={i} className="truncate" title={e.reason}>
                        • {String(e.reason).slice(0, 60)} ({e.cnt})
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-xs text-green-600">ошибок нет 🎉</div>
                )}
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-gray-700/50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Время
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Встреча
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Действие
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Запуск
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Результат
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Длит.
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Ссылка / ошибка
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {botLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">
                      {new Date(log.created_at).toLocaleString("ru-RU")}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-800 dark:text-gray-100">
                      {log.meeting_id ? `#${log.meeting_id}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">{log.action}</td>
                    <td className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400">{log.trigger || "—"}</td>
                    <td className="px-4 py-3 text-sm">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs whitespace-nowrap ${
                          log.success
                            ? "bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300"
                            : "bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300"
                        }`}
                      >
                        {log.success ? "ок" : "ошибка"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                      {log.duration_ms != null ? `${(log.duration_ms / 1000).toFixed(1)} c` : "—"}
                    </td>
                    <td className="px-4 py-3 text-xs max-w-md">
                      {log.success && log.link ? (
                        <a
                          href={log.link}
                          target="_blank"
                          rel="noreferrer"
                          className="text-blue-600 hover:underline truncate block"
                        >
                          {log.link}
                        </a>
                      ) : (
                        <span className="text-red-600 dark:text-red-400 line-clamp-2" title={log.error || ""}>
                          {log.error || "—"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {botLogs.length === 0 && !botLogLoading && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-gray-400 dark:text-gray-500">
                      История автоматического создания больше не ведётся. Готовые ссылки добавляются вручную в разделе
                      «Ссылки ВКС».
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {botLogLastPage > 1 && (
            <div className="flex items-center justify-between p-4 border-t border-gray-200 dark:border-gray-700">
              <button
                disabled={botLogPage <= 1}
                onClick={() => loadBotLog(botLogPage - 1)}
                className="px-3 py-1.5 text-sm rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 disabled:opacity-40"
              >
                <i className="fas fa-chevron-left mr-1"></i>Назад
              </button>
              <span className="text-sm text-gray-500 dark:text-gray-400">
                Стр. {botLogPage} из {botLogLastPage}
              </span>
              <button
                disabled={botLogPage >= botLogLastPage}
                onClick={() => loadBotLog(botLogPage + 1)}
                className="px-3 py-1.5 text-sm rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 disabled:opacity-40"
              >
                Вперёд<i className="fas fa-chevron-right ml-1"></i>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Вкладка «Статус системы»: health-карточки + журнал ТВ + предпросмотр экрана */}
      {activeTab === "status" &&
        user.role === "admin" &&
        (() => {
          const svc = sysStatus?.services ?? {};
          const fmtUp = (s?: number | null) => {
            if (s == null) return "—";
            const d = Math.floor(s / 86400),
              h = Math.floor((s % 86400) / 3600),
              m = Math.floor((s % 3600) / 60);
            return (d ? `${d}д ` : "") + `${h}ч ${m}м`;
          };
          const pill = (ok: boolean, text: string) => (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${ok ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"}`}
            >
              <i className={`fas ${ok ? "fa-check-circle" : "fa-exclamation-circle"}`}></i>
              {text}
            </span>
          );
          return (
            <div className="space-y-4">
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-bold text-gray-800 dark:text-gray-100">
                    <i className="fas fa-heartbeat text-rose-500 mr-2"></i>Статус системы
                  </h3>
                  <button
                    onClick={loadSystemStatus}
                    disabled={sysLoading}
                    className="px-3 py-1.5 text-sm bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-lg text-gray-700 dark:text-gray-200"
                  >
                    <i className={`fas fa-sync-alt mr-1 ${sysLoading ? "fa-spin" : ""}`}></i>Обновить
                  </button>
                </div>
                {!sysStatus ? (
                  <p className="text-sm text-gray-500">
                    {sysLoading ? "Загрузка…" : "Нет данных (проверьте, что бэкенд обновлён)"}
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                      <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                        <p className="text-xs text-gray-500 mb-1">Время сервера</p>
                        <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                          {sysStatus.server_time ? new Date(sysStatus.server_time).toLocaleString("ru-RU") : "—"}
                        </p>
                        <p className="text-xs text-gray-400">{sysStatus.timezone}</p>
                      </div>
                      <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                        <p className="text-xs text-gray-500 mb-1">PHP / uptime</p>
                        <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                          {sysStatus.php?.version ?? "—"}
                        </p>
                        <p className="text-xs text-gray-400">{fmtUp(sysStatus.php?.uptime_s)}</p>
                      </div>
                      <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                        <p className="text-xs text-gray-500 mb-1">MySQL</p>
                        {pill(!!svc.mysql?.ok, svc.mysql?.ok ? `OK · ${svc.mysql.size_mb ?? "?"} МБ` : "Ошибка")}
                      </div>
                      <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                        <p className="text-xs text-gray-500 mb-1">Кэш</p>
                        {pill(
                          !!svc.cache?.ok,
                          svc.cache?.ok ? `OK · ${svc.cache.driver}` : String(svc.cache?.error ?? "Ошибка").slice(0, 24)
                        )}
                      </div>
                      <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                        <p className="text-xs text-gray-500 mb-1">Queue-worker</p>
                        {pill(
                          !!svc.queue_worker?.ok,
                          svc.queue_worker?.ok
                            ? `OK · heartbeat ${svc.queue_worker.heartbeat_age_s ?? "?"} с`
                            : svc.queue_worker?.heartbeat_age_s == null
                              ? "Нет heartbeat"
                              : `Молчит ${svc.queue_worker.heartbeat_age_s} с`
                        )}
                      </div>
                      <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                        <p className="text-xs text-gray-500 mb-1">Очередь</p>
                        {pill(
                          !!svc.queue?.ok,
                          svc.queue?.ok
                            ? `${svc.queue.pending ?? 0} в ожидании · ${svc.queue.failed_24h ?? 0} ошибок/24ч`
                            : "Ошибка"
                        )}
                      </div>
                      <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                        <p className="text-xs text-gray-500 mb-1">Планировщик</p>
                        {pill(
                          !!svc.scheduler?.ok,
                          svc.scheduler?.ok
                            ? `Активен · цикл ${svc.scheduler.cron_age_s ?? "?"} с назад`
                            : svc.scheduler?.emergency_heartbeat
                              ? "Жив (аварийный heartbeat web-процесса)"
                              : svc.scheduler?.cron_age_s == null
                                ? "Ещё не запускался"
                                : `Молчит ${Math.round(svc.scheduler.cron_age_s / 60)} мин`
                        )}
                      </div>
                      <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                        <p className="text-xs text-gray-500 mb-1">Резервные копии БД</p>
                        {pill(
                          !!sysStatus.backup?.ok,
                          sysStatus.backup?.ok
                            ? `Проверена · ${sysStatus.backup.age_hours ?? "?"} ч назад`
                            : "Нет свежей проверенной копии"
                        )}
                        <p className="text-[11px] text-gray-400 mt-1">
                          {sysStatus.backup?.count ?? 0} копий · {sysStatus.backup?.size_mb ?? "—"} МБ
                        </p>
                      </div>
                    </div>
                    <p className="text-xs text-gray-500 mb-2">
                      <i className="fas fa-tv mr-1"></i>Живые экраны ТВ (за 15 мин):{" "}
                      {sysStatus.tv_screens?.length
                        ? sysStatus.tv_screens.map((s) => s.room).join(", ")
                        : "нет подключённых экранов"}
                    </p>
                  </>
                )}
              </div>

              <FailedJobsPanel />

              {/* Журнал посещаемости экранов ТВ */}
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm overflow-hidden">
                <div className="p-4 border-b border-gray-200 dark:border-gray-700">
                  <h3 className="font-bold text-gray-800 dark:text-gray-100">
                    <i className="fas fa-history text-blue-600 mr-2"></i>Журнал посещаемости ТВ (7 дней)
                  </h3>
                </div>
                {tvViews.length === 0 ? (
                  <p className="p-4 text-sm text-gray-500">
                    Записей нет — экраны ещё не опрашивали API после обновления.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50 dark:bg-gray-700/50 text-left">
                        <tr>
                          <th className="px-4 py-2 font-medium text-gray-500">Зал</th>
                          <th className="px-4 py-2 font-medium text-gray-500">IP</th>
                          <th className="px-4 py-2 font-medium text-gray-500">Подключился</th>
                          <th className="px-4 py-2 font-medium text-gray-500">Последний сигнал</th>
                          <th className="px-4 py-2 font-medium text-gray-500">Длит., мин</th>
                          <th className="px-4 py-2 font-medium text-gray-500">Статус</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tvViews.slice(0, 30).map((r) => (
                          <tr key={r.id} className="border-t border-gray-100 dark:border-gray-700">
                            <td className="px-4 py-2 text-gray-800 dark:text-gray-100">{r.room}</td>
                            <td className="px-4 py-2 text-gray-500">{r.ip ?? "—"}</td>
                            <td className="px-4 py-2 text-gray-500">
                              {r.first_seen ? new Date(r.first_seen).toLocaleString("ru-RU") : "—"}
                            </td>
                            <td className="px-4 py-2 text-gray-500">
                              {r.last_seen ? new Date(r.last_seen).toLocaleString("ru-RU") : "—"}
                            </td>
                            <td className="px-4 py-2 text-gray-500">{r.duration_min ?? "—"}</td>
                            <td className="px-4 py-2">{r.online ? pill(true, "онлайн") : pill(false, "офлайн")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Предпросмотр экрана ТВ */}
              <TvScreenPreview />
            </div>
          );
        })()}

      {/* Password Reset Modal */}
      {showPasswordModal && passwordUserId && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
                  <i className="fas fa-key text-yellow-500"></i>
                  Смена пароля
                </h2>
                <button onClick={() => setShowPasswordModal(false)} className="text-gray-400 hover:text-gray-600">
                  <i className="fas fa-times text-xl"></i>
                </button>
              </div>

              <div className="mb-4 p-3 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-lg">
                <p className="text-sm text-yellow-700 dark:text-yellow-300">
                  <i className="fas fa-info-circle mr-1"></i>
                  Пользователь: <strong>{users.find((u) => Number(u.id) === Number(passwordUserId))?.name}</strong>
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Новый пароль *
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                    minLength={8}
                    placeholder="Минимум 8 символов"
                    autoFocus
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Подтвердите пароль *
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-lg focus:outline-none focus:border-blue-500"
                    placeholder="Повторите пароль"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-4 border-t dark:border-gray-600">
                  <button
                    onClick={() => setShowPasswordModal(false)}
                    className="px-4 py-2 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
                  >
                    Отмена
                  </button>
                  <button
                    onClick={handleResetPassword}
                    className="px-6 py-2 bg-yellow-600 text-white rounded-lg hover:bg-yellow-700 transition-colors"
                  >
                    <i className="fas fa-save mr-2"></i>Изменить пароль
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
