import { test } from "node:test";
import assert from "node:assert/strict";
import { dotnetDetector, launchProfiles, readProject } from "../../app/run/detect/dotnet.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

const entries = async (f: string) => (await dotnetDetector.detect(fsContext(f))).map(toRunJsonEntry);

test('solution: web app with launch profiles and watch, worker, tests, solution build/test; libraries and bin/ skipped', async () => {
  assert.deepEqual(await entries('dotnet-sln'), [
    { name: 'Api', type: 'dotnet', command: 'dotnet run --project src/Api/Api.csproj' },
    { name: 'Api: https', type: 'dotnet', command: 'dotnet run --project src/Api/Api.csproj --launch-profile https' },
    { name: 'watch Api', command: 'dotnet watch --project src/Api/Api.csproj' },
    { name: 'Worker', type: 'dotnet', command: 'dotnet run --project src/Worker/Worker.csproj' },
    { name: 'test Api.Tests', type: 'dotnet', command: 'dotnet test tests/Api.Tests/Api.Tests.csproj' },
    { name: 'test Core.Tests', type: 'dotnet', command: 'dotnet test tests/Core.Tests/Core.Tests.csproj' },
    { name: 'build Shop.sln', command: 'dotnet build Shop.sln' },
    { name: 'test Shop.sln', type: 'dotnet', command: 'dotnet test Shop.sln' },
]);
});

test('single console project, multi-targeted: run from its folder with --framework', async () => {
  assert.deepEqual(await entries('dotnet-console'), [
    { name: 'Hello', type: 'dotnet', command: 'dotnet run --framework net8.0' },
    { name: 'build', command: 'dotnet build' },
]);
});

test('readProject', () => {
  const p = readProject('/x/Hello.fsproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFrameworks>net8.0;net9.0</TargetFrameworks><AssemblyName>HelloApp</AssemblyName></PropertyGroup></Project>');
  assert.deepEqual(p, { name: 'Hello', tfm: 'net8.0', multiTarget: true, assemblyName: 'HelloApp', isWeb: false, isRunnable: true, isTest: false });
  assert.equal(readProject('/x/L.csproj', '<Project Sdk="Microsoft.NET.Sdk"><!-- <OutputType>Exe</OutputType> --></Project>').isRunnable, false);
});

test('launchProfiles: only "Project" profiles, comments allowed', () => {
  assert.deepEqual(launchProfiles('{ // c\n "profiles": { "a": {"commandName":"Project"}, "b": {"commandName":"IISExpress"} } }'), ['a']);
  assert.deepEqual(launchProfiles('not json'), []);
});
