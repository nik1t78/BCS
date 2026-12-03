<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Meeting;
use App\Models\Notification;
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
            'link' => ['required', 'url', 'max:500', 'regex:/^https:\/\/.+/i'],
            'link_provider' => ['nullable', 'in:sberjazz,vk,zoom,other,manual'],
        ]);

        $meeting->forceFill([
            'link' => $data['link'],
            'vks_link_status' => 'created',
            'link_provider' => $data['link_provider'] ?? 'manual',
        ])->save();
        MeetingCache::bump(MeetingCache::roomIdsFromNames([$meeting->room]));

        // Сообщаем организатору, что ссылка добавлена участником или администратором.
        if ((int) $meeting->organizer_id !== (int) $user->id) {
            Notification::create([
                'user_id' => $meeting->organizer_id,
                'meeting_id' => $meeting->id,
                'title' => 'Ссылка ВКС добавлена',
                'message' => 'Для встречи «'.$meeting->title.'» добавлена ссылка на видеовстречу.',
                'type' => 'info',
                'read' => false,
            ]);
        }

        return response()->json(['message' => 'Ссылка сохранена', 'link' => $meeting->link]);
    }
}
