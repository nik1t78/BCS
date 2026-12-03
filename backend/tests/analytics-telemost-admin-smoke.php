<?php

declare(strict_types=1);

$root = dirname(__DIR__);
$autopilot = file_get_contents($root . '/app/Console/Commands/VksAutopilot.php');
$analytics = file_get_contents($root . '/app/Http/Controllers/Api/AnalyticsController.php');
$admin = file_get_contents($root . '/../src/components/AdminPanel.tsx');
$user = file_get_contents($root . '/../src/components/UserPanel.tsx');
$meetingController = file_get_contents($root . '/app/Http/Controllers/Api/MeetingController.php');
$exports = file_get_contents($root . '/../src/components/ReportsExport.tsx');
$docs = file_get_contents($root . '/../docs/YANDEX-TELEMOST-INTEGRATION.md');

$checks = [
    'Telemost autopilot targets the date two calendar days ahead' =>
        str_contains($autopilot, '$linkDueDate = $now->copy()->addDays(2)->toDateString()')
        && str_contains($autopilot, "whereDate('date',"),
    'admin has a dedicated list for upcoming meetings without links' =>
        str_contains($admin, 'Встречи без ссылки Яндекс Телемоста')
        && str_contains($admin, 'id: "telemost"')
        && str_contains($admin, '!m.link'),
    'admin can manually enter a Telemost URL in the meeting form' =>
        str_contains($admin, 'link: e.target.value')
        && str_contains($admin, 'https://telemost.yandex.ru/...'),
    'users can paste a ready link without selecting a platform' =>
        str_contains($user, 'link: e.target.value')
        && !str_contains($user, 'Платформа видеосвязи')
        && str_contains($user, 'sanitizeVksLink(payload.link)'),
    'new meeting form shows the dated H drive reminder' =>
        str_contains($user, 'Необходимо положить ссылку на ВКС на сетевой диск H:\\ВКС от')
        && str_contains($user, 'formatRuDate(serverTodayKey())'),
    'empty link creates an admin request instead of immediate automatic creation' =>
        str_contains($meetingController, "vks_link_status' => 'requested'")
        && str_contains($meetingController, "'type' => 'vks-link-request'"),
    'analytics include cancelled meetings and no-show attendance' =>
        str_contains($analytics, "'cancelled' => $cancelled")
        && str_contains($analytics, "'no_show' => $noShows")
        && str_contains($analytics, "'no_show'"),
    'analytics include equipment status and room usage' =>
        str_contains($analytics, 'equipment_by_status')
        && str_contains($analytics, 'equipment_room_usage')
        && str_contains($analytics, 'room_equipment'),
    'Excel and PDF exports include analytics and equipment usage' =>
        str_contains($exports, 'addWorksheet("Оборудование")')
        && str_contains($exports, 'printSchedule(rows, from, to, popup, analytics)')
        && str_contains($exports, 'equipmentRows'),
    'Telemost integration documentation describes two-day scheduling and manual fallback' =>
        str_contains($docs, 'ровно через два календарных дня')
        && str_contains($docs, 'вкладка «Ссылки Телемост»'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All analytics and Telemost two-day regression checks passed." . PHP_EOL;
