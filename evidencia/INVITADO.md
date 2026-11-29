# Construcción del invitado Debian ARM64

**26 de noviembre de 2026 UTC.** Las verificaciones locales se ejecutaron en Windows x64 con Node.js 22.23.4, Bash 5.3.15 y el `tar` del sistema. La construcción y ejecución nativas quedan para el runner ARM64.

| Verificación | Resultado |
|---|---|
| OpenCode v2.4.2 | PASS · INTEGRACIÓN · el binario verificado con SHA-256 `4104da08069f6157de98edd609a937ec419eca7252f2d31bc8608060c0834875` declara `libc.so.6`, `ld-linux-aarch64.so.1`, `libpthread.so.0`, `libdl.so.2` y `libm.so.6` en su tabla dinámica ELF. |
| Capa base Debian 13 ARM64 | PASS · INTEGRACIÓN · las cinco bibliotecas aparecen al listar la capa oficial gzip con SHA-256 `48fb00926fe468d83ca04ee6775f36350d17e0f328dfcb03aadb5de0c52ae3f6`. La prueba estática no resuelve símbolos ni ejecuta el cargador. |
| Fuentes de paquetes | PASS · INTEGRACIÓN · los dos `InRelease` públicos coincidieron con las sumas fijadas en [el registro de hashes](../guest/inrelease.sha256). El paso APT comprobará las firmas Debian durante la construcción. |
| `node --test tests/guest.test.mjs` | PASS · INTEGRACIÓN · 3/3 pruebas. Acepta el layout ARM64 de prueba y rechaza una capa alterada y un invitado configurado como root. |
| Sintaxis y órdenes de laboratorio | PASS · INTEGRACIÓN · `bash -n` en el constructor y entrypoint. El entrypoint rechazó `--open` con código 2. Ambos workflows pasaron actionlint 1.7.12. |
| Contrato existente | PASS · MODELO · 16.512 casos y 9 controles. PASS · INTEGRACIÓN · 5.184 casos del adaptador de plataforma y 2 pruebas de entrada pública. |
| Atestación, `readelf`, prueba base y construcción del invitado | NOT_RUN · LINUX_REAL · requieren el [workflow manual Linux ARM64](../.github/workflows/linux-arm64.yml). A01, A03 y A06 siguen abiertos. |
| Importación del invitado y pruebas M1/M2 | NOT_RUN · ANDROID_REAL · requieren el artefacto exacto del runner y Termux de laboratorio. A02, A04, A05, A07 y A08 siguen abiertos. |

La atestación pública del release incluye el SHA-256 esperado del archivo ARM64. `gh release verify` solicitó autenticación en escritorio. El verificador genérico `gh attestation verify` con el bundle local rechazó el certificado porque su política exige la extensión de propietario de un workflow. La validación oficial de la firma sigue pendiente en el runner con el token de CI. [Bundle público del release](https://github.com/anomalyco/opencode/attestations/72437348/download) · [Política de verificación de releases en GitHub CLI](https://github.com/cli/cli/blob/v2.106.0/pkg/cmd/release/shared/attestation.go)

## Qué comprobar en el runner

El workflow toma el ejecutable de la etiqueta fija después de comprobar su hash y procedencia. El constructor usa BuildKit fijado por digest, exige un host y un daemon ARM64 y emite `guest.oci.tar`. Comprueba digests antes de cargarlo y compara el ID de Docker con el digest de la configuración OCI. La prueba del invitado usa UID/GID 10001, el directorio `/workspace`, Git, ripgrep y el bundle de certificados. También guarda la versión y ayuda de OpenCode, el inventario Debian y el SHA-256 del OCI.

El inventario de paquetes es evidencia de laboratorio. La candidata de distribución requiere todavía SBOM, revisión de licencias, manifiesto firmado y pruebas de recuperación. [Disciplina de publicación](../docs/06-CI-RELEASE.md)

## Qué comprobar en Termux de laboratorio

Tras obtener y verificar el SHA-256 del OCI en el runner autorizado, importa una copia con un nombre nuevo en un entorno desechable que tenga PRoot-Distro 5.10.3. Usa una carpeta privada sintética como único bind. Registra `--version`, la salida de los diagnósticos, la arquitectura, el APK y la huella del archivo probado. [Referencia de PRoot-Distro 5.10.3](https://github.com/termux/proot-distro/blob/v5.10.3/README.md)

```sh
proot-distro install --name oc-termux-lab-242 --architecture aarch64 ./guest.oci.tar
proot-distro run --isolated --user oc-termux --bind "$HOME/projects/fixture:/workspace" \
  oc-termux-lab-242 -- --self-test
proot-distro run --isolated --user oc-termux --bind "$HOME/projects/fixture:/workspace" \
  oc-termux-lab-242 -- --version
```

Este procedimiento cubre el arranque de laboratorio. Las pruebas TUI, enlaces, whiteouts, límites de extracción, identidad de ruta y rollback siguen la [matriz de aceptación](../docs/05-PRUEBAS.md).
