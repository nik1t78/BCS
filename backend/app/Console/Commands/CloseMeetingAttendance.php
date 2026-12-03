<?php

namespace App\Console\Commands;

use App\Models\Meeting;
use App\Models\MeetingAttendance;
use Illuminate\Console\Command;

class CloseMeetingAttendance extends Command
{
    protected $signature = 'meetings:close-attendance';
    protected $description = 'Зафиксировать неявку подтвердивших участие после завершения ВКС';

    public function handle(): int
    {
        $meetings = Meeting::query()
            ->where('status', 'completed')
            // Не пересчитываем исторические ВКС до включения контроля явки.
            ->whereDate('date', '>=', '2026-12-03')
            ->whereNull('attendance_closed_at')
            ->whereRaw("TIMESTAMP(date, end_time) <= ?", [now()->subMinutes(30)->format('Y-m-d H:i:s')])
            ->with('rsvps')
            ->limit(300)->get();

        $count = 0;
        foreach ($meetings as $meeting) {
            foreach ($meeting->rsvps->where('response', 'yes') as $rsvp) {
                MeetingAttendance::firstOrCreate(
                    ['meeting_id' => $meeting->id, 'user_id' => $rsvp->user_id],
                    ['status' => 'no_show', 'marked_at' => now(), 'note' => 'Автоматически: участник подтвердил присутствие, но отметка о явке не внесена']
                );
                $count++;
            }
            $meeting->forceFill(['attendance_closed_at' => now()])->save();
        }
        $this->info("Закрыто встреч: {$meetings->count()}, проверено подтверждений: {$count}.");
        return self::SUCCESS;
    }
}
