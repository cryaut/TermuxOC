# Validación en el emulador de Android Studio

**27 de noviembre de 2026 (UTC).**

Se creó una copia desechable del AVD con datos propios. Android Emulator 37.3.10.0 arrancó con WHPX en Windows x64 tras reducir a dos núcleos y desactivar Vulkan en la copia. El primer intento quedó desconectado de ADB. El intento inicial de instalación por streaming falló y el APK se instaló al repetirlo sin streaming.

| Perfil observado | Valor |
|---|---|
| Android | API 37, imagen Google Play x86_64, revisión 7 |
| ABI en el kernel, Android, paquetes y proceso de Termux | x86_64 |
| Tamaño de página | 4.096 bytes |
| APK de Termux | 0.118.3, código de versión 1002, canal F-Droid |
| SHA-256 del certificado del APK | `228fb2cfe90831c1499ec3ccaf61e96e8e1ce70766b9474672ce427334d41c42` |
| SHA-256 del APK | `e6265a57eb5ca363808488e3b01955958bed93bc0c8a0d281849b363b11027ec` |

El certificado se comprobó con `apksigner verify --print-certs` y se comparó con la huella fijada en el código oficial de Termux. [APK oficial en F-Droid](https://f-droid.org/en/packages/com.termux/) · [Huella en Termux 0.118.3](https://github.com/termux/termux-app/blob/v0.118.3/termux-shared/src/main/java/com/termux/shared/termux/TermuxConstants.java)

| Ensayo | Resultado |
|---|---|
| `bash install.sh --plan` | PASS · ANDROID_REAL / emulador · rechazó x86_64 con `ERR_ABI` y código 3 desde la sesión de Termux. |
| `bash launcher/oc-termux doctor --json` | PASS · ANDROID_REAL / emulador · JSON válido con API, página, canal y las cuatro ABI. |
| `bash install.sh --with-deps` | PASS · ANDROID_REAL / emulador · permaneció deshabilitado y salió con código 4. El ensayo verificó que el árbol de pruebas y los destinos del instalador quedaron sin nuevas entradas. |
| Política de carpetas | PASS · ANDROID_REAL / emulador · aceptó un directorio privado con espacios y Unicode. Rechazó un enlace, una ruta sensible, un segmento `..` y un cambio de identidad. |
| Registro de slots | PASS · ANDROID_REAL / emulador, backend sintético · activación, repetición idempotente, cambio, rollback, lock ocupado, registro corrupto y conservación del proyecto y slots después de retirar el puntero activo. |
| Dependencias de PRoot | BLOCKED · ANDROID_REAL / emulador · APT verificó el índice del repositorio oficial. La simulación propone 13 paquetes nuevos y actualizar `ncurses`. Se conservaron los paquetes instalados. |

Los comandos funcionales corrieron con el UID de la app Termux. ADB se usó para iniciar el AVD y transportar el ensayo por loopback. En el primer intento el terminal perdió caracteres. La ejecución se completó tras enviar el comando en fragmentos.

La comprobación de planes APT pasó ocho casos de escritorio y clasificó la simulación capturada como `ERR_APT_CHANGES`. Se repitió en Termux con el mismo resultado. Se rechazan actualizaciones, eliminaciones, reparaciones y simulaciones incompletas. Esta comprobación funciona sobre un plan de APT y todavía no activa operaciones del gestor desde el instalador.

Una segunda simulación fijó la versión instalada de `ncurses`. APT salió con código 100 porque `ncurses-ui-libs` requiere exactamente la versión nueva de `ncurses`. El conflicto se observó en la combinación Termux F-Droid 0.118.3 y repositorio actual del laboratorio x86_64.

## Cobertura pendiente

- **A01 y A06.** Ejecutar el workflow manual en Linux ARM64, verificar la atestación oficial y generar el OCI. Importar ese archivo exacto en el emulador ARM64 M1 y en el equipo físico ARM64 M2.
- **A02, A03, A04, A05, A07 y A08.** Completar la instalación, la verificación de firma del manifiesto, el bind PRoot, el arranque de OpenCode con política efectiva y las pruebas de fallos con el backend real. El verificador de rutas y el registro de slots tienen cobertura de laboratorio con fixtures.
- **A09 y A10.** La función de copias compartidas sigue fuera del alcance inicial. La distribución está pendiente de evidencia ARM64 y aprobación de publicación.

El AVD de Windows aporta cobertura x86_64 y de rechazo de un perfil fuera de la matriz inicial. [Matriz de aceptación](../docs/05-PRUEBAS.md#matriz-android)
