<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('room_equipment_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('room_id')->constrained('rooms')->cascadeOnDelete();
            $table->string('name', 180);
            $table->string('category', 60)->default('other');
            $table->string('status', 20)->default('working');
            $table->string('serial_number', 120)->nullable();
            $table->text('notes')->nullable();
            $table->timestamps();
            $table->index(['room_id', 'status']);
        });

        Schema::create('room_maintenance_requests', function (Blueprint $table) {
            $table->id();
            $table->foreignId('room_id')->constrained('rooms')->cascadeOnDelete();
            $table->foreignId('equipment_item_id')->nullable()->constrained('room_equipment_items')->nullOnDelete();
            $table->foreignId('requester_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('responsible_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('title', 180);
            $table->text('description')->nullable();
            $table->string('priority', 20)->default('normal');
            $table->string('status', 20)->default('open');
            $table->boolean('room_was_active')->default(true);
            $table->timestamp('resolved_at')->nullable();
            $table->timestamps();
            $table->index(['room_id', 'status']);
            $table->index(['responsible_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('room_maintenance_requests');
        Schema::dropIfExists('room_equipment_items');
    }
};
