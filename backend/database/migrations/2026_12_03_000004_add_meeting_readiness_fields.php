<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('meetings', function (Blueprint $table) {
            if (!Schema::hasColumn('meetings', 'support_required')) {
                $table->boolean('support_required')->default(false);
            }
            if (!Schema::hasColumn('meetings', 'equipment_confirmed')) {
                $table->boolean('equipment_confirmed')->default(false);
            }
            if (!Schema::hasColumn('meetings', 'readiness_note')) {
                $table->string('readiness_note', 1000)->nullable();
            }
        });
    }

    public function down(): void
    {
        Schema::table('meetings', function (Blueprint $table) {
            foreach (['support_required', 'equipment_confirmed', 'readiness_note'] as $column) {
                if (Schema::hasColumn('meetings', $column)) $table->dropColumn($column);
            }
        });
    }
};
