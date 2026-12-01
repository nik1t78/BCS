<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Shared room identity and interval rules for atomic meeting reservations.
 */
final class RoomReservationPolicy
{
    private const NON_PHYSICAL_ROOMS = ['онлайн', 'online', 'без зала'];

    public static function isPhysicalRoom(?string $room): bool
    {
        $normalized = mb_strtolower(trim((string) $room));

        return $normalized !== '' && ! in_array($normalized, self::NON_PHYSICAL_ROOMS, true);
    }

    /**
     * MySQL advisory lock name. Names differing only by case/outer whitespace
     * represent the same room and must serialize against one another.
     */
    public static function lockName(string $room): string
    {
        return 'bcs_room_' . substr(hash('sha256', mb_strtolower(trim($room))), 0, 48);
    }

    /**
     * Half-open intervals: [start, end). Adjacent meetings are allowed.
     * Accepts both HH:MM and HH:MM:SS database time values.
     */
    public static function overlaps(
        string $existingStart,
        string $existingEnd,
        string $requestedStart,
        string $requestedEnd,
    ): bool {
        $existingStart = substr($existingStart, 0, 5);
        $existingEnd = substr($existingEnd, 0, 5);
        $requestedStart = substr($requestedStart, 0, 5);
        $requestedEnd = substr($requestedEnd, 0, 5);

        return $existingStart < $requestedEnd && $existingEnd > $requestedStart;
    }
}
