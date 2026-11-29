# CI, procedencia y publicación

La [CI incluida](../.github/workflows/contrato.yml) ejecuta la suite de especificación en Linux y Windows. El flujo se activa al versionar el contenido en un repositorio con GitHub Actions. La ejecución local queda registrada en `evidencia/`.

## Trabajos a implementar en el repositorio

| Trabajo | Disparador | Salida y aprobación |
|---|---|---|
| contrato | PR, push y manual | JSON con hash de casos, dos SO, nueve controles detectados. |
| integración | PR y push | Lint de Bash, pruebas con fixtures, adaptador obligatorio, carreras, protección de rutas y cobertura de recuperación. Sin credenciales externas. |
| linux-real | Rama protegida y candidato manual | ARM64 nativo, imagen base y paquetes fijados, etapa con red de obtención controlada, verificación de hash/procedencia y luego smoke con proveedor simulado. |
| android-lab | Manual sobre código revisado | AVD y dispositivo de laboratorio con flujos separados. Recibir commit, hash del APK e imagen/binario verificados. Log y reporte por celda exacta. Emulador sin cuentas reales. |
| build-candidate | Referencia inmutable confiable | Artefactos candidatos para perfiles específicos, SBOM/licencias, archivo OCI local, checksums, manifest completo y evidencia de procedencia. |
| release | Entorno protegido y aprobación | A01–A08 y A10, A09 si aplica, verificación independiente de digest del artefacto probado, publicación autorizada. |

Para validaciones Linux ARM64 considera `ubuntu-24.04-arm` si el repositorio tiene acceso. Un runner Linux ARM64 valida binarios Linux. Necesitas AVD o Android de laboratorio para la matriz de Termux. En autoalojados de laboratorio, bloquea ejecución desde PR sin confianza, usa runners efímeros con redes/accesos mínimos y sin secretos de publicación. [Runners alojados](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) · [Aceleración de Android Emulator](https://developer.android.com/studio/run/emulator-acceleration)

## Disciplina de entrega

1. Protege rama y tags. PR con `permissions: contents: read`, sin checkout privilegiado de cambios externos. Desactiva persistencia de credenciales en checkout. Fija acciones a SHA completo con comentarios de versión y revisa actualizaciones. Fija imagen, herramientas, fuentes y paquetes de construcción. Separa el permiso de subir archivos en el job autorizado.
2. La construcción se hace en CI. El instalador obtiene hashes y versión desde un manifiesto firmado y un verificador o clave con identidad fijada de forma independiente del archivo. Si se usa GPG, define fingerprint, expiración, rotación, revocación y herramienta disponible en Termux. Si se usa Sigstore/GitHub, fija repo/emisor/workflow esperados y verifica disponibilidad y modo offline en la ruta elegida. No condicionar el bootstrap inicial a un verificador que solo llega con el artefacto por verificar. El hash de bootstrap se obtiene por un canal autenticado antes de ejecutar; el script revisado y esa clave forman el ancla de confianza.
3. En CI, verifica el release upstream y el asset local exacto con `gh release verify` y `gh release verify-asset` si el release inmutable ofrece ese camino; archiva evidencia. Si no hay una ruta verificable para el activo, documenta el bloqueo o usa un candidato de procedencia demostrable. Probar `readelf` o herramienta equivalente en el runner. Evita ejecutar herramientas sobre artefactos no verificados fuera de un entorno de pruebas.
4. Añade SBOM de capas, paquetes y runtime; atribuciones de licencia y archivos de aviso. Publica digest del contenido probado, SHA-256 de cada asset, versión del instalador, manifiesto firmado y procedencia del pipeline. Si la reconstrucción no ofrece bytes idénticos, documenta inputs, diferencias y prueba verificable de procedencia. Repetir pruebas sobre los assets exactos servidos a usuarios.
5. Publica tabla de compatibilidad y fallos conocidos. Las actualizaciones son explícitas. Si se revoca una distribución publicada, emite manifiesto firmado posterior y notas, bloquea nuevas instalaciones de ese digest y prueba rollback a una versión anterior aceptada. Revocación y rollback no deben permitir degradar sin intención o volver a una versión revocada.
6. Como producto, el repositorio debe poder fallar el release si un job es omitido, ejecutó una simulación en lugar de Android o proviene de otro digest. Descarta reportes de un PR sin confianza como prueba final. Acepta solo reportes del repositorio y workflows autorizados, asociados a commit y hashes exactos.

Fuentes primarias. [Uso seguro en GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use) · [Verificación de releases](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/verify-release-integrity) · [Atestaciones y procedencia](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) · [Commit checkout](https://github.com/actions/checkout/commit/11bd71901bbe5b1630ceea73d27597364c9af683) · [Commit setup-node](https://github.com/actions/setup-node/commit/49933ea5288caeca8642d1e84afbd3f7d6820020) · [Commit upload-artifact](https://github.com/actions/upload-artifact/commit/ea165f8d65b6e75b540449e92b4886f43607fa02)
