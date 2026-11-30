<?php

declare(strict_types=1);

// Static regression checks for the backup retention contract. These checks do
// not connect to, alter, or restore a production database.
$root = dirname(__DIR__);
$backup = file_get_contents($root . '/app/Console/Commands/BackupDatabase.php');
$kernel = file_get_contents($root . '/app/Console/Kernel.php');
$copy = file_get_contents(dirname($root) . '/ops/windows/Copy-BCS-Backups.ps1');
$verify = file_get_contents($root . '/app/Console/Commands/VerifyDatabaseBackup.php');

$checks = [
    'backup command exposes a validated prefix option' =>
        str_contains($backup, "{--prefix=backup") &&
        str_contains($backup, "/^[a-z0-9][a-z0-9_-]{0,20}$/"),
    'retention only selects archives for the requested prefix' =>
        str_contains($backup, 'glob("{$dir}/{$prefix}-*.sql.gz")'),
    'daily backups retain fourteen verified copies' =>
        str_contains($kernel, "db:backup --keep=14") &&
        str_contains($backup, 'min(90, (int) $this->option(\'keep\'))'),
    'weekly backups use their own prefix and retention count' =>
        str_contains($kernel, "db:backup --keep=8 --prefix=weekly"),
    'off-host copy includes both daily and weekly archives' =>
        str_contains($copy, "^(backup|weekly)-.*\\.sql\\.gz$"),
    'off-host copy verifies SHA-256 metadata before copying' =>
        str_contains($copy, 'Get-FileHash') &&
        str_contains($copy, '$meta.sha256'),
    'manual verification command rejects archive paths' =>
        str_contains($verify, '$name !== basename($name)'),
    'manual verification checks archive hash and gzip SQL footer' =>
        str_contains($verify, 'hash_equals') &&
        str_contains($verify, 'Dump completed'),
    'manual verification is read-only and does not restore into a database' =>
        !str_contains($verify, 'DB::') &&
        str_contains($verify, 'Восстановление в БД не выполнялось.'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS backup retention regression checks passed." . PHP_EOL;
