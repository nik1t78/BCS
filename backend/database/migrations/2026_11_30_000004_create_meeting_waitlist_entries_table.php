<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('meeting_waitlist_entries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('requester_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('room_id')->nullable()->constrained('rooms')->nullOnDelete();
            $table->dateTime('preferred_start');
            $table->unsignedSmallInteger('duration_minutes')->default(60);
            $table->json('participant_ids')->nullable();
            $table->text('notes')->nullable();
            $table->string('status', 20)->default('pending');
            $table->timestamps();
            $table->index(['status', 'preferred_start']);
            $table->index(['requester_id', 'status', 'created_at']);
            $table->index(['room_id', 'preferred_start']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('meeting_waitlist_entries');
    }
};
