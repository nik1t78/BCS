import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "../api/client";
import { User } from "../types";

type Status = "waiting" | "offered" | "accepted" | "declined" | "cancelled";
interface RoomOption { id: number; name: string; }
interface Item {
  id: number; requester_id: number; requester?: { id: number; name: string };
  room_id: number | null; room?: RoomOption | null; requested_date: string;
  requested_start: string; requested_end: string; participant_count: number;
  purpose?: string | null; proposed_date?: string | null; proposed_start?: string | null;
  proposed_end?: string | null; proposed_room?: RoomOption | null; status: Status;
}
// prettier-ignore
export default function MeetingWaitlist({ user }: { user: User }) {
  const canManage = user.role === "admin" || user.role === "moderator";
  const [items, setItems] = useState<Item[]>([]);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [date, setDate] = useState("");
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("11:00");
  const [roomId, setRoomId] = useState("");
  const [count, setCount] = useState("1");
  const [purpose, setPurpose] = useState("");
  const [offerId, setOfferId] = useState<number | null>(null);
  const [offerDate, setOfferDate] = useState("");
  const [offerStart, setOfferStart] = useState("10:00");
  const [offerEnd, setOfferEnd] = useState("11:00");
  const [offerRoom, setOfferRoom] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const today = useMemo(() => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }, []);
  const tomorrow = useMemo(() => {
    const d = new Date(); d.setDate(d.getDate() + 1);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }, []);
  useEffect(() => { if (!date) setDate(tomorrow); }, [date, tomorrow]);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const results = await Promise.all([apiRequest("/meeting-waitlist"), apiRequest("/rooms")]);
      setItems(Array.isArray(results[0]?.data) ? results[0].data : []);
      const raw = Array.isArray(results[1]?.data) ? results[1].data : [];
      setRooms(raw.filter((r: any) => r.is_active !== false && r.isActive !== false)
        .map((r: any) => ({ id: Number(r.id), name: String(r.name) })));
    } catch (e: any) { setError(e?.message || "Не удалось загрузить лист ожидания."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      await apiRequest("/meeting-waitlist", { method: "POST", body: JSON.stringify({
        room_id: roomId ? Number(roomId) : null, requested_date: date, requested_start: start,
        requested_end: end, participant_count: Number(count), purpose: purpose.trim() || null,
      }) });
      setPurpose(""); setNotice("Заявка добавлена в лист ожидания."); await load();
    } catch (e: any) { setError(e?.message || "Не удалось создать заявку."); }
    finally { setSaving(false); }
  };
  const offer = async (item: Item) => {
    if (!offerRoom || offerEnd <= offerStart) { setError("Проверьте время и выберите переговорную."); return; }
    setSaving(true); setError("");
    try {
      await apiRequest("/meeting-waitlist/" + item.id + "/offer", { method: "POST", body: JSON.stringify({
        proposed_date: offerDate, proposed_start: offerStart, proposed_end: offerEnd, proposed_room_id: Number(offerRoom),
      }) });
      setOfferId(null); setNotice("Предложение отправлено пользователю."); await load();
    } catch (e: any) { setError(e?.message || "Не удалось отправить предложение."); }
    finally { setSaving(false); }
  };
  const respond = async (item: Item, response: "accepted" | "declined") => {
    setSaving(true); setError("");
    try {
      await apiRequest("/meeting-waitlist/" + item.id + "/respond", { method: "POST", body: JSON.stringify({ response }) });
      setNotice(response === "accepted" ? "Предложение принято. Организатору нужно оформить встречу в расписании." : "Предложение отклонено.");
      await load();
    } catch (e: any) { setError(e?.message || "Не удалось отправить ответ."); }
    finally { setSaving(false); }
  };
  const cancel = async (item: Item) => {
    if (!window.confirm("Отменить заявку в листе ожидания?")) return;
    setSaving(true); setError("");
    try { await apiRequest("/meeting-waitlist/" + item.id, { method: "DELETE" }); setNotice("Заявка отменена."); await load(); }
    catch (e: any) { setError(e?.message || "Не удалось отменить заявку."); }
    finally { setSaving(false); }
  };
  const time = (value?: string | null) => (value || "").slice(0, 5);
  const dateText = (value?: string | null) => {
    if (!value) return "—";
    const p = value.slice(0, 10).split("-");
    return p[2] + "." + p[1] + "." + p[0];
  };
  const labels: Record<Status, string> = {
    waiting: "Ожидает", offered: "Предложено время", accepted: "Согласовано",
    declined: "Отклонено", cancelled: "Отменена",
  };
  const active = items.filter((item) => item.status !== "cancelled");

  return <div className="p-4 sm:p-6 space-y-5">
    <header className="flex flex-wrap justify-between items-center gap-3">
      <div><h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">Лист ожидания переговорных</h2>
        <p className="text-sm text-gray-500 mt-1">Оставьте заявку, если нужное время занято, и получите альтернативное предложение.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading || saving}
        className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">Обновить</button>
    </header>

    <form onSubmit={create} className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 space-y-3">
      <h3 className="font-semibold">Новая заявка</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="text-sm space-y-1 block">Дата<input required type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700" /></label>
        <label className="text-sm space-y-1 block">Начало<input required type="time" value={start} onChange={(e) => setStart(e.target.value)} className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700" /></label>
        <label className="text-sm space-y-1 block">Окончание<input required type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700" /></label>
        <label className="text-sm space-y-1 block">Участников<input required type="number" min="1" max="100" value={count} onChange={(e) => setCount(e.target.value)} className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700" /></label>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="text-sm space-y-1 block">Предпочтительный зал<select value={roomId} onChange={(e) => setRoomId(e.target.value)} className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700">
          <option value="">Любой доступный</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select></label>
        <label className="text-sm space-y-1 block">Цель встречи<input maxLength={500} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Краткое описание" className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700" /></label>
      </div>
      <div className="flex justify-end"><button type="submit" disabled={saving || end <= start || !date} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? "Отправка…" : "Встать в очередь"}</button></div>
    </form>

    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
    <section className="space-y-3">
      <div className="flex justify-between"><h3 className="font-semibold">{canManage ? "Заявки сотрудников" : "Мои заявки"}</h3><span className="text-xs text-gray-500">{active.length} активных</span></div>
      {loading ? <p className="text-sm text-gray-500">Загрузка…</p> : active.length === 0 ?
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">Активных заявок пока нет.</div> :
        active.map((item) => <article key={item.id} className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 space-y-3">
          <div className="flex flex-wrap justify-between gap-2"><div>
            <div className="font-semibold">{canManage ? (item.requester?.name || "Заявка №" + item.id) : "Заявка №" + item.id}</div>
            <p className="text-sm text-gray-500 mt-1">Запрошено: {dateText(item.requested_date)} · {time(item.requested_start)}–{time(item.requested_end)} · {item.room?.name || "любой зал"} · {item.participant_count} участн.</p>
            {item.purpose && <p className="text-sm mt-1">{item.purpose}</p>}
          </div><span className="rounded-full bg-gray-100 dark:bg-gray-700 px-3 py-1 text-xs">{labels[item.status]}</span></div>
          {item.status === "offered" && <div className="rounded-lg bg-blue-50 dark:bg-blue-900/20 p-3 text-sm">
            Предложено: {dateText(item.proposed_date)} · {time(item.proposed_start)}–{time(item.proposed_end)} · {item.proposed_room?.name || "переговорная"}
            {!canManage && Number(item.requester_id) === Number(user.id) && <div className="flex gap-2 mt-3">
              <button type="button" disabled={saving} onClick={() => void respond(item, "accepted")} className="rounded-lg bg-green-600 px-3 py-1.5 text-white text-xs">Принять</button>
              <button type="button" disabled={saving} onClick={() => void respond(item, "declined")} className="rounded-lg border px-3 py-1.5 text-xs">Отклонить</button>
            </div>}
          </div>}
          {canManage && item.status === "waiting" && <div>
            <button type="button" onClick={() => { setOfferId(offerId === item.id ? null : item.id); setOfferDate(item.requested_date); setOfferStart(time(item.requested_start)); setOfferEnd(time(item.requested_end)); setOfferRoom(item.room_id ? String(item.room_id) : (rooms[0] ? String(rooms[0].id) : "")); }}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white">Предложить другое время</button>
            {offerId === item.id && <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 rounded-lg bg-gray-50 dark:bg-gray-700/50 p-3">
              <input type="date" min={today} value={offerDate} onChange={(e) => setOfferDate(e.target.value)} className="rounded-lg border px-2 py-2 text-sm dark:bg-gray-700" />
              <input type="time" value={offerStart} onChange={(e) => setOfferStart(e.target.value)} className="rounded-lg border px-2 py-2 text-sm dark:bg-gray-700" />
              <input type="time" value={offerEnd} onChange={(e) => setOfferEnd(e.target.value)} className="rounded-lg border px-2 py-2 text-sm dark:bg-gray-700" />
              <select value={offerRoom} onChange={(e) => setOfferRoom(e.target.value)} className="rounded-lg border px-2 py-2 text-sm dark:bg-gray-700"><option value="">Выберите зал</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end"><button type="button" disabled={saving || offerEnd <= offerStart || !offerRoom} onClick={() => void offer(item)} className="rounded-lg bg-blue-600 px-3 py-2 text-xs text-white disabled:opacity-50">Отправить предложение</button></div>
            </div>}
          </div>}
          {(item.status === "waiting" || item.status === "offered") && <div className="flex justify-end"><button type="button" disabled={saving} onClick={() => void cancel(item)} className="text-xs text-red-600">Отменить заявку</button></div>}
          {item.status === "accepted" && <p className="text-sm text-green-700">Согласие получено. Организатору нужно оформить встречу в расписании.</p>}
        </article>)}
    </section>
  </div>;
}
