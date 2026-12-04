<?php

declare(strict_types=1);

$root = dirname(__DIR__);
$autopilot = file_get_contents($root . '/app/Console/Commands/VksAutopilot.php');
$analytics = file_get_contents($root . '/app/Http/Controllers/Api/AnalyticsController.php');
$admin = file_get_contents($root . '/../src/components/AdminPanel.tsx');
$calendar = file_get_contents($root . '/../src/components/OutlookCalendar.tsx');
$schedule = file_get_contents($root . '/../src/components/Schedule.tsx');
$dashboard = file_get_contents($root . '/../src/components/Dashboard.tsx');
$user = file_get_contents($root . '/../src/components/UserPanel.tsx');
$meetingController = file_get_contents($root . '/app/Http/Controllers/Api/MeetingController.php');
$exports = file_get_contents($root . '/../src/components/ReportsExport.tsx');
$docs = file_get_contents($root . '/../docs/YANDEX-TELEMOST-INTEGRATION.md');
$startup = file_get_contents($root . '/../START-BCS-WINDOWS.ps1');
$backupCommand = file_get_contents($root . '/app/Console/Commands/BackupDatabase.php');

$checks = [
    'automatic Telemost creation is disabled' =>
        str_contains($autopilot, 'Автоматическое создание ВКС отключено')
        && !str_contains($autopilot, 'CreateVksLinkJob::dispatch'),
    'admin has a dedicated link control and reminder section' =>
        str_contains($admin, 'Контроль ссылок и напоминания по ВКС')
        && str_contains($admin, 'id: "vks-links"')
        && str_contains($admin, 'label: "Ссылки и напоминания"')
        && str_contains($admin, '!m.link')
        && str_contains($admin, 'daysUntilMeeting')
        && str_contains($admin, 'Напоминание администратору будет за 2 дня'),
    'admin has an inline VKS request collection with direct link saving' =>
        str_contains($admin, 'Контроль ссылок и напоминания по ВКС')
        && str_contains($admin, 'vksLinkDrafts')
        && str_contains($admin, 'Сохранить ссылку')
        && str_contains($admin, 'Нужна ссылка')
        && str_contains($admin, 'Ссылка добавлена')
        && str_contains($admin, 'vksLinkView === "all"')
        && str_contains($admin, 'refreshRequests(), 30_000')
        && str_contains($admin, 'user.role === "admin" ? "vks-links" : "users"'),
    'obsolete VKS link journal UI and data loading are removed' =>
        !str_contains($admin, 'label: "Журнал ВКС"')
        && !str_contains($admin, 'id: "botlog"')
        && !str_contains($admin, 'Журнал создания ссылок ВКС')
        && !str_contains($admin, 'activeTab === "botlog"')
        && !str_contains($admin, 'loadBotLog('),
    'admins see link state in all calendar and meeting-list views' =>
        str_contains($calendar, 'showVksLinkStatus')
        && str_contains($calendar, 'НЕТ ССЫЛКИ')
        && str_contains($calendar, 'ССЫЛКА ЕСТЬ')
        && str_contains($schedule, 'showVksLinkStatus={isAdminLike}')
        && str_contains($dashboard, 'showVksLinkStatus={user.role === "admin" || user.role === "moderator"}')
        && str_contains($admin, 'Ссылка ВКС')
        && str_contains($admin, 'Нужна ссылка'),
    'admins see link status throughout calendars and meeting lists' =>
        str_contains($calendar, 'showVksLinkStatus')
        && str_contains($calendar, 'НЕТ ССЫЛКИ')
        && str_contains($calendar, 'ССЫЛКА ЕСТЬ')
        && str_contains($admin, 'Ссылка ВКС')
        && str_contains($admin, 'Нужна ссылка')
        && str_contains($schedule, 'showVksLinkStatus={isAdminLike}')
        && str_contains($dashboard, 'showVksLinkStatus={user.role === "admin" || user.role === "moderator"}'),
    'users can explicitly choose who adds the VKS link' =>
        str_contains($user, 'Кто добавит ссылку на ВКС?')
        && str_contains($user, 'У меня уже есть ссылка')
        && str_contains($user, 'Ссылку добавит администратор')
        && str_contains($user, 'required={linkMode === "mine"}')
        && str_contains($user, 'Вставьте готовую HTTPS-ссылку'),
    'users are told that an empty link creates an admin request' =>
        str_contains($user, 'оставьте поле пустым')
        && str_contains($user, 'администратор получит заявку')
        && str_contains($user, 'Ожидает ссылку администратора')
        && str_contains($user, 'Ссылка готова')
        && str_contains($user, 'Создать ВКС')
        && str_contains($user, 'link: e.target.value')
        && !str_contains($user, 'Платформа видеосвязи')
        && str_contains($user, 'sanitizeVksLink(payload.link)'),
    'new meeting form shows the dated H drive reminder' =>
        str_contains($user, 'Необходимо положить ссылку на ВКС на сетевой диск H:\\ВКС от')
        && str_contains($user, 'formatRuDate(serverTodayKey())'),
    'empty link creates an admin request and does not create Telemost conference' =>
        str_contains($meetingController, "vks_link_status' => 'requested'")
        && str_contains($meetingController, "'type' => 'vks-link-request'")
        && !str_contains($meetingController, 'CreateVksLinkJob::dispatch'),
    'organizer is notified when an administrator adds the missing link' =>
        str_contains($meetingController, "'title' => 'Ссылка на ВКС готова'")
        && str_contains($meetingController, "'type' => 'vks-link-added'")
        && str_contains($meetingController, '$oldMeetingLink'),
    'Windows startup reads backup filename without nested shell quoting' =>
        !str_contains($startup, 'sh -lc')
        && str_contains($startup, 'BACKUP_FILE=')
        && str_contains($startup, "backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_")
        && str_contains($backupCommand, "BACKUP_FILE=' . basename(\$target)"),
    'analytics include cancelled meetings and no-show attendance' =>
        str_contains($analytics, "'cancelled' => " . '$cancelled')
        && str_contains($analytics, "'no_show' => " . '$noShows')
        && str_contains($analytics, "'no_show'"),
    'analytics include equipment status and room usage' =>
        str_contains($analytics, 'equipment_by_status')
        && str_contains($analytics, 'equipment_room_usage')
        && str_contains($analytics, 'room_equipment'),
    'Excel and PDF exports include analytics and equipment usage' =>
        str_contains($exports, 'addWorksheet("Оборудование")')
        && str_contains($exports, 'printSchedule(rows, from, to, popup, analytics)')
        && str_contains($exports, 'equipmentRows'),
    'VKS documentation describes manual link requests and disabled automatic creation' =>
        str_contains($docs, 'отключено автоматическое создание конференций')
        && str_contains($docs, 'Ссылки ВКС'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All analytics and manual VKS-link regression checks passed." . PHP_EOL;
