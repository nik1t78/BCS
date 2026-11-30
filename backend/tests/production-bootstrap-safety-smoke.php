<?php

declare(strict_types=1);

$root = dirname(__DIR__);
$seeder = file_get_contents($root . '/database/seeders/VksDatabaseSeeder.php');
$reset = file_get_contents($root . '/app/Console/Commands/ResetDemoPasswords.php');
$bootstrap = file_get_contents($root . '/app/Console/Commands/BootstrapAdmin.php');

$checks = [
    'demo seeder skips production environment' =>
        str_contains($seeder, "app()->environment('production')") &&
        str_contains($seeder, 'VksDatabaseSeeder skipped: demo accounts are disabled in production.'),
    'demo password reset refuses production environment' =>
        str_contains($reset, "app()->environment('production')") &&
        str_contains($reset, 'Fixed demo password reset is disabled in production'),
    'bootstrap refuses to overwrite an existing administrator' =>
        str_contains($bootstrap, "where('role', 'admin')->exists()") &&
        str_contains($bootstrap, 'never resets or replaces existing accounts'),
    'bootstrap requires a unique login' =>
        str_contains($bootstrap, "whereRaw('LOWER(login) = ?', [\$login])->exists()"),
    'bootstrap requires a confirmed password of at least 16 characters' =>
        str_contains($bootstrap, 'strlen($password) < 16') &&
        str_contains($bootstrap, 'hash_equals($password, $confirmation)'),
    'bootstrap creates an active administrator with forced password change' =>
        str_contains($bootstrap, "'role' => 'admin'") &&
        str_contains($bootstrap, "'is_active' => true") &&
        str_contains($bootstrap, "'must_change_password' => true"),
    'bootstrap does not print the password' =>
        str_contains($bootstrap, 'The password was not printed or stored in project files.') &&
        !str_contains($bootstrap, 'password: {$password}'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS production bootstrap safety checks passed." . PHP_EOL;
