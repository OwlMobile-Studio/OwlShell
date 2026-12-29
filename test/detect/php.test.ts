import { test } from "node:test";
import assert from "node:assert/strict";
import { phpDetector } from "../../app/run/detect/php.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

const entries = async (f: string) => (await phpDetector.detect(fsContext(f))).map(toRunJsonEntry);

test('Laravel: artisan commands, composer scripts without event hooks; vendor/ skipped', async () => {
  assert.deepEqual(await entries('php-laravel'), [
    { name: 'artisan serve', command: 'php artisan serve' },
    { name: 'artisan queue:work', command: 'php artisan queue:work' },
    { name: 'artisan schedule:work', command: 'php artisan schedule:work' },
    { name: 'artisan migrate', command: 'php artisan migrate' },
    { name: 'artisan test', command: 'php artisan test' },
    { name: 'artisan tinker', command: 'php artisan tinker' },
    { name: 'dev', command: 'composer run-script dev' },
    { name: 'lint', command: 'composer run-script lint' },
]);
  const dev = (await phpDetector.detect(fsContext('php-laravel'))).find(d => d.label === 'dev');
  assert.equal(dev?.detail, 'npx concurrently "php artisan serve" "npm run dev"');
});

test('Symfony: symfony serve and the built-in server; auto-scripts skipped; phpunit', async () => {
  assert.deepEqual(await entries('php-symfony'), [
    { name: 'symfony serve', command: 'symfony serve' },
    { name: 'php -S (public)', command: 'php -S localhost:8000 -t public' },
    { name: 'phpunit', command: 'php vendor/bin/phpunit' },
]);
});

test('plain PHP site without composer', async () => {
  assert.deepEqual(await entries('php-plain'), [{ name: 'php -S', command: 'php -S localhost:8000' }]);
});

test('Pest instead of PHPUnit', async () => {
  assert.deepEqual(await entries('php-pest'), [
    { name: 'php -S (public)', command: 'php -S localhost:8000 -t public' },
    { name: 'pest', command: 'php vendor/bin/pest' },
]);
});

test('no PHP project: nothing', async () => {
  assert.deepEqual(await entries('npm-yarn'), []);
});
