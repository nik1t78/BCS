<?php

declare(strict_types=1);

$controller = file_get_contents(__DIR__ . '/../app/Http/Controllers/Api/MeetingController.php');
$express = file_get_contents(__DIR__ . '/../app/Http/Controllers/Api/ExpressMeetingController.php');
$autopilot = file_get_contents(__DIR__ . '/../app/Console/Commands/VksAutopilot.php');
$job = file_get_contents(__DIR__ . '/../app/Jobs/CreateVksLinkJob.php');
$frontend = file_get_contents(__DIR__ . '/../../src/utils/vksLink.ts');
$store = file_get_contents(__DIR__ . '/../../src/store-api.ts');
$bootstrap = file_get_contents(__DIR__ . '/../bootstrap/app.php');
$manualMigration = file_get_contents(__DIR__ . '/../database/migrations/2026_12_03_000002_switch_new_vks_links_to_manual_workflow.php');
$meetingModel = file_get_contents(__DIR__ . '/../app/Models/Meeting.php');
$nginx = file_get_contents(__DIR__ . '/../../docker/nginx/default.conf');
$webRoutes = file_get_contents(__DIR__ . '/../routes/web.php');

$checks = [
    'backend accepts generic HTTPS meeting links without provider selection' =>
        substr_count($controller, "'regex:#^https://#i") >= 2
        && !str_contains($controller, "'vks_provider' => 'sometimes|in:yandex_telemost'"),
    'empty meeting link remains an admin request' =>
        str_contains($controller, "'vks_link_status' => 'requested'")
        && str_contains($controller, "'type' => 'vks-link-request'"),
    'express meeting does not start automatic Telemost creation' =>
        str_contains($express, "'vks_link_status' => 'requested'")
        && !str_contains($express, 'CreateVksLinkJob::dispatch'),
    'autopilot is a no-op and cannot queue conferences' =>
        str_contains($autopilot, 'Автоматическое создание ВКС отключено')
        && !str_contains($autopilot, 'CreateVksLinkJob::dispatch'),
    'legacy queued job cannot call the Telemost API' =>
        !str_contains($job, 'YandexTelemost')
        && !str_contains($job, '->create('),
    'scheduler no longer runs VKS link autopilot' =>
        !str_contains($bootstrap, "command('vks:autopilot')"),
    'database default for new VKS links is manual, not a platform integration' =>
        str_contains($manualMigration, "update(['vks_provider' => 'manual'])")
        && str_contains($manualMigration, "SET DEFAULT 'manual'")
        && !str_contains($manualMigration, 'yandex_telemost'),
    'legacy provider metadata is hidden and not mass assignable' =>
        str_contains($meetingModel, "protected \$hidden = ['vks_provider', 'vks_external_id']")
        && !str_contains(substr($meetingModel, 0, strpos($meetingModel, 'protected $hidden =')), "'vks_provider'")
        && !str_contains(substr($meetingModel, 0, strpos($meetingModel, 'protected $hidden =')), "'vks_external_id'"),
    'external Telemost framing is removed from both CSP policies' =>
        !str_contains($nginx, 'telemost.yandex.ru')
        && !str_contains($webRoutes, 'telemost.yandex.ru')
        && str_contains($nginx, "frame-ancestors 'self'")
        && str_contains($webRoutes, "frame-ancestors 'self'"),
    'frontend accepts HTTPS links without selecting a provider' =>
        str_contains($frontend, 'url.protocol !== "https:"')
        && !str_contains($frontend, 'telemost.yandex.ru'),
    'meeting data mapper continues to sanitize pasted links' =>
        str_contains($store, 'sanitizeVksLink(out.link)'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All manual-link VKS policy smoke checks passed." . PHP_EOL;
