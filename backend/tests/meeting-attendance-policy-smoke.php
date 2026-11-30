<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Support\MeetingAttendancePolicy;

$checks = [
    'organizer can manage attendance' => MeetingAttendancePolicy::canManage(10, 10, 'user'),
    'admin can manage attendance' => MeetingAttendancePolicy::canManage(10, 20, 'admin'),
    'moderator can manage attendance' => MeetingAttendancePolicy::canManage(10, 20, 'moderator'),
    'ordinary participant cannot edit attendance' => !MeetingAttendancePolicy::canManage(10, 20, 'user'),
    'participant can view attendance' => MeetingAttendancePolicy::canView(10, 20, 'user', [20, 30]),
    'outsider cannot view private attendance' => !MeetingAttendancePolicy::canView(10, 40, 'user', [20, 30]),
    'organizer can view attendance' => MeetingAttendancePolicy::canView(10, 10, 'user', []),
    'late status is valid' => MeetingAttendancePolicy::isValidStatus('late'),
    'no-show status is valid' => MeetingAttendancePolicy::isValidStatus('no_show'),
    'unknown status is rejected' => !MeetingAttendancePolicy::isValidStatus('present'),
    'unchanged attendance does not create another history event' => !MeetingAttendancePolicy::hasChanged('attended', 'On time', 'attended', 'On time'),
    'attendance status change is recorded' => MeetingAttendancePolicy::hasChanged('attended', null, 'late', null),
    'attendance note change is recorded' => MeetingAttendancePolicy::hasChanged('attended', 'Old note', 'attended', 'New note'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All meeting attendance policy smoke checks passed." . PHP_EOL;
