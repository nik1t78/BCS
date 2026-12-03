<?php

namespace App\Services;

use App\Models\Notification;
use App\Models\VksWaitlistEntry;
use Illuminate\Support\Facades\DB;

class VksWaitlistService
{
    /**
     * Предложить освободившийся слот первому подходящему заявителю.
     * Заявка должна полностью помещаться в освободившийся интервал.
     */
    public static function notifyReleasedSlot(?string $room, string $date, string $start, string $end, ?int $meetingId = null): int
    {
        if (!$room || $start >= $end) {
            return 0;
        }

        return DB::transaction(function () use ($room, $date, $start, $end, $meetingId) {
            $entry = VksWaitlistEntry::query()
                ->where('room', $room)
                ->whereDate('date', $date)
                ->where('status', 'waiting')
                ->where('start_time', '>=', $start)
                ->where('end_time', '<=', $end)
                ->orderBy('created_at')
                ->lockForUpdate()
                ->first();

            if (!$entry) {
                return 0;
            }

            $entry->update([
                'status' => 'offered',
                'released_by_meeting_id' => $meetingId,
                'offered_at' => now(),
            ]);

            Notification::create([
                'user_id' => $entry->requester_id,
                'meeting_id' => $meetingId,
                'title' => 'Освободилось время в зале',
                'message' => "Освободился зал «{$room}» на {$date} с ".substr((string) $entry->start_time, 0, 5)." до ".substr((string) $entry->end_time, 0, 5).". Ваша заявка «{$entry->title}» ожидает подтверждения. Откройте лист ожидания.",
                'type' => 'info',
                'read' => false,
            ]);

            return 1;
        });
    }
}
