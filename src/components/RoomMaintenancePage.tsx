import { useEffect, useState } from "react";
import { roomsAPI } from "../api/client";
import RoomMaintenanceCenter from "./RoomMaintenanceCenter";
import { User } from "../types";

type RoomOption = { id: string | number; name: string };
export default function RoomMaintenancePage({ user }: { user: User }) {
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    roomsAPI.list().then((response: any) => {
      if (!active) return;
      const list = Array.isArray(response?.data) ? response.data : Array.isArray(response) ? response : [];
      setRooms(list.map((room: any) => ({ id: room.id, name: room.name })));
    }).catch((e: any) => { if (active) setError(e?.message || "Не удалось загрузить переговорные"); });
    return () => { active = false; };
  }, []);
  return <div className="space-y-3">
    <div><h2 className="text-xl font-bold text-gray-800 dark:text-gray-100">Обслуживание переговорных</h2>
      <p className="text-sm text-gray-500">Инвентаризация, неисправности и заявки на ремонт</p></div>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <RoomMaintenanceCenter isAdmin={user.role === "admin" || user.role === "moderator"} rooms={rooms} />
  </div>;
}
