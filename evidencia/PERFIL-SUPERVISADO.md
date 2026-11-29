# Perfil supervisado por defecto · evidencia

Fecha: 28 de noviembre de 2026. Anfitrión de las pruebas: Windows x64, Node.js 22.23.4, sin Bash ni Git en el `PATH`. Los resultados de esta página **no** incluyen ejecución en Android ARM64 ni en el emulador.

## Qué hace el perfil

La apertura con `oc-termux open` lanza OpenCode con la política de `guest/supervised-config.json`, instalada en el invitado como `/etc/opencode/opencode.json`:

| Capacidad | Resultado |
|---|---|
| Leer, buscar y editar dentro del proyecto | Sin preguntar. Leer `.env` pregunta. |
| Terminal (`shell`) | Pide aprobación por defecto. |
| `webfetch` | Pregunta. |
| Archivos fuera del proyecto (`external_directory`) | Denegado por permiso y por política. |
| Búsqueda web, subagentes, Code Mode (`execute`) | Denegado. |
| MCP, skills y plugins externos | Denegado. Los plugins integrados `opencode.provider.*` se permiten. |
| Actualizaciones y automatizaciones | Desactivadas. |
| Servidor | `--standalone` (servidor privado). La apertura no reenvía argumentos del usuario. |

Precedencia: OpenCode v2 documenta la carpeta del sistema (`/etc/opencode`) como configuración gestionada de máxima prioridad, por encima de la global y de la del proyecto ([Policies](https://opencode.ai/docs/policies), [Config](https://opencode.ai/docs/config)). La apertura añade `OPENCODE_DISABLE_PROJECT_CONFIG=1` y un entorno vacío (`env -i`).

La decisión de pedir aprobación para la terminal (antes denegada) es la D08 revisada en `docs/08-DECISIONES.md`.

## Verificado en este anfitrión

| Comprobación | Resultado |
|---|---|
| Las seis claves del perfil existen en el esquema oficial `https://opencode.ai/config.json` (raíz con `additionalProperties: false`) | Sí |
| `tests/supervised.test.mjs`: evaluación de `permissions` y `policies` con las reglas documentadas (último patrón gana) y comprobaciones de empaquetado | 9 pasan, 1 omitida (requiere shell POSIX) |
| Pruebas de mutación del perfil: terminal en `allow`, `external_directory` en `ask`, bloqueo de plugins retirado | Las tres se detectan |
| `tests/proot-backend.test.mjs`: argumentos exactos de `open`, entorno mínimo, revalidación antes de lanzar, slot sin publicar, contenedor sustituido | 12 pasan, 1 omitida (POSIX) |
| `tests/lifecycle.test.mjs`: la producción cerrada bloquea también `open` | Pasa |
| Suite completa (`node tests/run.mjs` y `node --test` de los 8 archivos) | Contrato: 9 de 9 controles de mutación. Pruebas: 63 en total, 42 pasan, 19 omitidas por POSIX, 2 fallan solo por `spawnSync bash ENOENT` |
| `opencode.exe` v2.4.2 de Windows carga el perfil y `opencode models` termina con código 0 | Sí |
| Con claves falsas en variables de entorno, Anthropic, OpenAI, Google, Groq y OpenRouter siguen en el catálogo con el perfil puesto | Sí. Sin llamadas reales a esos servicios |

Observación: el recuento de modelos del catálogo varía entre ejecuciones sin ningún archivo de configuración (484, 484 y 481 en tres corridas). Una variante con solo `update` dio 484 y una con `{}` dio 481. El perfil completo dio 481 en las tres veces que se midió. No se atribuye la variación al perfil.

## No verificado

- **Pruebas POSIX.** Cuatro pruebas de `tests/lifecycle.test.mjs` (apertura de proyecto privado, enlaces simbólicos, proyecto sustituido, sin versión instalada), una de `tests/proot-backend.test.mjs` y una de `tests/supervised.test.mjs` se omiten en Windows. Se escribieron para Linux y Termux y **no se han ejecutado en ninguno**. La CI de Linux las ejecutará por primera vez.
- **Prueba de comportamiento en el emulador.** El modo `supervised` de `tests/android-opencode-edit.sh` (configuración hostil en el proyecto, escritura fuera del proyecto, terminal sin aprobación) está escrito y **no se ejecutó**. Limitación del arnés: fija `OPENCODE_DISABLE_PROJECT_CONFIG=1` en dos sitios, así que no aísla por sí solo la precedencia de la configuración gestionada. Esa precedencia se apoya en la documentación de OpenCode.
- **Servidor privado.** No se midió que `--standalone` evite abrir un puerto en la red.
- **Invitado Debian ARM64.** Sigue sin construirse. Todo lo anterior usa pruebas sintéticas o el emulador x86_64 con Alpine de sesiones previas.
- **Uso real de un proveedor.** Se comprobó que aparece en el catálogo, no que una sesión con él funcione bajo el perfil.

## Riesgos que conserva el perfil

- Un comando aprobado se ejecuta con la autoridad de Termux. Puede leer o transmitir lo que Termux pueda alcanzar.
- «Permitir siempre» guarda una regla `allow` del proyecto. La documentación indica que los comandos proponen prefijos. Evita aprobar patrones amplios.
- La inferencia de directorios de OpenCode para la terminal es de mejor esfuerzo (documentado en [Permissions](https://opencode.ai/docs/permissions)). La protección real es la aprobación manual.
- El usuario puede relajar el perfil a mano, por ejemplo pasando `--auto` a OpenCode fuera de `oc-termux open`.

## Revisión del 29 de noviembre de 2026

El arnés de Windows verificó que la apertura aplica el perfil automáticamente, enlaza el proyecto y su estado y rechaza una marca de estado inválida. La instalación agrega `/etc/opencode/environment.md` a las instrucciones gestionadas para explicar al modelo cómo generar y entregar archivos. El efecto de esas instrucciones sobre una sesión real queda pendiente de comprobar.

## Decisiones por confirmar

El perfil también deniega subagentes, MCP, skills y plugins externos. La decisión del usuario cubrió la terminal supervisada y la web con aprobación. Esos otros bloqueos son la opción más conservadora y se pueden relajar en `guest/supervised-config.json`.
