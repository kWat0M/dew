import { describe, expect, it } from 'vitest';
import { hasSource, isTextPath, textToMarkdown } from './text';

describe('テキストの表示(21.6)', () => {
  it('拡張子と .env で決める', () => {
    expect(['/a/run.log', '/a/x.TXT', '/a/c.yml', '/a/.env', '/a/p.toml'].map(isTextPath)).toEqual([true, true, true, true, true]);
    expect(['/a/x.md', '/a/x.csv', '/a/Dockerfile', '/a/env'].map(isTextPath)).toEqual([false, false, false, false]);
    expect(['/a/main.py', '/a/lib.RS', '/a/App.tsx', '/a/Makefile', '/a/index.html'].map(isTextPath)).toEqual([true, true, true, true, true]);
  });
  it('JSON は整形し、色分けの言語を付ける。壊れた JSON はそのまま', () => {
    expect(textToMarkdown('/a/s.json', '{"a":[1,2]}')).toBe('```json\n{\n  "a": [\n    1,\n    2\n  ]\n}\n```\n');
    expect(textToMarkdown('/a/s.json', '{"a":')).toBe('```json\n{"a":\n```\n');
    expect(textToMarkdown('/a/c.yaml', 'a: 1\n')).toBe('```yaml\na: 1\n```\n');
  });
  it('ソースコードは言語を付け、Markdown のソースは lang で渡す', () => {
    expect(textToMarkdown('/a/main.py', 'x = 1\n')).toBe('```python\nx = 1\n```\n');
    expect(textToMarkdown('/a/Makefile', 'all:\n')).toBe('```makefile\nall:\n```\n');
    expect(textToMarkdown('/a/i.html', '<p>a</p>')).toBe('```xml\n<p>a</p>\n```\n');
    expect(textToMarkdown('/a/r.md', '# A', 'markdown')).toBe('```markdown\n# A\n```\n');
    expect(['/a/r.md', '/a/i.HTM', '/a/x.py'].map(hasSource)).toEqual([true, true, false]);
  });
  it('本文の ``` で閉じない', () => {
    expect(textToMarkdown('/a/n.txt', 'x\n```\ny')).toBe('````\nx\n```\ny\n````\n');
  });
});
