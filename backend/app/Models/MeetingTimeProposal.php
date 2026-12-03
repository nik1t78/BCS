<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MeetingTimeProposal extends Model
{
    protected $fillable = [
        'meeting_id', 'proposer_id', 'reviewer_id', 'proposed_date',
        'proposed_start_time', 'proposed_end_time', 'reason', 'status', 'reviewed_at',
    ];
    protected $casts = ['proposed_date' => 'date:Y-m-d', 'reviewed_at' => 'datetime'];
    public function meeting() { return $this->belongsTo(Meeting::class); }
    public function proposer() { return $this->belongsTo(User::class, 'proposer_id'); }
    public function reviewer() { return $this->belongsTo(User::class, 'reviewer_id'); }
}
