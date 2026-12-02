<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Room;
use App\Models\RoomEquipment;
use App\Models\RoomMaintenanceRequest;
use App\Models\RoomMaintenanceEvent;
use App\Models\Notification;
use App\Models\User;
use App\Models\AuditLog;
use App\Models\Meeting;
use App\Support\RoomMaintenancePolicy;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class RoomMaintenanceController extends Controller
{
    public function equipmentIndex()
    {
        return response()->json(['data' => RoomEquipment::with('room:id,name')->orderBy('room_id')->orderBy('name')->get()]);
    }

    public function equipmentStore(Request $request)
    {
        $data = $request->validate([
            'room_id' => ['required', 'integer', 'exists:rooms,id'],
            'name' => ['required', 'string', 'max:160'],
            'category' => ['nullable', 'string', 'max:80'],
            'inventory_number' => ['nullable', 'string', 'max:100', 'unique:room_equipment,inventory_number'],
            'status' => ['required', Rule::in(['working', 'broken', 'repair'])],
            'notes' => ['nullable', 'string', 'max:2000'],
            'purchased_at' => ['nullable', 'date_format:Y-m-d'],
        ]);
        $item = RoomEquipment::create($data);
        $this->syncRoomMaintenanceBlock((int) $item->room_id);
        \App\Support\MeetingCache::bump();
        AuditLog::log($request, 'equipment_created', $item, [], $item->only(['room_id', 'name', 'category', 'inventory_number', 'status']));
        $item->load('room:id,name');
        return response()->json(['data' => $item], 201);
    }

    public function equipmentUpdate(Request $request, RoomEquipment $equipment)
    {
        $data = $request->validate([
            'room_id' => ['sometimes', 'required', 'integer', 'exists:rooms,id'],
            'name' => ['sometimes', 'required', 'string', 'max:160'],
            'category' => ['sometimes', 'nullable', 'string', 'max:80'],
            'inventory_number' => ['sometimes', 'nullable', 'string', 'max:100', Rule::unique('room_equipment', 'inventory_number')->ignore($equipment->id)],
            'status' => ['sometimes', 'required', Rule::in(['working', 'broken', 'repair'])],
            'notes' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'purchased_at' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
        ]);
        $oldRoomId = (int) $equipment->room_id;
        $oldStatus = $equipment->status;
        $oldName = $equipment->name;
        $equipment->update($data);

        if ($equipment->wasChanged()) {
            AuditLog::log($request, 'equipment_updated', $equipment,
                ['name' => $oldName, 'status' => $oldStatus, 'room_id' => $oldRoomId],
                $equipment->only(['name', 'status', 'room_id', 'inventory_number']));
        }

        // Изменение состояния оборудования — отдельное событие, а не общее info:
        // руководители получают сигнал, а участники будущих ВКС в этом зале —
        // предупреждение или сообщение о восстановлении оборудования.
        if ($equipment->wasChanged('status')) {
            try {
                $room = Room::find($equipment->room_id);
                $broken = in_array($equipment->status, ['broken', 'repair'], true);
                $label = $broken ? 'неисправно / на ремонте' : 'снова работает';
                $type = $broken ? 'equipment-issue' : 'equipment-restored';
                $managerIds = User::whereIn('role', ['admin', 'moderator'])
                    ->where('is_active', true)->pluck('id')->map(fn ($id) => (int) $id)->all();

                foreach ($managerIds as $managerId) {
                    Notification::create([
                        'user_id' => $managerId,
                        'meeting_id' => null,
                        'message' => ($broken ? '⚠️ ' : '✅ ') . 'Оборудование «' . $equipment->name . '» в зале «' . ($room?->name ?? '—') . '»: ' . $label . '.',
                        'type' => $type,
                        'read' => false,
                    ]);
                }

                if ($room) {
                    $today = \Carbon\CarbonImmutable::today();
                    $rangeEnd = $today->addDays(90);
                    $futureMeetings = Meeting::query()
                        ->where('room', $room->name)
                        ->whereNotIn('status', ['cancelled', 'completed'])
                        ->where(function ($query) use ($today) {
                            $query->whereDate('date', '>=', $today->toDateString())
                                ->orWhere(function ($series) use ($today) {
                                    $series->whereNotNull('recurring')
                                        ->where('recurring', '!=', 'none')
                                        ->whereDate('date', '>=', $today->subDays(\App\Services\RecurrenceService::HORIZON_DAYS)->toDateString());
                                });
                        })
                        ->orderBy('date')->limit(200)
                        ->get(['id', 'title', 'organizer_id', 'participants', 'date', 'start_time', 'recurring', 'repeat_until', 'rrule']);

                    foreach ($futureMeetings as $meeting) {
                        $occurrenceDates = $meeting->recurring && $meeting->recurring !== 'none'
                            ? \App\Services\RecurrenceService::occurrencesInRange($meeting, $today, $rangeEnd)
                            : [$meeting->getRawOriginal('date')];
                        $nextDate = $occurrenceDates[0] ?? null;
                        if (!$nextDate || $nextDate < $today->toDateString()) continue;

                        $recipientIds = array_unique(array_merge(
                            [(int) $meeting->organizer_id],
                            array_map('intval', $meeting->participants ?? [])
                        ));
                        foreach ($recipientIds as $recipientId) {
                            if (in_array($recipientId, $managerIds, true)) continue;
                            Notification::create([
                                'user_id' => $recipientId,
                                'meeting_id' => $meeting->id,
                                'message' => ($broken ? '⚠️ ' : '✅ ') . 'По ВКС «' . $meeting->title . '» (' . $nextDate . ' ' . substr((string) $meeting->start_time, 0, 5) . ') в зале «' . $room->name . '» изменился статус оборудования «' . $equipment->name . '»: ' . $label . '.',
                                'type' => $type,
                                'read' => false,
                            ]);
                        }
                    }
                }
            } catch (\Throwable $e) {
                report($e); // неисправность уже зафиксирована; уведомления не блокируют операцию
            }
        }

        // Пересчитываем оба помещения, если инвентарную позицию переместили.
        foreach (array_unique([$oldRoomId, (int) $equipment->room_id]) as $roomId) {
            $this->syncRoomMaintenanceBlock($roomId);
        }
        \App\Support\MeetingCache::bump();

        return response()->json(['data' => $equipment->fresh()->load('room:id,name')]);
    }

    private function syncRoomMaintenanceBlock(int $roomId): void
    {
        $room = Room::find($roomId);
        if (!$room) return;

        $problemItems = RoomEquipment::where('room_id', $roomId)
            ->whereIn('status', ['broken', 'repair'])
            ->get(['name', 'status']);
        $blocked = RoomMaintenancePolicy::blocksBookings($problemItems->pluck('status'));

        $room->forceFill([
            'maintenance_blocked' => $blocked,
            'maintenance_reason' => $blocked
                ? 'Оборудование требует обслуживания: ' . $problemItems->pluck('name')->take(3)->implode(', ')
                : null,
        ])->save();
    }

    public function requestsIndex(Request $request)
    {
        $query = RoomMaintenanceRequest::with([
            'room:id,name', 'equipment:id,name,inventory_number', 'requester:id,name', 'assignee:id,name',
            'events.changedBy:id,name',
        ])->latest();
        if (!$request->user()->isAdminOrModerator()) {
            $query->where('requested_by', $request->user()->id);
        }
        return response()->json(['data' => $query->limit(250)->get()]);
    }

    private function ensureRoomRequestAccess(Request $request, Room $room): void
    {
        $user = $request->user();
        if (!RoomMaintenancePolicy::canRequestRoom(
            $user->isAdminOrModerator(),
            $user->department,
            $room->department_id
        )) {
            abort(403, 'Нельзя создать заявку для переговорной другого подразделения');
        }
    }

    public function requestStore(Request $request)
    {
        $data = $request->validate([
            'room_id' => ['required', 'integer', 'exists:rooms,id'],
            'equipment_id' => ['nullable', 'integer', Rule::exists('room_equipment', 'id')->where('room_id', $request->input('room_id'))],
            'title' => ['required', 'string', 'max:180'],
            'description' => ['nullable', 'string', 'max:4000'],
            'priority' => ['nullable', Rule::in(['low', 'normal', 'high', 'urgent'])],
        ]);
        $this->ensureRoomRequestAccess($request, Room::findOrFail($data['room_id']));
        $data['requested_by'] = $request->user()->id;
        $data['status'] = 'open';
        $item = RoomMaintenanceRequest::create($data);
        AuditLog::log($request, 'maintenance_request_created', $item, [], [
            'title' => $item->title, 'room_id' => $item->room_id, 'priority' => $item->priority,
        ]);
        RoomMaintenanceEvent::create([
            'maintenance_request_id' => $item->id,
            'changed_by' => $request->user()->id,
            'from_status' => null,
            'to_status' => 'open',
            'comment' => 'Заявка создана',
        ]);
        try {
            foreach (User::whereIn('role', ['admin', 'moderator'])->where('is_active', true)->get(['id']) as $manager) {
                Notification::create([
                    'user_id' => $manager->id,
                    'meeting_id' => null,
                    'message' => 'Новая заявка на обслуживание: ' . $item->title,
                    'type' => 'equipment-issue',
                    'read' => false,
                ]);
            }
        } catch (\Throwable $e) {
            report($e);
        }

        $item->load(['room:id,name', 'equipment:id,name', 'requester:id,name', 'events.changedBy:id,name']);
        return response()->json(['data' => $item], 201);
    }

    public function requestUpdate(Request $request, RoomMaintenanceRequest $maintenanceRequest)
    {
        $data = $request->validate([
            'assigned_to' => ['sometimes', 'nullable', 'integer', Rule::exists('users', 'id')->where('is_active', true)],
            'status' => ['sometimes', 'required', Rule::in(['open', 'in_progress', 'resolved', 'rejected'])],
            'priority' => ['sometimes', 'required', Rule::in(['low', 'normal', 'high', 'urgent'])],
            'resolution' => ['sometimes', 'nullable', 'string', 'max:4000'],
        ]);
        $previousStatus = $maintenanceRequest->status;
        $previousAssigneeId = $maintenanceRequest->assigned_to;
        $previousAssigneeName = $maintenanceRequest->assignee()->value('name') ?: 'Не назначен';
        $previousPriority = $maintenanceRequest->priority;
        if (($data['status'] ?? null) === 'resolved') {
            $data['resolved_at'] = now();
        } elseif (($data['status'] ?? null) === 'open' || ($data['status'] ?? null) === 'in_progress') {
            $data['resolved_at'] = null;
        }
        $maintenanceRequest->update($data);

        if ($maintenanceRequest->wasChanged(['status', 'assigned_to', 'priority', 'resolution'])) {
            $changes = [];
            if ($maintenanceRequest->wasChanged('assigned_to')) {
                $changes[] = [
                    'label' => 'Ответственный',
                    'from' => $previousAssigneeName,
                    'to' => $maintenanceRequest->assignee()->value('name') ?: 'Не назначен',
                ];
            }
            if ($maintenanceRequest->wasChanged('priority')) {
                $priorityLabels = ['low' => 'Низкий', 'normal' => 'Обычный', 'high' => 'Высокий', 'urgent' => 'Срочный'];
                $changes[] = [
                    'label' => 'Приоритет',
                    'from' => $priorityLabels[$previousPriority] ?? (string) $previousPriority,
                    'to' => $priorityLabels[$maintenanceRequest->priority] ?? (string) $maintenanceRequest->priority,
                ];
            }
            RoomMaintenanceEvent::create([
                'maintenance_request_id' => $maintenanceRequest->id,
                'changed_by' => $request->user()->id,
                'from_status' => $previousStatus,
                'to_status' => $maintenanceRequest->status,
                'comment' => $data['resolution'] ?? null,
                'changes' => $changes,
            ]);
            try {
                $recipients = array_unique(array_filter([
                    (int) $maintenanceRequest->requested_by,
                    (int) $maintenanceRequest->assigned_to,
                    (int) $previousAssigneeId,
                ]));
                foreach ($recipients as $recipientId) {
                    if ($recipientId === (int) $request->user()->id) continue;
                    Notification::create([
                        'user_id' => $recipientId,
                        'meeting_id' => null,
                        'message' => 'Обновлена заявка на обслуживание «' . $maintenanceRequest->title . '». Статус: ' . $maintenanceRequest->status . '; ответственный: ' . ($maintenanceRequest->assignee()->value('name') ?: 'не назначен') . '.',
                        'type' => 'equipment-update',
                        'read' => false,
                    ]);
                }
            } catch (\Throwable $e) {
                report($e);
            }
        }

        if ($maintenanceRequest->wasChanged(['status', 'assigned_to', 'priority', 'resolution'])) {
            AuditLog::log($request, 'maintenance_request_updated', $maintenanceRequest,
                ['status' => $previousStatus, 'assigned_to' => $previousAssigneeId, 'priority' => $previousPriority],
                $maintenanceRequest->only(['status', 'assigned_to', 'priority', 'resolution']));
        }
        return response()->json(['data' => $maintenanceRequest->fresh()->load([
            'room:id,name', 'equipment:id,name,inventory_number', 'requester:id,name', 'assignee:id,name',
            'events.changedBy:id,name',
        ])]);
    }
}
