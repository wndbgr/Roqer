#!/usr/bin/env bash
# Builds Roqer on Fedora: an rpm and an AppImage under apps/desktop/release.
set -euo pipefail

cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.."

if ! command -v dnf >/dev/null; then
  echo "This script is for Fedora (it needs dnf)." >&2
  exit 1
fi

# libxcrypt-compat: the packaging tool's bundled Ruby loads libcrypt.so.1.
missing=()
for package in nodejs npm git rpm-build libxcrypt-compat; do
  rpm -q --whatprovides "$package" >/dev/null 2>&1 || missing+=("$package")
done
if ((${#missing[@]})); then
  echo "Installing: ${missing[*]}"
  sudo dnf install -y "${missing[@]}"
fi

if (($(node -p 'process.versions.node.split(".")[0]') < 22)); then
  echo "Roqer's desktop app needs Node.js 22 or newer; this is $(node --version)." >&2
  exit 1
fi

npm ci
npm run package:desktop

echo
echo "Built:"
ls -1 apps/desktop/release/*.rpm apps/desktop/release/*.AppImage
echo
echo "Install with:  sudo dnf install ./apps/desktop/release/roqer-*.rpm"
if ! flatpak info org.vinegarhq.Vinegar >/dev/null 2>&1; then
  echo "Roblox Studio needs Vinegar:  flatpak install flathub org.vinegarhq.Vinegar  (see docs/linux.md)"
fi
