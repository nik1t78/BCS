<?php

namespace App\\Http\\Controllers\\Api;

use App\\Http\\Controllers\\Controller;
use App\\Models\\BotAgentEvent;
use Illuminate\\Http\\Request;

class BotAgentEventController extends Controller
{
    public function index(Request $request)
    {
        $limit = min(max((int) $request->query('per_page', 100), 10), 200);

        return response()->json([
            'data' => BotAgentEvent::query()
                ->latest('occurred_at')
                ->latest('id')
                ->limit($limit)
                ->get(),
        ]);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'agent_id' => ['required', 'uuid'],
            'events' => ['required', 'array', 'min:1', 'max:150'],
            'events.*.id' => ['required', 'integer', 'min:1'],
            'events.*.type' => ['required', 'string', 'max:60'],
            'events.*.message' => ['required', 'string', 'max:300'],
            'events.*.timestamp' => ['required', 'date'],
        ]);

        $now = now();
        $rows = collect($data['events'])->map(fn (array $event) => [
            'agent_id' => $data['agent_id'],
            'event_id' => $event['id'],
            'type' => $event['type'],
            'message' => $event['message'],
            'occurred_at' => $event['timestamp'],
            'created_at' => $now,
            'updated_at' => $now,
        ])->all();

        BotAgentEvent::query()->insertOrIgnore($rows);

        return response()->json(['saved' => count($rows)]);
    }
}
