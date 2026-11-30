<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MeetingWaitlistEntry;
use App\Models\Room;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class MeetingWaitlistController extends Controller
{
    public function index(Request $request)
    {
        $query = MeetingWaitlistEntry::query()
            ->with(['requester:id,name,department', 'room:id,name'])
            ->latest();

        if (!$request->user()->isAdminOrModerator()) {
            $query->where('requester_id', $request->user()->id);
        }

        return response()->json(['data' => $query->limit(100)->get()]);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'room_id' => ['nullable', 'integer', 'exists:rooms,id'],
            'preferred_start' => ['required', 'date_format:Y-m-d H:i', 'after:now'],
            'duration_minutes' => ['required', 'integer', 'min:15', 'max:480'],
            'participant_ids' => ['nullable', 'array', 'max:100'],
            'participant_ids.*' => ['required', 'integer', 'distinct', 'exists:users,id'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);

        $room = null;
        if (!empty($data['room_id'])) {
            $room = Room::query()->findOrFail($data['room_id']);
            if (!$room->is_active || $room->maintenance_blocked) {
                return response()->json(['message' => 'Выбранная переговорная недоступна.'], 422);
            }
        }

        $participantIds = array_values(array_unique(array_map('intval', $data['participant_ids'] ?? [])));
        $participantIds[] = (int) $request->user()->id;
        $participantIds = array_values(array_unique($participantIds));

        $activeParticipantIds = User::query()->active()->whereIn('id', $participantIds)->pluck('id')->map(fn ($id) => (int) $id)->all();
        if (count($activeParticipantIds) !== count($participantIds)) {
            return response()->json(['message' => 'В списке есть неактивные участники.'], 422);
        }

        $entry = MeetingWaitlistEntry::create([
            'requester_id' => $request->user()->id,
            'room_id' => $room?->id,
            'preferred_start' => $data['preferred_start'],
            'duration_minutes' => $data['duration_minutes'],
            'participant_ids' => $participantIds,
            'notes' => $data['notes'] ?? null,
            'status' => 'pending',
        ]);

        return response()->json([
            'data' => $entry->load(['requester:id,name,department', 'room:id,name']),
            'message' => 'Заявка добавлена в лист ожидания. Бронирование не создаётся автоматически.',
        ], 201);
    }

    public function destroy(Request $request, MeetingWaitlistEntry $entry)
    {
        $cancelled = DB::transaction(function () use ($request, $entry) {
            $locked = MeetingWaitlistEntry::query()->lockForUpdate()->findOrFail($entry->id);
            $isOwner = (int) $locked->requester_id === (int) $request->user()->id;
            abort_unless($isOwner || $request->user()->isAdminOrModerator(), 403);
            abort_unless($locked->status === 'pending', 409, 'Заявка уже не ожидает обработки.');
            $locked->update(['status' => 'cancelled']);
            return $locked->fresh();
        });

        return response()->json(['data' => $cancelled, 'message' => 'Заявка отменена.']);
    }
}
