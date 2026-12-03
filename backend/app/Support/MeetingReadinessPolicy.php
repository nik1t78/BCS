<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Pure readiness checklist for a VKS meeting. No database writes or schema changes.
 */
final class MeetingReadinessPolicy
{
    /**
     * @param array<string, mixed> $meeting
     * @param array<string, mixed>|null $room
     * @return array{ready: bool, score: int, total: int, checks: array<int, array{key: string, label: string, status: string, required: bool, message: string}>}
     */
    public static function evaluate(array $meeting, ?array $room): array
    {
        $checks = [];
        $add = static function (string $key, string $label, bool $passed, bool $required, string $message) use (&$checks): void {
            $checks[] = [
                'key' => $key,
                'label' => $label,
                'status' => $passed ? 'passed' : ($required ? 'blocked' : 'warning'),
                'required' => $required,
                'message' => $message,
            ];
        };

        $add('title', 'Название конференции', trim((string) ($meeting['title'] ?? '')) !== '', true, 'Укажите название конференции.');
        $date = trim((string) ($meeting['date'] ?? ''));
        $add('date', 'Дата и время', $date !== '' && trim((string) ($meeting['start_time'] ?? '')) !== '' && trim((string) ($meeting['end_time'] ?? '')) !== '', true, 'Проверьте дату, время начала и окончания.');
        $add('organizer', 'Ответственный организатор', (int) ($meeting['organizer_id'] ?? 0) > 0, true, 'У конференции должен быть организатор.');

        $participants = $meeting['participants'] ?? [];
        $add('participants', 'Участники', is_array($participants) && count($participants) > 0, false, 'Добавьте участников или подтвердите, что встреча проводится без них.');

        $roomName = trim((string) ($meeting['room'] ?? ''));
        $isOnline = $roomName === '' || in_array(mb_strtolower($roomName), ['онлайн', 'online', 'без зала'], true);
        $hasLink = filter_var(trim((string) ($meeting['link'] ?? '')), FILTER_VALIDATE_URL) !== false;
        $add('conference_link', 'Ссылка Яндекс Телемоста', $hasLink, false,
            'Ссылка на конференцию ещё не создана или не сохранена. Проверьте настройку OAuth-интеграции Яндекс Телемоста.');

        if (!$isOnline) {
            $roomExists = $room !== null;
            $add('room', 'Переговорная', $roomExists, true, 'Выберите переговорную из справочника.');
            if ($roomExists) {
                $active = (bool) ($room['is_active'] ?? false);
                $notBlocked = !(bool) ($room['maintenance_blocked'] ?? false);
                $add('room_available', 'Доступность переговорной', $active && $notBlocked, true, 'Переговорная отключена или заблокирована на время обслуживания.');
                $equipment = $room['equipment'] ?? [];
                $hasEquipment = is_array($equipment) ? count($equipment) > 0 : trim((string) $equipment) !== '';
                $add('equipment', 'Оборудование зала', $hasEquipment, false, 'Проверьте комплектность оборудования переговорной.');
            }
        }

        $passedRequired = count(array_filter($checks, static fn (array $check): bool => $check['required'] && $check['status'] === 'passed'));
        $requiredTotal = count(array_filter($checks, static fn (array $check): bool => $check['required']));
        $ready = !array_filter($checks, static fn (array $check): bool => $check['status'] === 'blocked');

        return [
            'ready' => $ready,
            'score' => $requiredTotal > 0 ? (int) round($passedRequired / $requiredTotal * 100) : 100,
            'total' => count($checks),
            'checks' => $checks,
        ];
    }
}
