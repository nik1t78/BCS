<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\Services\YandexTelemostClient;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

$app = require __DIR__ . '/../bootstrap/app.php';
$app->make(ConsoleKernel::class)->bootstrap();

function assertTelemost(bool $condition, string $message): void
{
    if (!$condition) { fwrite(STDERR, "[FAIL] {$message}" . PHP_EOL); exit(1); }
    echo "[PASS] {$message}" . PHP_EOL;
}
config([
    'services.yandex_telemost.enabled' => true,
    'services.yandex_telemost.token' => 'ci-yandex-oauth-test-token',
    'services.yandex_telemost.api_url' => 'https://cloud-api.yandex.net/v1/telemost-api',
    'services.yandex_telemost.waiting_room_level' => 'ORGANIZATION',
]);
$captured = null;
$requestCount = 0;
Http::fake(function (Request $request) use (&$captured, &$requestCount) {
    $requestCount++;
    if ($requestCount === 1) {
        $captured = [
            'method' => $request->method(), 'url' => $request->url(),
            'authorization' => implode(', ', (array) $request->header('Authorization')),
            'data' => $request->data(),
        ];
        return Http::response(['id' => 'ci-meeting-123', 'join_url' => 'https://telemost.yandex.ru/j/ci-meeting-123'], 201);
    }
    if ($requestCount === 2) {
        return Http::response(['id' => 'bad', 'join_url' => 'https://attacker.example/j/bad'], 201);
    }
    return Http::response(['message' => 'Forbidden'], 403);
});
$result = (new YandexTelemostClient())->create('Тестовая ВКС');
assertTelemost(!empty($result['ok']), 'successful API response creates a Telemost result');
assertTelemost(
    ($captured['method'] ?? null) === 'POST'
    && ($captured['url'] ?? null) === 'https://cloud-api.yandex.net/v1/telemost-api/conferences'
    && ($captured['authorization'] ?? null) === 'OAuth ci-yandex-oauth-test-token'
    && ($captured['data']['waiting_room_level'] ?? null) === 'ORGANIZATION',
    'request uses official endpoint, OAuth scheme and configured waiting-room policy'
);
assertTelemost(
    ($result['link'] ?? null) === 'https://telemost.yandex.ru/j/ci-meeting-123'
    && ($result['external_id'] ?? null) === 'ci-meeting-123',
    'response stores validated Telemost join URL and meeting id'
);
$invalid = (new YandexTelemostClient())->create('Invalid link fixture');
assertTelemost(empty($invalid['ok']), 'untrusted join URL host is rejected');
$forbidden = (new YandexTelemostClient())->create('Forbidden fixture');
assertTelemost(
    empty($forbidden['ok']) && str_contains((string) ($forbidden['error'] ?? ''), 'OAuth scope'),
    '403 response gives actionable OAuth permission guidance'
);
config(['services.yandex_telemost.token' => '']);
$missingToken = (new YandexTelemostClient())->create('Missing token fixture');
assertTelemost(empty($missingToken['ok']), 'missing OAuth token never triggers an unauthenticated request');
echo "All BCS Yandex Telemost API smoke checks passed." . PHP_EOL;
