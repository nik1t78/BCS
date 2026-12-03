<?php
namespace App\Jobs;
use App\Models\Meeting;
use App\Models\Notification;
use App\Models\User;
use App\Services\AdminAlert;
use App\Services\YandexTelemostService;
use App\Support\MeetingCache;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

class CreateVksLinkJob implements ShouldQueue, ShouldBeUnique
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;
    public int $tries = 3;
    public array $backoff = [30, 60];
    public int $timeout = 60;
    public int $uniqueFor = 900;

    public function __construct(public int $meetingId) {}
    public function uniqueId(): string { return 'create-telemost-link:' . $this->meetingId; }

    public function handle(YandexTelemostService $telemost): void
    {
        $meeting = Meeting::with('organizer')->find($this->meetingId);
        if ($meeting === null || in_array($meeting->status, ['cancelled', 'completed'], true)) return;
        if (filled($meeting->link)) {
            $meeting->update(['vks_link_status' => 'created']);
            return;
        }
        if (!$telemost->enabled()) throw new \RuntimeException('Интеграция Яндекс Телемоста не настроена: требуется OAuth-токен');

        $meeting->update(['vks_link_status' => 'creating']);
        $result = $telemost->create((string) $meeting->title);
        if (empty($result['ok']) || empty($result['link'])) {
            throw new \RuntimeException((string) ($result['error'] ?? 'Яндекс Телемост не создал ссылку'));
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
            'title' => 'Ссылка Яндекс Телемоста готова',
            'message' => 'Для встречи «'.$meeting->title.'» создана ссылка: '.$result['link'],
            'type' => 'info', 'read' => false,
        ]);
    }

    public function failed(\Throwable $exception): void
    {
        $meeting = Meeting::find($this->meetingId);
        if ($meeting === null || filled($meeting->link)) return;
        $meeting->update(['vks_link_status' => 'failed']);
        MeetingCache::bump(MeetingCache::roomIdsFromNames([$meeting->room]));
        Log::warning('Yandex Telemost link creation failed', ['meeting_id' => $meeting->id, 'error' => $exception->getMessage()]);
        $message = 'Не удалось автоматически создать ссылку Яндекс Телемоста для ВКС «'.$meeting->title.'» ('.
            $meeting->date?->format('d.m.Y').' '.substr((string) $meeting->start_time, 0, 5).
            '). Проверьте OAuth-настройки или добавьте ссылку вручную в календаре.';
        foreach (User::query()->where('role', 'admin')->where('is_active', true)->pluck('id') as $adminId) {
            Notification::create([
                'user_id' => $adminId, 'meeting_id' => $meeting->id,
                'title' => 'Не создана ссылка ВКС', 'message' => $message,
                'type' => 'warning', 'read' => false,
            ]);
        }
        try { AdminAlert::send('⚠️ '.$message); } catch (\Throwable $e) { report($e); }
    }
}
