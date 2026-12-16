import * as path from 'path';
import Mocha from 'mocha';

// Mocha stays on 10.x: from 11 on it loads its own ES modules with require(), which the extension host of the
// lowest VS Code this extension supports (1.94, Node 20) cannot do.
export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', timeout: 60_000, color: false });
  mocha.addFile(path.resolve(__dirname, process.env.ATRIO_VSCODE_TEST_SUITE === 'idle' ? 'idle.test.js' : 'panel.test.js'));
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures ? reject(new Error(`${failures} integration test(s) failed`)) : resolve()));
  });
}
