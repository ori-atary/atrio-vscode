import * as path from 'path';
import type MochaType from 'mocha';

// Mocha 12 is an ES module. This file is compiled to CommonJS, where TypeScript would turn import() into require(),
// which cannot load it, so the import is made at run time.
const importModule = new Function('m', 'return import(m)') as (m: string) => Promise<{ default: typeof MochaType }>;

export async function run(): Promise<void> {
  const { default: Mocha } = await importModule('mocha');
  const mocha = new Mocha({ ui: 'tdd', timeout: 60_000, color: false });
  mocha.addFile(path.resolve(__dirname, 'panel.test.js'));
  // panel.test.js is CommonJS and uses the globals that the tdd interface sets up.
  await mocha.loadFilesAsync();
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures ? reject(new Error(`${failures} integration test(s) failed`)) : resolve()));
  });
}
