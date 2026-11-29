#!/usr/bin/env bash
# 打发布包（可复现）：bash tools/pack.sh [输出目录]      # 默认输出到当前目录
#
# 产出：
#   <out>/theme.tar.gz           ← 面板「从 GitHub 更新」只认这个名字
#   <out>/theme.tar.gz.sha256    ← 内容只有 `<64 位哈希>  theme.tar.gz`
#
# 为什么能复现：条目顺序固定（--sort=name）、mtime 归零（--mtime=@0）、
# 属主/属组归零（--owner=0 --group=0 --numeric-owner）、gzip 不写文件名与时间（-n）。
# 同一份源码 + 同一版 GNU tar/gzip 打两次，哈希必须一致。
set -euo pipefail
cd "$(dirname "$0")/.."

# 先构建：src/ → dist/（版本号只在 theme.json 写一次，?v= 由构建注入）
node tools/build.mjs

OUT="${1:-$PWD}"
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)

# ★不能用 `sed ... | head -1`：head 读够一行就退出，sed 收到 SIGPIPE，
#   pipefail 下赋值语句返回 141，set -e 直接把脚本杀掉（实测 exit 141，包根本没打）。
#   改成 sed 自己匹配到就 q。
VER=$(sed -n '/"version":/{s/.*"version": *"\([^"]*\)".*/\1/p;q;}' theme.json)
META=$(sed -n '/name="theme-version"/{s/.*name="theme-version" content="\([^"]*\)".*/\1/p;q;}' dist/index.html)
# ★这两个 grep 是「有就收、没有也算正常」的探测：--include 组合会让其中一个在
# 某些目录结构下一条都匹配不到，返回码 1；在 set -o pipefail 下这会把整条命令判失败，
# 于是 pack.sh 在 VS= 这行就静默 exit 1（实测：包其实已经打好了，但 .sha256 永远不生成）。
# 收尾统一加 `|| true`，只让下面的显式校验决定成败。
# ★这一段必须临时关掉 pipefail：grep 链里任何一环先退出，
#   后面的 grep 就会收到 SIGPIPE，pipefail + set -e 会把它当成整条命令失败，
#   于是 pack.sh 在算版本号这一步静默退出（实测 exit 141，包根本没打）。
set +o pipefail
VS=$( { grep -rhoE "(from|import\() *['\"][^'\"]*\?v=[0-9][0-9.]*" dist --include="*.js" || true ;
        grep -rhoE '(src|"three" *= *")[^"]*\?v=[0-9][0-9.]*' dist/index.html || true ; } \
      | grep -oE '\?v=[0-9][0-9.]*' | sed 's/?v=//' | sort -u | tr '\n' ' ' || true )
set -o pipefail
[ -n "$VER" ] || { echo "!! 读不到 theme.json 的 version"; exit 1; }
[ "$VER" = "$META" ] || { echo "!! theme.json=$VER 与 <meta theme-version>=$META 不一致"; exit 1; }
[ "$VS" = "$VER " ] || { echo "!! dist 里的 ?v= 是 [$VS]，应为 $VER"; exit 1; }

# ★preview.png 必须比 theme.json 新（或同一次改动里一起更新）。
#   踩过的坑：1.8.4 首发时截的图一直用到 1.12.0 都没换，图上还印着当时的旧界面
#   （顶栏有「更新 hh:mm」）和旧的 mock 机器名 —— 包是新的、预览图是旧的，
#   安装者看到的和实际界面对不上。这里只在明显陈旧时警告，不拦构建：
#   版本号本身也可能只是改文案，不必强制重截。
if [ -f preview.png ] && [ theme.json -nt preview.png ]; then
  echo "!! 提醒：preview.png 比 theme.json 旧。若有界面变化，请重截："
  echo "   node tools/preview-mock.mjs --port 5361 &   # 中性数据，勿用真实机器名"
  echo "   node ../tools/shot-preview.mjs http://127.0.0.1:5361/ preview.png --no-prompt"
fi

rm -f "$OUT/theme.tar.gz" "$OUT/theme.tar.gz.sha256"
# ★要「可复现」就必须用 GNU tar（--sort/--mtime/--owner 都是 GNU 扩展）。
#   MSYS 和 Windows 自带的 bsdtar 不认这些参数，会直接报 Option --sort=name is not supported。
#   所以先找 GNU tar，找不到就退回 bsdtar 并放弃可复现性（只保证包能打出来）。
TAR=tar
if ! tar --version 2>/dev/null | grep -q "GNU tar"; then
  for cand in /usr/bin/gtar "/c/Program Files/Git/usr/bin/tar.exe" \
              "$LOCALAPPDATA/hermes/git/usr/bin/tar.exe" /c/Users/*/AppData/Local/hermes/git/usr/bin/tar.exe; do
    if [ -x "$cand" ] && "$cand" --version 2>/dev/null | grep -q "GNU tar"; then TAR="$cand"; break; fi
  done
fi
if "$TAR" --version 2>/dev/null | grep -q "GNU tar"; then
  "$TAR" --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
      -cf - theme.json preview.png dist LICENSE README.md THIRD-PARTY-NOTICES.md \
    | gzip -9n > "$OUT/theme.tar.gz"
else
  echo "!! 没找到 GNU tar，退回 bsdtar（可复现性放弃）"
  tar -cf - theme.json preview.png dist LICENSE README.md THIRD-PARTY-NOTICES.md \
    | gzip -9n > "$OUT/theme.tar.gz"
fi
( cd "$OUT" && sha256sum theme.tar.gz | sed -E 's/[* ]+/  /' > theme.tar.gz.sha256 )

echo "版本 $VER → $OUT/theme.tar.gz ($(stat -c %s "$OUT/theme.tar.gz") B)"
cat "$OUT/theme.tar.gz.sha256"
