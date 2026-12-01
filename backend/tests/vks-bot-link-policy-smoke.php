<?php

declare(strict_types=1);

require __DIR__ . '/../app/Services/VkSBotClient.php';

use App\Services\VkSBotClient;

$valid = [
    'https://salutejazz.ru/calls/Abc_123',
    'https://salutejazz.ru/calls/Abc-123?psw=secret',
    'https://SALUTEJAZZ.RU/calls/Abc123',
];
$invalid = [
    'http://salutejazz.ru/calls/Abc123',
    'https://salutejazz.ru.evil.example/calls/Abc123',
    'https://evil.example/calls/Abc123',
    'https://user:pass@salutejazz.ru/calls/Abc123',
    'https://salutejazz.ru:8443/calls/Abc123',
    'https://salutejazz.ru/not-a-room/Abc123',
    'https://salutejazz.ru/calls/',
    'javascript:alert(1)',
    '',
];

foreach ($valid as $link) {
    if (!\\App\\Services\\VkSBotClient::isTrustedLink($link)) {
        fwrite(STDERR, "[FAIL] Expected trusted SaluteJazz URL: {$link}" . PHP_EOL);
        exit(1);
    }
}

foreach ($invalid as $link) {
    if (VkSBotClient::isTrustedLink($link)) {
        fwrite(STDERR, "[FAIL] Unsafe URL was accepted: {$link}" . PHP_EOL);
        exit(1);
    }
}

echo "All SaluteJazz link trust-boundary checks passed." . PHP_EOL;
