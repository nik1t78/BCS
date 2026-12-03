<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Meeting;
use App\Support\MeetingHeatmapPolicy;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AnalyticsController extends Controller
{
    /**
     * Тепловая карта загрузки: количество встреч по (день недели x час)
     * за последние N недель. Использует date('w') отфильтрованные PHP-вычисления
     * на уровне приложения — подходит для умеренных объёмов данных.
     */
    public function heatmap(Request $request)
    {
        $weeks = min(max((int) $request->query('weeks', 8), 1), 26);
        $since = now()->subWeeks($weeks)->startOfDay();

        $meetings = Meeting::query()
            ->where('date', '>=', $since->toDateString())
            ->where('date', '<=', now()->toDateString())
            ->where('status', '!=', 'cancelled')
            ->get(['date', 'start_time', 'end_time'])
            ->map(fn (Meeting $meeting) => [
                'date' => $meeting->getRawOriginal('date'),
                'start_time' => $meeting->start_time,
                'end_time' => $meeting->end_time,
            ])
            ->all();

        $heatmap = MeetingHeatmapPolicy::build($meetings);

        return response()->json([
            'weeks' => $weeks,
            'hours' => range(8, 20),
            // дни в порядке Пн..Вс
            'days' => [1, 2, 3, 4, 5, 6, 0],
            'matrix' => $heatmap['matrix'],
            // Сохраняем старое поле для совместимости с существующим экраном.
            'total_meetings' => $heatmap['occupied_hour_slots'],
            'meetings_count' => $heatmap['meetings_count'],
        ]);
    }

    /**
     * GET /api/admin/load — сводный дашборд нагрузки системы.
     * Встречи по дням, активные пользователи за 7 дней, топ загруженных
     * комнат и почасовая загрузка за последние N недель (по умолчанию 4).
     * Лёгкие SQL-агрегации вместо полной выборки — не грузит память.
     */
    public function load(Request $request)
    {
        $weeks = min(max((int) $request->query('weeks', 4), 1), 26);
        $since = now()->subWeeks($weeks)->toDateString();

        // Встречи по дням (заполненность календаря)
        $byDay = Meeting::query()
            ->selectRaw('date, COUNT(*) as cnt')
            ->where('date', '>=', $since)
            ->where('date', '<=', now()->addWeeks(4)->toDateString())
            ->where('status', '!=', 'cancelled')
            ->groupBy('date')
            ->orderBy('date')
            ->pluck('cnt', 'date');

        // Почасовая загрузка за период
        $byHour = Meeting::query()
            ->selectRaw('SUBSTRING(start_time,1,2) as hr, COUNT(*) as cnt')
            ->where('date', '>=', $since)
            ->where('status', '!=', 'cancelled')
            ->where('date', '<=', now()->toDateString())
            ->groupBy('hr')
            ->pluck('cnt', 'hr');

        // Топ комнат по числу встреч
        $topRooms = Meeting::query()
            ->selectRaw('room, COUNT(*) as cnt')
            ->where('date', '>=', $since)
            ->whereNotNull('room')
            ->where('room', '!=', '')
            ->where('status', '!=', 'cancelled')
            ->where('date', '<=', now()->toDateString())
            ->groupBy('room')
            ->orderByDesc('cnt')
            ->limit(5)
            ->pluck('cnt', 'room');

        // Активность пользователей: сколько входов в аудит-логе за 7 дней
        $logins7d = DB::table('audit_logs')
            ->where('action', 'login')
            ->where('created_at', '>=', now()->subDays(7))
            ->distinct('user_id')
            ->count('user_id');

        $cancelled = Meeting::where('date', '>=', $since)
            ->where('date', '<=', now()->toDateString())
            ->where('status', 'cancelled')->count();
        $noShows = DB::table('meeting_attendance')
            ->join('meetings', 'meetings.id', '=', 'meeting_attendance.meeting_id')
            ->where('meetings.date', '>=', $since)
            ->where('meetings.date', '<=', now()->toDateString())
            ->where('meeting_attendance.status', 'no_show')->count();
        $equipmentByStatus = DB::table('room_equipment')
            ->selectRaw('status, COUNT(*) as cnt')
            ->groupBy('status')
            ->pluck('cnt', 'status');
        // Фактический runtime устройств не измеряется: число ВКС в зале —
        // прозрачный показатель нагрузки установленного там оборудования.
        $equipmentRoomUsage = DB::table('room_equipment')
            ->join('rooms', 'rooms.id', '=', 'room_equipment.room_id')
            ->leftJoin('meetings', function ($join) use ($since) {
                $join->on('meetings.room', '=', 'rooms.name')
                    ->where('meetings.date', '>=', $since)
                    ->where('meetings.date', '<=', now()->toDateString())
                    ->whereNotIn('meetings.status', ['cancelled']);
            })
            ->selectRaw('rooms.id as room_id, rooms.name as room, COUNT(DISTINCT room_equipment.id) as equipment_count, COUNT(DISTINCT meetings.id) as meetings_count')
            ->groupBy('rooms.id', 'rooms.name')
            ->orderByDesc('meetings_count')
            ->get();

        return response()->json([
            'weeks' => $weeks,
            'since' => $since,
            'meetings_by_day' => $byDay,
            'meetings_by_hour' => $byHour,
            'top_rooms' => $topRooms,
            'active_users_7d' => $logins7d,
            'equipment_by_status' => $equipmentByStatus,
            'equipment_room_usage' => $equipmentRoomUsage,
            'totals' => [
                'upcoming' => Meeting::where('date', '>=', now()->toDateString())
                    ->where('status', 'scheduled')->count(),
                'past_period' => Meeting::where('date', '>=', $since)
                    ->where('date', '<', now()->toDateString())->where('status', 'completed')->count(),
                'cancelled' => $cancelled,
                'no_show' => $noShows,
                'users_total' => \\App\\Models\\User::where('is_active', true)->count(),
            ],
        ]);
    }
}
