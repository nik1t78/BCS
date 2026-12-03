import React, { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../api/client";

export default function RoomMaintenancePanel({ user }: { user: { role: string } }) {
  const canManage = user.role === "admin" || user.role === "moderator";
  const [rooms, setRooms] = useState<any[]>([]);
  const [selectedRoom, setSelectedRoom] = useState("");
  const [items, setItems] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [itemForm, setItemForm] = useState({ name: "", category: "camera", status: "working", serial_number: "", notes: "" });
  const [ticketForm, setTicketForm] = useState({ equipment_item_id: "", title: "", description: "", priority: "normal" });

  const loadRooms = useCallback(async () => {
    try {
      const [r, u] = await Promise.all([apiRequest("/rooms"), apiRequest("/users")]);
      const list = Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : [];
      setRooms(list);
      setUsers(Array.isArray(u?.data) ? u.data : Array.isArray(u) ? u : []);
      if (!selectedRoom && list.length) setSelectedRoom(String(list[0].id));
    } catch (e: any) { setMessage(e?.message || "Не удалось загрузить залы"); }
  }, [selectedRoom]);

  const loadRoom = useCallback(async () => {
    if (!selectedRoom) return;
    setLoading(true);
    try {
      const data = await apiRequest(`/rooms/${selectedRoom}/maintenance`);
      setItems(data?.items ?? []);
      setRequests(data?.requests ?? []);
    } catch (e: any) { setMessage(e?.message || "Не удалось загрузить обслуживание зала"); }
    finally { setLoading(false); }
  }, [selectedRoom]);

  useEffect(() => { void loadRooms(); }, [loadRooms]);
  useEffect(() => { void loadRoom(); }, [loadRoom]);

  const addItem = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/rooms/${selectedRoom}/equipment-items`, { method: "POST", body: JSON.stringify(itemForm) });
      setItemForm({ name: "", category: "camera", status: "working", serial_number: "", notes: "" });
      setMessage("Оборудование добавлено в инвентарную карточку.");
      await loadRoom();
    } catch (e: any) { setMessage(e?.message || "Не удалось добавить оборудование"); }
  };

  const updateItem = async (item: any, status: string) => {
    try {
      await apiRequest(`/equipment-items/${item.id}`, { method: "PUT", body: JSON.stringify({ status }) });
      await loadRoom();
    } catch (e: any) { setMessage(e?.message || "Не удалось обновить состояние оборудования"); }
  };

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/rooms/${selectedRoom}/maintenance-requests`, {
        method: "POST",
        body: JSON.stringify({ ...ticketForm, equipment_item_id: ticketForm.equipment_item_id || null }),
      });
      setTicketForm({ equipment_item_id: "", title: "", description: "", priority: "normal" });
      setMessage("Заявка на ремонт создана. Зал автоматически заблокирован для новых бронирований до закрытия работ.");
      await Promise.all([loadRoom(), loadRooms()]);
    } catch (e: any) { setMessage(e?.message || "Не удалось создать заявку"); }
  };

  const updateTicket = async (ticket: any, status: string, responsible_id: string) => {
    try {
      await apiRequest(`/maintenance-requests/${ticket.id}`, {
        method: "PUT",
        body: JSON.stringify({ status, responsible_id: responsible_id || null }),
      });
      setMessage("Статус заявки сохранён.");
      await Promise.all([loadRoom(), loadRooms()]);
    } catch (e: any) { setMessage(e?.message || "Не удалось обновить заявку"); }
  };

  const room = rooms.find((r) => String(r.id) === selectedRoom);
  const statusLabel: Record<string, string> = { working: "Работает", broken: "Неисправно", repair: "В ремонте" };
  const ticketLabel: Record<string, string> = { open: "Открыта", in_progress: "В работе", resolved: "Исправлено", cancelled: "Отменена" };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-semibold text-gray-800 dark:text-gray-100">Техническое обслуживание залов</h2><p className="text-sm text-gray-500">Инвентаризация камер, микрофонов, ТВ, компьютеров и заявки на ремонт</p></div>
        <button onClick={() => void Promise.all([loadRooms(), loadRoom()])} className="rounded-lg bg-gray-100 dark:bg-gray-700 px-3 py-2 text-sm"><i className="fas fa-sync-alt mr-2"></i>Обновить</button>
      </div>
      {message && <div className="rounded-lg bg-blue-50 dark:bg-blue-900/20 p-3 text-sm text-blue-800 dark:text-blue-200">{message}</div>}
      <section className="rounded-xl bg-white dark:bg-gray-800 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm font-medium">Зал</label>
          <select value={selectedRoom} onChange={(e) => setSelectedRoom(e.target.value)} className="min-w-60 rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600">{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          {room && <span className={`rounded-full px-3 py-1 text-xs font-medium ${room.is_active ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>{room.is_active ? "Доступен для бронирования" : "Заблокирован / неактивен"}</span>}
        </div>
      </section>
      {canManage && <section className="rounded-xl bg-white dark:bg-gray-800 p-4 shadow-sm space-y-3">
        <h3 className="font-semibold">Инвентаризация оборудования</h3>
        <form onSubmit={addItem} className="grid grid-cols-1 md:grid-cols-6 gap-2">
          <input required placeholder="Название устройства" value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} className="md:col-span-2 rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <select value={itemForm.category} onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600"><option value="camera">Камера</option><option value="microphone">Микрофон</option><option value="display">ТВ / экран</option><option value="computer">Компьютер</option><option value="codec">ВКС-кодек</option><option value="other">Другое</option></select>
          <select value={itemForm.status} onChange={(e) => setItemForm({ ...itemForm, status: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600"><option value="working">Работает</option><option value="broken">Неисправно</option><option value="repair">В ремонте</option></select>
          <input placeholder="Серийный номер" value={itemForm.serial_number} onChange={(e) => setItemForm({ ...itemForm, serial_number: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <input placeholder="Примечание" value={itemForm.notes} onChange={(e) => setItemForm({ ...itemForm, notes: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <button className="md:col-span-6 justify-self-start rounded-lg bg-blue-600 px-4 py-2 text-white text-sm">Добавить устройство</button>
        </form>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-gray-500"><th className="p-2">Устройство</th><th className="p-2">Категория</th><th className="p-2">Серийный номер</th><th className="p-2">Состояние</th></tr></thead><tbody>{items.map((item) => <tr key={item.id} className="border-t dark:border-gray-700"><td className="p-2">{item.name}</td><td className="p-2">{item.category}</td><td className="p-2">{item.serial_number || "—"}</td><td className="p-2"><select value={item.status} onChange={(e) => void updateItem(item,e.target.value)} className="rounded border p-1 dark:bg-gray-700 dark:border-gray-600"><option value="working">Работает</option><option value="broken">Неисправно</option><option value="repair">В ремонте</option></select></td></tr>)}</tbody></table>{items.length === 0 && <p className="py-3 text-center text-gray-400">Оборудование ещё не внесено</p>}</div>
      </section>}
      <section className="rounded-xl bg-white dark:bg-gray-800 p-4 shadow-sm space-y-3">
        <h3 className="font-semibold">Заявка на неисправность / ремонт</h3>
        <form onSubmit={createTicket} className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <select value={ticketForm.equipment_item_id} onChange={(e) => setTicketForm({ ...ticketForm, equipment_item_id: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600"><option value="">Зал / общее</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
          <input required placeholder="Что неисправно?" value={ticketForm.title} onChange={(e) => setTicketForm({ ...ticketForm, title: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <select value={ticketForm.priority} onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600"><option value="low">Низкий приоритет</option><option value="normal">Обычный</option><option value="high">Высокий</option><option value="critical">Критический</option></select>
          <input placeholder="Описание" value={ticketForm.description} onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <button className="md:col-span-4 justify-self-start rounded-lg bg-orange-600 px-4 py-2 text-white text-sm">Создать заявку и заблокировать зал</button>
        </form>
      </section>
      <section className="rounded-xl bg-white dark:bg-gray-800 p-4 shadow-sm space-y-3">
        <h3 className="font-semibold">История ремонта и ответственные</h3>
        {loading ? <p className="text-sm text-gray-400">Загрузка…</p> : requests.length === 0 ? <p className="text-sm text-gray-400">Заявок пока нет</p> : requests.map((ticket) => <div key={ticket.id} className="border-t dark:border-gray-700 pt-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><b className="text-sm">{ticket.title}</b><p className="text-xs text-gray-500">{ticket.item?.name ?? "Зал целиком"} · {ticket.requester?.name ?? "Пользователь"} · {new Date(ticket.created_at).toLocaleString("ru-RU")}</p></div><span className="text-xs rounded-full bg-gray-100 dark:bg-gray-700 px-2 py-1">{ticketLabel[ticket.status] ?? ticket.status}</span></div>
          {ticket.description && <p className="text-sm text-gray-600 dark:text-gray-300">{ticket.description}</p>}
          {canManage && <div className="flex flex-wrap gap-2"><select defaultValue={ticket.status} onChange={(e) => void updateTicket(ticket,e.target.value,String(ticket.responsible_id ?? ""))} className="rounded border p-2 text-sm dark:bg-gray-700 dark:border-gray-600"><option value="open">Открыта</option><option value="in_progress">В работе</option><option value="resolved">Исправлено</option><option value="cancelled">Отменена</option></select><select defaultValue={ticket.responsible_id ?? ""} onChange={(e) => void updateTicket(ticket,ticket.status,e.target.value)} className="rounded border p-2 text-sm dark:bg-gray-700 dark:border-gray-600"><option value="">Не назначен</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>}
        </div>)}
      </section>
    </div>
  );
}
