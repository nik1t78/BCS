<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('bot_agent_events', function (Blueprint $table) {
            $table->id();
            $table->string('agent_id', 64);
            $table->unsignedBigInteger('event_id');
            $table->string('type', 60);
            $table->string('message', 300);
            $table->timestamp('occurred_at')->nullable();
            $table->timestamps();
            $table->unique(['agent_id', 'event_id']);
            $table->index('occurred_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('bot_agent_events');
    }
};
