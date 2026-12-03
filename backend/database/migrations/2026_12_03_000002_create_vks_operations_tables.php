<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('vks_waitlist_entries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('requester_id')->constrained('users')->cascadeOnDelete();
            $table->string('title', 255);
            $table->string('room', 255);
            $table->date('date');
            $table->time('start_time');
            $table->time('end_time');
            $table->json('participants')->nullable();
            $table->string('status', 20)->default('waiting');
            $table->foreignId('released_by_meeting_id')->nullable()->constrained('meetings')->nullOnDelete();
            $table->timestamp('offered_at')->nullable();
            $table->timestamp('responded_at')->nullable();
            $table->timestamps();
            $table->index(['room', 'date', 'status']);
            $table->index(['requester_id', 'status']);
        });

        Schema::create('meeting_time_proposals', function (Blueprint $table) {
            $table->id();
            $table->foreignId('meeting_id')->constrained()->cascadeOnDelete();
            $table->foreignId('proposer_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('reviewer_id')->nullable()->constrained('users')->nullOnDelete();
            $table->date('proposed_date');
            $table->time('proposed_start_time');
            $table->time('proposed_end_time');
            $table->text('reason')->nullable();
            $table->string('status', 20)->default('pending');
            $table->timestamp('reviewed_at')->nullable();
            $table->timestamps();
            $table->index(['meeting_id', 'status']);
        });

        Schema::create('meeting_attendances', function (Blueprint $table) {
            $table->id();
            $table->foreignId('meeting_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('marked_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('status', 20);
            $table->text('note')->nullable();
            $table->timestamp('marked_at')->nullable();
            $table->timestamps();
            $table->unique(['meeting_id', 'user_id']);
            $table->index(['status', 'marked_at']);
        });

        if (!Schema::hasColumn('meetings', 'attendance_closed_at')) {
            Schema::table('meetings', function (Blueprint $table) {
                $table->timestamp('attendance_closed_at')->nullable();
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('meetings', 'attendance_closed_at')) {
            Schema::table('meetings', fn (Blueprint $table) => $table->dropColumn('attendance_closed_at'));
        }
        Schema::dropIfExists('meeting_attendances');
        Schema::dropIfExists('meeting_time_proposals');
        Schema::dropIfExists('vks_waitlist_entries');
    }
};
