import React, { useState, useEffect, useCallback } from "react";
import { Meeting, User, RsvpData, RsvpResponse } from "../types";
import { getMeetingRsvp, respondRsvp } from "../store-api";
import { meetingAttendanceAPI, rsvpAPI } from "../api/client";

const OPTIONS: { value: RsvpResponse; label: string; icon: string; activeCls: string }[] = [
  { value: "yes", label: "Приду", icon: "fa-check", activeCls: "bg-green-600 text-white border-green-600" },
  { value: "maybe", label: "Под вопросом", icon: "fa-question", activeCls: "bg-amber-500 text-white border-amber-500" },
  { value: "no", label: "Не приду", icon: "fa-times", activeCls: "bg-red-600 text-white border-red-600" },
];

interface Props {
  meeting: Meeting;
  user: User;
}

/**
 * RSVP-блок модалки просмотра встречи:
 * — участник видит 3 кнопки ответа (приду / под вопросом / не приду);
 * — организатор видит сводку и список ответов участников.
 */
export default function MeetingRsvp({ meeting, user }: Props) {
  const [data, setData] = useState<RsvpData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [attendance, setAttendance] = useState<any[]>([]);
  const [attendanceDraft, setAttendanceDraft] = useState<Record<number, { status: string; note: string }>>({});
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [attendanceSaving, setAttendanceSaving] = useState(false);
  const [attendanceError, setAttendanceError] = useState("");
  const [attendanceSaved, setAttendanceSaved] = useState(false);

  const isOrganizer = Number(meeting.organizerId) === Number(user.id);
  const canExport = isOrganizer || user.role === "admin";
  const canManageAttendance = isOrganizer || user.role === "admin" || user.role === "moderator";
  const isParticipant = (meeting.participants ?? []).some((p) => Number(p) === Number(user.id));
  const canRespond = !isOrganizer && isParticipant && meeting.status !== "cancelled" && meeting.status !== "completed";

  const load = useCallback(async () => {
    if (!isOrganizer && !isParticipant) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setData(await getMeetingRsvp(meeting.id));
    setLoading(false);
  }, [meeting.id, isOrganizer, isParticipant, canManageAttendance]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let active = true;
    if (!isOrganizer && !isParticipant && !canManageAttendance) return;
    setAttendanceLoading(true);
    meetingAttendanceAPI
      .get(meeting.id)
      .then((response) => {
        if (!active) return;
        const rows = Array.isArray(response?.data) ? response.data : [];
        setAttendance(rows);
        setAttendanceDraft(
          Object.fromEntries(
            rows.map((row: any) => [
              Number(row.user_id),
              { status: row.status || "", note: row.note || "" },
            ])
          )
        );
      })
      .catch((error) => {
        if (active) setAttendanceError(error?.message || "Не удалось загрузить посещаемость");
      })
      .finally(() => {
        if (active) setAttendanceLoading(false);
      });
    return () => {
      active = false;
    };
  }, [meeting.id, isOrganizer, isParticipant]);

  const handleRespond = async (response: RsvpResponse) => {
    setSaving(true);
    const ok = await respondRsvp(meeting.id, response);
    setSaving(false);
    if (ok) setData(await getMeetingRsvp(meeting.id));
  };

  const handleAttendanceSave = async () => {
    const records = Object.entries(attendanceDraft)
      .filter(([, value]) => value.status)
      .map(([userId, value]) => ({
        user_id: Number(userId),
        status: value.status,
        note: value.note.trim() || undefined,
      }));
    if (records.length === 0) {
      setAttendanceError("Сначала отметьте статус хотя бы одного участника.");
      return;
    }
    setAttendanceSaving(true);
    setAttendanceError("");
    setAttendanceSaved(false);
    try {
      const response = await meetingAttendanceAPI.save(meeting.id, records);
      const refreshed = await meetingAttendanceAPI.get(meeting.id);
      setAttendance(Array.isArray(refreshed?.data) ? refreshed.data : []);
      setAttendanceDraft(
        Object.fromEntries(
          (Array.isArray(refreshed?.data) ? refreshed.data : []).map((row: any) => [
            Number(row.user_id),
            { status: row.status || "", note: row.note || "" },
          ])
        )
      );
      setAttendanceSaved(true);
    } catch (error: any) {
      setAttendanceError(error?.message || "Не удалось сохранить посещаемость");
    } finally {
      setAttendanceSaving(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setExportError("");
    try {
      const blob = await rsvpAPI.exportCsv(meeting.id);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `meeting-${meeting.id}-rsvp.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error("RSVP export failed:", error);
      setExportError("Не удалось выгрузить список. Проверьте права доступа и повторите попытку.");
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="text-xs text-gray-400 py-2">
        <i className="fas fa-spinner fa-spin mr-1"></i>Загрузка RSVP…
      </div>
    );
  }
  if (!isOrganizer && !isParticipant && !canManageAttendance) return null;

  const myResponse = data?.myResponse ?? null;
  const summary = data?.summary;

  return (
    <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3 space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
          <i className="fas fa-hand-paper text-blue-500 mr-1.5"></i>Подтверждение участия (RSVP)
        </h4>
        {summary && (
          <span className="text-xs text-gray-500 dark:text-gray-400">
            <span className="text-green-600 font-medium">✓ {summary.yes}</span>
            {" · "}
            <span className="text-amber-600 font-medium">? {summary.maybe}</span>
            {" · "}
            <span className="text-red-600 font-medium">✗ {summary.no}</span>
            {" · "}
            <span>не ответили {summary.pending}</span>
          </span>
        )}
      </div>

      {canRespond && (
        <div className="flex flex-wrap gap-2">
          {OPTIONS.map((opt) => {
            const active = myResponse === opt.value;
            return (
              <button
                key={opt.value}
                disabled={saving}
                onClick={() => handleRespond(opt.value)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors disabled:opacity-50 ${
                  active
                    ? opt.activeCls
                    : "border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                }`}
              >
                <i className={`fas ${opt.icon} mr-1`}></i>
                {opt.label}
              </button>
            );
          })}
          {myResponse && <span className="text-xs text-gray-400 self-center">ответ можно изменить</span>}
        </div>
      )}

      {isOrganizer && (
        <div className="space-y-2">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50"
            >
              <i className={`fas ${exporting ? "fa-spinner fa-spin" : "fa-file-csv"}`}></i>
              {exporting ? "Формирование CSV…" : "Скачать список участников (CSV)"}
            </button>
          </div>
          {exportError && (
            <p role="alert" className="text-xs text-red-600">
              {exportError}
            </p>
          )}
          <ul className="space-y-1 max-h-40 overflow-y-auto">
            {(data?.rsvps ?? []).length === 0 && (
              <li className="text-xs text-gray-400">Пока никто не ответил на приглашение.</li>
            )}
            {(data?.rsvps ?? []).map((r) => (
              <li key={r.userId} className="flex items-center justify-between text-xs">
                <span className="text-gray-700 dark:text-gray-200">{r.name || `Участник #${r.userId}`}</span>
                <span
                  className={
                    r.response === "yes" ? "text-green-600" : r.response === "no" ? "text-red-600" : "text-amber-600"
                  }
                >
                  <i
                    className={`fas ${r.response === "yes" ? "fa-check-circle" : r.response === "no" ? "fa-times-circle" : "fa-question-circle"} mr-1`}
                  ></i>
                  {r.response === "yes" ? "придёт" : r.response === "no" ? "не придёт" : "под вопросом"}
                </span>
              </li>
            ))}
            {summary && summary.pending > 0 && (
              <li className="text-xs text-gray-400 italic">+ {summary.pending} без ответа</li>
            )}
          </ul>
        </div>
      )}

      {(isOrganizer || isParticipant) && (
        <section className="mt-4 border-t border-gray-200 dark:border-gray-700 pt-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
              <i className="fas fa-user-check text-indigo-500 mr-1.5"></i>Фактическое присутствие
            </h4>
            {canManageAttendance && <span className="text-xs text-gray-500">Отметки сохраняются в истории встречи</span>}
          </div>
          {attendanceLoading ? (
            <p className="text-xs text-gray-400">Загрузка отметок…</p>
          ) : attendance.length === 0 ? (
            <p className="text-xs text-gray-400">Список участников пуст.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {attendance.map((row: any) => {
                const id = Number(row.user_id);
                const draft = attendanceDraft[id] || { status: "", note: "" };
                return (
                  <div key={id} className="rounded-lg bg-gray-50 dark:bg-gray-800/70 p-2 space-y-1">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:justify-between">
                      <span className="text-xs font-medium text-gray-700 dark:text-gray-200">{row.name}</span>
                      {canManageAttendance ? (
                        <select
                          value={draft.status}
                          onChange={(event) => {
                            setAttendanceSaved(false);
                            setAttendanceDraft((current) => ({
                              ...current,
                              [id]: { ...(current[id] || { status: "", note: "" }), status: event.target.value },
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
                          {
                            ({
                              attended: "Присутствовал",
                              late: "Опоздал",
                              no_show: "Не явился",
                              excused: "Уважительная причина",
                            } as Record<string, string>)[row.status] || "Не отмечено"
                          }
                        </span>
                      )}
                    </div>
                    {canManageAttendance && (
                      <input
                        value={draft.note}
                        maxLength={500}
                        onChange={(event) =>
                          setAttendanceDraft((current) => ({
                            ...current,
                            [id]: { ...(current[id] || { status: "", note: "" }), note: event.target.value },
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
          {attendanceError && (
            <p role="alert" className="text-xs text-red-600">
              {attendanceError}
            </p>
          )}
          {attendanceSaved && (
            <p className="text-xs text-green-600">
              Посещаемость сохранена и добавлена в историю встречи.
            </p>
          )}
          {(isOrganizer || user.role === "admin" || user.role === "moderator") && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleAttendanceSave}
                disabled={attendanceSaving || attendanceLoading}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {attendanceSaving ? "Сохранение…" : "Сохранить посещаемость"}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
