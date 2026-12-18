import * as assert from 'assert';
import { bullets, findSection, firstSentence, frontmatter, plain, sections, tables, title } from '../../src/data/markdown';

suite('markdown', () => {
  test('frontmatter reads fields and where the body starts', () => {
    const fm = frontmatter('---\nid: x-1\nclass: fast\n---\n# Title\n');
    assert.strictEqual(fm.fields.id, 'x-1');
    assert.strictEqual(fm.fields.class, 'fast');
    assert.strictEqual(fm.bodyStart, 5);
  });

  test('no frontmatter is an empty set, not an error', () => {
    assert.deepStrictEqual(frontmatter('# Only a title\n').fields, {});
  });

  test('title is the first level-one heading, with its line', () => {
    const t = title('---\na: b\n---\n\n# Brief x: the thing\n## Other\n');
    assert.strictEqual(t?.line, 5);
    assert.match(t?.text ?? '', /Brief x: the thing/);
  });

  test('sections skip headings inside code fences', () => {
    const s = sections('# T\n## One\ntext\n```\n## not a heading\n```\n## Two\nmore\n');
    assert.deepStrictEqual(s.map((x) => x.heading), ['T', 'One', 'Two']);
    assert.ok(findSection('## Lane state\n- a\n', /^Lane states?\b/i));
  });

  test('bullets join their indented continuation lines', () => {
    const s = findSection('## Work\n- first line\n  goes on\n- second\n', /^Work/);
    const b = bullets(s?.body ?? []);
    assert.strictEqual(b.length, 2);
    assert.strictEqual(b[0].text, 'first line goes on');
    assert.strictEqual(b[1].line, 4);
  });

  test('tables read a header, a separator and rows, with escaped pipes', () => {
    const t = tables('| # | P | Item |\n|---|---|---|\n| 1 | P0 | **a \\| b** |\n');
    assert.strictEqual(t.length, 1);
    assert.deepStrictEqual(t[0].header, ['#', 'P', 'Item']);
    assert.strictEqual(t[0].rows[0].cells[2], '**a | b**');
  });

  test('plain strips emphasis, links and code, and cuts long text', () => {
    assert.strictEqual(plain('**Bold** and `code` and [a link](https://example.invalid)'), 'Bold and code and a link');
    assert.ok(plain('x'.repeat(50), 10).length <= 10);
    assert.strictEqual(plain('the page at `<board>/CHARTER.md`, <b>not</b> markup'), 'the page at <board>/CHARTER.md, not markup', 'a placeholder in code stays; a tag outside code goes');
  });

  test('firstSentence stops at the first full stop', () => {
    assert.strictEqual(firstSentence('One thing. Another.'), 'One thing.');
  });
});
