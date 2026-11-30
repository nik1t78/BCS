<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Support\RoomMaintenancePolicy;

$checks = [
    'all working equipment leaves room bookable' => RoomMaintenancePolicy::blocksBookings(['working', 'working']) === false,
    'broken equipment blocks room bookings' => RoomMaintenancePolicy::blocksBookings(['working', 'broken']) === true,
    'equipment under repair blocks room bookings' => RoomMaintenancePolicy::blocksBookings(['repair']) === true,
    'empty inventory does not block room bookings' => RoomMaintenancePolicy::blocksBookings([]) === false,
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS room maintenance policy smoke checks passed." . PHP_EOL;
