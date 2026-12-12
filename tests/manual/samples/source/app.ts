// 色分けの確認用(TypeScript。.ts でも動画ではなく TypeScript として開く)
type User = { id: number; name: string };

export function greet(user: User): string {
  return `こんにちは、${user.name}さん`;
}

const answer: number = 42;
console.log(greet({ id: answer, name: 'dew' }));
