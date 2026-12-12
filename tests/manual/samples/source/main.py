"""色分けの確認用(Python)"""
from dataclasses import dataclass


@dataclass
class Point:
    x: float
    y: float

    def norm(self) -> float:
        return (self.x**2 + self.y**2) ** 0.5


if __name__ == "__main__":
    print(Point(3, 4).norm())  # 5.0
