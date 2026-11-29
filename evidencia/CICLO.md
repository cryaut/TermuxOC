# Registro del ciclo local verificado

## Integración de la fuente HTTPS del 27 de noviembre de 2026

| Capa | Resultado | Alcance |
|---|---|---|
| Termux x86_64 en AVD API 37 | PASS · 29/29 | Manifiesto, ciclo de vida y fuente HTTPS con transporte inyectado. El registro Bash pasó por separado en la misma corrida. |
| Windows x86_64 | PASS · 31/44 | 13 pruebas POSIX omitidas con motivo. Incluye 11 pruebas de la fuente HTTPS y 9 del adaptador PRoot-Distro con proceso simulado. |
| Analizador APT | PASS · 8/8 | Planes de paquetes analizados por Bash. |

La prueba de integración instaló un artefacto sintético firmado, rechazó una actualización cuyo cuerpo cambió y comprobó que el puntero y el árbol activo quedaran intactos. Después activó la actualización válida. En el AVD, Node y sus bibliotecas se extrajeron en un directorio privado sin modificar los paquetes instalados. El AVD x86_64 cubre la ejecución POSIX. La importación real y la sesión de OpenCode requieren el invitado y el laboratorio ARM64.

## Segunda pasada del 26 de noviembre de 2026

| Capa | Resultado | Alcance |
|---|---|---|
| Termux x86_64 en AVD API 37 | PASS · 17/17 | Manifiesto y ciclo de vida con artefacto y backend sintéticos. Node.js 24.22.3 en el usuario de Termux. |
| Registro Bash en Termux | PASS | Lectura durante sustitución del puntero, decisiones obsoletas, bloqueo ocupado y recuperación ante entrada inválida. |
| Adaptador PRoot-Distro en Windows | PASS · 9/9 | Contrato de argumentos y recibos con proceso simulado. La prueba positiva recorre el verificador OCI real con un archivo ARM64 sintético. |
| Modelo | PASS · 16.512/16.512 | Incluye 9/9 controles de mutación. |
| Adaptador de plataforma | PASS · 5.184/5.184 | Detector Bash ejecutado desde el host. |
| Android ARM64 | BLOCKED | Falta construir el invitado y probar importación, canario y sesión interactiva en M1 y M2. |

Se corrigió el rechazo de rollback cuando un competidor cambia el puntero, se verificaron los bytes firmados bajo el bloqueo y se adelantó la comprobación de la generación de estado al commit. La lectura del puntero ahora valida y lee un mismo descriptor.

La ejecución que aprobó en Termux usó paquetes oficiales de Node y sus seis bibliotecas extraídos en un directorio privado del AVD. La simulación APT había omitido incompatibilidades binarias con `libc++` y OpenSSL. El registro y la simulación de APT también se probaron por separado.

## Pasada del 26 de noviembre de 2026 (host Windows)

Host: Windows, Node.js v22.23.4, `TERMUXOC_TEST_BASH` apuntando al `sh.exe` que distribuye Git (no hay `bash` en el PATH). Solo fixtures locales, sin red, dispositivos ni dependencias.

**Cambios.**
- `tests/bootstrap.test.mjs`: se eliminó la prueba estática basada en regex, que daba falso positivo con el `>` de comparaciones aritméticas. Se conserva la prueba de no escrituras observable (`el bootstrap rechaza el host sin escribir en sus destinos`) y la evidencia Android existente. Ya no se afirma cobertura de la rama Android de `--plan` por escaneo de texto.
- `install/registry.sh`: `oc_registry_transition` recibe ahora `ESPERADO_ACTIVE` y `ESPERADO_PREVIOUS`. Bajo el lock exclusivo, tras releer el puntero y antes de verificar o escribir, compara; si difieren responde `ERR_STALE` sin mutar. Sin esos argumentos responde `ERR_ACTION`.
- `install/lifecycle.mjs`: install, update, rollback y uninstall pasan el estado con el que decidieron. Un activo revocado puede actualizarse solo a un manifiesto válido, no revocado y de secuencia estrictamente mayor (su firma se sigue verificando; solo se omite la revocación para leer su secuencia). Un slot revocado no se reactiva: rollback a un slot revocado sigue dando `ERR_REVOKED`.
- Pruebas nuevas: `tests/registry.sh` (casos `ERR_STALE` deterministas para las cuatro acciones, puntero intacto, `ERR_ACTION`) y dos en `tests/lifecycle.test.mjs` (competidor intercalado en import/smoke para update, rollback e install; activo revocado con `ERR_DOWNGRADE` en igual secuencia, recuperación con secuencia mayor y rollback bloqueado).

