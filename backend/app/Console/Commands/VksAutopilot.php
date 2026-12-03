<?php

namespace App\Console\Commands;

use App\Jobs\CreateVksLinkJob;
use App\Models\Meeting;
use Illuminate\Console\Command;

/**
 * Автопостановка отсутствующих ссылок Яндекс Телемоста в очередь.
 * Существующие ссылки не переписываются и не удаляются.
 */
class VksAutopilot extends Command
{
    protected $signature = 'vks:autopilot';

    protected $description = 'Создать ссылки Яндекс Телемоста за два календарных дня до встречи';

    public function handle(): int
    {
        if (!config('services.yandex_telemost.enabled', false)
            || !filled(config('services.yandex_telemost.token', ''))) {
            $this->warn('Яндекс Телемост не настроен: автоматическое создание ссылок пропущено.');
            return self::SUCCESS;
        }

        $now = now();
        // Ссылку создаём за 2 календарных дня до ВКС, а не сразу после бронирования.
        // Если планировщик пропустил запуск, встречи сегодняшнего/вчерашнего дня
        // не обрабатываются этим правилом: администратор видит их в списке без ссылки
        // и может вставить официальную ссылку вручную.
        $linkDueDate = $now->copy()->addDays(2)->toDateString();
        $batch = max(1, min(200, (int) env('YANDEX_TELEMOST_AUTOPILOT_BATCH', 50)));
        $queued = 0;

        Meeting::query()
            ->where('status', 'scheduled')
            ->whereDate('date', $linkDueDate)
            ->where(function ($query) {
                $query->whereNull('link')->orWhere('link', '');
            })
            ->orderBy('date')
            ->orderBy('start_time')
            ->limit($batch)
            ->get()
            ->each(function (Meeting $meeting) use (&$queued) {
                $lockKey = 'yandex_telemost_queued_' . $meeting->id;
                if (cache()->has($lockKey)) {
                    return;
                }
                cache()->put($lockKey, true, now()->addMinutes(15));
                try {
                    $meeting->update([
                        'vks_provider' => 'yandex_telemost',
                        'vks_link_status' => 'pending',
                    ]);
                    CreateVksLinkJob::dispatch($meeting->id)->onQueue('vks');
                    $queued++;
                } catch (\Throwable $e) {
                    cache()->forget($lockKey);
                    report($e);
                }
            });

        $this->info("Яндекс Телемост: поставлено в очередь {$queued} встреч.");
        return self::SUCCESS;
    }
}
