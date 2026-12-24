<?php

namespace App\\Http\\Controllers\\Api;

use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Http;
use Illuminate\\Support\\Facades\\Log;

class BotAgentProxyController
{
    public function proxy(Request $request, string $path = '')
    {
        $allowed = [
            'status' => ['GET'],
            'events' => ['GET'],
            'workflow' => ['GET'],
            'browser/open' => ['POST'],
            'browser/close' => ['POST'],
            'training/start' => ['POST'],
            'training/stop' => ['POST'],
            'meeting/create' => ['POST'],
        ];
        $path = trim($path, '/');
        $method = strtoupper($request->method());
        abort_unless(isset($allowed[$path]) && in_array($method, $allowed[$path], true), 404);

        $baseUrl = rtrim((string) config('services.salutejazz.url'), '/');
        $token = (string) config('services.salutejazz.token');
        abort_if($baseUrl === '' || strlen($token) < 24, 503, 'Серверный агент SaluteJazz не настроен.');

        try {
            $client = Http::timeout($path === 'meeting/create' ? 180 : 25)
                ->acceptJson()
                ->withHeader('x-bcs-agent-token', $token);
            $url = $baseUrl . '/api/' . $path;
            $response = $method === 'GET'
                ? $client->get($url, $request->query())
                : $client->post($url, $request->all());

            return response()->json($response->json() ?? [
                'ok' => false,
                'error' => 'Серверный агент вернул некорректный JSON.',
            ], $response->status());
        } catch (\\Throwable $error) {
            Log::warning('SaluteJazz agent proxy failed', ['path' => $path, 'exception' => get_class($error)]);
            return response()->json([
                'ok' => false,
                'error' => 'Не удалось связаться с серверным браузерным ботом. Проверьте контейнер salutejazz-bot.',
            ], 502);
        }
    }
}
