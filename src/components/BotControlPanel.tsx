import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Meeting } from "../types";
import { apiRequest } from "../api/client";

type AgentStatus = {
  browserOpen: boolean;
  authenticated: boolean;
  loginRequired: boolean;
  appReady: boolean;
  pageUrl: string | null;
  training: boolean;
  recordedActions: number;
  workflowReady: boolean;
  lastLink: string | null;
};

type AgentEvent = {
  id: number;
  type: string;
  message: string;
  timestamp: string;
  details?: Record<string, unknown>;
};

type WorkflowAction = {
  kind: "click" | "fill";
  semantic?: string;
  name?: string;
  label?: string;
  selector?: string;
};

interface BotControlPanelProps {
  meetings: Meeting[];
  onLinkSaved: (meeting: Meeting, link: string) => Promise<boolean>;
}

const DEFAULT_AGENT_URL = "http://127.0.0.1:4179";
const TOKEN_KEY = "bcs-salutejazz-agent-token";
const emptyStatus: AgentStatus = {
  browserOpen: false,
  authenticated: false,
  loginRequired: true,
  appReady: false,
  pageUrl: null,
  training: false,
  recordedActions: 0,
  workflowReady: false,
  lastLink: null,
};

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("ru-RU");
}

function safeAgentUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export default function BotControlPanel({ meetings, onLinkSaved }: BotControlPanelProps) {
  const [agentUrl, setAgentUrl] = useState(DEFAULT_AGENT_URL);
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) || "");
  const [status, setStatus] = useState<AgentStatus>(emptyStatus);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [workflowActions, setWorkflowActions] = useState<WorkflowAction[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [agentHistory, setAgentHistory] = useState<any[]>([]);
  const [agentHistoryError, setAgentHistoryError] = useState("");
  const persistedCursor = useRef({ agentId: "", eventId: 0 });
  const [historyError, setHistoryError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [generatedLink, setGeneratedLink] = useState("");
  const [generatedInviteText, setGeneratedInviteText] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);

  const candidates = useMemo(
    () =>
      meetings
        .filter((meeting) => !meeting.link && !["cancelled", "completed"].includes(meeting.status))
        .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`)),
    [meetings]
  );

  useEffect(() => {
    if (!selectedId || !candidates.some((meeting) => String(meeting.id) === selectedId)) {
      setSelectedId(candidates[0] ? String(candidates[0].id) : "");
    }
  }, [candidates, selectedId]);

  const selectedMeeting = candidates.find((meeting) => String(meeting.id) === selectedId);

  const agentCall = useCallback(
    async (path: string, method: "GET" | "POST" = "GET", body?: unknown) => {
      if (!token.trim()) throw new Error("Введите локальный BOT_TOKEN из файла salutejazz-bot/.env.");
      const endpoint = new URL(safeAgentUrl(agentUrl));
      if (
        !["http:", "https:"].includes(endpoint.protocol) ||
        !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)
      ) {
        throw new Error(
          "Из соображений безопасности адрес агента должен указывать на этот компьютер (localhost или 127.0.0.1)."
        );
      }
      let response: Response;
      try {
        response = await fetch(`${endpoint.origin}/api${path}`, {
          method,
          mode: "cors",
          credentials: "omit",
          cache: "no-store",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "x-bcs-agent-token": token.trim(),
          },
          ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
        });
      } catch {
        throw new Error(
          `Не удалось открыть локальный агент ${endpoint.origin}. Проверь, что окно PowerShell с ботом запущено, адрес доступен на этом компьютере, а домен BCS указан в BOT_ALLOWED_ORIGINS файла salutejazz-bot/.env. Для проверки открой ${endpoint.origin}/healthz.`
        );
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || `Локальный агент ответил HTTP ${response.status}.`);
      }
      return data;
    },
    [agentUrl, token]
  );

  const refresh = useCallback(async () => {
    try {
      const [nextStatus, nextEvents, nextWorkflow] = await Promise.all([
        agentCall("/status"),
        agentCall("/events"),
        agentCall("/workflow"),
      ]);
      setStatus(nextStatus);
      const incomingEvents = Array.isArray(nextEvents.events) ? nextEvents.events : [];
      setEvents(incomingEvents);
      setWorkflowActions(Array.isArray(nextWorkflow.actions) ? nextWorkflow.actions : []);
      if (typeof nextEvents.agentId === "string" && nextEvents.agentId) {
        if (persistedCursor.current.agentId !== nextEvents.agentId) {
          persistedCursor.current = { agentId: nextEvents.agentId, eventId: 0 };
        }
        const freshEvents = incomingEvents.filter((event: AgentEvent) => event.id > persistedCursor.current.eventId);
        if (freshEvents.length) {
          try {
            await apiRequest("/admin/bot-agent-events", {
              method: "POST",
              body: JSON.stringify({
                agent_id: nextEvents.agentId,
                events: freshEvents.map((event: AgentEvent) => ({
                  id: event.id,
                  type: event.type,
                  message: event.message,
                  timestamp: event.timestamp,
                })),
              }),
            });
            persistedCursor.current.eventId = Math.max(...freshEvents.map((event: AgentEvent) => event.id));
            setAgentHistoryError("");
          } catch (persistError) {
            setAgentHistoryError(
              persistError instanceof Error ? persistError.message : "Не удалось сохранить события в журнал BCS."
            );
          }
        }
      }
      setConnected(true);
      setError("");
    } catch (reason) {
      setConnected(false);
      setError(reason instanceof Error ? reason.message : "Не удалось связаться с локальным ботом.");
    }
  }, [agentCall]);

  const refreshAgentHistory = useCallback(async () => {
    try {
      const response = await apiRequest("/admin/bot-agent-events?per_page=100");
      setAgentHistory(Array.isArray(response?.data) ? response.data : []);
      setAgentHistoryError("");
    } catch (reason) {
      setAgentHistoryError(
        reason instanceof Error ? reason.message : "Не удалось загрузить сохранённый журнал действий бота."
      );
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const response = await apiRequest("/admin/bot-log?per_page=15");
      setHistory(Array.isArray(response?.data) ? response.data : []);
      setHistoryError("");
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : "Не удалось загрузить историю бота из BCS.");
    }
  }, []);

  useEffect(() => {
    if (!token.trim()) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => window.clearInterval(timer);
  }, [token, refresh]);

  useEffect(() => {
    void refreshHistory();
    void refreshAgentHistory();
    const timer = window.setInterval(() => void refreshAgentHistory(), 10000);
    return () => window.clearInterval(timer);
  }, [refreshHistory, refreshAgentHistory]);

  const runAgentAction = async (path: string, successMessage: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await agentCall(path, "POST");
      setMessage(result.message || successMessage);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Команда боту не выполнена.");
    } finally {
      setBusy(false);
    }
  };

  const saveAttempt = async (payload: Record<string, unknown>) => {
    try {
      await apiRequest("/admin/bot-log", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      await refreshHistory();
    } catch (reason) {
      console.warn("Не удалось сохранить запись о работе локального бота:", reason);
    }
  };

  const createLink = async () => {
    if (!selectedMeeting) {
      setError("Нет встречи без ссылки. Сначала создайте встречу в расписании.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("Бот выполняет записанный сценарий SaluteJazz…");
    setGeneratedLink("");
    setGeneratedInviteText("");
    const started = Date.now();
    try {
      const result = await agentCall("/meeting/create", "POST", {
        title: selectedMeeting.title,
        description: selectedMeeting.description || "",
        date: String(selectedMeeting.date || "").slice(0, 10),
        start_time: String(selectedMeeting.startTime || "").slice(0, 5),
        end_time: String(selectedMeeting.endTime || "").slice(0, 5),
      });
      const link = String(result.link || "");
      if (!/^https:\/\/([a-z0-9-]+\.)?salutejazz\.ru\//i.test(link)) {
        throw new Error("Агент вернул ссылку не с домена SaluteJazz. Ссылка не сохранена.");
      }
      setGeneratedLink(link);
      setGeneratedInviteText(String(result.inviteText || ""));
      const saved = await onLinkSaved(selectedMeeting, link);
      await saveAttempt({
        meeting_id: Number(selectedMeeting.id),
        action: "create",
        trigger: "manual",
        success: saved,
        link,
        error: saved ? null : "Ссылка создана ботом, но BCS не подтвердил её сохранение.",
        duration_ms: Date.now() - started,
      });
      setMessage(
        saved
          ? `Бот создал ссылку и сохранил её в карточке «${selectedMeeting.title}».`
          : "Бот создал ссылку, но сохранить её в BCS не удалось. Скопируйте ссылку ниже и добавьте вручную."
      );
      await refresh();
    } catch (reason) {
      const text = reason instanceof Error ? reason.message : "Не удалось создать ссылку.";
      setError(text);
      await saveAttempt({
        meeting_id: Number(selectedMeeting.id),
        action: "create",
        trigger: "manual",
        success: false,
        link: null,
        error: text.slice(0, 4000),
        duration_ms: Date.now() - started,
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const updateToken = (value: string) => {
    setToken(value);
    if (value) sessionStorage.setItem(TOKEN_KEY, value);
    else sessionStorage.removeItem(TOKEN_KEY);
  };

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-5 dark:border-blue-900 dark:bg-blue-950/30">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-gray-900 dark:text-white">
              <i className="fas fa-robot mr-2 text-blue-600"></i>Браузерный бот SaluteJazz
            </h3>
            <p className="mt-1 max-w-3xl text-sm text-gray-600 dark:text-gray-300">
              Бот открывает отдельный браузер SaluteJazz, повторяет записанный сценарий и читает адрес, код и пароль
              непосредственно из окна «Пригласить участников». Пароль аккаунта и коды подтверждения вводятся только
              вручную.
            </p>
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Перед подключением запусти агент в отдельном PowerShell: <code>cd D:\server\BCS\salutejazz-bot</code>,
              затем
              <code>powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1</code>.
            </p>
          </div>
          <button
            onClick={() => void refresh()}
            disabled={busy || !token.trim()}
            className="rounded-lg border border-blue-300 px-3 py-2 text-sm dark:border-blue-800"
          >
            <i className="fas fa-sync-alt mr-1"></i>Проверить связь
          </button>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
            Адрес локального агента
            <input
              value={agentUrl}
              onChange={(event) => setAgentUrl(event.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </label>
          <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
            Локальный BOT_TOKEN
            <input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => updateToken(event.target.value)}
              placeholder="Вставь токен из salutejazz-bot/.env"
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </label>
        </div>

        {error && (
          <p className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
            <b>Проблема связи с ботом:</b> {error}
          </p>
        )}

        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-lg bg-white p-3 dark:bg-gray-900">
            <div className="text-xs text-gray-500">Связь с агентом</div>
            <div className={`mt-1 font-semibold ${connected ? "text-green-600" : "text-red-600"}`}>
              {connected ? "Подключён" : "Нет связи"}
            </div>
          </div>
          <div className="rounded-lg bg-white p-3 dark:bg-gray-900">
            <div className="text-xs text-gray-500">Браузер SaluteJazz</div>
            <div className="mt-1 font-semibold">{status.browserOpen ? "Открыт" : "Закрыт"}</div>
          </div>
          <div className="rounded-lg bg-white p-3 dark:bg-gray-900">
            <div className="text-xs text-gray-500">Авторизация SaluteJazz</div>
            <div className={`mt-1 font-semibold ${status.authenticated ? "text-green-600" : "text-amber-600"}`}>
              {status.authenticated
                ? "Приложение загружено"
                : status.browserOpen && status.loginRequired
                  ? "Требуется вход"
                  : status.browserOpen
                    ? "Ожидание приложения"
                    : "Не проверена"}
            </div>
          </div>
          <div className="rounded-lg bg-white p-3 dark:bg-gray-900">
            <div className="text-xs text-gray-500">Обучение</div>
            <div className="mt-1 font-semibold">
              {status.training
                ? "Запись шагов идёт"
                : status.workflowReady
                  ? `Сценарий готов · ${status.recordedActions} шагов`
                  : "Не обучен"}
            </div>
          </div>
          <div className="rounded-lg bg-white p-3 dark:bg-gray-900">
            <div className="text-xs text-gray-500">Последняя ссылка</div>
            <div className="mt-1 truncate font-semibold">{status.lastLink ? "Получена" : "Пока нет"}</div>
          </div>
        </div>

        {status.pageUrl && (
          <p className="mt-3 break-all text-xs text-gray-500 dark:text-gray-400">
            Открытая страница браузера: {status.pageUrl}
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={() => void runAgentAction("/browser/open", "Браузер SaluteJazz открыт. Войди в аккаунт вручную.")}
            disabled={busy || !connected}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <i className="fas fa-window-maximize mr-2"></i>Открыть SaluteJazz
          </button>
          <button
            onClick={() => void runAgentAction("/training/start", "Обучение начато.")}
            disabled={busy || !connected || !status.browserOpen || !status.authenticated || status.training}
            className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <i className="fas fa-graduation-cap mr-2"></i>Начать обучение
          </button>
          <button
            onClick={() => void runAgentAction("/training/stop", "Сценарий обучения сохранён.")}
            disabled={busy || !connected || !status.training}
            className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <i className="fas fa-save mr-2"></i>Завершить и сохранить обучение
          </button>
        </div>
        <p className="mt-3 text-xs text-gray-600 dark:text-gray-400">
          Обучение: войди в SaluteJazz, нажми «Начать обучение», затем покажи полный путь от списка встреч до окна
          «Пригласить участников» и нажми «Скопировать приглашение». Поля даты и времени в окне приглашения не нужны:
          бот считывает значения из полей адреса, кода и пароля SaluteJazz. Содержимое этих полей не попадает в журнал.
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-xl border bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
          <h4 className="font-bold text-gray-900 dark:text-white">Создание ссылки для встречи BCS</h4>
          <p className="mt-1 text-sm text-gray-500">
            Выбери встречу без ссылки. Бот выполнит сохранённый сценарий SaluteJazz, прочитает адрес из окна приглашения
            и сохранит ссылку в карточке BCS. Дата и время остаются данными расписания BCS.
          </p>
          <select
            value={selectedId}
            onChange={(event) => setSelectedId(event.target.value)}
            className="mt-3 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-gray-900"
          >
            <option value="">Выбери встречу без ссылки</option>
            {candidates.map((meeting) => (
              <option key={meeting.id} value={meeting.id}>
                {meeting.date} · {meeting.startTime} · {meeting.title}
              </option>
            ))}
          </select>
          <button
            onClick={() => void createLink()}
            disabled={busy || !connected || !status.authenticated || !status.workflowReady || !selectedMeeting}
            className="mt-3 w-full rounded-lg bg-green-600 px-4 py-3 font-semibold text-white disabled:opacity-50"
          >
            {busy ? (
              <>
                <i className="fas fa-spinner fa-spin mr-2"></i>Бот работает…
              </>
            ) : (
              <>
                <i className="fas fa-magic mr-2"></i>Создать ссылку ботом и сохранить в BCS
              </>
            )}
          </button>
          {generatedLink && (
            <div className="mt-3 rounded-lg border border-green-300 bg-green-50 p-3 dark:border-green-900 dark:bg-green-950/30">
              <div className="text-sm font-semibold text-green-800 dark:text-green-300">Ссылка получена</div>
              <a
                href={generatedLink}
                target="_blank"
                rel="noreferrer"
                className="mt-1 block break-all text-sm text-blue-700 underline dark:text-blue-300"
              >
                {generatedLink}
              </a>
              {generatedInviteText && (
                <div className="mt-3 rounded-md border bg-white p-3 text-sm whitespace-pre-wrap break-words text-gray-800 dark:bg-gray-900 dark:text-gray-100">
                  <div className="mb-1 font-semibold">Приглашение SaluteJazz</div>
                  {generatedInviteText}
                </div>
              )}
              <button
                onClick={() => void navigator.clipboard.writeText(generatedInviteText || generatedLink)}
                className="mt-2 rounded-md border px-3 py-1.5 text-xs"
              >
                {generatedInviteText ? "Копировать приглашение целиком" : "Копировать ссылку"}
              </button>
            </div>
          )}
          {message && (
            <p className="mt-3 rounded-lg bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950/30 dark:text-green-300">
              {message}
            </p>
          )}
          {error && (
            <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </p>
          )}
        </div>

        <div className="rounded-xl border bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
          <h4 className="font-bold text-gray-900 dark:text-white">Что бот выучил</h4>
          {workflowActions.length ? (
            <ol className="mt-3 max-h-64 space-y-2 overflow-auto text-sm">
              {workflowActions.map((action, index) => (
                <li key={index} className="flex gap-2 border-b border-gray-100 pb-2 dark:border-gray-700">
                  <span className="font-mono text-gray-400">{index + 1}.</span>
                  <span>
                    <b>{action.kind === "fill" ? "Поле" : "Кнопка"}</b> ·{" "}
                    {action.semantic || action.name || action.label || action.selector || "элемент интерфейса"}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-gray-500">
              После обучения здесь появится список записанных действий. Содержимое полей и пароли не отображаются.
            </p>
          )}
        </div>
      </div>

      <div className="rounded-xl border bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-bold text-gray-900 dark:text-white">Журнал работы бота — шаги в реальном времени</h4>
          <span className="text-xs text-gray-500">Обновление каждые 2,5 секунды</span>
        </div>
        {events.length ? (
          <ol className="mt-3 max-h-80 space-y-2 overflow-auto">
            {[...events].reverse().map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-start gap-2 border-b border-gray-100 pb-2 text-sm dark:border-gray-700"
              >
                <span className="whitespace-nowrap text-xs text-gray-400">{formatTime(event.timestamp)}</span>
                <span className="font-semibold">{event.message}</span>
                {typeof event.details?.link === "string" && (
                  <a
                    className="basis-full break-all text-blue-600 underline"
                    href={event.details.link}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {event.details.link}
                  </a>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-3 text-sm text-gray-500">Пока нет событий. Подключи агента и открой браузер.</p>
        )}
      </div>

      <div className="rounded-xl border bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-bold text-gray-900 dark:text-white">Сохранённый журнал действий бота</h4>
          <button onClick={() => void refreshAgentHistory()} className="rounded-md border px-3 py-1.5 text-xs">
            Обновить журнал
          </button>
        </div>
        {agentHistoryError && <p className="mt-2 text-sm text-red-600">{agentHistoryError}</p>}
        {agentHistory.length ? (
          <ol className="mt-3 max-h-80 space-y-2 overflow-auto">
            {agentHistory.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap gap-2 border-b border-gray-100 pb-2 text-sm dark:border-gray-700"
              >
                <span className="whitespace-nowrap text-xs text-gray-400">{formatTime(event.occurred_at)}</span>
                <span className="font-semibold">{event.message}</span>
                <span className="text-xs text-gray-400">{event.type}</span>
              </li>
            ))}
          </ol>
        ) : !agentHistoryError ? (
          <p className="mt-3 text-sm text-gray-500">
            Сохранённых событий пока нет. Подключи локальный агент — события будут сохраняться в журнал BCS.
          </p>
        ) : null}
      </div>

      <div className="rounded-xl border bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-bold text-gray-900 dark:text-white">История созданных ссылок</h4>
          <button onClick={() => void refreshHistory()} className="rounded-md border px-3 py-1.5 text-xs">
            Обновить историю
          </button>
        </div>
        {historyError && <p className="mt-2 text-sm text-red-600">Ошибка загрузки истории: {historyError}</p>}
        {history.length ? (
          <div className="mt-3 space-y-3">
            {history.map((item) => (
              <div key={item.id} className="border-b border-gray-100 pb-3 text-sm dark:border-gray-700">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded px-2 py-1 text-xs ${item.success ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}
                  >
                    {item.success ? "Успешно" : "Ошибка"}
                  </span>
                  <span className="text-gray-500">{formatTime(item.created_at)}</span>
                  <span className="text-gray-500">{item.meeting?.title || `Встреча №${item.meeting_id ?? "—"}`}</span>
                  {item.duration_ms ? <span className="text-gray-500">{item.duration_ms} мс</span> : null}
                </div>
                {item.link && (
                  <a
                    href={item.link}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 block break-all text-blue-600 underline"
                  >
                    {item.link}
                  </a>
                )}
                {item.error && <p className="mt-1 text-red-600">{item.error}</p>}
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-sm text-gray-500">Сохранённых попыток пока нет.</p>
        )}
      </div>
    </section>
  );
}
