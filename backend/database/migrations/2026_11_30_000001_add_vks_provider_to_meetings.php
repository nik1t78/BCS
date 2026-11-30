<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('meetings', 'vks_provider')) {
            Schema::table('meetings', function (Blueprint $table) {
                $table->string('vks_provider', 32)->default('salutejazz')->after('vks_link_status')->index();
            });
        }
        if (!Schema::hasColumn('meetings', 'vks_external_id')) {
            Schema::table('meetings', function (Blueprint $table) {
                $table->string('vks_external_id', 128)->nullable()->after('vks_provider');
            });
        }

        // Существующие вручную вставленные ссылки на Zoom/Teams и другие сервисы
        // не должны попасть под SaluteJazz-автопроверку после добавления поля.
        DB::table('meetings')
            ->whereNotNull('link')
            ->where('link', '<>', '')
            ->where('link', 'not like', 'https://salutejazz.ru/calls/%')
            ->where('link', 'not like', 'http://salutejazz.ru/calls/%')
            ->update(['vks_provider' => 'manual']);
    }
    public function down(): void
    {
        if (Schema::hasColumn('meetings', 'vks_external_id')) {
            Schema::table('meetings', function (Blueprint $table) { $table->dropColumn('vks_external_id'); });
        }
        if (Schema::hasColumn('meetings', 'vks_provider')) {
            Schema::table('meetings', function (Blueprint $table) {
                $table->dropIndex(['vks_provider']);
                $table->dropColumn('vks_provider');
            });
        }
    }
};
