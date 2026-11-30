<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class RoomMaintenanceEvent extends Model
{
    protected $casts = ['changes' => 'array'];

    protected $fillable = [
        'maintenance_request_id', 'changed_by', 'from_status', 'to_status', 'comment', 'changes',
    ];

    public function request(): BelongsTo
    {
        return $this->belongsTo(RoomMaintenanceRequest::class, 'maintenance_request_id');
    }

    public function changedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'changed_by');
    }
}
