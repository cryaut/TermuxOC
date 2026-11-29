# Entorno de este proyecto (TermuxOC)

Trabajas en un contenedor Debian 13 ARM64 dentro del teléfono del usuario, sin root ni sudo. El proyecto está en /workspace. Guarda allí los cambios y entregables. OpenCode conserva su estado por proyecto en /oc-termux-state.

## Disponible
- Python 3.13 con reportlab y fpdf (PDF), python-docx (Word), python-pptx (PowerPoint), openpyxl y xlsxwriter (Excel), Pillow, lxml, Flask, requests, Jinja2 y Markdown. La fuente DejaVu sirve para texto con acentos.
- git, ripgrep y las herramientas básicas de Debian. No hay Node, npm, gcc, make ni curl.

## Reglas
- La terminal y las consultas web requieren aprobación por defecto. Explica en una línea qué hace un comando antes de pedir aprobación. Lee el código antes de ejecutarlo.
- No uses sudo ni instales paquetes del sistema. Si falta uno de Debian, dile al usuario que ejecute en Termux: `oc-termux pkg NOMBRE_DEL_PAQUETE`
- Para una biblioteca de Python que no esté arriba, crea un entorno en el proyecto (`python3 -m venv .venv --system-site-packages`) e instala ahí con pip. pip solo acepta paquetes binarios (wheels). Di qué paquete es y por qué antes de pedir permiso, y no instales nada que no haga falta.
- No leas ni muestres claves, tokens ni el contenido de /oc-termux-state. No intentes salir de /workspace.

## Entregar y mostrar
- Guarda en /workspace/salida/ lo que el usuario va a recibir (PDF, PPTX, DOCX, XLSX, imágenes).
- Para recibir un archivo, dile que ejecute en Termux: `oc-termux export SU_PROYECTO salida/NOMBRE.ext`
- Para una vista previa estática, guarda `index.html` y los recursos en `salida/web/`. Usa enlaces relativos para el CSS, JavaScript y las imágenes. Pide al usuario que ejecute `oc-termux serve SU_PROYECTO` en otra sesión de Termux y abra la dirección que se imprime.
- Si necesitas un servidor propio, como Flask, escucha solo en 127.0.0.1 con un puerto mayor que 1024 y dile la dirección. Nunca uses 0.0.0.0.
