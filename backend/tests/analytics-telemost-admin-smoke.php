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
    'automatic Telemost creation is disabled' =>
        str_contains($autopilot, 'Автоматическое создание ВКС отключено')
        && !str_contains($autopilot, 'CreateVksLinkJob::dispatch'),
    'admin has a dedicated list for upcoming meetings without links' =>
        str_contains($admin, 'Встречи без ссылки ВКС')
        && str_contains($admin, 'id: "vks-links"')
        && str_contains($admin, '!m.link'),
    'admin can manually enter a platform-agnostic HTTPS URL' =>
        str_contains($admin, 'link: e.target.value')
        && str_contains($admin, 'Вставьте готовую HTTPS-ссылку'),
    'users can paste a ready link without selecting a platform' =>
        str_contains($user, 'link: e.target.value')
        && !str_contains($user, 'Платформа видеосвязи')
        && str_contains($user, 'sanitizeVksLink(payload.link)'),
    'new meeting form shows the dated H drive reminder' =>
        str_contains($user, 'Необходимо положить ссылку на ВКС на сетевой диск H:\\ВКС от')
        && str_contains($user, 'formatRuDate(serverTodayKey())'),
    'empty link creates an admin request and does not create Telemost conference' =>
        str_contains($meetingController, "vks_link_status' => 'requested'")
        && str_contains($meetingController, "'type' => 'vks-link-request'")
        && !str_contains($meetingController, 'CreateVksLinkJob::dispatch'),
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
