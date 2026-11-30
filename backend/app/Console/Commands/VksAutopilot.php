<?php

namespace App\Console\Commands;

use App\Jobs\CreateVksLinkJob;
use App\Models\BotLog;
use App\Models\Meeting;
use App\Services\VkSBotClient;
use Illuminate\Console\Command;

/**
 * Пункты 1–2 плана: «автопилот» ВКС-ссылок. Запускается планировщиком
 * каждую минуту (см. Kernel) и делает две вещи:
 *
 *  1) Живость: для встреч, стартующих в ближайшие VKSBOT_CHECK_MINUTES
 *     минут, проверяет GET-запросом, что комната по ссылке реально
 *     существует на salutejazz.ru. Мёртвая ссылка -> встреча помечается
 *     ссылкой-null и ставится в очередь на пересоздание (бот создаст
 *     новую комнату, воркер впишет актуальную ссылку).
 *
 *  2) Недостающие ссылки: у будущих встреч (в окне проверки или при
 *     включённом VKSBOT_AUTO) без живой ссылки — диспатч CreateVksLinkJob.
 *
 * Повторные проверки одной встречи дедуплицируются кэшем, чтобы не долбить
 * платформу каждые 60 секунд.
 *
 * .env:
 *   VKSBOT_AUTO=true            # создавать ссылки очередью автоматически
 *   VKSBOT_CHECK_MINUTES=60     # окно проверки живости (минут до начала)
 */
class VksAutopilot extends Command
{
    protected $signature = 'vks:autopilot';

    protected $description = 'Проверить живость ВКС-ссылок ближайших встреч и поставить проблемные в очередь на пересоздание';

