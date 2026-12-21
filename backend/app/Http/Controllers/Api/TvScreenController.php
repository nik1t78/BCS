<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Meeting;
use App\Models\Room;
use App\Support\TvScreenPolicy;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;

/**
 * Пункт 5 плана: данные для «экрана ожидания» в зале (/tv/{room}?token=...).
 * Страница открыта без логина (токен зала в URL), поэтому контроллер:
 *  - отдаёт ТОЛЬКО нейтральные поля встреч (без описаний, e-mail, приватных);
 *  - ограничивает выдачу 30 днями вперёд.
 * JS на телевизоре опрашивает этот эндпоинт каждые ~10 секунд.
 */
class TvScreenController extends Controller
{
    public function next(Request $request, Room $room)
    {
        $token = (string) $request->query('token', '');
        if ($token === '' || !$room->tv_token || !hash_equals((string) $room->tv_token, $token)) {
            return response()->json(['message' => 'Неверный токен экрана'], 403);
        }

        // Журнал посещаемости ТВ (пишется «скользко», не чаще раза в минуту
        // на экран; ошибки журнала не должны ронять экран).
        try {
            $this->touchViewLog($request, $room, $token);
        } catch (\Throwable $e) {
            report($e);
        }

        $now = now();

        // Встречи этого зала: сегодня + occurrence'ы повторяющихся серий
        // (та же логика занятости, что в RoomController::allAvailability).
        $today = $now->toDateString();
        $weekEnd = $now->copy()->addDays(7)->toDateString();
        $recurrenceStart = $now->copy()->subDays(\App\Services\RecurrenceService::HORIZON_DAYS)->toDateString();

        $meetings = Meeting::query()
            ->where('room', $room->name)
            ->whereIn('status', ['scheduled', 'in-progress'])
            ->where('is_private', false)
            ->where(function ($query) use ($today, $weekEnd, $recurrenceStart) {
                $query->whereBetween('date', [$today, $weekEnd])
                    ->orWhere(function ($recurring) use ($today, $recurrenceStart) {
                        $recurring->where('recurring', '!=', 'none')
                            ->whereDate('date', '>=', $recurrenceStart)
                            ->whereDate('date', '<', $today)
                            ->where(function ($until) use ($today) {
                                $until->whereNull('repeat_until')
                                    ->orWhereDate('repeat_until', '>=', $today);
                            });
                    });
            })
            ->get(['id', 'title', 'date', 'start_time', 'end_time', 'link', 'recurring', 'repeat_until', 'rrule', 'status'])
            ->map(function (Meeting $m) use ($now) {
                // Одна «битая» запись (например, пустое start_time или невалидный rrule)
                // не должна ронять весь экран ТВ с 500 — пропускаем её.
                try {
                    $occurrence = TvScreenPolicy::nextOccurrence(
                        $m,
                        CarbonImmutable::parse($now),
                        7
                    );
                    if ($occurrence === null) return null;
                    $start = $occurrence['start'];
                    $end = $occurrence['end'];
                    return [
                        'id' => $m->id,
                        'title' => $m->title,
                        'date' => $start->format('Y-m-d'),
                        'start' => $start->toIso8601String(),
                        'end' => $end->toIso8601String(),
                        'join_url' => '/api/m/' . $m->id, // «вечная» ссылка — всегда ведёт на актуальную комнату
                        'live' => $start->lessThanOrEqualTo($now) && $end->greaterThan($now),
                    ];
                } catch (\Throwable $e) {
                    report($e);
                    return null;
                }
            })
            ->filter()
            ->filter(fn ($row) => \Carbon\CarbonImmutable::parse($row['end'])->greaterThan($now))
            ->sortBy('start')
            ->take(10)
            ->values();

        $equipmentAlerts = \\App\\Models\\RoomEquipment::query()
            ->where('room_id', $room->id)
            ->whereIn('status', ['broken', 'repair'])
            ->orderBy('name')
            ->get(['name', 'status'])
            ->map(fn ($item) => [
                'name' => $item->name,
                'status' => $item->status,
                'label' => $item->status === 'broken' ? 'Неисправно' : 'На ремонте',
            ])
            ->values();

        return response()->json([
            'room' => ['id' => $room->id, 'name' => $room->name, 'capacity' => $room->capacity],
            'server_time' => $now->toIso8601String(),
            'next' => $meetings->first(),
            'upcoming' => $meetings,
            'equipment_alerts' => $equipmentAlerts,
        ]);
    }

