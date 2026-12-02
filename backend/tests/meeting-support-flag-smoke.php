<?php

declare(strict_types=1);

$root = dirname(__DIR__);
$checks = [
    'frontend create/edit form exposes the checkbox' =>
        substr_count((string) file_get_contents($root . '/../src/components/UserPanel.tsx'), 'Требуется сопровождение') === 2,
    'frontend initializes the option as disabled' =>
        str_contains((string) file_get_contents($root . '/../src/components/UserPanel.tsx'), 'requiresSupport: false'),
    'admin conference list exposes technical support status and filter' =>
        str_contains((string) file_get_contents($root . '/../src/components/AdminPanel.tsx'), 'Техническое сопровождение')
        && str_contains((string) file_get_contents($root . '/../src/components/AdminPanel.tsx'), 'Показаны только с сопровождением')
        && str_contains((string) file_get_contents($root . '/../src/components/AdminPanel.tsx'), 'm.requiresSupport === true')
        && str_contains((string) file_get_contents($root . '/../src/components/AdminPanel.tsx'), 'Требуется техническое сопровождение'),
    'meeting model persists and casts the flag' =>
        str_contains((string) file_get_contents(__DIR__ . '/../app/Models/Meeting.php'), "'requires_support' => 'boolean'"),
    'create and update endpoints validate the flag' =>
        substr_count((string) file_get_contents(__DIR__ . '/../app/Http/Controllers/Api/MeetingController.php'), "'requires_support' => 'sometimes|boolean'") === 2,
    'additive migration defaults existing meetings to false' =>
        str_contains((string) file_get_contents(__DIR__ . '/../database/migrations/2026_12_01_000001_add_requires_support_to_meetings.php'), "boolean('requires_support')->default(false)"),
];

$failed = false;
foreach ($checks as $label => $passed) {
    echo ($passed ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL;
    $failed = $failed || !$passed;
}

if ($failed) {
    exit(1);
}

echo 'All meeting support flag smoke checks passed.' . PHP_EOL;
