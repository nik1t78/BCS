<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('meeting_waitlist_requests', function (Blueprint $table) {
            $table->id();
            $table->foreignId('requester_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('room_id')->nullable()->constrained('rooms')->nullOnDelete();
            $table->date('requested_date');
            $table->time('requested_start');
            $table->time('requested_end');
            $table->unsignedSmallInteger('participant_count')->default(1);
            $table->string('purpose', 500)->nullable();
            $table->date('proposed_date')->nullable();
            $table->time('proposed_start')->nullable();
            $table->time('proposed_end')->nullable();
            $table->foreignId('proposed_room_id')->nullable()->constrained('rooms')->nullOnDelete();
            $table->foreignId('offered_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('offered_at')->nullable();
            $table->string('status', 20)->default('waiting');
            $table->string('response', 20)->nullable();
            $table->timestamp('responded_at')->nullable();
            $table->timestamps();
            $table->index(['status', 'requested_date', 'requested_start'], 'waitlist_status_date_start_idx');
            $table->index(['requester_id', 'created_at'], 'waitlist_requester_created_idx');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('meeting_waitlist_requests');
    }
};
