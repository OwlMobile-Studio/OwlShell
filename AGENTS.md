# Repository instructions

## Code

- New code is TypeScript, in `app/` and in `test/`. The only JavaScript there is `main.js`, `preload.js`, `askpass/helper.js` and `emoji-data.js`; see docs/architecture.md for why.
- Write out the file ending in an import: `./x.ts`.
- Code of the window goes in the folder of its feature, `app/renderer/src/features/<name>/`, and its state in `store/` there. Only what several features use goes in `shared/`. See docs/architecture.md.
- No `any` to make an error go away. What comes from outside, such as a settings file or a server, is `unknown` until code has looked at it.
- Before a commit, run `npm run typecheck` and `npm test`. Both must be clean.

## Git commits

Do not create, amend, or otherwise modify a Git commit unless the user explicitly asks for a commit operation.

## Git Commit Rules

- Use clear, concise, descriptive commit messages.
- Include a descriptive commit body when the changes are non-trivial
- Use the imperative mood: `add:`, `fix:`, `update:`, `remove:`, `refactor:`, `agent:`, `feat:`, `chore:`,`docs:`.
- Do not use vague messages such as `update`, `fix stuff`, `changes`, or `WIP`.
- Do not mention AI, Codex, Claude, ChatGPT, or automated generation in commit messages.
- Do not add `Co-authored-by` or similar AI attribution unless explicitly requested.
