import React, { useState } from "react";
import { authAPI, adminLoadAPI } from "../api/client";
import { mapMeeting } from "../store-api";
import { expandOccurrences } from "../utils/recurrence";

type ExportMeeting = {
  id: number;
  title: string;
  date: string;
  start_time: string;
  end_time: string;
  room?: string | null;
  status: string;
  recurring?: string | null;
  organizer?: { name?: string | null } | null;
  participants?: unknown[] | null;
};

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const addDaysKey = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const safeText = (value: unknown) =>
  String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim();

const statusLabels: Record<string, string> = {
  scheduled: "Запланирована",
  "in-progress": "Идёт",
  completed: "Завершена",
  cancelled: "Отменена",
};

async function loadMeetings(from: string, to: string, status: string): Promise<ExportMeeting[]> {
  const rawRows: any[] = [];
  let page = 1;

  for (;;) {
    const params = new URLSearchParams({
      per_page: "200",
      page: String(page),
      sort: "date",
      direction: "asc",
    });
    const response = await authAPI.rawGet(`/meetings?${params.toString()}`);
    const data = Array.isArray(response?.data) ? response.data : Array.isArray(response) ? response : [];
    rawRows.push(...data);

    const lastPage = Number(response?.last_page ?? response?.meta?.last_page ?? page);
    if (page >= lastPage || data.length === 0) break;
    page += 1;
  }

  // Повторяющиеся серии разворачиваем в выбранном диапазоне так же, как календарь.
  const mapped = rawRows.map(mapMeeting);
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const occurrences = expandOccurrences(mapped, new Date(fy, fm - 1, fd), new Date(ty, tm - 1, td));

  return occurrences
    .filter((meeting) => !status || meeting.status === status)
    .map((meeting: any) => ({
      ...meeting,
      start_time: meeting.startTime,
      end_time: meeting.endTime,
      organizer: meeting.organizer,
      participants: meeting.participants,
    })) as ExportMeeting[];
}

