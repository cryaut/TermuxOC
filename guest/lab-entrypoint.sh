#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
    printf '%s\n' 'Uso de laboratorio: --self-test, --python-test, --version, --help o --open' >&2
    exit 2
fi

case $1 in
    --version|--help)
        exec /usr/local/bin/opencode "$1"
        ;;
    --self-test)
        [ "$(id -u)" -eq 10001 ]
        [ "$(id -g)" -eq 10001 ]
        [ "$(pwd -P)" = /workspace ]
        [ -s /etc/ssl/certs/ca-certificates.crt ]
        [ -s /usr/local/share/oc-termux/packages.tsv ]
        [ -s /etc/opencode/opencode.json ]
        [ -r /usr/local/libexec/oc-termux-supervised ]
        git --version
        rg --version
        ;;
    --python-test)
        [ "$(id -u)" -eq 10001 ]
        exec python3 - <<'PY'
import ensurepip, venv, fpdf, docx, openpyxl, xlsxwriter, lxml, PIL, flask, requests, jinja2, markdown
from io import BytesIO
from zipfile import ZipFile
from pptx import Presentation
from reportlab.pdfgen.canvas import Canvas

pdf = BytesIO()
page = Canvas(pdf)
page.drawString(72, 720, "TermuxOC")
page.save()
assert pdf.getvalue().startswith(b"%PDF-")

pptx = BytesIO()
presentation = Presentation()
slide = presentation.slides.add_slide(presentation.slide_layouts[0])
slide.shapes.title.text = "TermuxOC"
presentation.save(pptx)
with ZipFile(pptx) as archive:
    assert "ppt/presentation.xml" in archive.namelist()
    assert archive.testzip() is None
print("python-libs=OK")
PY
        ;;
    --open)
        [ "$(id -u)" -eq 10001 ]
        [ "$(id -g)" -eq 10001 ]
        . /usr/local/libexec/oc-termux-supervised
        oc_supervised_exec --standalone /workspace
        ;;
    *)
        printf '%s\n' 'Operación de laboratorio desconocida' >&2
        exit 2
        ;;
esac
