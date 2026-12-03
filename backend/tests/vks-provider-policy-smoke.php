<?php

declare(strict_types=1);

$controller = file_get_contents(__DIR__ . '/../app/Http/Controllers/Api/MeetingController.php');
$frontend = file_get_contents(__DIR__ . '/../../src/utils/vksLink.ts');

$checks = [
    'backend accepts only the Yandex Telemost provider' =>
        str_contains($controller, "'vks_provider' => 'sometimes|in:yandex_telemost'"),
    'backend validates the official Telemost HTTPS host on create and update' =>
        substr_count($controller, "regex:#^https://telemost\\.yandex\\.ru(?:/|$)#i") >= 2,
    'backend no longer contains legacy conferencing-provider handling' =>
        !str_contains(strtolower($controller), 'salutejazz')
        && !str_contains($controller, "'manual'"),
    'frontend recognizes only the official Yandex Telemost host' =>
        str_contains($frontend, 'url.hostname.toLowerCase() === "telemost.yandex.ru"')
        && !str_contains(strtolower($frontend), 'salutejazz'),
    'frontend rejects unsupported conferencing URLs instead of passing them through' =>
        str_contains($frontend, 'return "";')
        && str_contains($frontend, 'return sanitizeVksLink(link);'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All single-provider VKS policy smoke checks passed." . PHP_EOL;
