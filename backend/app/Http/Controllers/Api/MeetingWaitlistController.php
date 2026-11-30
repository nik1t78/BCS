<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MeetingWaitlistRequest;
use App\Models\Notification;
use App\Models\Room;
use App\Models\User;
use App\Support\MeetingWaitlistPolicy;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class MeetingWaitlistController extends Controller
{
    public function index(Request $request)
    {
        $user = $request->user();
        $query = MeetingWaitlistRequest::with([
            'requester:id,name,department',
            'room:id,name',
            'proposedRoom:id,name',
            'offeredBy:id,name',
        ])->latest();

        if (!MeetingWaitlistPolicy::canManage($user->role)) {
            $query->where('requester_id', $user->id);
        }

        return response()->json(['data' => $query->limit(200)->get()]);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'room_id' => ['nullable', 'integer', 'exists:rooms,id'],
            'requested_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:today'],
            'requested_start' => ['required', 'date_format:H:i'],
            'requested_end' => ['required', 'date_format:H:i', 'after:requested_start'],
            'participant_count' => ['required', 'integer', 'min:1', 'max:100'],
            'purpose' => ['nullable', 'string', 'max:500'],
        ]);

        if (!empty($data['room_id'])) {
            $room = Room::query()->findOrFail($data['room_id']);
            abort_unless($room->is_active, 422, 'Выбранная переговорная отключена.');
        }

        $item = MeetingWaitlistRequest::create($data + [
            'requester_id' => $request->user()->id,
            'status' => 'waiting',
        ]);

        return response()->json(['data' => $item->load(['requester:id,name', 'room:id,name'])], 201);
    }

    public function offer(Request $request, MeetingWaitlistRequest $waitlist)
    {
        abort_unless(MeetingWaitlistPolicy::canOffer($request->user()->role, $waitlist->status), 403,
            'Предложить время может администратор или модератор для заявки в очереди.');

        $data = $request->validate([
            'proposed_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:today'],
            'proposed_start' => ['required', 'date_format:H:i'],
            'proposed_end' => ['required', 'date_format:H:i', 'after:proposed_start'],
            'proposed_room_id' => ['required', 'integer', 'exists:rooms,id'],
        ]);

        $room = Room::query()->findOrFail($data['proposed_room_id']);
        abort_unless($room->is_active && !$room->maintenance_blocked, 422,
            'Предложенная переговорная недоступна.');

        $updated = DB::transaction(function () use ($waitlist, $data, $request) {
            $locked = MeetingWaitlistRequest::query()->lockForUpdate()->findOrFail($waitlist->id);
            abort_unless($locked->status === 'waiting', 409, 'Заявка уже обработана.');
            $locked->update($data + [
                'status' => 'offered',
                'offered_by' => $request->user()->id,
                'response' => null,
                'responded_at' => null,
            ]);
            return $locked->fresh()->load(['requester:id,name', 'proposedRoom:id,name']);
        });

        Notification::create([
            'user_id' => $updated->requester_id,
            'meeting_id' => null,
            'title' => 'Предложено время для ВКС',
            'message' => 'По вашей заявке предложено время: ' . $updated->proposed_date->format('d.m.Y')
                . ', ' . substr((string) $updated->proposed_start, 0, 5) . '–'
                . substr((string) $updated->proposed_end, 0, 5)
                . ' — ' . ($updated->proposedRoom?->name ?? 'переговорная')
                . '. Подтвердите или отклоните предложение в листе ожидания.',
            'type' => 'info',
            'read' => false,
        ]);

        return response()->json(['data' => $updated]);
    }

    public function respond(Request $request, MeetingWaitlistRequest $waitlist)
    {
        abort_unless(MeetingWaitlistPolicy::canRespond(
            (int) $waitlist->requester_id,
            (int) $request->user()->id,
            $waitlist->status
        ), 403, 'Ответить на предложение может только автор заявки.');

        $data = $request->validate(['response' => ['required', 'in:accepted,declined']]);

        $updated = DB::transaction(function () use ($waitlist, $data) {
            $locked = MeetingWaitlistRequest::query()->lockForUpdate()->findOrFail($waitlist->id);
            abort_unless($locked->status === 'offered', 409, 'Предложение уже обработано.');
            $locked->update([
                'status' => $data['response'],
                'response' => $data['response'],
                'responded_at' => now(),
            ]);
            return $locked->fresh()->load(['requester:id,name', 'proposedRoom:id,name']);
        });

        foreach (User::query()->whereIn('role', ['admin', 'moderator'])
            ->where('is_active', true)->get(['id']) as $manager) {
            Notification::create([
                'user_id' => $manager->id,
                'meeting_id' => null,
                'title' => 'Ответ на предложение времени ВКС',
                'message' => 'Пользователь ' . ($updated->requester?->name ?? 'неизвестен')
                    . ($updated->response === 'accepted' ? ' принял' : ' отклонил')
                    . ' предложенное время по заявке №' . $updated->id . '.',
                'type' => 'info',
                'read' => false,
            ]);
        }

        return response()->json(['data' => $updated]);
    }

    public function destroy(Request $request, MeetingWaitlistRequest $waitlist)
    {
        abort_unless(MeetingWaitlistPolicy::canCancel(
            $request->user()->role,
            (int) $waitlist->requester_id,
            (int) $request->user()->id,
            $waitlist->status
        ), 403, 'Нельзя отменить эту заявку.');

        $waitlist->update(['status' => 'cancelled']);
        return response()->json(['message' => 'Заявка удалена из листа ожидания.']);
    }
}
