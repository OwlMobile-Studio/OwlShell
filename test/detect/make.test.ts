import { test } from "node:test";
import assert from "node:assert/strict";
import { makeDetector, makeTargets } from "../../app/run/detect/make.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

test('Makefile: phony first, help comments, default target; variables, patterns, files and define blocks skipped', async () => {
  const found = await makeDetector.detect(fsContext('make-basic'));
  assert.deepEqual(found.map(toRunJsonEntry), [
    { name: 'make all', command: 'make all' },
    { name: 'make build', command: 'make build' },
    { name: 'make test', command: 'make test' },
    { name: 'make lint', command: 'make lint' },
    { name: 'make clean', command: 'make clean' },
    { name: 'make run', command: 'make run' },
    { name: 'make dev', command: 'make dev' },
    { name: 'make html (docs)', command: 'make html', cwd: '${workspaceFolder}/docs' },
]);
  assert.deepEqual(found.slice(0, 3).map(d => d.detail), ['Build and test · default target', 'Compile the binary', 'Run the tests']);
});

test('makeTargets: non-phony plain targets after phony ones; file-like targets only when phony', () => {
  const mk = 'setup:\n\tnpm i\n.PHONY: deploy docs/build\ndeploy:\n\t./deploy.sh\ndocs/build:\n\tmkdocs\nout.txt:\n\techo > $@\n';
  assert.deepEqual(makeTargets(mk).map(t => t.name), ['deploy', 'docs/build', 'setup']);
  assert.equal(makeTargets(mk).find(t => t.name === 'setup')?.isDefault, true);
});
