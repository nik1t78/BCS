<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Services\VkSBotClient;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

$app = require __DIR__ . '/../bootstrap/app.php';
$app->make(ConsoleKernel::class)->bootstrap();

config([
    'services.vks_bot.expected' => true,
    'services.vks_bot.url' => 'http://vks-bot:8090',
    'services.vks_bot.token' => 'ci-vks-bot-token',
]);

function assertVksBotPayload(bool $condition, string $message): void
{
    if (!$condition) {
        fwrite(STDERR, "[FAIL] {$message}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$message}" . PHP_EOL;
}

$captured = [];
Http::fake(function (Request $request) use (&$captured) {
    $captured[] = [
        'url' => $request->url(),
        'token' => implode(', ', (array) $request->header('X-Bot-Token')),
        'data' => $request->data(),
    ];
    return Http::response([
        'ok' => true,
        'link' => 'https://salutejazz.ru/calls/ci-test-room',
    ], 200);
});

$client = new VkSBotClient();
$result = $client->create('Проверка', 'Организатор', '2026-12-01', '09:05:00');

assertVksBotPayload(($result['ok'] ?? false) === true, 'Laravel accepts a canonical SaluteJazz room URL');
assertVksBotPayload(count($captured) === 1, 'one create request is sent to the internal bot service');
assertVksBotPayload(
    $captured[0]['url'] === 'http://vks-bot:8090/create'
        && $captured[0]['token'] === 'ci-vks-bot-token'
        && ($captured[0]['data']['date'] ?? null) === '01.12.2026'
        && ($captured[0]['data']['start_time'] ?? null) === '09:05',
    'Laravel forwards the selected meeting date and normalized start time'
);

$captured = [];
Http::fake(function (Request $request) use (&$captured) {
    $captured[] = $request->data();
    return Http::response([
        'ok' => true,
        'link' => 'https://salutejazz.ru/calls/ci-test-room-2',
    ], 200);
});

$client->create('Проверка', 'Организатор', '2026-12-01', '09:05:99');
assertVksBotPayload(
    !array_key_exists('start_time', $captured[0] ?? []),
    'invalid meeting time is omitted rather than sent to SaluteJazz'
);

echo "All Laravel-to-SaluteJazz payload smoke checks passed." . PHP_EOL;
