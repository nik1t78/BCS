<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use JsonException;

/**
 * Проверяет уже созданный архив без подключения к БД и без изменения данных.
 */
class VerifyDatabaseBackup extends Command
{
    protected $signature = 'db:backup:verify {archive : Имя архива из storage/app/backups}';
    protected $description = 'Проверить SHA-256, размер, gzip CRC и завершённость SQL-дампа';

    public function handle(): int
    {
        $name = (string) $this->argument('archive');
        if ($name !== basename($name) || !preg_match('/^(backup|weekly)-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.sql\.gz$/', $name)) {
            $this->error('Укажите только имя архива backup-*.sql.gz или weekly-*.sql.gz, без пути.');
            return self::FAILURE;
        }

        $path = storage_path('app/backups/' . $name);
        $metaPath = $path . '.json';
        if (!is_file($path) || !is_file($metaPath)) {
            $this->error('Архив или файл контрольных метаданных не найден.');
            return self::FAILURE;
        }

        try {
            $meta = json_decode((string) file_get_contents($metaPath), true, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            $this->error('Файл контрольных метаданных содержит некорректный JSON.');
            return self::FAILURE;
        }

        $size = filesize($path);
        $sha256 = hash_file('sha256', $path);
        if (!is_array($meta)
            || ($meta['file'] ?? null) !== $name
            || !isset($meta['size_bytes'], $meta['sha256'])
            || (int) $meta['size_bytes'] !== $size
            || !is_string($meta['sha256'])
            || !hash_equals(strtolower($meta['sha256']), strtolower((string) $sha256))) {
            $this->error('Размер или SHA-256 архива не совпадает с метаданными.');
            return self::FAILURE;
        }

        // Читаем поток до конца: это заставляет zlib проверить CRC и gzip footer.
        $stream = gzopen($path, 'rb');
        if ($stream === false) {
            $this->error('Не удалось открыть gzip-архив.');
            return self::FAILURE;
        }

        $hasDumpFooter = false;
        while (($line = gzgets($stream)) !== false) {
            if (stripos($line, 'BCS backup completed') !== false || stripos($line, 'Dump completed') !== false) {
                $hasDumpFooter = true;
            }
        }
        $readError = gzeof($stream) !== true;
        gzclose($stream);

        if ($readError || !$hasDumpFooter) {
            $this->error('Архив повреждён либо SQL-дамп не имеет маркера штатного завершения.');
            return self::FAILURE;
        }

        $this->info('Архив проверен: SHA-256, размер и gzip/SQL завершение подтверждены. Восстановление в БД не выполнялось.');
        return self::SUCCESS;
    }
}
