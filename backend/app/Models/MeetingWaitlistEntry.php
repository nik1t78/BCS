<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MeetingWaitlistEntry extends Model
{
    protected $fillable = [
        'requester_id', 'room_id', 'preferred_start', 'duration_minutes',
        'participant_ids', 'notes', 'status',
    ];

    protected $casts = [
        'preferred_start' => 'datetime',
        'duration_minutes' => 'integer',
        'participant_ids' => 'array',
    ];

    public function requester()
    {
        return $this->belongsTo(User::class, 'requester_id');
    }

    public function room()
    {
        return $this->belongsTo(Room::class);
    }
}
