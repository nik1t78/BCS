<?php

declare(strict_types=1);

$root = dirname(__DIR__);
$services = file_get_contents($root . '/config/services.php');
$meeting = file_get_contents($root . '/app/Http/Controllers/Api/MeetingController.php');
$express = file_get_contents($root . '/app/Http/Controllers/Api/ExpressMeetingController.php');
$autopilot = file_get_contents($root . '/app/Console/Commands/VksAutopilot.php');
$job = file_get_contents($root . '/app/Jobs/CreateVksLinkJob.php');

$checks = [
    'Yandex Telemost API credentials are not configured' =>
        !str_contains($services, 'yandex_telemost')
        && !str_contains($services, 'YANDEX_TELEMOST'),
    'meeting controller never dispatches automatic link creation' =>
        !str_contains($meeting, 'CreateVksLinkJob::dispatch'),
    'express meeting never dispatches automatic link creation' =>
        !str_contains($express, 'CreateVksLinkJob::dispatch'),
    'autopilot is disabled and does not enqueue meetings' =>
        str_contains($autopilot, 'Автоматическое создание ВКС отключено')
        && !str_contains($autopilot, 'CreateVksLinkJob::dispatch'),
    'legacy queued job does not call an external conferencing API' =>
        !str_contains($job, 'YandexTelemost')
        && !str_contains($job, '->create('),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "Automatic Telemost creation is disabled; manual VKS workflow is active." . PHP_EOL;
