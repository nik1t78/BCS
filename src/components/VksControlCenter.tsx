import { useEffect, useMemo, useState } from "react";
import { Meeting } from "../types";
import { rsvpAPI, roomMaintenanceAPI } from "../api/client";

type Props = {
  meetings: Meeting[];
  onOpenLinks: () => void;
  onOpenRooms: () => void;
};

type RequestItem = {
  id: number;
  title: string;
  status: string;
  priority: string;
  room?: { name?: string };
  requester?: { name?: string };
};

const dateTime = (meeting: Meeting) =>
  new Date(`${meeting.date}T${String(meeting.startTime || "00:00").slice(0, 5)}:00`);
const active = (meeting: Meeting) => !["cancelled", "completed"].includes(meeting.status);

// prettier-ignore
export default function VksControlCenter({ meetings, onOpenLinks, onOpenRooms }: Props) {
  const [now, setNow] = useState<number | null>(null);
  const [pending, setPending] = useState<{ meeting: Meeting; count: number }[]>([]);
  const [requests, setRequests] = useState<RequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);
  const [expandedCard, setExpandedCard] = useState<"pending" | "support" | null>(null);

  useEffect(() => {
    const updateNow = () => setNow(Date.now());
    updateNow();
    const interval = window.setInterval(updateNow, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const upcoming = useMemo(
    () =>
      now === null
        ? []
        : meetings
            .filter((meeting) => active(meeting) && dateTime(meeting).getTime() >= now)
            .sort((a, b) => dateTime(a).getTime() - dateTime(b).getTime()),
    [meetings, now]
  );
  const missingLinks = upcoming.filter((meeting) => !meeting.link?.trim());
  const supportMeetings = upcoming.filter((meeting) => meeting.requiresSupport);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const load = async () => {
      const nextErrors: string[] = [];
      const rsvpResults = await Promise.all(
        upcoming.slice(0, 30).map(async (meeting) => {
          try {
            const result = await rsvpAPI.get(String(meeting.id));
            const summary = result?.summary ?? result?.data?.summary;
            const count = Number(summary?.pending ?? 0);
            return count > 0 ? { meeting, count } : null;
          } catch {
            nextErrors.push(`Не удалось получить подтверждения: ${meeting.title}`);
            return null;
          }
        })
      );
      let requestItems: RequestItem[] = [];
      try {
        const result = await roomMaintenanceAPI.requests();
        requestItems = result?.data ?? [];
      } catch {
        nextErrors.push("Не удалось загрузить заявки технического обслуживания.");
      }
      if (!alive) return;
      setPending(rsvpResults.filter(Boolean) as { meeting: Meeting; count: number }[]);
      setRequests(requestItems.filter((item) => !["resolved", "rejected"].includes(item.status)));
      setErrors(nextErrors);
      setLoading(false);
    };
    void load();
    return () => {
      alive = false;
    };
  }, [upcoming]);

  const openCount = requests.length;
  const cards = [
    { label: "Встреч без ссылки", value: missingLinks.length, tone: "amber", icon: "fa-link", action: onOpenLinks },
    {
      label: "Встреч с ожидающими ответами",
      value: pending.length,
      tone: "blue",
      icon: "fa-user-clock",
      action: () => setExpandedCard((current) => current === "pending" ? null : "pending"),
    },
    {
      label: "Нужна техподдержка",
      value: supportMeetings.length,
      tone: "purple",
      icon: "fa-headset",
      action: () => setExpandedCard((current) => current === "support" ? null : "support"),
    },
    {
      label: "Заявки по оборудованию",
      value: openCount,
      tone: "red",
      icon: "fa-screwdriver-wrench",
      action: onOpenRooms,
    },
  ];

  return (
    <section className="space-y-5">
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 to-blue-900 p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-blue-200">Администрирование ВКС</p>
            <h2 className="mt-1 text-2xl font-bold">Единый центр управления</h2>
            <p className="mt-1 text-sm text-blue-100">Проблемы и ближайшие встречи собраны в одном месте.</p>
          </div>
          <button onClick={onOpenLinks} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-blue-50">
            <i className="fas fa-link mr-2" />Проверить ссылки
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <button key={card.label} type="button" onClick={card.action} aria-expanded={card.label === "Встреч с ожидающими ответами" ? expandedCard === "pending" : card.label === "Нужна техподдержка" ? expandedCard === "support" : undefined}
            className={`rounded-xl border p-4 text-left shadow-sm transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${card.tone === "amber" ? "border-amber-200 bg-amber-50 dark:bg-amber-900/10" : card.tone === "blue" ? "border-blue-200 bg-blue-50 dark:bg-blue-900/10" : card.tone === "purple" ? "border-purple-200 bg-purple-50 dark:bg-purple-900/10" : "border-red-200 bg-red-50 dark:bg-red-900/10"} cursor-pointer dark:border-gray-700`}>
            <div className="flex items-center justify-between">
              <span className="text-sm text-gray-600 dark:text-gray-300">{card.label}</span>
              <i className={`fas ${card.icon} text-lg opacity-70`} />
            </div>
            <p className="mt-2 text-3xl font-bold text-gray-900 dark:text-white">{loading ? "…" : card.value}</p>
          </button>
        ))}
      </div>

      {errors.length > 0 && <div role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">{errors.join(" ")}</div>}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="font-semibold"><i className="fas fa-exclamation-triangle mr-2 text-amber-500" />Встречи без ссылки</h3>
            <button onClick={onOpenLinks} className="text-sm font-medium text-blue-600 hover:underline">Открыть список</button>
          </div>
          {missingLinks.length === 0 ? <p className="text-sm text-gray-500">Нет предстоящих встреч без ссылки.</p> :
            <ul className="space-y-2">{missingLinks.slice(0, 8).map((meeting) => <li key={meeting.id} className="flex items-start justify-between gap-3 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-900/10">
              <div><p className="font-medium">{meeting.title}</p><p className="text-xs text-gray-500">{meeting.date} · {meeting.startTime} · {meeting.room || "Зал не указан"}</p></div>
              <span className="shrink-0 rounded-full bg-amber-200 px-2 py-1 text-xs text-amber-900">Нет ссылки</span>
            </li>)}</ul>}
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="font-semibold"><i className="fas fa-user-clock mr-2 text-blue-500" />Не подтверждено участие</h3>
            <span className="text-xs text-gray-500">До 30 ближайших встреч</span>
          </div>
          {loading ? <p className="text-sm text-gray-500">Загрузка подтверждений…</p> : pending.length === 0 ? <p className="text-sm text-gray-500">Нет встреч с ожидающими ответами или данные недоступны.</p> :
            <ul className="space-y-2">{pending.slice(0, expandedCard === "pending" ? pending.length : 8).map(({ meeting, count }) => <li key={meeting.id} className="rounded-lg bg-blue-50 p-3 text-sm dark:bg-blue-900/10">
              <p className="font-medium">{meeting.title}</p><p className="text-xs text-gray-500">{meeting.date} · {meeting.startTime} · Не ответили: {count}</p>
            </li>)}</ul>}
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <h3 className="mb-3 font-semibold"><i className="fas fa-headset mr-2 text-purple-500" />Встречи с техническим сопровождением</h3>
          {supportMeetings.length === 0 ? <p className="text-sm text-gray-500">Нет предстоящих встреч с запросом техподдержки.</p> :
            <ul className="space-y-2">{supportMeetings.slice(0, expandedCard === "support" ? supportMeetings.length : 8).map((meeting) => <li key={meeting.id} className="rounded-lg bg-purple-50 p-3 text-sm dark:bg-purple-900/10"><p className="font-medium">{meeting.title}</p><p className="text-xs text-gray-500">{meeting.date} · {meeting.startTime} · {meeting.room || "Зал не указан"}</p></li>)}</ul>}
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div className="mb-3 flex items-center justify-between gap-2"><h3 className="font-semibold"><i className="fas fa-tools mr-2 text-red-500" />Технические заявки</h3><button onClick={onOpenRooms} className="text-sm font-medium text-blue-600 hover:underline">Открыть обслуживание</button></div>
          {loading ? <p className="text-sm text-gray-500">Загрузка заявок…</p> : requests.length === 0 ? <p className="text-sm text-gray-500">Открытых технических заявок нет.</p> :
            <ul className="space-y-2">{requests.slice(0, 8).map((request) => <li key={request.id} className="rounded-lg bg-red-50 p-3 text-sm dark:bg-red-900/10"><p className="font-medium">{request.title}</p><p className="text-xs text-gray-500">{request.room?.name || "Зал"} · {request.status === "open" ? "Новая" : "В работе"} · {request.priority}</p></li>)}</ul>}
        </div>
      </div>
      <p className="text-xs text-gray-500">Сводка использует текущие данные встреч, RSVP и заявок. Состояние оборудования и телевизоров проверяется в соответствующих разделах.</p>
    </section>
  );
}
