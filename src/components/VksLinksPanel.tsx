import React, { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../api/client";

type MissingLinkMeeting = {
  id: number;
  title: string;
  date: string;
  start_time: string;
  end_time: string;
  room?: string | null;
  vks_link_status?: string | null;
  organizer?: { name?: string; login?: string } | null;
};

export default function VksLinksPanel() {
  const [items, setItems] = useState<MissingLinkMeeting[]>([]);
  const [links, setLinks] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const result = await apiRequest("/admin/vks/missing-links?per_page=200");
      setItems(Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : []);
    } catch (e: any) {
      setError(e?.message || "Не удалось загрузить список ВКС без ссылок");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const create = async (id: number) => {
    setBusy(id); setError(""); setMessage("");
    try {
      await apiRequest(`/admin/vks/${id}/telemost`, { method: "POST", body: JSON.stringify({}) });
      setMessage("Ссылка Яндекс Телемоста создана и сохранена в календаре.");
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось создать ссылку. Проверьте подключение Телемоста.");
    } finally { setBusy(null); }
  };

  const save = async (id: number) => {
    const link = (links[id] || "").trim();
    if (!link) { setError("Вставьте ссылку Яндекс Телемоста."); return; }
    setBusy(id); setError(""); setMessage("");
    try {
      await apiRequest(`/admin/vks/${id}/link`, { method: "PUT", body: JSON.stringify({ link }) });
      setMessage("Ссылка сохранена в карточке ВКС.");
      setLinks((prev) => ({ ...prev, [id]: "" }));
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось сохранить ссылку");
    } finally { setBusy(null); }
  };

  return (
    <section className="space-y-4">
      <div className="rounded-xl bg-white dark:bg-gray-800 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-gray-800 dark:text-gray-100"><i className="fas fa-link mr-2 text-amber-500"></i>ВКС без ссылки</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Предстоящие конференции, для которых ещё не создана ссылка.</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-sm"><i className="fas fa-sync-alt mr-2"></i>Обновить</button>
      </div>
      {message && <div role="status" className="rounded-lg bg-green-50 text-green-800 dark:bg-green-900/20 dark:text-green-300 p-3 text-sm">{message}</div>}
      {error && <div role="alert" className="rounded-lg bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300 p-3 text-sm">{error}</div>}
      {loading ? <p className="text-center text-gray-500 py-8">Загрузка…</p> : items.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-gray-800 p-8 text-center text-green-700 dark:text-green-300"><i className="fas fa-check-circle mr-2"></i>Все предстоящие ВКС имеют ссылки.</div>
      ) : items.map((meeting) => (
        <article key={meeting.id} className="rounded-xl bg-white dark:bg-gray-800 shadow-sm p-4 space-y-3">
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              <h4 className="font-semibold text-gray-800 dark:text-gray-100">{meeting.title}</h4>
              <p className="text-sm text-gray-500 dark:text-gray-400">{meeting.date} · {String(meeting.start_time).slice(0,5)}–{String(meeting.end_time).slice(0,5)} · {meeting.room || "Зал не указан"}</p>
              <p className="text-xs text-gray-400 mt-1">Организатор: {meeting.organizer?.name || meeting.organizer?.login || "не указан"} · Статус: {meeting.vks_link_status || "нет ссылки"}</p>
            </div>
            <span className="h-fit text-xs rounded-full px-2 py-1 bg-amber-100 text-amber-800">Требуется ссылка</span>
          </div>
          <div className="flex flex-col lg:flex-row gap-2">
            <button disabled={busy === meeting.id} onClick={() => void create(meeting.id)} className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm disabled:opacity-50"><i className="fas fa-magic mr-2"></i>{busy === meeting.id ? "Создание…" : "Создать через Яндекс Телемост"}</button>
            <input value={links[meeting.id] || ""} onChange={(e) => setLinks((prev) => ({ ...prev, [meeting.id]: e.target.value }))} placeholder="Или вставьте ссылку Телемоста вручную" className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm" />
            <button disabled={busy === meeting.id} onClick={() => void save(meeting.id)} className="px-3 py-2 rounded-lg bg-gray-800 text-white dark:bg-gray-600 text-sm disabled:opacity-50">Сохранить ссылку</button>
          </div>
        </article>
      ))}
    </section>
  );
}
