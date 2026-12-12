import { expect, test } from 'vitest';
import { gridText, neighbor, parseGrid, tile } from './layout';

test('2つは左右、4つは 2x2', () => {
  const two = tile(2, 1000, 600);
  expect(two[0]!.y).toBe(two[1]!.y);
  expect(two[1]!.x).toBeGreaterThan(two[0]!.x);
  const four = tile(4, 1000, 600);
  expect(new Set(four.map((r) => r.x)).size).toBe(2);
  expect(new Set(four.map((r) => r.y)).size).toBe(2);
});

test('方向の隣', () => {
  const r = tile(4, 1000, 600); // 0 1 / 2 3
  expect(neighbor(r, 0, 'l')).toBe(1);
  expect(neighbor(r, 0, 'j')).toBe(2);
  expect(neighbor(r, 3, 'k')).toBe(1);
  expect(neighbor(r, 3, 'h')).toBe(2);
  expect(neighbor(r, 0, 'h')).toBeNull();
});

test('列と行の数を決めたタイル', () => {
  const row = tile(3, 1000, 600, { cols: 3, rows: 1 });
  expect(new Set(row.map((r) => r.y)).size).toBe(1);
  expect(row[2]!.x).toBeGreaterThan(row[1]!.x);
  // マスより多ければ、列の数を保って行を増やす
  const more = tile(4, 1000, 600, { cols: 3, rows: 1 });
  expect(new Set(more.map((r) => r.y)).size).toBe(2);
  expect(more[3]!.x).toBe(more[0]!.x);
  // マスより少なくても、決めた大きさのマスに置く
  const fewer = tile(2, 1000, 600, { cols: 3, rows: 1 });
  expect(fewer[0]!.w).toBeCloseTo(row[0]!.w);
  // 行だけ: 1行に全部
  expect(new Set(tile(4, 1000, 600, { rows: 1 }).map((r) => r.y)).size).toBe(1);
  // 列だけ: 1列に全部
  expect(new Set(tile(3, 1000, 600, { cols: 1 }).map((r) => r.x)).size).toBe(1);
});

test('列 x 行の書き方', () => {
  expect(parseGrid('3x1')).toEqual({ cols: 3, rows: 1 });
  expect(parseGrid(' 2 × 2 ')).toEqual({ cols: 2, rows: 2 });
  expect(parseGrid('3x')).toEqual({ cols: 3 });
  expect(parseGrid('x2')).toEqual({ rows: 2 });
  expect(parseGrid('x')).toEqual({});
  expect(parseGrid('0x1')).toBeNull();
  expect(parseGrid('13x1')).toBeNull();
  expect(parseGrid('abc')).toBeNull();
  expect(gridText({ cols: 3, rows: 1 })).toBe('3x1');
  expect(gridText({ rows: 2 })).toBe('x2');
  expect(gridText({})).toBe('');
});
