<?php

namespace App\Console\Commands;

use App\Services\AdminAlert;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

/** Создание, проверка целостности и ротация резервных копий БД. */
class BackupDatabase extends Command
{
    protected $signature = 'db:backup {--keep=14 : Сколько последних проверенных бэкапов хранить} {--prefix=backup : Префикс отдельной линейки копий (backup или weekly)}';
    protected $description = 'Создать и проверить резервную копию базы данных';

    public function handle(): int
    {
        // SQL dump, credentials file and archive contain sensitive data.
        umask(0077);
        $dir = storage_path('app/backups');
        if (!is_dir($dir) && !mkdir($dir, 0770, true) && !is_dir($dir)) {
            return $this->backupFailed('Не удалось создать каталог резервных копий.');
        }

        if (!is_writable($dir)) {
            return $this->backupFailed('Каталог резервных копий недоступен для записи. Проверьте владельца и права Docker-тома db_backups.');
        }

        $prefix = (string) $this->option('prefix');
        if (!preg_match('/^[a-z0-9][a-z0-9_-]{0,20}$/', $prefix)) {
            return $this->backupFailed('Недопустимый префикс резервной копии.');
        }

        $stamp = now()->format('Y-m-d_H-i-s');
        $target = "{$dir}/{$prefix}-{$stamp}.sql.gz";
        $plain = "{$dir}/.{$prefix}-{$stamp}.sql";
        $completed = false;

        try {
            if ((config('database.default') !== 'mysql') || (config('database.connections.mysql.driver') !== 'mysql')) {
                return $this->backupFailed('Команда поддерживает резервное копирование MySQL.');
            }

            // Use Laravel's PDO/mysqlnd connection rather than mariadb-dump.
            // This supports MySQL 8 caching_sha2_password without weakening the
            // server authentication plugin or exposing credentials to a process.
            $this->writeSqlDump($plain);
            if (!is_file($plain) || filesize($plain) < 100) {
                return $this->backupFailed('SQL-дамп пуст или не был создан.');
            }

            // Потоковое сжатие, без чтения всей БД в память PHP.
            $input = fopen($plain, 'rb');
            $output = gzopen($target, 'wb9');
            if (!$input || !$output) {
                if (is_resource($input)) fclose($input);
                if ($output) gzclose($output);
                return $this->backupFailed('Не удалось сжать SQL-дамп.');
            }
            while (!feof($input)) {
                $chunk = fread($input, 1024 * 1024);
                if ($chunk === false || ($chunk !== '' && gzwrite($output, $chunk) !== strlen($chunk))) {
                    fclose($input);
                    gzclose($output);
                    return $this->backupFailed('Ошибка записи сжатой резервной копии.');
                }
            }
            fclose($input);
            gzclose($output);

            // Проверка gzip-трейлера/CRC перед тем, как считать копию пригодной.
            $gzipTest = proc_open(['gzip', '-t', $target], [0 => ['pipe', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $testPipes);
            if (!is_resource($gzipTest)) return $this->backupFailed('Не удалось проверить архив: gzip недоступен.');
            fclose($testPipes[0]);
            $verifyCode = proc_close($gzipTest);
            if ($verifyCode !== 0 || filesize($target) === 0) {
                return $this->backupFailed('Проверка целостности gzip не пройдена.');
            }

            // CRC gzip confirms archive integrity; the BCS footer confirms the
            // SQL export completed rather than stopping halfway through.
            $reader = gzopen($target, 'rb');
            if (!$reader) {
                return $this->backupFailed('Не удалось повторно прочитать сжатый SQL-дамп.');
            }
            $hasDumpFooter = false;
            while (($line = gzgets($reader)) !== false) {
                if (stripos($line, 'BCS backup completed') !== false) {
                    $hasDumpFooter = true;
                }
            }
            gzclose($reader);
            if (!$hasDumpFooter) {
                return $this->backupFailed('SQL-дамп не содержит признака штатного завершения экспорта; неполная копия отклонена.');
            }

            @chmod($target, 0600);
            $meta = [
                'file' => basename($target),
                'size_bytes' => filesize($target),
                'sha256' => hash_file('sha256', $target),
                'verified_at' => now()->toIso8601String(),
            ];
            if (file_put_contents($target . '.json', json_encode($meta, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), LOCK_EX) === false) {
                return $this->backupFailed('Архив создан, но не удалось записать контрольные метаданные.');
            }
            @chmod($target . '.json', 0600);
            $completed = true;

            $keep = max(1, min(90, (int) $this->option('keep')));
            $files = glob("{$dir}/{$prefix}-*.sql.gz") ?: [];
            usort($files, fn ($a, $b) => filemtime($b) <=> filemtime($a));
            foreach (array_slice($files, $keep) as $old) {
                @unlink($old);
                @unlink($old . '.json');
            }

            try {
                DB::table('audit_logs')->insertOrIgnore([
                    'action' => 'database_backup',
                    'new_values' => json_encode($meta, JSON_UNESCAPED_UNICODE),
                    'created_at' => now(), 'updated_at' => now(),
                ]);
            } catch (Throwable) {
                // Бэкап уже создан и проверен; отсутствие audit_logs не должно его отменять.
            }

            $this->info('Резервная копия создана и проверена: ' . basename($target) . ' (' . round(filesize($target) / 1024) . ' КБ)');
            // Машиночитаемая строка для Windows-скрипта запуска. Не содержит секретов.
            $this->line('BACKUP_FILE=' . basename($target));
            return self::SUCCESS;
        } catch (Throwable $e) {
            return $this->backupFailed('Ошибка резервного копирования: ' . mb_substr($e->getMessage(), 0, 300));
        } finally {
            if (!$completed) {
                @unlink($target);
                @unlink($target . '.json');
            }
            @unlink($plain);
        }
    }

    /**
     * Stream a consistent SQL snapshot using PDO/mysqlnd. Unlike the Alpine
     * MariaDB client, mysqlnd supports MySQL 8 caching_sha2_password.
     */
    private function writeSqlDump(string $path): void
    {
        $pdo = DB::connection('mysql')->getPdo();
        $output = fopen($path, 'wb');
        if ($output === false) {
            throw new \RuntimeException('Не удалось открыть временный SQL-дамп для записи.');
        }

        try {
            $pdo->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
            $pdo->beginTransaction();
            $this->writeDumpChunk($output, "-- BCS database backup\nSET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\n");

            $tables = $pdo->query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")->fetchAll(\PDO::FETCH_NUM);
            foreach ($tables as $tableRow) {
                $table = (string) $tableRow[0];
                $quotedTable = $this->quoteIdentifier($table);
                $createRow = $pdo->query("SHOW CREATE TABLE {$quotedTable}")->fetch(\PDO::FETCH_NUM);
                if (!isset($createRow[1])) {
                    throw new \RuntimeException("Не удалось получить структуру таблицы {$table}.");
                }

                $this->writeDumpChunk($output, "\nDROP TABLE IF EXISTS {$quotedTable};\n{$createRow[1]};\n");
                $columnRows = $pdo->query("SHOW FULL COLUMNS FROM {$quotedTable}")->fetchAll(\PDO::FETCH_ASSOC);
                $columns = [];
                $types = [];
                foreach ($columnRows as $columnRow) {
                    $name = (string) $columnRow['Field'];
                    if (str_contains(strtolower((string) ($columnRow['Extra'] ?? '')), 'generated')) {
                        continue;
                    }
                    $columns[] = $this->quoteIdentifier($name);
                    $types[$name] = (string) $columnRow['Type'];
                }
                if ($columns === []) {
                    continue;
                }

                $columnList = implode(', ', $columns);
                $pdo->setAttribute(\PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, false);
                $statement = null;
                $batch = [];
                try {
                    $statement = $pdo->query("SELECT {$columnList} FROM {$quotedTable}");
                    while (($row = $statement->fetch(\PDO::FETCH_ASSOC)) !== false) {
                        $values = [];
                        foreach ($row as $name => $value) {
                            $values[] = $this->sqlValue($value, $types[$name] ?? '', $pdo);
                        }
                        $batch[] = '(' . implode(', ', $values) . ')';
                        if (count($batch) >= 100) {
                            $this->writeDumpChunk($output, "INSERT INTO {$quotedTable} ({$columnList}) VALUES\n" . implode(",\n", $batch) . ";\n");
                            $batch = [];
                        }
                    }
                } finally {
                    if ($statement !== null) {
                        $statement->closeCursor();
                    }
                    $pdo->setAttribute(\PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, true);
                }
                if ($batch !== []) {
                    $this->writeDumpChunk($output, "INSERT INTO {$quotedTable} ({$columnList}) VALUES\n" . implode(",\n", $batch) . ";\n");
                }
            }

            $pdo->commit();

            // Views are emitted after base tables so referenced tables exist.
            $views = $pdo->query("SHOW FULL TABLES WHERE Table_type = 'VIEW'")->fetchAll(\PDO::FETCH_NUM);
            foreach ($views as $viewRow) {
                $view = (string) $viewRow[0];
                $quotedView = $this->quoteIdentifier($view);
                $createRow = $pdo->query("SHOW CREATE VIEW {$quotedView}")->fetch(\PDO::FETCH_NUM);
                if (!isset($createRow[1])) {
                    throw new \RuntimeException("Не удалось получить структуру представления {$view}.");
                }
                $createSql = preg_replace('/\sDEFINER=`[^`]*`@`[^`]*`/i', '', (string) $createRow[1]);
                $this->writeDumpChunk($output, "\nDROP VIEW IF EXISTS {$quotedView};\n{$createSql};\n");
            }

            $this->writeDumpChunk($output, "\nSET FOREIGN_KEY_CHECKS=1;\n-- BCS backup completed\n");
        } finally {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            fclose($output);
        }
    }

    private function writeDumpChunk($output, string $contents): void
    {
        $length = strlen($contents);
        $offset = 0;
        while ($offset < $length) {
            $written = fwrite($output, substr($contents, $offset));
            if ($written === false || $written === 0) {
                throw new \RuntimeException('Ошибка записи SQL-дампа: недостаточно места или недоступен файл.');
            }
            $offset += $written;
        }
    }

    private function quoteIdentifier(string $identifier): string
    {
        return '`' . str_replace('`', '``', $identifier) . '`';
    }

    private function sqlValue(mixed $value, string $type, \PDO $pdo): string
    {
        if ($value === null) {
            return 'NULL';
        }

        if (preg_match('/^(tinyint|smallint|mediumint|int|bigint|decimal|numeric|float|double|real|year)\b/i', $type)
            && is_numeric($value)) {
            return (string) $value;
        }

        if (preg_match('/(binary|blob|geometry|bit)/i', $type)) {
            return "X'" . bin2hex((string) $value) . "'";
        }

        $quoted = $pdo->quote((string) $value);
        if ($quoted === false) {
            throw new \RuntimeException('Не удалось экранировать значение при создании SQL-дампа.');
        }

        return $quoted;
    }

    private function backupFailed(string $message): int
    {
        $this->error($message);
        try { AdminAlert::send('🛑 Резервное копирование БД не выполнено: ' . $message); } catch (Throwable) {}
        return self::FAILURE;
    }
}
