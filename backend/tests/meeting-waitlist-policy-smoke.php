<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Support\MeetingWaitlistPolicy;

$checks = [
    'regular user sees own request' => MeetingWaitlistPolicy::canView('user', 10, 10),
    'regular user cannot see another request' => !MeetingWaitlistPolicy::canView('user', 10, 11),
    'moderator can see all requests' => MeetingWaitlistPolicy::canView('moderator', 10, 11),
    'admin can offer a slot to waiting request' => MeetingWaitlistPolicy::canOffer('admin', 'waiting'),
    'regular user cannot offer a slot' => !MeetingWaitlistPolicy::canOffer('user', 'waiting'),
    'already offered request cannot be offered twice' => !MeetingWaitlistPolicy::canOffer('admin', 'offered'),
    'only owner can respond to offer' => MeetingWaitlistPolicy::canRespond(10, 10, 'offered'),
    'other user cannot respond' => !MeetingWaitlistPolicy::canRespond(10, 11, 'offered'),
    'owner can cancel own waiting request' => MeetingWaitlistPolicy::canCancel('user', 10, 10, 'waiting'),
    'owner cannot cancel accepted request' => !MeetingWaitlistPolicy::canCancel('user', 10, 10, 'accepted'),
    'manager can cancel another waiting request' => MeetingWaitlistPolicy::canCancel('moderator', 10, 11, 'waiting'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS meeting waitlist policy checks passed." . PHP_EOL;
