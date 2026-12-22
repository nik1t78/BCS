<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;

class BotAgentEvent extends Model
{
    protected $fillable = [
        'agent_id',
        'event_id',
        'type',
        'message',
        'occurred_at',
    ];

    protected $casts = [
        'occurred_at' => 'datetime',
    ];
}
