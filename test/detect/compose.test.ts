import { test } from "node:test";
import assert from "node:assert/strict";
import { composeDetector, composeServices } from "../../app/run/detect/compose.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

test('compose: default file, variants with -f, nested stacks; override files not offered', async () => {
  const found = await composeDetector.detect(fsContext('compose-app'));
  assert.deepEqual(found.map(toRunJsonEntry), [
    { name: 'compose up', command: 'docker compose up' },
    { name: 'compose up web', command: 'docker compose up web' },
    { name: 'compose up db', command: 'docker compose up db' },
    { name: 'compose up cache', command: 'docker compose up cache' },
    { name: 'compose up --build', command: 'docker compose up --build' },
    { name: 'compose down', command: 'docker compose down' },
    { name: 'compose dev up', command: 'docker compose -f docker-compose.dev.yml up' },
    { name: 'compose dev up api', command: 'docker compose -f docker-compose.dev.yml up api' },
    { name: 'compose dev up --build', command: 'docker compose -f docker-compose.dev.yml up --build' },
    { name: 'compose dev down', command: 'docker compose -f docker-compose.dev.yml down' },
    { name: 'compose up (infra)', command: 'docker compose up', cwd: '${workspaceFolder}/infra' },
    { name: 'compose up grafana (infra)', command: 'docker compose up grafana', cwd: '${workspaceFolder}/infra' },
    { name: 'compose up --build (infra)', command: 'docker compose up --build', cwd: '${workspaceFolder}/infra' },
    { name: 'compose down (infra)', command: 'docker compose down', cwd: '${workspaceFolder}/infra' },
]);
  assert.deepEqual(found.filter(d => d.id.includes('#up:')).map(d => d.detail), [
    'build: .', 'postgres:16', 'redis:7-alpine', 'build', 'grafana/grafana',
]);
});

test('compose file without services: nothing', async () => {
  assert.deepEqual(await composeDetector.detect(fsContext('compose-none')), []);
});

test('composeServices: indentation, comments, quoted names, stops at the next top-level key', () => {
  const yaml = 'version: "3"\nservices:\n\n    a:\n        image: x\n    # c\n    b: {}\nnetworks:\n    n: {}\n';
  assert.deepEqual(composeServices(yaml), [{ name: 'a', detail: 'x' }, { name: 'b', detail: '' }]);
});
