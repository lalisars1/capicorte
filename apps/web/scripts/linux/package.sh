#!/usr/bin/env bash
# package.sh <license list>   Puts the built app in release/linux
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
web=$(dirname "$(dirname "$here")")
root=$(dirname "$(dirname "$web")")
version=$(node -p "require('$web/src-tauri/tauri.conf.json').version")
name="Capicorte-v$version-linux-x64"
out="$root/release/linux"
mkdir -p "$out/$name"
install -m 755 "$web/src-tauri/target/release/capicorte" "$out/capicorte-linux-x64"
install -m 755 "$out/capicorte-linux-x64" "$out/$name/capicorte"
install -m 755 "$here/instalar.sh" "$out/$name/"
install -m 644 "$web/src-tauri/icons/icon.png" "$out/$name/capicorte.png"
install -m 644 "$root/LICENSE" "$out/$name/LICENSE.txt"
install -m 644 "$1" "$out/$name/LICENCAS-DE-TERCEIROS.txt"
sed "s/{{version}}/$version/" "$here/LEIA-ME.txt" > "$out/$name/LEIA-ME.txt"
tar -C "$out" -czf "$out/$name.tar.gz" --owner=0 --group=0 "$name"
rm -r "${out:?}/$name"
(cd "$out" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256" && ls -l)
