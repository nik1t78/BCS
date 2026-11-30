import { useCallback, useEffect, useState } from "react";
import { roomMaintenanceAPI } from "../api/client";

type RoomOption = { id: string | number; name: string };
type EquipmentStatus = "working" | "broken" | "repair";
type RequestStatus = "open" | "in_progress" | "resolved" | "rejected";
type Priority = "low" | "normal" | "high" | "urgent";

type Equipment = {
  id: number;
  room_id: number;
  name: string;
  inventory_number?: string | null;
  status: EquipmentStatus;
  room?: { name: string };
};

type UserOption = { id: number; name: string };

type MaintenanceRequest = {
  id: number;
  room_id: number;
  equipment_id?: number | null;
  assigned_to?: number | null;
  title: string;
  description?: string | null;
  priority: Priority;
  status: RequestStatus;
  room?: { name: string };
  equipment?: { name: string };
  requester?: { name: string };
  assignee?: { name: string };
  events?: {
    id: number;
    from_status?: RequestStatus | null;
    to_status: RequestStatus;
    comment?: string | null;
    changes?: { label: string; from: string; to: string }[];
    created_at: string;
    changed_by?: { name: string };
  }[];
  created_at: string;
};

const requestStatusLabels: Record<RequestStatus, string> = {
  open: "Новая",
  in_progress: "В работе",
  resolved: "Выполнена",
  rejected: "Отклонена",
};

const equipmentStatusLabels: Record<EquipmentStatus, string> = {
  working: "Исправно",
  broken: "Неисправно",
  repair: "В ремонте",
};

