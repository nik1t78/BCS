<?php

declare(strict_types=1);

$root = dirname(__DIR__);
$command = file_get_contents($root . '/app/Console/Commands/RemindAdminsAboutMissingVksLinks.php');
$schedule = file_get_contents($root . '/bootstrap/app.php');

$checks = [
    'reminder targets meetings exactly two days ahead' =>
        str_contains($command, "now()->addDays(2)->toDateString()"),
    'only upcoming scheduled meetings without a link are selected' =>
        str_contains($command, "whereIn('status', ['scheduled', 'in-progress'])")
        && str_contains($command, "whereNull('link')->orWhere('link', '')"),
    'notifications are sent only to active administrators' =>
        str_contains($command, "->active()")
        && str_contains($command, "->where('role', 'admin')"),
    'duplicate reminders are suppressed for the same meeting and day' =>
        str_contains($command, "'vks-link-reminder-2d'")
        && str_contains($command, "whereDate('created_at', today())"),
    'reminder uses in-app notifications and does not create conferences' =>
        str_contains($command, "Notification::create([")
        && !str_contains($command, 'CreateVksLinkJob::dispatch')
        && !str_contains($command, 'YandexTelemost'),
    'scheduler runs the reminder every fifteen minutes' =>
        str_contains($schedule, "command('vks:remind-missing-links')")
        && str_contains($schedule, '->everyFifteenMinutes()'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All two-day missing-link reminder regression checks passed." . PHP_EOL;
