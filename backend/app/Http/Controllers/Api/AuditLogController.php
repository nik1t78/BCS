<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Support\CsvCell;
use Illuminate\Http\Request;

class AuditLogController extends Controller
{
    /**
     * Общий запрос для списка и экспорта. Даты и пользователь фильтруются
     * одинаково, чтобы XLSX/CSV/PDF соответствовали выбранному диапазону.
     */
    private function filteredQuery(Request $request)
    {
        $validated = $request->validate([
            'action' => ['nullable', 'string', 'max:50'],
            'user_id' => ['nullable', 'integer', 'min:1'],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => [
                'nullable',
                'date_format:Y-m-d',
                function ($attribute, $value, $fail) use ($request) {
                    if ($request->filled('from') && $value < $request->input('from')) {
                        $fail('Конечная дата не может быть раньше начальной.');
                    }
                },
            ],
        ]);

        return AuditLog::with('user:id,name,login,role')
            ->when(!empty($validated['action']), fn ($q) => $q->where('action', $validated['action']))
            ->when(!empty($validated['user_id']), fn ($q) => $q->where('user_id', $validated['user_id']))
            ->when(!empty($validated['from']), fn ($q) => $q->whereDate('created_at', '>=', $validated['from']))
            ->when(!empty($validated['to']), fn ($q) => $q->whereDate('created_at', '<=', $validated['to']))
            ->orderByDesc('created_at')
            ->orderByDesc('id');
    }

    /** GET /api/admin/audit-logs — только администратор (middleware can:admin). */
    public function index(Request $request)
    {
        $perPage = min(max($request->integer('per_page', 50), 1), 200);
        return response()->json($this->filteredQuery($request)->paginate($perPage));
    }

    /**
     * CSV совместим с Excel и сохраняет кириллицу. Экспорт потоковый,
     * поэтому не загружает весь журнал в память.
     */
    public function export(Request $request)
    {
        $query = $this->filteredQuery($request);
        $callback = function () use ($query) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF");
            fputcsv($out, ['ID', 'Дата', 'Пользователь', 'Логин', 'Роль', 'Действие', 'Объект', 'Старые значения', 'Новые значения', 'IP'], ';');
            $query->chunk(500, function ($logs) use ($out) {
                foreach ($logs as $log) {
                    fputcsv($out, [
                        $log->id,
                        $log->created_at?->toDateTimeString(),
                        CsvCell::safe($log->user?->name ?? 'Удалённый пользователь'),
                        CsvCell::safe($log->user?->login ?? ''),
                        CsvCell::safe($log->user?->role ?? ''),
                        CsvCell::safe($log->action),
                        CsvCell::safe(trim(($log->auditable_type ?? '') . ' #' . ($log->auditable_id ?? ''))),
                        CsvCell::safe(json_encode($log->old_values ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)),
                        CsvCell::safe(json_encode($log->new_values ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)),
                        CsvCell::safe($log->ip_address),
                    ], ';');
                }
            });
            fclose($out);
        };

        return response()->streamDownload($callback, 'vks-audit-' . now()->format('Y-m-d-H-i') . '.csv', [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Cache-Control' => 'no-store',
        ]);
    }
}