export default function RoomMaintenanceCenter({ isAdmin, rooms }: { isAdmin: boolean; rooms: RoomOption[] }) {
  const [requests, setRequests] = useState<MaintenanceRequest[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [roomId, setRoomId] = useState("");
  const [equipmentId, setEquipmentId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [itemName, setItemName] = useState("");
  const [inventoryNumber, setInventoryNumber] = useState("");
  const [itemRoomId, setItemRoomId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [requestResult, equipmentResult, userResult] = await Promise.all([
        roomMaintenanceAPI.requests(),
        isAdmin ? roomMaintenanceAPI.equipment() : Promise.resolve({ data: [] }),
        isAdmin ? roomMaintenanceAPI.users() : Promise.resolve([]),
      ]);
      setRequests(requestResult?.data ?? []);
      setEquipment(equipmentResult?.data ?? []);
      setUsers(userResult ?? []);
    } catch (e: any) {
      setError(e?.message || "Не удалось загрузить центр обслуживания");
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitRequest = async () => {
    if (!roomId || !title.trim()) {
      setError("Выберите переговорную и укажите неисправность.");
      return;
    }
    setSaving(true);
    try {
      await roomMaintenanceAPI.createRequest({
        room_id: Number(roomId),
        equipment_id: equipmentId ? Number(equipmentId) : null,
        title: title.trim(),
        description: description.trim() || null,
        priority,
      });
      setTitle("");
      setDescription("");
      setEquipmentId("");
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось отправить заявку");
    } finally {
      setSaving(false);
    }
  };

  const addEquipment = async () => {
    if (!itemRoomId || !itemName.trim()) {
      setError("Выберите переговорную и укажите название оборудования.");
      return;
    }
    setSaving(true);
    try {
      await roomMaintenanceAPI.createEquipment({
        room_id: Number(itemRoomId),
        name: itemName.trim(),
        inventory_number: inventoryNumber.trim() || null,
        status: "working",
      });
      setItemName("");
      setInventoryNumber("");
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось добавить оборудование");
    } finally {
      setSaving(false);
    }
  };

  const updateEquipmentStatus = async (item: Equipment) => {
    const next: EquipmentStatus =
      item.status === "working" ? "broken" : item.status === "broken" ? "repair" : "working";
    try {
      await roomMaintenanceAPI.updateEquipment(item.id, { status: next });
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось изменить состояние оборудования");
    }
  };

  const updateRequestStatus = async (item: MaintenanceRequest, status: RequestStatus) => {
    try {
      await roomMaintenanceAPI.updateRequest(item.id, { status });
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось обновить заявку");
    }
  };

  const assignRequest = async (item: MaintenanceRequest, userId: string) => {
    try {
      await roomMaintenanceAPI.updateRequest(item.id, { assigned_to: userId ? Number(userId) : null });
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось назначить ответственного");
    }
  };

  return (
    <section className="space-y-4 rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-bold text-gray-800 dark:text-gray-100">
          <i className="fas fa-tools mr-2 text-blue-500" />
          Обслуживание и оборудование
        </h3>
        <button onClick={() => void load()} className="rounded-lg border px-3 py-1.5 text-sm dark:border-gray-600">
          <i className="fas fa-sync-alt mr-1" />
          Обновить
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-600 dark:bg-red-900/20">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
          <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">Заявка на ремонт</h4>
          <select
            value={roomId}
            onChange={(e) => {
              setRoomId(e.target.value);
              setEquipmentId("");
            }}
            className="w-full rounded-lg border p-2 dark:border-gray-600 dark:bg-gray-700"
            aria-label="Переговорная"
          >
            <option value="">Выберите переговорную</option>
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
          <select
            value={equipmentId}
            onChange={(e) => setEquipmentId(e.target.value)}
            className="w-full rounded-lg border p-2 dark:border-gray-600 dark:bg-gray-700"
            aria-label="Оборудование (необязательно)"
          >
            <option value="">Оборудование не выбрано</option>
            {equipment
              .filter((item) => String(item.room_id) === roomId)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={180}
            placeholder="Что неисправно? *"
            className="w-full rounded-lg border p-2 dark:border-gray-600 dark:bg-gray-700"
          />
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={4000}
            rows={3}
            placeholder="Описание проблемы"
            className="w-full rounded-lg border p-2 dark:border-gray-600 dark:bg-gray-700"
          />
          <div className="flex gap-2">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
              className="flex-1 rounded-lg border p-2 dark:border-gray-600 dark:bg-gray-700"
              aria-label="Приоритет"
            >
              <option value="low">Низкий</option>
              <option value="normal">Обычный</option>
              <option value="high">Высокий</option>
              <option value="urgent">Срочный</option>
            </select>
            <button
              disabled={saving}
              onClick={() => void submitRequest()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50"
            >
              Отправить
            </button>
          </div>
        </div>

        {isAdmin && (
          <div className="space-y-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
            <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">Добавить в инвентаризацию</h4>
            <select
              value={itemRoomId}
              onChange={(e) => setItemRoomId(e.target.value)}
              className="w-full rounded-lg border p-2 dark:border-gray-600 dark:bg-gray-700"
              aria-label="Переговорная для оборудования"
            >
              <option value="">Выберите переговорную</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
            <input
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              maxLength={160}
              placeholder="Название оборудования *"
              className="w-full rounded-lg border p-2 dark:border-gray-600 dark:bg-gray-700"
            />
            <input
              value={inventoryNumber}
              onChange={(e) => setInventoryNumber(e.target.value)}
              maxLength={100}
              placeholder="Инвентарный номер"
              className="w-full rounded-lg border p-2 dark:border-gray-600 dark:bg-gray-700"
            />
            <button
              disabled={saving}
              onClick={() => void addEquipment()}
              className="rounded-lg bg-slate-700 px-4 py-2 text-white disabled:opacity-50"
            >
              Добавить оборудование
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-gray-500">Загрузка…</p>
      ) : (
        <>
          {isAdmin && (
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">Инвентаризация</h4>
              {equipment.length === 0 ? (
                <p className="text-sm text-gray-500">Оборудование пока не добавлено.</p>
              ) : (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {equipment.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-800 dark:text-gray-100">{item.name}</p>
                        <p className="text-xs text-gray-500">
                          {item.room?.name || "Переговорная"} · {item.inventory_number || "Без инв. номера"}
                        </p>
                        <p className="text-xs text-gray-500">{equipmentStatusLabels[item.status]}</p>
                      </div>
                      <button
                        onClick={() => void updateEquipmentStatus(item)}
                        className="rounded border px-2 py-1 text-xs dark:border-gray-600"
                      >
                        Изменить статус
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">Заявки ({requests.length})</h4>
            {requests.length === 0 ? (
              <p className="text-sm text-gray-500">Заявок пока нет.</p>
            ) : (
              <div className="space-y-2">
                {requests.map((item) => (
                  <article key={item.id} className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                    <div className="flex flex-wrap justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">{item.title}</p>
                        <p className="text-xs text-gray-500">
                          {item.room?.name || "Переговорная"}
                          {item.equipment?.name ? " · " + item.equipment.name : ""}
                        </p>
                      </div>
                      <span className="rounded-full bg-gray-100 px-2 py-1 text-xs dark:bg-gray-700">
                        {requestStatusLabels[item.status]}
                      </span>
                    </div>
                    {item.description && (
                      <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{item.description}</p>
                    )}
                    <p className="mt-2 text-xs text-gray-400">
                      {item.requester?.name || "Заявитель"} · {new Date(item.created_at).toLocaleString("ru-RU")}
                    </p>
                    {item.assignee?.name && (
                      <p className="mt-1 text-xs text-gray-500">Ответственный: {item.assignee.name}</p>
                    )}
                    {item.events && item.events.length > 0 && (
                      <details className="mt-2 text-xs text-gray-500">
                        <summary className="cursor-pointer">История изменений ({item.events.length})</summary>
                        <ul className="mt-2 space-y-1">
                          {item.events.map((event) => (
                            <li key={event.id}>
                              {new Date(event.created_at).toLocaleString("ru-RU")} ·{" "}
                              {event.changed_by?.name || "Система"} ·
                              {event.from_status
                                ? ` ${requestStatusLabels[event.from_status] || event.from_status} →`
                                : ""}
                              {requestStatusLabels[event.to_status] || event.to_status}
                              {event.changes?.map((change, index) => (
                                <span key={index}>
                                  {" · "}
                                  {change.label}: {change.from} → {change.to}
                                </span>
                              ))}
                              {event.comment &&
                                !event.changes?.some((change) => change.label === "Решение")
                                  ? ` — ${event.comment}`
                                  : ""}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {isAdmin && (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <label className="text-xs text-gray-500">Ответственный</label>
                        <select
                          value={item.assigned_to ? String(item.assigned_to) : ""}
                          onChange={(e) => void assignRequest(item, e.target.value)}
                          className="rounded border px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
                        >
                          <option value="">Не назначен</option>
                          {users.map((user) => (
                            <option key={user.id} value={user.id}>
                              {user.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {isAdmin && item.status !== "resolved" && item.status !== "rejected" && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          onClick={() => void updateRequestStatus(item, "in_progress")}
                          className="rounded bg-amber-100 px-3 py-1.5 text-xs text-amber-800"
                        >
                          В работу
                        </button>
                        <button
                          onClick={() => void updateRequestStatus(item, "resolved")}
                          className="rounded bg-green-100 px-3 py-1.5 text-xs text-green-800"
                        >
                          Завершить
                        </button>
                        <button
                          onClick={() => void updateRequestStatus(item, "rejected")}
                          className="rounded bg-red-100 px-3 py-1.5 text-xs text-red-700"
                        >
                          Отклонить
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
