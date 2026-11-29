# OpenCode en Termux · plan para construir el instalador

**Entrega de planificación · 26 de noviembre de 2026**

El objetivo es que, desde Termux, una sola orden instale una versión verificada de OpenCode y que luego el usuario pueda abrir su interfaz de terminal en una carpeta de trabajo elegida, leer y modificar archivos y revisar los cambios con Git. El destino inicial de validación es **Termux ARM64 (aarch64) dentro de Android, con Debian/glibc en PRoot y un artefacto oficial de OpenCode v2**.

## Estado de construcción

**`bash install.sh --local` instala OpenCode v2.4.2 en el propio teléfono**, con el perfil supervisado por defecto. Comprueba en el teléfono el SHA-256 del binario oficial y usa un Debian ARM64 fijado por digest. Se probó con un teléfono simulado y con Bash real, y **no se ha ejecutado todavía en un Android real**. La [guía del teléfono](docs/11-PRUEBA-EN-TELEFONO.md) explica los pasos y lo que puede fallar, y la [evidencia](evidencia/INSTALACION-LOCAL.md) separa lo verificado de lo pendiente. La instalación firmada y revertible por slots sigue cerrada hasta que haya clave de distribución y validación ARM64.

El bootstrap de diagnóstico ya se puede ejecutar desde el clon. Inspecciona el entorno local sin descargar ni escribir y no depende de Python ni Node. `--plan` funciona: sale con 0 en un perfil de laboratorio compatible y con 3 cuando lo rechaza (en un equipo de escritorio muestra `ERR_HOST`). `install.sh` sin argumentos y `--with-deps` siguen saliendo con código 4.

```sh
bash ./install.sh --plan
bash ./launcher/oc-termux doctor --json
node tests/run.mjs --family platform --adapter tests/implementation-adapter.mjs
node --test tests/bootstrap.test.mjs tests/upstream.test.mjs tests/guest.test.mjs
node --test tests/manifest.test.mjs tests/lifecycle.test.mjs
bash tests/registry.sh
```

El [ciclo local](docs/10-CICLO-LOCAL.md) verifica el manifiesto Ed25519 y el artefacto antes de instalar, actualizar o revertir un slot. Las operaciones de registro y el ciclo con un backend sintético pasaron en Termux x86_64. El [registro de ejecución](evidencia/CICLO.md) documenta los resultados y la validación ARM64 pendiente para habilitar la distribución.

Las pruebas de escritorio requieren Bash y Node.js 22. El [registro de arranque](evidencia/INICIO.md) documenta los resultados, la verificación de OpenCode v2.4.2 y las pruebas pendientes. El [workflow Linux ARM64](.github/workflows/linux-arm64.yml) está preparado para validar la atestación y ejecutar la CLI en Debian antes de construir el invitado PRoot.

## Invitado de laboratorio

El workflow manual comprueba primero el release oficial y la CLI en Linux ARM64. Después usa [la receta Debian](guest/Dockerfile) para construir el invitado, comprueba los blobs OCI y ejecuta la imagen con red deshabilitada. El resultado esperado es un archivo para laboratorio con su SHA-256, inventario de paquetes y resultados de las pruebas. El [registro de construcción](evidencia/INVITADO.md) indica qué se comprobó en escritorio y qué queda pendiente en el runner y en Android.

En un [AVD desechable de Android Studio](evidencia/ANDROID-AVD.md), Termux F-Droid ejecutó el diagnóstico, las pruebas de carpetas y las transiciones de un registro con slots sintéticos. La instalación y la apertura de OpenCode siguen pendientes del invitado y del perfil ARM64 verificados.

## Perfil supervisado y prueba en el teléfono

`oc-termux open --workspace ~/projects/mi-proyecto` aplica el perfil supervisado automáticamente. OpenCode puede editar el proyecto y pide aprobación para la terminal y las consultas web. La política bloquea la herramienta de archivos externos, la búsqueda web, los subagentes, MCP, skills y plugins externos. [Evidencia del perfil](evidencia/PERFIL-SUPERVISADO.md)

La instalación local incluye Python para generar PDF, PPTX, DOCX y XLSX. Usa `oc-termux export` para compartir un archivo, `oc-termux serve` para abrir la salida web en el navegador y `oc-termux pkg` para aprobar paquetes de Debian. [Guía del teléfono](docs/11-PRUEBA-EN-TELEFONO.md)

## Actualizaciones desde GitHub

`oc-termux update` acepta etiquetas `termuxoc-rN` firmadas con una clave Ed25519 fijada en el teléfono. Prepara y prueba un candidato sin reemplazar la instalación activa durante la prueba. `oc-termux rollback` puede restaurar la versión anterior. La primera publicación y la validación en un teléfono ARM64 están pendientes. [Activar el actualizador y firmar versiones](docs/13-FIRMAR-RELEASES.md) · [Reglas del repositorio](docs/12-PROTEGER-GITHUB.md)

## Entrega a tu agente

1. Descomprime el ZIP en una carpeta de trabajo vacía y entrégale su contenido completo, incluida la carpeta `.github`.
2. Copia [PROMPT-MAESTRO.md](PROMPT-MAESTRO.md) como mensaje inicial. Contiene el orden de trabajo, los criterios de cierre y cómo avanzar ante un bloqueo.
3. Para repetir la suite local de especificación en una computadora con Node.js 22 o superior, abre una terminal en la carpeta extraída y ejecuta:

```sh
node tests/run.mjs
```

La suite usa solo módulos incluidos con Node.js. Lee [el registro de ejecución](evidencia/EJECUCION.md) para ver su alcance. El proyecto aún requiere implementación y pruebas en Android.

## Contenido

| Archivo | Para qué sirve |
|---|---|
| [Investigación y fuentes](docs/01-INVESTIGACION.md) | Compara ABI, almacenamiento, distribución oficial, alternativas comunitarias y evidencia. |
| [Especificación técnica](docs/02-ESPECIFICACION.md) | Define interfaz, detección, artefactos, lanzamiento y límites del acceso a carpetas. |
| [Modelo de amenazas](docs/03-AMENAZAS.md) | Identifica activos, límites de confianza, mitigaciones y riesgos residuales. |
| [Plan por fases](docs/04-FASES.md) | Ordena entregables, decisiones y condiciones de avance. |
| [Pruebas y aceptación](docs/05-PRUEBAS.md) | Explica la suite, su adaptador y las pruebas de integración y Android. |
| [CI y publicación](docs/06-CI-RELEASE.md) | Define flujos, procedencia y evidencias exigidas. |
| [Rollback y recuperación](docs/07-ROLLBACK.md) | Define recuperación tras interrupciones, rollback y desinstalación. |
| [Registro de decisiones](docs/08-DECISIONES.md) | Deja condiciones y una plantilla para registrar el soporte real. |
| [Prueba en el teléfono](docs/11-PRUEBA-EN-TELEFONO.md) | Cómo instalar, usar y quitar OpenCode en Termux, y qué puede fallar. |
| [Instalación local](evidencia/INSTALACION-LOCAL.md) | Qué hace `install.sh --local`, qué se verificó y qué no. |
| [Perfil supervisado](evidencia/PERFIL-SUPERVISADO.md) | Qué controla el perfil por defecto, qué se verificó y qué no. |
| [CI incluida](.github/workflows/contrato.yml) | Ejecuta la suite de especificación en GitHub Actions al incorporar el paquete a un repositorio. |

La orden de instalación se definirá y publicará junto con la primera versión aceptada. Este ZIP se puede revisar y probar en escritorio antes de aportar un emulador o un dispositivo de laboratorio.
