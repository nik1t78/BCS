<?php

namespace Tests\Feature;

use Tests\TestCase;

class PublicApiTest extends TestCase
{
    public function test_health_endpoint_returns_ok(): void
    {
        $this->getJson('/api/health')
            ->assertOk()
            ->assertJsonPath('status', 'ok')
            ->assertJsonStructure(['status', 'timestamp', 'version']);
    }

    public function test_time_endpoint_is_not_cacheable_and_echoes_cache_buster(): void
    {
        $response = $this->getJson('/api/time?_=12345');

        $response->assertOk()
            ->assertJsonPath('echo', 12345)
            ->assertHeader('Pragma', 'no-cache');

        $cacheControl = (string) $response->headers->get('Cache-Control');
        $this->assertStringContainsString('no-store', $cacheControl);
        $this->assertStringContainsString('no-cache', $cacheControl);
        $this->assertStringContainsString('max-age=0', $cacheControl);
    }

    public function test_authenticated_user_directory_rejects_guests(): void
    {
        $this->getJson('/api/users')->assertUnauthorized();
    }

    public function test_private_change_stamp_endpoint_rejects_guests(): void
    {
        $this->getJson('/api/meta/stamps')->assertUnauthorized();
    }

    public function test_core_vks_and_admin_endpoints_reject_guests(): void
    {
        $this->getJson('/api/meetings')->assertUnauthorized();
        $this->getJson('/api/notifications')->assertUnauthorized();
        $this->getJson('/api/room-maintenance-requests')->assertUnauthorized();
        $this->getJson('/api/admin/users')->assertUnauthorized();
        $this->getJson('/api/admin/bot-log')->assertUnauthorized();
        $this->getJson('/api/admin/bot-log/stats')->assertUnauthorized();
    }

    public function test_guest_cannot_submit_salutejazz_bot_history(): void
    {
        $this->postJson('/api/admin/bot-log', [
            'action' => 'create',
            'trigger' => 'manual',
            'success' => true,
            'link' => 'https://salutejazz.ru/calls/test',
        ])->assertUnauthorized();
    }
}
