# Evidencia de esta entrega

**Ejecutado el 26 de noviembre de 2026** en Windows x64, Node.js v22.23.4.

| Comprobación | Resultado |
|---|---|
| `node tests/run.mjs --json` | PASS · **16.512 casos únicos**, 16.512 aprobados, 0 fallos. Detectados 9/9 controles sintéticos de mutación, registrados aparte. |
| Modo `--case transaction-1` | PASS · un caso seleccionado y evaluado. |
| Protocolo de adaptador local | PASS · un doble temporal conectado al mismo modelo devolvió 16.512 observaciones. Una respuesta incorrecta produjo fallo y salida 1. Un ID inválido se rechazó con salida 2. Esta prueba comprueba el intercambio del runner. |

El id que identifica el catálogo es `2026-11-26.1`. Los casos cubren la lógica del modelo con entradas sintéticas. Las pruebas de CI y del repositorio futuro deben registrar sus propias corridas.

| Pendiente | Estado |
|---|---|
| Descarga del asset oficial, verificación del hash sobre bytes, ELF y CLI bajo Linux ARM64 | NOT_RUN · se verificaron metadatos y fuentes en línea. |
| Implementación del instalador, del lanzador, firma real, extracción OCI y rollback sobre FS Android | NOT_RUN · entregables de las fases F1–F4. |
| Ejecución de CI en GitHub Actions | NOT_RUN · el workflow local incluido queda listo para incorporarse a un repositorio. |
| Emulador, equipo físico, acceso efectivo a carpetas y TUI/PTY en Android | NOT_RUN · requieren la implementación y un Android de laboratorio. |
| Instalación, cambios de permisos o pruebas en el teléfono personal | NOT_RUN · el paquete se preparó y comprobó en escritorio. |