    public function handle(): int
    {
        $botExpected = filter_var(config('services.vks_bot.expected', env('VKSBOT_EXPECTED', false)), FILTER_VALIDATE_BOOLEAN);

        if (!$botExpected) {
            // Без реального браузерного бота не ставим фиктивные задачи в очередь:
            // локальные случайные URL не являются комнатами SaluteJazz.
            $this->info('vks:autopilot — бот отключён, создание ссылок пропущено');
            return self::SUCCESS;
        }

        $window = max(5, (int) env('VKSBOT_CHECK_MINUTES', 60));
        $autoQueue = (bool) config('services.vks_bot.auto', false);
        $now = now();
        $horizon = $now->copy()->addMinutes($window);

        // Ссылки, которые уже проверяли в этом окне — не повторяем (кэш 10 мин).
        $checked = 0;
        $queued = 0;

        $meetings = Meeting::query()
            ->where('status', 'scheduled')
            ->where('vks_provider', 'salutejazz')
            ->whereDate('date', '=', $now->toDateString())
            ->whereNotNull('link')
            ->get()
            ->filter(function (Meeting $m) use ($now, $horizon) {
                $start = \Carbon\CarbonImmutable::parse($m->date->toDateString() . ' ' . substr((string) $m->start_time, 0, 5));
                return $start->greaterThan($now->copy()->subMinutes(5)) && $start->lessThan($horizon);
            });

        foreach ($meetings as $meeting) {
            $cacheKey = 'vks_alive_' . $meeting->id . '_' . md5((string) $meeting->link);
            if (cache()->has($cacheKey)) {
                continue;
            }
            cache()->put($cacheKey, 1, now()->addMinutes(10));
            $checked++;

            $t0 = microtime(true);
            $alive = VkSBotClient::isLinkAlive((string) $meeting->link);
            BotLog::create([
                'meeting_id' => $meeting->id,
                'action' => 'check',
                'trigger' => 'cron',
                'success' => $alive,
                'link' => $meeting->link,
                'error' => $alive ? null : 'ссылка не отвечает/комнаты нет',
                'duration_ms' => (int) round((microtime(true) - $t0) * 1000),
            ]);

            if (!$alive) {
                // Комната мертва/не создана: снимаем ссылку и ставим задачу
                // боту на создание новой (воркер впишет актуальную).
                $meeting->update(['link' => null, 'vks_link_status' => 'pending']);
                \App\Support\MeetingCache::bump(\App\Support\MeetingCache::roomIdsFromNames([$meeting->room]));

                // Сразу резервируем dispatch, иначе эта же запись попадёт
                // ниже в no-link выборку и будет поставлена в очередь повторно.
                $queueLockKey = 'vks_queued_' . $meeting->id;
                try {
                    if (!cache()->has($queueLockKey)) {
                        cache()->put($queueLockKey, 1, now()->addMinutes(15));
                        try {
                            CreateVksLinkJob::dispatch($meeting->id)->onQueue('vks');
                            $queued++;
                        } catch (\Throwable $dispatchError) {
                            cache()->forget($queueLockKey);
                            throw $dispatchError;
                        }
                    }
                } catch (\Throwable $e) {
                    report($e);
                    $this->warn("Не удалось поставить встречу {$meeting->id} в очередь: {$e->getMessage()}");
                }
            }
        }

        // Встречи вовсе без ссылки в ближайшем окне (или все будущие при
        // VKSBOT_AUTO) — тоже отдаём боту.
        $noLinkQuery = Meeting::query()
            ->where('status', 'scheduled')
            ->where('vks_provider', 'salutejazz')
            ->where(function ($q) {
                $q->whereNull('link')->orWhere('link', '');
            });

        if ($autoQueue) {
            // Автосоздание распространяется только на будущие встречи.
            // Без этого условия в очередь попадали старые записи со статусом
            // scheduled и прошедшей датой, создавая лишние комнаты и нагрузку.
            $noLinkQuery->where(function ($q) use ($now) {
                $q->whereDate('date', '>', $now->toDateString())
                    ->orWhere(function ($today) use ($now) {
                        $today->whereDate('date', '=', $now->toDateString())
                            ->whereTime('start_time', '>=', $now->format('H:i:s'));
                    });
            });
        }

        if (!$autoQueue) {
            $noLinkQuery
                ->whereDate('date', '=', $now->toDateString())
                ->whereTime('start_time', '>=', $now->format('H:i:s'))
                ->whereTime('start_time', '<=', $horizon->format('H:i:s'));
        }

        // Ограничиваем объём одной итерации: при массовом импорте встреч
        // автопилот не должен одномоментно заполнить очередь тысячами задач.
        $batchSize = max(1, min(200, (int) env('VKSBOT_AUTOPILOT_BATCH', 50)));

        $noLinkQueued = 0;
        foreach ($noLinkQuery
            ->orderBy('date')
            ->orderBy('start_time')
            ->cursor()
            ->unique() as $meeting) {
            // Дополнительная проверка на уровне приложения защищает от
            // повторного включения прошедших записей в автосоздание ссылок.
            if ($autoQueue && !\App\Support\VksAutopilotPolicy::isFutureOrCurrent(
                $meeting->date->toDateString(),
                (string) $meeting->start_time,
                $now->toDateString(),
                $now->format('H:i')
            )) {
                continue;
            }

            // Не ставить в очередь повторно задачу, которая ещё не выполнена.
            $lockKey = 'vks_queued_' . $meeting->id;
            if ($noLinkQueued >= $batchSize) {
                break;
            }

            try {
                if (cache()->has($lockKey)) {
                    continue;
                }
                // Сначала ставим dedupe-lock, чтобы два параллельных цикла
                // не отправили одну встречу одновременно.
                cache()->put($lockKey, 1, now()->addMinutes(15));
            } catch (\Throwable $e) {
                report($e);
                $this->warn("Не удалось установить блокировку встречи {$meeting->id}: {$e->getMessage()}");
                continue;
            }

            try {
                CreateVksLinkJob::dispatch($meeting->id)->onQueue('vks');
                $noLinkQueued++;
                $queued++;
            } catch (\Throwable $e) {
                // Если dispatch не удался, снимаем lock — следующий цикл
                // сможет повторить постановку задачи.
                try {
                    cache()->forget($lockKey);
                } catch (\Throwable $cacheError) {
                    report($cacheError);
                }
                report($e);
                $this->warn("Не удалось поставить встречу {$meeting->id} в очередь: {$e->getMessage()}");
            }
        }

        $this->info("vks:autopilot — проверено {$checked}, поставлено в очередь {$queued}");
        return self::SUCCESS;
    }

}
