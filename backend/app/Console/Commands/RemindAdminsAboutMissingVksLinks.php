<?php

namespace App\\Console\\Commands;

use App\\Models\\Meeting;
use App\\Models\\Notification;
use App\\Models\\User;
use Illuminate\\Console\\Command;

class RemindAdminsAboutMissingVksLinks extends Command
{
    protected $signature = 'vks:remind-missing-links';

    protected $description = 'Напоминает администраторам за два дня о ВКС без готовой ссылки';

    public function handle(): int
    {
        $targetDate = now()->addDays(2)->toDateString();

        $adminIds = User::query()
            ->active()
            ->where('role', 'admin')
            ->pluck('id');

        if ($adminIds->isEmpty()) {
            $this->info('Активные администраторы не найдены.');
            return self::SUCCESS;
        }

        $meetings = Meeting::query()
            ->whereDate('date', $targetDate)
            ->whereIn('status', ['scheduled', 'in-progress'])
            ->where(function ($query) {
                $query->whereNull('link')->orWhere('link', '');
            })
            ->get(['id', 'title', 'date', 'start_time', 'room']);

        $sent = 0;

        foreach ($meetings as $meeting) {
            foreach ($adminIds as $adminId) {
                $alreadySentToday = Notification::query()
                    ->where('user_id', $adminId)
                    ->where('meeting_id', $meeting->id)
                    ->where('type', 'vks-link-reminder-2d')
                    ->whereDate('created_at', today())
                    ->exists();

                if ($alreadySentToday) {
                    continue;
                }

                $date = $meeting->date?->format('d.m.Y') ?? $targetDate;
                $time = substr((string) $meeting->start_time, 0, 5);
                $room = $meeting->room ? ' · зал: '.$meeting->room : '';

                Notification::create([
                    'user_id' => $adminId,
                    'meeting_id' => $meeting->id,
                    'message' => "Через 2 дня ВКС «{$meeting->title}» ({$date}, {$time}) пройдёт без ссылки. Добавьте готовую ссылку в разделе «Ссылки ВКС».{$room}",
                    'type' => 'vks-link-reminder-2d',
                    'read' => false,
                ]);

                $sent++;
            }
        }

        $this->info("Отправлено напоминаний администраторам: {$sent}.");
        return self::SUCCESS;
    }
}
