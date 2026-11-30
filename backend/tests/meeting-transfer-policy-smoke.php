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
    'target user can organize a room in own department' => MeetingTransferPolicy::canOrganizeRoom('user', '12', 12),
    'target user cannot organize a room in another department' => !MeetingTransferPolicy::canOrganizeRoom('user', '12', 13),
    'target user without department cannot organize assigned room' => !MeetingTransferPolicy::canOrganizeRoom('user', null, 13),
    'admin can organize room across departments' => MeetingTransferPolicy::canOrganizeRoom('admin', null, 13),
    'moderator can organize room across departments' => MeetingTransferPolicy::canOrganizeRoom('moderator', null, 13),
    'unassigned room remains available to target user' => MeetingTransferPolicy::canOrganizeRoom('user', null, null),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS meeting transfer policy checks passed." . PHP_EOL;
