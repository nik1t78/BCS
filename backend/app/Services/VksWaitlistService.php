<?php

namespace App\Services;

use App\Models\Notification;
use App\Models\VksWaitlistEntry;

class VksWaitlistService
{
    public static function notifyReleasedSlot(?string $room, string $date, string $start, string $end, ?int $meetingId = null): int
    {
        if (!$room) return 0;
        $entries = VksWaitlistEntry::query()
            ->where('room', $room)->whereDate('date', $date)->where('status', 'waiting')
            ->where('start_time', '<', $end)->where('end_time', '>', $start)
            ->where(function ($q) { $q->whereNull('offered_at')->orWhere('offered_at', '>=', now()->subHours(24)); })
            ->orderBy('created_at')->first();
        if (!$entries) return 0;
        $entry = $entries;
        $sent = 0;
        {
            $entry->update([
                'status' => 'offered',
                'released_by_meeting_id' => $meetingId,
                'offered_at' => now(),
            ]);
            Notification::create([
                'user_id' => $entry->requester_id,
                'meeting_id' => $meetingId,
                'title' => 'Освободилось время в зале',
                'message' => "Освободился зал «{$room}» на {$date} с ".substr((string)$entry->start_time,0,5)." до ".substr((string)$entry->end_time,0,5).". Ваша заявка «{$entry->title}» ожидает подтверждения. Откройте лист ожидания.",
                'type' => 'info', 'read' => false,
            ]);
            $sent++;
        }
        return $sent;
    }
}
