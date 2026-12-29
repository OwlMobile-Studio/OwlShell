import { test } from "node:test";
import assert from "node:assert/strict";
import { mavenDetector, moduleNames } from "../../app/run/detect/maven.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

// The wrapper is the script that the platform runs.
const mvnw = process.platform === 'win32' ? '.\\mvnw.cmd' : './mvnw';
const entries = async (f: string) => (await mavenDetector.detect(fsContext(f))).map(toRunJsonEntry);
const common = (mvn: string) => [
  { name: 'package', command: `${mvn} package` },
  { name: 'test', type: 'maven', command: `${mvn} test` },
];

test('Spring Boot app with the wrapper', async () => {
  assert.deepEqual(await entries('maven-spring'), [
    { name: 'spring-boot:run', type: 'maven', command: `${mvnw} spring-boot:run` },
    ...common(mvnw),
]);
});

test('Spring Boot through the starter parent, plugin not declared', async () => {
  assert.deepEqual(await entries('maven-boot-parent'), [
    { name: 'spring-boot:run', type: 'maven', command: 'mvn spring-boot:run' },
    ...common('mvn'),
]);
});

test('multi-module: -pl per module; pluginManagement, profiles, pom packaging and commented modules skipped', async () => {
  assert.deepEqual(await entries('maven-multi'), [
    { name: 'spring-boot:run [app]', type: 'maven', command: 'mvn -pl app spring-boot:run' },
    { name: 'exec:java [services/api]', type: 'maven', command: 'mvn -pl services/api exec:java' },
    ...common('mvn'),
]);
});

test('Quarkus', async () => {
  assert.deepEqual(await entries('maven-quarkus'), [{ name: 'quarkus:dev', type: 'maven', command: 'mvn quarkus:dev' }, ...common('mvn')]);
});

test('moduleNames', () => {
  assert.deepEqual(moduleNames('<modules><module> a </module><module>b/pom.xml</module><module>c/</module></modules>'), ['a', 'b', 'c']);
});
