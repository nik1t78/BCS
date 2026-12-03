<?php

namespace App\\Jobs;

use App\\Models\\Meeting;
use Illuminate\\Bus\\Queueable;
use Illuminate\\Contracts\\Queue\\ShouldBeUnique;
use Illuminate\\Contracts\\Queue\\ShouldQueue;
use Illuminate\\Foundation\\Bus\\Dispatchable;
use Illuminate\\Queue\\InteractsWithQueue;
use Illuminate\\Queue\\SerializesModels;

/**
 * Совместимая заглушка для уже поставленных в очередь старых заданий.
 * Новые конференции через Telemost не создаются. Старые задания только
 * переводят встречу обратно в ручную заявку, если ссылки всё ещё нет.
 */
class CreateVksLinkJob implements ShouldQueue, ShouldBeUnique
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 1;
    public int $timeout = 15;
    public int $uniqueFor = 60;

    public function __construct(public int $meetingId) {}

    public function uniqueId(): string
    {
        return 'manual-vks-link:' . $this->meetingId;
    }

    public function handle(): void
    {
        $meeting = Meeting::find($this->meetingId);
        if ($meeting && blank($meeting->link) && !in_array($meeting->status, ['cancelled', 'completed'], true)) {
            $meeting->update(['vks_link_status' => 'requested']);
        }
    }
}
