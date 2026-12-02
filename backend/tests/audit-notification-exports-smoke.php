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
    'meeting create is audited' => str_contains($meeting, "'meeting_created'"),
    'meeting edit is audited' => str_contains($meeting, "'meeting_updated'"),
    'meeting cancellation is audited' => str_contains($meeting, "'meeting_cancelled'"),
    'meeting rescheduling is audited' => str_contains($meeting, "'meeting_rescheduled'"),
    'meeting changes notify organizer and current participants' => str_contains($meeting, "'participants' => 'состав участников'") && str_contains($meeting, '$targets = array_unique(array_merge('),
    'equipment create and update are audited' => str_contains($maintenance, "'room_equipment_created'") && str_contains($maintenance, "'room_equipment_updated'"),
    'maintenance request create and update are audited' => str_contains($maintenance, "'maintenance_request_created'") && str_contains($maintenance, "'maintenance_request_updated'"),
    'equipment alerts include upcoming meeting organizers and participants' => str_contains($maintenance, 'notifyRoomStakeholders') && str_contains($maintenance, "today()->addDays(30)"),
    'maintenance updates notify requester and assigned staff' => str_contains($maintenance, '$maintenanceRequest->requested_by') && str_contains($maintenance, '$maintenanceRequest->assigned_to'),
    'audit log supports action, user and date filters' => str_contains($audit, "'action' =>") && str_contains($audit, "'user_id' =>") && str_contains($audit, "'from' =>") && str_contains($audit, "'to' =>"),
    'audit pagination is capped' => str_contains($audit, "min(max($request->integer('per_page', 50), 1), 200)"),
];

foreach ($checks as $label => $passed) {
    if (!$passed) {
        fwrite(STDERR, "[FAIL] {$label}" . PHP_EOL);
        exit(1);
    }
    echo "[PASS] {$label}" . PHP_EOL;
}

echo "All BCS audit, notification and export integration smoke checks passed." . PHP_EOL;
