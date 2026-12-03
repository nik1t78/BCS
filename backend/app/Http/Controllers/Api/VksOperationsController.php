<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Meeting;
use App\Models\MeetingAttendance;
use App\Models\MeetingTimeProposal;
use App\Models\Notification;
use App\Models\Room;
use App\Models\VksWaitlistEntry;
use App\Services\VksWaitlistService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class VksOperationsController extends Controller
{
    public function proposalsAdminIndex(Request $request)
    {
        abort_unless($request->user()->isAdminOrModerator(), 403);
        $items = MeetingTimeProposal::with([
            'meeting:id,title,date,start_time,end_time,room,organizer_id',
            'proposer:id,name', 'reviewer:id,name',
        ])->where('status', 'pending')->latest()->limit(200)->get();
        return response()->json(['data' => $items]);
    }

    public function waitlistIndex(Request $request)
    {
        VksWaitlistEntry::where('status', 'offered')->where('offered_at', '<', now()->subHours(24))->update(['status' => 'expired']);
        $q = VksWaitlistEntry::with('requester:id,name,department')->latest();
        if (!$request->user()->isAdminOrModerator()) $q->where('requester_id', $request->user()->id);
        return response()->json(['data' => $q->limit(300)->get()]);
    }

    public function waitlistStore(Request $request)
    {
        $data = $request->validate([
            'title' => 'required|string|max:255',
            'room' => 'required|string|max:255',
            'date' => 'required|date_format:Y-m-d|after_or_equal:today',
            'start_time' => 'required|date_format:H:i',
            'end_time' => 'required|date_format:H:i|after:start_time',
            'participants' => 'nullable|array',
            'participants.*' => 'integer|exists:users,id',
        ]);
        $room = Room::where('name', $data['room'])->where('is_active', true)->first();
        if (!$room) return response()->json(['message' => 'Зал не найден или отключён'], 422);
        $busy = Meeting::query()->where('room', $data['room'])->whereDate('date', $data['date'])
            ->whereIn('status', ['scheduled', 'in-progress'])
            ->where('start_time', '<', $data['end_time'])->where('end_time', '>', $data['start_time'])->exists();
        if (!$busy) return response()->json(['message' => 'Зал свободен на выбранное время — создайте обычную ВКС'], 422);
        $entry = VksWaitlistEntry::create($data + ['requester_id' => $request->user()->id, 'status' => 'waiting']);
        return response()->json(['data' => $entry->load('requester:id,name'), 'message' => 'Вы добавлены в лист ожидания'], 201);
    }

    public function waitlistRespond(Request $request, VksWaitlistEntry $entry)
    {
        abort_unless($entry->requester_id === $request->user()->id || $request->user()->isAdminOrModerator(), 403);
        $data = $request->validate(['response' => ['required', Rule::in(['accept', 'decline'])]]);
        abort_unless($entry->status === 'offered', 409, 'Предложение уже неактуально');
        if ($entry->offered_at && $entry->offered_at->lt(now()->subHours(24))) {
            $entry->update(['status' => 'expired']);
            return response()->json(['message' => 'Срок предложения истёк'], 410);
        }
        $entry->update(['status' => $data['response'] === 'accept' ? 'accepted' : 'declined', 'responded_at' => now()]);
        if ($data['response'] === 'decline') {
            VksWaitlistService::notifyReleasedSlot($entry->room, $entry->date->format('Y-m-d'),
                substr((string)$entry->start_time,0,5), substr((string)$entry->end_time,0,5),
                $entry->released_by_meeting_id ? (int)$entry->released_by_meeting_id : null);
        }
        return response()->json(['data' => $entry->fresh(), 'message' => $data['response'] === 'accept'
            ? 'Предложение принято. Создайте встречу на освободившееся время.'
            : 'Предложение отклонено; уведомлён следующий участник очереди.']);
    }

    public function waitlistDestroy(Request $request, VksWaitlistEntry $entry)
    {
        abort_unless($entry->requester_id === $request->user()->id || $request->user()->isAdminOrModerator(), 403);
        $entry->update(['status' => 'cancelled']);
        return response()->json(['message' => 'Заявка закрыта']);
    }

    public function proposalsIndex(Request $request, Meeting $meeting)
    {
        $this->authorizeMeeting($request, $meeting);
        return response()->json(['data' => $meeting->timeProposals()->with(['meeting:id,title,date,start_time,end_time,room,organizer_id','proposer:id,name','reviewer:id,name'])->latest()->get()]);
    }

    public function proposalsStore(Request $request, Meeting $meeting)
    {
        $this->authorizeMeeting($request, $meeting);
        abort_unless(in_array($meeting->status, ['scheduled','in-progress'], true), 422, 'Встреча уже завершена или отменена');
        $data = $request->validate([
            'date' => 'required|date_format:Y-m-d|after_or_equal:today',
            'start_time' => 'required|date_format:H:i',
            'end_time' => 'required|date_format:H:i|after:start_time',
            'reason' => 'nullable|string|max:1000',
        ]);
        $proposal = MeetingTimeProposal::create([
            'meeting_id' => $meeting->id, 'proposer_id' => $request->user()->id,
            'proposed_date' => $data['date'], 'proposed_start_time' => $data['start_time'],
            'proposed_end_time' => $data['end_time'], 'reason' => $data['reason'] ?? null,
            'status' => 'pending',
        ]);
        Notification::create([
            'user_id' => $meeting->organizer_id, 'meeting_id' => $meeting->id,
            'title' => 'Предложено новое время ВКС',
            'message' => "{$request->user()->name} предлагает перенести «{$meeting->title}» на {$data['date']} {$data['start_time']}–{$data['end_time']}.",
            'type' => 'info', 'read' => false,
        ]);
        return response()->json(['data' => $proposal->load('proposer:id,name')], 201);
    }

    public function proposalDecision(Request $request, MeetingTimeProposal $proposal)
    {
        $meeting = $proposal->meeting;
        abort_unless($meeting && ($meeting->organizer_id === $request->user()->id || $request->user()->isAdmin()), 403);
        $data = $request->validate(['decision' => ['required', Rule::in(['accept','reject'])]]);
        abort_unless($proposal->status === 'pending', 409, 'Предложение уже рассмотрено');
        $releasedRoom = $meeting->room;
        $releasedDate = $meeting->date->toDateString();
        $releasedStart = substr((string) $meeting->start_time, 0, 5);
        $releasedEnd = substr((string) $meeting->end_time, 0, 5);
        DB::transaction(function () use ($proposal, $meeting, $request, $data) {
            $locked = MeetingTimeProposal::lockForUpdate()->findOrFail($proposal->id);
            abort_unless($locked->status === 'pending', 409, 'Предложение уже рассмотрено');
            if ($data['decision'] === 'accept') {
                if (filled($meeting->room)) {
                    $roomBusy = Meeting::query()->where('id', '<>', $meeting->id)->where('room', $meeting->room)
                        ->whereDate('date', $locked->proposed_date)->whereIn('status', ['scheduled','in-progress'])
                        ->where('start_time', '<', $locked->proposed_end_time)
                        ->where('end_time', '>', $locked->proposed_start_time)->exists();
                    abort_if($roomBusy, 409, 'Зал уже занят на предложенное время');
                }
                $people = array_unique(array_merge([$meeting->organizer_id], array_map('intval', $meeting->participants ?? [])));
                foreach ($people as $uid) {
                    abort_if(ScheduleConflictController::userHasConflict($uid, $locked->proposed_date->format('Y-m-d'),
                        substr((string)$locked->proposed_start_time,0,5), substr((string)$locked->proposed_end_time,0,5), $meeting->id),
                        409, 'У одного из участников уже есть встреча в это время');
                }
                $oldDate = $meeting->date->toDateString();
                $oldStart = substr((string)$meeting->start_time,0,5);
                $meeting->update([
                    'date' => $locked->proposed_date->format('Y-m-d'),
                    'start_time' => substr((string)$locked->proposed_start_time,0,5),
                    'end_time' => substr((string)$locked->proposed_end_time,0,5),
                ]);
                foreach (array_unique(array_merge([$meeting->organizer_id], $meeting->participants ?? [])) as $uid) {
                    Notification::create([
                        'user_id' => $uid, 'meeting_id' => $meeting->id, 'title' => 'Время ВКС изменено',
                        'message' => "Предложение принято. «{$meeting->title}» перенесена на {$meeting->date->format('d.m.Y')} ".substr((string)$meeting->start_time,0,5).". Ранее: {$oldDate} {$oldStart}.",
                        'type' => 'info', 'read' => false,
                    ]);
                }
                $locked->update(['status' => 'accepted']);
                MeetingTimeProposal::where('meeting_id', $meeting->id)->where('id','<>',$locked->id)->where('status','pending')
                    ->update(['status' => 'superseded', 'reviewer_id' => $request->user()->id, 'reviewed_at' => now()]);
            } else {
                $locked->update(['status' => 'rejected']);
                Notification::create([
                    'user_id' => $locked->proposer_id, 'meeting_id' => $meeting->id,
                    'title' => 'Предложение времени отклонено',
                    'message' => "Предложение нового времени для «{$meeting->title}» отклонено.",
                    'type' => 'warning', 'read' => false,
                ]);
            }
            $locked->update(['reviewer_id' => $request->user()->id, 'reviewed_at' => now()]);
        });
        if ($data['decision'] === 'accept' && (
            $releasedDate !== $meeting->fresh()->date->toDateString()
            || $releasedStart !== substr((string) $meeting->fresh()->start_time, 0, 5)
            || $releasedEnd !== substr((string) $meeting->fresh()->end_time, 0, 5)
        )) {
            try {
                VksWaitlistService::notifyReleasedSlot($releasedRoom, $releasedDate, $releasedStart, $releasedEnd, (int) $meeting->id);
            } catch (\Throwable $e) {
                report($e);
            }
        }
        return response()->json(['data' => $proposal->fresh(), 'meeting' => $meeting->fresh()]);
    }

    public function attendanceIndex(Request $request, Meeting $meeting)
    {
        $this->authorizeAttendance($request, $meeting);
        return response()->json(['data' => $meeting->attendances()->with('user:id,name')->get()]);
    }

    public function attendanceStore(Request $request, Meeting $meeting)
    {
        $this->authorizeAttendance($request, $meeting);
        $data = $request->validate([
            'attendance' => 'required|array|min:1',
            'attendance.*.user_id' => 'required|integer|exists:users,id',
            'attendance.*.status' => ['required', Rule::in(MeetingAttendance::STATUSES)],
            'attendance.*.note' => 'nullable|string|max:1000',
        ]);
        $allowed = array_map('intval', $meeting->participants ?? []);
        foreach ($data['attendance'] as $row) {
            abort_unless(in_array((int)$row['user_id'], $allowed, true), 422, 'Указанный пользователь не является участником ВКС');
            MeetingAttendance::updateOrCreate(
                ['meeting_id' => $meeting->id, 'user_id' => $row['user_id']],
                ['marked_by' => $request->user()->id, 'status' => $row['status'], 'note' => $row['note'] ?? null, 'marked_at' => now()]
            );
        }
        $meeting->forceFill(['attendance_closed_at' => now()])->save();
        return response()->json(['data' => $meeting->attendances()->with('user:id,name')->get()]);
    }

    private function authorizeMeeting(Request $request, Meeting $meeting): void
    {
        $ids = array_map('intval', $meeting->participants ?? []);
        abort_unless($meeting->organizer_id === $request->user()->id || in_array($request->user()->id, $ids, true)
            || $request->user()->isAdmin() || $request->user()->isModerator(), 403);
    }

    private function authorizeAttendance(Request $request, Meeting $meeting): void
    {
        abort_unless($meeting->organizer_id === $request->user()->id || $request->user()->isAdmin()
            || $request->user()->isModerator(), 403);
    }
}
