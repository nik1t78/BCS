<?php
namespace App\Console\Commands;
use App\Jobs\CreateVksLinkJob;
use App\Models\Meeting;
use App\Services\YandexTelemostService;
use Illuminate\Console\Command;

class VksAutopilot extends Command
{
    protected $signature = 'vks:autopilot';
    protected $description = 'Поставить будущие ВКС без ссылки в очередь создания через Яндекс Телемост';

    public function handle(YandexTelemostService $telemost): int
    {
        if (!$telemost->enabled()) {
            $this->warn('Яндекс Телемост не настроен; автоматическое создание ссылок приостановлено.');
            return self::SUCCESS;
        }
        $today = now()->toDateString();
        $until = now()->addDays(30)->toDateString();
        $queued = 0;
        Meeting::query()->where('status', 'scheduled')->whereBetween('date', [$today, $until])
            ->where(function ($q) { $q->whereNull('link')->orWhere('link', ''); })
            ->orderBy('date')->orderBy('start_time')->chunkById(100, function ($meetings) use (&$queued) {
                foreach ($meetings as $meeting) {
                    $key = 'telemost_link_queued_'.$meeting->id;
                    if (cache()->add($key, true, now()->addMinutes(15))) {
                        $meeting->update(['vks_link_status' => 'pending']);
                        CreateVksLinkJob::dispatch($meeting->id)->onQueue('vks');
                        $queued++;
                    }
                }
            });
        $this->info("Яндекс Телемост: поставлено в очередь {$queued} ссылок.");
        return self::SUCCESS;
    }
}
