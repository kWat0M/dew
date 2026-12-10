import { describe, expect, it } from 'vitest';
import { isTextPath, textToMarkdown } from './text';

describe('テキストの表示(21.6)', () => {
  it('拡張子と .env で決める', () => {
    expect(['/a/run.log', '/a/x.TXT', '/a/c.yml', '/a/.env', '/a/p.toml'].map(isTextPath)).toEqual([true, true, true, true, true]);
    expect(['/a/x.md', '/a/x.csv', '/a/Makefile', '/a/env'].map(isTextPath)).toEqual([false, false, false, false]);
  });
  it('JSON は整形し、色分けの言語を付ける。壊れた JSON はそのまま', () => {
    expect(textToMarkdown('/a/s.json', '{"a":[1,2]}')).toBe('```json\n{\n  "a": [\n    1,\n    2\n  ]\n}\n```\n');
    expect(textToMarkdown('/a/s.json', '{"a":')).toBe('```json\n{"a":\n```\n');
    expect(textToMarkdown('/a/c.yaml', 'a: 1\n')).toBe('```yaml\na: 1\n```\n');
  });
  it('本文の ``` で閉じない', () => {
    expect(textToMarkdown('/a/n.txt', 'x\n```\ny')).toBe('````\nx\n```\ny\n````\n');
  });
});
