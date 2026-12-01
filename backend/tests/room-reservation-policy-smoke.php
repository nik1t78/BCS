<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Support\RoomReservationPolicy;

$checks = [
    'same room name with case/outer whitespace shares one lock' =>
        RoomReservationPolicy::lockName(' Room A ') === RoomReservationPolicy::lockName('room a'),
    'different physical rooms use different locks' =>
        RoomReservationPolicy::lockName('Room A') !== RoomReservationPolicy::lockName('Room B'),
    'online/no-room bookings do not reserve a physical room' =>
        ! RoomReservationPolicy::isPhysicalRoom(null)
        && ! RoomReservationPolicy::isPhysicalRoom('')
        && ! RoomReservationPolicy::isPhysicalRoom(' Онлайн ')
        && ! RoomReservationPolicy::isPhysicalRoom('online')
        && ! RoomReservationPolicy::isPhysicalRoom('Без зала'),
    'physical room names are recognized after trimming' =>
        RoomReservationPolicy::isPhysicalRoom(' Meeting room 1 '),
    'overlapping intervals in one room are detected' =>
        RoomReservationPolicy::overlaps('10:00:00', '11:00:00', '10:30', '11:30'),
    'same-time meetings in different rooms use independent locks' =>
        RoomReservationPolicy::lockName('Room A') !== RoomReservationPolicy::lockName('Room B')
        && RoomReservationPolicy::overlaps('10:00', '11:00', '10:00', '11:00'),
    'adjacent meetings are allowed' =>
        ! RoomReservationPolicy::overlaps('10:00', '11:00', '11:00', '12:00')
        && ! RoomReservationPolicy::overlaps('11:00', '12:00', '10:00', '11:00'),
    'enclosing interval is detected as a conflict' =>
        RoomReservationPolicy::overlaps('10:30', '11:00', '10:00', '12:00'),
    'disjoint intervals are allowed' =>
        ! RoomReservationPolicy::overlaps('08:00', '09:00', '10:00', '11:00'),
];
foreach ($checks as $label => $passed) {
    if (! $passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}
$controller = (string) file_get_contents(__DIR__ . '/../app/Http/Controllers/Api/MeetingController.php');
if (
    ! str_contains($controller, 'RoomReservationPolicy::lockName($roomName)')
    || ! str_contains($controller, <<<'PHP'
whereRaw('LOWER(TRIM(room)) = ?', [mb_strtolower($roomName)])
PHP
    )
    || ! str_contains($controller, 'RoomReservationPolicy::overlaps(')
) {
    fwrite(STDERR, "[FAIL] MeetingController must use the tested room reservation policy" . PHP_EOL);
    exit(1);
}
echo "[PASS] MeetingController uses the tested reservation policy" . PHP_EOL;
echo "All BCS room reservation policy smoke checks passed." . PHP_EOL;
