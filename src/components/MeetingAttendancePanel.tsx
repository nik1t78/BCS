import React, { useEffect, useState } from "react";
import { meetingAttendanceAPI } from "../api/client";
import { User } from "../types";

type Status = "attended" | "late" | "no_show" | "excused";
interface Row { user_id: number; name: string; status: Status | null; note: string | null; updated_at: string | null; updated_by: string | null; }
interface Props { meetingId: string; organizerId: string; participantIds: string[]; user: User; }

export default function MeetingAttendancePanel({ meetingId, organizerId, participantIds, user }: Props) {
  const canManage = Number(organizerId) === Number(user.id) || user.role === "admin" || user.role === "moderator";
  const canView = canManage || participantIds.some((id) => Number(id) === Number(user.id));
  const [rows, setRows] = useState<Row[]>([]);
  const [draft, setDraft] = useState<Record<number, { status: Status | ""; note: string }>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!canView) return;
    setLoading(true);
    meetingAttendanceAPI.get(meetingId).then((response: any) => {
      if (!active) return;
      const data = Array.isArray(response?.data) ? response.data as Row[] : [];
      setRows(data);
      setDraft(Object.fromEntries(data.map((row) => [row.user_id, { status: row.status || "", note: row.note || "" }])));
    }).catch((e: any) => {
      if (active) setError(e?.message || "Не удалось загрузить посещаемость");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [meetingId, canView]);

  if (!canView) return null;

  const save = async () => {
    const records = Object.entries(draft).filter(([, value]) => value.status).map(([id, value]) => ({
      user_id: Number(id), status: value.status as Status, note: value.note.trim() || undefined,
    }));
    if (!records.length) { setError("Отметьте статус хотя бы одного участника."); return; }
    setSaving(true); setError("");
    try {
      await meetingAttendanceAPI.save(meetingId, records);
      const response: any = await meetingAttendanceAPI.get(meetingId);
      const data = Array.isArray(response?.data) ? response.data as Row[] : [];
      setRows(data);
      setDraft(Object.fromEntries(data.map((row) => [row.user_id, { status: row.status || "", note: row.note || "" }])));
    } catch (e: any) { setError(e?.message || "Не удалось сохранить посещаемость"); }
    finally { setSaving(false); }
  };

  return <section className="mt-3 border-t border-gray-200 dark:border-gray-700 pt-3 space-y-2">
    <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">Фактическое присутствие</h4>
    {loading ? <p className="text-xs text-gray-400">Загрузка…</p> : rows.length === 0
      ? <p className="text-xs text-gray-400">У встречи пока нет участников.</p>
      : rows.map((row) => {
        const value = draft[row.user_id] || { status: "", note: "" };
        return <div key={row.user_id} className="rounded bg-gray-50 dark:bg-gray-800 p-2 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs">{row.name}</span>
            {canManage ? <select aria-label={`Статус посещаемости: ${row.name}`} value={value.status}
              onChange={(e) => setDraft((old) => ({ ...old, [row.user_id]: { ...value, status: e.target.value as Status | "" } }))}
              className="rounded border px-2 py-1 text-xs dark:bg-gray-700">
              <option value="">Не отмечено</option><option value="attended">Присутствовал</option>
              <option value="late">Опоздал</option><option value="no_show">Не явился</option>
              <option value="excused">Уважительная причина</option>
            </select> : <span className="text-xs text-gray-500">{({attended:"Присутствовал",late:"Опоздал",no_show:"Не явился",excused:"Уважительная причина"} as Record<string,string>)[row.status || ""] || "Не отмечено"}</span>}
          </div>
          {canManage && <input maxLength={500} value={value.note} placeholder="Комментарий (необязательно)"
            onChange={(e) => setDraft((old) => ({ ...old, [row.user_id]: { ...value, note: e.target.value } }))}
            className="w-full rounded border px-2 py-1 text-xs dark:bg-gray-700" />}
          {row.updated_at && <p className="text-[11px] text-gray-400">Отметил: {row.updated_by || "ответственный"} · {new Date(row.updated_at).toLocaleString("ru-RU")}</p>}
        </div>;
      })}
    {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    {canManage && <div className="flex justify-end"><button type="button" onClick={save} disabled={saving || loading}
      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs text-white disabled:opacity-50">{saving ? "Сохранение…" : "Сохранить посещаемость"}</button></div>}
  </section>;
}
