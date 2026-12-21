<?php

namespace App\\Console\\Commands;

use App\\Models\\Meeting;
use App\\Models\\Notification;
use App\\Services\\RecurrenceService;
use Illuminate\\Console\\Command;
use Carbon\\Carbon;

class SendMeetingReminders extends Command
{
    protected $signature = 'meetings:send-reminders';
    protected $description = 'Отправка напоминаний о предстоящих конференциях';

    public function handle(): int
    {
        $this->info('Проверка напоминаний о конференциях...');

        $now = Carbon::now();
        $today = $now->toDateString();
        $currentTime = $now->format('H:i');
        $todayImmutable = \\Carbon\\CarbonImmutable::parse($today);

        // Общие интервалы (по умолчанию 24 часа и 2 часа) плюс индивидуальный
        // reminder_minutes каждой встречи. Положительные значения, без дублей.
        $configuredOffsets = collect(explode(',', (string) config('vks.meeting_reminder_minutes', '1440,120')))
            ->map(fn ($offset) => (int) trim($offset))
            ->filter(fn ($offset) => $offset > 0)
            ->all();

        $maxMeetingOffset = (int) Meeting::max('reminder_minutes');
        $maxOffset = min(43200, max(array_merge($configuredOffsets, [$maxMeetingOffset, 15])));
        $rangeEnd = $todayImmutable->addDays((int) ceil($maxOffset / 1440));

        // Для напоминания за сутки нужно загружать встречи не только на сегодня,
        // но и на будущие даты. Повторяющиеся серии проверяются по occurrence.
        $meetings = Meeting::query()
            ->where(function ($query) use ($today, $rangeEnd, $todayImmutable) {
                $query->whereBetween('date', [$today, $rangeEnd->toDateString()])
                    ->orWhere(function ($series) use ($rangeEnd, $todayImmutable) {
                        $series->where('recurring', '!=', 'none')
                            ->whereNotNull('recurring')
                            ->whereDate('date', '<=', $rangeEnd->toDateString())
                            ->whereDate('date', '>=', $todayImmutable->subDays(RecurrenceService::HORIZON_DAYS)->toDateString());
                    });
            })
            ->whereIn('status', ['scheduled', 'in-progress'])
            ->get();

        $count = 0;

        foreach ($meetings as $meeting) {
            $isRecurring = $meeting->recurring && $meeting->recurring !== 'none';
            $occurrenceDates = $isRecurring
                ? RecurrenceService::occurrencesInRange($meeting, $todayImmutable, $rangeEnd)
                : (($meeting->date->toDateString() >= $today && $meeting->date->toDateString() <= $rangeEnd->toDateString())
                    ? [$meeting->date->toDateString()]
                    : []);

            foreach ($occurrenceDates as $occurrenceDate) {
                $startAt = Carbon::parse($occurrenceDate . ' ' . $meeting->start_time);

                if ($occurrenceDate === $today
                    && \\App\\Support\\MeetingReminderPolicy::isStartingAt((string) $meeting->start_time, $currentTime)) {
                    $count += $this->sendStartingNotification($meeting);
                }

                $offsets = array_values(array_unique(array_merge(
                    $configuredOffsets,
                    [(int) ($meeting->reminder_minutes ?? 15)]
                )));

                foreach ($offsets as $offset) {
                    if ($offset <= 0) {
                        continue;
                    }

                    if ($startAt->copy()->subMinutes($offset)->format('Y-m-d H:i') === $now->format('Y-m-d H:i')) {
                        $count += $this->sendReminderNotification($meeting, $offset);
                    }
                }
            }
        }

        $this->info("Отправлено {$count} уведомлений.");
        return self::SUCCESS;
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
