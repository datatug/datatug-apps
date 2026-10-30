/** Private browser-test assets; never modify the deployable package. */
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
export async function safariFixturePackage(source) {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'querydock-safari-')),
  );
  try {
    await cp(source, root, { recursive: true });
    const directory = join(root, 'assets/_querydock/__browser_test__');
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, 'child.mjs'),
      "postMessage('child-ready');",
    );
    await writeFile(
      join(directory, 'control.mjs'),
      "onmessage=()=>{const child=new Worker('./child.mjs',{type:'module'});child.onmessage=()=>{child.terminate();postMessage('child-ready');};};",
    );
    const output = await build({
      stdin: {
        contents: `import {sealNestedWorkers} from './libs/querydock/src/lib/analytics/worker-network.ts';
          sealNestedWorkers(globalThis);
          onmessage=()=>{const result={};for(const name of ['Worker','SharedWorker']) {
            let blocked=false, immutable=false;
            try {new globalThis[name]('./child.mjs',{type:'module'});}catch(error){blocked=error.message==='Nested workers are unavailable in the database engine.';}
            try {Object.defineProperty(globalThis,name,{value:()=>{}});}catch{immutable=true;}
            result[name]={blocked,immutable,assignable:Reflect.set(globalThis,name,()=>{})};
          }postMessage(result);};`,
        resolveDir: resolve('.'),
      },
      bundle: true,
      platform: 'browser',
      format: 'esm',
      write: false,
    });
    await writeFile(
      join(directory, 'sealed.mjs'),
      output.outputFiles[0].contents,
    );
    return {
      directory: root,
      dispose: () => rm(root, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
