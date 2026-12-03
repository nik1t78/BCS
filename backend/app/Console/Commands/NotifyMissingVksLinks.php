<?php

namespace App\Console\Commands;

use App\Models\Meeting;
use App\Models\Notification;
use App\Models\User;
use Illuminate\Console\Command;

class NotifyMissingVksLinks extends Command
{
    protected $signature = 'vks:notify-missing-links';
    protected $description = 'Уведомить администраторов о ВКС без ссылки за два дня до встречи';

    public function handle(): int
    {
        $targetDate = now()->addDays(2)->toDateString();
        $admins = User::query()->where('role', 'admin')->where('is_active', true)->pluck('id');

        $meetings = Meeting::query()->whereDate('date', $targetDate)
            ->where('status', 'scheduled')
            ->where(function ($q) {
                $q->whereNull('link')->orWhere('link', '');
            })->get();

        foreach ($meetings as $meeting) {
            foreach ($admins as $adminId) {
                $alreadySent = Notification::query()->where('user_id', $adminId)
                    ->where('meeting_id', $meeting->id)
                    ->where('type', 'warning')
                    ->where('message', 'like', '%Требуется ссылка ВКС%')
                    ->whereDate('created_at', now()->toDateString())->exists();

                if (!$alreadySent) {
                    Notification::create([
                        'user_id' => $adminId,
                        'meeting_id' => $meeting->id,
                        'title' => 'Требуется ссылка ВКС',
                        'message' => 'Требуется ссылка ВКС: «'.$meeting->title.'», зал '.$meeting->room.', '.$meeting->date->format('d.m.Y').' в '.substr((string) $meeting->start_time, 0, 5).'. Откройте календарь и создайте или добавьте ссылку.',
                        'type' => 'warning',
                        'read' => false,
                    ]);
                }
            }
        }

        $this->info('Проверено ВКС без ссылки на '.$targetDate.': '.$meetings->count());
        return self::SUCCESS;
    }
}
