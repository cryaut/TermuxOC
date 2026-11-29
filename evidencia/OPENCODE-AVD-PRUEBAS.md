# OpenCode v2.4.2 en el AVD de TermuxOC

**27 de noviembre de 2026 · Termux F-Droid 0.118.3 · Android API 37 x86_64 · PRoot y Alpine de laboratorio**

La comparación usa los binarios oficiales de OpenCode de la misma versión y un proveedor compatible con OpenAI en localhost. El proveedor programado emite llamadas predecibles. OpenCode ejecuta sus herramientas reales. Windows aporta el inventario de referencia y el AVD ejecuta las operaciones. El ensayo usa proyectos, credenciales ficticias y servicios de prueba.

## Comprobaciones

- Windows y Android ofrecieron los mismos 20 nombres al proveedor. La comparación desactiva Code Mode para inspeccionar las herramientas individuales.
- OpenCode leyó el marcador del README antes de editarlo. Creó `contador.html`, lo encontró con `glob` y encontró el marcador con `grep`. Las búsquedas del primer ensayo fallaron al faltar un ripgrep funcional en el invitado. La repetición con ripgrep 15.1.0 pasó. La receta del invitado Debian del proyecto ya incluye Git y ripgrep.
- En el perfil restringido, el proveedor no recibió la herramienta `shell`. OpenCode rechazó una escritura contra `/fuera/canario.txt` con `permission.rejected`. La comparación confirmó que los bytes del canario no cambiaron. En otro perfil, la terminal ejecutó un solo comando permitido para imprimir un marcador.
- El proveedor local apareció en el catálogo. OpenCode abrió la habilidad de prueba, listó y leyó un recurso MCP local, listó worktrees y renombró y movió una sesión desechable. El servidor MCP de ensayo no emitió eventos.
- OpenCode recuperó una página pública mediante `webfetch`. La llamada `websearch` terminó con `Web search cancelled`.
- El primer commit del repositorio ficticio falló con un objeto inválido al usar el modo de enlaces del Git del invitado. En un repositorio nuevo, `core.createObject=rename` permitió crear el commit, aprobar `git fsck --full` y crear y eliminar el worktree canario mediante OpenCode. El ajuste se aplicó únicamente al repositorio de prueba. [Documentación de Git](https://git-scm.com/docs/git-config#Documentation/git-config.txt-corecreateObject)
- WebView de Android aprobó inicio, suma, resta, persistencia al recargar y reinicio. El APK de comprobación carecía de permisos Android y se desinstaló al terminar.

**Balance.** Pasaron 16 de las 20 herramientas del inventario. `websearch` se canceló y `opencode_list_mcp_events` no encontró eventos. La prueba de preguntas requiere un cliente interactivo y la de subagentes sigue pendiente.

## Alcance de seguridad

El archivo canario y las llamadas con terminal habilitada prueban la política de OpenCode. Android aplica el aislamiento del sistema operativo mediante el UID de Termux. PRoot traduce rutas y conserva la autoridad del proceso que lo ejecuta. Un repositorio, plugin, servidor MCP o binario de origen dudoso puede poner en riesgo los archivos y credenciales accesibles a Termux. [Política de seguridad de OpenCode](https://github.com/anomalyco/opencode/security) · [Límites de PRoot](https://github.com/termux/proot-distro#limitations) · [Aislamiento de aplicaciones Android](https://source.android.com/docs/security/app-sandbox)

Los avisos oficiales incluyen ejecución de código a través de servidores e interfaces web en versiones anteriores. Los arreglos indicados son 1.0.216 y 1.1.10. El aviso de actualización desde una página externa se refiere a un servidor activo con instalación gestionada por un administrador de paquetes JavaScript y señala la corrección 1.18.22. La prueba usó binarios independientes v2.4.2 y conexiones de laboratorio a través de loopback. [Avisos de OpenCode](https://github.com/anomalyco/opencode/security/advisories/)

Para un teléfono de uso diario, el perfil inicial debe mantener el servicio fuera de la LAN, limitar el trabajo a un directorio privado de Termux y denegar accesos externos y terminal por defecto. Permisos de almacenamiento compartido, ejecución desde otras apps y root amplían los recursos accesibles. Falta repetir el flujo con el invitado Debian firmado en Android ARM64. [Permisos de OpenCode](https://opencode.ai/docs/permissions) · [Permisos de Termux para ejecución externa](https://github.com/termux/termux-app/wiki/RUN_COMMAND-Intent)
