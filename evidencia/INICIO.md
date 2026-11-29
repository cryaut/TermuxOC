# Evidencia del inicio de construcción

**26 de noviembre de 2026 UTC.** Desarrollo en Windows x64 con Node.js 22.23.4 y Bash 5.3.15 de Git for Windows. `origin` corresponde a `cryaut/TermuxOC`, clonado vacío. Se incorporó el contenido de `Plan-OpenCode-Termux.zip`, SHA-256 `8d04b69750e8dac8dbb1a7be695479453fcd2d3f09142a561f2c60fc8d3da157`.

| Comprobación | Resultado | Evidencia |
|---|---|---|
| `node tests/run.mjs --json` | PASS · MODELO · 16.512/16.512 casos y 9/9 controles del comparador. |
| `node tests/run.mjs --family platform --adapter tests/implementation-adapter.mjs --json` | PASS · INTEGRACIÓN · 5.184/5.184 observaciones del detector Bash con entradas sintéticas. |
| `node --test tests/bootstrap.test.mjs` | PASS · INTEGRACIÓN · 2/2 pruebas. Rechazo de una ABI de proceso discrepante y comprobación de entrada pública, códigos de salida y archivos señuelo en un host de escritorio. | [Pruebas del bootstrap](../tests/bootstrap.test.mjs) |
| `node tools/verify-upstream.mjs DIRECTORIO_NUEVO` | PASS · INTEGRACIÓN · descarga HTTPS, tamaño, SHA-256 y comprobación con `SHA256SUMS`. Archivo de 128.940.122 bytes. ELF extraído de 269.667.320 bytes, AArch64/glibc. |
| `node --test tests/upstream.test.mjs` | PASS · INTEGRACIÓN · archivos sintéticos truncado y alterado rechazados antes de extraer. | [Prueba de integridad](../tests/upstream.test.mjs) |
| `git ls-remote` sobre ambas etiquetas | PASS · OpenCode `v2.4.2` y PRoot-Distro `v5.10.3` apuntan a los commits del ADR. | [Decisión de backend](../docs/09-ADR-BACKEND.md) |
| Atestación del release, bibliotecas ELF y ejecución de la CLI | NOT_RUN · LINUX_REAL · workflow manual preparado para un runner ARM64. | [Workflow Linux ARM64](../.github/workflows/linux-arm64.yml) |
| Android emulado M1 y físico M2 | NOT_RUN · ANDROID_REAL · invitado y entorno de laboratorio pendientes. Las celdas M3–M6 quedan por verificar según el alcance de cada una. | [Matriz Android](../docs/05-PRUEBAS.md#matriz-android) |

El informe histórico del ZIP está en [EJECUCION.md](EJECUCION.md). El resultado del adaptador cubre la lógica de evaluación. La recolección de propiedades, el origen efectivo del APK y la detección en un proceso Termux quedan para Android.

SHA-256 de las entradas probadas

- `install.sh` · `b0469138291d8ae208939e835ea26340f3ab4d0fc4f35b1855a26aaa3005b5e7`
- `install/platform.sh` · `37a05cb27063fbf14e8ec23ceeefc2e666eede046147c102e8704714fe5fe00b8`

| Criterio | Estado de inicio |
|---|---|
| A01 · Plataforma y artefactos | En curso. Bytes y cabecera ELF comprobados. Pendientes atestación, dependencias dinámicas y aplicación del perfil en Android. |
| A02 · Una orden | En curso. `--plan` y el rechazo de host pasaron en escritorio. Pendientes transacción APT, lock e instalación completa. |
| A03 · Integridad | En curso. Asset upstream fijado y verificado. Pendientes manifiesto de distribución firmado, fixtures de OCI y pruebas de staging. |
| A04 · Archivos | NOT_RUN · lanzador y bind pendientes. |
| A05 · Ciclo de vida | NOT_RUN · instalación, actualización, rollback y desinstalación pendientes. |
| A06 · Operación y recursos | NOT_RUN · CLI, PTY, TUI, proveedor simulado y mediciones pendientes. |
| A07 · Política y privacidad | NOT_RUN · configuración y política efectiva pendientes. |
| A08 · Fallos y recuperación | NOT_RUN · slots, lock de escritura y pruebas de interrupción pendientes. |
| A09 · Copias compartidas | NOT_RUN · fuera del alcance inicial. |
| A10 · Distribución | NOT_RUN · CI y validación de una candidata de distribución pendientes. |
