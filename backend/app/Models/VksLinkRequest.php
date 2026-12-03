<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class VksLinkRequest extends Model
{
    protected $fillable = [
        'meeting_id', 'requester_id', 'assigned_to', 'status',
        'request_comment', 'admin_comment', 'link',
    ];

    public function meeting() { return $this->belongsTo(Meeting::class); }
    public function requester() { return $this->belongsTo(User::class, 'requester_id'); }
    public function assignee() { return $this->belongsTo(User::class, 'assigned_to'); }
}
