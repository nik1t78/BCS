import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "../api/client";
import { User } from "../types";

// prettier-ignore
type Status = "waiting" | "offered" | "accepted" | "declined" | "cancelled";

// prettier-ignore
interface RoomOption {
  id: number;
  name: string;
}

// prettier-ignore
interface WaitlistItem {
  id: number;
  requester_id: number;
  requester?: {
    id: number;
    name: string;
  };
  room_id: number | null;
  room?: RoomOption | null;
  requested_date: string;
  requested_start: string;
  requested_end: string;
  participant_count: number;
  purpose?: string | null;
  proposed_date?: string | null;
  proposed_start?: string | null;
  proposed_end?: string | null;
  proposed_room?: RoomOption | null;
  status: Status;
}

// prettier-ignore
interface Props {
  user: User;
}

// prettier-ignore
const statusLabels: Record<Status, string> = {
  waiting: "Ожидает",
  offered: "Предложено время",
  accepted: "Принято — ждёт оформления",
  declined: "Отклонено",
  cancelled: "Отменена",
};

// prettier-ignore
function localDate(offset = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return year + "-" + month + "-" + day;
}

// prettier-ignore
function formatDate(value?: string | null): string {
  if (!value) return "—";
  const parts = value.slice(0, 10).split("-");
  return parts[2] + "." + parts[1] + "." + parts[0];
}

// prettier-ignore
function formatTime(value?: string | null): string {
  return (value || "").slice(0, 5);
}

