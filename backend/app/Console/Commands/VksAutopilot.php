<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;

/**
 * Совместимая заглушка старой команды.
 *
 * Автоматическое создание ВКС через Яндекс Телемост отключено по требованиям
 * проекта. Ссылки вставляет пользователь либо вручную добавляет администратор.
 * Команда оставлена, чтобы старые инструкции/ручные вызовы не запускали API.
 */
class VksAutopilot extends Command
{
    protected $signature = 'vks:autopilot';

    protected $description = 'Автоматическое создание ВКС отключено; используются ручные ссылки и заявки администратору';

    public function handle(): int
    {
        $this->info('Автоматическое создание ВКС отключено. Проверьте заявки в разделе «Ссылки и напоминания».');
        return self::SUCCESS;
    }
}
