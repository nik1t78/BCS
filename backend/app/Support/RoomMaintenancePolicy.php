<?php

declare(strict_types=1);

namespace App\Support;

final class RoomMaintenancePolicy
{
    /** A room cannot be booked while any installed item is faulty or under repair. */
    public static function blocksBookings(iterable $statuses): bool
    {
        foreach ($statuses as $status) {
            if (in_array((string) $status, ['broken', 'repair'], true)) {
                return true;
            }
        }

        return false;
    }
}
