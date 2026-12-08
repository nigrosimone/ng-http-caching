/**
 * Checks that the built library still works with the oldest Angular it declares support for.
 *
 * The workspace builds and tests with the latest Angular only, so nothing else notices when the
 * library starts to rely on a newer API. A newer API in the main entry point breaks every
 * consumer on an older Angular.
 *
 * Each entry point has its own minimum (see ENTRIES). For each one, exactly that Angular is
 * installed in a temporary folder, together with the library packed out of `dist/` with
 * `npm pack`, as a consumer would get it. Then:
 *   1. runtime:
 *      - the Angular linker of that version links the bundles: it refuses a declaration whose
 *        `minVersion` is newer than itself;
 *      - esbuild bundles the entry point against that Angular: it fails on an import the old
 *        Angular does not export (e.g. `DestroyRef`);
 *      - Node loads the result, which runs the definitions against the old runtime;
 *   2. types: `ngc` of that version, with its own TypeScript, without `skipLibCheck` and with the
 *      `moduleResolution` of a new project of that version, compiles the entry's fixture in
 *      `min-angular/`. Its `@ts-expect-error` lines prove that the library types are really
 *      checked, and not read as `any`.
 *
 * Usage (after `npm run build ng-http-caching`):
 *   node .github/scripts/check-min-angular.mjs
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const LIB = 'ng-http-caching';
const ROOT = resolve(import.meta.dirname, '../..');
const LIB_MANIFEST = join(ROOT, `projects/${LIB}/package.json`);
const DIST = join(ROOT, `dist/${LIB}`);
const FIXTURES = join(import.meta.dirname, 'min-angular');

const peers = JSON.parse(readFileSync(LIB_MANIFEST, 'utf8')).peerDependencies ?? {};
const minimumOf = (name) => /^>=\s*(\d+\.\d+\.\d+)$/.exec(peers[name] ?? '')?.[1];
const minimum = minimumOf('@angular/core');
const ngSimpleState = minimumOf('ng-simple-state');
if (!minimum || minimumOf('@angular/common') !== minimum || !ngSimpleState) {
  console.error(
    '::error::the @angular/core, @angular/common and ng-simple-state peer dependencies must ' +
      'be ">=x.y.z", the same for the two Angular ones',
  );
  process.exit(1);
}

// Minimum Angular of each entry point, also written in the README. The secondary entries need
// `moduleResolution: "bundler"` to find their types, the default of new projects from 18.
// rxjs 7.4.0 (the oldest Angular 15 accepts) has no `types` export, so no types with "bundler".
const ENTRIES = [
  {
    entry: LIB,
    bundle: `${LIB}.mjs`,
    angular: minimum,
    moduleResolution: 'node',
    rxjs: '7.4.0',
    fixture: 'app.ts',
  },
  {
    entry: `${LIB}/cashew`,
    bundle: `${LIB}-cashew.mjs`,
    angular: '18.0.0',
    moduleResolution: 'bundler',
    rxjs: '7.8.0',
    fixture: 'cashew.ts',
  },
  {
    entry: `${LIB}/ng-simple-state`,
    bundle: `${LIB}-ng-simple-state.mjs`,
    angular: '19.0.0',
    moduleResolution: 'bundler',
    rxjs: '7.8.0',
    fixture: 'ng-simple-state.ts',
    packages: [`ng-simple-state@${ngSimpleState}`],
  },
];

if (!existsSync(join(DIST, 'package.json'))) {
  console.error(`::error::no package in ${DIST}: run "npm run build ${LIB}" first`);
  process.exit(1);
}
const bundles = readdirSync(join(DIST, 'fesm2022')).filter((file) => file.endsWith('.mjs'));
const unchecked = bundles.filter((bundle) => !ENTRIES.some((e) => e.bundle === bundle));
if (unchecked.length > 0) {
  console.error(`::error::no minimum Angular in ENTRIES for ${unchecked.join(', ')}`);
  process.exit(1);
}

// a failed check does not exit at once: the temporary folder is still removed, and the other
// checks still run, so a single run reports everything that is wrong
const failed = (message) => {
  console.error(`::error::${message}`);
  process.exitCode = 1;
};

// every tool runs as a JS file under this Node: on Windows `npm` and `.bin/*` are `.cmd` files,
// which spawnSync can not run without a shell
const node = process.execPath;
const npmCli = process.env.npm_execpath ?? join(node, '..', 'node_modules/npm/bin/npm-cli.js');

const LINK = `import { readFileSync, writeFileSync } from 'node:fs';
import { transformAsync } from '@babel/core';
import { ConsoleLogger, LogLevel, NodeJSFileSystem } from '@angular/compiler-cli';
import { createEs2015LinkerPlugin } from '@angular/compiler-cli/linker/babel';

for (const file of process.argv.slice(2)) {
  const linker = createEs2015LinkerPlugin({
    fileSystem: new NodeJSFileSystem(),
    logger: new ConsoleLogger(LogLevel.warn),
    linkerJitMode: false,
  });
  const { code } = await transformAsync(readFileSync(file, 'utf8'), {
    filename: file,
    plugins: [linker],
  });
  writeFileSync(file, code);
}
`;

for (const entry of ENTRIES) {
  checkEntry(entry);
}

function checkEntry({ entry, bundle, angular, moduleResolution, rxjs, fixture, packages = [] }) {
  const work = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), `${LIB}-min-angular-`));
  const run = (command, args) => {
    const result = spawnSync(command, args, { cwd: work, encoding: 'utf8' });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error?.message ?? ''}`;
    return { ok: result.status === 0, output: output.trim() };
  };
  const npm = (args) => run(node, [npmCli, ...args]);
  const bin = (pkg, name) => {
    const dir = join(work, 'node_modules', pkg);
    const { bin } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return join(dir, typeof bin === 'string' ? bin : bin[name]);
  };
  const fail = (message) =>
    failed(
      `${entry} does not work with Angular ${angular}: ${message}. ` +
        'Avoid the newer API, or raise its minimum in a new major.',
    );

  try {
    console.log(`\n${entry}: installing Angular ${angular}, its minimum`);
    writeFileSync(join(work, 'package.json'), '{ "private": true, "type": "module" }\n');
    const packed = npm(['pack', DIST, '--pack-destination', work, '--silent']);
    if (!packed.ok) throw new Error(`npm pack failed:\n${packed.output}`);
    const installed = npm([
      'install',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--loglevel=error',
      `@angular/core@${angular}`,
      `@angular/common@${angular}`,
      `@angular/compiler@${angular}`,
      `@angular/compiler-cli@${angular}`,
      `rxjs@${rxjs}`,
      ...packages,
      '@babel/core@7',
      'esbuild',
      join(work, packed.output.split('\n').pop()),
    ]);
    if (!installed.ok) throw new Error(`npm install failed:\n${installed.output}`);

    writeFileSync(join(work, 'link.mjs'), LINK);
    // the partially compiled packages, linked in place as a consumer's build would: the
    // library, @angular/common and the extra packages (Node would ask for the JIT compiler)
    const fesm = (pkg) => {
      const dir = join(work, 'node_modules', pkg);
      return readdirSync(dir)
        .filter((sub) => sub.startsWith('fesm'))
        .flatMap((sub) =>
          readdirSync(join(dir, sub))
            .filter((file) => file.endsWith('.mjs'))
            .map((file) => join(dir, sub, file)),
        );
    };
    const deps = ['@angular/common', ...packages.map((pkg) => pkg.replace(/(.)@.*$/, '$1'))];
    const depsLinked = run(node, ['link.mjs', ...deps.flatMap(fesm)]);
    if (!depsLinked.ok) throw new Error(`cannot link ${deps.join(', ')}:\n${depsLinked.output}`);
    checkRuntime();
    checkTypes();
  } catch (error) {
    failed(`${entry}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  function checkRuntime() {
    // the main bundle too: a secondary entry imports it
    const lib = join(work, `node_modules/${LIB}/fesm2022`);
    const files = [...new Set([`${LIB}.mjs`, bundle])].map((file) => join(lib, file));
    const steps = [
      ['the Angular linker', ['link.mjs', ...files]],
      [
        'esbuild',
        [
          bin('esbuild', 'esbuild'),
          'entry.mjs',
          '--bundle',
          '--platform=node',
          '--format=esm',
          '--log-level=error',
          '--outfile=out.mjs',
        ],
      ],
      ['Node', ['out.mjs']],
    ];
    writeFileSync(
      join(work, 'entry.mjs'),
      `import * as lib from '${entry}';\nconsole.log(Object.keys(lib).sort().join(', '));\n`,
    );
    for (const [name, args] of steps) {
      const result = run(node, args);
      if (!result.ok) {
        console.error(result.output);
        fail(`${name} failed (see above)`);
        return;
      }
      if (name === 'Node') {
        console.log(
          `✔ runtime: links, bundles and loads with Angular ${angular}: ${result.output}`,
        );
      }
    }
  }

  function checkTypes() {
    const typescript = JSON.parse(
      readFileSync(join(work, 'node_modules/typescript/package.json'), 'utf8'),
    ).version;
    mkdirSync(join(work, 'src'));
    cpSync(join(FIXTURES, fixture), join(work, 'src', fixture));
    writeFileSync(
      join(work, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ES2022',
          moduleResolution,
          lib: ['ES2022', 'dom'],
          strict: true,
          experimentalDecorators: true,
          // the library's own .d.ts files are what this checks
          skipLibCheck: false,
          noEmit: true,
          pretty: false,
        },
        angularCompilerOptions: { strictTemplates: true, strictInjectionParameters: true },
        files: [`src/${fixture}`],
      }),
    );
    const result = run(node, [bin('@angular/compiler-cli', 'ngc'), '-p', 'tsconfig.json']);
    if (result.ok) {
      console.log(`✔ types: ${fixture} compiles with ngc ${angular} and TypeScript ${typescript}`);
    } else {
      console.error(result.output);
      fail(`${fixture} does not compile with ngc ${angular} and TypeScript ${typescript}`);
    }
  }
}
