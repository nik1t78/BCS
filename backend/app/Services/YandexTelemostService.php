<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

class YandexTelemostService
{
    private function token(): string
    {
        return trim((string) config('services.yandex_telemost.oauth_token', ''));
    }

    public function enabled(): bool
    {
        return (bool) config('services.yandex_telemost.enabled', false)
            && $this->token() !== '';
    }

    public function create(string $title): array
    {
        if (!$this->enabled()) {
            return ['ok' => false, 'error' => 'Yandex Telemost is not configured'];
        }

        try {
            $response = Http::acceptJson()
                ->asJson()
                ->withHeaders(['Authorization' => 'OAuth '.$this->token()])
                ->connectTimeout(8)
                ->timeout(20)
                ->post('https://cloud-api.yandex.net/v1/telemost-api/conferences', [
                    'waiting_room_level' => config('services.yandex_telemost.waiting_room_level', 'PUBLIC'),
                ]);

            if (!$response->successful()) {
                $body = $response->json();
                $apiCode = is_array($body) ? (string) ($body['error'] ?? $body['code'] ?? '') : '';
                $apiMessage = is_array($body)
                    ? (string) ($body['message'] ?? $body['description'] ?? '')
                    : '';
                // В журнал попадают только ответ API и HTTP-код. OAuth-токен
                // никогда не записывается и не возвращается клиенту.
                Log::warning('Yandex Telemost create failed', [
                    'status' => $response->status(),
                    'api_code' => mb_substr($apiCode, 0, 120),
                    'api_message' => mb_substr($apiMessage, 0, 300),
                ]);

                $status = $response->status();
                $error = match ($status) {
                    401 => 'Яндекс отклонил OAuth-токен: он недействителен, отозван или истёк. Выпустите новый токен для этого приложения.',
                    403 => 'Яндекс запретил создание встречи: проверьте право telemost-api:conferences.create и аккаунт Яндекс 360 для бизнеса на домене организации.',
                    429 => 'Яндекс ограничил частоту запросов. Повторите попытку позже.',
                    default => 'Яндекс Телемост вернул HTTP '.$status.($apiCode !== '' ? ' ('.$apiCode.')' : ''),
                };
                return ['ok' => false, 'error' => $error, 'http_status' => $status, 'api_code' => $apiCode ?: null];
            }

            $data = $response->json();
            $url = $data['join_url'] ?? null;
            $host = strtolower((string) parse_url(is_string($url) ? $url : '', PHP_URL_HOST));
            if (!is_string($url) || !filter_var($url, FILTER_VALIDATE_URL)
                || !in_array($host, ['telemost.yandex.ru', 'telemost.yandex.com'], true)) {
                return ['ok' => false, 'error' => 'Yandex Telemost returned no valid join_url'];
            }

            return ['ok' => true, 'link' => $url, 'conference_id' => $data['id'] ?? null];
        } catch (\Throwable $e) {
            Log::warning('Yandex Telemost connection error', ['message' => $e->getMessage()]);
            return ['ok' => false, 'error' => 'Yandex Telemost connection error'];
        }
    }
}
