<?php

/*
 * Стандартный config/services.php Laravel 12 (в базовом скелете отсутствует).
 *
 * ВАЖНО: после `php artisan config:cache` функция env() возвращает null для
 * переменных, не описанных ни в одном config-файле. MAX-интеграция читается
 * через config('services.max.*') — см. App\Services\MaxMessengerService.
 */

return [
    'salutejazz' => [
        'url' => env('BOT_INTERNAL_URL', 'http://salutejazz-bot:4179'),
        'token' => env('BOT_TOKEN', ''),
    ],

    // Общий драйвер уведомлений в мессенджер: max | none
    'messenger' => env('MESSENGER', 'max'),

    'max' => [
        // Мессенджер MAX (max.ru): доставка уведомлений через Bot API.
        'enabled'  => env('MAX_ENABLED', false),
        'token'    => env('MAX_BOT_TOKEN', ''),
        'api_url'  => env('MAX_API_URL', 'https://platform-api2.max.ru'),
        'bot_link' => env('MAX_BOT_LINK', ''),
        // Чат администраторов для системных алертов (упал бот, ошибка БД и т.п.)
        'admin_chat_id' => env('ADMIN_ALERT_CHAT_ID', ''),
    ],


];
