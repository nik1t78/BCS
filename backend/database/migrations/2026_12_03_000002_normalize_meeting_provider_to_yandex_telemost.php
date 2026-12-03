<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\DB;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    /**
     * Normalize provider metadata without touching existing meeting links,
     * dates, reservations, or any other meeting data.
     */
    public function up(): void
    {
        if (!Schema::hasTable('meetings') || !Schema::hasColumn('meetings', 'vks_provider')) {
            return;
        }

        DB::table('meetings')
            ->where(function ($query) {
                $query->whereNull('vks_provider')
                    ->orWhere('vks_provider', '!=', 'yandex_telemost');
            })
            ->update(['vks_provider' => 'yandex_telemost']);
    }

    /**
     * Deliberately do not restore an unsupported provider value.
     * Existing link values remain untouched for historical traceability.
     */
    public function down(): void
    {
        // No-op by design: rolling back must not re-enable removed providers.
    }
};
