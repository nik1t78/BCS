<?php

namespace App\\Http\\Controllers\\Api;

use App\\Http\\Controllers\\Controller;
use App\\Models\\MeetingTemplate;
use Illuminate\\Http\\Request;

class TemplateController extends Controller
{
    public function index(Request $request)
    {
        $templates = MeetingTemplate::where('user_id', $request->user()->id)
            ->orderBy('name')
            ->get();

        return response()->json($templates);
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'description' => 'nullable|string|max:5000',
            'duration_minutes' => 'nullable|integer|min:5|max:480',
            'room' => 'nullable|string|max:255',
            'link' => 'nullable|url|max:500',
            'priority' => 'required|in:low,medium,high',
            'reminder_minutes' => 'nullable|integer|min:5|max:1440',
            'recurring' => 'required|in:none,daily,weekly,monthly',
            'is_private' => 'sometimes|boolean',
            'default_participants' => 'sometimes|array|max:100',
            'default_participants.*' => 'integer|distinct|exists:users,id',
        ]);

        // Используем только прошедшие валидацию поля: ранее массив участников
        // принимался напрямую из Request без проверки существования и дублей ID.
        $validated['duration_minutes'] = $validated['duration_minutes'] ?? 60;
        $validated['reminder_minutes'] = $validated['reminder_minutes'] ?? 5;
        $validated['is_private'] = $validated['is_private'] ?? false;
        $validated['default_participants'] = array_values(array_unique(array_map(
            'intval',
            $validated['default_participants'] ?? []
        )));

        $template = MeetingTemplate::create($validated + [
            'user_id' => $request->user()->id,
        ]);

        return response()->json($template, 201);
    }

    public function update(Request $request, $id)
    {
        $template = MeetingTemplate::where('user_id', $request->user()->id)->findOrFail($id);

        $validated = $request->validate([
            'name' => 'sometimes|required|string|max:255',
            'description' => 'sometimes|nullable|string|max:5000',
            'duration_minutes' => 'sometimes|nullable|integer|min:5|max:480',
            'room' => 'sometimes|nullable|string|max:255',
            'link' => 'sometimes|nullable|url|max:500',
            'priority' => 'sometimes|required|in:low,medium,high',
            'reminder_minutes' => 'sometimes|nullable|integer|min:5|max:1440',
            'recurring' => 'sometimes|required|in:none,daily,weekly,monthly',
            'is_private' => 'sometimes|boolean',
            'default_participants' => 'sometimes|array|max:100',
            'default_participants.*' => 'integer|distinct|exists:users,id',
        ]);

        if (array_key_exists('default_participants', $validated)) {
            $validated['default_participants'] = array_values(array_unique(array_map(
                'intval',
                $validated['default_participants']
            )));
        }

        $template->fill($validated)->save();

        return response()->json($template->fresh());
    }

    public function destroy(Request $request, $id)
    {
        // Фильтрация владельца на уровне SQL не раскрывает существование
        // чужого шаблона и исключает случайное изменение чужой записи.
        $template = MeetingTemplate::where('user_id', $request->user()->id)->findOrFail($id);
        $template->delete();

        return response()->json(['message' => 'Шаблон удалён']);
    }
}
