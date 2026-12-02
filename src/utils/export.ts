import { Meeting } from "../types";
import { expandOccurrences } from "./recurrence";

// Длительность в минутах
const durationMinutes = (m: Meeting): number => {
  const [sh, sm] = m.startTime.split(":").map(Number);
  const [eh, em] = m.endTime.split(":").map(Number);
  return Math.max(5, eh * 60 + em - (sh * 60 + sm));
};

const recurringLabel = (m: Meeting): string => {
  switch (m.recurring) {
    case "daily":
      return "Ежедневно";
    case "weekly":
      return "Еженедельно";
    case "monthly":
      return "Ежемесячно";
    default:
      return "Без повтора";
  }
};

const statusLabel = (s: Meeting["status"]): string => {
  switch (s) {
    case "scheduled":
      return "Запланирована";
    case "completed":
      return "Завершена";
    case "cancelled":
      return "Отменена";
    default:
      return s;
  }
};

const priorityLabel = (p: Meeting["priority"]): string => {
  switch (p) {
    case "low":
      return "Низкий";
    case "medium":
      return "Средний";
    case "high":
      return "Высокий";
    default:
      return p;
  }
};

const saveBlob = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

// Экспорт расписания в файл Excel (.xlsx): одна строка на каждый день встречи,
// повторяющиеся встречи разворачиваются на 3 месяца вперёд.
// ExcelJS (~1 МБ) грузится динамически — библиотека не попадает в стартовый
// бандл страницы «Админка», а подгружается только при нажатии «Скачать Excel».
export async function exportToExcel(meetings: Meeting[], username: string): Promise<void> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ВКС Расписание";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Расписание", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = [
    { header: "Название", key: "title", width: 36 },
    { header: "Дата", key: "date", width: 12 },
    { header: "Начало", key: "startTime", width: 9 },
    { header: "Конец", key: "endTime", width: 9 },
    { header: "Длительность, мин", key: "duration", width: 15 },
    { header: "Комната / место", key: "room", width: 20 },
    { header: "Организатор", key: "organizer", width: 20 },
    { header: "Участники", key: "participants", width: 32 },
    { header: "Статус", key: "status", width: 15 },
    { header: "Приоритет", key: "priority", width: 12 },
    { header: "Повтор", key: "recurring", width: 14 },
    { header: "Повтор до", key: "repeatUntil", width: 12 },
    { header: "Ссылка", key: "link", width: 40 },
    { header: "Описание", key: "description", width: 44 },
  ];

  // Стиль шапки
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2563EB" } };
  headerRow.alignment = { vertical: "middle", horizontal: "center" };

  // Разворачываем повторы на 3 месяца вперёд, чтобы в таблице были все ближайшие дни
  const from = new Date();
  const to = new Date();
  to.setDate(to.getDate() + 92);
  const occurrences = expandOccurrences(meetings, from, to);

  occurrences
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`))
    .forEach((m) => {
      const row = sheet.addRow({
        title: m.title,
        date: m.date,
        startTime: m.startTime,
        endTime: m.endTime,
        duration: durationMinutes(m),
        room: m.room || "Онлайн",
        organizer: (m as any).organizerName || username,
        participants: (m.participants || []).join(", "),
        status: statusLabel(m.status),
        priority: priorityLabel(m.priority),
        recurring: recurringLabel(m),
        repeatUntil: m.repeatUntil || "",
        link: m.link || "",
        description: m.description || "",
      });
      if (m.status === "cancelled") {
        row.font = { italic: true, color: { argb: "FF9CA3AF" } };
      }
      if (m.link) {
        const cell = row.getCell("link");
        cell.value = { text: m.link, hyperlink: m.link };
        cell.font = { color: { argb: "FF2563EB" }, underline: true };
      }
    });

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columnCount },
  };

  const buffer = await workbook.xlsx.writeBuffer();
  saveBlob(
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    `vks-raspisanie-${username}.xlsx`
  );
}

/**
 * Печать отчёта через системный диалог браузера. Пользователь выбирает
 * «Сохранить как PDF»; отдельная тяжёлая PDF-библиотека не нужна.
 * Значения экранируются, поскольку в отчётах присутствуют пользовательские данные.
 */
const escapeReportHtml = (value: unknown): string =>
  String(value ?? "—").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] as string);

export function printReportPdf(title: string, headers: string[], rows: unknown[][], subtitle = ""): void {
  const printWindow = window.open("", "_blank", "noopener,noreferrer,width=1100,height=800");
  if (!printWindow) {
    throw new Error("Браузер заблокировал окно отчёта. Разрешите всплывающие окна для сайта.");
  }
  const headerHtml = headers.map((cell) => `<th>${escapeReportHtml(cell)}</th>`).join("");
  const bodyHtml = rows.map((row) =>
    `<tr>${headers.map((_, index) => `<td>${escapeReportHtml(row[index])}</td>`).join("")}</tr>`
  ).join("");
  printWindow.document.open();
  printWindow.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escapeReportHtml(title)}</title>
    <style>
      @page{size:A4 landscape;margin:12mm}body{font:12px Arial,sans-serif;color:#111}
      h1{font-size:20px;margin:0 0 6px}p{color:#555;margin:0 0 16px}
      table{border-collapse:collapse;width:100%;table-layout:fixed}
      th,td{border:1px solid #bbb;padding:6px;vertical-align:top;overflow-wrap:anywhere}
      th{background:#e8eef8;text-align:left}tr{break-inside:avoid}
      @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
    </style></head><body><h1>${escapeReportHtml(title)}</h1>
    <p>${escapeReportHtml(subtitle || `Сформировано: ${new Date().toLocaleString("ru-RU")}`)} · Записей: ${rows.length}</p>
    <table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>
    <script>window.onload=()=>window.print();</script></body></html>`);
  printWindow.document.close();
}

