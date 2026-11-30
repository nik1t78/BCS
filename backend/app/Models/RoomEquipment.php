<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class RoomEquipment extends Model
{
    protected $table = 'room_equipment';

    protected $fillable = [
        'room_id', 'name', 'category', 'inventory_number', 'status', 'notes', 'purchased_at',
    ];

    protected $casts = ['purchased_at' => 'date:Y-m-d'];

    public function room(): BelongsTo
    {
        return $this->belongsTo(Room::class);
    }
}
