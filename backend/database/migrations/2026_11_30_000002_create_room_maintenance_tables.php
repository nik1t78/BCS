<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('rooms', function (Blueprint $table) {
            $table->boolean('maintenance_blocked')->default(false);
            $table->string('maintenance_reason', 255)->nullable();
        });

        Schema::create('room_equipment', function (Blueprint $table) {
            $table->id();
            $table->foreignId('room_id')->constrained()->cascadeOnDelete();
            $table->string('name', 160);
            $table->string('category', 80)->default('other');
            $table->string('inventory_number', 100)->nullable()->unique();
            $table->string('status', 24)->default('working');
            $table->text('notes')->nullable();
            $table->date('purchased_at')->nullable();
            $table->timestamps();
            $table->index(['room_id', 'status']);
        });

        Schema::create('room_maintenance_requests', function (Blueprint $table) {
            $table->id();
            $table->foreignId('room_id')->constrained()->cascadeOnDelete();
            $table->foreignId('equipment_id')->nullable()->constrained('room_equipment')->nullOnDelete();
            $table->foreignId('requested_by')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('assigned_to')->nullable()->constrained('users')->nullOnDelete();
            $table->string('title', 180);
            $table->text('description')->nullable();
            $table->string('priority', 16)->default('normal');
            $table->string('status', 24)->default('open');
            $table->text('resolution')->nullable();
            $table->timestamp('resolved_at')->nullable();
            $table->timestamps();
            $table->index(['status', 'priority']);
            $table->index(['room_id', 'created_at']);
        });

        Schema::create('room_maintenance_events', function (Blueprint $table) {
            $table->id();
            $table->foreignId('maintenance_request_id')->constrained('room_maintenance_requests')->cascadeOnDelete();
            $table->foreignId('changed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('from_status', 24)->nullable();
            $table->string('to_status', 24)->nullable();
            $table->text('comment')->nullable();
            $table->json('changes')->nullable();
            $table->timestamps();
            $table->index(['maintenance_request_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('room_maintenance_events');
        Schema::dropIfExists('room_maintenance_requests');
        Schema::dropIfExists('room_equipment');
        Schema::table('rooms', function (Blueprint $table) {
            $table->dropColumn(['maintenance_blocked', 'maintenance_reason']);
        });
    }
};
