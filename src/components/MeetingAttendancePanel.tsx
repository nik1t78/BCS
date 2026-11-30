import React, { useEffect, useMemo, useState } from "react";
import { apiRequest, meetingAttendanceAPI } from "../api/client";
import { User } from "../types";

type AttendanceStatus = "attended" | "late" | "no_show" | "excused";

interface AttendanceRow {
  user_id: number;
  name: string;
  status: AttendanceStatus | null;
  note: string | null;
  updated_at: string | null;
  updated_by: string | null;
}


interface ReadinessCheck {
  key: string;
  label: string;
  status: "passed" | "warning" | "blocked";
  required: boolean;
  message: string;
}

interface ReadinessResult {
  ready: boolean;
  score: number;
  total: number;
  checks: ReadinessCheck[];
}

interface Props {
  meetingId: string;
  organizerId: string;
  participantIds: string[];
  user: User;
}

const STATUS_LABELS: Record<AttendanceStatus, string> = {
  attended: "Присутствовал",
  late: "Опоздал",
  no_show: "Не явился",
  excused: "Уважительная причина",
};

// prettier-ignore
export default function MeetingAttendancePanel({ meetingId, organizerId, participantIds, user }: Props) {
  const canManage = Number(organizerId) === Number(user.id) || user.role === "admin" || user.role === "moderator";
  const isParticipant = useMemo(
    () => participantIds.some((id) => Number(id) === Number(user.id)),
    [participantIds, user.id]
  );
  const canView = canManage || isParticipant;
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [draft, setDraft] = useState<Record<number, { status: AttendanceStatus | ""; note: string }>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [readiness, setReadiness] = useState<ReadinessResult | null>(null);
  const [readinessError, setReadinessError] = useState("");

  useEffect(() => {
    let active = true;
    if (!canView) return;
    setLoading(true);
    meetingAttendanceAPI
      .get(meetingId)
      .then((response) => {
        if (!active) return;
        const data = (Array.isArray(response?.data) ? response.data : []) as AttendanceRow[];
        setRows(data);
        setDraft(
          Object.fromEntries(data.map((row) => [row.user_id, { status: row.status || "", note: row.note || "" }]))
        );
      })
      .catch((requestError: any) => {
        if (active) setError(requestError?.message || "Не удалось загрузить посещаемость");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [meetingId, canView]);


  useEffect(() => {
    let active = true;
    if (!canView) return;
    apiRequest(`/meetings/${meetingId}/readiness`)
      .then((response) => {
        if (active) setReadiness((response?.data || null) as ReadinessResult | null);
      })
      .catch((requestError: any) => {
        if (active) setReadinessError(requestError?.message || "Не удалось проверить готовность ВКС");
      });
    return () => {
      active = false;
    };
  }, [meetingId, canView]);

  const save = async () => {
    const records = Object.entries(draft)
      .filter(([, value]) => value.status)
      .map(([id, value]) => ({
        user_id: Number(id),
        status: value.status as AttendanceStatus,
        note: value.note.trim() || undefined,
      }));
    if (records.length === 0) {
      setError("Сначала отметьте статус хотя бы одного участника.");
      return;
    }

    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await meetingAttendanceAPI.save(meetingId, records);
      const response = await meetingAttendanceAPI.get(meetingId);
      const data = (Array.isArray(response?.data) ? response.data : []) as AttendanceRow[];
      setRows(data);
      setDraft(
        Object.fromEntries(data.map((row) => [row.user_id, { status: row.status || "", note: row.note || "" }]))
      );
      setSaved(true);
    } catch (requestError: any) {
      setError(requestError?.message || "Не удалось сохранить посещаемость");
    } finally {
      setSaving(false);
    }
  };

  if (!canView) return null;

  return (
    <section className="mt-4 border-t border-gray-200 dark:border-gray-700 pt-3 space-y-3">

      <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
            <i className="fas fa-clipboard-check text-indigo-500 mr-1.5" aria-hidden="true"></i>
            Готовность ВКС
          </h4>
          {readiness && (
            <span className={`text-xs font-semibold ${readiness.ready ? "text-green-600" : "text-red-600"}`}>
              {readiness.ready ? "Готова" : "Не готова"} · {readiness.score}%
            </span>
          )}
        </div>
        {readinessError && <p role="alert" className="text-xs text-amber-600">{readinessError}</p>}
        {!readiness && !readinessError && <p className="text-xs text-gray-400">Проверка готовности…</p>}
        {readiness && (
          <ul className="space-y-1.5">
            {readiness.checks.map((check) => (
              <li key={check.key} className="flex items-start gap-2 text-xs">
                <i
                  className={`fas ${check.status === "passed" ? "fa-check-circle text-green-600" : check.status === "blocked" ? "fa-times-circle text-red-600" : "fa-exclamation-triangle text-amber-600"} mt-0.5`}
                  aria-hidden="true"
                ></i>
                <span className="min-w-0">
                  <span className="font-medium text-gray-700 dark:text-gray-200">{check.label}</span>
                  {check.status !== "passed" && <span className="block text-gray-500 dark:text-gray-400">{check.message}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
          <i className="fas fa-user-check text-indigo-500 mr-1.5"></i>Фактическое присутствие
        </h4>
        {canManage && <span className="text-xs text-gray-500">Отметки сохраняются в истории встречи</span>}
      </div>

      {loading ? (
        <p className="text-xs text-gray-400">Загрузка отметок…</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-gray-400">Список участников пуст.</p>
      ) : (
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {rows.map((row) => {
            const value = draft[row.user_id] || { status: "", note: "" };
            return (
              <div key={row.user_id} className="rounded-lg bg-gray-50 dark:bg-gray-800/70 p-2 space-y-1">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:justify-between">
                  <span className="text-xs font-medium text-gray-700 dark:text-gray-200">{row.name}</span>
                  {canManage ? (
                    <select
                      value={value.status}
                      onChange={(event) => {
                        setSaved(false);
                        setDraft((current) => ({
                          ...current,
                          [row.user_id]: {
                            ...(current[row.user_id] || { status: "", note: "" }),
                            status: event.target.value as AttendanceStatus | "",
                          },
                        }));
                      }}
                      className="rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-700 px-2 py-1 text-xs"
                    >
                      <option value="">Не отмечено</option>
                      <option value="attended">Присутствовал</option>
                      <option value="late">Опоздал</option>
                      <option value="no_show">Не явился</option>
                      <option value="excused">Отсутствовал по уважительной причине</option>
                    </select>
                  ) : (
                    <span className="text-xs text-gray-500">
                      {row.status ? STATUS_LABELS[row.status] : "Не отмечено"}
                    </span>
                  )}
                </div>

                {canManage && (
                  <input
                    value={value.note}
                    maxLength={500}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        [row.user_id]: {
                          ...(current[row.user_id] || { status: "", note: "" }),
                          note: event.target.value,
                        },
                      }))
                    }
                    placeholder="Комментарий (необязательно)"
                    className="w-full rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-700 px-2 py-1 text-xs"
                  />
                )}
                {row.updated_at && (
                  <p className="text-[11px] text-gray-400">
                    Последняя отметка: {row.updated_by || "ответственный"} ·{" "}
                    {new Date(row.updated_at).toLocaleString("ru-RU")}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {saved && <p className="text-xs text-green-600">Посещаемость сохранена и добавлена в историю встречи.</p>}
      {canManage && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={save}
            disabled={saving || loading}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving ? "Сохранение…" : "Сохранить посещаемость"}
          </button>
        </div>
      )}
    </section>
  );
}
