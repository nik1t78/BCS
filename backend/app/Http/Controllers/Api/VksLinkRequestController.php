<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Meeting;
use App\Models\VksLinkRequest;
use App\Models\Notification;
use App\Support\MeetingCache;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class VksLinkRequestController extends Controller
{
    public function index(Request $request)
    {
        $query = VksLinkRequest::with([
            'meeting:id,title,date,start_time,end_time,room,link,organizer_id',
            'requester:id,name,login',
            'assignee:id,name',
        ])->latest();

        if (!$request->user()->isAdminOrModerator()) {
            $query->where('requester_id', $request->user()->id);
        }

        return response()->json(['data' => $query->limit(200)->get()]);
    }

    public function store(Request $request, Meeting $meeting)
    {
        $user = $request->user();
        abort_unless(
            (int) $meeting->organizer_id === (int) $user->id ||
            $meeting->isParticipant($user->id) || $user->isAdminOrModerator(),
            403,
            'Подать заявку может организатор или участник ВКС'
        );
        abort_if(in_array($meeting->status, ['cancelled', 'completed'], true), 422, 'Для завершённой или отменённой ВКС заявка не нужна');
        abort_if(filled($meeting->link), 409, 'У этой ВКС уже есть ссылка');

        $existing = VksLinkRequest::where('meeting_id', $meeting->id)
            ->whereIn('status', ['pending', 'in_progress'])->first();
        if ($existing) {
            return response()->json(['message' => 'Заявка уже существует', 'data' => $existing], 200);
        }

        $item = VksLinkRequest::create([
            'meeting_id' => $meeting->id,
            'requester_id' => $user->id,
            'status' => 'pending',
            'request_comment' => $request->validate(['comment' => 'nullable|string|max:2000'])['comment'] ?? null,
        ]);

        foreach (\App\Models\User::query()->whereIn('role', ['admin', 'moderator'])->pluck('id') as $adminId) {
            Notification::create([
                'user_id' => $adminId,
                'meeting_id' => $meeting->id,
                'title' => 'Новая заявка на ссылку ВКС',
                'message' => 'Пользователь '.$user->name.' просит создать ссылку для «'.$meeting->title.'».',
                'type' => 'info',
                'read' => false,
            ]);
        }

        return response()->json(['data' => $item->load('meeting', 'requester'), 'message' => 'Заявка отправлена администратору'], 201);
    }

    public function update(Request $request, VksLinkRequest $ticket)
    {
        abort_unless($request->user()->isAdminOrModerator(), 403);
        $data = $request->validate([
            'status' => ['sometimes', Rule::in(['pending', 'in_progress', 'completed', 'rejected'])],
            'admin_comment' => 'nullable|string|max:2000',
            'link' => 'nullable|url|max:500',
        ]);

        return DB::transaction(function () use ($ticket, $data, $request) {
            $locked = VksLinkRequest::query()->lockForUpdate()->findOrFail($ticket->id);
            $meeting = Meeting::query()->lockForUpdate()->findOrFail($locked->meeting_id);
            if (array_key_exists('link', $data) && filled($data['link'])) {
                $host = strtolower((string) parse_url($data['link'], PHP_URL_HOST));
                $allowedHost = in_array($host, ['telemost.yandex.ru', 'telemost.yandex.com', 'meet.google.com', 'vk.com', 'zoom.us', 'vkvideo.ru', 'salutejazz.ru', 'sberjazz.com', 'jazz.sber.ru'], true)
                    || str_ends_with($host, '.zoom.us')
                    || str_ends_with($host, '.vk.com')
                    || str_ends_with($host, '.vkvideo.ru')
                    || str_ends_with($host, '.salutejazz.ru')
                    || str_ends_with($host, '.sberjazz.com')
                    || str_ends_with($host, '.jazz.sber.ru');
                abort_unless($allowedHost, 422, 'Укажите ссылку поддерживаемой платформы');
                $meeting->forceFill(['link' => $data['link'], 'vks_link_status' => 'created', 'link_provider' => 'manual'])->save();
                $locked->link = $data['link'];
                $locked->status = 'completed';
                MeetingCache::bump(MeetingCache::roomIdsFromNames([$meeting->room]));
            }
            if (array_key_exists('status', $data)) $locked->status = $data['status'];
            if (array_key_exists('admin_comment', $data)) $locked->admin_comment = $data['admin_comment'];
            $locked->assigned_to = $request->user()->id;
            $locked->save();

            Notification::create([
                'user_id' => $locked->requester_id,
                'meeting_id' => $meeting->id,
                'title' => $locked->status === 'completed' ? 'Ссылка ВКС готова' : 'Изменён статус заявки на ссылку',
                'message' => $locked->status === 'completed' ? 'Администратор добавил ссылку для «'.$meeting->title.'».' : 'Статус заявки: '.$locked->status.'. '.($locked->admin_comment ?? ''),
                'type' => 'info',
                'read' => false,
            ]);

            return response()->json(['data' => $locked->fresh()->load('meeting', 'requester', 'assignee')]);
        });
    }
}
