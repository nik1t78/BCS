<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Support\MeetingTransferPolicy;

$checks = [
    'organizer can transfer an active meeting' => MeetingTransferPolicy::canTransfer('user', 10, 10, 'scheduled'),
    'another regular user cannot transfer' => !MeetingTransferPolicy::canTransfer('user', 10, 11, 'scheduled'),
    'admin can transfer another organizer meeting' => MeetingTransferPolicy::canTransfer('admin', 10, 11, 'in-progress'),
    'moderator can transfer another organizer meeting' => MeetingTransferPolicy::canTransfer('moderator', 10, 11, 'scheduled'),
    'completed meeting cannot be transferred' => !MeetingTransferPolicy::canTransfer('admin', 10, 11, 'completed'),
    'cancelled meeting cannot be transferred' => !MeetingTransferPolicy::canTransfer('admin', 10, 11, 'cancelled'),
    'active different target can be selected' => MeetingTransferPolicy::canSelectTarget(true, 12, 10),
    'inactive target is rejected' => !MeetingTransferPolicy::canSelectTarget(false, 12, 10),
    'current organizer cannot be selected again' => !MeetingTransferPolicy::canSelectTarget(true, 10, 10),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS meeting transfer policy checks passed." . PHP_EOL;
