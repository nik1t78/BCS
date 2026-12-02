<?php

declare(strict_types=1);

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Throwable;

/**
 * Read-only diagnostics for the public room TV screen.
 *
 * This command never creates tokens, changes schema, or writes to the database.
 */
class DiagnoseTvScreen extends Command
{
    protected $signature = 'tv:diagnose {room : Room ID or exact room name}';

    protected $description = 'Read-only diagnostics for a room TV screen and its database schema';

    public function handle(): int
    {
        $roomRef = (string) $this->argument('room');

        try {
            DB::connection()->getPdo();
            $this->info('Database connection: OK');
        } catch (Throwable $e) {
            $this->error('Database connection: FAILED (' . class_basename($e) . ')');
            return self::FAILURE;
        }

        $roomSchemaOk = $this->checkColumns('rooms', ['id', 'name', 'is_active', 'tv_token'], true);
        $meetingSchemaOk = $this->checkColumns('meetings', [
            'id', 'room', 'title', 'date', 'start_time', 'end_time',
            'status', 'is_private', 'recurring', 'repeat_until', 'rrule',
        ], true);

        // Visit logging is best-effort in TvScreenController and is not required
        // for the screen to display its schedule.
        $this->checkColumns('tv_view_logs', [
            'room_id', 'screen_id', 'token_hash', 'first_seen_at', 'last_seen_at', 'polls',
        ], false);

        $failed = !$roomSchemaOk || !$meetingSchemaOk;

        if ($roomSchemaOk) {
            try {
                $query = DB::table('rooms');
                if (ctype_digit($roomRef)) {
                    $query->where('id', (int) $roomRef);
                } else {
                    $query->where('name', $roomRef);
                }
                $room = $query->first(['id', 'name', 'is_active', 'tv_token']);

                if (!$room) {
                    $this->error('Room lookup: NOT FOUND (check room ID/name and that it exists in this database)');
                    $failed = true;
                } else {
                    $this->info('Room lookup: found ID ' . (int) $room->id);
                    if (!(bool) $room->is_active) {
                        $this->error('Room status: INACTIVE');
                        $failed = true;
                    } else {
                        $this->info('Room status: active');
                    }

                    if (!is_string($room->tv_token) || trim($room->tv_token) === '') {
                        $this->error('TV token: MISSING (open Admin → Rooms → TV screen and copy the generated link)');
                        $failed = true;
                    } else {
                        $this->info('TV token: configured (value hidden)');
                    }

                    if ($meetingSchemaOk && (bool) $room->is_active) {
                        try {
                            $now = \\Carbon\\CarbonImmutable::instance(now());
                            $rows = \\App\\Models\\Meeting::query()
                                ->where('room', $room->name)
                                ->whereIn('status', ['scheduled', 'in-progress'])
                                ->where('is_private', false)
                                ->limit(500)
                                ->get([
                                    'id', 'title', 'date', 'start_time', 'end_time',
                                    'recurring', 'repeat_until', 'rrule', 'status', 'is_private',
                                ]);

                            $upcoming = 0;
                            $invalid = 0;
                            foreach ($rows as $meeting) {
                                try {
                                    if (\\App\\Support\\TvScreenPolicy::nextOccurrence($meeting, $now, 7) !== null) {
                                        $upcoming++;
                                    }
                                } catch (Throwable $e) {
                                    $invalid++;
                                }
                            }

                            $this->info('TV schedule query: OK (' . $rows->count() . ' rows checked)');
                            $this->line('Upcoming visible meetings in 7 days: ' . $upcoming);
                            if ($invalid > 0) {
                                $this->warn('Malformed meeting records skipped by TV policy: ' . $invalid);
                            }
                        } catch (Throwable $e) {
                            $this->error('TV schedule query: FAILED (' . class_basename($e) . ')');
                            $failed = true;
                        }
                    }
                }
            } catch (Throwable $e) {
                $this->error('Room lookup: FAILED (' . class_basename($e) . ')');
                $failed = true;
            }
        }

        $this->line('Cache store: ' . (string) config('cache.default'));
        $this->line('Application timezone: ' . (string) config('app.timezone'));

        if ($failed) {
            $this->error('TV diagnostics found blocking issues. No data was changed.');
            return self::FAILURE;
        }

        $this->info('TV database prerequisites: OK. This does not replace an HTTP/browser check of /tv/{room} and /api/tv/{room}/next.');
        return self::SUCCESS;
    }

    /**
     * @param list<string> $required
     */
    private function checkColumns(string $table, array $required, bool $blocking): bool
    {
        try {
            if (!Schema::hasTable($table)) {
                $message = "Schema {$table}: table missing";
                $blocking ? $this->error($message) : $this->warn($message . ' (optional TV visit log)');
                return !$blocking;
            }

            $actual = Schema::getColumnListing($table);
            $missing = array_values(array_diff($required, $actual));
            if ($missing !== []) {
                $message = "Schema {$table}: missing columns " . implode(', ', $missing);
                $blocking ? $this->error($message) : $this->warn($message . ' (optional TV visit log)');
                return !$blocking;
            }

            $this->info("Schema {$table}: OK");
            return true;
        } catch (Throwable $e) {
            $message = "Schema {$table}: check failed (" . class_basename($e) . ')';
            $blocking ? $this->error($message) : $this->warn($message);
            return !$blocking;
        }
    }
}
