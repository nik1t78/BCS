<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('meetings', function (Blueprint $table) {
            if (!Schema::hasColumn('meetings', 'link_provider')) {
                $table->string('link_provider', 32)->nullable()->after('vks_link_status')->index();
            }
            if (!Schema::hasColumn('meetings', 'telemost_conference_id')) {
                $table->string('telemost_conference_id', 128)->nullable()->after('link_provider');
            }
        });
    }

    public function down(): void
    {
        Schema::table('meetings', function (Blueprint $table) {
            if (Schema::hasColumn('meetings', 'telemost_conference_id')) {
                $table->dropColumn('telemost_conference_id');
            }
            if (Schema::hasColumn('meetings', 'link_provider')) {
                $table->dropIndex(['link_provider']);
                $table->dropColumn('link_provider');
            }
        });
    }
};
