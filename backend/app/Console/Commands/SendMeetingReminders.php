<?php

namespace App\Console\Commands;

use App\Models\Meeting;
use App\Models\Notification;
use App\Models\User;
use App\Services\RecurrenceService;
use Illuminate\Console\Command;
use Carbon\Carbon;

class SendMeetingReminders extends Command
{
    protected $signature = 'meetings:send-reminders';
    protected $description = 'Отправка напоминаний о предстоящих конференциях';

    public function handle()
    {
        $this->info('Проверка напоминаний о конференциях...');

        $now = Carbon::now();
        $today = $now->toDateString();
        // Формат H:i — start_time хранится как TIME и Laravel возвращает строку 'H:i:s',
        // поэтому сравнение выполняется через Carbon (см. Meeting::isStartingAt / needsReminderAt)
        $currentTime = $now->format('H:i');
        $todayImmutable = \Carbon\CarbonImmutable::parse($today);

        // RRULE на бэкенде: кроме встреч на сегодня подбираем повторяющиеся серии,
        // у которых occurrence приходится на сегодня (иначе напоминания по сериям
        // приходили бы только в день создания).
        $meetings = Meeting::where(function ($q) use ($today, $todayImmutable) {
                $q->where('date', $today)
                  ->orWhere(function ($r) use ($today, $todayImmutable) {
                      $r->where('recurring', '!=', 'none')
                        ->whereNotNull('recurring')
                        ->whereDate('date', '<=', $today)
                        ->whereDate('date', '>=', $todayImmutable->subDays(RecurrenceService::HORIZON_DAYS)->toDateString());
                  });
            })
            ->whereIn('status', ['scheduled', 'in-progress'])
            ->get()
            ->filter(fn (Meeting $m) => $m->date->toDateString() === $today
                || RecurrenceService::occursOn($m, $todayImmutable));

        $count = 0;

        foreach ($meetings as $meeting) {
            // Проверка: конференция начинается сейчас
            if (\App\Support\MeetingReminderPolicy::isStartingAt((string) $meeting->start_time, $currentTime)) {
                $count += $this->sendStartingNotification($meeting);
            }

            // Напоминания за заданные интервалы (по умолчанию 24 часа и 2 часа).
            // Сохраняем также индивидуальный интервал встречи из reminder_minutes.
            $configuredOffsets = collect(explode(',', (string) config('vks.meeting_reminder_minutes', '1440,120')))
                ->map(fn ($offset) => (int) trim($offset))
                ->filter(fn ($offset) => $offset > 0)
                ->all();
            $offsets = array_values(array_unique(array_merge(
                $configuredOffsets,
                [(int) ($meeting->reminder_minutes ?? 15)]
            )));

            foreach ($offsets as $offset) {
                $reminderTime = Carbon::parse($today . ' ' . $meeting->start_time)->subMinutes($offset);
                if ($reminderTime->format('H:i') === $currentTime) {
                    $count += $this->sendReminderNotification($meeting, $offset);
                }
            }
        }

        $this->info("Отправлено {$count} уведомлений.");
    }

    private function sendStartingNotification(Meeting $meeting): int
    {
        $participantIds = $meeting->participants ?? [];
        $participantIds[] = $meeting->organizer_id;
        $count = 0;

        foreach (array_unique($participantIds) as $userId) {
            $exists = Notification::where('user_id', $userId)
                ->where('meeting_id', $meeting->id)
                ->where('type', 'starting')
                ->whereDate('created_at', today())
                ->exists();

            if (!$exists) {
                Notification::create([
                    'user_id' => $userId,
                    'meeting_id' => $meeting->id,
                    'message' => "🔴 Конференция \"{$meeting->title}\" начинается сейчас!",
                    'type' => 'starting',
                    'read' => false,
                ]);
                $count++;
            }
        }

        return $count;
    }

    private function sendReminderNotification(Meeting $meeting, int $offset): int
    {
        $participantIds = $meeting->participants ?? [];
        $participantIds[] = $meeting->organizer_id;
        $count = 0;
        $interval = $offset >= 60 && $offset % 60 === 0
            ? intdiv($offset, 60) . ' ч'
            : $offset . ' мин.';
        $message = "⏰ Напоминание: через {$interval} — \"{$meeting->title}\"";

        foreach (array_unique($participantIds) as $userId) {
            $exists = Notification::where('user_id', $userId)
                ->where('meeting_id', $meeting->id)
                ->where('type', 'reminder')
                ->where('message', $message)
                ->whereDate('created_at', today())
                ->exists();

            if (!$exists) {
                Notification::create([
                    'user_id' => $userId,
                    'meeting_id' => $meeting->id,
                    'message' => $message,
                    'type' => 'reminder',
                    'read' => false,
                ]);
                $count++;
            }
        }

        return $count;
    }
}
