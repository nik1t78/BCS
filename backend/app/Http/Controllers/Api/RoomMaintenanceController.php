<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Notification;
use App\Models\Room;
use App\Models\RoomEquipmentItem;
use App\Models\RoomMaintenanceRequest;
use App\Models\User;
use App\Support\MeetingCache;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class RoomMaintenanceController extends Controller
{
    public function index(Request $request, Room $room)
    {
        return response()->json([
            'room' => $room,
            'items' => $room->equipmentItems()->orderBy('name')->get(),
            'requests' => $room->maintenanceRequests()->with([
                'item:id,name', 'requester:id,name', 'responsible:id,name',
            ])->latest()->limit(100)->get(),
        ]);
    }

    public function storeItem(Request $request, Room $room)
    {
        abort_unless($request->user()->isAdminOrModerator(), 403);
        $data = $request->validate([
            'name' => 'required|string|max:180',
            'category' => ['required', Rule::in(['camera','microphone','display','computer','codec','other'])],
            'status' => ['required', Rule::in(['working','broken','repair'])],
            'serial_number' => 'nullable|string|max:120',
            'notes' => 'nullable|string|max:2000',
        ]);
        $item = $room->equipmentItems()->create($data);
        return response()->json(['data' => $item], 201);
    }

    public function updateItem(Request $request, RoomEquipmentItem $item)
    {
        abort_unless($request->user()->isAdminOrModerator(), 403);
        $data = $request->validate([
            'name' => 'sometimes|string|max:180',
            'category' => ['sometimes', Rule::in(['camera','microphone','display','computer','codec','other'])],
            'status' => ['sometimes', Rule::in(['working','broken','repair'])],
            'serial_number' => 'nullable|string|max:120',
            'notes' => 'nullable|string|max:2000',
        ]);
        $item->update($data);
        return response()->json(['data' => $item->fresh()]);
    }

    public function storeRequest(Request $request, Room $room)
    {
        $data = $request->validate([
            'equipment_item_id' => 'nullable|integer|exists:room_equipment_items,id',
            'title' => 'required|string|max:180',
            'description' => 'nullable|string|max:4000',
            'priority' => ['required', Rule::in(['low','normal','high','critical'])],
        ]);
        if (!empty($data['equipment_item_id'])) {
            abort_unless((int) RoomEquipmentItem::whereKey($data['equipment_item_id'])->value('room_id') === (int) $room->id, 422, 'Оборудование не относится к выбранному залу');
        }
        $wasActive = (bool) $room->is_active;
        $ticket = RoomMaintenanceRequest::create($data + [
            'room_id' => $room->id,
            'requester_id' => $request->user()->id,
            'status' => 'open',
            'room_was_active' => $wasActive,
        ]);
        if ($wasActive) $room->update(['is_active' => false]);
        if (!empty($data['equipment_item_id'])) {
            RoomEquipmentItem::whereKey($data['equipment_item_id'])->update(['status' => 'repair']);
        }
        foreach (User::where('role', 'admin')->where('is_active', true)->pluck('id') as $adminId) {
            Notification::create([
                'user_id' => $adminId, 'title' => 'Новая заявка на ремонт зала',
                'message' => "Зал «{$room->name}»: {$ticket->title}. Зал временно заблокирован для новых бронирований.",
                'type' => 'warning', 'read' => false,
            ]);
        }
        MeetingCache::bump(MeetingCache::roomIdsFromNames([$room->name]));
        return response()->json(['data' => $ticket->load('requester:id,name','item:id,name')], 201);
    }

    public function updateRequest(Request $request, RoomMaintenanceRequest $ticket)
    {
        abort_unless($request->user()->isAdminOrModerator(), 403);
        $data = $request->validate([
            'status' => ['required', Rule::in(['open','in_progress','resolved','cancelled'])],
            'responsible_id' => 'nullable|integer|exists:users,id',
            'priority' => ['sometimes', Rule::in(['low','normal','high','critical'])],
            'description' => 'nullable|string|max:4000',
        ]);
        $ticket->update($data + ['resolved_at' => in_array($data['status'], ['resolved','cancelled'], true) ? now() : null]);
        if ($ticket->equipment_item_id && in_array($data['status'], ['resolved','cancelled'], true)) {
            RoomEquipmentItem::whereKey($ticket->equipment_item_id)->update(['status' => 'working']);
        }
        $room = $ticket->room;
        $hasOpen = RoomMaintenanceRequest::where('room_id', $room->id)->whereNotIn('status', ['resolved','cancelled'])->exists();
        if (!$hasOpen) {
            $originallyActive = RoomMaintenanceRequest::where('room_id', $room->id)->orderBy('id')->value('room_was_active');
            $room->update(['is_active' => (bool) $originallyActive]);
            MeetingCache::bump(MeetingCache::roomIdsFromNames([$room->name]));
        }
        return response()->json(['data' => $ticket->fresh()->load('item:id,name','requester:id,name','responsible:id,name'), 'room_active' => (bool) $room->fresh()->is_active]);
    }
}
