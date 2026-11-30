<?php

namespace App\\Console\\Commands;

use App\\Models\\User;
use Illuminate\\Console\\Command;
use Illuminate\\Support\\Str;

class BootstrapAdmin extends Command
{
    protected $signature = 'vks:admin-bootstrap';

    protected $description = 'Create the first administrator with a unique, interactively entered password';

    public function handle(): int
    {
        if (User::query()->where('role', 'admin')->exists()) {
            $this->error('An administrator account already exists. This command never resets or replaces existing accounts.');
            return self::FAILURE;
        }

        $name = trim((string) $this->ask('Administrator full name'));
        $login = Str::lower(trim((string) $this->ask('Unique login')));

        if ($name === '' || $login === '' || !preg_match('/^[a-z0-9._-]{3,64}$/', $login)) {
            $this->error('Name is required. Login must be 3-64 characters: a-z, 0-9, dot, underscore or hyphen.');
            return self::INVALID;
        }

        if (User::query()->whereRaw('LOWER(login) = ?', [$login])->exists()) {
            $this->error('This login is already in use.');
            return self::FAILURE;
        }

        $password = (string) $this->secret('Set a unique password (at least 16 characters)');
        $confirmation = (string) $this->secret('Repeat the password');

        if (strlen($password) < 16 || !hash_equals($password, $confirmation)) {
            $this->error('Password confirmation failed or the password is shorter than 16 characters. No account was created.');
            return self::FAILURE;
        }

        User::query()->create([
            'name' => $name,
            'login' => $login,
            'password' => $password,
            'role' => 'admin',
            'is_active' => true,
            'must_change_password' => true,
        ]);

        $this->info('Administrator created. The password was not printed or stored in project files.');
        return self::SUCCESS;
    }
}
