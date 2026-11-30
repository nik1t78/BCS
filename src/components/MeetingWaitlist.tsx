import React, { useCallback, useEffect, useState } from "react";
import { meetingWaitlistAPI, roomsAPI } from "../api/client";

interface WaitlistEntry {
  id: number;
  preferred_start: string;
  duration_minutes: number;
  status: "pending" | "cancelled";
  notes?: string | null;
  room?: { id: number; name: string } | null;
  requester?: { id: number; name: string } | null;
  created_at: string;
}

interface RoomOption {
  id: number;
  name: string;
  is_active?: boolean;
  isActive?: boolean;
  maintenance_blocked?: boolean;
  maintenanceBlocked?: boolean;
}

function localDateTimeValue(daysAhead = 1): string {
  const date = new Date();
  date.setDate(date.getDate() + daysAhead);

  if (daysAhead === 0) {
    date.setHours(date.getHours() + 1, 0, 0, 0);
  } else {
    date.setMinutes(0, 0, 0);
  }

  const pad = (value: number) => String(value).padStart(2, "0");
  const day = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join("-");
  const time = [pad(date.getHours()), pad(date.getMinutes())].join(":");

  return `${day}T${time}`;
}

function displayDate(value: string): string {
  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("ru-RU");
}

export default function MeetingWaitlist() {
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [preferredStart, setPreferredStart] = useState(localDateTimeValue());
  const [roomId, setRoomId] = useState("");
  const [duration, setDuration] = useState(60);
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const [listResponse, roomResponse] = await Promise.all([
        meetingWaitlistAPI.getAll(),
        roomsAPI.list().catch(() => ({ data: [] })),
      ]);
      const list = Array.isArray(listResponse?.data)
        ? listResponse.data
        : [];
      const roomList = Array.isArray(roomResponse)
        ? roomResponse
        : (roomResponse?.data ?? []);

      setEntries(list);
      setRooms(
        roomList.filter((room: RoomOption) => {
          const active = room.is_active !== false && room.isActive !== false;
          const available =
            room.maintenance_blocked !== true &&
            room.maintenanceBlocked !== true;

          return active && available;
        })
      );
    } catch (requestError: any) {
      setError(
        requestError?.message || "Не удалось загрузить лист ожидания."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");

    try {
      await meetingWaitlistAPI.create({
        preferred_start: preferredStart.replace("T", " "),
        duration_minutes: duration,
        room_id: roomId ? Number(roomId) : null,
        notes: notes.trim() || null,
      });
      setNotes("");
      setSuccess("Заявка добавлена в лист ожидания.");
      await load();
    } catch (requestError: any) {
      setError(requestError?.message || "Не удалось добавить заявку.");
    } finally {
      setSaving(false);
    }
  };

  const cancel = async (id: number) => {
    if (!window.confirm("Отменить заявку из листа ожидания?")) {
      return;
    }

    setError("");
    setSuccess("");

    try {
      await meetingWaitlistAPI.cancel(id);
      setSuccess("Заявка отменена.");
      await load();
    } catch (requestError: any) {
      setError(requestError?.message || "Не удалось отменить заявку.");
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-2xl font-bold text-gray-800 dark:text-gray-100">
          <i
            className="fas fa-hourglass-half mr-2 text-blue-500"
            aria-hidden="true"
          ></i>
          Лист ожидания
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Оставьте заявку на желаемое время. Это не резервирует зал
          автоматически.
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
        >
          {error}
        </div>
      )}
      {success && (
        <div
          role="status"
          className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700 dark:border-green-900 dark:bg-green-950/30 dark:text-green-300"
        >
          {success}
        </div>
      )}

      <form
        onSubmit={submit}
        className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800"
      >
        <h3 className="font-semibold text-gray-800 dark:text-gray-100">
          Новая заявка
        </h3>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <label className="block text-sm text-gray-700 dark:text-gray-300">
            Желаемые дата и время
            <input
              type="datetime-local"
              required
              min={localDateTimeValue(0)}
              value={preferredStart}
              onChange={(event) => setPreferredStart(event.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
            />
          </label>

          <label className="block text-sm text-gray-700 dark:text-gray-300">
            Длительность
            <select
              value={duration}
              onChange={(event) => setDuration(Number(event.target.value))}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-gray-900"
            >
              {[15, 30, 45, 60, 90, 120, 180, 240, 360, 480].map(
                (minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} минут
                  </option>
                )
              )}
            </select>
          </label>

          <label className="block text-sm text-gray-700 dark:text-gray-300">
            Переговорная
            <select
              value={roomId}
              onChange={(event) => setRoomId(event.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-gray-900"
            >
              <option value="">Любая подходящая</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block text-sm text-gray-700 dark:text-gray-300">
          Комментарий
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={2000}
            rows={2}
            placeholder="Укажите дополнительные пожелания"
            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-gray-900"
          />
        </label>

        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-60"
        >
          {saving ? "Отправка…" : "Добавить в лист ожидания"}
        </button>
      </form>

      <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="font-semibold text-gray-800 dark:text-gray-100">
            Мои заявки
          </h3>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="text-sm text-blue-600 hover:underline disabled:opacity-50"
          >
            <i className="fas fa-sync-alt mr-1" aria-hidden="true"></i>
            Обновить
          </button>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-gray-500">Загрузка…</p>
        ) : entries.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-500">
            Заявок пока нет.
          </p>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {entries.map((entry) => (
              <article
                key={entry.id}
                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-medium text-gray-800 dark:text-gray-100">
                    {displayDate(entry.preferred_start)}
                  </p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    {entry.room?.name || "Любая подходящая переговорная"} ·{" "}
                    {entry.duration_minutes} мин.
                  </p>
                  {entry.notes && (
                    <p className="mt-1 whitespace-pre-wrap text-sm text-gray-500">
                      {entry.notes}
                    </p>
                  )}
                  <span
                    className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-xs ${
                      entry.status === "pending"
                        ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                        : "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300"
                    }`}
                  >
                    {entry.status === "pending" ? "Ожидает" : "Отменена"}
                  </span>
                </div>

                {entry.status === "pending" && (
                  <button
                    type="button"
                    onClick={() => void cancel(entry.id)}
                    className="self-start rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
                  >
                    Отменить заявку
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
