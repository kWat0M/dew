# 人が見て確かめるための見本

`docs/manual/*-check.md` の手順で開くファイル。自動テストの素材(`tests/fixtures/`、`scripts/gen-fixtures.sh` で作る)とは別に、リポジトリに入れておく。

| ディレクトリ | 中身 | 手順 |
|---|---|---|
| `slides/` | スライド用 Markdown(`slides.md`)、キャンバスに広げる見本(`canvas.md`)、スライド用でない Markdown(`not-slide.md`)、図 | `docs/manual/slides-check.md` の 5・13・14・19 |
| `source/` | 色分けするソースコード(`.py` `.ts` `.rs` `.sh` `Makefile` `compose.yaml`)と、色分けしないもの(`Dockerfile` `.dockerignore` `.gitignore` `CMakeLists.txt` `memo.txt`) | 同 16 |
| `html/` | 描いて出す HTML(`static.html` と `style.css`)、JS で動く HTML(`scripts.html`) | 同 17・18 |
