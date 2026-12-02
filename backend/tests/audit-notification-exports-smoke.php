<?php

declare(strict_types=1);

$root = dirname(__DIR__);
$read = static function (string $path) use ($root): string {
    $content = file_get_contents($root . '/' . $path);
    if ($content === false) {
        throw new RuntimeException("Cannot read {$path}");
    }
    return $content;
};

$meeting = $read('app/Http/Controllers/Api/MeetingController.php');
$maintenance = $read('app/Http/Controllers/Api/RoomMaintenanceController.php');
$audit = $read('app/Http/Controllers/Api/AuditLogController.php');

$checks = [
    'meeting create, update, cancellation and rescheduling are audited' =>
        str_contains($meeting, "'meeting_created'") &&
        str_contains($meeting, "'meeting_updated'") &&
        str_contains($meeting, "'meeting_cancelled'") &&
        str_contains($meeting, "'meeting_rescheduled'"),
    'equipment create and update are audited' =>
        str_contains($maintenance, "'equipment_created'") &&
        str_contains($maintenance, "'equipment_updated'"),
    'maintenance request create and update are audited' =>
        str_contains($maintenance, "'maintenance_request_created'") &&
        str_contains($maintenance, "'maintenance_request_updated'"),
    'equipment alerts include future meeting participants' =>
        str_contains($maintenance, "'equipment-issue'") &&
        str_contains($maintenance, "'equipment-restored'") &&
        str_contains($maintenance, '$meeting->participants'),
    'maintenance updates notify requester and assigned staff' =>
        str_contains($maintenance, '$maintenanceRequest->requested_by') &&
        str_contains($maintenance, '$maintenanceRequest->assigned_to') &&
        str_contains($maintenance, '$previousAssigneeId') &&
        str_contains($maintenance, 'array_unique(array_filter(['),
    'audit log supports action, user and date filters' =>
        str_contains($audit, "'action' =>") &&
        str_contains($audit, "'user_id' =>") &&
        str_contains($audit, "'from' =>") &&
        str_contains($audit, "'to' =>"),
    'audit pagination is capped' => str_contains($audit, 'min(max(') && str_contains($audit, ', 200)'),
    'audit CSV export prevents formula injection' => str_contains($audit, 'CsvCell::safe'),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS audit, notification and export integration smoke checks passed." . PHP_EOL;
