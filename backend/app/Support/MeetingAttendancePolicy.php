<?php

namespace App\\Support;

final class MeetingAttendancePolicy
{
    public static function canManage(int $organizerId, int $userId, string $role): bool
    {
        return $organizerId === $userId || in_array($role, ['admin', 'moderator'], true);
    }

    public static function canView(int $organizerId, int $userId, string $role, array $participantIds): bool
    {
        return self::canManage($organizerId, $userId, $role)
            || in_array($userId, array_map('intval', $participantIds), true);
    }

    public static function hasChanged(?string $oldStatus, ?string $oldNote, string $newStatus, ?string $newNote): bool
    {
        return $oldStatus !== $newStatus || $oldNote !== $newNote;
    }

    public static function isValidStatus(string $status): bool
    {
        return in_array($status, ['attended', 'late', 'no_show', 'excused'], true);
    }
}
