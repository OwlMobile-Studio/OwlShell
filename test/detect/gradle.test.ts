import { test } from "node:test";
import assert from "node:assert/strict";
import { gradleDetector, includedProjects } from "../../app/run/detect/gradle.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

// The wrapper is the script that the platform runs.
const gradlew = process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew';
const entries = async (f: string) => (await gradleDetector.detect(fsContext(f))).map(toRunJsonEntry);

test('Kotlin DSL Spring Boot app with the wrapper', async () => {
  assert.deepEqual(await entries('gradle-spring'), [
    { name: 'bootRun', type: 'gradle', command: `${gradlew} bootRun` },
    { name: 'build', command: `${gradlew} build` },
    { name: 'test', type: 'gradle', command: `${gradlew} test` },
]);
});

test('multi-project: subproject run tasks; apply false, buildSrc, includeBuild and libraries skipped; no wrapper', async () => {
  assert.deepEqual(await entries('gradle-multi'), [
    { name: ':app:run', type: 'gradle', command: 'gradle :app:run' },
    { name: ':services:api:bootRun', type: 'gradle', command: 'gradle :services:api:bootRun' },
    { name: 'build', command: 'gradle build' },
    { name: 'test', type: 'gradle', command: 'gradle test' },
]);
});

test('Android app via version catalog alias: installDebug, not debuggable', async () => {
  assert.deepEqual(await entries('gradle-android'), [
    { name: ':app:installDebug', command: `${gradlew} :app:installDebug` },
    { name: 'build', command: `${gradlew} build` },
    { name: 'test', type: 'gradle', command: `${gradlew} test` },
]);
});

test('includedProjects: Groovy and Kotlin forms, comments, includeBuild ignored', () => {
  const settings = `include ':a', "b:c"\n// include ':x'\n/* include(":y") */\ninclude(\n  ":d",\n  ":e"\n)\nincludeBuild("tools")\n`;
  assert.deepEqual(includedProjects(settings), [':a', ':b:c', ':d', ':e']);
});
