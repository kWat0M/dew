// 色分けの確認用(Rust)
pub fn fib(n: u32) -> u64 {
    match n {
        0 => 0,
        1 => 1,
        _ => fib(n - 1) + fib(n - 2),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn small() {
        assert_eq!(super::fib(10), 55);
    }
}