    /** Полный список предстоящих ВКС конкретного зала для страницы ТВ «Все ВКС». */
    public function all(Request $request, Room $room)
    {
        $token = (string) $request->query('token', '');
        if ($token === '' || !$room->tv_token || !hash_equals((string) $room->tv_token, $token)) {
            return response()->json(['message' => 'Неверный токен экрана'], 403);
        }

        $now = now();
        $from = $now->toDateString();
        $to = $now->copy()->addDays(30)->toDateString();
        $recurrenceStart = $now->copy()->subDays(\App\Services\RecurrenceService::HORIZON_DAYS)->toDateString();
        $meetings = Meeting::query()
            ->where('room', $room->name)
            ->whereIn('status', ['scheduled', 'in-progress'])
            ->where('is_private', false)
            ->whereDate('date', '<=', $to)
            ->where(function ($q) use ($from, $recurrenceStart) {
                $q->whereDate('date', '>=', $from)
                  ->orWhere(function ($r) use ($from, $recurrenceStart) {
                      $r->where('recurring', '!=', 'none')
                        ->whereDate('date', '>=', $recurrenceStart)
                        ->where(function ($u) use ($from) {
                            $u->whereNull('repeat_until')->orWhereDate('repeat_until', '>=', $from);
                        });
                  });
            })
            ->get(['id', 'title', 'date', 'start_time', 'end_time', 'recurring', 'repeat_until', 'rrule', 'status']);

        $rows = [];
        foreach ($meetings as $meeting) {
            try {
                $baseDate = $meeting->date->toDateString();
                $startHm = substr((string) $meeting->start_time, 0, 5);
                $endHm = substr((string) $meeting->end_time, 0, 5);
                if ($startHm === '' || $endHm === '') continue;

                // Use the shared recurrence expander for the TV "all meetings" page.
                // This keeps daily/weekly/monthly/RRULE behavior aligned with booking
                // conflicts and avoids maintaining a second date-walking algorithm here.
                $last = $meeting->repeat_until ? $meeting->repeat_until->toDateString() : $to;
                $rangeStart = max($baseDate, $from);
                $rangeEnd = min($last, $to);
                if ($rangeStart > $rangeEnd) continue;

                $dates = \App\Services\RecurrenceService::occurrencesInRange(
                    $meeting,
                    CarbonImmutable::parse($rangeStart),
                    CarbonImmutable::parse($rangeEnd)
                );

                foreach ($dates as $day) {
                    $start = \Carbon\CarbonImmutable::parse($day . ' ' . $startHm);
                    $end = \Carbon\CarbonImmutable::parse($day . ' ' . $endHm);
                    if ($end->lessThan($start)) $end = $end->addDay();
                    if ($end->lessThanOrEqualTo($now)) continue;
                    $rows[] = [
                        'id' => $meeting->id,
                        'title' => $meeting->title,
                        'date' => $day,
                        'start' => $start->toIso8601String(),
                        'end' => $end->toIso8601String(),
                        'join_url' => '/api/m/' . $meeting->id,
                        'live' => $start->lessThanOrEqualTo($now) && $end->greaterThan($now),
                    ];
                }
            } catch (\Throwable $e) {
                report($e);
            }
        }

        usort($rows, fn ($a, $b) => strcmp($a['start'], $b['start']));
        return response()->json([
            'room' => ['id' => $room->id, 'name' => $room->name],
            'server_time' => $now->toIso8601String(),
            'meetings' => array_slice($rows, 0, 300),
        ]);
    }

    /**
     * Upsert записи журнала посещаемости. Скольжение по времени: если
     * последний апдейт был < минуты назад — только инкремент счётчика в
     * кэше (без UPDATE строки). Токен храним только как sha256-хэш.
     */
    private function touchViewLog(Request $request, Room $room, string $token): void
    {
        $screenId = mb_substr((string) $request->query('screen', ''), 0, 64) ?: null;
        $hash = hash('sha256', $token);

        // Дедупликация записи через кэш (key ≤ 60 с), чтобы поллинг раз в
        // 10 с не писал БД каждые 10 секунд.
        $gateKey = 'tvview_gate_' . $room->id . '_' . substr($hash, 0, 16) . '_' . ($screenId ?? 'x');
        if (cache()->get($gateKey)) {
            return;
        }
        cache()->put($gateKey, 1, now()->addSeconds(55));

        $match = [
            'room_id'    => $room->id,
            'token_hash' => $hash,
            'screen_id'  => $screenId,
        ];
        $now = now();
        $row = \App\Models\TvViewLog::firstOrNew($match);
        if (!$row->exists) {
            // Вставка новой строки защищена от гонки двух поллов: UNIQUE(room_id,
            // token_hash, screen_id) может дать Duplicate entry — тогда просто
            // переходим к UPDATE найденной записи. Без этой защиты экран ТВ
            // получал 500 на каждом поллинге (см. миграцию 2024_01_26).
            try {
                \App\Models\TvViewLog::create($match + [
                    'ip'            => $request->ip(),
                    'ua'            => mb_substr((string) $request->userAgent(), 0, 200),
                    'first_seen_at' => $now,
                    'last_seen_at'  => $now,
                    'polls'         => 1,
                ]);
                return;
            } catch (\Illuminate\Database\QueryException $e) {
                if ((int) ($e->errorInfo[1] ?? 0) !== 1062 /* ER_DUP_ENTRY */) {
                    throw $e;
                }
                $row = \App\Models\TvViewLog::where($match)->first();
                if (!$row) {
                    throw $e;
                }
            }
        }
        // Скользящее обновление существующей строки (single UPDATE — атомарно).
        \App\Models\TvViewLog::withoutTimestamps(function () use ($row, $request, $now) {
            $row->increment('polls', 1, [
                'ip'           => $request->ip(),
                'ua'           => mb_substr((string) $request->userAgent(), 0, 200),
                'last_seen_at' => $now,
            ]);
        });
    }
}
