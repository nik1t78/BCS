<?php

declare(strict_types=1);

namespace App\Support;

final class MeetingTransferPolicy
{
    public static function canTransfer(string $role, int $organizerId, int $userId, string $status): bool
    {
        return in_array($status, ['scheduled', 'in-progress'], true)
            && ($role === 'admin' || $role === 'moderator' || $organizerId === $userId);
    }

    public static function canSelectTarget(bool $active, int $targetId, int $currentOrganizerId): bool
    {
        return $active && $targetId > 0 && $targetId !== $currentOrganizerId;
    }
}
