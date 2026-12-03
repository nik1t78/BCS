import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "../api/client";
import { subscribeToNotifications } from "./Notifications";

type Ticket = {
  id: number; meeting_id?: number; status: "pending" | "in_progress" | "completed" | "rejected";
  request_comment?: string | null; admin_comment?: string | null; link?: string | null; created_at: string;
  requester?: { name?: string; login?: string } | null; assignee?: { name?: string } | null;
  meeting?: { id: number; title: string; date: string; start_time: string; end_time: string; room?: string | null; link?: string | null; link_provider?: string | null; organizer?: { name?: string; login?: string } | null } | null;
};
type Meeting = {
  id: number; title: string; date: string; start_time: string; end_time: string;
  room?: string | null; link?: string | null; link_provider?: string | null; organizer?: { name?: string; login?: string } | null;
  status?: string;
};
const labels: Record<Ticket["status"], string> = { pending: "Новая", in_progress: "В работе", completed: "Ссылка создана", rejected: "Отклонена" };

export default function VksLinksPanel() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [links, setLinks] = useState<Record<number, string>>({});
  const [comments, setComments] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState<"active" | "all">("active");

  const load = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true); setError("");
    try {
      const [ticketResult, meetingResult] = await Promise.all([
        apiRequest("/vks-link-requests"),
        apiRequest("/meetings?upcoming=1&per_page=200"),
      ]);
      setTickets(Array.isArray(ticketResult?.data) ? ticketResult.data : []);
      setMeetings(Array.isArray(meetingResult?.data) ? meetingResult.data : []);
    } catch (e: any) { setError(e?.message || "Не удалось загрузить список ссылок"); }
    finally { if (showLoading) setLoading(false); }
  }, []);
  useEffect(() => {
    void load();
    // Новая заявка приходит администратору через SSE сразу после сохранения.
    // Обновляем список без перезагрузки страницы и без мигания индикатора.
    const unsubscribe = subscribeToNotifications((notification) => {
      if (notification.meeting_id) void load(false);
    });
    // Резервный режим на случай временно недоступного SSE/Redis.
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(false);
    }, 20000);
    const onFocus = () => void load(false);
    window.addEventListener("focus", onFocus);
    return () => {
      if (unsubscribe) unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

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

  const saveMeetingLink = async (meeting: Meeting) => {
    const link = (links[meeting.id] || "").trim();
    if (!link) return;
    setBusy(meeting.id); setError(""); setMessage("");
    try {
      const openTicket = tickets.find((ticket) =>
        Number(ticket.meeting_id ?? ticket.meeting?.id) === Number(meeting.id) &&
        ["pending", "in_progress"].includes(ticket.status)
      );
      if (openTicket) {
        // Если пользователь уже отправил заявку, закрываем её одновременно
        // с добавлением ссылки, чтобы админка не продолжала показывать её как открытую.
        await apiRequest(`/admin/vks-link-requests/${openTicket.id}`, {
          method: "PUT",
          body: JSON.stringify({ link }),
        });
      } else {
        await apiRequest(`/meetings/${meeting.id}`, { method: "PUT", body: JSON.stringify({ link }) });
      }
      setMessage(`Ссылка сохранена для встречи «${meeting.title}».`);
      setLinks((p) => ({ ...p, [meeting.id]: "" }));
      await load();
    } catch (e: any) { setError(e?.message || "Не удалось сохранить ссылку"); }
    finally { setBusy(null); }
  };

  const openTickets = useMemo(() => tickets.filter((t) => ["pending", "in_progress"].includes(t.status)), [tickets]);
  const ticketMeetingIds = useMemo(() => new Set(openTickets.map((t) => Number(t.meeting_id ?? t.meeting?.id))), [openTickets]);
  const missingMeetings = useMemo(() => meetings
    .filter((m) =>
      !m.link && !["cancelled", "completed"].includes(String(m.status || "")) &&
      new Date(`${m.date}T${String(m.start_time || "00:00").slice(0,5)}:00`) >= new Date(Date.now() - 24 * 60 * 60 * 1000)
    )
    .sort((a, b) => {
      const aTime = new Date(`${a.date}T${String(a.start_time || "00:00").slice(0,5)}:00`).getTime();
      const bTime = new Date(`${b.date}T${String(b.start_time || "00:00").slice(0,5)}:00`).getTime();
      return aTime - bTime;
    }), [meetings]);
  const createdMeetings = useMemo(() => meetings.filter((m) => Boolean(m.link) && !["cancelled", "completed"].includes(String(m.status || ""))), [meetings]);
  const visible = tickets.filter((t) => filter === "all" || ["pending", "in_progress"].includes(t.status));

  return <section className="space-y-4">
    <div className="rounded-xl bg-white dark:bg-gray-800 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-bold text-gray-800 dark:text-gray-100">Платформы связи и ссылки ВКС</h3>
        <p className="text-sm text-gray-500 mt-1">Новые заявки приходят администратору сразу. Список автоматически обновляется; если связь с realtime временно недоступна, включается резервное обновление каждые 20 секунд.</p></div>
      <div className="flex gap-2"><select value={filter} onChange={(e) => setFilter(e.target.value as "active" | "all")} className="px-3 py-2 rounded-lg border dark:bg-gray-700"><option value="active">Открытые заявки</option><option value="all">Все заявки</option></select>
        <button onClick={() => void load()} disabled={loading} className="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700">Обновить</button></div>
    </div>
    {message && <p role="status" className="p-3 rounded-lg bg-green-50 text-green-800">{message}</p>}
    {error && <p role="alert" className="p-3 rounded-lg bg-red-50 text-red-700">{error}</p>}

    <div className="rounded-xl bg-white dark:bg-gray-800 shadow-sm p-4 space-y-3">
      {missingMeetings.length > 0 && <div role="alert" className="rounded-xl border-2 border-amber-400 bg-amber-50 dark:bg-amber-900/20 p-4">
        <p className="font-bold text-amber-900 dark:text-amber-200">Требуют внимания: {missingMeetings.length} встреч без ссылки</p>
        <p className="text-sm text-amber-800 dark:text-amber-300 mt-1">Сначала проверьте ближайшие встречи ниже и добавьте ссылку до начала ВКС.</p>
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="font-bold text-gray-800 dark:text-gray-100">Контроль ссылок ВКС</h4>
          <p className="text-sm text-gray-500">Зелёным отмечены встречи с готовой ссылкой, жёлтым — те, где ссылку ещё нужно создать.</p></div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-full px-3 py-1 bg-emerald-100 text-emerald-800">{createdMeetings.length} со ссылкой</span>
          <span className="rounded-full px-3 py-1 bg-amber-100 text-amber-800">{missingMeetings.length} без ссылки</span>
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h5 className="font-semibold text-gray-800 dark:text-gray-100">ВКС со ссылкой</h5>
          <span className="text-xs text-gray-500">Список встреч, для которых ссылка уже сохранена</span>
        </div>
        {createdMeetings.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-sm text-gray-500">Пока нет предстоящих ВКС с готовыми ссылками.</p> :
          createdMeetings.map((m) => <article key={m.id} className="flex flex-col gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 dark:bg-emerald-900/10 dark:border-emerald-800 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="font-semibold text-gray-800 dark:text-gray-100">{m.title}</p><p className="text-xs text-gray-500">{m.date} · {String(m.start_time || "").slice(0,5)}–{String(m.end_time || "").slice(0,5)} · {m.room || "Зал не указан"}</p>
                <p className="text-xs text-gray-500">Платформа: {({ sberjazz: "СберJazz", vk: "VK / VK Видео", zoom: "Zoom", other: "Другая платформа", manual: "Вручную" } as Record<string, string>)[m.link_provider || ""] || "Другая платформа"} · Встреча №{m.id}</p></div>
              <span className="rounded-full px-2.5 py-1 text-xs bg-emerald-100 text-emerald-800">Ссылка создана</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <a href={m.link || "#"} target="_blank" rel="noreferrer" title={m.link || ""} className="min-w-0 flex-1 truncate text-sm text-emerald-700 dark:text-emerald-300 underline">{m.link}</a>
              <button type="button" onClick={() => { if (m.link) void navigator.clipboard.writeText(m.link); }} className="rounded-lg border px-3 py-1.5 text-sm dark:border-gray-600">Скопировать</button>
              <a href={m.link || "#"} target="_blank" rel="noreferrer" className="text-sm text-emerald-700 underline">Открыть</a>
            </div>
          </article>)}
      </div>
      <div className="border-t dark:border-gray-700 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div><h4 className="font-bold text-gray-800 dark:text-gray-100">Встречи без ссылки</h4>
          <p className="text-sm text-gray-500">Здесь отображаются предстоящие ВКС, для которых ссылка ещё не добавлена.</p></div>
        <span className="rounded-full px-3 py-1 text-sm bg-amber-100 text-amber-800">{missingMeetings.length} без ссылки</span>
      </div>
      {loading ? <p className="py-4 text-center text-gray-500">Загрузка…</p> : missingMeetings.length === 0 ?
        <p className="py-4 text-center text-gray-500">Предстоящих встреч без ссылки нет.</p> :
        missingMeetings.map((m) => {
          const hasRequest = ticketMeetingIds.has(Number(m.id));
          return <article key={m.id} className="border dark:border-gray-700 rounded-lg p-3 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="font-semibold text-gray-800 dark:text-gray-100">{m.title}</p>
                <p className="text-sm text-gray-500">{m.date} · {String(m.start_time || "").slice(0,5)}–{String(m.end_time || "").slice(0,5)} · {m.room || "Зал не указан"}</p>
                <p className="text-xs text-gray-500">Платформа: {({ sberjazz: "СберJazz", vk: "VK / VK Видео", zoom: "Zoom", other: "Другая платформа", manual: "Вручную" } as Record<string, string>)[m.link_provider || ""] || "Другая платформа"}</p>
                <p className="text-xs text-gray-500">Организатор: {m.organizer?.name || m.organizer?.login || "—"} · Встреча №{m.id}</p></div>
              <span className="rounded-full px-2.5 py-1 text-xs bg-amber-100 text-amber-800">Ссылка не создана</span>
            </div>
            <p className={`text-sm ${hasRequest ? "text-blue-600" : "text-amber-700 dark:text-amber-300"}`}>{hasRequest ? "Заявка пользователя уже есть — см. ниже." : "Заявка не поступила. Администратор может добавить ссылку здесь или попросить организатора отправить заявку."}</p>
            <div className="flex flex-wrap gap-2">
              <input value={links[m.id] || ""} onChange={(e) => setLinks((p) => ({ ...p, [m.id]: e.target.value }))} placeholder="Вставьте готовую ссылку на конференцию" className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border dark:bg-gray-700 dark:border-gray-600" />
              <button disabled={busy === m.id || !(links[m.id] || "").trim()} onClick={() => void saveMeetingLink(m)} className="px-3 py-2 rounded-lg bg-blue-600 text-white disabled:opacity-50">Сохранить ссылку</button>
            </div>
          </article>;
        })}
    </div>

    <div className="space-y-3">
      <h4 className="font-bold text-gray-800 dark:text-gray-100">Заявки пользователей</h4>
      {loading ? <p className="text-center py-8 text-gray-500">Загрузка заявок…</p> : visible.length === 0 ? <div className="rounded-xl bg-white dark:bg-gray-800 p-8 text-center text-gray-500">Заявок нет.</div> :
        visible.map((t) => <article key={t.id} className="rounded-xl bg-white dark:bg-gray-800 shadow-sm p-4 space-y-3">
          <div className="flex flex-wrap justify-between gap-2"><div>
            <h4 className="font-semibold">{t.meeting?.title || "Встреча удалена"}</h4>
            <p className="text-sm text-gray-500">{t.meeting?.date || "—"} · {String(t.meeting?.start_time || "").slice(0,5)}–{String(t.meeting?.end_time || "").slice(0,5)} · {t.meeting?.room || "Зал не указан"}</p>
            <p className="text-xs text-gray-500 mt-1">Заявитель: {t.requester?.name || t.requester?.login || "—"} · №{t.id} · {new Date(t.created_at).toLocaleString("ru-RU")}</p>
            {t.request_comment && <p className="text-sm mt-2">Комментарий: {t.request_comment}</p>}
            {t.assignee?.name && <p className="text-xs text-gray-400">Ответственный: {t.assignee.name}</p>}
          </div><span className={`h-fit rounded-full px-3 py-1 text-xs ${t.status === "completed" ? "bg-green-100 text-green-800" : t.status === "rejected" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>{labels[t.status]}</span></div>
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
    </div>
  </section>;
}
