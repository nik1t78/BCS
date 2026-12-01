<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;

/** Официальный REST API Яндекс Телемоста. OAuth-токен остаётся на сервере. */
class YandexTelemostClient
{
    /** @return array{ok:bool,link?:string,external_id?:string,error?:string} */
    public function create(string $title): array
    {
        if (!config('services.yandex_telemost.enabled', false)) {
            return ['ok' => false, 'error' => 'Яндекс Телемост отключён на сервере'];
        }
        $token = trim((string) config('services.yandex_telemost.token', ''));
        if ($token === '') {
            return ['ok' => false, 'error' => 'OAuth-токен Яндекс Телемоста не настроен'];
        }
        $apiUrl = rtrim((string) config('services.yandex_telemost.api_url', 'https://cloud-api.yandex.net/v1/telemost-api'), '/');
        if (!str_starts_with($apiUrl, 'https://cloud-api.yandex.net/')) {
            return ['ok' => false, 'error' => 'Некорректный адрес API Яндекс Телемоста'];
        }
        $waitingRoom = strtoupper((string) config('services.yandex_telemost.waiting_room_level', 'PUBLIC'));
        if (!in_array($waitingRoom, ['PUBLIC', 'ORGANIZATION', 'ADMINS'], true)) $waitingRoom = 'PUBLIC';

        try {
            $response = Http::acceptJson()->asJson()->timeout(20)
                ->withHeaders(['Authorization' => 'OAuth ' . $token])
                ->post($apiUrl . '/conferences', ['waiting_room_level' => $waitingRoom]);
        } catch (\Throwable $e) {
            report($e);
            return ['ok' => false, 'error' => 'Не удалось связаться с API Яндекс Телемоста'];
        }
        if (!$response->successful()) {
            $status = $response->status();
            return ['ok' => false, 'error' => match ($status) {
                401 => 'Яндекс отклонил OAuth-токен. Проверьте токен и права приложения.',
                403 => 'Яндекс запретил создание встречи. Проверьте OAuth scope, разрешения приложения и доступ аккаунта к выбранному режиму встречи.',
                429 => 'Яндекс Телемост временно ограничил частоту запросов. Повторите позже.',
                default => 'Яндекс Телемост вернул ошибку HTTP ' . $status,
            }];
        }
        $data = $response->json() ?? [];
        $link = $data['join_url'] ?? null;
        $id = $data['id'] ?? null;
        $parts = is_string($link) ? parse_url($link) : false;
        if (!is_string($link) || !is_array($parts)
            || strtolower((string) ($parts['scheme'] ?? '')) !== 'https'
            || strtolower((string) ($parts['host'] ?? '')) !== 'telemost.yandex.ru'
            || !is_string($id) || trim($id) === '') {
            return ['ok' => false, 'error' => 'API Яндекс Телемоста вернул некорректную ссылку или идентификатор встречи'];
        }
        return ['ok' => true, 'link' => $link, 'external_id' => $id];
    }
}
