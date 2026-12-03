<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class RoomEquipmentItem extends Model
{
    protected $fillable = ['room_id', 'name', 'category', 'status', 'serial_number', 'notes'];
    public function room() { return $this->belongsTo(Room::class); }
}
