<?php

/*
 * Стандартный config/services.php Laravel 12 (в базовом скелете отсутствует).
 *
 * ВАЖНО: после `php artisan config:cache` функция env() возвращает null для
 * переменных, не описанных ни в одном config-файле. MAX-интеграция читается
 * через config('services.max.*') — см. App\Services\MaxMessengerService.
 */

return [

    // Общий драйвер уведомлений в мессенджер: max | none
    'messenger' => env('MESSENGER', 'max'),

    'max' => [
        // Мессенджер MAX (max.ru): доставка уведомлений через Bot API.
        'enabled'  => env('MAX_ENABLED', false),
        'token'    => env('MAX_BOT_TOKEN', ''),
        'api_url'  => env('MAX_API_URL', 'https://maxapi.ru/v1'),
        'bot_link' => env('MAX_BOT_LINK', 'https://max.ru/masterbot'),
        // Чат администраторов для системных алертов (упал бот, ошибка БД и т.п.)
        'admin_chat_id' => env('ADMIN_ALERT_CHAT_ID', ''),
    ],

    // Яндекс Телемост: OAuth-токен используется только backend, никогда не отдаётся в API.
    'yandex_telemost' => [
        'enabled' => filter_var(env('YANDEX_TELEMOST_ENABLED', false), FILTER_VALIDATE_BOOLEAN),
        'oauth_token' => env('YANDEX_TELEMOST_OAUTH_TOKEN', ''),
        'waiting_room_level' => env('YANDEX_TELEMOST_WAITING_ROOM_LEVEL', 'PUBLIC'),
    ],

];
