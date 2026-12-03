<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MeetingAttendance extends Model
{
    public const STATUSES = ['present', 'late', 'no_show', 'excused'];
    protected $fillable = ['meeting_id', 'user_id', 'marked_by', 'status', 'note', 'marked_at'];
    protected $casts = ['marked_at' => 'datetime'];
    public function meeting() { return $this->belongsTo(Meeting::class); }
    public function user() { return $this->belongsTo(User::class); }
    public function marker() { return $this->belongsTo(User::class, 'marked_by'); }
}
