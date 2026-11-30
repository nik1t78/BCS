<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Support\MeetingReadinessPolicy;

$base = [
    'title' => 'Планёрка',
    'date' => '2026-12-01',
    'start_time' => '10:00',
    'end_time' => '10:30',
    'organizer_id' => 7,
    'participants' => [8, 9],
    'room' => 'Зал 1',
    'link' => null,
];
$room = ['is_active' => true, 'maintenance_blocked' => false, 'equipment' => ['camera', 'microphone']];

$checks = [
    'physical room meeting can be ready' => MeetingReadinessPolicy::evaluate($base, $room)['ready'] === true,
    'blocked maintenance prevents readiness' => MeetingReadinessPolicy::evaluate($base, array_replace($room, ['maintenance_blocked' => true]))['ready'] === false,
    'missing title is a blocker' => MeetingReadinessPolicy::evaluate(array_replace($base, ['title' => '']), $room)['ready'] === false,
    'missing conference URL is a warning, not a blocker' => (function () use ($base) { $result = MeetingReadinessPolicy::evaluate(array_replace($base, ['room' => 'Онлайн']), null); return $result['ready'] === true && collect($result['checks'])->firstWhere('key', 'conference_link')['status'] === 'warning'; })(),
    'conference URL clears the link warning' => (function () use ($base) { $result = MeetingReadinessPolicy::evaluate(array_replace($base, ['room' => 'Онлайн', 'link' => 'https://meet.example.org/abc']), null); return collect($result['checks'])->firstWhere('key', 'conference_link')['status'] === 'passed'; })(),
    'missing participants is a warning, not a blocker' => MeetingReadinessPolicy::evaluate(array_replace($base, ['participants' => []]), $room)['ready'] === true,
    'missing equipment lowers checklist completeness but does not block' => MeetingReadinessPolicy::evaluate($base, array_replace($room, ['equipment' => []]))['ready'] === true,
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS meeting readiness checks passed." . PHP_EOL;
