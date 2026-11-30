<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Support\RoomMaintenancePolicy;

$checks = [
    'all working equipment leaves room bookable' => RoomMaintenancePolicy::blocksBookings(['working', 'working']) === false,
    'broken equipment blocks room bookings' => RoomMaintenancePolicy::blocksBookings(['working', 'broken']) === true,
    'equipment under repair blocks room bookings' => RoomMaintenancePolicy::blocksBookings(['repair']) === true,
    'empty inventory does not block room bookings' => RoomMaintenancePolicy::blocksBookings([]) === false,
    'manager can request maintenance in any room' => RoomMaintenancePolicy::canRequestRoom(true, null, 12) === true,
    'user can request maintenance in own department' => RoomMaintenancePolicy::canRequestRoom(false, '12', 12) === true,
    'user cannot request maintenance in another department' => RoomMaintenancePolicy::canRequestRoom(false, '12', 13) === false,
    'legacy text department does not cause false denial' => RoomMaintenancePolicy::canRequestRoom(false, 'Отдел кадров', 13) === true,
    'public room accepts request from any department' => RoomMaintenancePolicy::canRequestRoom(false, null, null) === true,
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS room maintenance policy smoke checks passed." . PHP_EOL;
