<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Room;
use App\Models\RoomEquipment;
use App\Models\RoomMaintenanceRequest;
use App\Models\RoomMaintenanceEvent;
use App\Models\Notification;
use App\Models\User;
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
        $equipment->update($data);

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
        $previousStatus = $maintenanceRequest->status;
        $previousAssigneeName = $maintenanceRequest->assignee()->value('name') ?: 'Не назначен';
        $previousPriority = $maintenanceRequest->priority;
        $previousResolution = $maintenanceRequest->resolution;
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
            if ($maintenanceRequest->wasChanged('resolution')) {
                $changes[] = [
                    'label' => 'Решение',
                    'from' => (string) ($previousResolution ?: '—'),
                    'to' => (string) ($maintenanceRequest->resolution ?: '—'),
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
                if ($maintenanceRequest->requested_by) {
                    Notification::create([
                        'user_id' => $maintenanceRequest->requested_by,
                        'meeting_id' => null,
                        'message' => 'Обновлён статус заявки «' . $maintenanceRequest->title . '»: ' . $maintenanceRequest->status,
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
