import React, { useEffect, useState } from "react";
import { MeetingHistory } from "../types";
import { getMeetingHistory } from "../store-api";

interface Props { meetingId: string; }
const fieldLabels: Record<string, string> = {
  status: "Статус", note: "Комментарий", title: "Название", date: "Дата",
  start_time: "Начало", end_time: "Окончание", room: "Переговорная",
  link: "Ссылка ВКС", organizer_id: "Организатор",
};
const attendanceLabels: Record<string, string> = {
  attended: "Присутствовал", late: "Опоздал", no_show: "Не явился", excused: "Уважительная причина",
};
export default function MeetingHistoryView({ meetingId }: Props) {
  const [history, setHistory] = useState<MeetingHistory[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    getMeetingHistory(meetingId).then((data) => { if (active) setHistory(data); })
      .catch((error) => console.error("Error loading history:", error))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [meetingId]);

  const actionLabels: Record<string, string> = {
    created: "Создана", updated: "Обновлена", status_changed: "Статус изменён", deleted: "Удалена",
  };
  const actionIcons: Record<string, string> = {
    created: "fa-plus-circle text-green-500", updated: "fa-edit text-blue-500",
    status_changed: "fa-exchange-alt text-purple-500", deleted: "fa-trash text-red-500",
  };
  const actionLabel = (action: string) => actionLabels[action] || action;
  const actionIcon = (action: string) => actionIcons[action] || "fa-circle text-gray-500";

  if (loading) return <div className="flex items-center justify-center h-32 text-gray-500"><i className="fas fa-spinner fa-spin mr-2" />Загрузка истории…</div>;

  return <div className="space-y-4">
    <h3 className="text-lg font-bold text-gray-800 dark:text-gray-100"><i className="fas fa-history mr-2 text-orange-500" />История изменений</h3>
    {history.length ? <div className="space-y-3">
      {history.map((entry) => {
        const raw = entry as any;
        const oldValues = entry.oldValues ?? raw.old_values ?? {};
        const newValues = entry.newValues ?? raw.new_values ?? {};
        const createdAt = entry.createdAt ?? raw.created_at;
        const attendance = newValues?.event_type === "attendance_updated";
        const participantId = newValues?.participant_id;
        const statusText = (value: any) => attendanceLabels[String(value)] || (value == null ? "—" : String(value));
        const keys = Object.keys(newValues).filter((key) => !["event_type", "participant_id"].includes(key));
        return <article key={entry.id} className="rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800">
          <div className="flex items-start gap-3">
            <i className={`fas ${actionIcon(entry.action)} mt-1 text-lg`} />
            <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-gray-800 dark:text-gray-100">{attendance ? "Посещаемость изменена" : actionLabel(entry.action)}</p>
                <time className="text-xs text-gray-500">{createdAt ? new Date(createdAt).toLocaleString("ru-RU") : "—"}</time>
              </div>
              {attendance && <p className="mb-2 text-xs text-gray-500">Участник #{participantId ?? "—"}</p>}
              {keys.map((key) => {
                const before = oldValues?.[key], after = newValues?.[key];
                if (before === after) return null;
                return <div key={key} className="text-sm text-gray-600 dark:text-gray-300">
                  <span className="font-medium">{fieldLabels[key] || key}:</span>{" "}
                  <span className="text-red-500 line-through">{attendance && key === "status" ? statusText(before) : before ?? "—"}</span>
                  {" → "}
                  <span className="text-green-600">{attendance && key === "status" ? statusText(after) : after ?? "—"}</span>
                </div>;
              })}
              {raw.user?.name && <p className="mt-2 text-xs text-gray-500">Изменил: {raw.user.name}</p>}
              {(entry.ipAddress || raw.ip_address) && <p className="mt-1 text-xs text-gray-400"><i className="fas fa-globe mr-1" />{entry.ipAddress || raw.ip_address}</p>}
            </div>
          </div>
        </article>;
      })}
    </div> : <div className="py-8 text-center text-gray-400"><i className="fas fa-history mb-3 text-4xl" /><p>Нет истории изменений</p></div>}
  </div>;
}
