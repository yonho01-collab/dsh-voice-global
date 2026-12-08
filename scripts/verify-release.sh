#!/usr/bin/env bash
# 校验 npm pack 出来的 tarball：内容清单、与仓库源文件一致、能独立安装并加载。
# 用法：bash scripts/verify-release.sh <tgz> [期望版本]
set -euo pipefail

TGZ="${1:-}"
EXPECTED_VERSION="${2:-}"

if [ -z "$TGZ" ]; then
  echo "用法: $0 <tgz> [期望版本]" >&2
  exit 2
fi
if [ ! -f "$TGZ" ]; then
  echo "找不到 tarball: $TGZ" >&2
  exit 2
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TGZ_ABS="$(cd "$(dirname "$TGZ")" && pwd)/$(basename "$TGZ")"

sha() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

echo "▶ 发布物: $TGZ_ABS"
echo "  sha256: $(sha "$TGZ_ABS")"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
tar -xzf "$TGZ_ABS" -C "$TMP"
PKG="$TMP/package"

if [ ! -f "$PKG/package.json" ]; then
  echo "✗ tarball 里没有 package.json" >&2
  exit 1
fi

# 1. 版本
VER="$(node -p "require('$PKG/package.json').version")"
echo "▶ package.json 版本: $VER"
if [ -n "$EXPECTED_VERSION" ] && [ "$VER" != "$EXPECTED_VERSION" ]; then
  echo "✗ 版本不一致：期望 $EXPECTED_VERSION，实际 $VER" >&2
  exit 1
fi

# 2. 必需文件（少一个装完就是坏的）
REQUIRED="index.js client.js cordis.patch.yml icon.svg locale/zh.json THIRD_PARTY_NOTICES.md
vendor/dsh-voice-speech-doubao/lib/index.js
vendor/dsh-personal-agent/package.json
vendor/dsh-client-ui-voice-conversation/package.json"
for f in $REQUIRED; do
  if [ ! -f "$PKG/$f" ]; then
    echo "✗ 发布物缺文件: $f" >&2
    exit 1
  fi
done
echo "▶ 必需文件齐全"

# 3. 与仓库同源（防打包到旧文件 / 本地未提交改动）
for f in index.js client.js cordis.patch.yml; do
  A="$(sha "$REPO_ROOT/$f")"
  B="$(sha "$PKG/$f")"
  if [ "$A" != "$B" ]; then
    echo "✗ $f 与仓库工作区不一致（打包前是否忘了提交？）" >&2
    exit 1
  fi
done
echo "▶ 关键文件与仓库一致"

# 4. 独立安装 + 加载冒烟
( cd "$PKG" && npm install --no-audit --no-fund --omit=dev >/dev/null 2>&1 )
node --input-type=module -e "
const m = await import('file://$PKG/index.js');
if (typeof m.apply !== 'function') throw new Error('index.js 没有导出 apply');
if (!Array.isArray(m.inject) || m.inject.length === 0) throw new Error('index.js 没有导出 inject');
console.log('▶ 独立安装后可加载，inject =', m.inject.join(', '));
"

echo "✓ 发布物校验通过: $(basename "$TGZ_ABS") (v$VER)"
