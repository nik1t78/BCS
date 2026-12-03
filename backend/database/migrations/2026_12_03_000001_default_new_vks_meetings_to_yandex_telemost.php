<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Existing meetings with links are historical records: keep their
        // provider metadata and URL untouched. Only empty-link meetings are
        // switched to the sole supported provider so the Yandex autopilot
        // can safely retry them after deployment.
        DB::table('meetings')
            ->where(function ($query) {
                $query->whereNull('link')->orWhere('link', '');
            })
            ->update(['vks_provider' => 'yandex_telemost']);

        DB::statement("ALTER TABLE meetings ALTER COLUMN vks_provider SET DEFAULT 'yandex_telemost'");
    }

    public function down(): void
    {
        // Intentionally keep the Yandex default and migrated rows. Rolling
        // back application code must not silently re-enable the removed
        // SaluteJazz integration or rewrite existing conference URLs.
    }
};
