<?php

namespace App\\Http\\Controllers\\Api;

use App\\Http\\Controllers\\Controller;
use App\\Models\\Meeting;
use App\\Models\\Room;
use App\\Support\\MeetingReadinessPolicy;
use Illuminate\\Http\\Request;

class MeetingReadinessController extends Controller
{
    /**
     * Return a non-mutating readiness checklist for an authorized meeting viewer.
     */
    public function show(Request $request, Meeting $meeting)
    {
        $user = $request->user();
        $participantIds = array_map('intval', is_array($meeting->participants) ? $meeting->participants : []);
        $canView = (int) $meeting->organizer_id === (int) $user->id
            || $user->isAdmin()
            || $user->isModerator()
            || in_array((int) $user->id, $participantIds, true);

        abort_unless($canView, 403, 'Недостаточно прав для просмотра чек-листа конференции.');

        $roomName = trim((string) $meeting->room);
        $room = $roomName === '' ? null : Room::query()->where('name', $roomName)->first();

        $result = MeetingReadinessPolicy::evaluate([
            'title' => $meeting->title,
            'date' => $meeting->date?->format('Y-m-d'),
            'start_time' => $meeting->start_time,
            'end_time' => $meeting->end_time,
            'organizer_id' => $meeting->organizer_id,
            'participants' => $meeting->participants,
            'room' => $meeting->room,
            'link' => $meeting->link,
        ], $room ? [
            'is_active' => $room->is_active,
            'maintenance_blocked' => $room->maintenance_blocked,
            'equipment' => $room->equipment,
        ] : null);

        return response()->json(['data' => $result]);
    }
}
