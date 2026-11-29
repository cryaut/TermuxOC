# Publicar actualizaciones de TermuxOC

TermuxOC consulta `cryaut/TermuxOC` por HTTPS y descarga la etiqueta numerada más alta, como `termuxoc-r1`. La etiqueta debe estar firmada con la clave de publicación que el teléfono tiene fijada. Usa un número mayor en cada publicación. La numeración de TermuxOC es independiente de la versión de OpenCode.

## Crear la clave de publicación

Desde el equipo de mantenimiento, crea una clave Ed25519 dedicada fuera del repositorio y protégela con una frase de paso.

```sh
mkdir -p "$HOME/.config/termuxoc-release"
chmod 700 "$HOME/.config/termuxoc-release"
release_key="$HOME/.config/termuxoc-release/ed25519"
ssh-keygen -t ed25519 -C 'TermuxOC releases' -f "$release_key"
ssh-keygen -l -E sha256 -f "$release_key.pub"
```

Guarda la clave privada en el equipo de mantenimiento. Entrega el archivo `ed25519.pub` y confirma su huella `SHA256:…` por un canal confiable e independiente del repositorio. Esa huella permite detectar que se sustituyó el archivo que recibe el teléfono. GitHub ofrece registrar la misma clave **pública** como clave de firma para mostrar las etiquetas como verificadas. [Firmar etiquetas en GitHub](https://docs.github.com/en/authentication/managing-commit-signature-verification/signing-tags)

## Firmar una versión revisada

Después de revisar el commit y comprobar las pruebas en la rama protegida, usa su identificador completo. El ejemplo supone que `termuxoc-r1` es la primera publicación. Elige el número siguiente si ya hay una etiqueta de publicación.

Publica en este canal revisiones compatibles con el formato de estado `supervised-v1`. Antes de firmar una versión que necesite migrar el historial o las credenciales, prepara una migración con copia de seguridad y prueba el regreso a la versión anterior.

```sh
release_key="$HOME/.config/termuxoc-release/ed25519"
release_tag=termuxoc-r1
release_commit=SHA_DEL_COMMIT_REVISADO
git fetch origin main
git merge-base --is-ancestor "$release_commit" origin/main || exit 1
git -c gpg.format=ssh -c user.signingKey="$release_key" \
  tag -s -m "TermuxOC $release_tag" "$release_tag" "$release_commit"

read -r key_type key_blob key_comment < "$release_key.pub"
printf 'termuxoc %s %s\n' "$key_type" "$key_blob" \
  > "$HOME/.config/termuxoc-release/allowed-signers"
git -c "gpg.ssh.allowedSignersFile=$HOME/.config/termuxoc-release/allowed-signers" \
  -c gpg.minTrustLevel=fully verify-tag "$release_tag"
git push origin "refs/tags/$release_tag"
```

Protege las etiquetas `termuxoc-r*` contra cambios y borrados. Si necesitas corregir una publicación, firma una etiqueta siguiente con el commit corregido.

## Activar en Termux

En un teléfono con el lanzador que incluye actualizaciones, instala las herramientas en Termux y confirma la huella recibida al fijar la clave.

```sh
pkg install git openssh util-linux
oc-termux trust-updates "$HOME/ed25519.pub" SHA256:HUELLA_CONFIRMADA
```

Si el repositorio es privado, crea un token de acceso de permisos detallados con fecha de vencimiento, limitado a `cryaut/TermuxOC` y con **Contents: Read-only**. Guarda el valor en una sola línea en un archivo privado del teléfono, por ejemplo `~/termuxoc-token.txt`, y ejecuta `oc-termux github-token ~/termuxoc-token.txt`. Retira el archivo temporal después de importarlo. Git solo usa esa credencial para las consultas y descargas de ese repositorio. La firma del código sigue dependiendo de la clave de publicación. [Permisos de tokens de GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)

Cierra las sesiones de OpenCode y ejecuta `oc-termux update`. El comando muestra el número de versión, pide confirmación y prueba el contenedor candidato antes de activarlo. `oc-termux rollback` vuelve a la versión anterior conservada. Usa etiquetas de número superior para corregir una actualización fallida. Las instalaciones con un lanzador anterior necesitan un paso de migración al lanzador que incluye `trust-updates`. [Guía del teléfono](11-PRUEBA-EN-TELEFONO.md)
