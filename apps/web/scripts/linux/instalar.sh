#!/usr/bin/env bash
# Instala o Capicorte só para o seu usuário, sem usar senha de administrador.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
data="${XDG_DATA_HOME:-$HOME/.local/share}"
app="$data/capicorte"

mkdir -p "$app" "$data/applications"
# Um programa aberto pode ser trocado, mas não regravado
install -m 755 "$here/capicorte" "$app/capicorte.new"
mv -f "$app/capicorte.new" "$app/capicorte"
install -m 644 "$here/capicorte.png" "$app/capicorte.png"
cat > "$data/applications/capicorte.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Capicorte
Comment=Editor de vídeo
Exec="$app/capicorte"
Icon=$app/capicorte.png
Categories=AudioVideo;AudioVideoEditing;
Terminal=false
DESKTOP
echo "Capicorte instalado em $app"
echo "Ele aparece no menu de aplicativos."

if command -v pacman > /dev/null; then
	missing=$(pacman -T webkit2gtk-4.1 gst-plugins-base gst-plugins-good \
		gst-plugins-bad gst-plugins-ugly gst-libav xdg-utils libpulse || true)
	if [ -n "$missing" ]; then
		echo
		echo "Faltam componentes do sistema. Instale com:"
		echo "  sudo pacman -S --needed $(echo $missing)"
	fi
fi