function printSchedule(rows: ExportMeeting[], from: string, to: string, popup: Window, analytics: any) {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
  };
  const esc = (value: unknown) => safeText(value).replace(/[&<>"]/g, (character) => entities[character] ?? character);
  const tableRows = rows
    .map(
      (meeting) => `<tr>
        <td>${esc(meeting.date)}</td>
        <td>${esc(String(meeting.start_time || "").slice(0, 5))}–${esc(String(meeting.end_time || "").slice(0, 5))}</td>
        <td>${esc(meeting.title)}</td>
        <td>${esc(meeting.room || "Онлайн")}</td>
        <td>${esc(meeting.organizer?.name || "—")}</td>
        <td>${esc(statusLabels[meeting.status] || meeting.status)}</td>
        <td>${Array.isArray(meeting.participants) ? meeting.participants.length : 0}</td>
      </tr>`
    )
    .join("");
  const reportSummary = `
    <div class="summary">
      Проведено за последние 26 недель: <b>${analytics?.totals?.past_period ?? "—"}</b> ·
      Отменено за последние 26 недель: <b>${analytics?.totals?.cancelled ?? "—"}</b> ·
      Неявки за последние 26 недель: <b>${analytics?.totals?.no_show ?? "—"}</b><br>
      Оборудование: работает <b>${analytics?.equipment_by_status?.working ?? 0}</b>,
      неисправно <b>${analytics?.equipment_by_status?.broken ?? 0}</b>,
      в ремонте <b>${analytics?.equipment_by_status?.repair ?? 0}</b>
    </div>
  `;
  const equipmentRows = (analytics?.equipment_room_usage ?? [])
    .map(
      (item: any) =>
        `<tr><td>${esc(item.room)}</td><td>${esc(item.equipment_count)}</td><td>${esc(item.meetings_count)}</td></tr>`
    )
    .join("");

  popup.document.open();
  popup.document.write(`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <title>Расписание ВКС</title>
  <style>
    body { font: 12px Arial, sans-serif; color: #172033; margin: 24px; }
    h1 { font-size: 20px; margin: 0 0 6px; }
    p { color: #596579; margin: 0 0 18px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #cbd5e1; padding: 7px; text-align: left; vertical-align: top; }
    th { background: #eaf0f8; }
    .summary { margin: 0 0 14px; font-size: 12px; }
    @media print { body { margin: 10mm; } button { display: none; } }
  </style>
</head>
<body>
  <h1>Расписание видеоконференций</h1>
  <p>Период: ${esc(from)} — ${esc(to)} · Сформировано: ${esc(new Date().toLocaleString("ru-RU"))}</p>
  <div class="summary">Всего записей: <b>${rows.length}</b></div>
  ${reportSummary}
  <h2>Загрузка залов и оборудования</h2>
  <table>
    <thead>
      <tr><th>Зал</th><th>Единиц оборудования</th><th>ВКС за последние 26 недель</th></tr>
    </thead>
    <tbody>${equipmentRows || '<tr><td colspan="3">Нет данных</td></tr>'}</tbody>
  </table>
  <h2>Расписание</h2>
  <table>
    <thead>
      <tr>
        <th>Дата</th><th>Время</th><th>Тема</th><th>Зал / формат</th><th>Организатор</th><th>Статус</th><th>Участники</th>
      </tr>
    </thead>
    <tbody>${tableRows || '<tr><td colspan="7">За выбранный период встреч нет</td></tr>'}</tbody>
  </table>
  <script>window.onload = () => setTimeout(() => window.print(), 300);</script>
</body>
</html>`);
  popup.document.close();
}

export default function ReportsExport() {
  const [from, setFrom] = useState(todayKey());
  const [to, setTo] = useState(addDaysKey(30));
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<"excel" | "pdf" | null>(null);
  const [error, setError] = useState("");
  const [lastCount, setLastCount] = useState<number | null>(null);

  const getRows = async () => {
    if (!from || !to || from > to) {
      throw new Error("Укажите корректный период: дата начала не должна быть позже даты окончания.");
    }
    return loadMeetings(from, to, status);
  };

  const exportExcel = async () => {
    setBusy("excel");
    setError("");

    try {
      const rows = await getRows();
      const analytics = await adminLoadAPI.get(26);
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "BCS · ВКС";
      workbook.created = new Date();

      const sheet = workbook.addWorksheet("Расписание", {
        views: [{ state: "frozen", ySplit: 1 }],
      });
      sheet.columns = [
        { header: "Дата", key: "date", width: 14 },
        { header: "Начало", key: "start", width: 10 },
        { header: "Окончание", key: "end", width: 10 },
        { header: "Тема", key: "title", width: 38 },
        { header: "Зал / формат", key: "room", width: 22 },
        { header: "Организатор", key: "organizer", width: 24 },
        { header: "Статус", key: "status", width: 18 },
        { header: "Участников", key: "participants", width: 14 },
        { header: "Повторение", key: "recurring", width: 16 },
      ];

      rows.forEach((meeting) => {
        sheet.addRow({
          date: meeting.date,
          start: String(meeting.start_time || "").slice(0, 5),
          end: String(meeting.end_time || "").slice(0, 5),
          title: safeText(meeting.title),
          room: safeText(meeting.room || "Онлайн"),
          organizer: safeText(meeting.organizer?.name || "—"),
          status: statusLabels[meeting.status] || meeting.status,
          participants: Array.isArray(meeting.participants) ? meeting.participants.length : 0,
          recurring: meeting.recurring && meeting.recurring !== "none" ? meeting.recurring : "Нет",
        });
      });

      sheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: 9 },
      };
      sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      sheet.getRow(1).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF1D4ED8" },
      };
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber > 1 && rowNumber % 2 === 0) {
          row.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFF1F5F9" },
          };
        }
      });

      const summary = workbook.addWorksheet("Сводка");
      summary.columns = [
        { header: "Показатель", key: "label", width: 32 },
        { header: "Количество", key: "count", width: 18 },
      ];
      summary.addRow({ label: "Период", count: `${from} — ${to}` });
      summary.addRow({ label: "Всего встреч в выбранном периоде", count: rows.length });
      summary.addRow({ label: "Проведено за последние 26 недель", count: analytics?.totals?.past_period ?? 0 });
      summary.addRow({ label: "Отменено за последние 26 недель", count: analytics?.totals?.cancelled ?? 0 });
      summary.addRow({ label: "Неявки участников за последние 26 недель", count: analytics?.totals?.no_show ?? 0 });
      Object.entries(statusLabels).forEach(([key, label]) => {
        summary.addRow({ label, count: rows.filter((meeting) => meeting.status === key).length });
      });

      const byRoom = new Map<string, number>();
      rows.forEach((meeting) => {
        const key = safeText(meeting.room || "Онлайн");
        byRoom.set(key, (byRoom.get(key) || 0) + 1);
      });
      summary.addRow({ label: "— По залам —", count: "" });
      [...byRoom.entries()].sort((a, b) => b[1] - a[1]).forEach(([label, count]) => summary.addRow({ label, count }));
      summary.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      summary.getRow(1).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF1D4ED8" },
      };
      const equipmentSheet = workbook.addWorksheet("Оборудование");
      equipmentSheet.columns = [
        { header: "Зал", key: "room", width: 30 },
        { header: "Единиц оборудования", key: "equipment", width: 22 },
        { header: "ВКС за период аналитики", key: "meetings", width: 24 },
      ];
      (analytics?.equipment_room_usage ?? []).forEach((item: any) =>
        equipmentSheet.addRow({
          room: item.room,
          equipment: item.equipment_count,
          meetings: item.meetings_count,
        })
      );
      equipmentSheet.addRow({});
      equipmentSheet.addRow({ room: "Статус оборудования", equipment: "Количество" });
      Object.entries(analytics?.equipment_by_status ?? {}).forEach(([status, count]) =>
        equipmentSheet.addRow({
          room:
            status === "working"
              ? "Работает"
              : status === "broken"
                ? "Неисправно"
                : status === "repair"
                  ? "В ремонте"
                  : status,
          equipment: Number(count),
        })
      );
      equipmentSheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      equipmentSheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `vks-schedule-${from}-${to}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setLastCount(rows.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сформировать Excel-файл.");
    } finally {
      setBusy(null);
    }
  };

  const exportPdf = async () => {
    setBusy("pdf");
    setError("");

    try {
      const popup = window.open("", "_blank");
      if (!popup) {
        throw new Error("Браузер заблокировал окно печати. Разрешите всплывающие окна для сайта.");
      }
      const rows = await getRows();
      const analytics = await adminLoadAPI.get(26);
      printSchedule(rows, from, to, popup, analytics);
      setLastCount(rows.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось открыть печатную форму.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div>
        <h3 className="text-lg font-bold text-gray-900 dark:text-white">Экспорт расписания и отчётов</h3>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Выберите период и сформируйте Excel-книгу с расписанием и сводкой либо печатную форму для сохранения в PDF.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm text-gray-600 dark:text-gray-300">
          С даты
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 bg-transparent p-2 dark:border-gray-600"
          />
        </label>
        <label className="text-sm text-gray-600 dark:text-gray-300">
          По дату
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 bg-transparent p-2 dark:border-gray-600"
          />
        </label>
        <label className="text-sm text-gray-600 dark:text-gray-300">
          Статус
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 bg-white p-2 dark:border-gray-600 dark:bg-gray-700"
          >
            <option value="">Все статусы</option>
            {Object.entries(statusLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          disabled={busy !== null}
          onClick={() => void exportExcel()}
          className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy === "excel" ? "Формируем Excel…" : "Скачать Excel (.xlsx)"}
        </button>
        <button
          disabled={busy !== null}
          onClick={() => void exportPdf()}
          className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy === "pdf" ? "Готовим PDF…" : "Печать / сохранить в PDF"}
        </button>
      </div>

      {lastCount !== null && <p className="text-sm text-gray-500">В отчёт включено встреч: {lastCount}.</p>}
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">
          {error}
        </p>
      )}
      <p className="text-xs text-gray-400">
        PDF формируется через штатное окно печати браузера: выберите «Сохранить как PDF». Excel-файл создаётся локально
        в браузере.
      </p>
    </section>
  );
}
