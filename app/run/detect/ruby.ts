import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

const RAILS_COMMANDS = [
  ['server', 'development server'],
  ['console', 'interactive console'],
  ['db:migrate', 'run database migrations'],
];
const MAX_RAKE_TASKS = 40;

export const rubyDetector: Detector = {
  id: 'ruby',
  label: 'Ruby',
  icon: 'ruby',
  markers: ['**/{Gemfile,Rakefile,rakefile,config.ru,.rspec}', '**/bin/{rails,dev}'],

  async detect(ctx) {
    const dirs = new Set<string>();
    for (const name of ['Gemfile', 'Rakefile', 'rakefile']) for (const f of await ctx.findFiles(`**/${name}`)) dirs.add(path.dirname(f));

    const result: Target[] = [];
    const windows = process.platform === 'win32';
    for (const dir of [...dirs].sort(byDepth)) {
      const folder = folderOf(ctx, dir);
      if (!folder) continue;
      const relDir = relDirOf(folder, dir);
      const location = locationOf(ctx, folder, relDir);
      const exists = (rel: string) => ctx.exists(path.join(dir, rel));
      const gemfile = (await ctx.readText(path.join(dir, 'Gemfile'))) ?? '';
      const bundle = gemfile ? 'bundle exec ' : '';
      const isRails = await exists('bin/rails');
      // bin/* scripts are Ruby files; Windows can't run them directly.
      const binstub = (name: string) => (windows ? `ruby bin/${name}` : `bin/${name}`);

      const add = (key: string, label: string, command: string, detail: string) =>
        result.push({
          id: `ruby#${dir}#${key}`,
          name: displayName(label, location),
          label,
          command,
          cwd: dir,
          folder,
          relDir,
          group: `${location || 'root'} · ${isRails ? 'Rails' : gemfile ? 'Bundler' : 'Ruby'}`,
          detail,
        });

      if (isRails) {
        if (await exists('bin/dev')) add('bin/dev', 'bin/dev', binstub('dev'), 'server with asset watchers (Procfile.dev)');
        for (const [cmd, detail] of RAILS_COMMANDS) add(`rails:${cmd}`, `rails ${cmd}`, `${binstub('rails')} ${cmd}`, detail);
      } else if (await exists('config.ru')) {
        add('rackup', 'rackup', `${bundle}rackup`, 'Rack app');
      }

      // Tests: RSpec, else Minitest through rails/rake.
      if ((await exists('.rspec')) || /['"]rspec(-rails)?['"]/.test(gemfile)) {
        add('rspec', 'rspec', `${bundle}rspec`, 'run specs');
      } else if (isRails && (await exists('test'))) {
        add('rails:test', 'rails test', `${binstub('rails')} test`, 'run tests');
      }

      // Rake tasks (Rails apps keep theirs in lib/tasks; their Rakefile only loads the app).
      const rakefile = (await ctx.readText(path.join(dir, 'Rakefile'))) ?? (await ctx.readText(path.join(dir, 'rakefile')));
      if (rakefile) {
        for (const t of rakeTasks(rakefile)) add(`rake:${t.name}`, `rake ${t.name}`, `${bundle}rake ${shellArg(t.name)}`, t.description);
      }
    }
    return result;
  },
};

/** `task :name`, `task name: [:deps]`, `task "a:b"` with `desc "…"` and `namespace :ns do … end` (by indentation). */
export function rakeTasks(text: string): { name: string; description: string }[] {
  const tasks: { name: string; description: string }[] = [];
  const namespaces: { name: string; indent: number }[] = [];
  let desc = '';
  for (const line of text.split(/\r?\n/)) {
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    if (/^end\b/.test(trimmed)) {
      if (namespaces.length && namespaces[namespaces.length - 1].indent === indent) namespaces.pop();
      continue;
    }
    const ns = /^namespace\s*\(?\s*:?["']?([\w:-]+)["']?\s*\)?\s*do\b/.exec(trimmed);
    if (ns) {
      namespaces.push({ name: ns[1], indent });
      continue;
    }
    const d = /^desc\s*\(?\s*["'](.+?)["']/.exec(trimmed);
    if (d) {
      desc = d[1];
      continue;
    }
    const t = /^(?:multi)?task\s*\(?\s*(?::([\w-]+)|["']([\w:-]+)["']|([\w-]+):)/.exec(trimmed);
    if (t) {
      const name = [...namespaces.map(n => n.name), t[1] ?? t[2] ?? t[3]].join(':');
      if (!tasks.some(x => x.name === name)) tasks.push({ name, description: desc });
      desc = '';
    }
  }
  return tasks.slice(0, MAX_RAKE_TASKS);
}
