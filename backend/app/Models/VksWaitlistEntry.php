<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class VksWaitlistEntry extends Model
{
    protected $table = 'vks_waitlist_entries';
    protected $fillable = [
        'requester_id', 'title', 'room', 'date', 'start_time', 'end_time',
        'participants', 'status', 'released_by_meeting_id', 'offered_at', 'responded_at',
    ];
    protected $casts = ['date' => 'date:Y-m-d', 'participants' => 'array', 'offered_at' => 'datetime', 'responded_at' => 'datetime'];
    public function requester() { return $this->belongsTo(User::class, 'requester_id'); }
    public function releasedByMeeting() { return $this->belongsTo(Meeting::class, 'released_by_meeting_id'); }
}