// prettier-ignore
export default function MeetingWaitlist({ user }: Props) {
  const canManage = user.role === "admin" || user.role === "moderator";
  const today = useMemo(() => localDate(), []);
  const tomorrow = useMemo(() => localDate(1), []);
  const [items, setItems] = useState<WaitlistItem[]>([]);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [date, setDate] = useState(tomorrow);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("11:00");
  const [roomId, setRoomId] = useState("");
  const [participantCount, setParticipantCount] = useState("1");
  const [purpose, setPurpose] = useState("");
  const [offerId, setOfferId] = useState<number | null>(null);
  const [offerDate, setOfferDate] = useState(tomorrow);
  const [offerStart, setOfferStart] = useState("10:00");
  const [offerEnd, setOfferEnd] = useState("11:00");
  const [offerRoomId, setOfferRoomId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [listResponse, roomResponse] = await Promise.all([
        apiRequest("/meeting-waitlist"),
        apiRequest("/rooms"),
      ]);
      setItems(Array.isArray(listResponse?.data) ? listResponse.data : []);
      const roomRows = Array.isArray(roomResponse?.data) ? roomResponse.data : [];
      setRooms(
        roomRows
          .filter((room: any) => room.is_active !== false && room.isActive !== false)
          .map((room: any) => ({
            id: Number(room.id),
            name: String(room.name),
          }))
      );
    } catch (requestError: any) {
      setError(requestError?.message || "Не удалось загрузить лист ожидания.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await apiRequest("/meeting-waitlist", {
        method: "POST",
        body: JSON.stringify({
          room_id: roomId ? Number(roomId) : null,
          requested_date: date,
          requested_start: start,
          requested_end: end,
          participant_count: Number(participantCount),
          purpose: purpose.trim() || null,
        }),
      });
      setPurpose("");
      setNotice("Заявка добавлена в лист ожидания.");
      await load();
    } catch (requestError: any) {
      setError(requestError?.message || "Не удалось создать заявку.");
    } finally {
      setSaving(false);
    }
  };

  const sendOffer = async (item: WaitlistItem) => {
    if (!offerRoomId || offerEnd <= offerStart) {
      setError("Проверьте время и выберите переговорную.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await apiRequest("/meeting-waitlist/" + item.id + "/offer", {
        method: "POST",
        body: JSON.stringify({
          proposed_date: offerDate,
          proposed_start: offerStart,
          proposed_end: offerEnd,
          proposed_room_id: Number(offerRoomId),
        }),
      });
      setOfferId(null);
      setNotice("Предложение отправлено пользователю.");
      await load();
    } catch (requestError: any) {
      setError(requestError?.message || "Не удалось отправить предложение.");
    } finally {
      setSaving(false);
    }
  };

  const respond = async (
    item: WaitlistItem,
    response: "accepted" | "declined"
  ) => {
    setSaving(true);
    setError("");
    try {
      await apiRequest("/meeting-waitlist/" + item.id + "/respond", {
        method: "POST",
        body: JSON.stringify({ response }),
      });
      setNotice(
        response === "accepted"
          ? "Предложение принято. Организатору нужно оформить встречу в расписании."
          : "Предложение отклонено."
      );
      await load();
    } catch (requestError: any) {
      setError(requestError?.message || "Не удалось отправить ответ.");
    } finally {
      setSaving(false);
    }
  };

  const cancel = async (item: WaitlistItem) => {
    if (!window.confirm("Отменить заявку в листе ожидания?")) return;
    setSaving(true);
    setError("");
    try {
      await apiRequest("/meeting-waitlist/" + item.id, { method: "DELETE" });
      setNotice("Заявка отменена.");
      await load();
    } catch (requestError: any) {
      setError(requestError?.message || "Не удалось отменить заявку.");
    } finally {
      setSaving(false);
    }
  };

  const visibleItems = useMemo(
    () => items.filter((item) => item.status !== "cancelled"),
    [items]
  );
  const activeCount = useMemo(
    () => items.filter((item) => ["waiting", "offered", "accepted"].includes(item.status)).length,
    [items]
  );

  // prettier-ignore
  return (
    <div className="space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">
            Лист ожидания переговорных
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Оставьте заявку, если нужное время занято, и получите альтернативное
            предложение.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || saving}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:opacity-50 dark:border-gray-600"
        >
          <i className="fas fa-sync-alt mr-2" />
          Обновить
        </button>
      </header>

      <form
        onSubmit={createRequest}
        className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
      >
        <h3 className="font-semibold text-gray-800 dark:text-gray-100">
          Новая заявка
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block space-y-1 text-sm">
            <span>Дата</span>
            <input
              required
              type="date"
              min={today}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700"
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Начало</span>
            <input
              required
              type="time"
              value={start}
              onChange={(event) => setStart(event.target.value)}
              className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700"
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Окончание</span>
            <input
              required
              type="time"
              value={end}
              onChange={(event) => setEnd(event.target.value)}
              className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700"
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Участников</span>
            <input
              required
              type="number"
              min="1"
              max="100"
              value={participantCount}
              onChange={(event) => setParticipantCount(event.target.value)}
              className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700"
            />
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-sm">
            <span>Предпочтительный зал</span>
            <select
              value={roomId}
              onChange={(event) => setRoomId(event.target.value)}
              className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700"
            >
              <option value="">Любой доступный</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-sm">
            <span>Цель встречи</span>
            <input
              maxLength={500}
              value={purpose}
              onChange={(event) => setPurpose(event.target.value)}
              placeholder="Краткое описание"
              className="w-full rounded-lg border px-3 py-2 dark:bg-gray-700"
            />
          </label>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || end <= start || !date}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {saving ? "Отправка…" : "Встать в очередь"}
          </button>
        </div>
      </form>

      {error && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-lg bg-green-50 p-3 text-sm text-green-700 dark:bg-green-900/20 dark:text-green-300"
        >
          {notice}
        </p>
      )}

      <section className="space-y-3">
        <div className="flex justify-between">
          <h3 className="font-semibold">
            {canManage ? "Заявки сотрудников" : "Мои заявки"}
          </h3>
          <span className="text-xs text-gray-500">
            {activeCount} активных
          </span>
        </div>
        {loading ? (
          <p className="text-sm text-gray-500">Загрузка…</p>
        ) : visibleItems.length === 0 ? (
          <div className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">
            Активных заявок пока нет.
          </div>
        ) : (
          visibleItems.map((item) => (
            <article
              key={item.id}
              className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
            >
              <div className="flex flex-wrap justify-between gap-2">
                <div>
                  <div className="font-semibold">
                    {canManage
                      ? item.requester?.name || "Заявка №" + item.id
                      : "Заявка №" + item.id}
                  </div>
                  <p className="mt-1 text-sm text-gray-500">
                    Запрошено: {formatDate(item.requested_date)} ·{" "}
                    {formatTime(item.requested_start)}–
                    {formatTime(item.requested_end)} ·{" "}
                    {item.room?.name || "любой зал"} · {item.participant_count} участн.
                  </p>
                  {item.purpose && (
                    <p className="mt-1 text-sm">{item.purpose}</p>
                  )}
                </div>
                <span className="rounded-full bg-gray-100 px-3 py-1 text-xs dark:bg-gray-700">
                  {statusLabels[item.status]}
                </span>
              </div>

              {item.status === "offered" && (
                <div className="rounded-lg bg-blue-50 p-3 text-sm dark:bg-blue-900/20">
                  Предложено: {formatDate(item.proposed_date)} ·{" "}
                  {formatTime(item.proposed_start)}–
                  {formatTime(item.proposed_end)} ·{" "}
                  {item.proposed_room?.name || "переговорная"}
                  {!canManage &&
                    Number(item.requester_id) === Number(user.id) && (
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void respond(item, "accepted")}
                          className="rounded-lg bg-green-600 px-3 py-1.5 text-xs text-white"
                        >
                          Принять
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void respond(item, "declined")}
                          className="rounded-lg border px-3 py-1.5 text-xs"
                        >
                          Отклонить
                        </button>
                      </div>
                    )}
                </div>
              )}

              {canManage && item.status === "waiting" && (
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setOfferId(offerId === item.id ? null : item.id);
                      setOfferDate(item.requested_date);
                      setOfferStart(formatTime(item.requested_start));
                      setOfferEnd(formatTime(item.requested_end));
                      setOfferRoomId(
                        item.room_id
                          ? String(item.room_id)
                          : rooms[0]
                            ? String(rooms[0].id)
                            : ""
                      );
                    }}
                    className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white"
                  >
                    Предложить другое время
                  </button>
                  {offerId === item.id && (
                    <div
                      className={[
                        "mt-3 grid grid-cols-1 gap-2 rounded-lg bg-gray-50 p-3",
                        "dark:bg-gray-700/50 sm:grid-cols-2 lg:grid-cols-4",
                      ].join(" ")}
                    >
                      <input
                        type="date"
                        min={today}
                        value={offerDate}
                        onChange={(event) => setOfferDate(event.target.value)}
                        className="rounded-lg border px-2 py-2 text-sm dark:bg-gray-700"
                      />
                      <input
                        type="time"
                        value={offerStart}
                        onChange={(event) => setOfferStart(event.target.value)}
                        className="rounded-lg border px-2 py-2 text-sm dark:bg-gray-700"
                      />
                      <input
                        type="time"
                        value={offerEnd}
                        onChange={(event) => setOfferEnd(event.target.value)}
                        className="rounded-lg border px-2 py-2 text-sm dark:bg-gray-700"
                      />
                      <select
                        value={offerRoomId}
                        onChange={(event) => setOfferRoomId(event.target.value)}
                        className="rounded-lg border px-2 py-2 text-sm dark:bg-gray-700"
                      >
                        <option value="">Выберите зал</option>
                        {rooms.map((room) => (
                          <option key={room.id} value={room.id}>
                            {room.name}
                          </option>
                        ))}
                      </select>
                      <div className="flex justify-end sm:col-span-2 lg:col-span-4">
                        <button
                          type="button"
                          disabled={saving || offerEnd <= offerStart || !offerRoomId}
                          onClick={() => void sendOffer(item)}
                          className="rounded-lg bg-blue-600 px-3 py-2 text-xs text-white disabled:opacity-50"
                        >
                          {saving ? "Отправка…" : "Отправить предложение"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(item.status === "waiting" || item.status === "offered") && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void cancel(item)}
                    className="text-xs text-red-600"
                  >
                    Отменить заявку
                  </button>
                </div>
              )}
              {item.status === "accepted" && (
                <p className="text-sm text-green-700">
                  Согласие получено. Организатору нужно оформить встречу в расписании.
                </p>
              )}
            </article>
          ))
        )}
      </section>
    </div>
  );
}
