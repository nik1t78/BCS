<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class RoomMaintenanceRequest extends Model
{
    protected $fillable = [
        'room_id', 'equipment_item_id', 'requester_id', 'responsible_id',
        'title', 'description', 'priority', 'status', 'room_was_active', 'resolved_at',
    ];
    protected $casts = ['room_was_active' => 'boolean', 'resolved_at' => 'datetime'];
    public function room() { return $this->belongsTo(Room::class); }
    public function item() { return $this->belongsTo(RoomEquipmentItem::class, 'equipment_item_id'); }
    public function requester() { return $this->belongsTo(User::class, 'requester_id'); }
    public function responsible() { return $this->belongsTo(User::class, 'responsible_id'); }
}
