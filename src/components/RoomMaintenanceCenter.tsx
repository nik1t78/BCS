import { useCallback, useEffect, useState } from "react";
import { roomMaintenanceAPI } from "../api/client";

type RoomOption = { id: string | number; name: string };
type Equipment = {
  id: number;
  room_id: number;
  name: string;
  category: string;
  inventory_number?: string | null;
  status: "working" | "broken" | "repair";
  notes?: string | null;
  room?: { id: number; name: string };
};
type MaintenanceRequest = {
  id: number;
  room_id: number;
  equipment_id?: number | null;
  title: string;
  description?: string | null;
  priority: "low" | "normal" | "high" | "urgent";
  status: "open" | "in_progress" | "resolved" | "rejected";
  resolution?: string | null;
  room?: { name: string };
  equipment?: { name: string };
  requester?: { name: string };
  assignee?: { name: string };
  created_at: string;
};

const statusLabel: Record<MaintenanceRequest["status"], string> = {
  open: "Новая",
  in_progress: "В работе",
  resolved: "Выполнена",
  rejected: "Отклонена",
};
const equipmentLabel: Record<Equipment["status"], string> = {
  working: "Исправно",
  broken: "Неисправно",
  repair: "В ремонте",
};

export default function RoomMaintenanceCenter({ isAdmin, rooms }: { isAdmin: boolean; rooms: RoomOption[] }) {
  const [requests, setRequests] = useState<MaintenanceRequest[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [roomId, setRoomId] = useState("");
  const [equipmentId, setEquipmentId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<MaintenanceRequest["priority"]>("normal");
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
      const [requestResult, equipmentResult] = await Promise.all([
        roomMaintenanceAPI.requests(),
        isAdmin ? roomMaintenanceAPI.equipment() : Promise.resolve({ data: [] }),
      ]);
      setRequests(requestResult?.data ?? []);
      setEquipment(equipmentResult?.data ?? []);
    } catch (e: any) {
      setError(e?.message || "Не удалось загрузить центр обслуживания");
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => { void load(); }, [load]);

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
    const next = item.status === "working" ? "broken" : item.status === "broken" ? "repair" : "working";
    try {
      await roomMaintenanceAPI.updateEquipment(item.id, { status: next });
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось изменить состояние оборудования");
    }
  };

  const updateRequestStatus = async (item: MaintenanceRequest, status: MaintenanceRequest["status"]) => {
    try {
      await roomMaintenanceAPI.updateRequest(item.id, { status });
      await load();
    } catch (e: any) {
      setError(e?.message || "Не удалось обновить заявку");
    }
  };

  return (
    <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-4 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="font-bold text-gray-800 dark:text-gray-100">
          <i className="fas fa-tools mr-2 text-blue-500"></i>Обслуживание и оборудование
        </h3>
        <button onClick={() => void load()} className="text-sm px-3 py-1.5 rounded-lg border dark:border-gray-600">
          <i className="fas fa-sync-alt mr-1"></i>Обновить
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 p-3 rounded-lg">{error}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-3">
          <h4 className="font-semibold text-sm text-gray-800 dark:text-gray-100">Заявка на ремонт</h4>
          <select value={roomId} onChange={(e) => { setRoomId(e.target.value); setEquipmentId(""); }}
            className="w-full border rounded-lg p-2 dark:bg-gray-700 dark:border-gray-600" aria-label="Переговорная">
            <option value="">Выберите переговорную</option>
            {rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
          </select>
          <select value={equipmentId} onChange={(e) => setEquipmentId(e.target.value)}
            className="w-full border rounded-lg p-2 dark:bg-gray-700 dark:border-gray-600" aria-label="Оборудование (необязательно)">
            <option value="">Оборудование не выбрано</option>
            {equipment.filter((item) => String(item.room_id) === roomId).map((item) =>
              <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={180}
            placeholder="Что неисправно? *" className="w-full border rounded-lg p-2 dark:bg-gray-700 dark:border-gray-600" />
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} rows={3}
            placeholder="Описание проблемы" className="w-full border rounded-lg p-2 dark:bg-gray-700 dark:border-gray-600" />
          <div className="flex gap-2">
            <select value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}
              className="flex-1 border rounded-lg p-2 dark:bg-gray-700 dark:border-gray-600" aria-label="Приоритет">
              <option value="low">Низкий</option><option value="normal">Обычный</option>
              <option value="high">Высокий</option><option value="urgent">Срочный</option>
            </select>
            <button disabled={saving} onClick={() => void submitRequest()}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white disabled:opacity-50">
              Отправить
            </button>
          </div>
        </div>

        {isAdmin && (
          <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-3">
            <h4 className="font-semibold text-sm text-gray-800 dark:text-gray-100">Добавить в инвентаризацию</h4>
            <select value={itemRoomId} onChange={(e) => setItemRoomId(e.target.value)}
              className="w-full border rounded-lg p-2 dark:bg-gray-700 dark:border-gray-600" aria-label="Переговорная для оборудования">
              <option value="">Выберите переговорную</option>
              {rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
            </select>
            <input value={itemName} onChange={(e) => setItemName(e.target.value)} maxLength={160}
              placeholder="Название оборудования *" className="w-full border rounded-lg p-2 dark:bg-gray-700 dark:border-gray-600" />
            <input value={inventoryNumber} onChange={(e) => setInventoryNumber(e.target.value)} maxLength={100}
              placeholder="Инвентарный номер" className="w-full border rounded-lg p-2 dark:bg-gray-700 dark:border-gray-600" />
            <button disabled={saving} onClick={() => void addEquipment()}
              className="px-4 py-2 rounded-lg bg-slate-700 text-white disabled:opacity-50">Добавить оборудование</button>
          </div>
        )}
      </div>

      {loading ? <p className="text-sm text-gray-500">Загрузка…</p> : (
        <>
          {isAdmin && (
            <div className="space-y-2">
              <h4 className="font-semibold text-sm text-gray-800 dark:text-gray-100">Инвентаризация</h4>
              {equipment.length === 0 ? <p className="text-sm text-gray-500">Оборудование пока не добавлено.</p> :
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {equipment.map((item) => (
                    <div key={item.id} className="border border-gray-200 dark:border-gray-700 rounded-lg p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-sm text-gray-800 dark:text-gray-100">{item.name}</p>
                        <p className="text-xs text-gray-500">{item.room?.name || "Переговорная"} · {item.inventory_number || "Без инв. номера"}</p>
                        <p className="text-xs text-gray-500">{equipmentLabel[item.status]}</p>
                      </div>
                      <button onClick={() => void updateEquipmentStatus(item)} className="text-xs px-2 py-1 rounded border dark:border-gray-600">
                        Изменить статус
                      </button>
                    </div>
                  ))}
                </div>}
            </div>
          )}

          <div className="space-y-2">
            <h4 className="font-semibold text-sm text-gray-800 dark:text-gray-100">Заявки ({requests.length})</h4>
            {requests.length === 0 ? <p className="text-sm text-gray-500">Заявок пока нет.</p> :
              <div className="space-y-2">
                {requests.map((item) => (
                  <article key={item.id} className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
                    <div className="flex flex-wrap justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-gray-800 dark:text-gray-100">{item.title}</p>
                        <p className="text-xs text-gray-500">{item.room?.name || "Переговорная"}{item.equipment?.name ? " · " + item.equipment.name : ""}</p>
                      </div>
                      <span className="text-xs rounded-full bg-gray-100 dark:bg-gray-700 px-2 py-1">{statusLabel[item.status]}</span>
                    </div>
                    {item.description && <p className="text-sm text-gray-600 dark:text-gray-300 mt-2">{item.description}</p>}
                    <p className="text-xs text-gray-400 mt-2">{item.requester?.name || "Заявитель"} · {new Date(item.created_at).toLocaleString("ru-RU")}</p>
                    {isAdmin && item.status !== "resolved" && item.status !== "rejected" && (
                      <div className="flex flex-wrap gap-2 mt-3">
                        <button onClick={() => void updateRequestStatus(item, "in_progress")} className="text-xs px-3 py-1.5 rounded bg-amber-100 text-amber-800">В работу</button>
                        <button onClick={() => void updateRequestStatus(item, "resolved")} className="text-xs px-3 py-1.5 rounded bg-green-100 text-green-800">Завершить</button>
                        <button onClick={() => void updateRequestStatus(item, "rejected")} className="text-xs px-3 py-1.5 rounded bg-red-100 text-red-700">Отклонить</button>
                      </div>
                    )}
                  </article>
                ))}
              </div>}
          </div>
        </>
      )}
    </section>
  );
}
