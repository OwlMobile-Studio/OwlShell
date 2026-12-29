import { test } from "node:test";
import assert from "node:assert/strict";
import { rakeTasks, rubyDetector } from "../../app/run/detect/ruby.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

const entries = async (f: string) => (await rubyDetector.detect(fsContext(f))).map(toRunJsonEntry);

test('Rails: bin/dev, rails commands, rails test; app Rakefile has no tasks of its own', async (t) => {
  if (process.platform === 'win32') return t.skip('binstubs run through ruby on Windows');
  assert.deepEqual(await entries('ruby-rails'), [
    { name: 'bin/dev', command: 'bin/dev' },
    { name: 'rails server', command: 'bin/rails server' },
    { name: 'rails console', command: 'bin/rails console' },
    { name: 'rails db:migrate', command: 'bin/rails db:migrate' },
    { name: 'rails test', command: 'bin/rails test' },
]);
});

test('gem: rspec from the Gemfile, rake tasks with namespaces through bundle exec', async () => {
  assert.deepEqual(await entries('ruby-gem'), [
    { name: 'rspec', command: 'bundle exec rspec' },
    { name: 'rake lint', command: 'bundle exec rake lint' },
    { name: 'rake default', command: 'bundle exec rake default' },
    { name: 'rake db:seed', command: 'bundle exec rake db:seed' },
    { name: 'rake db:data:import', command: 'bundle exec rake db:data:import' },
    { name: 'rake parallel', command: 'bundle exec rake parallel' },
]);
});

test('Rack app', async () => {
  assert.deepEqual(await entries('ruby-rack'), [{ name: 'rackup', command: 'bundle exec rackup' }]);
});

test('rakeTasks: desc, namespaces closed by indentation, string names', () => {
  const rake = 'desc "A"\ntask :a\nnamespace :x do\n  task(:b)\nend\ntask "c:d" do\nend\n';
  assert.deepEqual(rakeTasks(rake), [
    { name: 'a', description: 'A' },
    { name: 'x:b', description: '' },
    { name: 'c:d', description: '' },
]);
});
