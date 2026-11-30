<?php

declare(strict_types=1);

$files = [
    __DIR__ . '/../app/Models/MeetingWaitlistEntry.php',
    __DIR__ . '/../app/Http/Controllers/Api/MeetingWaitlistController.php',
    __DIR__ . '/../database/migrations/2026_11_30_000004_create_meeting_waitlist_entries_table.php',
];

foreach ($files as $file) {
    if (!is_file($file)) {
        fwrite(STDERR, '[FAIL] Missing file: ' . basename($file) . PHP_EOL);
        exit(1);
    }
    $source = file_get_contents($file);
    if (!is_string($source) || !str_contains($source, '<?php')) {
        fwrite(STDERR, '[FAIL] Invalid PHP source: ' . basename($file) . PHP_EOL);
        exit(1);
    }
    echo '[PASS] ' . basename($file) . PHP_EOL;
}

$controller = file_get_contents($files[1]);
foreach (['isAdminOrModerator', 'lockForUpdate', 'maintenance_blocked', 'pending', 'не создаётся автоматически'] as $needle) {
    if (!str_contains($controller, $needle)) {
        fwrite(STDERR, '[FAIL] Missing waitlist safeguard: ' . $needle . PHP_EOL);
        exit(1);
    }
}
echo "All waitlist contract checks passed." . PHP_EOL;
