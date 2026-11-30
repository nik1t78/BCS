<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Meeting;
use App\Models\MeetingWaitlistRequest;
use App\Models\Notification;
use App\Models\Room;
use App\Models\User;
use App\Services\RecurrenceService;
use App\Support\MeetingWaitlistPolicy;
use Carbon\CarbonImmutable;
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

        if (!CarbonImmutable::parse($data['requested_date'] . ' ' . $data['requested_start'])->isFuture()) {
            abort(422, 'Время заявки должно быть в будущем.');
        }

        if (!empty($data['room_id'])) {
            $room = Room::query()->findOrFail($data['room_id']);
            abort_unless($room->is_active && !$room->maintenance_blocked, 422, 'Выбранная переговорная отключена или заблокирована на обслуживание.');
            $user = $request->user();
            abort_unless(
                MeetingWaitlistPolicy::canRequestRoom(
                    (string) $user->role,
                    $user->department,
                    $room->department_id ? (int) $room->department_id : null
                ),
                403,
                'Эта переговорная закреплена за другим подразделением.'
            );
            if ($room->capacity && (int) $data['participant_count'] > (int) $room->capacity) {
                abort(422, 'В выбранной переговорной недостаточно мест для указанного числа участников.');
            }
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

        if (!CarbonImmutable::parse($data['proposed_date'] . ' ' . $data['proposed_start'])->isFuture()) {
            abort(422, 'Предлагаемое время должно быть в будущем.');
        }

        // Use the same MySQL advisory lock as MeetingController::withRoomReservation.
        // A row lock on rooms alone would not serialize against ordinary booking requests.
        $roomForLock = Room::query()->findOrFail($data['proposed_room_id']);
        $roomName = trim((string) $roomForLock->name);
        $lockName = 'bcs_room_' . substr(hash('sha256', mb_strtolower($roomName)), 0, 48);
        $lock = DB::selectOne('SELECT GET_LOCK(?, 10) AS acquired', [$lockName]);
        abort_unless((int) ($lock->acquired ?? 0) === 1, 409,
            'Не удалось зарезервировать переговорную из-за параллельного запроса. Повторите попытку.');

        try {
            $updated = DB::transaction(function () use ($waitlist, $data, $request, $roomName) {
                $locked = MeetingWaitlistRequest::query()->lockForUpdate()->findOrFail($waitlist->id);
                abort_unless($locked->status === 'waiting', 409, 'Заявка уже обработана.');

                $room = Room::query()->lockForUpdate()->findOrFail($data['proposed_room_id']);
                abort_unless(mb_strtolower(trim((string) $room->name)) === mb_strtolower($roomName), 409,
                    'Название переговорной изменилось. Повторите предложение.');
                abort_unless($room->is_active && !$room->maintenance_blocked, 422,
                    'Предложенная переговорная недоступна.');
                $requester = User::query()->findOrFail((int) $locked->requester_id);
                abort_unless(
                    MeetingWaitlistPolicy::canRequestRoom(
                        (string) $requester->role,
                        $requester->department,
                        $room->department_id ? (int) $room->department_id : null
                    ),
                    403,
                    'Предлагаемая переговорная закреплена за другим подразделением.'
                );
                $this->assertRoomIntervalAvailable($room, $data, (int) $locked->participant_count);

                $locked->update($data + [
                    'status' => 'offered',
                    'offered_by' => $request->user()->id,
                    'offered_at' => now(),
                    'response' => null,
                    'responded_at' => null,
                ]);

                return $locked->fresh()->load(['requester:id,name', 'proposedRoom:id,name']);
            });
        } finally {
            DB::selectOne('SELECT RELEASE_LOCK(?) AS released', [$lockName]);
        }

        try {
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
        } catch (\Throwable $exception) {
            report($exception);
        }

        return response()->json(['data' => $updated]);
    }


    /**
     * Never offer a room/time that is outside its working schedule, too small,
     * under maintenance, or already occupied (including recurring meetings).
     */
    private function assertRoomIntervalAvailable(Room $room, array $slot, int $participantCount): void
    {
        if ($room->capacity && $participantCount > (int) $room->capacity) {
            abort(422, 'В предложенной переговорной недостаточно мест.');
        }

        $day = CarbonImmutable::createFromFormat('Y-m-d', $slot['proposed_date']);
        $hours = $room->hoursForDateNormalized(
            $day->toDateString(),
            is_array($room->schedule) && !empty($room->schedule) ? $room->schedule : null
        );
        if (!$hours
            || $slot['proposed_start'] < $hours['start']
            || $slot['proposed_end'] > $hours['end']) {
            abort(422, 'Предложенное время выходит за рабочие часы переговорной.');
        }

        $bookings = Meeting::query()
            ->where(function ($query) use ($day) {
                $query->whereDate('date', $day->toDateString())
                    ->orWhere(function ($recurring) use ($day) {
                        $recurring->where('recurring', '!=', 'none')
                            ->whereNotNull('recurring')
                            ->whereDate('date', '<=', $day->toDateString())
                            ->whereDate('date', '>=', $day->copy()->subDays(RecurrenceService::HORIZON_DAYS)->toDateString());
                    });
            })
            ->where('room', $room->name)
            ->whereIn('status', ['scheduled', 'in-progress'])
            ->get(['date', 'start_time', 'end_time', 'recurring', 'repeat_until', 'rrule'])
            ->filter(fn (Meeting $meeting) => $meeting->date->toDateString() === $day->toDateString()
                || RecurrenceService::occursOn($meeting, $day));

        $conflict = $bookings->contains(function (Meeting $meeting) use ($slot) {
            $start = substr((string) $meeting->start_time, 0, 5);
            $end = substr((string) $meeting->end_time, 0, 5);
            return $slot['proposed_start'] < $end && $slot['proposed_end'] > $start;
        });

        abort_unless(!$conflict, 422, 'Предложенный интервал уже занят. Выберите другое время.');
    }

    public function respond(Request $request, MeetingWaitlistRequest $waitlist)
    {
        abort_unless(MeetingWaitlistPolicy::canRespond(
            (int) $waitlist->requester_id,
            (int) $request->user()->id,
            $waitlist->status
        ), 403, 'Ответить на предложение может только автор заявки.');

        $data = $request->validate(['response' => ['required', 'in:accepted,declined']]);

        $updated = DB::transaction(function () use ($waitlist, $data, $request) {
            $locked = MeetingWaitlistRequest::query()->lockForUpdate()->findOrFail($waitlist->id);
            abort_unless(MeetingWaitlistPolicy::canRespond(
                (int) $locked->requester_id,
                (int) $request->user()->id,
                $locked->status
            ), 409, 'Предложение уже обработано или недоступно этому пользователю.');
            $locked->update([
                'status' => $data['response'],
                'response' => $data['response'],
                'responded_at' => now(),
            ]);
            return $locked->fresh()->load(['requester:id,name', 'proposedRoom:id,name']);
        });

        try {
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
        } catch (\Throwable $exception) {
            report($exception);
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

        DB::transaction(function () use ($waitlist, $request) {
            $locked = MeetingWaitlistRequest::query()->lockForUpdate()->findOrFail($waitlist->id);
            abort_unless(MeetingWaitlistPolicy::canCancel(
                $request->user()->role,
                (int) $locked->requester_id,
                (int) $request->user()->id,
                $locked->status
            ), 409, 'Заявку уже обработали, отмена невозможна.');
            $locked->update(['status' => 'cancelled']);
        });

        return response()->json(['message' => 'Заявка удалена из листа ожидания.']);
    }
}