/** Экспорт журнала действий в настоящий XLSX через уже используемый ExcelJS. */
export async function exportAuditToExcel(
  logs: Array<Record<string, any>>,
  filename = "vks-zhurnal-deistviy.xlsx"
): Promise<void> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ВКС Расписание";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Журнал действий", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [
    { header: "Дата и время", key: "createdAt", width: 22 },
    { header: "Пользователь", key: "user", width: 28 },
    { header: "Логин", key: "login", width: 24 },
    { header: "Роль", key: "role", width: 14 },
    { header: "Действие", key: "action", width: 28 },
    { header: "Объект", key: "object", width: 22 },
    { header: "Старые значения", key: "oldValues", width: 48 },
    { header: "Новые значения", key: "newValues", width: 48 },
    { header: "IP", key: "ip", width: 18 },
  ];
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
  logs.forEach((log) => sheet.addRow({
    createdAt: log.created_at ? new Date(log.created_at).toLocaleString("ru-RU") : "",
    user: log.user?.name ?? "Удалённый пользователь",
    login: log.user?.login ?? "",
    role: log.user?.role ?? "",
    action: log.action_label ?? log.action,
    object: [log.auditable_type, log.auditable_id ? `#${log.auditable_id}` : ""].filter(Boolean).join(" "),
    oldValues: JSON.stringify(log.old_values ?? {}),
    newValues: JSON.stringify(log.new_values ?? {}),
    ip: log.ip_address ?? "",
  }));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
  const buffer = await workbook.xlsx.writeBuffer();
  saveBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
}

/** Экспорт расписания в PDF через системный диалог печати браузера. */
export function exportScheduleToPdf(meetings: Meeting[], username: string): void {
  const from = new Date();
  const to = new Date();
  to.setDate(to.getDate() + 92);
  const rows = expandOccurrences(meetings, from, to)
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`))
    .map((m) => [
      m.title, m.date, m.startTime, m.endTime, m.room || "Онлайн",
      (m as any).organizerName || username, (m.participants || []).join(", "),
      statusLabel(m.status), priorityLabel(m.priority),
    ]);
  printReportPdf("Расписание ВКС", ["Название", "Дата", "Начало", "Окончание", "Зал", "Организатор", "Участники", "Статус", "Приоритет"], rows,
    `Период: ${from.toLocaleDateString("ru-RU")} — ${to.toLocaleDateString("ru-RU")}`);
}

