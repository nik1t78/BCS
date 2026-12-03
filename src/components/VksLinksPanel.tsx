import React, { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../api/client";

type Ticket = {
  id: number; status: "pending" | "in_progress" | "completed" | "rejected";
  request_comment?: string | null; admin_comment?: string | null; link?: string | null; created_at: string;
  requester?: { name?: string; login?: string } | null; assignee?: { name?: string } | null;
  meeting?: { id: number; title: string; date: string; start_time: string; end_time: string; room?: string | null; link?: string | null } | null;
};
const labels: Record<Ticket["status"], string> = { pending: "Новая", in_progress: "В работе", completed: "Выполнена", rejected: "Отклонена" };

export default function VksLinksPanel() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [links, setLinks] = useState<Record<number, string>>({});
  const [comments, setComments] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState<"active" | "all">("active");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const result = await apiRequest("/vks-link-requests");
      setTickets(Array.isArray(result?.data) ? result.data : []);
    } catch (e: any) { setError(e?.message || "Не удалось загрузить заявки"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const update = async (ticket: Ticket, payload: Record<string, string>) => {
    setBusy(ticket.id); setError(""); setMessage("");
    try {
      await apiRequest(`/admin/vks-link-requests/${ticket.id}`, { method: "PUT", body: JSON.stringify(payload) });
      setMessage(payload.link ? "Ссылка добавлена в карточку ВКС, заявка закрыта." : "Заявка обновлена.");
      setLinks((p) => ({ ...p, [ticket.id]: "" }));
      await load();
    } catch (e: any) { setError(e?.message || "Не удалось обновить заявку"); }
    finally { setBusy(null); }
  };

  const visible = tickets.filter((t) => filter === "all" || ["pending", "in_progress"].includes(t.status));
  return <section className="space-y-4">
    <div className="rounded-xl bg-white dark:bg-gray-800 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-bold text-gray-800 dark:text-gray-100">Заявки на создание ссылок ВКС</h3>
        <p className="text-sm text-gray-500 mt-1">Создавайте конференции на доступной платформе и прикрепляйте готовую ссылку к заявке. Яндекс OAuth не требуется.</p></div>
      <div className="flex gap-2"><select value={filter} onChange={(e) => setFilter(e.target.value as "active" | "all")} className="px-3 py-2 rounded-lg border dark:bg-gray-700"><option value="active">Открытые</option><option value="all">Все заявки</option></select>
        <button onClick={() => void load()} disabled={loading} className="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700">Обновить</button></div>
    </div>
    {message && <p role="status" className="p-3 rounded-lg bg-green-50 text-green-800">{message}</p>}
    {error && <p role="alert" className="p-3 rounded-lg bg-red-50 text-red-700">{error}</p>}
    {loading ? <p className="text-center py-8 text-gray-500">Загрузка заявок…</p> : visible.length === 0 ? <div className="rounded-xl bg-white dark:bg-gray-800 p-8 text-center text-gray-500">Заявок нет.</div> :
      visible.map((t) => <article key={t.id} className="rounded-xl bg-white dark:bg-gray-800 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap justify-between gap-2"><div>
          <h4 className="font-semibold">{t.meeting?.title || "Встреча удалена"}</h4>
          <p className="text-sm text-gray-500">{t.meeting?.date || "—"} · {String(t.meeting?.start_time || "").slice(0,5)}–{String(t.meeting?.end_time || "").slice(0,5)} · {t.meeting?.room || "Зал не указан"}</p>
          <p className="text-xs text-gray-500 mt-1">Заявитель: {t.requester?.name || t.requester?.login || "—"} · №{t.id} · {new Date(t.created_at).toLocaleString("ru-RU")}</p>
          {t.request_comment && <p className="text-sm mt-2">Комментарий: {t.request_comment}</p>}
          {t.assignee?.name && <p className="text-xs text-gray-400">Ответственный: {t.assignee.name}</p>}
        </div><span className="h-fit rounded-full px-3 py-1 text-xs bg-amber-100 text-amber-800">{labels[t.status]}</span></div>
        {t.status !== "completed" && t.status !== "rejected" && <div className="border-t dark:border-gray-700 pt-3 space-y-2">
          <label className="block text-sm font-medium">Готовая ссылка на конференцию</label>
          <input value={links[t.id] || ""} onChange={(e) => setLinks((p) => ({ ...p, [t.id]: e.target.value }))} placeholder="Вставьте ссылку созданной конференции" className="w-full px-3 py-2 rounded-lg border dark:bg-gray-700 dark:border-gray-600" />
          <input value={comments[t.id] || ""} onChange={(e) => setComments((p) => ({ ...p, [t.id]: e.target.value }))} placeholder="Комментарий пользователю (необязательно)" className="w-full px-3 py-2 rounded-lg border dark:bg-gray-700 dark:border-gray-600" />
          <div className="flex flex-wrap gap-2">
            <button disabled={busy === t.id} onClick={() => void update(t, { status: "in_progress", admin_comment: comments[t.id] || "" })} className="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 disabled:opacity-50">Взять в работу</button>
            <button disabled={busy === t.id || !(links[t.id] || "").trim()} onClick={() => void update(t, { link: (links[t.id] || "").trim(), admin_comment: comments[t.id] || "" })} className="px-3 py-2 rounded-lg bg-blue-600 text-white disabled:opacity-50">Добавить ссылку и закрыть</button>
            <button disabled={busy === t.id} onClick={() => void update(t, { status: "rejected", admin_comment: comments[t.id] || "Заявка отклонена" })} className="px-3 py-2 rounded-lg border border-red-300 text-red-700 disabled:opacity-50">Отклонить</button>
          </div>
        </div>}
        {t.link && <a href={t.link} target="_blank" rel="noreferrer" className="text-sm text-blue-600 underline">Открыть добавленную ссылку</a>}
        {t.admin_comment && <p className="text-sm text-gray-500">Ответ администратора: {t.admin_comment}</p>}
      </article>)}
  </section>;
}
