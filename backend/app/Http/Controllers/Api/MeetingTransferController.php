<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Meeting;
use App\Models\Notification;
use App\Models\Room;
use App\Models\User;
use App\Support\MeetingTransferPolicy;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class MeetingTransferController extends Controller
{
    /**
     * Transfer meeting ownership without changing its schedule, room or VKS link.
     * The previous organizer remains a participant so they retain access/history.
     */
    public function transfer(Request $request, Meeting $meeting)
    {
        $data = $request->validate([
            'organizer_id' => ['required', 'integer', 'exists:users,id'],
        ]);

        $actor = $request->user();
        abort_unless(
            MeetingTransferPolicy::canTransfer(
                (string) $actor->role,
                (int) $meeting->organizer_id,
                (int) $actor->id,
                (string) $meeting->status
            ),
            403,
            'Передать конференцию может её организатор, администратор или модератор.'
        );

        $result = DB::transaction(function () use ($meeting, $data) {
            $lockedMeeting = Meeting::query()->lockForUpdate()->findOrFail($meeting->id);
            $oldOrganizerId = (int) $lockedMeeting->organizer_id;
            $newOrganizer = User::query()->lockForUpdate()->findOrFail((int) $data['organizer_id']);

            abort_unless(
                MeetingTransferPolicy::canSelectTarget(
                    (bool) $newOrganizer->is_active,
                    (int) $newOrganizer->id,
                    $oldOrganizerId
                ),
                422,
                'Новый организатор должен быть другим активным пользователем.'
            );

            $room = $lockedMeeting->room
                ? Room::query()->where('name', $lockedMeeting->room)->lockForUpdate()->first()
                : null;
            abort_unless(
                MeetingTransferPolicy::canOrganizeRoom(
                    (string) $newOrganizer->role,
                    $newOrganizer->department,
                    $room?->department_id ? (int) $room->department_id : null
                ),
                403,
                'Новый организатор не относится к подразделению, за которым закреплена переговорная.'
            );

            $participants = array_values(array_unique(array_map(
                'intval',
                is_array($lockedMeeting->participants) ? $lockedMeeting->participants : []
            )));
            if (!in_array($oldOrganizerId, $participants, true)) {
                $participants[] = $oldOrganizerId;
            }
            $participants = array_values(array_filter(
                $participants,
                static fn (int $id): bool => $id !== (int) $newOrganizer->id
            ));

            $lockedMeeting->update([
                'organizer_id' => $newOrganizer->id,
                'participants' => $participants,
            ]);

            return [
                'meeting' => $lockedMeeting->fresh()->load('organizer'),
                'old_organizer_id' => $oldOrganizerId,
                'new_organizer' => $newOrganizer,
            ];
        });

        try {
            AuditLog::log(
                $request,
                'meeting_transferred',
                $result['meeting'],
                ['organizer_id' => $result['old_organizer_id']],
                ['organizer_id' => $result['new_organizer']->id]
            );
        } catch (\Throwable $exception) {
            report($exception);
        }

        foreach (array_unique([$result['old_organizer_id'], (int) $result['new_organizer']->id]) as $recipientId) {
            try {
                Notification::create([
                    'user_id' => $recipientId,
                    'meeting_id' => $result['meeting']->id,
                    'title' => 'Изменён организатор ВКС',
                    'message' => 'Для конференции «' . $result['meeting']->title
                        . '» изменён ответственный организатор на '
                        . $result['new_organizer']->name . '.',
                    'type' => 'info',
                    'read' => false,
                ]);
            } catch (\Throwable $exception) {
                report($exception);
            }
        }

        return response()->json([
            'data' => $result['meeting'],
            'message' => 'Ответственный организатор конференции изменён.',
        ]);
    }
}