**Resultados.**

| Comprobación | Estado | Casos |
|---|---|---|
| `node --test` manifest, lifecycle, bootstrap, guest, upstream | PASS con omisiones | 21 pruebas: 11 pasan, 0 fallan, 10 omitidas |
| `node tests/run.mjs` (contrato completo, MODELO) | PASS | 16512/16512 casos; 9/9 controles de mutación |
| `node tests/run.mjs --family platform --adapter tests/implementation-adapter.mjs` | PASS | 5184/5184 casos |
| `sh -n` sobre `install/registry.sh` y `tests/registry.sh` | PASS | solo sintaxis |

**Omitidos y ensayos POSIX (informes separados).**
- Omitidas: 10 pruebas de `lifecycle.test.mjs`, las que usan el registro (8 previas más las 2 nuevas), por «el registro requiere modos POSIX (no Windows)». No cuentan como aprobadas.
- `bash tests/registry.sh`: NOT_RUN. Requiere modos POSIX y `flock`, que este host no ofrece, y no se repitió con una emulación conocida como insuficiente. Por eso los cambios de `registry.sh`, `lifecycle.mjs` y sus pruebas nuevas **no se han ejecutado**: solo se comprobó la sintaxis de los scripts. Pendiente en Linux o Termux.
- Ciclo en Android ARM64 con backend real: NOT_RUN · ANDROID_REAL. El bloqueo de producción (`PRODUCTION` cerrado) se mantiene.
## Bloque previo (sin ejecutar)

**26 de noviembre de 2026.** Bloque escrito sin ejecutar comandos. Ninguna prueba de este archivo se ha corrido todavía. Los resultados se añadirán abajo tras la pasada de pruebas dirigida.

| Comprobación | Estado | Alcance |
|---|---|---|
| `node --test tests/manifest.test.mjs` | NOT_RUN · MODELO | Parser estricto, esquema, firma Ed25519 con clave de laboratorio, rotación y revocación. |
| `node --test tests/lifecycle.test.mjs` | NOT_RUN · INTEGRACIÓN | Entrada real del ciclo con backend falso y archivos sintéticos: instalación, actualización, NOOP, rollback, desinstalación, reinstalación, fallos antes del commit, lock ocupado, registro corrupto y conservación de datos. Requiere POSIX, `flock` y `sha256sum`. En Windows se omite con motivo. |
| `node --test tests/bootstrap.test.mjs` | NOT_RUN · INTEGRACIÓN | Añade que `update`, `rollback` y `uninstall` salen con código 3 y `ERR_HOST` en escritorio sin escribir. |
| `bootstrap.test.mjs` (prueba estática) | RETIRADA | Eliminada en la pasada posterior: la regex daba falsos positivos. |
| `bash tests/registry.sh` | NOT_RUN | Regresión del registro (luego ampliada con casos `ERR_STALE`; ver arriba). |
| Ciclo en Android ARM64 con backend real | NOT_RUN · ANDROID_REAL | Pendiente de invitado verificado, clave de distribución y perfil aprobado. |

Los reportes anteriores ([INICIO](INICIO.md), [ANDROID-AVD](ANDROID-AVD.md), [INVITADO](INVITADO.md)) no se modificaron. Corrección del inventario: `bash ./install.sh --plan` funciona. Sale con 0 en un perfil de laboratorio compatible y con 3 al rechazarlo. Lo bloqueado son `install.sh` sin argumentos y `--with-deps`, que salen con 4.
