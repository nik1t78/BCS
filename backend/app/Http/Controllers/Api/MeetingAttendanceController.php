<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Meeting;
use App\Models\MeetingAttendance;
use App\Models\MeetingHistory;
use App\Support\MeetingAttendancePolicy;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class MeetingAttendanceController extends Controller
{
    public function index(Request $request, Meeting $meeting)
    {
        $user = $request->user();
        $participants = array_values(array_unique(array_filter(
            array_map('intval', $meeting->participants ?? []),
            fn ($id) => $id > 0
        )));

        abort_unless(
            MeetingAttendancePolicy::canView(
                (int) $meeting->organizer_id,
                (int) $user->id,
                (string) $user->role,
                $participants
            ),
            403,
            'Доступ к посещаемости запрещён'
        );

        $users = \App\Models\User::query()
            ->whereIn('id', $participants)
            ->orderBy('name')
            ->get(['id', 'name'])
            ->keyBy('id');

        $records = $meeting->attendance()->with('updatedBy:id,name')->get()->keyBy('user_id');

        return response()->json([
            'data' => collect($participants)->map(function (int $participantId) use ($users, $records) {
                $record = $records->get($participantId);
                $participant = $users->get($participantId);

                return [
                    'user_id' => $participantId,
                    'name' => $participant?->name ?? ('Участник #' . $participantId),
                    'status' => $record?->status,
                    'note' => $record?->note,
                    'marked_at' => $record?->marked_at?->toIso8601String(),
                    'updated_by' => $record?->updatedBy?->name,
                    'updated_at' => $record?->updated_at?->toIso8601String(),
                ];
            })->values(),
            'summary' => [
                'attended' => $records->where('status', 'attended')->count(),
                'late' => $records->where('status', 'late')->count(),
                'no_show' => $records->where('status', 'no_show')->count(),
                'excused' => $records->where('status', 'excused')->count(),
                'unmarked' => max(0, count($participants) - $records->count()),
            ],
        ]);
    }

    public function bulkUpdate(Request $request, Meeting $meeting)
    {
        $user = $request->user();
        abort_unless(
            MeetingAttendancePolicy::canManage(
                (int) $meeting->organizer_id,
                (int) $user->id,
                (string) $user->role
            ),
            403,
            'Отмечать посещаемость может организатор, модератор или администратор'
        );

        $validated = $request->validate([
            'records' => 'required|array|min:1|max:100',
            'records.*.user_id' => 'required|integer|min:1|distinct',
            'records.*.status' => 'required|in:attended,late,no_show,excused',
            'records.*.note' => 'nullable|string|max:500',
        ]);

        $participantIds = array_values(array_unique(array_map('intval', $meeting->participants ?? [])));
        foreach ($validated['records'] as $record) {
            abort_unless(
                in_array((int) $record['user_id'], $participantIds, true),
                422,
                'В списке есть пользователь, который не является участником встречи'
            );
        }

        $saved = DB::transaction(function () use ($validated, $meeting, $user, $request) {
            $result = [];

            foreach ($validated['records'] as $input) {
                $attendance = MeetingAttendance::query()
                    ->where('meeting_id', $meeting->id)
                    ->where('user_id', $input['user_id'])
                    ->lockForUpdate()
                    ->first();

                $old = $attendance ? [
                    'status' => $attendance->status,
                    'note' => $attendance->note,
                ] : [];

                $attendance ??= new MeetingAttendance([
                    'meeting_id' => $meeting->id,
                    'user_id' => $input['user_id'],
                ]);

                $attendance->fill([
                    'status' => $input['status'],
                    'note' => $input['note'] ?? null,
                    'updated_by' => $user->id,
                    'marked_at' => now(),
                ]);
                $attendance->save();

                $new = ['event_type' => 'attendance_updated', 'participant_id' => (int) $input['user_id'], 'status' => $attendance->status, 'note' => $attendance->note];
                if ($old !== $new) {
                    MeetingHistory::create([
                        'meeting_id' => $meeting->id,
                        'user_id' => $user->id,
                        'action' => 'updated',
                        'old_values' => $old ?: null,
                        'new_values' => $new,
                        'ip_address' => $request->ip(),
                        'user_agent' => $request->userAgent() ? mb_substr($request->userAgent(), 0, 255) : null,
                    ]);
                }

                $result[] = $attendance->fresh()->load('user:id,name', 'updatedBy:id,name');
            }

            return $result;
        });

        return response()->json([
            'data' => collect($saved)->map(fn (MeetingAttendance $record) => [
                'user_id' => $record->user_id,
                'name' => $record->user?->name,
                'status' => $record->status,
                'note' => $record->note,
                'marked_at' => $record->marked_at?->toIso8601String(),
                'updated_by' => $record->updatedBy?->name,
                'updated_at' => $record->updated_at?->toIso8601String(),
            ]),
        ]);
    }
}
