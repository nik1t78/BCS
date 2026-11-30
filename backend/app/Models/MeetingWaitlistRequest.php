<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MeetingWaitlistRequest extends Model
{
    protected $fillable = [
        'requester_id', 'room_id', 'requested_date', 'requested_start', 'requested_end',
        'participant_count', 'purpose', 'proposed_date', 'proposed_start', 'proposed_end',
        'proposed_room_id', 'offered_by', 'offered_at', 'status', 'response', 'responded_at',
    ];

    protected $casts = [
        'requested_date' => 'date:Y-m-d',
        'proposed_date' => 'date:Y-m-d',
        'participant_count' => 'integer',
        'offered_at' => 'datetime',
        'responded_at' => 'datetime',
    ];

    public function requester() { return $this->belongsTo(User::class, 'requester_id'); }
    public function room() { return $this->belongsTo(Room::class, 'room_id'); }
    public function proposedRoom() { return $this->belongsTo(Room::class, 'proposed_room_id'); }
    public function offeredBy() { return $this->belongsTo(User::class, 'offered_by'); }
}
