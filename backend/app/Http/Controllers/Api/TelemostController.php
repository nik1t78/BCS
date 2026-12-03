<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Meeting;
use App\Models\Notification;
use App\Services\YandexTelemostService;
use App\Support\MeetingCache;
use Illuminate\Http\Request;

class TelemostController extends Controller
{
    public function missing(Request $request)
    {
        $from = $request->date('from')?->toDateString() ?? now()->toDateString();
        $to = $request->date('to')?->toDateString() ?? now()->addDays(30)->toDateString();

        return Meeting::query()->with('organizer:id,name,login')
            ->whereIn('status', ['scheduled', 'in-progress'])
            ->whereBetween('date', [$from, $to])
            ->where(function ($q) {
                $q->whereNull('link')->orWhere('link', '');
            })
            ->orderBy('date')->orderBy('start_time')
            ->paginate(min(max($request->integer('per_page', 100), 1), 200));
    }

    public function create(Request $request, Meeting $meeting, YandexTelemostService $telemost)
    {
        if (in_array($meeting->status, ['cancelled', 'completed'], true)) {
            return response()->json(['message' => 'Для отменённой или завершённой ВКС ссылка не создаётся'], 422);
        }
        if (filled($meeting->link)) {
            return response()->json(['message' => 'Ссылка уже добавлена', 'link' => $meeting->link], 409);
        }

        $result = $telemost->create($meeting->title);
        if (empty($result['ok'])) {
            $meeting->update(['vks_link_status' => 'failed']);
            return response()->json(['message' => 'Телемост не создал ссылку', 'detail' => $result['error'] ?? null], 502);
        }

        $meeting->forceFill([
            'link' => $result['link'],
            'vks_link_status' => 'created',
            'link_provider' => 'yandex_telemost',
            'telemost_conference_id' => $result['conference_id'] ?? null,
        ])->save();

        MeetingCache::bump(MeetingCache::roomIdsFromNames([$meeting->room]));
        Notification::create([
            'user_id' => $meeting->organizer_id,
            'meeting_id' => $meeting->id,
            'title' => 'Ссылка ВКС готова',
            'message' => 'Для встречи «'.$meeting->title.'» создана ссылка Яндекс Телемоста: '.$result['link'],
            'type' => 'info',
            'read' => false,
        ]);

        return response()->json(['message' => 'Ссылка создана', 'link' => $result['link'], 'provider' => 'yandex_telemost']);
    }

    public function setLink(Request $request, Meeting $meeting)
    {
        $user = $request->user();
        if (!$user || (!$user->isAdmin() && !$user->isModerator() && (int) $meeting->organizer_id !== (int) $user->id && !$meeting->isParticipant($user->id))) {
            return response()->json(['message' => 'Добавить ссылку может организатор встречи, её участник или администратор'], 403);
        }

        if (in_array($meeting->status, ['cancelled', 'completed'], true)) {
            return response()->json(['message' => 'Нельзя добавлять ссылку к отменённой или завершённой встрече'], 422);
        }

        $data = $request->validate([
            'link' => ['required', 'url', 'max:500'],
        ]);
        $host = strtolower((string) parse_url($data['link'], PHP_URL_HOST));
        if (!in_array($host, ['telemost.yandex.ru', 'telemost.yandex.com'], true)) {
            return response()->json(['message' => 'Укажите ссылку Яндекс Телемоста'], 422);
        }

        $meeting->forceFill([
            'link' => $data['link'],
            'vks_link_status' => 'created',
            'link_provider' => 'manual',
        ])->save();
        MeetingCache::bump(MeetingCache::roomIdsFromNames([$meeting->room]));

        // Сообщаем организатору, что ссылка добавлена участником или администратором.
        if ((int) $meeting->organizer_id !== (int) $user->id) {
            Notification::create([
                'user_id' => $meeting->organizer_id,
                'meeting_id' => $meeting->id,
                'title' => 'Ссылка ВКС добавлена',
                'message' => 'Для встречи «'.$meeting->title.'» добавлена ссылка Яндекс Телемоста.',
                'type' => 'info',
                'read' => false,
            ]);
        }

        return response()->json(['message' => 'Ссылка сохранена', 'link' => $meeting->link]);
    }
}
