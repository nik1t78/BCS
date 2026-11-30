<?php

declare(strict_types=1);

namespace App\Support;

final class MeetingWaitlistPolicy
{
    public static function canManage(string $role): bool
    {
        return in_array($role, ['admin', 'moderator'], true);
    }

    public static function canView(string $role, int $requesterId, int $userId): bool
    {
        return self::canManage($role) || $requesterId === $userId;
    }

    public static function canOffer(string $role, string $status): bool
    {
        return self::canManage($role) && $status === 'waiting';
    }

    public static function canRespond(int $requesterId, int $userId, string $status): bool
    {
        return $requesterId === $userId && $status === 'offered';
    }

    public static function canCancel(string $role, int $requesterId, int $userId, string $status): bool
    {
        return in_array($status, ['waiting', 'offered'], true)
            && (self::canManage($role) || $requesterId === $userId);
    }
}
