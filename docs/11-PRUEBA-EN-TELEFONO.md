# Probar TermuxOC en un teléfono

**`bash install.sh --local` prepara OpenCode v2.4.2 con el perfil supervisado.** El instalador se comprueba en Windows con dobles de Termux, PRoot-Distro y Debian. El flujo completo de instalación y apertura en un teléfono ARM64 sigue pendiente de validar.

## Requisitos

- [Termux oficial de F-Droid](https://f-droid.org/packages/com.termux/). El instalador avisa si el canal es GitHub o desconocido y rechaza la edición de Google Play.
- Un teléfono ARM64 (`arm64-v8a`). El perfil objetivo es Android 14 o 15 con páginas de 4096 bytes. Android 16 y los tamaños de página distintos generan un aviso.
- Unos 2 GiB libres y conexión a Internet.
- PRoot-Distro **5.10.3**. Si falta, el instalador verifica qué versión ofrece el repositorio de Termux antes de instalar.
- No ejecutes `pkg upgrade` por tu cuenta durante la instalación.

## 1. Llevar los archivos al teléfono

Los cambios están solo en tu PC, sin `commit` ni `push`.

**Vía A, con Git.** Haz `commit` y `push` desde tu PC y en Termux ejecuta `pkg install git` y `git clone https://github.com/cryaut/TermuxOC.git`.

**Vía B, con el ZIP `TermuxOC-telefono.zip`** (junto a la carpeta `TermuxOC`):
1. Copia el ZIP a Descargas. Si el gestor de archivos de Android muestra la ubicación **Termux**, copia ahí el ZIP para que aparezca en tu carpeta personal `~`. El proveedor de documentos de Termux permite esta copia sin dar a Termux permiso de almacenamiento general. [Código de Termux](https://github.com/termux/termux-app/blob/v0.118.3/app/src/main/java/com/termux/filepicker/TermuxDocumentsProvider.java)
2. Ejecuta `pkg install unzip` y descomprime en una carpeta nueva:

```sh
cd ~
unzip ~/TermuxOC-telefono.zip -d TermuxOC
```

Si el ZIP aparece en `~/downloads`, usa `~/downloads/TermuxOC-telefono.zip` en el comando.

## 2. Comprobar el teléfono (no cambia nada)

```sh
cd ~/TermuxOC
bash install.sh --plan
apt policy proot-distro
```

El plan devuelve **0** si el dispositivo coincide con el perfil objetivo. Devuelve **3** con un código de diagnóstico si detecta un requisito fuera del perfil. `ERR_PROFILE` permite intentar la instalación local con aviso en un Termux ARM64 compatible. Revisa que `apt policy proot-distro` muestre 5.10.3 como versión instalada o candidata.

## 3. Instalar

```sh
bash install.sh --local
```

Muestra qué va a hacer y pide confirmación (`--yes` la omite):

1. Instala `proot` y `proot-distro` con `pkg` si faltan. Antes simula la instalación y se detiene si exige actualizar otros paquetes.
2. Descarga OpenCode v2.4.2 ARM64 (unos 129 MB) y **comprueba su tamaño y SHA-256** fijados en el código, y el SHA-256 del ejecutable extraído. Si algo no coincide, no se usa.
3. Crea el contenedor Debian 13 ARM64 `oc-termux` con PRoot-Distro. La imagen está **fijada por digest** y PRoot-Distro la verifica entera.
4. Instala las herramientas y las bibliotecas de Python para PDF, Word, Excel y web desde Debian. Descarga la rueda de PowerPoint con tamaño y SHA-256 fijados. Configura el perfil supervisado y el usuario de Debian.
5. Comprueba la versión de OpenCode y que el usuario de Debian pueda importar las bibliotecas y generar un PDF y un PPTX de prueba en memoria.
6. Deja el comando `oc-termux` y un recibo en `~/.local/share/oc-termux`.

Si cualquier paso falla, el instalador retira el contenedor y los archivos que creó y sale con un código distinto de 0. No toca un contenedor ni un comando que no sean suyos. Lo mismo ocurre si pulsas Ctrl-C o se cierra la sesión de Termux. Si Android mata Termux sin avisar, la siguiente ejecución de `bash install.sh --local` reconoce lo que quedó (por una marca de «instalación en curso» y por el digest de la imagen), lo retira y reinstala. Un contenedor `oc-termux` que no reconoce como suyo se deja intacto y la instalación se detiene.

## 4. Usar

```sh
oc-termux project mi-proyecto
oc-termux open --workspace ~/projects/mi-proyecto
```

`project` crea `~/projects/mi-proyecto` con modo 700, accesible para Termux. `open` valida la carpeta y abre OpenCode con los enlaces explícitos del proyecto y su estado. El modo aislado omite los enlaces al directorio personal de Termux y a `/sdcard`.

OpenCode edita dentro del proyecto y **pide aprobación por defecto para la terminal y las consultas web**. «Permitir siempre» guarda una regla en el estado de ese proyecto. La política deniega la herramienta de archivos externos, la búsqueda web, los subagentes y los plugins externos. PRoot conserva el UID Android de Termux. Un comando aprobado puede usar la red y acceder al estado del proveedor de IA.

Antes de usarlo necesitas un proveedor de IA. Configúralo dentro de OpenCode con `/connect`. Las claves, el historial y la configuración se guardan **por proyecto** en `~/.local/share/oc-termux/state/projects/<hash>`. Conecta el proveedor una vez en cada proyecto nuevo.

### Archivos, vista previa y paquetes

- `oc-termux export mi-proyecto salida/informe.pdf` abre la hoja de Android para compartir un archivo del proyecto.
- `oc-termux serve mi-proyecto` requiere `salida/web/index.html`. Abre la URL que imprime, que solo escucha en el propio teléfono y tiene una ruta aleatoria por sesión. Usa rutas relativas para los recursos. Pulsa Ctrl+C para cerrar la vista previa.
- `oc-termux pkg python3-numpy` muestra el plan de Debian y pide confirmación antes de instalar en el contenedor. Rechaza planes que quitan paquetes.

## 5. Actualizar desde GitHub

La primera vez, instala TermuxOC desde una copia revisada que incluya el comando `trust-updates`. Si venías del ZIP anterior, respalda lo que guardaste dentro de Debian y usa `oc-termux uninstall` antes de esa única reinstalación. El comando conserva los proyectos y el estado en Termux. Cuando el mantenedor publique una etiqueta firmada, instala `git`, `openssh` y `util-linux` en Termux y registra una vez la clave pública con la huella que confirmaste por un canal independiente. [Activación y autenticación](13-FIRMAR-RELEASES.md)

```sh
oc-termux update
```

El comando pide permiso después de verificar la firma. Prueba la versión nueva en otro contenedor y conserva la anterior para `oc-termux rollback`. Las versiones conservadas ocupan espacio. Los paquetes de Debian que añadiste con `oc-termux pkg` pertenecen al contenedor en el que los instalaste. Tus proyectos y el estado de OpenCode se comparten entre versiones con el mismo formato de estado.

## 6. Quitar

```sh
oc-termux uninstall
```

Quita los contenedores instalados, el comando, las copias de la aplicación y la credencial de descarga de GitHub, si existe. Conserva tus proyectos, el estado de OpenCode, la clave pública fijada y el número de la última revisión aceptada.

## Qué puede salir mal en un teléfono real

Estas partes no se pueden comprobar sin un teléfono. Si algo falla, copia el mensaje completo.

- **Propietario del estado.** Dentro de PRoot, `/oc-termux-state` debe aparecer con modo 700 y propietario igual al usuario o al del proyecto. Si PRoot lo muestra de otro modo, `open` termina con `ERR_SUPERVISED_ENV` y no abre nada.
- **`apt` dentro del contenedor.** Si `apt update` falla por la red, la instalación se detiene y limpia.
- **Rendimiento.** PRoot intercepta cada llamada al sistema. Es más lento que un Linux nativo.
- **Primera descarga de la imagen.** Docker Hub limita las descargas anónimas. Si responde 429, espera y repite.
- **Repositorio de Termux desactualizado.** El instalador exige PRoot-Distro 5.10.3 y comprueba la versión que ofrece tu repositorio antes de instalar nada. Si ofrece otra (por ejemplo 5.3.0 desde `https://termux.net`), se detiene sin cambiar nada y te pide ejecutar `termux-change-repo` (elige un repositorio oficial actual), luego `pkg update` y `pkg install proot-distro`. Comprueba el resultado con `apt policy proot-distro`: la línea `Candidate` debe decir 5.10.3.
- **Un OpenCode a mano.** Un OpenCode instalado fuera de este flujo no usa el perfil supervisado.

## Lo que no se ha comprobado

Consulta [PERFIL-SUPERVISADO.md](../evidencia/PERFIL-SUPERVISADO.md) y [INSTALACION-LOCAL.md](../evidencia/INSTALACION-LOCAL.md) para el detalle de lo verificado y de lo pendiente.
