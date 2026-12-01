<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('meetings', 'requires_support')) {
            Schema::table('meetings', function (Blueprint $table) {
                $table->boolean('requires_support')->default(false)->after('is_private');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('meetings', 'requires_support')) {
            Schema::table('meetings', function (Blueprint $table) {
                $table->dropColumn('requires_support');
            });
        }
    }
};
