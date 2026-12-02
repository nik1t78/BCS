<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Room;
use App\Models\RoomEquipment;
use App\Models\RoomMaintenanceRequest;
use App\Models\RoomMaintenanceEvent;
use App\Models\Notification;
use App\Models\User;
use App\Models\Meeting;
use App\Models\AuditLog;
use App\Support\RoomMaintenancePolicy;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class RoomMaintenanceController extends Controller
{

    /**
     * Уведомляем ответственных и людей с предстоящими ВКС в этом помещении.
     * Выборка ограничена ближайшими 30 днями, чтобы не рассылать лишние сообщения.
     */
    private function notifyRoomStakeholders(Request $request, Room $room, string $message, string $type): void
    {
        try {
            $userIds = User::whereIn('role', ['admin', 'moderator'])
                ->where('is_active', true)
                ->pluck('id')
                ->map(fn ($id) => (int) $id)
                ->all();

            $meetings = Meeting::where('room', $room->name)
                ->whereIn('status', ['scheduled', 'in-progress'])
                ->whereDate('date', '>=', today()->toDateString())
                ->whereDate('date', '<=', today()->addDays(30)->toDateString())
                ->get(['organizer_id', 'participants']);

            foreach ($meetings as $meeting) {
                $userIds[] = (int) $meeting->organizer_id;
                foreach ((array) ($meeting->participants ?? []) as $participantId) {
                    if (is_numeric($participantId)) $userIds[] = (int) $participantId;
                }
            }

            foreach (array_unique(array_filter($userIds)) as $userId) {
                if ((int) $userId === (int) $request->user()->id) continue;
                Notification::create([
                    'user_id' => $userId,
                    'meeting_id' => null,
                    'message' => $message,
                    'type' => $type,
                    'read' => false,
                ]);
            }
        } catch (\Throwable $e) {
            report($e);
        }
    }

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
        AuditLog::log($request, 'room_equipment_created', $item, [], $item->only(['room_id', 'name', 'category', 'inventory_number', 'status']));
        if (in_array($item->status, ['broken', 'repair'], true)) {
            $room = Room::find((int) $item->room_id);
            if ($room) $this->notifyRoomStakeholders($request, $room, "⚠️ Оборудование «{$item->name}» в зале «{$room->name}» неисправно или передано в ремонт. Бронирование зала ограничено до устранения проблемы.", 'warning');
        }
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
        $oldValues = $equipment->only(['room_id', 'name', 'category', 'inventory_number', 'status', 'notes']);
        $equipment->update($data);

        // Пересчитываем оба помещения, если инвентарную позицию переместили.
        foreach (array_unique([$oldRoomId, (int) $equipment->room_id]) as $roomId) {
            $this->syncRoomMaintenanceBlock($roomId);
        }
        \App\Support\MeetingCache::bump();

        if ($equipment->wasChanged()) {
            AuditLog::log($request, 'room_equipment_updated', $equipment, $oldValues, $equipment->only(array_keys($oldValues)));
        }
        if ($equipment->wasChanged('status')) {
            $room = Room::find((int) $equipment->room_id);
            if ($room) {
                $broken = in_array($equipment->status, ['broken', 'repair'], true);
                $message = $broken
                    ? "⚠️ Оборудование «{$equipment->name}» в зале «{$room->name}»: статус «{$equipment->status}». Зал временно ограничен для бронирования."
                    : "✅ Оборудование «{$equipment->name}» в зале «{$room->name}» снова исправно. Проверьте доступность зала в расписании.";
                $this->notifyRoomStakeholders($request, $room, $message, $broken ? 'warning' : 'info');
            }
        }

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
        AuditLog::log($request, 'maintenance_request_created', $item, [], $item->only(['room_id', 'equipment_id', 'title', 'priority', 'status']));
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
                    'type' => 'warning',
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
        $oldValues = $maintenanceRequest->only(['status', 'assigned_to', 'priority', 'resolution']);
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
            AuditLog::log($request, 'maintenance_request_updated', $maintenanceRequest, $oldValues, $maintenanceRequest->only(['status', 'assigned_to', 'priority', 'resolution']));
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
                        'type' => 'info',
                        'read' => false,
                    ]);
                }
            } catch (\Throwable $e) {
                report($e);
            }
        }

        return response()->json(['data' => $maintenanceRequest->fresh()->load([
            'room:id,name', 'equipment:id,name,inventory_number', 'requester:id,name', 'assignee:id,name',
            'events.changedBy:id,name',
        ])]);
    }
}
