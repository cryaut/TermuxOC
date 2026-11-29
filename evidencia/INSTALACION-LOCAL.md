# Instalación local en el teléfono · evidencia

Fecha: 28 de noviembre de 2026. Anfitrión de las pruebas: Windows x64, Node.js 22.23.4, Bash 5.3.15 de Git for Windows 2.56.1 (PortableGit, SHA-256 `9dd04a60…49c7` comprobado contra el publicado). Ninguna de estas pruebas se ejecutó en Android, y menos en ARM64.

## Qué es

`bash install.sh --local` instala OpenCode en el propio teléfono cuando no existe una distribución firmada. No usa la clave de distribución ni el registro de slots: el acceso de producción (`PRODUCTION` en `install/lifecycle.mjs`) sigue cerrado. Son dos caminos independientes.

| Entrada | Dónde está |
|---|---|
| Instalador, apertura y desinstalación | `install/local.sh` |
| Provisión dentro del contenedor | `guest/provision.sh` |
| Comando del usuario | `launcher/oc-termux` (`open`, `uninstall`, `doctor`) |
| Pruebas | `tests/local-install.sh` y `tests/local-install.test.mjs` |

Valores fijados en el código, que ningún argumento ni variable de entorno puede cambiar: URL, tamaño y SHA-256 del `.tar.gz` oficial de OpenCode v2.4.2, tamaño y SHA-256 del ejecutable extraído, imagen `debian:13-slim@sha256:65d15c0a…c97b`, y PRoot-Distro 5.10.3. Una prueba los compara con `manifests/upstream-v2.4.2.json`.

## Verificado en este anfitrión

| Comprobación | Resultado |
|---|---|
| `bash -n` de los 15 scripts del repositorio, incluidos `tests/android-opencode-edit.sh` y `guest/*.sh` | Pasan |
| `tests/local-install.sh` contra un teléfono simulado (curl, proot-distro y apt-get son dobles que registran cada llamada) | 59 comprobaciones, 0 fallos |
| Mutaciones del instalador: sin verificar hash, sin limpieza tras fallo, `login` sin `--isolated`, descarga sin filtro https, `open` con un enlace extra | Las cinco se detectan |
| `tests/dependencies.sh` (plan de APT) con Bash real | Pasa (8 casos) |
| Suite Node completa con Bash real | 69 pruebas, 50 pasan, 0 fallan, 19 omitidas |
| `node tests/run.mjs` (contrato) | Salida 0 |

El camino feliz comprueba: descarga solo por HTTPS con tope de tamaño, contenedor con la imagen fijada y `--architecture aarch64`, copia de los 5 archivos al contenedor, ejecutable copiado idéntico al verificado, política copiada idéntica a `guest/supervised-config.json`, prueba como usuario sin privilegios, recibo con los hashes, y que `open` lanza el contenedor con exactamente dos enlaces (`/workspace` y `/oc-termux-state`) y `--work-dir /workspace`.

Los fallos comprobados no dejan restos: archivo alterado o truncado (código 11), imagen que no se puede instalar (13), configuración interna que falla (14, con el contenedor retirado), autoprueba que falla (15), versión inesperada (15), contenedor o comando ajeno (5, intactos), segunda instalación (6), perfil no admitido o Termux de Google Play (3), sin confirmación (7), poco espacio (4), PRoot-Distro de otra versión (4) y APT que exige actualizar otros paquetes (4).

## Errores reales que se corrigieron

- `opencode --version` imprime `opencode v2.4.2`, pero `tools/build-guest.sh`, el `smoke` de `install/proot-backend.mjs` y el workflow ARM64 comparaban con `2.4.2`. Con el binario verdadero habrían fallado siempre. Se corrigieron los tres y el doble de prueba imita ahora al binario.
- `install/local.sh` llamaba a `dirname` al cargarse. Como `oc-termux` lo carga siempre, `doctor` habría dejado de funcionar sin coreutils. Se sustituyó por expansión de parámetros.
- `guest/supervised-env.sh` exigía que el dueño del estado fuera exactamente el uid del usuario. Si PRoot muestra los archivos del teléfono con el uid real de Termux, esa comprobación habría fallado siempre. Ahora acepta modo 700 con dueño igual al usuario o al dueño del proyecto, que Termux ya validó, y falla cerrado en cualquier otro caso.

## Revisión del 29 de noviembre de 2026

- En Windows, las 69 pruebas Node se ejecutaron por grupos con Bash de Git donde hacía falta. Pasaron 50 y se omitieron 19 por requisitos POSIX. El arnés del instalador usa dobles de `curl`, `proot-distro`, APT y `termux-open`. Incluye descargas alteradas, recuperación tras interrupciones, arranque del perfil, exportación, selección de la salida web y confirmación de paquetes.
- Se corrigió el nombre de la rueda de PowerPoint en tránsito a Debian. Las pruebas comparan URL, tamaño y SHA-256 con el manifiesto y comprueban el nombre del archivo entregado a `pip`. La autoprueba del instalador genera un PDF y un PPTX en memoria cuando se ejecuta en Debian.
- La vista previa sirve `salida/web` por loopback y usa una ruta aleatoria por sesión. Pasaron tres pruebas de la ruta y la respuesta HTTP en Windows. La comprobación con enlaces simbólicos y archivos especiales requiere POSIX.
- El modelo de contrato pasó los 16.512 casos y los 9 controles de mutación existentes.

## Pendiente en Android ARM64

- **Instalación local de Debian.** Verificar en un teléfono real `install`, `copy`, `login`, APT, generación de los documentos y traducción de propietarios bajo PRoot.
- **Entregables.** Abrir la vista previa en el navegador del teléfono y comprobar la hoja de compartir de Android con `oc-termux export`.
- **Termux real.** El instalador de paquetes (`apt-get`) se probó contra un doble. Los nombres exactos de paquetes y la política de Termux pueden diferir.
- **Prueba de comportamiento del perfil supervisado** frente a una configuración hostil de proyecto. Sigue sin ejecutarse.
- **Registro con `flock`.** `tests/registry.sh` y las pruebas de `lifecycle` necesitan `flock`, que Git for Windows no trae. Siguen omitidas aquí. No afectan a `--local`.
- **Modos POSIX.** En este anfitrión `chmod` no representa modos. El arnés usa dobles de `install -d` y `mkdir` para ignorarlos. En Linux y Termux se usan los reales, y la CI de Linux los ejecuta.

## Riesgos que conserva

- Un comando aprobado en OpenCode se ejecuta con la autoridad de Termux. «Permitir siempre» guarda una regla permanente por proyecto.
- El estado (claves del proveedor, historial) es por proyecto y queda en `~/.local/share/oc-termux/state`, privado de Termux pero sin cifrar.
- No hay distribución firmada ni reversión por slots en este camino. Para actualizar se desinstala y se reinstala.
- La instalación descarga una imagen de Debian y paquetes de `apt` en el momento. La imagen está fijada por digest. Los paquetes de `apt` los firma Debian y no están fijados por versión.
