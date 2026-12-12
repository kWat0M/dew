# 色分けに対応していない形式の確認用(色なしで開き、下部のバーに知らせが出る)
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
CMD ["./run.sh"]
