<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Support\\Facades\\DB;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('meetings', 'vks_provider')) {
            return;
        }

        // Only meetings without a link are switched to the manual workflow.
        // Existing meetings with links retain all provider metadata and URLs.
        DB::table('meetings')
            ->where(function ($query) {
                $query->whereNull('link')->orWhere('link', '');
            })
            ->update(['vks_provider' => 'manual']);

        DB::statement("ALTER TABLE meetings ALTER COLUMN vks_provider SET DEFAULT 'manual'");
    }

    public function down(): void
    {
        // Intentionally do not restore automatic Telemost creation or rewrite
        // provider values; rollback must not re-enable external API calls.
    }
};
