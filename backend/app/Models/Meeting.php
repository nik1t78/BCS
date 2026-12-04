<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;
use Carbon\Carbon;
use Carbon\CarbonImmutable;

class Meeting extends Model
{
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'title',
        'description',
        'date',
        'start_time',
        'end_time',
        'organizer_id',
        'participants',
        'participant_emails',
        'link',
        'vks_link_status',
        'room',
        'status',
        'reminder_minutes',
        'recurring',
        'repeat_until',
        'rrule',
        'priority',
        'is_private',
        'requires_support',
    ];

    // Старые поля провайдера остаются в БД только для совместимости с историческими миграциями.
    // Они не доступны для mass assignment и не возвращаются клиентам: платформа ВКС не выбирается.
    protected $hidden = ['vks_provider', 'vks_external_id'];

    protected $casts = [
        // SQL DATE — календарный день, а не момент времени. Явный формат
        // исключает сериализацию полуночи в ISO/UTC с возможным сдвигом суток.
        'date' => 'date:Y-m-d',
        'repeat_until' => 'date:Y-m-d',
        'participants' => 'array',
        'participant_emails' => 'array',
        'is_private' => 'boolean',
        'requires_support' => 'boolean',
        'reminder_minutes' => 'integer',
    ];

    /**
     * SQL DATE должен уходить в API ровно как YYYY-MM-DD.
     * Не сериализуем его как timestamp/ISO с часовым поясом: иначе
     * полночь может превратиться в предыдущий календарный день.
     * Carbon-касты остаются доступны бизнес-логике модели.
     */
    public function toArray(): array
    {
        $data = parent::toArray();

        foreach (['date', 'repeat_until'] as $field) {
            if (!array_key_exists($field, $data)) {
                continue;
            }

            $raw = $this->getAttributes()[$field] ?? null;
            if ($raw === null || $raw === '') {
                $data[$field] = null;
                continue;
            }

            if ($raw instanceof \DateTimeInterface) {
                $data[$field] = $raw->format('Y-m-d');
                continue;
            }

            $raw = trim((string) $raw);
            if (preg_match('/^(\d{4}-\d{2}-\d{2})/', $raw, $match)) {
                $data[$field] = $match[1];
            }
        }

        return $data;
    }

    /**
     * Организатор конференции
     */
    public function organizer()
    {
        return $this->belongsTo(User::class, 'organizer_id');
    }

    /**
     * Уведомления связанные с конференцией
     */
    public function notifications()
    {
        return $this->hasMany(Notification::class);
    }

    /**
     * Теги конференции
     */
    public function tags()
    {
        return $this->belongsToMany(Tag::class, 'meeting_tag');
    }

    /**
     * Вложения конференции
     */
    public function attachments()
    {
        return $this->hasMany(Attachment::class);
    }

    /**
     * История изменений конференции
     */
    public function history()
    {
        return $this->hasMany(MeetingHistory::class);
    }

    /**
     * Протокол встречи (записи обсуждения/решений)
     */
    public function minutes()
    {
        return $this->hasMany(MeetingMinute::class);
    }

    /**
     * Задачи / action items встречи
     */
    public function tasks()
    {
        return $this->hasMany(MeetingTask::class);
    }

    /**
     * Подтверждения присутствия (RSVP)
     */
    public function rsvps()
    {
        return $this->hasMany(MeetingRsvp::class);
    }

    /**
     * Отметки фактического присутствия участников.
     */
    public function attendance()
    {
        return $this->hasMany(MeetingAttendance::class);
    }

    /**
     * Scope: корзина (только мягко удалённые), виден админу/модератору целиком,
     * обычному пользователю — только его встречи
     */
    public function scopeOnlyTrashed($query)
    {
        return $query->onlyTrashed();
    }

    /**
     * Scope: только предстоящие
     */
    public function scopeUpcoming($query)
    {
        return $query->where('date', '>=', now()->toDateString())
                     ->whereIn('status', ['scheduled', 'in-progress']);
    }

    /**
     * Scope: только мои
     */
    public function scopeMyMeetings($query, $userId)
    {
        return $query->where(function($q) use ($userId) {
            $q->where('organizer_id', $userId)
              ->orWhereJsonContains('participants', $userId);
        });
    }

    /**
     * Проверка: конференция начинается в указанное время
     */
    public function isStartingAt($time): bool
    {
        // Сравнение через Carbon: MySQL отдаёт TIME-колонку в формате 'H:i:s'
        return $this->date->isToday()
            && Carbon::parse($this->start_time)->format('H:i') === $time;
    }

    /**
     * Проверка: нужно отправить напоминание
     */
    public function needsReminderAt($time): bool
    {
        // Повторяющиеся серии: напоминание актуально и в день occurrence'а,
        // а не только в день создания серии (иначе для weekly/monthly оно
        // никогда не срабатывало — баг «уведомления не приходят всем»).
        if (!$this->date->isToday() && !$this->hasOccurrenceToday()) return false;

        $reminderTime = Carbon::parse($this->date->toDateString() . ' ' . $this->start_time)
            ->subMinutes($this->reminder_minutes ?? 15);

        return $reminderTime->format('H:i') === $time;
    }

    /** Приходится ли повтор этой встречи на сегодня? */
    private function hasOccurrenceToday(): bool
    {
        if ($this->recurring && $this->recurring !== 'none') {
            $today = CarbonImmutable::today();
            if ($this->repeat_until && $today->gt(Carbon::parse((string) $this->repeat_until))) {
                return false;
            }
            return \App\Services\RecurrenceService::occursOn($this, $today);
        }
        return false;
    }

    /**
     * Получить цвет приоритета
     */
    public function getPriorityColorAttribute(): string
    {
        return match($this->priority) {
            'high' => 'red',
            'medium' => 'yellow',
            'low' => 'green',
            default => 'gray',
        };
    }

    /**
     * Получить текст статуса
     */
    public function getStatusTextAttribute(): string
    {
        return match($this->status) {
            'scheduled' => 'Запланирована',
            'in-progress' => 'Идёт',
            'completed' => 'Завершена',
            'cancelled' => 'Отменена',
            default => 'Неизвестно',
        };
    }

    public function polls(): \Illuminate\Database\Eloquent\Relations\HasMany
    {
        return $this->hasMany(MeetingPoll::class);
    }

    /**
     * Проверка: пользователь является участником
     */
    public function isParticipant($userId): bool
    {
        return in_array($userId, $this->participants ?? []);
    }

    /**
     * Проверка: пользователь является организатором
     */
    public function isOrganizer($userId): bool
    {
        return $this->organizer_id === $userId;
    }

    /**
     * Проверка: пользователь имеет доступ
     */
    public function hasAccess($user): bool
    {
        if (!$this->is_private) return true;
        return $this->isOrganizer($user->id) || $this->isParticipant($user->id) || $user->isAdmin();
    }

    /**
     * Scope: доступные пользователю
     */
    public function scopeAccessibleBy($query, $user)
    {
        if ($user->isAdmin()) return $query;
        
        return $query->where(function($q) use ($user) {
            $q->where('is_private', false)
              ->orWhere('organizer_id', $user->id)
              ->orWhereJsonContains('participants', $user->id);
        });
    }
}
