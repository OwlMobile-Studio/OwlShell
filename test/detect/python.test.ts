import { test } from "node:test";
import assert from "node:assert/strict";
import { pythonDetector, findApp } from "../../app/run/detect/python.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

const entries = async (...folders: string[]) => (await pythonDetector.detect(fsContext(...folders))).map(toRunJsonEntry);
const py = (name: string, command: string) => ({ name, type: 'python', command });
const plain = (name: string, command: string) => ({ name, command });
// Windows has python and no python3, and its shell joins commands with ;.
const python = process.platform === 'win32' ? 'python' : 'python3';
const and = process.platform === 'win32' ? ';' : ' &&';

test('uv + FastAPI: project scripts, uvicorn, python -m, pytest, __main__ files; tests and .venv skipped', async () => {
  assert.deepEqual(await entries('py-uv-fastapi'), [
    plain('shop-cli', 'uv run shop-cli'),
    py('uvicorn app.main:app', 'uv run uvicorn app.main:app --reload'),
    py('python -m mytool', 'uv run python -m mytool'),
    py('pytest', 'uv run pytest'),
    py('scripts/seed.py', 'uv run python scripts/seed.py'),
]);
});

test('Django with a .venv: manage.py commands through the venv python', { skip: process.platform === 'win32' && 'the .venv here is a Linux one, with bin/python' }, async () => {
  assert.deepEqual(await entries('py-django-venv'), [
    py('django runserver', '.venv/bin/python manage.py runserver'),
    py('django migrate', '.venv/bin/python manage.py migrate'),
    py('django makemigrations', '.venv/bin/python manage.py makemigrations'),
    py('django test', '.venv/bin/python manage.py test'),
    py('django shell', '.venv/bin/python manage.py shell'),
    py('pytest', '.venv/bin/python -m pytest'),
]);
});

test('poetry + Flask: poetry scripts (string and inline table), flask app, package __main__', async () => {
  assert.deepEqual(await entries('py-poetry-flask'), [
    plain('serve', 'poetry run serve'),
    plain('db-reset', 'poetry run db-reset'),
    py('flask app:app', 'poetry run flask --app app:app run --debug'),
    py('python -m pkg', 'poetry run python -m pkg'),
]);
});

test('pipenv: Pipfile scripts and a main file', async () => {
  assert.deepEqual(await entries('py-pipenv'), [
    plain('start', 'pipenv run start'),
    plain('lint', 'pipenv run lint'),
    py('main.py', 'pipenv run python main.py'),
]);
});

test('pdm: scripts in string, {cmd} and sub-table form; pre_ hooks and "_" settings skipped', async () => {
  const found = await pythonDetector.detect(fsContext('py-pdm'));
  assert.deepEqual(found.filter(d => d.id.includes('#pdm:')).map(d => [d.name, d.command, d.detail]), [
    ['start', 'pdm run start', 'flask run -p 54321'],
    ['test', 'pdm run test', 'pytest -x'],
    ['lint', 'pdm run lint', 'ruff check . && ruff format --check .'],
]);
});

test('loose .py files at the root: system python, only files with a __main__ guard', async () => {
  assert.deepEqual(await entries('py-loose'), [py('hello.py', `${python} hello.py`)]);
});

test('src layout: uvicorn --app-dir, python -m from src', async () => {
  assert.deepEqual(await entries('py-src-layout'), [
    py('uvicorn main:app', `${python} -m uvicorn main:app --reload --app-dir src`),
    plain('python -m svc', `cd src${and} ${python} -m svc`),
]);
});

test('no Python project: nothing', async () => {
  assert.deepEqual(await entries('npm-yarn'), []);
});

test('findApp', () => {
  assert.deepEqual(findApp('import fastapi\napi: FastAPI = fastapi.FastAPI()\n'), { kind: 'fastapi', variable: 'api' });
  assert.deepEqual(findApp('server = Flask(__name__)'), { kind: 'flask', variable: 'server' });
  assert.deepEqual(findApp('from flask import Flask\ndef create_app():\n    return Flask(__name__)'), { kind: 'flask', variable: 'create_app()' });
  assert.equal(findApp('# app = FastAPI()'), undefined);
});
