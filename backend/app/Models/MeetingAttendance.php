<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MeetingAttendance extends Model
{
    public const STATUSES = ['attended', 'late', 'no_show', 'excused'];

    protected $table = 'meeting_attendance';

    protected $fillable = [
        'meeting_id',
        'user_id',
        'updated_by',
        'status',
        'note',
        'marked_at',
    ];

    protected $casts = [
        'marked_at' => 'datetime',
    ];

    public function meeting()
    {
        return $this->belongsTo(Meeting::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function updatedBy()
    {
        return $this->belongsTo(User::class, 'updated_by');
    }
}
