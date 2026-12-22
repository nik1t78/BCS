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
        $this->getJson('/api/time?_=12345')
            ->assertOk()
            ->assertJsonPath('echo', 12345)
            ->assertHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
            ->assertHeader('Pragma', 'no-cache');
    }

    public function test_authenticated_user_directory_rejects_guests(): void
    {
        $this->getJson('/api/users')->assertUnauthorized();
    }

    public function test_private_change_stamp_endpoint_rejects_guests(): void
    {
        $this->getJson('/api/meta/stamps')->assertUnauthorized();
    }
}
